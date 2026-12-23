package auction.grpc

import auction.AuctionNode
import auction.aggregate.Auction
import auction.aggregate.AuctionState
import auction.aggregate.Authority
import auction.aggregate.Standings
import auction.aggregate.Correlation
import auction.aggregate.MeetupAuthority
import auction.aggregate.MeetupAuthorityScope
import auction.aggregate.MeetupId
import auction.entity.AuctionEntity
import auction.entity.Initiator
import auction.entity.LotEntity
import auction.entity.UuidV7
import auction.lot.*
import auction.lot.LotFixtures.*
import auction.persistence.DatabaseSettings
import auction.persistence.JournalSchema
import auction.telemetry.ProjectionMetrics
import auction.testkit.PostgresFixture
import auction.catalog.LotImage
import auction.catalog.TestImages
import auction.v1.auction.AntiSnipe as AntiSnipeMessage
import auction.v1.auction.BidSource as BidSourceMessage
import auction.v1.auction.AuctionConfig as AuctionConfigMessage
import auction.v1.auction.ClosingByDeadline
import auction.v1.auction.MixedClosing
import auction.v1.auction.ClosingPolicy as ClosingPolicyMessage
import auction.v1.auction.LotDefaults as LotDefaultsMessage
import auction.v1.auction.Money as MoneyMessage
import auction.v1.auction.OnlinePhase as OnlinePhaseMessage
import auction.v1.auction.StepPolicy as StepPolicyMessage
import auction.v1.auction_service as wire
import com.google.protobuf.ByteString
import com.typesafe.config.ConfigFactory
import identity.v1.access.AccessRight as AccessRightMessage
import io.opentelemetry.api.OpenTelemetry
import io.grpc.Status
import io.grpc.StatusRuntimeException
import org.apache.pekko.actor.testkit.typed.scaladsl.ActorTestKit
import org.apache.pekko.actor.typed.ActorSystem
import org.apache.pekko.cluster.sharding.typed.scaladsl.ClusterSharding
import org.apache.pekko.grpc.GrpcClientSettings
import org.apache.pekko.grpc.scaladsl.SingleResponseRequestBuilder
import org.apache.pekko.http.scaladsl.Http
import org.apache.pekko.util.Timeout
import org.scalatest.concurrent.Eventually
import org.scalatest.concurrent.ScalaFutures
import org.scalatest.matchers.should.Matchers
import org.scalatest.time.Seconds
import org.scalatest.time.Span
import org.scalatest.wordspec.AnyWordSpec

import java.time.Clock
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID
import scala.concurrent.Future
import scala.concurrent.duration.*

/**
 * Ставка через gRPC на узле, собранном так же, как в `Main`: кластер, шардинг лота, журнал и каталог на PostgreSQL и
 * граница с проверкой вызывающего. Клиент ходит по проводу с токеном бота хаба, как будет ходить бот.
 */
final class AuctionGrpcIntegrationSpec
    extends AnyWordSpec
    with Matchers
    with PostgresFixture
    with ScalaFutures
    with Eventually {

  implicit override val patienceConfig: PatienceConfig = PatienceConfig(timeout = Span(30, Seconds))

  private val hubToken = "hub-token"

  "FAQ grpc" should {
    "store completion through the production boundary only for the auction bot and its viewer" in withNode { node =>
      val viewer =
        wire.Viewer("01926f3c-8b7a-7cde-8f00-000000000001", rights = Seq(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS))
      val read = wire.GetFaqAcknowledgementRequest(Some(viewer))
      val finish = wire.AcknowledgeFaqRequest(Some(viewer))
      node.client
        .getFaqAcknowledgement()
        .addHeader("authorization", "Bearer auction")
        .invoke(read)
        .futureValue
        .acknowledged shouldBe false
      node.client
        .acknowledgeFaq()
        .addHeader("authorization", "Bearer auction")
        .invoke(finish)
        .futureValue
        .acknowledged shouldBe true
      node.client
        .acknowledgeFaq()
        .addHeader("authorization", "Bearer auction")
        .invoke(finish)
        .futureValue
        .acknowledged shouldBe true
      node.client
        .getFaqAcknowledgement()
        .addHeader("authorization", "Bearer auction")
        .invoke(read)
        .futureValue
        .acknowledged shouldBe true
      val other = read.withViewer(viewer.withIdentityId("01926f3c-8b7a-7cde-8f00-000000000002"))
      node.client
        .getFaqAcknowledgement()
        .addHeader("authorization", "Bearer auction")
        .invoke(other)
        .futureValue
        .acknowledged shouldBe false
      statusOf(
        node.client.acknowledgeFaq().addHeader("authorization", s"Bearer $hubToken").invoke(finish)
      ) shouldBe Status.Code.UNAUTHENTICATED
    }
  }

  private val callers = CallerTable
    .fromConfig(
      ConfigFactory.parseString(
        s"""auction.grpc.callers { hub-bot = "$hubToken", auction-bot = "auction", notifications = "notifications" }"""
      ),
      MethodAccess.declared
    )
    .fold(reason => fail(reason), table => table)

  /**
   * Meetups узла: отвечает тем, что тест положил, и считает вопросы. Провод Auction → Meetups этот сьют не проверяет —
   * его держит L0 адаптера и контур; здесь проверяется, что делает с ответом узел.
   */
  private final class StubAuthority extends MeetupAuthority {
    @volatile var answer: Authority = Authority.Granted(Standings.published)
    @volatile var onScope: Option[MeetupAuthorityScope => Authority] = None
    @volatile var asked: Int = 0
    @volatile var scopes: List[MeetupAuthorityScope] = Nil
    @volatile var correlations: List[Correlation] = Nil
    def check(
        meetup: MeetupId,
        person: ParticipantId,
        scope: MeetupAuthorityScope,
        correlation: Correlation
    ): Future[Authority] = {
      asked += 1
      scopes :+= scope
      correlations :+= correlation
      Future.successful(onScope.fold(answer)(_(scope)))
    }
  }

  /** Identity узла для права `place_bids` человека зала: отвечает тем, что тест положил, и помнит, о ком спросили. */
  private final class StubBidders {
    @volatile var answer: ParticipantId => Future[Boolean] = _ => Future.successful(true)
    @volatile var asked: List[ParticipantId] = Nil
    def holdsRight(participant: ParticipantId): Future[Boolean] = {
      asked :+= participant
      answer(participant)
    }
  }

  private final case class Node(
      kit: ActorTestKit,
      sharding: ClusterSharding,
      client: wire.AuctionServiceClient,
      authority: StubAuthority,
      bidders: StubBidders
  )

  private def withNode[A](use: Node => A): A = {
    val database = freshDatabase()
    JournalSchema.migrate(database)
    onDatabase(database)(use)
  }

  /** Узел на уже размеченной базе: второй вызов на той же базе — рестарт сервиса. */
  private def onDatabase[A](database: DatabaseSettings)(use: Node => A): A = {
    val kit = ActorTestKit(s"auction-grpc-${UUID.randomUUID()}", nodeConfig(database))
    given ActorSystem[?] = kit.system
    val authority = StubAuthority()
    val bidders = StubBidders()
    try {
      val clock = Clock.systemUTC()
      val sharding = AuctionNode.join(kit.system)
      AuctionNode.registerLots(sharding, clock, UuidV7.generator(clock))
      AuctionNode.registerAuctions(kit.system, sharding, clock, UuidV7.generator(clock), 10.seconds)
      AuctionNode.startProjection(
        kit.system,
        ProjectionMetrics(OpenTelemetry.noop().getMeter("auction"), clock),
        5.seconds
      )
      val binding = Http()
        .newServerAt("127.0.0.1", 0)
        .withSettings(AuctionNode.grpcServerSettings(kit.system))
        .bind(
          AuctionNode.grpc(
            kit.system,
            sharding,
            callers,
            10.seconds,
            authority,
            bidders.holdsRight,
            AuctionNode.listenChanges(kit.system)
          )
        )
        .futureValue
      val client = wire.AuctionServiceClient(
        GrpcClientSettings.connectToServiceAt("127.0.0.1", binding.localAddress.getPort).withTls(false)
      )
      try use(Node(kit, sharding, client, authority, bidders))
      finally client.close().futureValue
    } finally kit.shutdownTestKit()
  }

  private given Timeout = Timeout(20.seconds)

  private def createCard(node: Node, admin: wire.Viewer, lotId: UUID, title: String): Unit =
    asHubBot(node.client.createLotCard())
      .invoke(wire.CreateLotCardRequest(Some(admin), lotId.toString, title, ""))
      .futureValue
      .outcome
      .isAccepted shouldBe true

  private def editTitle(node: Node, admin: wire.Viewer, lotId: UUID, title: String): wire.EditLotCardResponse =
    asHubBot(node.client.editLotCard())
      .invoke(wire.EditLotCardRequest(Some(admin), lotId.toString, title, ""))
      .futureValue

  private def cardTitle(node: Node, admin: wire.Viewer, lotId: UUID): String =
    asHubBot(node.client.getLot())
      .invoke(wire.GetLotRequest(Some(admin), lotId.toString))
      .futureValue
      .card
      .map(_.title)
      .getOrElse(fail("the lot has no card"))

  private def draft(node: Node, id: UUID): Unit =
    node.sharding
      .entityRefFor(LotEntity.TypeKey, id.toString)
      .ask[Either[DraftLotRejected, Envelope]](LotEntity.Draft(draftLot(opN = 1), Initiator.Scheduler, _))
      .futureValue
      .isRight shouldBe true

  private def bidOn(node: Node, id: UUID): Unit =
    node.sharding
      .entityRefFor(LotEntity.TypeKey, id.toString)
      .ask[Either[PlaceBidRejected, LotEntity.Recorded]](
        LotEntity.Bid(placeBid(1, 100, 4), Initiator.Participant(participant(1)), _)
      )
      .futureValue
      .isRight shouldBe true

  private def close(node: Node, id: UUID, opN: Int): Unit =
    node.sharding
      .entityRefFor(LotEntity.TypeKey, id.toString)
      .ask[Either[CloseLotRejected, Envelope]](
        LotEntity.Close(closeLot(opN, CloseReason.ByAuctioneer), Initiator.Scheduler, _)
      )
      .futureValue
      .isRight shouldBe true

  /** Лот в торгах: рождение, планирование со стартовой ценой 100 и шагом 10, открытие. */
  private def tradingLot(node: Node, auction: AuctionId = auctionId(1)): UUID = {
    val id = UuidV7.generator(Clock.systemUTC())()
    val lot = node.sharding.entityRefFor(LotEntity.TypeKey, id.toString)
    lot
      .ask[Either[DraftLotRejected, Envelope]](LotEntity.Draft(draftLot(opN = 1, of = auction), Initiator.Scheduler, _))
      .futureValue
      .isRight shouldBe true
    lot
      .ask[Either[ScheduleLotRejected, Envelope]](
        LotEntity.Plan(scheduleLot(opN = 2), Initiator.Operator(participant(9)), _)
      )
      .futureValue
      .isRight shouldBe true
    lot
      .ask[Either[OpenLotRejected, Envelope]](
        LotEntity.Open(openLot(opN = 3, deadline = Some(distantDeadline)), Initiator.Scheduler, _)
      )
      .futureValue
      .isRight shouldBe true
    id
  }

  private def currentPrice(node: Node, lotId: UUID): Money =
    node.sharding.entityRefFor(LotEntity.TypeKey, lotId.toString).ask[Lot](LotEntity.Get(_)).futureValue.state match {
      case LotState.Trading(trading) => trading.currentPrice
      case other => fail(s"lot is not trading: $other")
    }

  private def viewer(rights: AccessRightMessage*): wire.Viewer =
    wire.Viewer(UuidV7.generator(Clock.systemUTC())().toString, rights = rights)

  private def bid(lotId: UUID, amount: Long, who: wire.Viewer): wire.PlaceBidRequest =
    wire.PlaceBidRequest(
      Some(who),
      lotId.toString,
      Some(MoneyMessage(amount, "RUB")),
      UuidV7.generator(Clock.systemUTC())().toString
    )

  private def asHubBot[Req, Res](call: SingleResponseRequestBuilder[Req, Res]) =
    call.addHeader("authorization", s"Bearer $hubToken")

  private def statusOf(call: Future[?]): Status.Code =
    call.failed.futureValue match {
      case refused: StatusRuntimeException => refused.getStatus.getCode
      case other => fail(s"expected a status, got $other")
    }

  private def newId(): String = UuidV7.generator(Clock.systemUTC())().toString

  private def administrator: wire.Viewer = viewer(AccessRightMessage.ACCESS_RIGHT_RUN_AUCTIONS)

  private def organizer: wire.Viewer =
    viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS, AccessRightMessage.ACCESS_RIGHT_RUN_AUCTIONS)

  private def bidder: wire.Viewer = viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)

  private def enable(node: Node, meetup: String, op: String = newId()): wire.DraftAuctionResponse =
    asHubBot(node.client.draftAuction()).invoke(wire.DraftAuctionRequest(Some(administrator), meetup, op)).futureValue

  private def meetupAuction(node: Node, meetup: String): Option[wire.AuctionSnapshot] =
    asHubBot(node.client.getMeetupAuction())
      .invoke(wire.GetMeetupAuctionRequest(Some(administrator), meetup))
      .futureValue
      .auction

  /** Лента реестра у того, кто аукцион ведёт: новый аукцион скрыт от участников (ADR-047, дополнение 2026-10-20). */
  private def feed(node: Node, auction: String): Seq[String] =
    asHubBot(node.client.listAuctionLots())
      .invoke(wire.ListAuctionLotsRequest(Some(organizer), auction))
      .futureValue
      .lots
      .map(_.id)

  private def auctionState(node: Node, auction: String): Auction =
    node.sharding.entityRefFor(AuctionEntity.TypeKey, auction).ask[Auction](AuctionEntity.Get(_)).futureValue

  /** Условия лота, как их шлёт форма бота хаба: стартовая цена и фиксированный шаг в копейках. */
  private def schedule(
      auction: String,
      lot: String,
      price: Long = 500000,
      step: Long = 25000
  ): wire.ScheduleLotRequest =
    wire.ScheduleLotRequest(
      Some(administrator),
      auction,
      lot,
      newId(),
      Some(MoneyMessage(price, "RUB")),
      Some(StepPolicyMessage().withFixed(MoneyMessage(step, "RUB")))
    )

  /** Онлайн-неделя, которая закрывает лоты общим дедлайном: умолчания лота — рубли, анти-снайп по две минуты. */
  /** Без финала лоты закрываются по дедлайну; с финалом онлайн-сторона — тоже по дедлайну, а финал ведёт ведущий. */
  private def auctionConfig(opensAt: String, closesAt: String, withFinal: Boolean = false): AuctionConfigMessage =
    AuctionConfigMessage(
      Some(OnlinePhaseMessage(opensAt, Some(closesAt), closesLots = true)),
      if (withFinal) 1 else 0,
      Some(
        if (withFinal) ClosingPolicyMessage().withMixed(MixedClosing(onlineByDeadline = true))
        else ClosingPolicyMessage().withByDeadline(ClosingByDeadline())
      ),
      Some(
        LotDefaultsMessage(
          "RUB",
          Some(StepPolicyMessage().withFixed(MoneyMessage(25000, "RUB"))),
          Some(AntiSnipeMessage(120, 120, 3)),
          proxyEnabled = true
        )
      )
    )

  /** Планирование аукциона с дедлайном через месяц от часов теста. */
  private def auctionSchedule(auction: String): wire.ScheduleAuctionRequest = {
    val closesAt = Instant.now().plus(30, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS)
    wire.ScheduleAuctionRequest(
      Some(administrator),
      auction,
      newId(),
      Some(auctionConfig(closesAt.minus(31, ChronoUnit.DAYS).toString, closesAt.toString))
    )
  }

  /** Сколько событий в журнале лота: окно `seen` entity хранит по записи на каждый `op_id`. */
  private def lotJournal(node: Node, lot: String): Int =
    node.sharding.entityRefFor(LotEntity.TypeKey, lot).ask[Lot](LotEntity.Get(_)).futureValue.seen.size

  "auction at a meetup grpc" should {

    "enables one auction per meetup: a repeated op_id answers as the first call and a new one finds it" in withNode {
      node =>
        val meetup = newId()
        val op = newId()
        val first = enable(node, meetup, op).getAccepted
        first.alreadyExisted shouldBe false
        first.auctionId shouldBe Auction.idOf(MeetupId(UUID.fromString(meetup))).value.toString
        enable(node, meetup, op).getAccepted shouldBe first
        enable(node, meetup).getAccepted shouldBe first.copy(alreadyExisted = true)
        // Один аукцион — одна строка журнала рождения, сколько бы раз его ни включали.
        auctionState(node, first.auctionId).seen should have size 1
        eventually {
          val read = meetupAuction(node, meetup).getOrElse(fail("the meetup auction is not readable yet"))
          read.id shouldBe first.auctionId
          read.status.isDraft shouldBe true
        }
    }

    "reads an auction by id through the boundary: the hub bot sees a draft, the auction bot does not" in withNode {
      node =>
        val auction = enable(node, newId()).getAccepted.auctionId
        def read(token: String): Option[wire.AuctionSnapshot] =
          node.client
            .getAuction()
            .addHeader("authorization", s"Bearer $token")
            .invoke(wire.GetAuctionRequest(Some(administrator), auction))
            .futureValue
            .auction
        eventually(read(hubToken).map(_.status.isDraft) shouldBe Some(true))
        read("auction") shouldBe None
    }

    "hides a new auction from a participant in every read and the list until it is published" in withNode { node =>
      val shown = enable(node, newId()).getAccepted.auctionId
      val hidden = enable(node, newId()).getAccepted.auctionId
      for (auction <- List(shown, hidden))
        asHubBot(node.client.scheduleAuction())
          .invoke(auctionSchedule(auction))
          .futureValue
          .outcome
          .isAccepted shouldBe true
      asHubBot(node.client.publishAuction())
        .invoke(wire.PublishAuctionRequest(Some(administrator), shown, newId()))
        .futureValue
        .outcome
        .isAccepted shouldBe true
      def read(who: wire.Viewer, auction: String) =
        asHubBot(node.client.getAuction()).invoke(wire.GetAuctionRequest(Some(who), auction)).futureValue.auction
      def listed(who: wire.Viewer) =
        asHubBot(node.client.listAuctions())
          .invoke(wire.ListAuctionsRequest(Some(who), wire.AuctionListing.AUCTION_LISTING_ACTIVE, "", 1))
          .futureValue
      eventually {
        read(organizer, hidden).map(_.hidden) shouldBe Some(true)
        read(bidder, shown).map(_.hidden) shouldBe Some(false)
      }
      read(bidder, hidden) shouldBe None
      // Страница в одну строку: скрытый отсекает запрос, а не страница после него, и продолжения у участника нет.
      val page = listed(bidder)
      page.auctions.map(_.id) shouldBe Seq(shown)
      page.nextPageToken shouldBe ""
      val all = listed(organizer)
      val rest = asHubBot(node.client.listAuctions())
        .invoke(
          wire.ListAuctionsRequest(Some(organizer), wire.AuctionListing.AUCTION_LISTING_ACTIVE, all.nextPageToken, 1)
        )
        .futureValue
      (all.auctions ++ rest.auctions).map(_.id) should contain theSameElementsAs Seq(shown, hidden)
      asHubBot(node.client.hideAuction())
        .invoke(wire.HideAuctionRequest(Some(administrator), shown, newId()))
        .futureValue
        .outcome
        .isAccepted shouldBe true
      eventually(read(bidder, shown) shouldBe None)
      listed(bidder).auctions shouldBe empty
    }

    "refuses a viewer whom meetups does not confirm as administrator and creates no auction" in withNode { node =>
      val meetup = newId()
      node.authority.answer = Authority.NotAdministrator
      enable(node, meetup).getRefused.reason.isNotMeetupAdministrator shouldBe true
      node.authority.answer = Authority.MeetupNotFound
      enable(node, meetup).getRefused.reason.isMeetupNotFound shouldBe true
      node.authority.answer = Authority.Unavailable
      statusOf(
        asHubBot(node.client.draftAuction()).invoke(wire.DraftAuctionRequest(Some(administrator), meetup, newId()))
      ) shouldBe Status.Code.UNAVAILABLE
      auctionState(node, Auction.idOf(MeetupId(UUID.fromString(meetup))).value.toString).state shouldBe
        AuctionState.Initial
      meetupAuction(node, meetup) shouldBe None
    }

    "requires both run_auctions and meetup host authority on draft, discard and cancel while keeping leading on auction runner" in withNode {
      node =>
        val meetup = newId()
        val organizerOnly = viewer(AccessRightMessage.ACCESS_RIGHT_ORGANIZE_MEETUPS)
        val runner = viewer(AccessRightMessage.ACCESS_RIGHT_RUN_AUCTIONS)
        val admin = viewer(AccessRightMessage.ACCESS_RIGHT_RUN_AUCTIONS, AccessRightMessage.ACCESS_RIGHT_MANAGE_MEETUPS)

        // Организатор без run_auctions получает отказ до похода в Meetups.
        asHubBot(node.client.draftAuction())
          .invoke(wire.DraftAuctionRequest(Some(organizerOnly), meetup, newId()))
          .futureValue
          .getRefused
          .reason
          .isNotMeetupAdministrator shouldBe true
        node.authority.asked shouldBe 0

        // Держатель run_auctions вне состава (MeetupHost отклонён, AuctionRunner разрешён) включить аукцион не может.
        node.authority.onScope = Some {
          case MeetupAuthorityScope.MeetupHost => Authority.NotAdministrator
          case MeetupAuthorityScope.AuctionRunner => Authority.Granted(Standings.published)
        }
        asHubBot(node.client.draftAuction())
          .invoke(wire.DraftAuctionRequest(Some(runner), meetup, newId()))
          .futureValue
          .getRefused
          .reason
          .isNotMeetupAdministrator shouldBe true
        node.authority.scopes shouldBe List(MeetupAuthorityScope.MeetupHost)

        // Держатель run_auctions в составе организаторов (включая скрытую сходку) успешно включает аукцион.
        node.authority.onScope = Some {
          case MeetupAuthorityScope.MeetupHost => Authority.Granted(Standings.hidden)
          case MeetupAuthorityScope.AuctionRunner => Authority.Granted(Standings.hidden)
        }
        val auction = asHubBot(node.client.draftAuction())
          .invoke(wire.DraftAuctionRequest(Some(runner), meetup, newId()))
          .futureValue
          .getAccepted
          .auctionId

        // Ведение уже включённого аукциона (лоты) остаётся на AuctionRunner, но удалить аукцион чужой не может.
        node.authority.onScope = Some {
          case MeetupAuthorityScope.MeetupHost => Authority.NotAdministrator
          case MeetupAuthorityScope.AuctionRunner => Authority.Granted(Standings.published)
        }
        asHubBot(node.client.addLot())
          .invoke(wire.AddLotRequest(Some(runner), auction, newId(), newId()))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        asHubBot(node.client.discardAuction())
          .invoke(wire.DiscardAuctionRequest(Some(runner), auction, newId()))
          .futureValue
          .getRefused
          .reason
          .isNotMeetupAdministrator shouldBe true

        // Организатор без run_auctions не может удалить аукцион (до похода в Meetups).
        val askedBeforeDiscard = node.authority.asked
        asHubBot(node.client.discardAuction())
          .invoke(wire.DiscardAuctionRequest(Some(organizerOnly), auction, newId()))
          .futureValue
          .getRefused
          .reason
          .isNotMeetupAdministrator shouldBe true
        node.authority.asked shouldBe askedBeforeDiscard

        // Держатель run_auctions в составе организаторов (в т.ч. скрытой сходки) успешно удаляет аукцион.
        node.authority.onScope = Some(_ => Authority.Granted(Standings.hidden))
        asHubBot(node.client.discardAuction())
          .invoke(wire.DiscardAuctionRequest(Some(runner), auction, newId()))
          .futureValue
          .outcome
          .isAccepted shouldBe true

        // После старта торгов отмена проверяет те же два условия: админ с run_auctions отменяет, чужие получают отказ.
        node.authority.onScope = None
        node.authority.answer = Authority.Granted(Standings.published)
        val live = asHubBot(node.client.draftAuction())
          .invoke(wire.DraftAuctionRequest(Some(admin), meetup, newId()))
          .futureValue
          .getAccepted
          .auctionId
        val closesAt = Instant.now().plus(30, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS)
        asHubBot(node.client.scheduleAuction())
          .invoke(
            wire.ScheduleAuctionRequest(
              Some(admin),
              live,
              newId(),
              Some(auctionConfig(Instant.now().minusSeconds(60).toString, closesAt.toString))
            )
          )
          .futureValue
          .outcome
          .isAccepted shouldBe true
        asHubBot(node.client.startPrebidding())
          .invoke(wire.StartPrebiddingRequest(Some(admin), live, newId()))
          .futureValue
          .outcome
          .isAccepted shouldBe true

        val askedBeforeCancel = node.authority.asked
        asHubBot(node.client.cancelAuction())
          .invoke(wire.CancelAuctionRequest(Some(organizerOnly), live, newId()))
          .futureValue
          .getRefused
          .reason
          .isNotMeetupAdministrator shouldBe true
        node.authority.asked shouldBe askedBeforeCancel

        node.authority.onScope = Some {
          case MeetupAuthorityScope.MeetupHost => Authority.NotAdministrator
          case MeetupAuthorityScope.AuctionRunner => Authority.Granted(Standings.published)
        }
        asHubBot(node.client.cancelAuction())
          .invoke(wire.CancelAuctionRequest(Some(runner), live, newId()))
          .futureValue
          .getRefused
          .reason
          .isNotMeetupAdministrator shouldBe true

        node.authority.onScope = Some {
          case MeetupAuthorityScope.MeetupHost => Authority.Granted(Standings.published)
          case MeetupAuthorityScope.AuctionRunner => Authority.NotAdministrator
        }
        asHubBot(node.client.cancelAuction())
          .invoke(wire.CancelAuctionRequest(Some(admin), live, newId()))
          .futureValue
          .outcome
          .isAccepted shouldBe true
    }

    "passes x-request-id and x-use-case of the call on to meetups" in withNode { node =>
      asHubBot(node.client.draftAuction())
        .addHeader("x-request-id", "req-auction-1")
        .addHeader("x-use-case", "enable-meetup-auction")
        .invoke(wire.DraftAuctionRequest(Some(administrator), newId(), newId()))
        .futureValue
        .outcome
        .isAccepted shouldBe true
      node.authority.correlations shouldBe List(Correlation(Some("req-auction-1"), Some("enable-meetup-auction")))
    }

    "schedules an auction and starts its prebidding through the wire, and the scheduled lot opens to the common deadline" in withNode {
      node =>
        val auction = enable(node, newId()).getAccepted.auctionId
        val lot = newId()
        asHubBot(node.client.addLot())
          .invoke(wire.AddLotRequest(Some(administrator), auction, lot, newId()))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        val start = wire.StartPrebiddingRequest(Some(administrator), auction, newId())
        asHubBot(node.client.startPrebidding())
          .invoke(start)
          .futureValue
          .getRefused
          .reason
          .isAuctionNotScheduled shouldBe
          true
        // Дедлайн — от часов теста: прошедший дедлайн закрыл бы лот таймером раньше чтения.
        val closesAt = Instant.now().plus(30, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS)
        val backwards = auctionConfig(closesAt.plus(1, ChronoUnit.DAYS).toString, closesAt.toString)
        asHubBot(node.client.scheduleAuction())
          .invoke(wire.ScheduleAuctionRequest(Some(administrator), auction, newId(), Some(backwards)))
          .futureValue
          .getRefused
          .getConfigInvalid
          .reason
          .isClosesAtNotAfterOpensAt shouldBe true
        val scheduled = wire.ScheduleAuctionRequest(
          Some(administrator),
          auction,
          newId(),
          Some(auctionConfig(closesAt.minus(31, ChronoUnit.DAYS).toString, closesAt.toString, withFinal = true))
        )
        asHubBot(node.client.scheduleAuction()).invoke(scheduled).futureValue.outcome.isAccepted shouldBe true
        asHubBot(node.client.scheduleLot()).invoke(schedule(auction, lot)).futureValue.outcome.isAccepted shouldBe true
        asHubBot(node.client.startPrebidding()).invoke(start).futureValue.outcome.isAccepted shouldBe true
        // Повтор того же op_id отвечает принятием; новое планирование после старта — отказ.
        asHubBot(node.client.startPrebidding()).invoke(start).futureValue.outcome.isAccepted shouldBe true
        asHubBot(node.client.scheduleAuction())
          .invoke(scheduled.withOpId(newId()))
          .futureValue
          .getRefused
          .reason
          .isAuctionAlreadyStarted shouldBe true
        eventually {
          val snapshot = asHubBot(node.client.getLot())
            .invoke(wire.GetLotRequest(Some(viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)), lot))
            .futureValue
          snapshot.getTrading.deadline shouldBe Some(closesAt.toString)
          snapshot.getTrading.currentPrice shouldBe Some(MoneyMessage(500000, "RUB"))
        }
        // Отметка финала доходит до лота через аукцион, и видит её только пульт администратора (PER-320).
        def console() =
          asHubBot(node.client.getAuctionConsole())
            .invoke(wire.GetAuctionConsoleRequest(Some(administrator), auction))
            .futureValue
            .getConsole
            .lots
            .map(entry => (entry.getLot.id, entry.markedForFinal, entry.overdue))
        asHubBot(node.client.selectForFinal())
          .invoke(wire.SelectForFinalRequest(Some(administrator), auction, lot, newId()))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        eventually(console() shouldBe Seq((lot, true, false)))
        asHubBot(node.client.deselectForFinal())
          .invoke(wire.DeselectForFinalRequest(Some(administrator), auction, lot, newId()))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        eventually(console() shouldBe Seq((lot, false, false)))
    }

    // Критерии приёмки PER-658: без права — отказ и лот прежний; предпросмотр ничего не пишет и совпадает со снятием;
    // после снятия GetLot и хронология показывают нового лидера, цену и снятую ставку, а bid_count её не считает.
    "removes a participant after a preview through the wire, and the reads show the lot as if they never bid" in withNode {
      node =>
        val auction = enable(node, newId()).getAccepted.auctionId
        val lot = newId()
        asHubBot(node.client.addLot())
          .invoke(wire.AddLotRequest(Some(administrator), auction, lot, newId()))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        val closesAt = Instant.now().plus(30, ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS)
        val config = auctionConfig(closesAt.minus(31, ChronoUnit.DAYS).toString, closesAt.toString)
        asHubBot(node.client.scheduleAuction())
          .invoke(wire.ScheduleAuctionRequest(Some(administrator), auction, newId(), Some(config)))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        asHubBot(node.client.scheduleLot()).invoke(schedule(auction, lot)).futureValue.outcome.isAccepted shouldBe true
        asHubBot(node.client.startPrebidding())
          .invoke(wire.StartPrebiddingRequest(Some(administrator), auction, newId()))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        val lotId = UUID.fromString(lot)
        eventually(currentPrice(node, lotId) shouldBe Money(500000, CurrencyCode("RUB")))
        val sale = AuctionId(UUID.fromString(auction))
        val honest = named(node, sale, "Кот")
        val cheat = named(node, sale, "Пёс")
        asHubBot(node.client.placeBid()).invoke(bid(lotId, 525000, honest)).futureValue.outcome.isAccepted shouldBe true
        asHubBot(node.client.placeBid()).invoke(bid(lotId, 600000, cheat)).futureValue.outcome.isAccepted shouldBe true
        def preview() =
          asHubBot(node.client.previewParticipantRemoval())
            .invoke(wire.PreviewParticipantRemovalRequest(Some(administrator), auction, lot, cheat.identityId))
            .futureValue
        def remove(who: wire.Viewer, version: Long, op: String) =
          asHubBot(node.client.removeParticipant())
            .invoke(wire.RemoveParticipantRequest(Some(administrator), auction, lot, who.identityId, version, op))
            .futureValue
        def read() = asHubBot(node.client.getLot()).invoke(wire.GetLotRequest(Some(honest), lot)).futureValue

        node.authority.answer = Authority.NotAdministrator
        preview().getRefused.reason.isNotMeetupAdministrator shouldBe true
        remove(cheat, 6, newId()).getRefused.reason.isNotMeetupAdministrator shouldBe true
        node.authority.answer = Authority.Granted(Standings.published)
        currentPrice(node, lotId) shouldBe Money(600000, CurrencyCode("RUB"))

        val previewed = preview().getPreview
        (previewed.leaderId, previewed.price) shouldBe (Some(honest.identityId), Some(MoneyMessage(525000, "RUB")))
        currentPrice(node, lotId) shouldBe Money(600000, CurrencyCode("RUB"))
        val op = newId()
        val accepted = remove(cheat, previewed.version, op).getAccepted
        accepted.lotVersion shouldBe previewed.version + 1
        remove(cheat, previewed.version, op).outcome.isAccepted shouldBe true
        remove(honest, previewed.version, newId()).getRefused.reason.isLotChanged shouldBe true

        val snapshot = eventually {
          val found = read()
          found.version should be >= accepted.lotVersion
          found
        }
        (snapshot.getTrading.leaderId, snapshot.getTrading.currentPrice) shouldBe
          (previewed.leaderId, previewed.price)
        snapshot.bidCount shouldBe 1
        val entries = asHubBot(node.client.listLotHistory())
          .invoke(wire.ListLotHistoryRequest(Some(honest), lot))
          .futureValue
          .entries
        entries.map(entry => entry.kind.bid.map(bid => (bid.participantId, bid.removed))) shouldBe
          Seq(Some((honest.identityId, false)), Some((cheat.identityId, true)), None)
        entries.last.getRemoval shouldBe wire.HistoryRemoval(previewed.price, previewed.leaderId)
    }

    "refuses scheduling and opening from the auction bot at the boundary, before meetups and the auction" in withNode {
      node =>
        val auction = enable(node, newId()).getAccepted.auctionId
        val asked = node.authority.asked
        statusOf(
          node.client.scheduleAuction().addHeader("authorization", "Bearer auction").invoke(auctionSchedule(auction))
        ) shouldBe Status.Code.UNAUTHENTICATED
        statusOf(
          node.client
            .startPrebidding()
            .addHeader("authorization", "Bearer auction")
            .invoke(wire.StartPrebiddingRequest(Some(administrator), auction, newId()))
        ) shouldBe Status.Code.UNAUTHENTICATED
        statusOf(
          node.client
            .getAuctionConsole()
            .addHeader("authorization", "Bearer auction")
            .invoke(wire.GetAuctionConsoleRequest(Some(administrator), auction))
        ) shouldBe Status.Code.UNAUTHENTICATED
        statusOf(
          node.client
            .selectForFinal()
            .addHeader("authorization", "Bearer auction")
            .invoke(wire.SelectForFinalRequest(Some(administrator), auction, newId(), newId()))
        ) shouldBe Status.Code.UNAUTHENTICATED
        node.authority.asked shouldBe asked
        auctionState(node, auction).state shouldBe AuctionState.Draft
    }

    "refuses scheduling and opening to a viewer whom meetups does not confirm as administrator" in withNode { node =>
      val auction = enable(node, newId()).getAccepted.auctionId
      node.authority.answer = Authority.NotAdministrator
      asHubBot(node.client.scheduleAuction())
        .invoke(auctionSchedule(auction))
        .futureValue
        .getRefused
        .reason
        .isNotMeetupAdministrator shouldBe true
      asHubBot(node.client.startPrebidding())
        .invoke(wire.StartPrebiddingRequest(Some(administrator), auction, newId()))
        .futureValue
        .getRefused
        .reason
        .isNotMeetupAdministrator shouldBe true
      auctionState(node, auction).state shouldBe AuctionState.Draft
    }

    "answers NOT_FOUND to a registry command on an auction that was never enabled, without asking meetups" in withNode {
      node =>
        val auction = Auction.idOf(MeetupId(UUID.fromString(newId()))).value.toString
        statusOf(
          asHubBot(node.client.addLot()).invoke(wire.AddLotRequest(Some(administrator), auction, newId(), newId()))
        ) shouldBe Status.Code.NOT_FOUND
        node.authority.asked shouldBe 0
    }

    "shows an added lot in the feed of the meetup auction and drops it after RemoveLot" in withNode { node =>
      val auction = enable(node, newId()).getAccepted.auctionId
      val lot = newId()
      val add = wire.AddLotRequest(Some(administrator), auction, lot, newId())
      asHubBot(node.client.addLot()).invoke(add).futureValue.outcome.isAccepted shouldBe true
      // Повтор того же op_id отвечает так же и не спрашивает Meetups второй раз.
      val asked = node.authority.asked
      asHubBot(node.client.addLot()).invoke(add).futureValue.outcome.isAccepted shouldBe true
      node.authority.asked shouldBe asked
      eventually(feed(node, auction) shouldBe Seq(lot))
      eventually(meetupAuction(node, auctionMeetup(node, auction)).map(_.lotIds) shouldBe Some(Seq(lot)))

      val remove = wire.RemoveLotRequest(Some(administrator), auction, lot, newId())
      asHubBot(node.client.removeLot()).invoke(remove).futureValue.outcome.isAccepted shouldBe true
      eventually(feed(node, auction) shouldBe empty)
      asHubBot(node.client.removeLot())
        .invoke(remove.withOpId(newId()))
        .futureValue
        .getRefused
        .reason
        .isLotNotInAuction shouldBe true

      // Лот, снятый с реестра, остаётся рождённым и возвращается в ленту повторным добавлением.
      asHubBot(node.client.addLot()).invoke(add.withOpId(newId())).futureValue.outcome.isAccepted shouldBe true
      eventually(feed(node, auction) shouldBe Seq(lot))
    }

    "discards an unstarted auction from the meetup and its feed, and enables it again empty" in withNode { node =>
      val meetup = newId()
      val auction = enable(node, meetup).getAccepted.auctionId
      val lot = newId()
      val add = wire.AddLotRequest(Some(administrator), auction, lot, newId())
      asHubBot(node.client.addLot()).invoke(add).futureValue.outcome.isAccepted shouldBe true
      eventually(feed(node, auction) shouldBe Seq(lot))

      val discard = wire.DiscardAuctionRequest(Some(administrator), auction, newId())
      asHubBot(node.client.discardAuction()).invoke(discard).futureValue.outcome.isAccepted shouldBe true
      eventually(meetupAuction(node, meetup) shouldBe None)
      eventually(feed(node, auction) shouldBe empty)
      // Повтор того же op_id отвечает принятием и Meetups второй раз не спрашивает.
      val asked = node.authority.asked
      asHubBot(node.client.discardAuction()).invoke(discard).futureValue.outcome.isAccepted shouldBe true
      node.authority.asked shouldBe asked
      statusOf(asHubBot(node.client.discardAuction()).invoke(discard.withOpId(newId()))) shouldBe
        Status.Code.NOT_FOUND

      val again = enable(node, meetup).getAccepted
      again.auctionId shouldBe auction
      again.alreadyExisted shouldBe false
      eventually(meetupAuction(node, meetup).map(_.lotIds) shouldBe Some(Seq.empty))
    }

    "cancels a started auction over the wire, withdraws its lot and shows it cancelled at its meetup" in withNode {
      node =>
        val meetup = newId()
        val auction = enable(node, meetup).getAccepted.auctionId
        val lot = newId()
        asHubBot(node.client.addLot())
          .invoke(wire.AddLotRequest(Some(administrator), auction, lot, newId()))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        asHubBot(node.client.scheduleLot()).invoke(schedule(auction, lot)).futureValue.outcome.isAccepted shouldBe true
        asHubBot(node.client.scheduleAuction()).invoke(auctionSchedule(auction)).futureValue.outcome.isAccepted shouldBe
          true
        val cancel = wire.CancelAuctionRequest(Some(administrator), auction, newId())
        asHubBot(node.client.cancelAuction())
          .invoke(cancel)
          .futureValue
          .getRefused
          .reason
          .isAuctionNotStarted shouldBe true
        val start = wire.StartPrebiddingRequest(Some(administrator), auction, newId())
        asHubBot(node.client.startPrebidding()).invoke(start).futureValue.outcome.isAccepted shouldBe true
        val accepted = cancel.withOpId(newId())
        asHubBot(node.client.cancelAuction()).invoke(accepted).futureValue.outcome.isAccepted shouldBe true
        // Повтор того же op_id отвечает принятием и Meetups второй раз не спрашивает.
        val asked = node.authority.asked
        asHubBot(node.client.cancelAuction()).invoke(accepted).futureValue.outcome.isAccepted shouldBe true
        node.authority.asked shouldBe asked
        eventually(meetupAuction(node, meetup).map(_.status.isCancelled) shouldBe Some(true))
        eventually {
          node.sharding.entityRefFor(LotEntity.TypeKey, lot).ask[Lot](LotEntity.Get(_)).futureValue.state shouldBe
            _root_.auction.lot.LotState.Withdrawn(_root_.auction.lot.WithdrawnReason.AuctionCancelled)
        }
    }

    "refuses a lot born in another auction with FAILED_PRECONDITION and keeps it out of the feed" in withNode { node =>
      val auction = enable(node, newId()).getAccepted.auctionId
      // Лот тестового аукциона из настройки бота: рождён в нём, а не в аукционе сходки.
      val foreign = tradingLot(node, AuctionId(UuidV7.generator(Clock.systemUTC())()))
      statusOf(
        asHubBot(node.client.addLot())
          .invoke(wire.AddLotRequest(Some(administrator), auction, foreign.toString, newId()))
      ) shouldBe Status.Code.FAILED_PRECONDITION
      auctionState(node, auction).lots shouldBe empty
    }

    "gives a lot of the registry its price and step through the wire and shows them in the feed with the platform terms" in withNode {
      node =>
        val auction = enable(node, newId()).getAccepted.auctionId
        val lot = newId()
        asHubBot(node.client.createLotCard())
          .invoke(wire.CreateLotCardRequest(Some(administrator), lot, "Ваза", ""))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        asHubBot(node.client.addLot())
          .invoke(wire.AddLotRequest(Some(administrator), auction, lot, newId()))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        val conditions = schedule(auction, lot)
        asHubBot(node.client.scheduleLot()).invoke(conditions).futureValue.outcome.isAccepted shouldBe true
        // Повтор того же op_id лот узнаёт сам и второй раз условия не пишет.
        asHubBot(node.client.scheduleLot()).invoke(conditions).futureValue.outcome.isAccepted shouldBe true
        lotJournal(node, lot) shouldBe 2

        val reader = organizer
        eventually {
          val listed = asHubBot(node.client.listAuctionLots())
            .invoke(wire.ListAuctionLotsRequest(Some(reader), auction))
            .futureValue
            .lots
          listed.map(_.id) shouldBe Seq(lot)
          val snapshot = listed.head
          snapshot.getScheduled.startingPrice shouldBe Some(MoneyMessage(500000, "RUB"))
          snapshot.getCard.title shouldBe "Ваза"
          val config = snapshot.getConfig
          config.currency shouldBe "RUB"
          config.getStepPolicy.getFixed shouldBe MoneyMessage(25000, "RUB")
          config.getAntiSnipe.windowSeconds shouldBe 120
          config.getAntiSnipe.extensionSeconds shouldBe 120
          config.getAntiSnipe.maxExtensions shouldBe 3
          config.proxyEnabled shouldBe true
        }

        // Новая правка заменяет условия целиком.
        asHubBot(node.client.scheduleLot())
          .invoke(schedule(auction, lot, price = 700000, step = 50000))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        eventually {
          asHubBot(node.client.getLot())
            .invoke(wire.GetLotRequest(Some(reader), lot))
            .futureValue
            .getScheduled
            .startingPrice shouldBe Some(MoneyMessage(700000, "RUB"))
        }
    }

    "refuses the conditions of a lot as values and leaves the lot a draft" in withNode { node =>
      val auction = enable(node, newId()).getAccepted.auctionId
      val lot = newId()
      asHubBot(node.client.addLot())
        .invoke(wire.AddLotRequest(Some(administrator), auction, lot, newId()))
        .futureValue
        .outcome
        .isAccepted shouldBe true
      def refusal(request: wire.ScheduleLotRequest) =
        asHubBot(node.client.scheduleLot()).invoke(request).futureValue.getRefused.reason

      refusal(schedule(auction, newId())).isLotNotInAuction shouldBe true
      refusal(schedule(auction, lot, step = 0)).isStepPolicyInvalid shouldBe true
      refusal(schedule(auction, lot).withStartingPrice(MoneyMessage(500000, "EUR"))).isCurrencyMismatch shouldBe true
      node.authority.answer = Authority.NotAdministrator
      refusal(schedule(auction, lot)).isNotMeetupAdministrator shouldBe true
      node.authority.answer = Authority.Granted(Standings.published)

      // Бот аукциона у метода не объявлен: условия лоту задаёт только форма бота хаба.
      statusOf(
        node.client.scheduleLot().addHeader("authorization", "Bearer auction").invoke(schedule(auction, lot))
      ) shouldBe Status.Code.UNAUTHENTICATED
      // `op_id`, под которым аукцион записал добавление лота, условиями не становится.
      val added = newId()
      asHubBot(node.client.addLot())
        .invoke(wire.AddLotRequest(Some(administrator), auction, newId(), added))
        .futureValue
        .outcome
        .isAccepted shouldBe true
      statusOf(asHubBot(node.client.scheduleLot()).invoke(schedule(auction, lot).withOpId(added))) shouldBe
        Status.Code.ALREADY_EXISTS
      lotJournal(node, lot) shouldBe 1
    }

    "keeps the auction, its meetup and its registry over a service restart" in {
      val database = freshDatabase()
      JournalSchema.migrate(database)
      val meetup = newId()
      val lot = newId()
      val auction = onDatabase(database) { node =>
        val id = enable(node, meetup).getAccepted.auctionId
        asHubBot(node.client.addLot())
          .invoke(wire.AddLotRequest(Some(administrator), id, lot, newId()))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        id
      }
      onDatabase(database) { node =>
        val restored = auctionState(node, auction)
        restored.meetup shouldBe Some(MeetupId(UUID.fromString(meetup)))
        restored.lots.map(_.value.toString) shouldBe Set(lot)
        enable(node, meetup).getAccepted.alreadyExisted shouldBe true
        eventually(feed(node, auction) shouldBe Seq(lot))
      }
    }
  }

  /** Сходка аукциона — из entity: снимок чтения её не несёт, а чтение по сходке её требует. */
  private def auctionMeetup(node: Node, auction: String): String =
    auctionState(node, auction).meetup.map(_.value.toString).getOrElse(fail("the auction has no meetup"))

  /** Аукцион с идентификатором по контракту: поля аукциона лота принимают только канонический UUID версии 5 или 7. */
  private def freshAuction(): AuctionId = AuctionId(UuidV7.generator(Clock.systemUTC())())

  private def choose(node: Node, who: wire.Viewer, auction: AuctionId, alias: String): wire.ChooseDisplayNameResponse =
    asHubBot(node.client.chooseDisplayName())
      .invoke(wire.ChooseDisplayNameRequest(Some(who), auction.value.toString).withAlias(alias))
      .futureValue

  /** Участник с ролью `public`, выбравший имя в аукционе: без имени ставка до лота не доходит (ADR-059). */
  private def named(node: Node, auction: AuctionId, alias: String = "Кот"): wire.Viewer = {
    val who = viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)
    choose(node, who, auction, alias).outcome.isAccepted shouldBe true
    who
  }

  /**
   * Лот финала в фазе `Live` без ставок: рождение в аукционе, условия, открытие с близким дедлайном, отметка для
   * финала, удержание на дедлайне и возврат в торги. Следующая цена — стартовая, 100.
   */
  private def liveLot(node: Node, auction: AuctionId): UUID = {
    val id = UuidV7.generator(Clock.systemUTC())()
    val lot = node.sharding.entityRefFor(LotEntity.TypeKey, id.toString)
    val deadline = Instant.now().plusSeconds(2)
    lot
      .ask[Either[DraftLotRejected, Envelope]](LotEntity.Draft(draftLot(opN = 1, of = auction), Initiator.Scheduler, _))
      .futureValue
      .isRight shouldBe true
    lot
      .ask[Either[ScheduleLotRejected, Envelope]](
        LotEntity.Plan(scheduleLot(opN = 2), Initiator.Operator(participant(9)), _)
      )
      .futureValue
      .isRight shouldBe true
    lot
      .ask[Either[OpenLotRejected, Envelope]](
        LotEntity.Open(openLot(opN = 3, deadline = Some(deadline)), Initiator.Scheduler, _)
      )
      .futureValue
      .isRight shouldBe true
    lot
      .ask[Either[MarkForFinalRejected, Envelope]](LotEntity.MarkFinal(markForFinal(opN = 4), Initiator.Scheduler, _))
      .futureValue
      .isRight shouldBe true
    eventually {
      lot
        .ask[Either[CloseLotRejected, Envelope]](LotEntity.Close(closeLot(opN = 5), Initiator.Scheduler, _))
        .futureValue
        .isRight shouldBe true
    }
    lot
      .ask[Either[ResumeLotRejected, Envelope]](LotEntity.Resume(resumeLot(opN = 6), Initiator.Scheduler, _))
      .futureValue
      .isRight shouldBe true
    id
  }

  private def leaderOf(node: Node, lotId: UUID): Option[ParticipantId] =
    node.sharding.entityRefFor(LotEntity.TypeKey, lotId.toString).ask[Lot](LotEntity.Get(_)).futureValue.state match {
      case LotState.Trading(trading) => trading.leader
      case other => fail(s"lot is not trading: $other")
    }

  /** Ставка зала: смотрящий — помощник, участник — человек в зале. */
  private def floorBid(lotId: UUID, amount: Long, assistant: wire.Viewer, room: wire.Viewer): wire.PlaceBidRequest =
    bid(lotId, amount, assistant)
      .withSource(BidSourceMessage.BID_SOURCE_FLOOR)
      .withParticipantId(room.identityId)

  "auction grpc" should {

    "lists the auction names to the run_auctions holder and hides a bidder Identity refuses" in {
      val (bidder, blocked) = (
        viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS),
        viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)
      )
      withNode { node =>
        node.bidders.answer = participant => Future.successful(participant.value.toString != blocked.identityId)
        val auction = freshAuction()
        choose(node, bidder, auction, "Аня").outcome.isAccepted shouldBe true
        choose(node, blocked, auction, "Боря").outcome.isAccepted shouldBe true
        val assistant = viewer(AccessRightMessage.ACCESS_RIGHT_RUN_AUCTIONS)
        val names = asHubBot(node.client.listAuctionNames())
          .invoke(wire.ListAuctionNamesRequest(Some(assistant), auction.value.toString))
          .futureValue
          .names

        names.map(_.participantId) shouldBe Seq(bidder.identityId)
        names.head.getName.text shouldBe "Аня*"
      }
    }

    "places a bid through the wire and leaves the new price in the lot" in withNode { node =>
      val auction = freshAuction()
      val lotId = tradingLot(node, auction)
      val response = asHubBot(node.client.placeBid()).invoke(bid(lotId, 150, named(node, auction)))
      response.futureValue.outcome.isAccepted shouldBe true
      currentPrice(node, lotId) shouldBe money(150)
    }

    "takes a floor bid of the assistant in the live final only for a person in the room who holds place_bids" in withNode {
      node =>
        val meetup = newId()
        val auction = AuctionId(UUID.fromString(enable(node, meetup).getAccepted.auctionId))
        val lotId = liveLot(node, auction)
        val assistant = viewer(AccessRightMessage.ACCESS_RIGHT_RUN_AUCTIONS)
        val blocked = named(node, auction, "Кот")
        val blockedId = ParticipantId(UUID.fromString(blocked.identityId))
        node.bidders.answer = participant => Future.successful(participant != blockedId)

        asHubBot(node.client.placeBid())
          .invoke(floorBid(lotId, 100, assistant, blocked))
          .futureValue
          .getRefused
          .reason
          .isParticipantCannotBid shouldBe true
        node.bidders.asked shouldBe List(blockedId)
        currentPrice(node, lotId) shouldBe money(100)
        leaderOf(node, lotId) shouldBe None

        // Identity молчит: ставка зала не останавливается, человек считается держателем права.
        val room = named(node, auction, "Пёс")
        node.bidders.answer = _ => Future.failed(new IllegalStateException("identity is silent"))
        asHubBot(node.client.placeBid())
          .invoke(floorBid(lotId, 100, assistant, room))
          .futureValue
          .outcome
          .isAccepted shouldBe true
        leaderOf(node, lotId) shouldBe Some(ParticipantId(UUID.fromString(room.identityId)))
    }

    "places a bid through the wire and answers the new price through GetLot and ListAuctionLots" in withNode { node =>
      val auction = freshAuction()
      val lotId = tradingLot(node, auction)
      val bidder = named(node, auction)
      val accepted = asHubBot(node.client.placeBid()).invoke(bid(lotId, 150, bidder)).futureValue.getAccepted
      accepted.lotVersion shouldBe 4
      // GetLot читает read model, которую пишет проекция: новая цена приходит с её задержкой, а не сразу. Ждать
      // надо только версии из ответа ставки (PER-470): снимок на ней уже несёт всю команду.
      val snapshot = eventually {
        val read = asHubBot(node.client.getLot()).invoke(wire.GetLotRequest(Some(bidder), lotId.toString)).futureValue
        read.version should be >= accepted.lotVersion
        read
      }
      snapshot.getTrading.currentPrice shouldBe Some(MoneyMessage(150, "RUB"))
      snapshot.getTrading.leaderId shouldBe Some(bidder.identityId)
      snapshot.nextPrice shouldBe Some(MoneyMessage(160, "RUB"))
      snapshot.bidCount shouldBe 1
      val listed = asHubBot(node.client.listAuctionLots())
        .invoke(wire.ListAuctionLotsRequest(Some(bidder), auction.value.toString))
        .futureValue
      listed.lots.map(lot => (lot.id, lot.bidCount)) shouldBe Seq((lotId.toString, 1L))
      listed.nextPageToken shouldBe ""
    }

    "answers a proxy limit with the version from which GetLot shows the bid the limit produced" in withNode { node =>
      val sale = freshAuction()
      val lotId = tradingLot(node, sale)
      val rival = named(node, sale, "Кот")
      val holder = named(node, sale, "Пёс")
      asHubBot(node.client.placeBid()).invoke(bid(lotId, 150, rival)).futureValue.outcome.isAccepted shouldBe true
      // Лимит перебивает соперника производной ставкой: транзакция из двух событий, и версия — последнее из них.
      val accepted = asHubBot(node.client.setProxyLimit())
        .invoke(wire.SetProxyLimitRequest(Some(holder), lotId.toString, Some(MoneyMessage(300, "RUB")), newId()))
        .futureValue
        .getAccepted
      accepted.lotVersion shouldBe 6
      val snapshot = eventually {
        val read = asHubBot(node.client.getLot()).invoke(wire.GetLotRequest(Some(holder), lotId.toString)).futureValue
        read.version should be >= accepted.lotVersion
        read
      }
      snapshot.getTrading.leaderId shouldBe Some(holder.identityId)
      snapshot.getTrading.currentPrice.map(_.minorUnits).getOrElse(0L) should be > 150L
      snapshot.viewerProxyLimit shouldBe Some(MoneyMessage(300, "RUB"))
    }

    "answers the history of a lot in journal order with a proxy war folded into one entry and no limit" in withNode {
      node =>
        val sale = freshAuction()
        val lotId = tradingLot(node, sale)
        val rival = named(node, sale, "Кот")
        val holder = named(node, sale, "Пёс")
        def limit(who: wire.Viewer, max: Long) =
          asHubBot(node.client.setProxyLimit())
            .invoke(wire.SetProxyLimitRequest(Some(who), lotId.toString, Some(MoneyMessage(max, "RUB")), newId()))
            .futureValue
            .outcome
            .isAccepted shouldBe true
        def history() =
          asHubBot(node.client.listLotHistory())
            .invoke(wire.ListLotHistoryRequest(Some(rival), lotId.toString, "", 2))
            .futureValue
        asHubBot(node.client.placeBid()).invoke(bid(lotId, 150, rival)).futureValue.outcome.isAccepted shouldBe true
        limit(holder, 300)
        // Лимит 250 против 300: война лимитов — одна команда и одно событие с итоговой ценой.
        limit(rival, 250)
        val entries = eventually {
          val first = history()
          first.nextPageToken should not be empty
          val rest = asHubBot(node.client.listLotHistory())
            .invoke(wire.ListLotHistoryRequest(Some(rival), lotId.toString, first.nextPageToken, 2))
            .futureValue
          rest.nextPageToken shouldBe ""
          val all = first.entries ++ rest.entries
          all should have size 3
          all
        }
        val bids = entries.map(_.getBid)
        bids.map(_.participantId) shouldBe Seq(rival.identityId, holder.identityId, holder.identityId)
        bids.map(_.origin.isProxy) shouldBe Seq(false, true, true)
        bids.head.getManual.source shouldBe auction.v1.auction.BidSource.BID_SOURCE_BOT
        val sequences = entries.map(_.sequence)
        sequences shouldBe sequences.sorted
        sequences.distinct should have size 3
        val amounts = bids.flatMap(_.amount).map(_.minorUnits)
        amounts.head shouldBe 150
        amounts(2) should (be > 250L and be <= 300L)
        amounts should not contain 300L
        amounts should not contain 250L
    }

    "answers NOT_FOUND through ListLotHistory for a lot that was never drafted" in withNode { node =>
      statusOf(
        asHubBot(node.client.listLotHistory()).invoke(
          wire.ListLotHistoryRequest(Some(viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)), newId())
        )
      ) shouldBe Status.Code.NOT_FOUND
    }

    "answers NOT_FOUND through GetLot for a lot that was never drafted" in withNode { node =>
      val unknown = UuidV7.generator(Clock.systemUTC())().toString
      statusOf(
        asHubBot(node.client.getLot()).invoke(
          wire.GetLotRequest(Some(viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)), unknown)
        )
      ) shouldBe Status.Code.NOT_FOUND
    }

    "answers a bid below the minimum with the minimum price and leaves the price and the name as they were" in withNode {
      node =>
        val auction = freshAuction()
        val lotId = tradingLot(node, auction)
        val bidder = named(node, auction)
        val refused = asHubBot(node.client.placeBid())
          .invoke(bid(lotId, 95, bidder))
          .futureValue
          .getRefused
        // До первой ставки минимум — сама стартовая цена (PER-618).
        refused.getBidBelowMinimum.minRequired shouldBe Some(MoneyMessage(100, "RUB"))
        currentPrice(node, lotId) shouldBe money(100)
        // Отклонённая ставка имя не замораживает: обещание — «до первой принятой».
        choose(node, bidder, auction, "Пёс").outcome.isAccepted shouldBe true
    }

    "refuses a bid of a participant without a chosen name and leaves the lot untouched" in withNode { node =>
      val auction = freshAuction()
      val lotId = tradingLot(node, auction)
      val stranger = viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)
      // Имя в другом аукционе не в счёт: выбор действует в одном аукционе.
      choose(node, stranger, freshAuction(), "Кот").outcome.isAccepted shouldBe true
      asHubBot(node.client.placeBid())
        .invoke(bid(lotId, 150, stranger))
        .futureValue
        .getRefused
        .reason
        .isDisplayNameNotChosen shouldBe true
      currentPrice(node, lotId) shouldBe money(100)
    }

    "freezes the name after an accepted bid: another name is NameFrozen, the same one succeeds" in withNode { node =>
      val auction = freshAuction()
      val lotId = tradingLot(node, auction)
      val bidder = named(node, auction, "Кот")
      asHubBot(node.client.placeBid()).invoke(bid(lotId, 150, bidder)).futureValue.outcome.isAccepted shouldBe true
      choose(node, bidder, auction, "Пёс").getRefused.reason.isNameFrozen shouldBe true
      choose(node, bidder, auction, "Кот").getAccepted shouldBe
        wire.DisplayName("Кот*", wire.DisplayNameKind.DISPLAY_NAME_KIND_ALIAS, frozen = true)
      asHubBot(node.client.getDisplayNames())
        .invoke(wire.GetDisplayNamesRequest(Some(bidder), auction.value.toString, Seq(bidder.identityId)))
        .futureValue
        .names(bidder.identityId)
        .frozen shouldBe true
    }

    "refuses a proxy limit without a chosen name and freezes the name after an accepted one" in withNode { node =>
      val auction = freshAuction()
      val lotId = tradingLot(node, auction)
      def limit(who: wire.Viewer) =
        asHubBot(node.client.setProxyLimit())
          .invoke(wire.SetProxyLimitRequest(Some(who), lotId.toString, Some(MoneyMessage(300, "RUB")), newId()))
          .futureValue
      limit(viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)).getRefused.reason.isDisplayNameNotChosen shouldBe true
      currentPrice(node, lotId) shouldBe money(100)
      val bidder = named(node, auction, "Кот")
      limit(bidder).outcome.isAccepted shouldBe true
      choose(node, bidder, auction, "Пёс").getRefused.reason.isNameFrozen shouldBe true
    }

    "answers every requested participant by name, and one without a choice by a placeholder" in withNode { node =>
      val auction = freshAuction()
      val chosen = named(node, auction, "Кот")
      val silent = viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)
      val names = asHubBot(node.client.getDisplayNames())
        .invoke(
          wire.GetDisplayNamesRequest(Some(silent), auction.value.toString, Seq(chosen.identityId, silent.identityId))
        )
        .futureValue
        .names
      names.keySet shouldBe Set(chosen.identityId, silent.identityId)
      names(chosen.identityId) shouldBe wire.DisplayName("Кот*", wire.DisplayNameKind.DISPLAY_NAME_KIND_ALIAS)
      names(silent.identityId).kind shouldBe wire.DisplayNameKind.DISPLAY_NAME_KIND_PLACEHOLDER
      names(silent.identityId).text shouldBe s"Участник ${silent.identityId.takeRight(4)}"
    }

    "refuses a viewer without the right to bid and leaves the lot untouched" in withNode { node =>
      val lotId = tradingLot(node)
      val call =
        asHubBot(node.client.placeBid()).invoke(bid(lotId, 150, viewer(AccessRightMessage.ACCESS_RIGHT_ACCESS_HUB)))
      statusOf(call) shouldBe Status.Code.PERMISSION_DENIED
      currentPrice(node, lotId) shouldBe money(100)
    }

    "refuses a call without a caller token before the lot is reached" in withNode { node =>
      val lotId = tradingLot(node)
      statusOf(node.client.placeBid(bid(lotId, 150, viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)))) shouldBe
        Status.Code.UNAUTHENTICATED
      currentPrice(node, lotId) shouldBe money(100)
    }

    "answers NOT_FOUND to a bid on a lot that was never drafted" in withNode { node =>
      val unknown = UuidV7.generator(Clock.systemUTC())()
      val call =
        asHubBot(node.client.placeBid()).invoke(bid(unknown, 150, viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)))
      statusOf(call) shouldBe Status.Code.NOT_FOUND
    }

    "creates a lot card for an administrator and answers the stored card" in withNode { node =>
      val admin = viewer(AccessRightMessage.ACCESS_RIGHT_RUN_AUCTIONS)
      val lotId = UuidV7.generator(Clock.systemUTC())().toString
      val created = asHubBot(node.client.createLotCard())
        .invoke(wire.CreateLotCardRequest(Some(admin), lotId, "Лот", "описание"))
        .futureValue
      created.getAccepted shouldBe wire.LotCard("Лот", "описание")
      val conflict = asHubBot(node.client.createLotCard())
        .invoke(wire.CreateLotCardRequest(Some(admin), lotId, "Другой", ""))
        .futureValue
      conflict.getRefused.reason.isCardConflict shouldBe true
    }

    "refuses to edit the card of a sold lot and of one closed without a sale, and still edits a title before trading opens" in withNode {
      node =>
        val admin = viewer(AccessRightMessage.ACCESS_RIGHT_RUN_AUCTIONS, AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)

        val draftId = UuidV7.generator(Clock.systemUTC())()
        createCard(node, admin, draftId, "Лот")
        draft(node, draftId)
        editTitle(node, admin, draftId, "Новое").getAccepted.title shouldBe "Новое"
        eventually {
          cardTitle(node, admin, draftId) shouldBe "Новое"
        }

        val unsoldId = tradingLot(node)
        createCard(node, admin, unsoldId, "Лот")
        close(node, unsoldId, 4)
        editTitle(node, admin, unsoldId, "Другое").getRefused.reason.isCardClosed shouldBe true
        eventually {
          cardTitle(node, admin, unsoldId) shouldBe "Лот"
        }

        val soldId = tradingLot(node)
        createCard(node, admin, soldId, "Лот")
        bidOn(node, soldId)
        close(node, soldId, 5)
        val replaced = asHubBot(node.client.editLotCard())
          .invoke(
            wire
              .EditLotCardRequest(Some(admin), soldId.toString, "Другое", "текст")
              .withReplaceImage(upload(IArray.genericWrapArray(TestImages.png()).toArray))
          )
          .futureValue
        replaced.getRefused.reason.isCardClosed shouldBe true
        eventually {
          cardTitle(node, admin, soldId) shouldBe "Лот"
        }
    }

    "writes a lot image at the limit through the wire and reads the same bytes back with their version" in withNode {
      node =>
        val admin = viewer(AccessRightMessage.ACCESS_RIGHT_RUN_AUCTIONS, AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)
        val lotId = tradingLot(node)
        val atLimit = IArray.genericWrapArray(TestImages.jpeg(LotImage.MaxBytes)).toArray
        val created = asHubBot(node.client.createLotCard())
          .invoke(
            wire.CreateLotCardRequest(Some(admin), lotId.toString, "Лот", "", Some(upload(atLimit)))
          )
          .futureValue
        val version = created.getAccepted.image.map(_.version).getOrElse(fail("the card has no image"))

        // Лот виден изображению тогда же, когда GetLot: после того как проекция записала его в read model.
        val read = eventually {
          asHubBot(node.client.getLotImage()).invoke(wire.GetLotImageRequest(Some(admin), lotId.toString)).futureValue
        }
        read.content.toByteArray shouldBe atLimit
        read.mediaType shouldBe "image/jpeg"
        read.version shouldBe version
        asHubBot(node.client.getLot())
          .invoke(wire.GetLotRequest(Some(admin), lotId.toString))
          .futureValue
          .card
          .flatMap(_.image) shouldBe Some(wire.LotImageRef(version))

        // Сразу за пределом и крупнее умолчания pekko-http в 8 MiB: оба получают именованный отказ, а не сбой транспорта.
        for (size <- Seq(LotImage.MaxBytes + 1, 12 * 1024 * 1024)) {
          val oversized = IArray.genericWrapArray(TestImages.jpeg(size)).toArray
          val refused = asHubBot(node.client.editLotCard())
            .invoke(wire.EditLotCardRequest(Some(admin), lotId.toString, "Лот", "").withReplaceImage(upload(oversized)))
            .futureValue
          refused.getRefused.reason.imageTooLarge shouldBe Some(wire.ImageTooLarge(LotImage.MaxBytes.toLong))
        }

        val replaced = asHubBot(node.client.editLotCard())
          .invoke(
            wire
              .EditLotCardRequest(Some(admin), lotId.toString, "Лот", "")
              .withReplaceImage(upload(IArray.genericWrapArray(TestImages.png()).toArray))
          )
          .futureValue
        val reread =
          asHubBot(node.client.getLotImage()).invoke(wire.GetLotImageRequest(Some(admin), lotId.toString)).futureValue
        reread.mediaType shouldBe "image/png"
        reread.version should not be version
        Some(reread.version) shouldBe replaced.getAccepted.image.map(_.version)
    }

    "adds and removes lot photos through the wire and reads each one back by its id" in withNode { node =>
      val admin = viewer(AccessRightMessage.ACCESS_RIGHT_RUN_AUCTIONS, AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)
      val lotId = tradingLot(node)
      val cover = IArray.genericWrapArray(TestImages.jpeg(fill = 1)).toArray
      val second = IArray.genericWrapArray(TestImages.png(fill = 2)).toArray
      asHubBot(node.client.createLotCard())
        .invoke(wire.CreateLotCardRequest(Some(admin), lotId.toString, "Лот", "", Some(upload(cover))))
        .futureValue
        .outcome
        .isAccepted shouldBe true
      val photoId = newId()

      val added = asHubBot(node.client.addLotPhoto())
        .invoke(wire.AddLotPhotoRequest(Some(admin), lotId.toString, photoId, Some(upload(second))))
        .futureValue
        .getAccepted
      added.photos.map(_.photoId).lastOption shouldBe Some(photoId)
      added.photos.headOption.map(_.version) shouldBe added.image.map(_.version)

      val read = eventually {
        asHubBot(node.client.getLotPhoto())
          .invoke(wire.GetLotPhotoRequest(Some(admin), lotId.toString, photoId))
          .futureValue
      }
      read.content.toByteArray shouldBe second
      read.mediaType shouldBe "image/png"
      asHubBot(node.client.getLot())
        .invoke(wire.GetLotRequest(Some(admin), lotId.toString))
        .futureValue
        .card
        .map(_.photos) shouldBe Some(added.photos)

      val coverId = added.photos.headOption.map(_.photoId).getOrElse(fail("no cover"))
      val removed = asHubBot(node.client.removeLotPhoto())
        .invoke(wire.RemoveLotPhotoRequest(Some(admin), lotId.toString, coverId))
        .futureValue
        .getAccepted
      removed.photos.map(_.photoId) shouldBe Seq(photoId)
      removed.image.map(_.version) shouldBe Some(read.version)
      statusOf(
        asHubBot(node.client.getLotPhoto()).invoke(wire.GetLotPhotoRequest(Some(admin), lotId.toString, coverId))
      ) shouldBe Status.Code.NOT_FOUND
      asHubBot(node.client.getLotImage())
        .invoke(wire.GetLotImageRequest(Some(admin), lotId.toString))
        .futureValue
        .content
        .toByteArray shouldBe second
    }

    "answers NOT_FOUND through GetLotImage for a lot without an image and for one the read model does not hold" in
      withNode { node =>
        val reader = viewer(AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)
        val bare = tradingLot(node)
        eventually {
          asHubBot(node.client.getLot()).invoke(wire.GetLotRequest(Some(reader), bare.toString)).futureValue
        }
        statusOf(
          asHubBot(node.client.getLotImage()).invoke(wire.GetLotImageRequest(Some(reader), bare.toString))
        ) shouldBe Status.Code.NOT_FOUND
        // Карточка с изображением есть, а лота в read model нет: изображение не видно, как и лот.
        val cardOnly = UuidV7.generator(Clock.systemUTC())().toString
        val admin = viewer(AccessRightMessage.ACCESS_RIGHT_RUN_AUCTIONS, AccessRightMessage.ACCESS_RIGHT_PLACE_BIDS)
        asHubBot(node.client.createLotCard())
          .invoke(
            wire.CreateLotCardRequest(
              Some(admin),
              cardOnly,
              "Лот",
              "",
              Some(upload(IArray.genericWrapArray(TestImages.jpeg()).toArray))
            )
          )
          .futureValue
          .outcome
          .isAccepted shouldBe true
        statusOf(
          asHubBot(node.client.getLotImage()).invoke(wire.GetLotImageRequest(Some(reader), cardOnly))
        ) shouldBe Status.Code.NOT_FOUND
      }
  }

  private def upload(bytes: Array[Byte]): wire.LotImageUpload = wire.LotImageUpload(ByteString.copyFrom(bytes))
}
