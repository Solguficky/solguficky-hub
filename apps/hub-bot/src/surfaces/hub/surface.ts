import { createAchievementsClient } from "../../core/achievements/client.js";
import { reportAchievementsFailure } from "../../core/achievements/failures.js";
import {
  reportLiveEditFailure,
  reportWatchFailure,
} from "../../core/auction/live-failures.js";
import { createAuctionWatches } from "../../core/auction/watch.js";
import { createEditLimiter } from "../../core/bot/edit-limiter.js";
import {
  createDeliverNotification,
  startNatsDelivery,
} from "../../core/delivery/index.js";
import { countFailure } from "../../core/failures.js";
import { createMediaChat } from "../../core/media-chat.js";
import { createChatCommandsSync } from "../../core/menu-commands.js";
import {
  createFinalNoticeRender,
  isFinalNotice,
} from "../../core/notifications/final-notice.js";
import {
  createInvoiceNoticeRender,
  isInvoiceNotice,
} from "../../core/notifications/invoice-notice.js";
import {
  createLotNoticeRender,
  isLotNotice,
  type LotNoticeReads,
  logMissingTitle,
} from "../../core/notifications/lot-notice.js";
import {
  createAnnouncementPhotos,
  logMissingAnnouncementPhoto,
} from "../../core/notifications/organizer-announcement.js";
import {
  createStepWindowNoticeRender,
  isStepWindowNotice,
} from "../../core/notifications/step-window-notice.js";
import type { SurfaceDefinition } from "../../core/process.js";
import { rpcMeta } from "../../core/rpc-metadata.js";
import { serviceNames } from "../../core/service.js";
import { createUuidV7 } from "../../core/uuid-v7.js";
import { createDispatcher } from "./application/dispatcher.js";
import { createAuctionClient } from "./auction/client.js";
import { communityDay } from "./community-time.js";
import { readHubConfig } from "./config.js";
import {
  createAccessRequestRender,
  logBodyMissing,
} from "./delivery/access-request.js";
import { decodeNotification } from "./delivery/notification.js";
import { createFloorRoomBus } from "./floor-room-bus.js";
import { createIdentityClient } from "./identity/client.js";
import { createLiveScreensNats } from "./live-screens-nats.js";
import { createMeetupsClient } from "./meetups/client.js";
import { createNotificationsClient } from "./notifications/client.js";
import { createAnnouncementPostRegistry } from "./presentation/announcement-posts-kv.js";
import { createBot } from "./presentation/bot.js";
import { botCommands, communityChatCommands } from "./presentation/commands.js";
import { createCommunityChat } from "./presentation/community-chat.js";
import {
  createNotificationApi,
  createNotificationSender,
} from "./presentation/notification-message.js";
import { releaseTraceDay } from "./presentation/screens/release-notes.js";
import { toReleaseTrace } from "./release-lines.js";
import { startReleaseNotesReport } from "./release-report.js";

// Поверхность хаба (ADR-064, п. 18): процесс с `BOT_SURFACE=hub`. Здесь — её
// клиенты, бот и разбор её веток уведомлений; процесс вокруг них общий
// (`src/core/process.ts`).
export const hubSurface: SurfaceDefinition = ({
  env,
  config,
  logger,
  tracing,
  releaseNotes,
  build,
}) => {
  const loaded = readHubConfig(env);
  if (!loaded.ok) return loaded;
  const hub = loaded.config;
  const { token, serviceToken, environment, communityTimeZone } = config;
  // Чат медиа ботов (ADR-057, дополнение 2026-10-27): своё фото или видео
  // объявления аукциона (PER-776) публикуется в него и показывается оттуда.
  const mediaChat = createMediaChat({
    channelId: config.mediaChannelId,
    logger,
  });
  const meetups = createMeetupsClient(hub.meetupsUrl, {
    communityTimeZone,
    tracing,
    serviceToken,
  });
  const achievements =
    hub.achievementsUrl === undefined
      ? undefined
      : createAchievementsClient(hub.achievementsUrl, {
          tracing,
          serviceToken,
          onFailure: (cause, meta) =>
            reportAchievementsFailure({
              logger,
              cause,
              ...(meta === undefined ? {} : { meta }),
            }),
        });
  const notifications = createNotificationsClient(hub.notificationsUrl, {
    tracing,
    serviceToken,
  });
  // День сообщества считается тем же поясом, что и у Meetups: иначе граница
  // «прошедшей» даты разойдётся с той, по которой сходка уходит в архив.
  const today = () => communityDay(new Date(), communityTimeZone);
  // Отказ `GetDisplayNames` дерево гасит, и карточка лота остаётся без имени;
  // запись на warn делает деградацию видимой.
  const auction =
    hub.auctionUrl === undefined
      ? undefined
      : createAuctionClient(hub.auctionUrl, {
          tracing,
          serviceToken,
          onNamesRefused: (cause, meta) =>
            logger.warn("auction display names unavailable", {
              ...(meta?.requestId === undefined
                ? {}
                : { request_id: meta.requestId }),
              error: cause instanceof Error ? cause.message : String(cause),
            }),
          // Лента без кнопки «Розыгрыш» — деградация, а не отказ экрана.
          onRaffleRefused: (cause, meta) =>
            logger.warn("raffle unavailable", {
              ...(meta?.requestId === undefined
                ? {}
                : { request_id: meta.requestId }),
              error_category: "dependency_unavailable",
              error: cause instanceof Error ? cause.message : String(cause),
            }),
        });
  if (auction === undefined) {
    logger.info("AUCTION_GRPC_URL is not set: meetup auctions are off");
  }
  // Клиент Auction один в трёх ролях диспетчера: оболочка сходки, форма
  // лота и пульт аукциона администратора. Identity создаётся до диспетчера:
  // пульт спрашивает у него настоящий аккаунт победителя (PER-648).
  const identity = createIdentityClient(config.identityUrl, {
    communityTimeZone,
    tracing,
    serviceToken,
    // Настоящий аккаунт победителя гасит экран, и карточка остаётся с
    // псевдонимом (PER-648); warn делает деградацию видимой.
    onParticipantUsernameRefused: (failure) =>
      logger.warn("participant username unavailable", {
        ...(failure.requestId === undefined
          ? {}
          : { request_id: failure.requestId }),
        error_category:
          failure.code === undefined ? "dependency_unavailable" : "invariant",
        error:
          failure.code ??
          (failure.cause instanceof Error
            ? failure.cause.message
            : String(failure.cause)),
      }),
  });
  // Состав зала помощника (PER-816): bucket KV, соединение открывается при
  // первом обращении к экрану «Ставки зала».
  const floorRoom = createFloorRoomBus(config.natsUrl);
  const dispatcher = createDispatcher(
    meetups,
    notifications,
    today,
    auction,
    auction,
    auction === undefined
      ? undefined
      : {
          auctions: auction,
          timeZone: communityTimeZone,
          usernames: identity,
          room: floorRoom.store,
          members: identity,
          // Приём объявления аукциона (PER-765) — Notifications.
          announcements: notifications.announcements,
          media: mediaChat.enabled,
        },
    releaseNotes,
  );
  const releaseReport = startReleaseNotesReport({
    recordIds: releaseNotes.idsFor("hub"),
    logger,
    report: async (recordIds) => {
      const reported = await notifications.reportReleaseNotes(recordIds);
      if (reported.kind === "ok") return { kind: "ok" };
      return {
        kind: "failed",
        cause: "cause" in reported ? reported.cause : new Error(reported.kind),
      };
    },
  });
  // Карточки финала (PER-336): поток аукциона и темп правок живут столько же,
  // сколько процесс, и гасятся до клиентов.
  const watches =
    auction === undefined
      ? undefined
      : createAuctionWatches({
          source: auction.watch,
          onError: (_auctionId, cause, failure) =>
            reportWatchFailure(logger, cause, failure),
        });
  // Открытые пульт ведущего и «Ставки зала» переживают рестарт (PER-815):
  // записи лежат в bucket'е, который объявляет платформа.
  const liveScreens =
    watches === undefined
      ? undefined
      : createLiveScreensNats({
          url: config.natsUrl,
          service: serviceNames.hub,
          logger,
        });
  // Постоянный реестр постов анонсов (PER-926): правка доступна только для
  // постов, чьё происхождение записано при публикации.
  const announcementPostsRegistry = createAnnouncementPostRegistry({
    url: config.natsUrl,
    service: serviceNames.hub,
    logger,
  });
  const limiter = createEditLimiter({
    onError: (_key, cause) =>
      reportLiveEditFailure(
        logger,
        cause instanceof Error ? cause.message : String(cause),
        "unexpected",
      ),
  });
  // Чат сообщества (ADR-078, п. 2): допуск групп и невидимые команды в его
  // scope: сходки и события, у бота с Auction и без него (PER-884).
  const communityChat =
    hub.communityChatId === undefined
      ? undefined
      : createCommunityChat({
          chatId: hub.communityChatId,
          commands: communityChatCommands,
          logger,
        });
  // Один кэш записанных списков команд чата на бота и отправитель уведомлений
  // (PER-952): `preset-granted` пишет `/manage` через него, поэтому следующее
  // действие администратора видит запись и возвращает `/rewind`.
  const chatCommandsSync = createChatCommandsSync(logger);
  const bot = createBot({
    token,
    dispatcher,
    identity,
    logger,
    chatCommandsSync,
    tracing,
    presentation: config.presentation,
    environment,
    faq: hub.faq,
    hall: hub.hall,
    today,
    build,
    mediaChat,
    ...(communityChat === undefined ? {} : { communityChat }),
    announcementPostsRegistry,
    ...(hub.auctionBotUsername === undefined
      ? {}
      : { auctionBotUsername: hub.auctionBotUsername }),
    ...(hub.supportBotUsername === undefined
      ? {}
      : { supportBotUsername: hub.supportBotUsername }),
    ...(hub.rewindUrl === undefined ? {} : { rewindUrl: hub.rewindUrl }),
    communityTimeZone,
    ...(auction === undefined
      ? {}
      : {
          auction,
          ...(achievements === undefined
            ? {}
            : { achievements: achievements.port }),
          ...(watches === undefined
            ? {}
            : {
                live: {
                  watches,
                  limiter,
                  ...(liveScreens === undefined
                    ? {}
                    : {
                        screens: (kind) => liveScreens.screens(kind),
                        watchStore: liveScreens.watches(),
                        legacyBroadcasts: liveScreens.legacyBroadcasts(),
                      }),
                  names: {
                    getDisplayNames: (request) =>
                      auction
                        .screenPorts(rpcMeta({ requestId: createUuidV7() }))
                        .auction.getDisplayNames(request),
                  },
                },
              }),
          // Избранное — лоты аукциона: без Auction его нечем показать.
          // Отказ списка карточка гасит, и запись на warn делает это видимым.
          favorites: (meta) =>
            notifications.favorites(meta, (cause) =>
              logger.warn("favorite lots unavailable", {
                ...(meta?.requestId === undefined
                  ? {}
                  : { request_id: meta.requestId }),
                error_category: "dependency_unavailable",
                error: cause instanceof Error ? cause.message : String(cause),
              }),
            ),
          proxyExplainer: (meta) =>
            notifications.proxyExplainer(meta, (cause) =>
              logger.warn("proxy explainer mark unavailable", {
                ...(meta?.requestId === undefined
                  ? {}
                  : { request_id: meta.requestId }),
                error_category: "dependency_unavailable",
                error: cause instanceof Error ? cause.message : String(cause),
              }),
            ),
        }),
  });
  // Без Auction аукционных фактов нет, а пришедший всё равно уходит — без
  // названия и без кнопки частоты: её экран живёт в расширении аукциона.
  const noticeReads: LotNoticeReads | undefined =
    auction === undefined
      ? undefined
      : {
          holdsPlaceBids: (identityId, requestId) =>
            identity.holdsPlaceBids(
              identityId,
              requestId === undefined ? undefined : rpcMeta({ requestId }),
            ),
          lotInfo: (identityId, lotId, requestId) =>
            auction.lotInfo(
              identityId,
              lotId,
              requestId === undefined ? undefined : rpcMeta({ requestId }),
            ),
          outbidOrigin: (identityId, lotId, minorUnits, requestId) =>
            auction.outbidOrigin(
              identityId,
              lotId,
              minorUnits,
              requestId === undefined ? undefined : rpcMeta({ requestId }),
            ),
          finalActiveLot: (identityId, auctionId, requestId) =>
            auction.finalActiveLot(
              identityId,
              auctionId,
              requestId === undefined ? undefined : rpcMeta({ requestId }),
            ),
          auctionFinalAt: (identityId, auctionId, requestId) =>
            auction.auctionFinalAt(
              identityId,
              auctionId,
              requestId === undefined ? undefined : rpcMeta({ requestId }),
            ),
        };
  const renderLot = createLotNoticeRender({
    reads: noticeReads,
    onTitleMissing: logMissingTitle(logger),
    frequencyButton: auction !== undefined,
    timeZone: communityTimeZone,
  });
  // Анонс финала (PER-478) — тот же общий рендер и те же чтения, что у бота
  // аукциона; у отправителя он едет видом вести о лоте.
  const renderFinal = createFinalNoticeRender({
    reads: noticeReads,
    onTitleMissing: logMissingTitle(logger),
    timeZone: communityTimeZone,
  });
  // Начало окна «Счастливых часов» (PER-616) — тот же общий рендер и те же
  // чтения, что у бота аукциона: право получателя у Identity, названия лотов
  // окна у Auction.
  const renderStepWindow = createStepWindowNoticeRender({
    reads: noticeReads,
    onTitleMissing: logMissingTitle(logger),
    timeZone: communityTimeZone,
  });
  // Напоминание о счёте (PER-322) — тот же общий рендер, что у бота аукциона:
  // права не спрашивает, название лота — подсказка.
  const renderInvoice = createInvoiceNoticeRender({
    reads: noticeReads,
    onTitleMissing: logMissingTitle(logger),
    timeZone: communityTimeZone,
  });
  // Оповещение о заявке несёт её тело (PER-634): карточку бот читает при
  // доставке из очереди правами получателя, тем же вызовом, что экран заявки.
  const renderAccessRequest = createAccessRequestRender({
    read: (identityId, queue, after, requestId) =>
      identity.readApplicationQueue(
        { identityId },
        queue,
        after,
        requestId === undefined ? undefined : rpcMeta({ requestId }),
      ),
    now: Date.now,
    onBodyMissing: logBodyMissing(logger),
  });
  // Фото лота объявления аукциона (PER-765) — правами получателя: адресата
  // выбрал издатель по праву ставок. Без Auction объявление уходит текстом.
  const announcementPhotos =
    auction === undefined
      ? undefined
      : createAnnouncementPhotos(async (photo, identityId) => {
          const image = await auction.getLotPhoto(
            { identityId, rights: ["place-bids"] },
            photo,
          );
          if (image.kind !== "ok") {
            throw new Error(`lot photo ${image.kind}`);
          }
          return {
            content: image.content,
            mediaType: "",
            version: image.version,
          };
        }, logMissingAnnouncementPhoto(logger));
  const sender = createNotificationSender(
    createNotificationApi(token, environment),
    hub.auctionBotUsername,
    today,
    communityTimeZone,
    announcementPhotos,
    // Выключенный чат медиа не пишет отказ на каждого получателя: пост тогда
    // уходит текстом молча.
    mediaChat.enabled ? mediaChat : undefined,
    chatCommandsSync,
  );
  return {
    ok: true,
    config: {
      bot,
      // `/rewind` не входит в глобальный список: его получает только личный чат
      // держателя access_hub, когда адрес задан (PER-952).
      commands: botCommands,
      ...(communityChat === undefined
        ? {}
        : {
            registerChatCommands: () => communityChat.registerCommands(bot.api),
          }),
      startDelivery: (options) =>
        startNatsDelivery({
          ...options,
          countFailure,
          decode: decodeNotification,
          deliver: (journal) =>
            createDeliverNotification({
              journal,
              recipients: {
                resolveTelegramUserId: (identityId, requestId) =>
                  identity.resolveTelegramUserId(
                    identityId,
                    requestId === undefined
                      ? undefined
                      : rpcMeta({ requestId }),
                  ),
              },
              // Вести хаба рисует отправитель, соседи им не нужны. Весть о лоте
              // и анонс финала собирают общие рендеры двух ботов (PER-598,
              // PER-478): право получателя у Identity и название лота у
              // Auction. Оповещение о заявке читает её карточку у Identity
              // (PER-634).
              render: async (content, context) => {
                if (content.kind === "release-summary") {
                  const day = releaseTraceDay(
                    content.summarizedAt,
                    communityTimeZone,
                    today(),
                  );
                  if (day === undefined) {
                    return {
                      kind: "rejected",
                      cause: new Error("release summary date"),
                    };
                  }
                  return toReleaseTrace(
                    releaseNotes,
                    content.recordIds,
                    content.summaryId,
                    day,
                  );
                }
                if (content.kind === "access-requested") {
                  return renderAccessRequest(content, context);
                }
                if (isInvoiceNotice(content)) {
                  const rendered = await renderInvoice(content, context);
                  return rendered.kind === "ready"
                    ? {
                        kind: "ready",
                        message: {
                          kind: "invoice-notice" as const,
                          view: rendered.message,
                        },
                      }
                    : rendered;
                }
                // Объявление аукциона (PER-765): фото лота отправитель читает
                // правами получателя.
                if (content.kind === "organizer-announcement") {
                  return {
                    kind: "ready",
                    message: { ...content, viewerId: context.recipientId },
                  };
                }
                if (
                  !isLotNotice(content) &&
                  !isFinalNotice(content) &&
                  !isStepWindowNotice(content)
                ) {
                  return { kind: "ready", message: content };
                }
                const rendered = isFinalNotice(content)
                  ? await renderFinal(content, context)
                  : isStepWindowNotice(content)
                    ? await renderStepWindow(content, context)
                    : await renderLot(content, context);
                return rendered.kind === "ready"
                  ? {
                      kind: "ready",
                      message: {
                        kind: "lot-notice" as const,
                        view: rendered.message,
                      },
                    }
                  : rendered;
              },
              sender,
            }),
        }),
      close() {
        void floorRoom.close();
        releaseReport.close();
        limiter.close();
        watches?.close();
        void liveScreens?.close();
        void announcementPostsRegistry.close();
        identity.close();
        meetups.close();
        achievements?.close();
        notifications.close();
        auction?.close();
      },
      // Без имени бота аукциона экран каналов отдаёт только ссылку хаба: по
      // записи старта видно, задумано это или настройка потерялась.
      startFields: {
        auction_bot_links: hub.auctionBotUsername !== undefined,
        // Без чата сообщества бот групп не обрабатывает и из них не выходит.
        community_chat: communityChat !== undefined,
      },
    },
  };
};
