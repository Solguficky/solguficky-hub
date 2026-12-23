package auction.testkit

import io.grpc.Status
import meetups.v1.meetups.MeetupLifecycle
import meetups.v1.meetups.MeetupVisibility
import meetups.v1.meetups_service as wire
import org.apache.pekko.actor.typed.ActorSystem
import org.apache.pekko.grpc.GrpcServiceException
import org.apache.pekko.http.scaladsl.Http

import scala.concurrent.Await
import scala.concurrent.Future
import scala.concurrent.duration.*

/**
 * Meetups для сервиса, запущенного отдельным процессом: настоящий gRPC-сервер в JVM теста, который на
 * `CheckMeetupAuthority` подтверждает одного человека и в отношении «ведущий аукциона» (`AUCTION_RUNNER`, ADR-070), и в
 * отношении ведущего сходки (`COMMUNITY_ADMINISTRATOR` или `ORGANIZER`, ADR-070/ADR-076, дополнения 2026-12-09), а
 * остальным отвечает `PERMISSION_DENIED`, как Meetups. Так залп через процесс заодно доказывает, что Auction спрашивает
 * именно допустимые отношения. С правом приходит состояние сходки — запланирована и видна, как у сходки, у которой
 * открывают торги (ADR-047, дополнение 2026-10-12): без него команды администратора отвечали бы `UNAVAILABLE`. Токен
 * Auction он не сверяет: провод Auction → Meetups держат L0 адаптера и контур, а здесь нужен только ответ о праве. На
 * `GetMeetupStanding` экрана зала сходка та же — запланирована и видна. Остальные методы отвечают `UNIMPLEMENTED`:
 * сервис их не зовёт.
 */
final class MeetupsStub private (binding: Http.ServerBinding) {

  def url: String = s"http://127.0.0.1:${binding.localAddress.getPort}"

  def stop(): Unit = Await.result(binding.unbind(), 10.seconds)
}

object MeetupsStub {

  def start(administrator: String)(using system: ActorSystem[?]): MeetupsStub = {
    val handler = wire.MeetupsServiceHandler(Service(administrator))
    MeetupsStub(Await.result(Http().newServerAt("127.0.0.1", 0).bind(handler), 10.seconds))
  }

  private final class Service(administrator: String) extends wire.MeetupsService {
    private def unused[T]: Future[T] = Future.failed(new GrpcServiceException(Status.UNIMPLEMENTED))

    def checkMeetupAuthority(in: wire.CheckMeetupAuthorityRequest): Future[wire.MeetupAuthority] = {
      val accepted = in.acceptedRelations.toSet
      val allowed =
        accepted.contains(wire.MeetupRelation.MEETUP_RELATION_AUCTION_RUNNER) ||
          accepted.contains(wire.MeetupRelation.MEETUP_RELATION_COMMUNITY_ADMINISTRATOR) ||
          accepted.contains(wire.MeetupRelation.MEETUP_RELATION_ORGANIZER)
      if (in.identityId == administrator && allowed)
        Future.successful(
          wire.MeetupAuthority(MeetupLifecycle.MEETUP_LIFECYCLE_PLANNED, MeetupVisibility.MEETUP_VISIBILITY_VISIBLE)
        )
      else Future.failed(new GrpcServiceException(Status.PERMISSION_DENIED))
    }

    def getMeetupStanding(in: wire.GetMeetupStandingRequest): Future[wire.MeetupStanding] =
      Future.successful(
        wire.MeetupStanding(MeetupLifecycle.MEETUP_LIFECYCLE_PLANNED, MeetupVisibility.MEETUP_VISIBILITY_VISIBLE)
      )

    def createMeetupDraft(in: wire.CreateMeetupDraftRequest) = unused
    def changeMeetupAttributes(in: wire.ChangeMeetupAttributesRequest) = unused
    def setMeetupSchedule(in: wire.SetMeetupScheduleRequest) = unused
    def publishMeetup(in: wire.PublishMeetupRequest) = unused
    def scheduleMeetupPublication(in: wire.ScheduleMeetupPublicationRequest) = unused
    def cancelMeetupPublication(in: wire.CancelMeetupPublicationRequest) = unused
    def unpublishMeetup(in: wire.UnpublishMeetupRequest) = unused
    def cancelMeetup(in: wire.CancelMeetupRequest) = unused
    def attachMaterial(in: wire.AttachMaterialRequest) = unused
    def removeMaterial(in: wire.RemoveMaterialRequest) = unused
    def reorderMaterials(in: wire.ReorderMaterialsRequest) = unused
    def markMeetupHeld(in: wire.MarkMeetupHeldRequest) = unused
    def listVisibleMeetups(in: wire.ListVisibleMeetupsRequest) = unused
    def listArchivedMeetups(in: wire.ListArchivedMeetupsRequest) = unused
    def getMeetup(in: wire.GetMeetupRequest) = unused
    def listMeetupStates(in: wire.ListMeetupStatesRequest) = unused
    def appointMeetupOrganizer(in: wire.AppointMeetupOrganizerRequest) = unused
    def dismissMeetupOrganizer(in: wire.DismissMeetupOrganizerRequest) = unused
    def leaveMeetupOrganizers(in: wire.LeaveMeetupOrganizersRequest) = unused
    def confirmMeetupContact(in: wire.ConfirmMeetupContactRequest) = unused
    def getMeetupAttendees(in: wire.GetMeetupAttendeesRequest) = unused
    def addMeetupAttendee(in: wire.AddMeetupAttendeeRequest) = unused
    def removeMeetupAttendee(in: wire.RemoveMeetupAttendeeRequest) = unused
    def declineOwnAttendance(in: wire.DeclineOwnAttendanceRequest) = unused
    def returnOwnAttendance(in: wire.ReturnOwnAttendanceRequest) = unused
    def claimPendingAttendance(in: wire.ClaimPendingAttendanceRequest) = unused
    def acknowledgeClaimedAttendance(in: wire.AcknowledgeClaimedAttendanceRequest) = unused
    def confirmMeetupAttendees(in: wire.ConfirmMeetupAttendeesRequest) = unused
  }
}
