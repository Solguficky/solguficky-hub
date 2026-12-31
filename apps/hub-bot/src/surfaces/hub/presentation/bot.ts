import { Code, ConnectError } from "@connectrpc/connect";
import {
  type Bot,
  GrammyError,
  HttpError,
  InlineKeyboard,
  InputFile,
} from "grammy";
import { defaultFaq, type FaqContent } from "../../../auction-faq.js";
import type { HallLinks } from "../../../auction-hall.js";
import { promoUnavailableText } from "../../../auction-promo.js";
import type { AchievementsPort } from "../../../auction-ui/index.js";
import {
  type ApplicationQueue,
  type AuctionBlock,
  type AuctionPort,
  type AuctionResult,
  type AuctionScreenBody,
  type AuctionUpdate,
  encodeAuctionCallback,
  type FavoritesPort,
  FinalBidReadUnavailable,
  isAuctionQuestion,
  type LotImagePort,
  type ProxyExplainerPort,
  parseAuctionCallback,
  previewLot,
  replacesAuctionQuestion,
  type Viewer,
} from "../../../auction-ui/index.js";
import {
  closeLegacyBroadcasts,
  createLegacyBroadcastCloser,
  LEGACY_BROADCAST_STOP_DATA,
} from "../../../core/auction/legacy-broadcasts.js";
import type { LegacyBroadcastStore } from "../../../core/auction/legacy-broadcasts-kv.js";
import {
  createLiveCards,
  keepWatching,
  type LiveCardEntry,
  type LiveCards,
  type LiveEditOutcome,
  liveCardOf,
  liveEditFailure,
  type WatchStore,
} from "../../../core/auction/live-cards.js";
import {
  reportLiveConsoleFailure,
  reportLiveEditFailure,
  reportLiveRestore,
} from "../../../core/auction/live-failures.js";
import {
  loadLotPhoto,
  richPhotoFileIds,
  richPhotoId,
} from "../../../core/auction/lot-photos.js";
import { auctionRootFrom } from "../../../core/auction/origin.js";
import type { AuctionWatches } from "../../../core/auction/watch.js";
import type { EditLimiter } from "../../../core/bot/edit-limiter.js";
import { createBotShell, type ShellContext } from "../../../core/bot/shell.js";
import { markUpdateFailed } from "../../../core/bot/tracing.js";
import { type BuildInfo, localBuild } from "../../../core/build-info.js";
import {
  defaultTelegramEnvironment,
  type TelegramEnvironment,
} from "../../../core/config.js";
import {
  applyLabel,
  createHintedAlbums,
  strayHintText,
  supportBotLink,
  supportLabel,
  withSourceCode,
} from "../../../core/entry.js";
import { countFailure, type FailureCategory } from "../../../core/failures.js";
import type { LogFields, Logger } from "../../../core/logging.js";
import type { MediaChat } from "../../../core/media-chat.js";
import {
  type ChatCommandsSync,
  createChatCommandsSync,
} from "../../../core/menu-commands.js";
import {
  createAnnouncementPhotos,
  logMissingAnnouncementPhoto,
  sendOrganizerAnnouncement,
} from "../../../core/notifications/organizer-announcement.js";
import {
  type AuctionNotificationChange,
  auctionNotificationsToast,
} from "../../../core/notifications/outbid.js";
import type { RpcMetadata } from "../../../core/rpc-metadata.js";
import type { Tracing } from "../../../core/tracing.js";
import { createUuidV7, uuidV7Of } from "../../../core/uuid-v7.js";
import { rewindUnavailableText } from "../../../rewind.js";
import type {
  AnnouncementAudience,
  AnnouncementTemplate,
  ButtonChoice,
} from "../application/auction-announcements.js";
import { acceptsLots } from "../application/auction-console.js";
import {
  broadcastBodyLimit,
  checkBroadcastBody,
} from "../application/broadcasts.js";
import type { Dispatcher } from "../application/dispatcher.js";
import { fingerprint } from "../application/fingerprint.js";
import { periodRef } from "../application/happy-hours.js";
import {
  decideHubAccess,
  type HubAccess,
  hubAccessErrors,
  hubAccessText,
  hubWelcome,
  invitationOnlyHub,
} from "../application/hub-access.js";
import { isSold, lotCurrency, lotPhotoIdOf } from "../application/lot-form.js";
import {
  type CommunityToday,
  formatLocalMoment,
  formatSchedule,
  utcToday,
} from "../application/meetup-form.js";
import type {
  AuctionWeek,
  BroadcastAudience,
  ConsoleSection,
  ConsoleSort,
  DeepLink,
  ExecuteRequest,
  ExecuteResult,
  FinalAskError,
  FinalTimeAskError,
  FormField,
  HappyHourField,
  LotAmount,
  LotAskError,
  LotFormView,
  LotQuestion,
  LotTierView,
  MeetupAttendeesSummary,
  MeetupAuctionView,
  MeetupPeople,
  MeetupStateAction,
  MeetupViewer,
  OrganizerChange,
  PaymentTermAskError,
  PaymentTextAskError,
  Person,
  PublishMomentRetry,
  RaffleAskError,
  RafflePrizeAskError,
  RafflePrizePhotoAskError,
  RaffleWinnerAskError,
  TradingHolder,
  WeekAskError,
  WindowAskError,
  WindowRef,
} from "../application/types.js";
import { type AuctionScreens, viewerOf } from "../auction/port.js";
import type { CommunityDay } from "../community-time.js";
import { cursorAtApplication } from "../identity/application-cursor.js";
import {
  type AccessRequester,
  type Administrator,
  type AdministratorManager,
  type ApplicationAdministrator,
  type ApplicationCursor,
  type ApplicationModerator,
  type ApplicationQueueRead,
  type CommunityAdministrator,
  type CommunityMemberResult,
  type CommunitySnapshot,
  type GrantRecordResult,
  type IdentityAdminResult,
  type IdentityResolver,
  type MeetupAttendeeSearcher,
  type MeetupAttendeeUsernameResolver,
  type OrganizerCandidateFinder,
  type OrganizerResolver,
  type ParticipantUsernameResolver,
  type ReconsiderResult,
  type RecordRight,
  type RefusedApplication,
  type RightRecordAdministrator,
  type SourceChannel,
  type SourceChannelAdministrator,
  type TelegramRecipientResolver,
  toResolveIdentityInput,
} from "../identity/port.js";
import type {
  MeetupAttendeesSnapshot,
  MeetupMaterialSource,
  MeetupSchedule,
  MeetupSnapshot,
  PendingAttendanceClaim,
} from "../meetups/port.js";
import { type FormattedText, formatting } from "../meetups/text.js";
import type { NotificationCategory } from "../notifications/port.js";
import {
  parseAnnouncementHtmlPreview,
  parseAnnouncementMedia,
  parsePreviewText,
  parseStepText,
} from "./announcement-input.js";
import type {
  AnnouncementPostRecord,
  AnnouncementPostRegistry,
} from "./announcement-posts-kv.js";
import {
  type AuctionParents,
  createAuctionParents,
} from "./auction-parents.js";
import {
  hubTradeCallback,
  isAuctionCallback,
  packageIdentity,
} from "./auction-route.js";
import { parseBroadcastPreview } from "./broadcast-input.js";
import type { CommunityChat } from "./community-chat.js";
import { createCommunityWhisper } from "./community-whisper.js";
import { eventsWhisper } from "./community-whisper-events.js";
import {
  attachAction,
  attachCommand,
  attachMaterialWhisper,
  attachWhisper,
} from "./community-whisper-materials.js";
import {
  meetupsWhisper,
  subscriptionAction,
  subscriptionWhisper,
} from "./community-whisper-meetups.js";
import { type CurrentEvents, readCurrentEvents } from "./current-events.js";
import {
  descriptionEditText,
  descriptionHtml,
  descriptionLimit,
  legacyDescription,
  visibleDescription,
} from "./description-markup.js";
import {
  dependencyCategory,
  grpcFailureCategory,
  unavailableCategory,
} from "./failure-category.js";
import { decideHubEntry, hubAccessRequest } from "./hub-entry.js";
import {
  createLiveConsoles,
  type LiveConsoleRead,
  type LiveConsoles,
} from "./live-console.js";
import { createLiveFloors, type LiveFloors } from "./live-floor.js";
import type {
  LiveScreenRead,
  LiveScreenStore,
  LiveScreenTarget,
} from "./live-screens.js";
import { parseLotPhoto } from "./lot-photo-input.js";
import { createLotPhotos, type LotPhotos } from "./lot-photos.js";
import {
  createMaterialAlbums,
  createPendingPhotoRenames,
} from "./material-albums.js";
import {
  isTypedText,
  type PendingMaterialSource as MaterialInputSource,
  materialCaptionCandidate,
  materialConfirmationHtml,
  materialRefusal,
  materialTitleLimit,
  parseMaterialConfirmation,
  parseMaterialInput,
} from "./material-input.js";
import {
  albumConfirmationHtml,
  materialPhoto,
  materialPhotoId,
  nextPhotoNumber,
  parseAlbumTitlesInput,
  planAlbumTitles,
} from "./material-photo.js";
import {
  type AnnouncementPosts,
  announcementBodyCheck,
  announcementFits,
  announcementKey,
  announcementMaterialId,
  announcementMaterialTitle,
  announcementPostText,
  announcementPreview,
  announcementPrintOfMessage,
  communityMessageLink,
  communityPostRef,
  communityRightsError,
  createAnnouncementPosts,
  customEmojiRejected,
  isCommunitySupergroup,
  parseCommunityPostLink,
  postTooLongError,
  withCustomEmojiFallback,
  withoutCustomEmoji,
} from "./meetup-announcement.js";
import {
  meetupStartLink,
  tokenToUuid,
  uuidToToken,
} from "./meetup-deep-link.js";
import { meetupFieldEditQuestion } from "./meetup-field-question.js";
import {
  canOrganizeMeetups,
  meetupViewer,
  withMeetupPeople,
} from "./meetup-people.js";
import { newLotId, newLotIdOf, newLotKey } from "./new-lot-id.js";
import { nextMeetupOf } from "./next-meetup.js";
import {
  renderNotification as renderOutgoingNotification,
  telegramTextLimit,
} from "./notification-message.js";
import {
  announcementDeclineEditTextData,
  announcementEditTextData,
  announcementLinkData,
  announcementResendConfirmData,
  announcementResendData,
  announcementRetryEditTextData,
  announcementsConfirmEditTextData,
  applyData,
  auctionFaqData,
  type CallbackAction,
  type CardCursor,
  type CommunityPlace,
  cancelAnnouncementData,
  confirmAnnouncementData,
  consoleAnnouncementAskData,
  consoleAnnouncementData,
  consoleAskData,
  consoleFinalTimeData,
  consoleInvoiceMarkData,
  consoleInvoicesData,
  consoleLayoutData,
  consoleLayoutListData,
  consolePaymentTermData,
  consolePaymentTextData,
  consolePeriodAskData,
  consolePeriodsData,
  consolePromoVideoAskData,
  consolePromoVideoData,
  consoleRaffleData,
  consoleRafflePrizeChangeData,
  consoleRafflePrizeData,
  consoleRafflePrizePhotoAskData,
  consoleRafflePrizePhotoData,
  consoleRaffleScreenData,
  consoleRaffleWinnerAskData,
  consoleRaffleWinnerData,
  consoleRaffleWinnerPickData,
  consoleSectionAskData,
  consoleSetAskData,
  consoleSetsData,
  consoleViewData,
  consoleWeekData,
  consoleWindowAskData,
  consoleWindowLaunchData,
  consoleWindowsData,
  defaultConsoleSort,
  floorData,
  floorPickData,
  floorSearchData,
  lotAskData,
  lotCopyData,
  lotFormData,
  lotHappyHourAskData,
  lotHappyHourData,
  lotNewData,
  lotSkipData,
  lotStepModeData,
  type NewMeetupOrigin,
  type NotifiedMeetupCategory,
  newAnnouncementData,
  normalizedUsernamePattern,
  type PublishOrigin,
  parseCallback,
  type QuestionStep,
  questionData,
  removalPickData,
  traceCallback,
  type WhenMode,
} from "./parse-callback.js";
import { parseUpdate, type SectionCommand } from "./parse-update.js";
import { parseConfirmedPrize } from "./raffle-prize-input.js";
import { CallbackKeyboardSchema, RepliedKeyboardSchema } from "./schemas.js";
import {
  administratorOutcomeScreen,
  administratorsScreen,
  appointConfirmScreen,
  appointOutcome,
  appointPrompt,
  appointRetryScreen,
  appointUsername,
  dismissConfirmScreen,
  dismissOutcome,
  toAdministrators,
} from "./screens/administrators.js";
import {
  admittedNote,
  applicationCardScreen,
  applicationQueueEndScreen,
  decisionToast,
  declineConfirmScreen,
} from "./screens/application.js";
import { type AuctionView, auctionScreen } from "./screens/auction.js";
import {
  announcementAskErrorText,
  announcementAudienceScreen,
  announcementButtonScreen,
  announcementConfirmScreen,
  announcementLotsScreen,
  announcementMediaQuestionText,
  announcementMenuScreen,
  announcementOutcomeScreen,
  announcementPhotoScreen,
  announcementQuestionText,
  announcementRetryScreen,
  announcementStaleScreen,
  announcementWindowsScreen,
} from "./screens/auction-announcement.js";
import {
  auctionDiscardedText,
  type ConsoleScreenView,
  cancelConfirmScreen,
  closeConfirmScreen,
  closedScreen,
  consoleMeetupCancelledText,
  consoleMissingText,
  consoleScreen,
  discardConfirmScreen,
  finalAskErrorText,
  finalAskText,
  finalTimeAskErrorText,
  finalTimeQuestionText,
  finalToast,
  launchQuestionText,
  launchScreen,
  lineupConfirmScreen,
  lineupOrderScreen,
  openConfirmScreen,
  paymentTermAskErrorText,
  paymentTermQuestionText,
  raffleAskErrorText,
  rafflePrizeAskErrorText,
  rafflePrizeQuestionText,
  raffleQuestionText,
  weekAskError,
  weekConfirmScreen,
  weekQuestionText,
  windowAskErrorText,
  windowLotToast,
  windowQuestionText,
  windowScreen,
  windowsScreen,
} from "./screens/auction-console.js";
import { daySummaryScreen } from "./screens/auction-day-summary.js";
import { auctionFaqScreen } from "./screens/auction-faq.js";
import {
  invoiceMarkConfirmScreen,
  invoiceMarkOutcomeScreen,
  invoiceMissingScreen,
  invoiceScreen,
  invoicesLabel,
  invoicesScreen,
  paymentTextAskErrorText,
  paymentTextPrompt,
} from "./screens/auction-invoices.js";
import {
  promoVideoOutcomeScreen,
  promoVideoQuestionText,
  promoVideoRemoveScreen,
  promoVideoScreen,
} from "./screens/auction-promo.js";
import {
  rafflePrizeChangeConfirmScreen,
  rafflePrizeChangeOutcomeScreen,
  rafflePrizeChangeStaleScreen,
} from "./screens/auction-raffle-prize-change.js";
import {
  rafflePrizePhotoAskErrorText,
  rafflePrizePhotoLabel,
  rafflePrizePhotoOutcomeScreen,
  rafflePrizePhotoPrompt,
  rafflePrizePhotoRemoveConfirmScreen,
  rafflePrizePhotoScreen,
} from "./screens/auction-raffle-prize-photo.js";
import {
  raffleWinnerAskErrorText,
  raffleWinnerConfirmScreen,
  raffleWinnerLabel,
  raffleWinnerOutcomeScreen,
  raffleWinnerQuestionText,
  raffleWinnerScreen,
} from "./screens/auction-raffle-winner.js";
import type { ScreenId } from "./screens/catalog.js";
import {
  type CommunityView,
  closeAccessConfirmScreen,
  communityMemberRefusalKeyboard,
  communityMemberRefusalText,
  communityMemberScreen,
  communityScreen,
  demoteMemberConfirmScreen,
  firstCommunityPlace,
} from "./screens/community.js";
import { eventsScreen } from "./screens/events.js";
import {
  auctionEnabledScreen,
  extensionsScreen,
  settingsAuctionScreen,
  settingsExtensionsScreen,
} from "./screens/extensions.js";
import {
  type FloorScreenView,
  floorConfirmScreen,
  floorLeaderToast,
  floorScreen,
  floorSearchQuestionText,
  floorTitle,
} from "./screens/floor-bids.js";
import {
  happyHourAmountErrorText,
  happyHourOutcomeScreen,
  happyHourPeriodRemoveScreen,
  happyHourPeriodScreen,
  happyHourPeriodsScreen,
  lotHappyHourOutcomeScreen,
  lotHappyHourQuestionText,
  lotHappyHourScreen,
  lotHappyHoursScreen,
  periodAskErrorText,
  periodQuestionText,
  periodsTitle,
} from "./screens/happy-hours.js";
import {
  type AuctionEntry,
  auctionEntryOf,
  cancelLabel,
  confirmKeyboard,
  escapeHtml,
  exitToMeetups,
  finishData,
  heading,
  type MeetupHeading,
  outcomeText,
  type Parent,
  pageSize,
  paginate,
  plural,
  publicationData,
  readableMoment,
  refusalText,
  retryLabel,
  screenText,
  submenuText,
  toAttendees,
  toAttendeesManage,
  toCard,
  toCommunity,
  toEvents,
  toExtensions,
  toManage,
  toMaterials,
  toMeetupManage,
  toMeetups,
  toMenu,
  toOrganizers,
  toSourceChannels,
  withNav,
} from "./screens/kit.js";
import {
  lotAskErrorText,
  lotChainLead,
  lotCopiesScreen,
  lotFormScreen,
  lotInSetText,
  lotPhotoRemoveConfirmScreen,
  lotPhotoSavedScreen,
  lotPhotosScreen,
  lotQuestionText,
  lotRefusalText,
  lotRemoveConfirmScreen,
  lotRemovedScreen,
  lotSavedNote,
  lotSavedScreen,
  lotScopeScreen,
  lotSetAppliedScreen,
  lotStepModeScreen,
  photoLimitText,
  skipPhotoLabel,
  toLot,
  toLots,
} from "./screens/lot-form.js";
import {
  lotLayoutListScreen,
  lotLayoutLotScreen,
  lotLayoutMovedToast,
  lotLayoutScreen,
  lotSectionAskErrorText,
  lotSectionDeleteConfirmScreen,
  lotSectionPrompt,
  lotSectionRenamePrompt,
} from "./screens/lot-layout.js";
import {
  lotSetAskErrorText,
  lotSetDeleteConfirmScreen,
  lotSetLotToast,
  lotSetPrompt,
  lotSetScreen,
  lotSetsScreen,
} from "./screens/lot-sets.js";
import {
  type MaterialsOrigin,
  materialsAddData,
  materialsAlbumConfirmData,
  materialsConfirmAttachData,
  materialsConfirmRemoveData,
  materialsDeclineData,
  materialsOrderData,
  materialsRenameData,
} from "./screens/materials-data.js";
import {
  type AnnouncementEntry,
  archiveScreen,
  cardScreen,
  descriptionMessage,
  draftScreen,
  hiddenScreen,
  materialsOrderScreen,
  materialsScreen,
  materialTitle,
  meetupAnnouncementScreen,
  meetupAnnouncementsScreen,
  meetupEditScreen,
  meetupManageScreen,
  meetupNotificationsLabel,
  meetupStatusScreen,
  meetupsScreen,
  meetupTitleLabel,
  publishChoiceKeyboard,
  publishConfirmScreen,
  stateConfirmScreen,
  toAnnouncements,
} from "./screens/meetup.js";
import {
  askAttendeeSearchData,
  askAttendeeUsernameData,
  attendanceClaimScreen,
  attendanceClaimTitleLabel,
  attendeeAddedOutcome,
  attendeeCountOf,
  attendeeDeclinedBySelfText,
  attendeeSearchFailedText,
  attendeeSearchInvalidText,
  attendeeSearchPrompt,
  attendeeSearchStaleText,
  attendeesCancelledAddText,
  attendeesManageScreen,
  attendeesOutcomeScreen,
  attendeesPreconditionUnknownText,
  attendeesRemoveScreen,
  attendeesScreen,
  attendeesSearchScreen,
  attendeeUsernameFailedText,
  attendeeUsernameInvalidText,
  attendeeUsernamePrompt,
  attendeeUsernameRefusalText,
  declineClaimedAttendanceData,
  declineStaleText,
  filterSearchCandidates,
  normalizeAttendeeInput,
  normalizeTelegramUsername,
  returnCancelledText,
  returnUnavailableText,
} from "./screens/meetup-attendees.js";
import {
  appointCancelledText,
  appointOrganizerConfirmScreen,
  appointOrganizerPrompt,
  appointOrganizerRetryScreen,
  appointPreconditionText,
  candidateRefusalText,
  dismissable,
  dismissForbiddenText,
  dismissOrganizerConfirmScreen,
  lastOrganizerText,
  leaveOrganizersConfirmScreen,
  type OrganizersView,
  organizerSearchFailedText,
  organizersChangedText,
  organizersConflictText,
  organizersForbiddenText,
  organizersOutcomeScreen,
  organizersScreen,
} from "./screens/meetup-organizers.js";
import {
  type ApplicationCounts,
  canAdmitBidders,
  canGrantAdmins,
  canManageMeetups,
  canManageMembers,
  canOpenManagement,
  canOpenRewind,
  canRunAuctions,
  commandsFor,
  helpScreen,
  type MenuMeetups,
  manageGroupScreen,
  manageGroups,
  manageItemParent,
  manageScreen,
  menuScreen,
  rewindScreen,
  settingsScreen,
} from "./screens/menu.js";
import {
  accessRequestCategories,
  auctionNotificationsChangeData,
  auctionNotificationsData,
  auctionNotificationsScreen,
  categoryLabels,
  globalNotificationsScreen,
  meetupNotificationsScreen,
  toggleToast,
} from "./screens/notifications.js";
import {
  removalConfirmScreen,
  removalOutcomeScreen,
  removalPeopleScreen,
} from "./screens/participant-removal.js";
import { reconsiderConfirmScreen, refusedScreen } from "./screens/refused.js";
import {
  releaseEmptyScreen,
  releasePostData,
  releasePostScreen,
} from "./screens/release-notes.js";
import {
  datePresetsScreen,
  parseTimeOfDay,
  publishMomentTimePrompt,
  scheduleTimePrompt,
  scheduleTypePrompt,
  timeFormatHint,
} from "./screens/schedule-presets.js";
import {
  clearCallbackKeyboard,
  isNotModified,
  ScreenDeliveryError,
  type ScreenPhoto,
  type ShownScreen,
  screenMark,
  screenTag,
  showScreen,
} from "./screens/show.js";
import {
  sourceChannelPage,
  sourceChannelsScreen,
} from "./screens/source-channels.js";
import { isSourceChannelCode } from "./source-deep-link.js";
import {
  createTelegramFiles,
  type FileDownload,
  type TelegramFiles,
} from "./telegram-files.js";
import { actionBudgetMs, startWaiting, type Waiting } from "./waiting.js";

// Среда Telegram: `test` уводит вызовы Bot API на выделенную тестовую
// инфраструктуру (ADR-046). Значения совпадают с опцией grammY, чтобы между
// переменной окружения и клиентом не появилось второго словаря.

export type BotRuntime = {
  token: string;
  dispatcher: Dispatcher;
  identity: IdentityResolver &
    AccessRequester &
    Partial<CommunityAdministrator> &
    Partial<ApplicationAdministrator> &
    Partial<SourceChannelAdministrator> &
    Partial<ApplicationModerator> &
    Partial<RightRecordAdministrator> &
    Partial<AdministratorManager> &
    Partial<OrganizerResolver> &
    Partial<OrganizerCandidateFinder> &
    Partial<MeetupAttendeeSearcher> &
    Partial<MeetupAttendeeUsernameResolver> &
    Partial<ParticipantUsernameResolver> &
    Partial<TelegramRecipientResolver>;
  logger: Logger;
  tracing: Tracing;
  presentation?: "rich" | "plain";
  environment?: TelegramEnvironment;
  // Имя бота аукциона без «@»: экран каналов собирает по нему вторую ссылку
  // `s_<код>`. Нет — экран отдаёт только ссылку в бот хаба.
  auctionBotUsername?: string;
  // Имя бота поддержки без «@»: «Помощь» и кадр ожидания допуска несут
  // ссылку «Написать в поддержку» (PER-625). Нет — ни ряда, ни кнопки.
  supportBotUsername?: string;
  // Полный адрес Mini App Rewind 2026 (PER-950, PER-952). Нет — сезонного
  // блока и кнопки нет, `/rewind` отвечает подсказкой.
  rewindUrl?: string;
  // Общая память записанных списков команд чата (PER-952): уведомление о
  // назначении администратором пишет через неё, и следующее действие
  // администратора возвращает `/rewind`. Нет — бот заводит свою.
  chatCommandsSync?: ChatCommandsSync;
  // Данные сборки образа (PER-736): строку версии «Помощь» показывает
  // мейнтейнеру. Нет — версия называется локальной сборкой.
  build?: BuildInfo;
  // Чат медиа ботов (PER-776): своё фото или видео объявления аукциона. Нет
  // или выключен — шаг фото своего медиа не предлагает.
  mediaChat?: MediaChat;
  // Чат сообщества (ADR-078, п. 2): допуск групп и невидимые команды. Нет —
  // группы, как прежде, не обрабатываются, и бот ни из одной не выходит.
  communityChat?: CommunityChat;
  // Постоянный реестр постов анонсов (PER-926): по (чат, сообщение) хранит
  // исходную сходку, подпись и клавиатуру. Нет — правка недоступна.
  announcementPostsRegistry?: AnnouncementPostRegistry;

  // Сегодняшний день сообщества: по нему экран решает, в каком списке стоит
  // сходка, и называет год у даты. Тот же источник, что у формы.
  today?: CommunityToday;
  // Экраны аукциона сходки (PER-307): порты аукционного дерева поверх клиента
  // Auction. Нет — кнопки домена `auc` отвечают кадром недоступности.
  auction?: AuctionScreens;
  // Избранные лоты у Notifications (PER-495): порт дерева на каждый update.
  // Нет — карточка лота без кнопки избранного, а лента без «Избранного».
  favorites?: (meta?: RpcMetadata) => FavoritesPort;
  achievements?: (meta?: RpcMetadata) => AchievementsPort;
  // Отметка «пояснение автоставки видено» у Notifications (PER-517). Нет —
  // вопрос лимита объясняет автоставку каждый раз.
  proxyExplainer?: (meta?: RpcMetadata) => ProxyExplainerPort;
  // Пояс, в котором человек читает дедлайн лота; тот же, что у Meetups.
  communityTimeZone?: string;
  faq?: FaqContent;
  // Стрим и экран финала (PER-825, PER-832): кнопки-URL в корне аукциона и в
  // «Расширениях» сходки. Нет адресов — нет кнопок.
  hall?: HallLinks;
  // Память процесса: тесты подставляют свою, чтобы проверить рестарт.
  auctionParents?: AuctionParents;
  lotPhotos?: LotPhotos;
  // Скачивание присланного файла по пути из `getFile` (PER-452). Нет — бот
  // ходит в Telegram сам, по токену и среде выше.
  files?: TelegramFiles;
  // Карточки финала (PER-336): поток аукциона, темп правок и имена для правки
  // вне update. Нет — карточка финала правится только нажатием.
  live?: {
    watches: AuctionWatches;
    limiter: EditLimiter;
    names: Pick<AuctionPort, "getDisplayNames">;
    // Запись открытых пультов и «Ставок зала» вне процесса (PER-815): по
    // хранилищу на экран. Нет — реестр живёт, пока жив процесс.
    screens?: (kind: "console" | "floor") => LiveScreenStore;
    // Паузы между повторами чтения при восстановлении; тест подменяет.
    restorePauses?: readonly number[];
    // Запись карточек лота в слежении вне процесса (PER-837). Нет —
    // слежение живёт, пока жив процесс.
    watchStore?: WatchStore;
    // Записи отдельных сообщений трансляции прежней выкладки (PER-826): бот
    // закрывает их один раз после старта.
    legacyBroadcasts?: LegacyBroadcastStore;
  };
  // Часы бота, мс эпохи: время «Обновлено» в пульте финала (PER-815).
  now?: () => number;
};

const unavailableText = `Не получилось загрузить данные. Это на моей стороне.

Попробуй ещё раз через минуту.`;
// FAILED_PRECONDITION не говорит, что именно мешает: сходку отменили, пока
// экран висел, или у черновика нет названия для публикации. Кадр не утверждает
// ни то, ни другое, а ведёт к карточке, где видно текущее состояние (E-04).
const staleMeetupText =
  "Сейчас это действие недоступно. Открой сходку заново и проверь её состояние и название.";
// Публикация сразу без названия: Meetups отказывает, и подтверждать нечего.
const untitledPublishText =
  "У сходки нет названия, а без него сходку не опубликовать. Добавь название в «Управлении» сходкой.";
// Отложенная публикация черновика без названия (PER-457): Meetups отказывает,
// потому что опубликовать сходку без названия нельзя и по расписанию.
const untitledPublicationText =
  "У сходки нет названия, а без него публикацию не назначить. Добавь название в «Управлении» сходкой.";

// Отказ Meetups по самой команде человеку показывается кадром, а не текстом
// сервиса: код gRPC и текст уходят в запись границы (PER-397). FAILED_PRECONDITION —
// состояние сходки не допускает действия (E-04); INVALID_ARGUMENT на кнопке —
// неверную команду собрал бот, и это сбой на нашей стороне (E-05).
function invalidMeetupText(result: { precondition?: true }): string {
  return result.precondition === true ? staleMeetupText : unavailableText;
}
const formPrompts: Record<FormField, string> = {
  title: "Как называется сходка?",
  schedule: scheduleTypePrompt,
  venue: "Где встречаемся?",
  description: "Добавь короткое описание сходки.",
};

// Отказ по конфликту версий закреплён решением PER-78 и повторяется здесь
// дословно: человеку нужно увидеть, что его ввод не сохранён, а не догадываться
// об этом по общему тексту сбоя.
const conflictText =
  "Сходка уже изменилась. Твои изменения не сохранены. Проверь актуальные данные и повтори.";
// Отказ тому, кто не ведёт эту сходку: ни организатор из её состава, ни
// администратор (ADR-076, п. 4). Чужая скрытая сходка до него не доходит —
// Meetups её не отдаёт, и смотрящий видит тот же кадр, что у отсутствующей.
const organizerOnlyText = "Это действие доступно организатору сходки.";
// Отказ сервиса по праву человек видит без имени сервиса: ему не нужно знать,
// кто из них решал (PER-396). Смысл кадра прежний — действие не разрешено.
const forbiddenText = "Это действие тебе недоступно.";
// Отменённая сходка аукциона не получает (ADR-047, дополнение 2026-10-12).
const auctionMeetupCancelledText =
  "Сходку отменили. Аукцион у неё не включить.";
// Категорию запросов доступа сервис показывает и даёт менять только
// модератору очереди. Нажатие из старого уведомления или экрана настроек после
// потери права получает `PERMISSION_DENIED`, и ответ называет причину, а не
// одно «недоступно».
const accessRequestsForbiddenText =
  "Запросы доступа настраивает только тот, кто решает заявки этой очереди.";
const managementForbiddenText = "Управление сходками доступно администратору.";
const communityForbiddenText =
  "Управлять составом сообщества может только администратор.";
const refusedForbiddenText =
  "Пересматривать отказы может только администратор.";
const auctionQueueForbiddenText = "Заявки в аукцион решает модератор аукциона.";
// Тексты записей прав с карточки человека (PER-547, PER-654).
const recordTexts: Readonly<
  Record<RecordRight, { granted: string; revoked: string; forbidden: string }>
> = {
  "admit-bidders": {
    granted: "Модерация выдана.",
    revoked: "Модерация отозвана.",
    forbidden: "Выдавать модерацию аукциона может тот, кто управляет составом.",
  },
  "run-auctions": {
    granted: "Ведение аукциона выдано.",
    revoked: "Ведение аукциона снято.",
    forbidden: "Выдавать ведение аукциона может тот, кто управляет составом.",
  },
};
const administratorsForbiddenText =
  "Назначать и снимать администраторов может только мейнтейнер.";
const channelSavedListFailedText =
  "Канал заведён, но список не загрузился. Открой каналы ещё раз через минуту.";
const sourceChannelsForbiddenText =
  "Вести каналы прихода может только администратор.";
const channelCodePrompt =
  "Какой код у канала? Латиница, цифры, «_» и «-», до 62 символов, например tg_ads: он станет хвостом ссылки после s_.";
const channelCodeRetryPrompt =
  "Такой код в ссылку не встанет. Пришли код ещё раз: латиница, цифры, «_» и «-», до 62 символов.";
const channelLabelPrompt =
  "Как подписать канал? Подпись модератор увидит на карточке заявки.";
const channelLabelRetryPrompt =
  "Подпись — одна строка до 64 символов. Пришли её ещё раз.";
const channelSaveRetryPrompt =
  "Канал не сохранился. Это на моей стороне. Пришли подпись ещё раз через минуту.";
// Ответ второму администратору, чей пересмотр опередили (ADR-060, пункт 14).
const reconsideredText = "Уже пересмотрено.";
const applicationsForbiddenText =
  "Разбирать заявки может только администратор.";
type ProductUseCase =
  | "create_meetup"
  | "update_meetup"
  | "find_meetup"
  | "view_meetup"
  | "manage_community"
  | "manage_notifications"
  | "send_broadcast"
  | "announce_meetup"
  | "view_auction"
  | "enable_auction"
  | "manage_lot"
  | "manage_auction"
  | "view_release_notes";
// Сбой Auction на ответе формы лота: вопрос остаётся открытым, и тот же ответ
// можно прислать ещё раз.
const lotSaveRetryText =
  "Не получилось сохранить. Это на моей стороне. Пришли ответ ещё раз через минуту.";
const questionTtlMs = 60 * 60 * 1_000;
const questionLimit = 1_000;
const publishMomentPrompt =
  "Когда опубликовать сходку? Напиши дату и время по времени сообщества: ДД.ММ.ГГГГ ЧЧ:ММ";
// Прошедший момент — отдельный отказ со своим текстом, а не «не разобрал
// дату»: ввод понят, но время уже наступило (E-02, открытый вопрос раскадровки).
// Причина отказа моменту публикации: заголовок экрана исхода у ответа текстом
// и строка над экраном выбора даты, где дату жмут кнопкой.
const publishMomentRetryLead: Record<PublishMomentRetry, string> = {
  unparsed: "Не получилось разобрать дату.",
  past: "Это время уже прошло или его нельзя назначить по времени сообщества.",
  conflict: conflictText,
};
const textNeededHint = "Нужен ответ текстом.";

// Одна таблица «кнопка → действие» для шага вопроса и шага подтверждения:
// новое действие смены состояния добавляется строкой, а не двумя цепочками.
const stateActionByCallback: Record<
  Extract<
    CallbackAction["kind"],
    `manage-${"" | "confirm-"}${"unpublish" | "cancel" | "hold" | "unschedule"}`
  >,
  MeetupStateAction
> = {
  "manage-unpublish": "unpublish",
  "manage-confirm-unpublish": "unpublish",
  "manage-cancel": "cancel",
  "manage-confirm-cancel": "cancel",
  "manage-hold": "hold",
  "manage-confirm-hold": "hold",
  "manage-unschedule": "unschedule",
  "manage-confirm-unschedule": "unschedule",
};

type PendingQuestion = {
  kind: "meetup";
  mode: "create" | "edit";
  field: FormField;
  meetupId: string;
  // Вопрос о названии новой сходки и откуда он задан (`fn`, `fg`).
  fresh?: NewMeetupOrigin;
  // День вопроса «Ввести время» (PER-907): ответ — только `ЧЧ:ММ`, момент
  // собирается из этого дня и ответа.
  day?: string;
  // Блок исходника был показан в вопросе (PER-911, PER-935). Признак едет в
  // кнопке вопроса и переживает рестарт процесса: по нему ответ описания
  // читается как разметка. Сам текст исходника в памяти процесса не нужен.
  sourceShown?: true;
  telegramUserId: number;
  expiresAt: number;
};
type PendingUsername = {
  kind: "allowed-username";
  telegramUserId: number;
  expiresAt: number;
};
// Ник назначаемого администратора (PER-521): шаг целиком в кнопке вопроса.
type PendingAdministrator = {
  kind: "administrator-username";
  telegramUserId: number;
  expiresAt: number;
};
// `version` — версия карточки, с которой начато прикрепление: она доезжает до
// кнопки подтверждения и уходит в `expected_version` (PER-393).
// Ник назначаемого организатора сходки (PER-749): сходка едет в кнопке вопроса,
// и ответ после рестарта находит её там же.
type PendingOrganizer = {
  kind: "organizer-username";
  meetupId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Поиск участника сообщества и ввод Telegram-ника для состава пришедших
// (ADR-088, п. 3; PER-962): сходка едет в кнопке вопроса и восстанавливается
// после рестарта процесса.
type PendingAttendeeSearch = {
  kind: "attendee-search";
  meetupId: string;
  telegramUserId: number;
  expiresAt: number;
};
type PendingAttendeeUsername = {
  kind: "attendee-username";
  meetupId: string;
  telegramUserId: number;
  expiresAt: number;
};
type PendingMaterialInput = {
  kind: "material-source";
  meetupId: string;
  version: number;
  origin: MaterialsOrigin;
  telegramUserId: number;
  expiresAt: number;
};
type PendingMaterialTitle = {
  kind: "material-title";
  meetupId: string;
  version: number;
  origin: MaterialsOrigin;
  source: MaterialInputSource;
  telegramUserId: number;
  expiresAt: number;
};

type PendingMaterialRenameSingle = {
  kind: "material-rename-single";
  meetupId: string;
  version: number;
  origin: MaterialsOrigin;
  materialId: string;
  source: MaterialInputSource;
  telegramUserId: number;
  expiresAt: number;
};

type PendingMaterialRenameAlbum = {
  kind: "material-rename-album";
  meetupId: string;
  version: number;
  origin: MaterialsOrigin;
  albumToken: string;
  photoCount: number;
  telegramUserId: number;
  expiresAt: number;
};
type PendingPublishMoment = {
  kind: "publish-moment";
  meetupId: string;
  // Экран, с которого вопрос задан: туда возвращает «Отмена».
  origin: PublishOrigin;
  // День вопроса «Ввести время» (PER-907): у отложенной публикации он тоже
  // едет в кнопке вопроса, а ответ несёт только `ЧЧ:ММ`.
  day?: string;
  telegramUserId: number;
  expiresAt: number;
};
// Текст рассылки ждёт ответа на вопрос, как название материала. Дальше он
// живёт уже не здесь, а в сообщении предпросмотра: запись снимается, как только
// кадр подтверждения отправлен.
// Текст анонса сходки (PER-925) ждёт ответа на вопрос, как текст рассылки.
// Дальше он живёт в сообщении предпросмотра, на которое отвечает кадр подтверждения.
type PendingMeetupAnnouncement = {
  kind: "meetup-announcement-body";
  meetupId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Ссылка на уже опубликованный пост приходит после неопределённого результата
// отправки: ключ операции едет в шаге вопроса, текст — в самом ответе.
type PendingAnnouncementLink = {
  kind: "meetup-announcement-link";
  meetupId: string;
  key: string;
  telegramUserId: number;
  expiresAt: number;
};
// Правка текста поста чата сообщества (PER-926, PER-934): материал и сходку
// несёт кнопка предпросмотра, а текст живёт в самом сообщении предпросмотра.
// Ревизия записи реестра и версия сходки фиксируются при входе в редактор и
// сверяются перед предпросмотром, подтверждением и повтором.
type PendingMeetupTextEdit = {
  kind: "edit-material-text-body";
  meetupId: string;
  materialId: string;
  seq: number;
  version: number;
  telegramUserId: number;
  expiresAt: number;
};
// Состояние показанного предпросмотра правки. Живёт в карте вопросов под
// номером кадра подтверждения: после рестарта его нет, и старая кнопка не
// меняет текст поста (ревью CodeRabbit).
// Неопределённый исход вызова: сохраняем подтверждённые текст, кнопки и
// идентичность операции, чтобы человек явно повторил её той же кнопкой.
// Кадры подтверждения и повтора правки лежат отдельно от общих вопросов:
// dropOpenQuestions снимает обычные вопросы по нажатию, а эти кадры должны
// жить до явного действия человека.
const announcementEditFrames = new Map<string, PendingInput>();
const editFrameLimit = 1_000;

function rememberEditFrame(key: string, frame: PendingInput): void {
  for (const [oldKey, old] of announcementEditFrames) {
    if (old.expiresAt <= Date.now()) announcementEditFrames.delete(oldKey);
  }
  announcementEditFrames.delete(key);
  announcementEditFrames.set(key, frame);
  while (announcementEditFrames.size > editFrameLimit) {
    const oldest = announcementEditFrames.keys().next();
    if (oldest.done === true) break;
    announcementEditFrames.delete(oldest.value);
  }
}

type PendingEditTextRetry = {
  kind: "edit-material-text-retry";
  meetupId: string;
  materialId: string;
  chatId: number;
  messageId: number;
  body: string;
  source: FormattedText;
  /** Готовый HTML поста с футером: повтор не пересобирает его заново. */
  postHtml: string;
  /** Момент правки: тот же во всех повторах одного действия (PER-958). */
  editedAt: number;
  keyboard: { text: string; url: string };
  print: string;
  version: number;
  seq: number;
  telegramUserId: number;
  expiresAt: number;
};

type PendingEditTextConfirmation = {
  kind: "edit-material-text-confirm";
  meetupId: string;
  materialId: string;
  /** Целевой пост из серверного кадра: ключ очереди правки. */
  chatId: number;
  messageId: number;
  version: number;
  seq: number;
  print: string;
  telegramUserId: number;
  expiresAt: number;
};
type PendingBroadcastBody = {
  kind: "broadcast-body";
  audience: BroadcastAudience;
  // Только для текста кадра подтверждения: сходку читают при вопросе, и её
  // название здесь — подпись, а не факт, по которому что-то решается.
  meetupTitle?: string;
  telegramUserId: number;
  expiresAt: number;
};
// Канал заводится двумя вопросами: код, затем подпись. Код ждёт подписи в
// памяти процесса — в кнопку «Отмена» он не помещается.
type PendingChannelCode = {
  kind: "channel-code";
  telegramUserId: number;
  expiresAt: number;
};
type PendingChannelLabel = {
  kind: "channel-label";
  code: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос формы лота (PER-319). Шаг целиком лежит в кнопке вопроса, поэтому
// запись в карте — только ускорение: ответ после рестарта принимается так же.
type PendingLot = {
  kind: "lot";
  question: LotQuestion;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос листа ставки (PER-317): шаг и адресат лежат в его «Отмене» и
// разбираются аукционным деревом. Запись в карте нужна только уборке брошенного
// вопроса — ответ принимается и после рестарта.
type PendingAuction = {
  kind: "auction";
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о сроках недели на пульте аукциона (PER-320). Шаг — аукцион — лежит
// в кнопке вопроса, и ответ после рестарта принимается так же.
type PendingConsoleWeek = {
  kind: "console-week";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о моменте розыгрыша на пульте (PER-593). Шаг — аукцион — лежит в
// кнопке вопроса, и ответ после рестарта принимается так же.
type PendingConsoleRaffle = {
  kind: "console-raffle";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о призе розыгрыша на пульте (PER-649). Шаг — аукцион — лежит в кнопке
// вопроса, и ответ после рестарта принимается так же.
type PendingConsolePrize = {
  kind: "console-raffle-prize";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о сроке оплаты счёта на пульте (PER-722). Шаг — аукцион — лежит в
// кнопке вопроса, и ответ после рестарта принимается так же.
type PendingConsolePaymentTerm = {
  kind: "console-payment-term";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос об ориентировочном времени финала на пульте (PER-663). Шаг — аукцион —
// лежит в кнопке вопроса, и ответ после рестарта принимается так же.
type PendingConsoleFinalTime = {
  kind: "console-final-time";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о тексте «Как оплатить и получить» на «Счетах» (PER-322). Шаг —
// аукцион — лежит в кнопке вопроса, и ответ после рестарта принимается так же.
type PendingConsolePaymentText = {
  kind: "console-payment-text";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о номере выигравшего билета (PER-727). Шаг — аукцион — лежит в
// кнопке вопроса, а пул ответ читает заново, и после рестарта тоже.
type PendingConsoleRaffleWinner = {
  kind: "console-raffle-winner";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о новом призе идущего розыгрыша (PER-737). Шаг — аукцион — лежит в
// кнопке вопроса, а текущий приз ответ читает заново, и после рестарта тоже.
type PendingConsoleRafflePrizeChange = {
  kind: "console-raffle-prize-change";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о сроках нового периода «Счастливых часов» (PER-787). Шаг —
// аукцион — лежит в кнопке вопроса, и ответ после рестарта принимается так же.
type PendingConsolePeriod = {
  kind: "console-period";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о стартовой или шаге лота в периоде (PER-787). Шаг — лот, период
// номером и отпечатком и что спрошено — лежит в кнопке вопроса.
type PendingLotHappyHour = {
  kind: "happy-hour-lot";
  lotId: string;
  period: WindowRef;
  field: HappyHourField;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о промо-видео аукциона (PER-774). Шаг — аукцион — лежит в кнопке
// вопроса, и ответ видео после рестарта принимается так же.
type PendingConsolePromoVideo = {
  kind: "console-promo-video";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о тексте объявления аукциона (PER-765). Шаг — аукцион, шаблон и
// номер окна или лота — лежит в кнопке вопроса, а черновик ответ читает
// заново, и после рестарта тоже.
type PendingConsoleAnnouncement = {
  kind: "console-announcement";
  auctionId: string;
  template: AnnouncementTemplate;
  ref?: number;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о своём фото или видео объявления (PER-776). Шаг — кнопка, отпечаток
// текста и лот шаблона — лежит в кнопке вопроса, а текст — хвостом самого
// вопроса, поэтому ответ после рестарта принимается так же.
type PendingConsoleAnnouncementMedia = {
  kind: "console-announcement-media";
  auctionId: string;
  button: ButtonChoice;
  print: string;
  // Предвыбор шаблона для шага «Кому» (PER-779).
  audience: AnnouncementAudience;
  lot?: number;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о фото приза идущего розыгрыша (PER-773). Шаг — аукцион — лежит в
// кнопке вопроса, а можно ли ещё ставить фото, решает Auction на ответе.
type PendingConsoleRafflePrizePhoto = {
  kind: "console-raffle-prize-photo";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о новом окне «Счастливых часов» (PER-504). Шаг — аукцион — лежит в
// кнопке вопроса, и ответ после рестарта принимается так же.
type PendingConsoleWindow = {
  kind: "console-window";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о запуске окна по ходу торгов (PER-615). Шаг — аукцион — лежит в
// кнопке вопроса, и ответ после рестарта принимается так же.
type PendingConsoleLaunch = {
  kind: "console-launch";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о названии нового сета лотов (PER-509). Шаг — аукцион — лежит в
// кнопке вопроса, и ответ после рестарта принимается так же.
type PendingConsoleSet = {
  kind: "console-set";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о названии раздела ленты (PER-719): нового либо, с `sectionId`,
// переименуемого. Шаг лежит в кнопке вопроса, и ответ после рестарта
// принимается так же.
type PendingConsoleSection = {
  kind: "console-section";
  auctionId: string;
  sectionId?: number;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос о следующей цене лота финала (PER-337). Шаг — аукцион и номер лота в
// составе — лежит в кнопке вопроса, и ответ после рестарта принимается так же.
type PendingFinalAsk = {
  kind: "final-ask";
  auctionId: string;
  position: number;
  telegramUserId: number;
  expiresAt: number;
};
// Вопрос «Другой человек…» «Ставок зала» (PER-565). Шаг — аукцион — лежит в
// кнопке вопроса, и ответ после рестарта принимается так же.
type PendingFloorSearch = {
  kind: "floor-search";
  auctionId: string;
  telegramUserId: number;
  expiresAt: number;
};
type PendingInput = HubPendingInput | PendingAuction;
type HubPendingInput =
  | PendingQuestion
  | PendingPublishMoment
  | PendingUsername
  | PendingAdministrator
  | PendingOrganizer
  | PendingAttendeeSearch
  | PendingAttendeeUsername
  | PendingChannelCode
  | PendingChannelLabel
  | PendingMaterialInput
  | PendingMaterialTitle
  | PendingMaterialRenameSingle
  | PendingMaterialRenameAlbum
  | PendingMeetupAnnouncement
  | PendingAnnouncementLink
  | PendingMeetupTextEdit
  | PendingEditTextConfirmation
  | PendingEditTextRetry
  | PendingBroadcastBody
  | PendingLot
  | PendingConsoleWeek
  | PendingConsoleRaffle
  | PendingConsolePrize
  | PendingConsolePaymentTerm
  | PendingConsoleFinalTime
  | PendingConsolePaymentText
  | PendingConsoleRaffleWinner
  | PendingConsoleRafflePrizeChange
  | PendingConsoleRafflePrizePhoto
  | PendingConsolePromoVideo
  | PendingConsolePeriod
  | PendingLotHappyHour
  | PendingConsoleAnnouncement
  | PendingConsoleAnnouncementMedia
  | PendingConsoleWindow
  | PendingConsoleLaunch
  | PendingConsoleSet
  | PendingConsoleSection
  | PendingFinalAsk
  | PendingFloorSearch;

// Вопрос пульта: вид ожидания — намерение и строка журнала о чужом ответе.
// Обе классификации по одному виду, и таблица держит их рядом: новая ветка
// не должна расходиться с прежней (PER-663).
const consoleQuestionIntents = {
  "console-week": {
    intent: "schedule-auction-week",
    foreign: "foreign auction week answer ignored",
  },
  "console-raffle": {
    intent: "set-auction-raffle",
    foreign: "foreign auction raffle answer ignored",
  },
  "console-raffle-prize": {
    intent: "set-auction-raffle-prize",
    foreign: "foreign raffle prize answer ignored",
  },
  "console-payment-term": {
    intent: "set-auction-payment-term",
    foreign: "foreign payment term answer ignored",
  },
  "console-final-time": {
    intent: "set-auction-final-time",
    foreign: "foreign final time answer ignored",
  },
  "console-payment-text": {
    intent: "set-auction-payment-text",
    foreign: "foreign payment text answer ignored",
  },
  "console-raffle-winner": {
    intent: "pick-raffle-winner",
    foreign: "foreign raffle winner answer ignored",
  },
  "console-raffle-prize-change": {
    intent: "pick-raffle-prize-change",
    foreign: "foreign raffle prize change answer ignored",
  },
  "console-announcement": {
    intent: "answer-announcement",
    foreign: "foreign announcement answer ignored",
  },
  "console-window": {
    intent: "add-step-window",
    foreign: "foreign step window answer ignored",
  },
  "console-launch": {
    intent: "add-step-window-launch",
    foreign: "foreign step window launch answer ignored",
  },
  "console-set": {
    intent: "add-lot-set",
    foreign: "foreign lot set answer ignored",
  },
  "console-section": {
    intent: "name-lot-section",
    foreign: "foreign lot section answer ignored",
  },
  "console-period": {
    intent: "create-happy-hour-period",
    foreign: "foreign happy hour period answer ignored",
  },
} as const;

type ConsoleQuestionPending = Extract<
  PendingInput,
  { kind: keyof typeof consoleQuestionIntents }
>;

function isConsoleQuestion(
  pending: PendingInput,
): pending is ConsoleQuestionPending {
  return pending.kind in consoleQuestionIntents;
}

type UpdateContext = ShellContext & {
  // Ожидание этого update: ответ на нажатие, индикатор и бюджет сервисов.
  waiting?: Waiting;
  // Кнопка стояла под следом: экран приходит новым сообщением.
  fresh?: boolean;
  // Сообщение нажатой кнопки удалено: править и снимать у него нечего.
  pressedGone?: boolean;
  // Сегодняшний день сообщества для этого update.
  today?: CommunityToday;
  // Пояс сообщества: в нём карточка сходки называет срок торгов аукциона.
  communityTimeZone?: string;
  // Чат сообщества задан: карточка опубликованной сходки несёт «Анонс в чат».
  announceEnabled?: boolean;
  // Id чата сообщества: экран материалов показывает правку только для ссылок
  // на посты этого чата (PER-926, ревью координатора).
  communityChatId?: number | undefined;
  // Telegram отверг карточку с постерами, и она ушла без них: причина едет в
  // запись границы, иначе деградация оператору не видна.
  postersRejected?: string;
  // Сходки аукционов, которые бот видел: родитель ленты лотов.
  auctionParents?: AuctionParents;
  // Личность, разрешённая на этом update: по её правам после ответа
  // сверяется список команд чата (PER-592).
  commandsPerson?: Person;
  // Личность заблокирована: список команд чата с `/rewind` ей не ставится.
  commandsBlocked?: boolean;
  // Открытые карточки финала (PER-336) и отметка, что этот update показал
  // карточку заново: без неё нажатие под карточкой её из реестра снимает.
  liveCards?: LiveCards;
  liveShown?: boolean;
  // Открытые пульты ведущего (PER-566) и отметка, что этот update показал
  // пульт финала: без неё нажатие под пультом его из реестра снимает.
  liveConsoles?: LiveConsoles;
  liveConsoleShown?: boolean;
  // То же у «Ставок зала» помощника (PER-565).
  liveFloors?: LiveFloors;
  liveFloorShown?: boolean;
  // Открытые экраны привязки по нику (PER-963): список сходок и переход
  // страницы на время жизни сообщения в памяти процесса.
  attendanceClaimScreens?: AttendanceClaimScreens;
};

type BoundaryOutcome =
  | {
      level: "info";
      message: string;
      result: "ok";
      use_case?: ProductUseCase;
      meetup_id?: string;
      identity_id?: string;
      message_kind?: string;
    }
  | {
      level: "warn" | "error";
      message: string;
      result: "error";
      use_case?: ProductUseCase;
      meetup_id?: string;
      identity_id?: string;
      error_category: FailureCategory;
      error: string;
      stack?: string;
      grpc_code?: string;
      reply_error?: string;
    };

export function createBot(options: BotRuntime): Bot<UpdateContext> {
  const runtime: BotRuntime = {
    ...options,
    dispatcher: withMeetupPeople(options.dispatcher, options.identity),
  };
  const bot = createBotShell<UpdateContext>({
    token: runtime.token,
    environment: runtime.environment ?? defaultTelegramEnvironment,
    tracing: runtime.tracing,
  });
  // Чужая группа и миграция чата сообщества дальше допуска не идут: ни
  // память процесса, ни юзкейсы их не видят.
  if (runtime.communityChat !== undefined) {
    bot.use(runtime.communityChat.gate);
    // Невидимые команды чата сообщества — шёпотом (ADR-078, п. 3; PER-683),
    // мимо пути лички. Команда чата — запись реестра, нажатие на шёпоте —
    // запись реестра действий (PER-686); оба идут здесь, раньше обработчиков
    // лички. Всё остальное из чата дальше каркаса не идёт и остаётся без
    // ответа (`update ignored`, PER-906).
    bot.use(
      createCommunityWhisper({
        chatId: runtime.communityChat.chatId,
        commands: {
          meetups: meetupsWhisper(runtime.dispatcher),
          events: eventsWhisper(
            runtime.auction,
            runtime.communityTimeZone ?? "UTC",
          ),
          // Без обёртки людей карточки: шёпоту прикрепления нужны снимок и
          // отношение, а имена организаторов — лишние вызовы Identity в окне.
          [attachCommand]: attachWhisper(
            options.dispatcher,
            runtime.communityChat.chatId,
          ),
        },
        actions: {
          [subscriptionAction]: subscriptionWhisper(runtime.dispatcher),
          [attachAction]: attachMaterialWhisper(
            options.dispatcher,
            runtime.communityChat.chatId,
          ),
        },
        identity: runtime.identity,
        logger: runtime.logger,
        today: runtime.today ?? utcToday,
      }),
    );
  }
  const questions = new Map<string, PendingInput>();
  // Новый процесс начинает с пустой картой кадров: старые кнопки после
  // рестарта честно дают отказ по устаревшему предпросмотру.
  announcementEditFrames.clear();
  const announcementPosts = createAnnouncementPosts();
  const materialAlbums = createMaterialAlbums();
  const photoRenames = createPendingPhotoRenames();
  const auctionParents = runtime.auctionParents ?? createAuctionParents();
  const lotPhotos = runtime.lotPhotos ?? createLotPhotos();
  const files =
    runtime.files ??
    createTelegramFiles({
      token: runtime.token,
      environment: runtime.environment ?? defaultTelegramEnvironment,
    });
  // Открытые экраны привязки по нику (PER-963): до 500 сообщений, старые
  // вытесняются; кнопка вытесненного или пережитого рестарт экрана даёт кадр
  // устаревшего экрана, а не падение.
  const attendanceClaimScreens: AttendanceClaimScreens = new Map();
  const albums = createSeenAlbums();
  const posts = createPublishedPosts();
  const hintedAlbums = createHintedAlbums();
  const syncCommands =
    runtime.chatCommandsSync ?? createChatCommandsSync(runtime.logger);
  const liveCards =
    runtime.live === undefined
      ? undefined
      : createLiveCards({
          ...runtime.live,
          ...(runtime.live.watchStore === undefined
            ? {}
            : { store: runtime.live.watchStore }),
          edit: (card, body) =>
            editLiveLotCard(bot.api, { card, body, runtime, lotPhotos }),
        });
  // Слежение, включённое до рестарта (PER-837): карточки читаются из записи и
  // правятся дальше.
  void liveCards?.restore();
  // Отдельные сообщения трансляции прежней выкладки (PER-826): слежение
  // переехало на карточку, и их правят один раз.
  const legacyCloser = createLegacyBroadcastCloser({
    api: bot.api,
    mark: screenMark("bid-watch"),
    report: (error) => reportLiveEditFailure(runtime.logger, error),
  });
  if (runtime.live?.legacyBroadcasts !== undefined) {
    void closeLegacyBroadcasts({
      store: runtime.live.legacyBroadcasts,
      closer: legacyCloser,
    }).catch(() => {});
  }
  const liveConsoles =
    runtime.live === undefined
      ? undefined
      : createLiveConsoles({
          watches: runtime.live.watches,
          limiter: runtime.live.limiter,
          read: (target) => readLiveConsole(runtime, target),
          edit: (entry, screen) =>
            editLiveConsole(bot.api, runtime, entry, screen),
          ...liveStoreOptions(runtime, "console"),
        });
  const liveFloors =
    runtime.live === undefined
      ? undefined
      : createLiveFloors({
          watches: runtime.live.watches,
          limiter: runtime.live.limiter,
          read: (target) => readLiveFloor(runtime, target),
          edit: (entry, screen) =>
            editLiveConsole(bot.api, runtime, entry, screen),
          ...liveStoreOptions(runtime, "floor"),
        });
  // Экраны, открытые до рестарта (PER-815): запись из хранилища читается сразу,
  // не дожидаясь поллера, — Telegram держит сообщения, а правка идёт по токену.
  for (const [name, screens] of [
    ["console", liveConsoles],
    ["floor", liveFloors],
  ] as const) {
    void screens
      ?.restore()
      .then((outcomes) => {
        for (const outcome of outcomes) {
          reportLiveRestore(runtime.logger, name, outcome.kind);
        }
      })
      .catch(() => {});
  }
  bot.use(async (ctx, next) => {
    // У экранов и вопросов emoji могут быть и в шапке. Повторяем только
    // явный отказ Telegram. Публичный пост имеет свой повтор и журнал.
    ctx.api.config.use(async (prev, method, payload, signal) => {
      const result = await prev(method, payload, signal);
      if (
        result.ok ||
        !(screenTag in payload) ||
        payload[screenTag] === "meetup-announcement-post" ||
        !customEmojiRejected(result.description)
      )
        return result;
      if (
        "text" in payload &&
        typeof payload.text === "string" &&
        payload.text.includes("<tg-emoji ")
      )
        return prev(
          method,
          { ...payload, text: withoutCustomEmoji(payload.text) },
          signal,
        );
      if (
        "caption" in payload &&
        typeof payload.caption === "string" &&
        payload.caption.includes("<tg-emoji ")
      )
        return prev(
          method,
          { ...payload, caption: withoutCustomEmoji(payload.caption) },
          signal,
        );
      if (
        "rich_message" in payload &&
        typeof payload.rich_message === "object" &&
        payload.rich_message !== null &&
        "html" in payload.rich_message &&
        typeof payload.rich_message.html === "string" &&
        payload.rich_message.html.includes("<tg-emoji ")
      )
        return prev(
          method,
          {
            ...payload,
            rich_message: {
              ...payload.rich_message,
              html: withoutCustomEmoji(payload.rich_message.html),
            },
          },
          signal,
        );
      return result;
    });
    ctx.today = runtime.today ?? utcToday;
    ctx.communityTimeZone = runtime.communityTimeZone ?? "UTC";
    ctx.announceEnabled =
      runtime.communityChat !== undefined &&
      isCommunitySupergroup(runtime.communityChat.chatId);
    ctx.communityChatId = runtime.communityChat?.chatId;
    ctx.auctionParents = auctionParents;
    ctx.attendanceClaimScreens = attendanceClaimScreens;
    if (liveCards !== undefined) ctx.liveCards = liveCards;
    if (liveConsoles !== undefined) ctx.liveConsoles = liveConsoles;
    if (liveFloors !== undefined) ctx.liveFloors = liveFloors;
    await next();
    // Нажатие под карточкой финала показало другой экран — меню, сходку,
    // вопрос: правка по потоку вернула бы карточку поверх него (PER-336).
    const pressed = ctx.callbackQuery?.message;
    if (liveCards !== undefined && pressed !== undefined && !ctx.liveShown) {
      liveCards.shown(pressed.chat.id, pressed.message_id, undefined);
    }
    // То же у пульта ведущего (PER-566): исход команды или другой экран в
    // сообщении пульта снимает его с правки по потоку.
    if (
      liveConsoles !== undefined &&
      pressed !== undefined &&
      !ctx.liveConsoleShown
    ) {
      liveConsoles.shown(pressed.chat.id, pressed.message_id, undefined);
    }
    // И у «Ставок зала» (PER-565).
    if (
      liveFloors !== undefined &&
      pressed !== undefined &&
      !ctx.liveFloorShown
    ) {
      liveFloors.shown(pressed.chat.id, pressed.message_id, undefined);
    }
    // Команды кнопки меню клиента — по правам, на каждом действии, где
    // личность разрешена, а не только на `/start` (PER-592): держателю права
    // управления — свой список чата с `/manage`, у снятого он снимается.
    // Запись идёт после ответа и его не задерживает; отказ Telegram пишется в
    // лог, а вызов уходит, только когда список расходится с тем, что процесс
    // уже записал.
    // Список по правам человека — только у его личного чата: в чате
    // сообщества стоят невидимые команды (ADR-078), и чужой список их бы
    // заменил.
    const person = ctx.commandsPerson;
    const chatId = ctx.chat?.id;
    if (person === undefined || chatId === undefined) return;
    if (ctx.chat?.type !== "private") return;
    const commands =
      ctx.commandsBlocked === true
        ? undefined
        : canOpenManagement(person)
          ? commandsFor(person, runtime.rewindUrl !== undefined)
          : runtime.rewindUrl !== undefined && canOpenRewind(person)
            ? commandsFor(person, true)
            : undefined;
    await syncCommands(ctx.api, chatId, commands);
  });
  // «Не следить» под сообщением трансляции прежней выкладки (PER-826): у
  // сообщения нечем ходить в поток, и оно говорит, куда слежение переехало.
  bot.callbackQuery(LEGACY_BROADCAST_STOP_DATA, async (ctx) => {
    const chatId = ctx.chat?.id;
    const messageId = ctx.callbackQuery.message?.message_id;
    if (chatId !== undefined && messageId !== undefined) {
      await legacyCloser.close({ chatId, messageId });
    }
    await ctx.answerCallbackQuery().catch(() => undefined);
  });
  bot.on("callback_query:data", (ctx) =>
    handleCallback(
      ctx,
      runtime,
      questions,
      announcementPosts,
      lotPhotos,
      materialAlbums,
      photoRenames,
    ),
  );
  bot.on("message", (ctx) =>
    handleMessage(
      ctx,
      runtime,
      questions,
      announcementPosts,
      { files, albums, posts },
      lotPhotos,
      hintedAlbums,
      materialAlbums,
      photoRenames,
    ),
  );
  bot.catch((botError) => {
    writeBoundary(
      runtime.logger,
      botError.ctx,
      unexpectedOutcome(botError.error, botError),
    );
  });
  return bot;
}

async function handleMessage(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  announcementPosts: AnnouncementPosts,
  photos: { files: TelegramFiles; albums: SeenAlbums; posts: PublishedPosts },
  lotPhotos: LotPhotos,
  hintedAlbums: ReturnType<typeof createHintedAlbums>,
  materialAlbums: ReturnType<typeof createMaterialAlbums>,
  photoRenames: ReturnType<typeof createPendingPhotoRenames>,
): Promise<void> {
  let outcome: BoundaryOutcome | undefined;
  let useCase: ProductUseCase | undefined;
  const waiting = startWaiting(ctx);
  ctx.waiting = waiting;
  try {
    const parsed = parseUpdate(ctx.update, ctx.me.username);
    // Команда, выбранная, пока клиент держит режим ответа на вопрос,
    // приходит ответом на него. Это команда, а не значение поля: разбор ответа
    // её не видит. Человек ушёл от вопроса, и брошенный вопрос удаляется:
    // иначе клиент держал бы режим ответа на него и дальше.
    const command = parsed.kind === "start" || parsed.kind === "command";
    // Сначала удаление: вычищенный по сроку вопрос карта уже не назовёт, и
    // его сообщение осталось бы держать режим ответа.
    if (command) await dropOpenQuestions(ctx, questions);
    removeExpiredQuestions(questions, Date.now());
    const replyId = command
      ? undefined
      : (ctx.message?.reply_to_message?.message_id ??
        openMaterialSourceQuestion(ctx, questions));
    // Остальные снимки альбома, которому вопрос о фото лота уже отказал: отказ
    // ушёл на снимок, на котором случился, а вопрос задан заново (PER-721).
    const album = ctx.message?.media_group_id;
    if (album !== undefined && photos.albums.seen(album)) {
      outcome = {
        level: "info",
        message: "lot photo album message ignored",
        result: "ok",
        use_case: "manage_lot",
      };
      return;
    }
    // Ответ принят либо отвергнут окончательно: вопрос больше не ждёт, и его
    // «Отмена» снимается. После сбоя сервиса вопрос остаётся открытым — тот же
    // ответ можно прислать ещё раз.
    const answered = async (result?: ExecuteResult): Promise<void> => {
      if (
        replyId === undefined ||
        (result !== undefined && retryable(result))
      ) {
        return;
      }
      questions.delete(questionKey(ctx.chat?.id, replyId));
      await closeQuestion(ctx, replyId);
    };
    const storedPending =
      replyId === undefined
        ? undefined
        : questions.get(questionKey(ctx.chat?.id, replyId));
    const repliedMessage = ctx.message?.reply_to_message;
    // Ответ на вопрос листа ставки: шаг — `auc`, его разбирает аукционное дерево.
    const auctionStep =
      replyId === undefined || repliedMessage?.from?.id !== ctx.me.id
        ? undefined
        : auctionQuestionOf(repliedMessage);
    if (replyId !== undefined && auctionStep !== undefined) {
      useCase = "view_auction";
      outcome = await handleAuctionCallback(
        ctx,
        runtime,
        auctionStep,
        lotPhotos,
        {
          questions,
          answer: {
            replyId,
            ...(ctx.message?.text === undefined
              ? {}
              : { text: ctx.message.text }),
          },
        },
      );
      return;
    }
    // Шаг вопроса и тот, кому он задан, лежат в его кнопке «Отмена» и
    // возвращаются с ответом: так вопрос переживает рестарт и после него
    // принимает ответ только от спрашиваемого. Вопрос прошлого релиза — без id
    // в кнопке или с маркером в тексте — устарел (PER-461).
    const recovered =
      storedPending === undefined && repliedMessage?.from?.id === ctx.me.id
        ? questionStepOf(repliedMessage)
        : undefined;
    const askedStep = recovered?.step;
    const pending: PendingInput | undefined =
      storedPending ??
      (recovered?.askedBy === undefined
        ? undefined
        : pendingOf(recovered.step, recovered.askedBy));
    const incomingGroup =
      ctx.message?.forward_origin?.type === "channel"
        ? undefined
        : ctx.message?.media_group_id;
    const possibleAlbumKey =
      incomingGroup === undefined
        ? undefined
        : `${ctx.chat?.id}:${ctx.from?.id}:${incomingGroup}`;
    const albumKey =
      possibleAlbumKey !== undefined &&
      ((pending?.kind === "material-source" &&
        pending.telegramUserId === ctx.from?.id) ||
        materialAlbums.has(possibleAlbumKey))
        ? possibleAlbumKey
        : undefined;
    if (albumKey !== undefined) {
      const albumContext =
        pending?.kind === "material-source"
          ? { meetupId: pending.meetupId, origin: pending.origin }
          : materialAlbums.contextOf(albumKey);
      const replyAlbumError = async (text: string): Promise<void> => {
        if (albumContext !== undefined) {
          await showRefusal(
            ctx,
            text,
            exitToMaterials(
              uuidToToken(albumContext.meetupId),
              albumContext.origin,
            ),
            "new",
          );
        } else {
          await ctx.reply(text);
        }
      };
      if (
        pending?.kind === "material-source" &&
        storedPending === undefined &&
        !materialAlbums.has(albumKey)
      ) {
        await replyAlbumError(
          "Этот вопрос устарел после перезапуска. Открой материалы и пришли альбом заново.",
        );
        outcome = {
          level: "info",
          message: "material album question expired",
          result: "ok",
          use_case: "update_meetup",
        };
        return;
      }
      const state = materialAlbums.begin(albumKey, albumContext);
      if (state !== "accepted") {
        if (state === "late")
          await replyAlbumError(
            "В альбом пришла ещё фотография. Открой материалы и пришли альбом заново целиком.",
          );
        if (state === "late-confirmed")
          await replyAlbumError(
            "После подтверждения пришла ещё фотография. Открой материалы и пришли альбом заново целиком, чтобы прикрепить пропущенное.",
          );
        if (
          state === "full" &&
          incomingGroup !== undefined &&
          hintedAlbums.first(incomingGroup)
        )
          await replyAlbumError(
            "Не получилось принять альбом. Попробуй ещё раз.",
          );
        outcome = {
          level: "info",
          message: `material album ${state}`,
          result: "ok",
          use_case: "update_meetup",
        };
        return;
      }
    }
    if (
      replyId !== undefined &&
      pending?.kind === "publish-moment" &&
      ctx.message?.text !== undefined
    ) {
      useCase = "update_meetup";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign publish moment answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      // «Ввести время»: ответ несёт только `ЧЧ:ММ`, день выбран раньше и лежит
      // в вопросе (PER-907). Неразобранное время переспрашивают тем же шагом.
      let value = ctx.message.text;
      if (pending.day !== undefined) {
        const time = parseTimeOfDay(ctx.message.text);
        if (time === undefined) {
          await refuseAnswer(ctx, questions, pending, timeFormatHint, replyId);
          outcome = {
            level: "info",
            message: "publish moment time rejected",
            result: "ok",
            use_case: useCase,
            meetup_id: pending.meetupId,
          };
          return;
        }
        value = momentOf(pending.day, time);
      }
      const result = await runtime.dispatcher.execute({
        identity: identity.person,
        intent: "schedule-publication",
        value,
        meetupId: pending.meetupId,
        ...rpcCall(ctx, useCase),
      });
      // Старый вопрос закрывается после того, как ушёл ответ на него: упавшая
      // отправка нового вопроса не теряет шаг.
      await renderFormResult(
        ctx,
        result,
        questions,
        runtime.presentation ?? "rich",
        pending.origin,
      );
      await answered(result);
      outcome = screenBoundary(result, {
        ok: [
          "ask-publish-moment",
          "publication-scheduled",
          "publication-unavailable",
        ],
        okMessage: "publish moment answer handled",
        rejectedMessage: "publish moment answer rejected",
        useCase,
        meetupId: pending.meetupId,
      });
      return;
    }
    if (
      replyId !== undefined &&
      (pending?.kind === "material-source" ||
        pending?.kind === "material-title" ||
        pending?.kind === "material-rename-single" ||
        pending?.kind === "material-rename-album")
    ) {
      useCase = "update_meetup";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign material answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        if (albumKey !== undefined) {
          materialAlbums.fail(albumKey);
          await showRefusal(
            ctx,
            "Альбом не принят целиком. Пришли его заново.",
            exitToMaterials(uuidToToken(pending.meetupId), pending.origin),
            "new",
          );
        }
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        if (albumKey !== undefined) materialAlbums.fail(albumKey);
        outcome = denied;
        return;
      }
      // Вопрос задан с карточки, где отношение уже решалось; здесь бот
      // проверяет только право, без которого отношения нет, а саму сходку
      // решает Meetups на команде (ADR-076, п. 4).
      if (!canOrganizeMeetups(identity.person)) {
        if (albumKey !== undefined) materialAlbums.fail(albumKey);
        await answered();
        await showRefusal(
          ctx,
          organizerOnlyText,
          exitToMaterials(uuidToToken(pending.meetupId), pending.origin),
        );
        outcome = materialForbiddenOutcome(identity.person, pending.meetupId);
        return;
      }
      const readHeading = headingReader(ctx, runtime, identity.person, useCase);
      if (pending.kind === "material-source") {
        const source = parseMaterialInput(ctx.message);
        if (source === undefined) {
          if (albumKey !== undefined) materialAlbums.fail(albumKey);
          const refusal = materialRefusal(ctx.message);
          await refuseAnswer(ctx, questions, pending, refusal.text, replyId);
          outcome = {
            level: "info",
            message: "material source rejected",
            result: "ok",
            use_case: useCase,
            meetup_id: pending.meetupId,
            identity_id: identity.person.identityId,
            message_kind: refusal.kind,
          };
          return;
        }
        const photo =
          source.kind === "file" && source.fileKind === "photo"
            ? materialPhoto(ctx.message)
            : undefined;
        if (albumKey !== undefined && photo === undefined) {
          materialAlbums.fail(albumKey);
          await showRefusal(
            ctx,
            "Альбом не принят целиком: нужны фотографии. Пришли его заново.",
            exitToMaterials(uuidToToken(pending.meetupId), pending.origin),
            "new",
          );
          outcome = {
            level: "info",
            message: "material album item rejected",
            result: "ok",
            use_case: useCase,
            meetup_id: pending.meetupId,
            identity_id: identity.person.identityId,
          };
          return;
        }
        if (photo !== undefined && albumKey !== undefined) {
          const accepted = materialAlbums.finish(
            albumKey,
            {
              ...photo,
              messageId: ctx.message?.message_id ?? 0,
              ...(ctx.message?.caption === undefined
                ? {}
                : { caption: ctx.message.caption }),
            },
            async (items) => {
              try {
                if (
                  questions.get(questionKey(ctx.chat?.id, replyId)) !== pending
                )
                  return;
                const current = await runtime.dispatcher.execute({
                  identity: identity.person,
                  intent: "view-meetup",
                  meetupId: pending.meetupId,
                  ...rpcCall(ctx, useCase),
                });
                if (current.kind !== "meetup-card") {
                  materialAlbums.fail(albumKey);
                  await renderMeetupCard(
                    ctx,
                    current,
                    true,
                    runtime.presentation ?? "rich",
                  );
                  return;
                }
                const existingById = new Map(
                  current.meetup.materials.map((material) => [
                    material.id,
                    material.title,
                  ]),
                );
                const titles = planAlbumTitles(
                  items.map((item) => {
                    const existingTitle = existingById.get(
                      materialPhotoId(pending.meetupId, item.uniqueId),
                    );
                    return {
                      ...(item.caption === undefined
                        ? {}
                        : { caption: item.caption }),
                      ...(existingTitle === undefined ? {} : { existingTitle }),
                    };
                  }),
                  nextPhotoNumber(current.meetup.materials),
                );
                const token = uuidToToken(createUuidV7());
                if (
                  !materialAlbums.put(albumKey, token, {
                    meetup: current.meetup,
                    meetupId: pending.meetupId,
                    version: pending.version,
                    origin: pending.origin,
                    telegramUserId: pending.telegramUserId,
                    photos: items,
                    titles,
                  })
                ) {
                  await showRefusal(
                    ctx,
                    "Не получилось принять альбом. Попробуй ещё раз.",
                    exitToMaterials(
                      uuidToToken(pending.meetupId),
                      pending.origin,
                    ),
                    "new",
                  );
                  return;
                }
                await ctx.reply(
                  albumConfirmationHtml(titles, escapeHtml, current.meetup),
                  {
                    ...screenMark("material-confirm"),
                    parse_mode: "HTML",
                    reply_markup: materialConfirmationKeyboard(
                      pending.origin,
                      uuidToToken(pending.meetupId),
                      token,
                      pending.version,
                      source,
                      "Изменить названия",
                    ),
                  },
                );
                await answered();
              } catch (cause) {
                writeBoundary(
                  runtime.logger,
                  ctx,
                  unexpectedOutcome(cause, undefined, "update_meetup"),
                );
              }
            },
          );
          if (!accepted) {
            await showRefusal(
              ctx,
              "Не получилось принять альбом. Попробуй ещё раз.",
              exitToMaterials(uuidToToken(pending.meetupId), pending.origin),
              "new",
            );
          }
          outcome = {
            level: "info",
            message: "material album item received",
            result: "ok",
            use_case: useCase,
            meetup_id: pending.meetupId,
            identity_id: identity.person.identityId,
          };
          return;
        }
        // Фото получает подпись или автоматическое имя без вопроса. Длинная
        // подпись фото обрезается; остальные источники сохраняют вопрос при
        // пустой или слишком длинной подписи (PER-912, PER-923).
        const caption = materialCaptionCandidate(ctx.message);
        if (
          photo !== undefined &&
          caption.title === undefined &&
          caption.clipped === undefined
        ) {
          const current = await runtime.dispatcher.execute({
            identity: identity.person,
            intent: "view-meetup",
            meetupId: pending.meetupId,
            ...rpcCall(ctx, useCase),
          });
          if (current.kind !== "meetup-card") {
            await renderMeetupCard(
              ctx,
              current,
              true,
              runtime.presentation ?? "rich",
            );
            outcome = screenBoundary(current, {
              ok: ["meetup-card"],
              okMessage: "material viewed",
              rejectedMessage: "material view rejected",
              useCase,
              meetupId: pending.meetupId,
            });
            return;
          }
          await answered();
          await sendMaterialConfirmation(
            ctx,
            current.meetup,
            pending.meetupId,
            pending.version,
            `Фото ${nextPhotoNumber(current.meetup.materials)}`,
            source,
            pending.origin,
            materialPhotoId(pending.meetupId, photo.uniqueId),
          );
          outcome = {
            level: "info",
            message: "material confirmation sent",
            result: "ok",
            use_case: useCase,
          };
          return;
        }
        if (photo !== undefined && caption.clipped !== undefined) {
          await answered();
          await sendMaterialConfirmation(
            ctx,
            await readHeading(pending.meetupId),
            pending.meetupId,
            pending.version,
            caption.clipped,
            source,
            pending.origin,
            materialPhotoId(pending.meetupId, photo.uniqueId),
          );
          outcome = {
            level: "info",
            message: "material confirmation sent",
            result: "ok",
            use_case: useCase,
          };
          return;
        }
        if (caption.title !== undefined) {
          await answered();
          await sendMaterialConfirmation(
            ctx,
            await readHeading(pending.meetupId),
            pending.meetupId,
            pending.version,
            caption.title,
            source,
            pending.origin,
            photo === undefined
              ? undefined
              : materialPhotoId(pending.meetupId, photo.uniqueId),
          );
          outcome = {
            level: "info",
            message: "material confirmation sent",
            result: "ok",
            use_case: useCase,
            meetup_id: pending.meetupId,
            identity_id: identity.person.identityId,
          };
          return;
        }
        const titleQuestionBase =
          "Как назвать материал в карточке? Напиши короткое название.";
        const titleQuestion =
          caption.clipped === undefined
            ? titleQuestionBase
            : `${titleQuestionBase} Подпись: ${caption.clipped}`;
        await askQuestion(
          ctx,
          questions,
          {
            kind: "material-title",
            meetupId: pending.meetupId,
            version: pending.version,
            origin: pending.origin,
            source,
            telegramUserId: pending.telegramUserId,
          },
          submenuText(
            "Название материала",
            await readHeading(pending.meetupId),
            escapeHtml(titleQuestion),
          ),
          replyId,
          undefined,
          "HTML",
        );
        outcome = {
          level: "info",
          message: "material title requested",
          result: "ok",
          use_case: useCase,
          meetup_id: pending.meetupId,
          identity_id: identity.person.identityId,
        };
        return;
      }
      if (pending.kind === "material-rename-album") {
        const parsed = parseAlbumTitlesInput(
          ctx.message?.text,
          pending.photoCount,
        );
        if (parsed.kind === "error") {
          if (
            materialAlbums.peek(
              pending.albumToken,
              pending.meetupId,
              pending.telegramUserId,
            ) === undefined
          ) {
            await answered();
            await showRefusal(
              ctx,
              "Этот альбом устарел. Пришли альбом заново из материалов сходки.",
              exitToMaterials(uuidToToken(pending.meetupId), pending.origin),
              "new",
            );
            outcome = {
              level: "info",
              message: "material album expired",
              result: "ok",
              use_case: useCase,
              meetup_id: pending.meetupId,
              identity_id: identity.person.identityId,
            };
            return;
          }
          await refuseAnswer(ctx, questions, pending, parsed.reason, replyId);
          outcome = {
            level: "info",
            message: "material album titles rejected",
            result: "ok",
            use_case: useCase,
            meetup_id: pending.meetupId,
            identity_id: identity.person.identityId,
          };
          return;
        }
        const nextAlbumToken = uuidToToken(createUuidV7());
        const updated = materialAlbums.updateTitles(
          pending.albumToken,
          nextAlbumToken,
          pending.meetupId,
          pending.telegramUserId,
          parsed.titles,
        );
        await answered();
        if (updated === undefined) {
          await showRefusal(
            ctx,
            "Этот альбом устарел. Пришли альбом заново из материалов сходки.",
            exitToMaterials(uuidToToken(pending.meetupId), pending.origin),
            "new",
          );
          outcome = {
            level: "info",
            message: "material album expired",
            result: "ok",
            use_case: useCase,
            meetup_id: pending.meetupId,
            identity_id: identity.person.identityId,
          };
          return;
        }
        await ctx.reply(
          albumConfirmationHtml(updated.titles, escapeHtml, updated.meetup),
          {
            ...screenMark("material-confirm"),
            parse_mode: "HTML",
            reply_markup: materialConfirmationKeyboard(
              updated.origin,
              uuidToToken(updated.meetupId),
              nextAlbumToken,
              updated.version,
              { kind: "file", fileId: "", fileKind: "photo" },
              "Изменить названия",
            ),
          },
        );
        outcome = {
          level: "info",
          message: "material album titles updated",
          result: "ok",
          use_case: useCase,
          meetup_id: pending.meetupId,
          identity_id: identity.person.identityId,
        };
        return;
      }
      const title = ctx.message?.text?.trim();
      if (
        title === undefined ||
        title === "" ||
        title.length > materialTitleLimit
      ) {
        await refuseAnswer(
          ctx,
          questions,
          pending,
          "Название должно быть текстом от 1 до 200 символов.",
          replyId,
        );
        outcome = {
          level: "info",
          message: "material title rejected",
          result: "ok",
          use_case: useCase,
          meetup_id: pending.meetupId,
          identity_id: identity.person.identityId,
        };
        return;
      }
      if (pending.kind === "material-rename-single") {
        photoRenames.delete(uuidToToken(pending.materialId));
      }
      await answered();
      await sendMaterialConfirmation(
        ctx,
        await readHeading(pending.meetupId),
        pending.meetupId,
        pending.version,
        title,
        pending.source,
        pending.origin,
        pending.kind === "material-rename-single"
          ? pending.materialId
          : undefined,
      );
      outcome = {
        level: "info",
        message: "material confirmation sent",
        result: "ok",
        use_case: useCase,
        meetup_id: pending.meetupId,
        identity_id: identity.person.identityId,
      };
      return;
    }
    if (replyId !== undefined && pending?.kind === "meetup-announcement-body") {
      useCase = "announce_meetup";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign meetup announcement answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      const checked = announcementBodyCheck(
        ctx.message?.text ?? "",
        ctx.message?.entities ?? [],
      );
      // Предел Telegram считается по самому посту: подпись и разметка занимают
      // место сверх тела, поэтому проверяем собранный видимый текст.
      const fits =
        checked.kind === "ok" &&
        announcementFits(ctx.from?.first_name ?? "Организатор", checked.html);
      if (checked.kind !== "ok" || !fits) {
        const reason = checked.kind === "ok" ? "too-long" : checked.kind;
        await refuseAnswer(
          ctx,
          questions,
          pending,
          reason === "empty"
            ? "Анонс не может быть пустым. Нажми «Ввести заново», чтобы прислать текст ещё раз."
            : reason === "too-long"
              ? "Анонс с подписью не помещается в сообщение Telegram. Сократи его и нажми «Ввести заново»."
              : "В тексте есть запрещённый символ. Нажми «Ввести заново» и пришли анонс ещё раз.",
          replyId,
        );
        outcome = {
          level: "info",
          message: "meetup announcement body rejected",
          result: "ok",
          use_case: useCase,
          meetup_id: pending.meetupId,
          identity_id: identity.person.identityId,
        };
        return;
      }
      // Версию читаем перед кадром подтверждения: она едет в кнопке, чтобы
      // сходку, изменившуюся за время набора текста, человек выбрал заново.
      const current = await runtime.dispatcher.execute({
        identity: identity.person,
        intent: "view-meetup",
        meetupId: pending.meetupId,
        ...rpcCall(ctx, useCase),
      });
      if (current.kind !== "meetup-card") {
        await showFrame(
          ctx,
          "broadcast-result",
          "Сходку не удалось перечитать. Пришли текст анонса ещё раз ответом на вопрос.",
          exitToAnnouncements(uuidToToken(pending.meetupId)),
          "new",
        );
        outcome = screenBoundary(current, {
          ok: ["meetup-card"],
          okMessage: "meetup announcement body reread",
          rejectedMessage: "meetup announcement body reread rejected",
          useCase,
          meetupId: pending.meetupId,
        });
        return;
      }
      await sendAnnouncementConfirmation(
        ctx,
        runtime,
        pending.meetupId,
        current.meetup.version,
        checked.html,
        current.meetup,
      );
      await answered();
      outcome = {
        level: "info",
        message: "meetup announcement preview sent",
        result: "ok",
        use_case: useCase,
        meetup_id: pending.meetupId,
        identity_id: identity.person.identityId,
      };
      return;
    }
    if (replyId !== undefined && pending?.kind === "edit-material-text-body") {
      useCase = "announce_meetup";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign material text edit answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      const target = await resolveEditTextTarget(
        ctx,
        runtime,
        identity.person,
        useCase,
        {
          token: uuidToToken(pending.meetupId),
          materialToken: uuidToToken(pending.materialId),
        },
      );
      if (target.kind === "denied") {
        outcome = target.outcome;
        return;
      }
      if (
        target.seq !== pending.seq ||
        target.meetup.version !== pending.version
      ) {
        await showRefusal(
          ctx,
          "Пост или сходка изменились, пока ты готовил правку. Открой свежий пост и начни правку заново.",
          exitToFreshAnnouncementPost({
            token: uuidToToken(pending.meetupId),
            materialToken: uuidToToken(pending.materialId),
            postUrl: communityMessageLink(
              target.ref.chatId,
              target.ref.messageId,
            ),
          }),
          "new",
        );
        await answered();
        outcome = {
          level: "info",
          message: "material text edit session conflict",
          result: "ok",
          use_case: useCase,
          meetup_id: pending.meetupId,
          identity_id: identity.person.identityId,
        };
        return;
      }
      const checked = announcementBodyCheck(
        ctx.message?.text ?? "",
        ctx.message?.entities ?? [],
      );
      // Предел считается по исходной подписи из реестра, а не по имени того,
      // кто сейчас правит текст (PER-926, ревью координатора), и с пометкой
      // обновления в футере (PER-958). Итоговый момент правки фиксируется на
      // подтверждении, а здесь проверяется тот же предел.
      const footerOptions = {
        editedAt: (runtime.now ?? Date.now)(),
        timeZone: runtime.communityTimeZone ?? "UTC",
        today: communityToday(ctx),
      };
      const fits =
        checked.kind === "ok" &&
        announcementFits(target.record.signature, checked.html, footerOptions);
      if (checked.kind !== "ok" || !fits) {
        const reason = checked.kind === "ok" ? "too-long" : checked.kind;
        await refuseAnswer(
          ctx,
          questions,
          pending,
          reason === "empty"
            ? "Текст анонса не может быть пустым. Нажми «Ввести заново» и пришли новый текст."
            : reason === "too-long"
              ? "Текст с подписью не помещается в сообщение Telegram. Сократи его и нажми «Ввести заново»."
              : "В тексте есть запрещённый символ. Нажми «Ввести заново» и пришли текст ещё раз.",
          replyId,
        );
        outcome = {
          level: "info",
          message: "material text edit body rejected",
          result: "ok",
          use_case: useCase,
          meetup_id: pending.meetupId,
          identity_id: identity.person.identityId,
        };
        return;
      }
      const preview = await withCustomEmojiFallback(
        checked.html,
        (html) => ctx.reply(html, { parse_mode: "HTML" }),
        announceCustomEmojiFallback(runtime, "edit preview"),
      );
      const token = uuidToToken(pending.meetupId);
      const materialToken = uuidToToken(pending.materialId);
      const print = announcementPrintOfMessage(preview.value, preview.html);
      const confirmation = await ctx.reply(
        [
          submenuText("Изменить текст анонса?", target.meetup),
          "",
          escapeHtml(
            "Выше — новый текст поста. Бот заменит его в чате сообщества на месте, сохранив исходные подпись и кнопку, и новый пост не опубликует.",
          ),
        ].join("\n"),
        {
          reply_parameters: { message_id: preview.value.message_id },
          parse_mode: "HTML",
          ...screenMark("meetup-text-edit-confirm"),
          reply_markup: confirmKeyboard({
            yes: "Да, изменить текст",
            yesData: announcementsConfirmEditTextData(
              token,
              materialToken,
              print,
              target.meetup.version,
            ),
            noData: announcementDeclineEditTextData(token, materialToken),
            irreversible: false,
          }),
        },
      );
      rememberEditFrame(
        questionKey(ctx.chat?.id ?? 0, confirmation.message_id),
        {
          kind: "edit-material-text-confirm",
          meetupId: pending.meetupId,
          materialId: pending.materialId,
          chatId: target.ref.chatId,
          messageId: target.ref.messageId,
          version: target.meetup.version,
          seq: target.seq,
          print,
          telegramUserId: ctx.from?.id ?? 0,
          expiresAt: Date.now() + questionTtlMs,
        },
      );
      await answered();
      outcome = {
        level: "info",
        message: "material text edit preview sent",
        result: "ok",
        use_case: useCase,
        meetup_id: pending.meetupId,
        identity_id: identity.person.identityId,
      };
      return;
    }
    if (replyId !== undefined && pending?.kind === "meetup-announcement-link") {
      useCase = "announce_meetup";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign meetup announcement link ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      const chat = runtime.communityChat;
      const stored = announcementPosts.unknown(pending.key);
      if (
        chat === undefined ||
        !isCommunitySupergroup(chat.chatId) ||
        stored === undefined
      ) {
        await showRefusal(
          ctx,
          "Операция больше недоступна. Проверь чат и открой «Анонсы» заново.",
          exitToAnnouncements(uuidToToken(pending.meetupId)),
        );
        outcome = {
          level: "info",
          message: "meetup announcement link operation stale",
          result: "ok",
          use_case: useCase,
          identity_id: identity.person.identityId,
        };
        return;
      }
      // Источник ссылки и чат обязаны совпадать с чатом сообщества, иначе
      // материалом стала бы ссылка на чужой пост (ADR-087, п. 4).
      const messageId = parseCommunityPostLink(
        ctx.message?.text ?? "",
        chat.chatId,
      );
      if (messageId === undefined) {
        await refuseAnswer(
          ctx,
          questions,
          pending,
          "Нужна ссылка на пост этого чата вида https://t.me/c/…",
        );
        outcome = {
          level: "info",
          message: "meetup announcement link rejected",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const current = await runtime.dispatcher.execute({
        identity: identity.person,
        intent: "view-meetup",
        meetupId: pending.meetupId,
        ...rpcCall(ctx, useCase),
      });
      if (current.kind !== "meetup-card") {
        await showFrame(
          ctx,
          "broadcast-result",
          "Сходку не удалось перечитать. Пришли ссылку ещё раз ответом на вопрос.",
          exitToAnnouncements(uuidToToken(pending.meetupId)),
          "new",
        );
        outcome = screenBoundary(current, {
          ok: ["meetup-card"],
          okMessage: "meetup announcement link reread",
          rejectedMessage: "meetup announcement link reread rejected",
          useCase,
          meetupId: pending.meetupId,
        });
        return;
      }
      if (
        current.viewer?.manages !== true ||
        current.meetup.visibility !== "visible" ||
        current.meetup.lifecycle === "cancelled"
      ) {
        await showRefusal(
          ctx,
          "Материалы этой сходки сейчас править нельзя.",
          current.viewer?.manages === true
            ? exitToAnnouncements(uuidToToken(pending.meetupId))
            : exitToCard(uuidToToken(pending.meetupId)),
        );
        outcome = {
          level: "info",
          message: "meetup announcement link rejected by rights",
          result: "ok",
          use_case: useCase,
          identity_id: identity.person.identityId,
        };
        return;
      }
      const materialId = announcementMaterialId(pending.meetupId, pending.key);
      const result = await runtime.dispatcher.execute({
        identity: identity.person,
        intent: "attach-material",
        meetupId: pending.meetupId,
        material: {
          id: materialId,
          title: announcementMaterialTitle({
            publishedAt: stored.publishedAt ?? (runtime.now ?? Date.now)(),
            preview: announcementPreview(stored.body),
            timeZone: runtime.communityTimeZone ?? "UTC",
            today: communityToday(ctx),
          }),
          source: {
            kind: "message-link",
            url: communityMessageLink(chat.chatId, messageId),
          },
        },
        expectedVersion: current.meetup.version,
        ...afterTelegram(rpcCall(ctx, useCase)),
      });
      const attached =
        result.kind === "material-attached" ||
        (result.kind === "conflict" &&
          result.meetup.materials.some(
            (material) => material.id === materialId,
          ));
      if (!attached) {
        // Запись остаётся неопределённой: "Да, повторить" не сможет записать
        // материал по этому ключу, поэтому предлагаем проверку чата и ссылку.
        await showScreen(
          ctx,
          announcementUnknownScreen({
            token: uuidToToken(pending.meetupId),
            key: pending.key,
          }),
        );
        outcome = {
          level: "warn",
          message: "meetup announcement link material failed",
          result: "error",
          use_case: useCase,
          meetup_id: pending.meetupId,
          identity_id: identity.person.identityId,
          error_category: "dependency_unavailable",
          error: result.kind,
        };
        return;
      }
      announcementPosts.remember(pending.key, messageId);
      await answered();
      await showScreen(ctx, {
        id: "outcome",
        text: outcomeText(
          "Пост из чата добавлен в «Материалы» сходки. Новый пост не публиковался.",
        ),
        keyboard: exitToAnnouncements(uuidToToken(pending.meetupId)),
        format: "HTML",
      });
      outcome = {
        level: "info",
        message: "meetup announcement linked by user",
        result: "ok",
        use_case: useCase,
        meetup_id: pending.meetupId,
        identity_id: identity.person.identityId,
      };
      return;
    }
    if (replyId !== undefined && pending?.kind === "broadcast-body") {
      useCase = "send_broadcast";
      const audience = pending.audience;
      const meetupId =
        audience.kind === "meetup" ? audience.meetupId : undefined;
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign broadcast answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      if (!mayBroadcast(audience, identity.person)) {
        await answered();
        await showRefusal(
          ctx,
          broadcastForbiddenText[audience.kind],
          exitToMeetups(),
        );
        outcome = broadcastForbiddenOutcome(identity.person, meetupId);
        return;
      }
      // Фото, стикер и прочее без текста — тот же пустой ввод: рассылка несёт
      // только текст автора, а вопрос остаётся ждать настоящего ответа.
      const checked = checkBroadcastBody(ctx.message?.text ?? "");
      if (checked.kind !== "ok") {
        await refuseAnswer(
          ctx,
          questions,
          pending,
          broadcastBodyRetryText[checked.kind],
          replyId,
        );
        outcome = {
          level: "info",
          message: "broadcast body rejected",
          result: "ok",
          use_case: useCase,
          ...(meetupId === undefined ? {} : { meetup_id: meetupId }),
          identity_id: identity.person.identityId,
        };
        return;
      }
      // Сходку здесь не перечитывают: сбой Meetups на этом шаге стоил бы
      // человеку набранного текста. Название для кадра записано при вопросе, а
      // сходку, исчезнувшую за время набора, отклонит Notifications на отправке.
      // Вопрос снимается только после кадров: упавшая отправка оставляет его
      // ждать того же ответа.
      const preview = await runtime.dispatcher.execute({
        identity: identity.person,
        intent: "preview-broadcast",
        audience,
        ...rpcCall(ctx, useCase),
      });
      if (preview.kind !== "broadcast-audience") {
        await showFrame(
          ctx,
          "broadcast-result",
          previewFailureText(preview, audience),
          broadcastExit(audience),
          "new",
        );
        await answered(
          preview.kind === "dependency-rejected" &&
            (preview.reason === "timeout" || preview.reason === "unavailable")
            ? preview
            : undefined,
        );
        outcome = {
          ...screenBoundary(preview, {
            ok: ["broadcast-audience"],
            okMessage: "broadcast confirmation sent",
            rejectedMessage: "broadcast preview rejected",
            useCase,
            ...(meetupId === undefined ? {} : { meetupId }),
          }),
          identity_id: identity.person.identityId,
        };
        return;
      }
      await sendBroadcastConfirmation(
        ctx,
        audience,
        checked.body,
        pending.meetupTitle,
        preview.recipientCount,
      );
      await answered();
      outcome = {
        level: "info",
        message: "broadcast confirmation sent",
        result: "ok",
        use_case: useCase,
        ...(meetupId === undefined ? {} : { meetup_id: meetupId }),
        identity_id: identity.person.identityId,
      };
      return;
    }
    if (
      replyId !== undefined &&
      (pending?.kind === "channel-code" || pending?.kind === "channel-label") &&
      ctx.message?.text !== undefined
    ) {
      useCase = "manage_community";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign channel answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      if (!canManageMembers(identity.person)) {
        await answered();
        await showRefusal(ctx, sourceChannelsForbiddenText, exitToMeetups());
        outcome = sourceChannelsForbiddenOutcome(identity.person);
        return;
      }
      const answer = ctx.message.text.trim();
      if (pending.kind === "channel-code") {
        // Код проверяется до вопроса о подписи: иначе отказ Identity пришёл бы
        // только после второго ответа, и подпись пришлось бы набирать заново.
        const valid = isSourceChannelCode(answer);
        if (valid) {
          await askQuestion(
            ctx,
            questions,
            {
              kind: "channel-label",
              code: answer,
              telegramUserId: pending.telegramUserId,
            },
            channelLabelPrompt,
            replyId,
          );
        } else {
          await refuseAnswer(
            ctx,
            questions,
            bodyOf(pending),
            channelCodeRetryPrompt,
            replyId,
          );
        }
        outcome = {
          level: "info",
          message: valid
            ? "source channel label requested"
            : "source channel code rejected",
          result: "ok",
          use_case: useCase,
          identity_id: identity.person.identityId,
        };
        return;
      }
      const result: IdentityAdminResult<boolean> =
        runtime.identity.createSourceChannel === undefined
          ? {
              kind: "unavailable",
              cause: new Error("source channels are not configured"),
            }
          : await runtime.identity.createSourceChannel(
              identity.person,
              { code: pending.code, label: answer },
              rpcCall(ctx, useCase),
            );
      if (result.kind === "invalid" || result.kind === "unavailable") {
        // Код проверен на первом шаге, поэтому отказ — о подписи. Сбой
        // Identity тоже переспрашивает подпись: канал не сохранён, и тот же
        // ответ можно прислать ещё раз, а не набирать код заново.
        await refuseAnswer(
          ctx,
          questions,
          bodyOf(pending),
          result.kind === "invalid"
            ? channelLabelRetryPrompt
            : channelSaveRetryPrompt,
          replyId,
        );
        outcome = adminOutcome(result, identity.person.identityId);
        return;
      }
      await answered();
      if (result.kind === "forbidden") {
        await showRefusal(ctx, sourceChannelsForbiddenText, exitToMeetups());
        outcome = adminOutcome(result, identity.person.identityId);
        return;
      }
      await renderSourceChannels(
        ctx,
        runtime,
        identity.person,
        { code: pending.code },
        result.value
          ? "Канал заведён."
          : "Канал с этим кодом уже есть, подпись прежняя.",
      );
      outcome = adminOutcome(result, identity.person.identityId);
      return;
    }
    // Фото приза идущего розыгрыша (PER-773): ответ любого вида — не фото
    // задаёт вопрос заново.
    if (
      replyId !== undefined &&
      pending?.kind === "console-raffle-prize-photo" &&
      ctx.message !== undefined
    ) {
      useCase = "manage_auction";
      outcome = await answerRafflePrizePhoto(
        ctx,
        runtime,
        questions,
        photos,
        pending,
        replyId,
        answered,
      );
      return;
    }
    // Промо-видео (PER-774): ответ любого вида — не видео задаёт вопрос
    // заново.
    if (
      replyId !== undefined &&
      pending?.kind === "console-promo-video" &&
      ctx.message !== undefined
    ) {
      useCase = "manage_auction";
      outcome = await handlePromoVideoAnswer(
        ctx,
        runtime,
        questions,
        photos,
        pending,
        replyId,
        answered,
      );
      return;
    }
    // Своё фото или видео объявления (PER-776): ответ любого вида — не фото и
    // не видео задаёт вопрос заново.
    if (
      replyId !== undefined &&
      pending?.kind === "console-announcement-media" &&
      ctx.message !== undefined
    ) {
      useCase = "manage_auction";
      outcome = await handleAnnouncementMedia(
        ctx,
        runtime,
        questions,
        photos.albums,
        pending,
        replyId,
        answered,
      );
      return;
    }
    if (
      replyId !== undefined &&
      pending !== undefined &&
      isConsoleQuestion(pending) &&
      ctx.message?.text !== undefined
    ) {
      useCase = "manage_auction";
      const question = consoleQuestionIntents[pending.kind];
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: question.foreign,
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      // Вопрос задаётся только держателю права вести аукцион, но старый
      // вопрос остаётся в чате: отказ приходит до Auction, как у формы лота.
      if (!canRunAuctions(identity.person)) {
        await answered();
        outcome = await refuseConsole(ctx, identity.person);
        return;
      }
      // Ключ команды выводится из самого ответа (PER-699): повторная доставка
      // того же сообщения Telegram приходит в Auction повтором команды и
      // получает исходный ответ. Новое сообщение с тем же текстом — новая
      // команда. Исключение — окно «Счастливых часов»: окна бот собирает из
      // прочитанного пульта и дописывает новое, поэтому поздний повтор
      // прислал бы окно дважды, а Auction ответил бы на тот же ключ исходным
      // «принято», не сверяя состав, — и бот нарисовал бы окно, которого нет.
      // Со своим ключом такой повтор честно получает отказ «пересекается».
      // Ответ о запуске окна команды не шлёт: её ключ рождается на «Да».
      const answer = {
        identity: identity.person,
        auctionId: pending.auctionId,
        value: ctx.message.text,
        opId:
          pending.kind === "console-window"
            ? createUuidV7()
            : answerOpId(ctx.message, pending.kind),
        ...rpcCall(ctx, useCase),
      };
      const result = await runtime.dispatcher.execute(
        pending.kind === "console-set"
          ? // Идентификатор сета выбирает вызывающий (ADR-073): он выводится
            // из ответа, как ключ команды, поэтому повтор того же сообщения
            // сохраняет тот же сет, а не заводит второй.
            {
              ...answer,
              intent: "add-lot-set",
              lotSetId: answerOpId(ctx.message, "console-set-id"),
            }
          : pending.kind === "console-section"
            ? // Раздел ленты (PER-719): номер переименуемого раздела едет в
              // шаге вопроса.
              {
                ...answer,
                intent: "name-lot-section",
                ...(pending.sectionId === undefined
                  ? {}
                  : { sectionId: pending.sectionId }),
              }
            : pending.kind === "console-announcement"
              ? // Объявление аукциона (PER-765): шаблон и номер окна или лота
                // едут в шаге вопроса; команды ответ не шлёт.
                {
                  ...answer,
                  intent: "answer-announcement",
                  template: pending.template,
                  ...(pending.ref === undefined ? {} : { ref: pending.ref }),
                }
              : {
                  ...answer,
                  intent: consoleQuestionIntents[pending.kind].intent,
                },
      );
      // Текст оплаты (PER-322) отвечает сводкой счетов, номер победителя
      // (PER-727) — подтверждением итога, а новый приз (PER-737) —
      // подтверждением смены, а не пультом.
      outcome = await (pending.kind === "console-payment-text"
        ? renderInvoicesResult
        : pending.kind === "console-raffle-winner"
          ? renderRaffleWinnerResult
          : pending.kind === "console-raffle-prize-change"
            ? renderRafflePrizeChangeResult
            : pending.kind === "console-announcement"
              ? renderAnnouncementResult
              : pending.kind === "console-period"
                ? renderHappyHourResult
                : renderConsoleResult)(ctx, runtime, result, {
        person: identity.person,
        questions,
        replyId,
        // Момент и приз розыгрыша спрашивает «Розыгрыш» пульта (PER-802):
        // исход ответа возвращает туда.
        ...(pending.kind === "console-raffle" ||
        pending.kind === "console-raffle-prize"
          ? { section: "raffle" as const }
          : pending.kind === "console-final-time"
            ? { section: "final" as const }
            : {}),
      });
      if (
        result.kind !== "auction-week-ask" &&
        result.kind !== "auction-raffle-ask" &&
        result.kind !== "auction-raffle-prize-ask" &&
        result.kind !== "auction-payment-term-ask" &&
        result.kind !== "auction-final-time-ask" &&
        result.kind !== "payment-text-ask" &&
        result.kind !== "raffle-winner-ask" &&
        result.kind !== "raffle-prize-change-ask" &&
        result.kind !== "announcement-ask" &&
        result.kind !== "step-window-ask" &&
        result.kind !== "step-window-launch-ask" &&
        result.kind !== "lot-set-ask" &&
        result.kind !== "lot-section-ask" &&
        result.kind !== "happy-hour-period-ask"
      ) {
        await answered(result);
      }
      return;
    }
    // Стартовая или шаг лота в периоде «Счастливых часов» (PER-787): ответ
    // текстом, ключ команды — из самого сообщения, как у вопросов пульта.
    if (
      replyId !== undefined &&
      pending?.kind === "happy-hour-lot" &&
      ctx.message?.text !== undefined
    ) {
      useCase = "manage_auction";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign happy hour terms answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      if (!canRunAuctions(identity.person)) {
        await answered();
        outcome = await refuseConsole(ctx, identity.person);
        return;
      }
      const result = await runtime.dispatcher.execute({
        identity: identity.person,
        intent: "set-lot-happy-hour",
        lotId: pending.lotId,
        period: pending.period,
        field: pending.field,
        value: ctx.message.text,
        opId: answerOpId(ctx.message, "happy-hour-lot"),
        ...rpcCall(ctx, useCase),
      });
      outcome = await renderHappyHourResult(ctx, runtime, result, {
        person: identity.person,
        questions,
        replyId,
      });
      if (result.kind !== "lot-happy-hour-ask") {
        await answered(result);
      }
      return;
    }
    if (
      replyId !== undefined &&
      pending?.kind === "final-ask" &&
      ctx.message?.text !== undefined
    ) {
      useCase = "manage_auction";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign final ask answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      if (!canRunAuctions(identity.person)) {
        await answered();
        outcome = await refuseConsole(ctx, identity.person);
        return;
      }
      // Ключ команды выводится из самого ответа (PER-699): повторная доставка
      // того же сообщения не поднимает ask второй раз — Auction отвечает
      // исходным исходом. Новое сообщение с той же ценой — новая команда.
      const result = await runtime.dispatcher.execute({
        identity: identity.person,
        intent: "advance-final-ask",
        auctionId: pending.auctionId,
        position: pending.position,
        value: ctx.message.text,
        opId: answerOpId(ctx.message, "final-ask"),
        ...rpcCall(ctx, useCase),
      });
      outcome = await renderConsoleResult(ctx, runtime, result, {
        person: identity.person,
        questions,
        replyId,
      });
      if (result.kind !== "final-ask") await answered(result);
      return;
    }
    // «Другой человек…» (PER-565): ответ — имя или его часть; найденные —
    // экран с людьми, «Никого не нашлось» — экран с исходом.
    if (
      replyId !== undefined &&
      pending?.kind === "floor-search" &&
      ctx.message?.text !== undefined
    ) {
      useCase = "manage_auction";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign floor search answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      if (!canRunAuctions(identity.person)) {
        await answered();
        outcome = await refuseConsole(ctx, identity.person);
        return;
      }
      const result = await runtime.dispatcher.execute({
        identity: identity.person,
        intent: "view-floor-bids",
        auctionId: pending.auctionId,
        page: 0,
        search: ctx.message.text,
        ...rpcCall(ctx, useCase),
      });
      outcome = await renderFloorResult(ctx, runtime, result, {
        person: identity.person,
        questions,
        replyId,
      });
      await answered(result);
      return;
    }
    if (
      replyId !== undefined &&
      pending?.kind === "lot" &&
      pending.question.kind === "image"
    ) {
      useCase = "manage_lot";
      const question = pending.question;
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign lot form answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      if (!canRunAuctions(identity.person)) {
        await answered();
        outcome = await refuseLotForm(ctx, identity.person);
        return;
      }
      outcome = await answerLotPhoto(ctx, runtime, questions, photos, {
        person: identity.person,
        question,
        replyId,
        answered,
      });
      return;
    }
    if (
      replyId !== undefined &&
      pending?.kind === "lot" &&
      pending.question.kind !== "image" &&
      ctx.message?.text !== undefined
    ) {
      useCase = "manage_lot";
      const question = pending.question;
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign lot form answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      // Вопрос формы задаётся только держателю права вести аукцион, но старый
      // вопрос остаётся в чате, и шаг его кнопки можно прислать и чужой.
      // Отказ приходит до Auction: иначе цена прошла бы разбор и человек
      // получил бы второй вопрос вместо отказа.
      if (!canRunAuctions(identity.person)) {
        await answered();
        outcome = await refuseLotForm(ctx, identity.person);
        return;
      }
      const result = await runtime.dispatcher.execute(
        lotAnswerRequest(question, ctx.message.text, {
          identity: identity.person,
          ...rpcCall(ctx, useCase),
        }),
      );
      // Новый вопрос сам снимает прежний после того, как ушёл; остальные
      // исходы, кроме сбоя Auction, вопрос закрывают.
      outcome = await renderLotAnswer(ctx, questions, result, {
        person: identity.person,
        answered: question,
        replyId,
      });
      if (result.kind !== "lot-ask") await answered(result);
      return;
    }
    // Ник назначаемого администратора (PER-521): Identity здесь не зовётся —
    // ник проверяется по форме и уходит в «Да» подтверждения, а назначение
    // делает нажатие. Без права вопрос не задаётся, но старый остаётся в чате.
    if (
      replyId !== undefined &&
      pending?.kind === "administrator-username" &&
      ctx.message?.text !== undefined
    ) {
      useCase = "manage_community";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign form answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      if (!canGrantAdmins(identity.person)) {
        await answered();
        await showRefusal(
          ctx,
          administratorsForbiddenText,
          exitToMeetups(),
          "new",
        );
        outcome = {
          level: "warn",
          message: "management rejected",
          result: "error",
          use_case: useCase,
          identity_id: identity.person.identityId,
          error_category: "authorization",
          error: "management_forbidden",
        };
        return;
      }
      const username = appointUsername(ctx.message.text);
      if (username === undefined) {
        await refuseAnswer(
          ctx,
          questions,
          bodyOf(pending),
          "Это не похоже на ник Telegram. Ник присылают с @ или без.",
          replyId,
        );
        outcome = {
          level: "info",
          message: "administrator username rejected",
          result: "ok",
          use_case: useCase,
          identity_id: identity.person.identityId,
        };
        return;
      }
      await answered();
      await showScreen(ctx, {
        ...appointConfirmScreen(
          username,
          ctx.from?.username?.toLowerCase() === username.toLowerCase(),
        ),
        delivery: "new",
      });
      outcome = {
        level: "info",
        message: "administrator appointment asked",
        result: "ok",
        use_case: useCase,
        identity_id: identity.person.identityId,
      };
      return;
    }
    // Ник назначаемого организатора сходки (PER-749; ADR-076 п. 7, дополнение
    // 2026-11-13): Identity находит человека только читая, профиль постороннему
    // не заводится. Отказ по нику — свой кадр с «Ввести заново», найденный —
    // подтверждение, в «Да» которого едет его идентификатор, а назначает нажатие.
    if (
      replyId !== undefined &&
      pending?.kind === "organizer-username" &&
      ctx.message?.text !== undefined
    ) {
      useCase = "update_meetup";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign form answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      const person = identity.person;
      const token = uuidToToken(pending.meetupId);
      if (!canOrganizeMeetups(person)) {
        await answered();
        await showRefusal(
          ctx,
          organizersForbiddenText,
          exitToCard(token),
          "new",
        );
        outcome = organizersForbiddenOutcome(person, pending.meetupId, useCase);
        return;
      }
      const username = appointUsername(ctx.message.text);
      if (username === undefined) {
        await refuseAnswer(
          ctx,
          questions,
          bodyOf(pending),
          "Это не похоже на ник Telegram. Ник присылают с @ или без.",
          replyId,
        );
        outcome = {
          level: "info",
          message: "organizer username rejected",
          result: "ok",
          use_case: useCase,
          identity_id: person.identityId,
          meetup_id: pending.meetupId,
        };
        return;
      }
      const found =
        runtime.identity.findOrganizerCandidate === undefined
          ? {
              kind: "unavailable" as const,
              cause: new Error("organizer search is not configured"),
            }
          : await runtime.identity.findOrganizerCandidate(
              person,
              username,
              rpcCall(ctx, useCase),
            );
      // `invalid` — Identity не разобрал ник, который бот уже проверил, или
      // метода у неё ещё нет (бот выложен раньше): это сбой, а не отказ по
      // нику. Ответ получает «Ввести заново», а не тупик: тот же ник можно
      // прислать, когда Identity ответит.
      if (found.kind === "unavailable" || found.kind === "invalid") {
        await refuseAnswer(
          ctx,
          questions,
          bodyOf(pending),
          organizerSearchFailedText,
          replyId,
        );
        outcome = {
          level: "error",
          message: "organizer search failed",
          result: "error",
          use_case: useCase,
          identity_id: person.identityId,
          meetup_id: pending.meetupId,
          error_category:
            found.kind === "invalid" ? "invariant" : "dependency_unavailable",
          error:
            found.kind === "invalid"
              ? "identity_rejected_request"
              : errorText(found.cause),
        };
        return;
      }
      await answered();
      if (found.kind === "forbidden") {
        await showRefusal(
          ctx,
          organizersForbiddenText,
          exitToCard(token),
          "new",
        );
        outcome = organizersForbiddenOutcome(person, pending.meetupId, useCase);
        return;
      }
      if (found.kind !== "ok") {
        // Отказ по нику — штатный ответ Identity, а не сбой.
        await showScreen(ctx, {
          ...appointOrganizerRetryScreen(
            candidateRefusalText(found),
            `@${username}`,
            token,
          ),
          delivery: "new",
        });
        outcome = {
          level: "info",
          message: "organizer candidate refused",
          result: "ok",
          use_case: useCase,
          identity_id: person.identityId,
          meetup_id: pending.meetupId,
        };
        return;
      }
      const current = await runtime.dispatcher.execute({
        identity: person,
        intent: "view-meetup",
        meetupId: pending.meetupId,
        ...rpcCall(ctx, useCase),
      });
      if (current.kind !== "meetup-card") {
        ctx.fresh = true;
        await renderMeetupCard(
          ctx,
          current,
          true,
          runtime.presentation ?? "rich",
        );
        outcome = screenBoundary(current, {
          ok: ["meetup-card"],
          okMessage: "organizer appointment asked",
          rejectedMessage: "organizer appointment rejected",
          useCase,
          meetupId: pending.meetupId,
        });
        return;
      }
      await showScreen(ctx, {
        ...appointOrganizerConfirmScreen(
          current.meetup,
          found.value,
          found.value.identityId === person.identityId,
        ),
        delivery: "new",
      });
      outcome = {
        level: "info",
        message: "organizer appointment asked",
        result: "ok",
        use_case: useCase,
        identity_id: person.identityId,
        meetup_id: pending.meetupId,
      };
      return;
    }
    if (
      replyId !== undefined &&
      (pending?.kind === "attendee-search" ||
        pending?.kind === "attendee-username") &&
      ctx.message?.text !== undefined
    ) {
      useCase = "update_meetup";
      const isSearch = pending.kind === "attendee-search";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign form answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      const person = identity.person;
      const token = uuidToToken(pending.meetupId);
      if (!canOrganizeMeetups(person)) {
        await answered();
        await showRefusal(
          ctx,
          organizersForbiddenText,
          exitToCard(token),
          "new",
        );
        outcome = organizersForbiddenOutcome(person, pending.meetupId, useCase);
        return;
      }
      const input = normalizeAttendeeInput(ctx.message.text);
      if (input === undefined) {
        await refuseAnswer(
          ctx,
          questions,
          bodyOf(pending),
          isSearch ? attendeeSearchInvalidText : attendeeUsernameInvalidText,
          replyId,
        );
        outcome = {
          level: "info",
          message: isSearch
            ? "attendee search query rejected"
            : "attendee username rejected",
          result: "ok",
          use_case: useCase,
          identity_id: person.identityId,
          meetup_id: pending.meetupId,
        };
        return;
      }
      const current = await runtime.dispatcher.execute({
        identity: person,
        intent: "view-meetup-attendees",
        meetupId: pending.meetupId,
        ...rpcCall(ctx, useCase),
      });
      if (current.kind !== "meetup-attendees" || current.meetup === undefined) {
        if (current.kind === "meetup-not-found") {
          await answered();
          ctx.fresh = true;
          await renderMeetupCard(
            ctx,
            current,
            true,
            runtime.presentation ?? "rich",
          );
        } else if (
          current.kind === "dependency-rejected" &&
          current.reason === "forbidden"
        ) {
          await answered();
          await showRefusal(
            ctx,
            organizersForbiddenText,
            exitToCard(token),
            "new",
          );
        } else {
          await refuseAnswer(
            ctx,
            questions,
            bodyOf(pending),
            isSearch ? attendeeSearchFailedText : attendeeUsernameFailedText,
            replyId,
          );
        }
        outcome = screenBoundary(current, {
          ok: ["meetup-attendees"],
          okMessage: isSearch
            ? "attendee search loaded"
            : "attendee username loaded",
          rejectedMessage: isSearch
            ? "attendee search rejected"
            : "attendee username rejected",
          useCase,
          meetupId: pending.meetupId,
        });
        return;
      }
      if (!meetupViewer(person, current.meetup).manages) {
        await answered();
        await showRefusal(
          ctx,
          organizersForbiddenText,
          exitToCard(token),
          "new",
        );
        outcome = organizersForbiddenOutcome(person, pending.meetupId, useCase);
        return;
      }
      if (current.meetup.lifecycle === "cancelled") {
        await answered();
        await showScreen(ctx, {
          ...attendeesOutcomeScreen({
            outcome: attendeesCancelledAddText,
            subject: meetupTitleLabel(current.meetup.title),
            parent: toAttendeesManage(token),
          }),
          delivery: "new",
        });
        outcome = organizersRejectedOutcome(
          person,
          pending.meetupId,
          useCase,
          "invariant",
          "meetup_cancelled",
        );
        return;
      }
      if (isSearch) {
        const found =
          runtime.identity.searchCommunityMembers === undefined
            ? {
                kind: "unavailable" as const,
                cause: new Error("community member search is not configured"),
              }
            : await runtime.identity.searchCommunityMembers(
                person,
                input,
                rpcCall(ctx, useCase),
              );
        if (found.kind === "unavailable" || found.kind === "invalid") {
          await refuseAnswer(
            ctx,
            questions,
            bodyOf(pending),
            attendeeSearchFailedText,
            replyId,
          );
          outcome = {
            level: "error",
            message: "attendee search failed",
            result: "error",
            use_case: useCase,
            identity_id: person.identityId,
            meetup_id: pending.meetupId,
            error_category:
              found.kind === "invalid" ? "invariant" : "dependency_unavailable",
            error:
              found.kind === "invalid"
                ? "identity_rejected_request"
                : errorText(found.cause),
          };
          return;
        }
        await answered();
        if (found.kind === "forbidden") {
          await showRefusal(
            ctx,
            organizersForbiddenText,
            exitToCard(token),
            "new",
          );
          outcome = organizersForbiddenOutcome(
            person,
            pending.meetupId,
            useCase,
          );
          return;
        }
        const filtered = filterSearchCandidates(
          found.matches,
          new Set(current.attendees.identityIds),
        );
        if (filtered.candidates.length === 0) {
          const emptyOutcome =
            filtered.ambiguousCount > 0
              ? `Ник не определяет человека. По запросу «${input}» нашлись несколько профилей с одинаковым ником — попроси человека написать боту и попробуй снова.`
              : filtered.alreadyCount > 0
                ? `Никого нового не нашлось. По запросу «${input}» нашлись только участники, которые уже есть в составе.`
                : `Никого не нашлось. По запросу «${input}» среди участников сообщества совпадений нет — попробуй другой запрос или добавь человека по нику.`;
          await showScreen(ctx, {
            ...attendeesOutcomeScreen({
              outcome: emptyOutcome,
              subject: meetupTitleLabel(current.meetup.title),
              parent: toAttendeesManage(token),
              action: {
                label: "Искать снова",
                data: askAttendeeSearchData(token),
              },
              secondaryAction: {
                label: "Добавить по нику",
                data: askAttendeeUsernameData(token),
              },
            }),
            delivery: "new",
          });
        } else {
          await showScreen(ctx, {
            ...attendeesSearchScreen({
              meetup: current.meetup,
              query: input,
              candidates: filtered.candidates,
              ambiguousSkipped: filtered.ambiguousCount > 0,
            }),
            delivery: "new",
          });
        }
        outcome = {
          level: "info",
          message: "attendee search shown",
          result: "ok",
          use_case: useCase,
          identity_id: person.identityId,
          meetup_id: pending.meetupId,
        };
        return;
      }
      const found =
        runtime.identity.resolveAttendeeByUsername === undefined
          ? {
              kind: "unavailable" as const,
              cause: new Error("attendee username lookup is not configured"),
            }
          : await runtime.identity.resolveAttendeeByUsername(
              person,
              input,
              rpcCall(ctx, useCase),
            );
      if (found.kind === "unavailable" || found.kind === "invalid") {
        await refuseAnswer(
          ctx,
          questions,
          bodyOf(pending),
          attendeeUsernameFailedText,
          replyId,
        );
        outcome = {
          level: "error",
          message: "attendee username lookup failed",
          result: "error",
          use_case: useCase,
          identity_id: person.identityId,
          meetup_id: pending.meetupId,
          error_category:
            found.kind === "invalid" ? "invariant" : "dependency_unavailable",
          error:
            found.kind === "invalid"
              ? "identity_rejected_request"
              : errorText(found.cause),
        };
        return;
      }
      await answered();
      if (found.kind === "forbidden") {
        await showRefusal(
          ctx,
          organizersForbiddenText,
          exitToCard(token),
          "new",
        );
        outcome = organizersForbiddenOutcome(person, pending.meetupId, useCase);
        return;
      }
      if (found.kind !== "bound" && found.kind !== "unbound") {
        await showScreen(ctx, {
          ...attendeesOutcomeScreen({
            outcome: attendeeUsernameRefusalText(found),
            subject: `@${input}`,
            parent: toAttendeesManage(token),
            action: {
              label: "Ввести заново",
              data: askAttendeeUsernameData(token),
            },
          }),
          delivery: "new",
        });
        outcome = {
          level: "info",
          message: "attendee username refused",
          result: "ok",
          use_case: useCase,
          identity_id: person.identityId,
          meetup_id: pending.meetupId,
        };
        return;
      }
      const added = await runtime.dispatcher.execute({
        identity: person,
        intent: "add-meetup-attendee",
        meetupId: pending.meetupId,
        target:
          found.kind === "bound"
            ? {
                kind: "bound",
                identityId: found.identityId,
                currentNormalizedUsername: found.normalizedUsername,
              }
            : {
                kind: "unbound",
                normalizedUsername: found.normalizedUsername,
              },
        ...rpcCall(ctx, useCase),
      });
      if (added.kind === "meetup-attendees") {
        await showScreen(ctx, {
          ...attendeesOutcomeScreen({
            outcome: attendeeAddedOutcome(
              found.kind,
              attendeeCountOf(added.attendees),
            ),
            subject: `@${found.normalizedUsername}`,
            parent: toAttendeesManage(token),
            action: {
              label: "Добавить ещё по нику",
              data: askAttendeeUsernameData(token),
            },
          }),
          delivery: "new",
        });
      } else if (
        added.kind === "dependency-rejected" &&
        added.reason === "invalid" &&
        added.precondition === true
      ) {
        const lifecycle = await readMeetupLifecycle(
          runtime,
          person,
          pending.meetupId,
          ctx,
          useCase,
        );
        await showScreen(ctx, {
          ...attendeesOutcomeScreen({
            outcome:
              lifecycle === "cancelled"
                ? attendeesCancelledAddText
                : lifecycle === undefined
                  ? attendeesPreconditionUnknownText
                  : attendeeDeclinedBySelfText,
            subject: `@${found.normalizedUsername}`,
            parent: toAttendeesManage(token),
            ...(lifecycle === "cancelled"
              ? {}
              : {
                  action: {
                    label: "Ввести заново",
                    data: askAttendeeUsernameData(token),
                  },
                }),
          }),
          delivery: "new",
        });
      } else {
        ctx.fresh = true;
        await renderAttendeesFailure(
          ctx,
          runtime,
          added,
          token,
          toAttendeesManage(token),
        );
      }
      outcome = screenBoundary(added, {
        ok: ["meetup-attendees"],
        okMessage: "attendee added by username",
        rejectedMessage: "attendee add by username rejected",
        useCase,
        meetupId: pending.meetupId,
      });
      return;
    }
    if (
      replyId !== undefined &&
      pending !== undefined &&
      (pending.kind === "allowed-username" || pending.kind === "meetup") &&
      ctx.message?.text !== undefined
    ) {
      useCase =
        pending.kind === "allowed-username"
          ? "manage_community"
          : pending.mode === "edit"
            ? "update_meetup"
            : "create_meetup";
      if (ctx.from?.id !== pending.telegramUserId) {
        outcome = {
          level: "info",
          message: "foreign form answer ignored",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      if (pending.kind === "allowed-username") {
        useCase = "manage_community";
        const identity = await resolvePerson(ctx, runtime, useCase);
        if (identity.kind === "failed") {
          outcome = identity.outcome;
          return;
        }
        const result =
          runtime.identity.addAllowedUsername === undefined
            ? {
                kind: "unavailable" as const,
                cause: new Error("community administration is not configured"),
              }
            : await runtime.identity.addAllowedUsername(
                identity.person,
                ctx.message.text,
                rpcCall(ctx, useCase),
              );
        if (result.kind === "invalid") {
          // Отказ задаёт вопрос заново: обычное сообщение после него ушло бы
          // мимо формы, и следующий текст остался бы без ответа.
          await refuseAnswer(
            ctx,
            questions,
            pending,
            "Это не похоже на ник Telegram. Ник присылают с @ или без.",
            replyId,
          );
          outcome = adminOutcome(result, identity.person.identityId);
          return;
        }
        if (result.kind === "ok") await answered();
        // Ответ на вопрос — сообщение, всплывающего текста у него нет: чем
        // кончилось, говорит строка над списком.
        await renderCommunity(
          ctx,
          runtime,
          identity.person,
          { kind: "usernames", page: 0 },
          result.kind === "ok"
            ? result.value
              ? "Ник добавлен."
              : "Этот ник уже есть в списке."
            : undefined,
        );
        outcome = adminOutcome(result, identity.person.identityId);
        return;
      }
      const identity = await resolvePerson(ctx, runtime, useCase);
      if (identity.kind === "failed") {
        outcome = identity.outcome;
        return;
      }
      const denied = await denyHubAccessIfNeeded(
        ctx,
        runtime,
        identity,
        useCase,
        false,
      );
      if (denied !== undefined) {
        outcome = denied;
        return;
      }
      const description = pending.field === "description";
      // «Ввести время»: ответ — только время выбранного дня (PER-907), момент
      // собирается здесь и уходит форме в том же виде, что и написанный текст.
      let value = ctx.message.text;
      // Ответ на старый вопрос с исходником ещё может прийти после выкладки.
      const legacy =
        description && pending.sourceShown === true
          ? legacyDescription(descriptionEditText(value, ctx.message.entities))
          : undefined;
      if (legacy !== undefined) value = legacy.text;
      else if (pending.day !== undefined) {
        const time = parseTimeOfDay(ctx.message.text);
        if (time === undefined) {
          await refuseAnswer(ctx, questions, pending, timeFormatHint, replyId);
          outcome = {
            level: "info",
            message: "meetup time rejected",
            result: "ok",
            use_case: useCase,
            meetup_id: pending.meetupId,
          };
          return;
        }
        value = momentOf(pending.day, time);
      }
      if (description && [...value].length > descriptionLimit) {
        await refuseAnswer(
          ctx,
          questions,
          pending,
          `Описание длиннее ${descriptionLimit} знаков. Сократи его и пришли ещё раз.`,
          replyId,
        );
        outcome = {
          level: "info",
          message: "meetup description too long",
          result: "ok",
          use_case: useCase,
          meetup_id: pending.meetupId,
        };
        return;
      }
      const result = await runtime.dispatcher.execute({
        identity: identity.person,
        intent:
          pending.mode === "edit" ? "update-meetup-field" : "set-meetup-field",
        field: pending.field,
        value,
        ...(description || pending.field === "title"
          ? { entities: legacy?.entities ?? formatting(ctx.message.entities) }
          : {}),
        meetupId: pending.meetupId,
        ...(pending.fresh === undefined ? {} : { fresh: true as const }),
        ...rpcCall(ctx, useCase),
      });
      await renderFormResult(
        ctx,
        result,
        questions,
        runtime.presentation ?? "rich",
        pending.mode === "edit" ? "publication" : "draft",
        pending.fresh,
      );
      await answered(result);
      outcome = screenBoundary(result, {
        ok: [
          "ask",
          "edit-ask",
          "draft",
          "published",
          "meetup-updated",
          "edit-unavailable",
          "confirm-past-schedule",
          "meetup-exists",
        ],
        okMessage: "meetup form answer handled",
        rejectedMessage: "meetup form answer rejected",
        useCase,
        meetupId: pending.meetupId,
      });
      return;
    }
    // Ответ без текста — фото, стикер, голос — значением не является. Вопрос
    // задаётся заново с подсказкой: клиент снова открывает режим ответа, а шаг
    // не теряется.
    if (
      replyId !== undefined &&
      pending !== undefined &&
      (pending.kind === "meetup" ||
        pending.kind === "allowed-username" ||
        pending.kind === "administrator-username" ||
        pending.kind === "organizer-username" ||
        pending.kind === "attendee-search" ||
        pending.kind === "attendee-username" ||
        pending.kind === "channel-code" ||
        pending.kind === "channel-label" ||
        pending.kind === "publish-moment" ||
        pending.kind === "lot" ||
        pending.kind === "console-week" ||
        pending.kind === "console-raffle" ||
        pending.kind === "console-raffle-prize" ||
        pending.kind === "console-payment-term" ||
        pending.kind === "console-final-time" ||
        pending.kind === "console-payment-text" ||
        pending.kind === "console-raffle-winner" ||
        pending.kind === "console-raffle-prize-change" ||
        pending.kind === "console-announcement" ||
        pending.kind === "console-window" ||
        pending.kind === "console-launch" ||
        pending.kind === "console-set" ||
        pending.kind === "console-section" ||
        pending.kind === "final-ask" ||
        pending.kind === "floor-search") &&
      ctx.message?.text === undefined
    ) {
      useCase =
        pending.kind === "allowed-username" ||
        pending.kind === "administrator-username" ||
        pending.kind === "channel-code" ||
        pending.kind === "channel-label"
          ? "manage_community"
          : pending.kind === "lot"
            ? "manage_lot"
            : pending.kind === "console-week" ||
                pending.kind === "console-raffle" ||
                pending.kind === "console-raffle-prize" ||
                pending.kind === "console-payment-term" ||
                pending.kind === "console-final-time" ||
                pending.kind === "console-payment-text" ||
                pending.kind === "console-raffle-winner" ||
                pending.kind === "console-raffle-prize-change" ||
                pending.kind === "console-announcement" ||
                pending.kind === "console-window" ||
                pending.kind === "console-launch" ||
                pending.kind === "console-set" ||
                pending.kind === "console-section" ||
                pending.kind === "final-ask" ||
                pending.kind === "floor-search"
              ? "manage_auction"
              : pending.kind === "meetup" && pending.mode === "create"
                ? "create_meetup"
                : "update_meetup";
      if (ctx.from?.id === pending.telegramUserId) {
        await refuseAnswer(
          ctx,
          questions,
          bodyOf(pending),
          textNeededHint,
          replyId,
        );
      }
      outcome = {
        level: "info",
        message: "non-text answer asked again",
        result: "ok",
        use_case: useCase,
      };
      return;
    }
    if (
      replyId !== undefined &&
      ctx.message?.reply_to_message?.from?.id === ctx.me.id
    ) {
      useCase =
        askedStep?.kind === "channel-label"
          ? "manage_community"
          : askedStep?.kind === "material-text"
            ? "announce_meetup"
            : "create_meetup";
      // Название материала по кнопке вопроса не восстановить — источник файла
      // жил в памяти процесса. Выход ведёт к материалам той же сходки.
      // Подпись канала — тоже: код, к которому она относится, жил в памяти.
      // Сеанс правки анонса — тоже: ревизия поста жила в памяти (PER-934).
      await showRefusal(
        ctx,
        askedStep?.kind === "material-title"
          ? "Этот вопрос уже устарел. Прикрепи материал заново."
          : askedStep?.kind === "channel-label"
            ? "Этот вопрос уже устарел. Заведи канал заново."
            : askedStep?.kind === "material-text"
              ? "Этот сеанс правки устарел. Открой пост и начни правку заново."
              : "Этот вопрос уже устарел. Открой раздел заново и повтори действие.",
        askedStep?.kind === "material-source" ||
          askedStep?.kind === "material-title"
          ? withNav(
              new InlineKeyboard(),
              toMaterials(askedStep.token, askedStep.origin),
            )
          : askedStep?.kind === "material-text"
            ? exitToFreshAnnouncementPost({
                token: askedStep.token,
                materialToken: askedStep.materialToken,
              })
            : askedStep?.kind === "channel-label"
              ? withNav(new InlineKeyboard(), toSourceChannels)
              : exitToMeetups(),
      );
      outcome = {
        level: "info",
        message: "stale form answer handled",
        result: "ok",
        use_case: useCase,
      };
      return;
    }
    if (parsed.kind === "malformed") {
      outcome = {
        level: "warn",
        message: "malformed telegram update",
        result: "error",
        error_category: "invariant",
        error: "telegram update failed validation",
      };
      return;
    }
    if (parsed.kind === "stray") {
      // Альбом приходит сообщением на каждый снимок: подсказка — одна.
      const group = ctx.message?.media_group_id;
      if (group !== undefined && !hintedAlbums.first(group)) {
        outcome = {
          level: "info",
          message: "stray album message ignored",
          result: "ok",
        };
        return;
      }
      outcome = await hintStray(ctx, questions);
      return;
    }
    if (parsed.kind === "ignored") {
      outcome = {
        level: "info",
        message: "update ignored",
        result: "ok",
      };
      return;
    }
    if (parsed.kind === "command") {
      useCase = commandUseCase[parsed.command];
      outcome = await handleSectionCommand(
        ctx,
        runtime,
        parsed.command,
        useCase,
      );
      return;
    }
    const deepLink = "deepLink" in parsed ? parsed.deepLink : undefined;
    useCase = deepLink?.kind === "meetup" ? "view_meetup" : "find_meetup";
    // `/start` заявку не ставит (PER-592, дополнение ADR-060 от 2026-10-12):
    // личность разрешается, как у нажатия, и белый список Identity гасит в том
    // же вызове. Человеку без права хаба — приветствие с кнопкой «Подать
    // заявку», и код канала из ссылки `s_<код>` едет в ней.
    // Отказ Identity на входе — кадр недоступности через `replyFailClosed`:
    // если Telegram отвергнет и его, граница сохранит причину входа.
    const resolved = await runtime.identity.resolve(
      toResolveIdentityInput(parsed.telegramUserId, parsed.telegramUsername),
      rpcCall(ctx, useCase),
    );
    if (resolved.kind !== "resolved") {
      outcome = await replyFailClosed(
        ctx,
        identityFailureOutcome(resolved, useCase),
      );
      return;
    }
    const identity = {
      person: { identityId: resolved.identityId, rights: resolved.rights },
      blocked: resolved.blocked,
    };
    ctx.commandsPerson = identity.person;
    ctx.commandsBlocked = identity.blocked;
    const denied = await denyHubAccessIfNeeded(
      ctx,
      runtime,
      identity,
      useCase,
      false,
      deepLink?.kind === "source" ? deepLink.code : undefined,
    );
    if (denied !== undefined) {
      outcome = denied;
      return;
    }
    const person = identity.person;
    const claimed = await claimAttendanceOnEntry(
      ctx,
      runtime,
      person,
      parsed.telegramUsername,
      startContinueTarget(deepLink),
      useCase,
    );
    if (claimed !== undefined) {
      outcome = claimed;
      return;
    }
    if (deepLink?.kind === "meetup") {
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "view-meetup",
        meetupId: tokenToUuid(deepLink.payload.slice(2)),
        ...rpcCall(ctx, "view_meetup"),
      });
      await renderMeetupCard(
        ctx,
        result,
        false,
        runtime.presentation ?? "rich",
      );
      outcome = screenBoundary(result, {
        ok: ["meetup-card"],
        okMessage: "meetup card sent",
        rejectedMessage: "meetup card rejected",
        useCase,
      });
    } else if (deepLink?.kind === "meetups") {
      // Вход в «Сходки» из шёпота чата сообщества (PER-683): тот же раздел,
      // что у команды `/meetups`, новым сообщением.
      outcome = await openNavScreen(ctx, runtime, person, "hub", useCase);
    } else if (deepLink?.kind === "events") {
      // Вход в «События» из шёпота `/events` (PER-884): тот же раздел, что у
      // команды `/events`, новым сообщением.
      outcome = await openEvents(ctx, runtime, person, useCase);
    } else {
      // Вход без ссылки на сходку открывает корневое меню: из него видно
      // всё, что доступно человеку (PER-592).
      outcome = await openMenu(ctx, runtime, person, useCase);
    }
  } catch (cause) {
    if (isScreenDeliveryFailure(cause)) {
      outcome = await replyScreenFailure({
        ctx,
        cause,
        previous: outcome,
        useCase,
      });
    } else if (outcome === undefined) {
      outcome = unexpectedOutcome(cause, undefined, useCase);
    }
  } finally {
    await waiting.finish();
    if (outcome !== undefined) {
      writeBoundary(runtime.logger, ctx, outcome);
    }
  }
}

function headingReader(
  ctx: UpdateContext,
  runtime: BotRuntime,
  identity: Person,
  useCase: ProductUseCase,
) {
  return async (meetupId: string): Promise<MeetupHeading> => {
    const result = await runtime.dispatcher.execute({
      identity,
      intent: "view-meetup",
      meetupId,
      ...rpcCall(ctx, useCase),
    });
    return result.kind === "meetup-card" ? result.meetup : { title: "Сходка" };
  };
}

async function handleCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  announcementPosts: AnnouncementPosts,
  lotPhotos: LotPhotos,
  materialAlbums: ReturnType<typeof createMaterialAlbums>,
  photoRenames: ReturnType<typeof createPendingPhotoRenames>,
): Promise<void> {
  let outcome: BoundaryOutcome | undefined;
  let useCase: ProductUseCase | undefined;
  // Ответ на нажатие уходит вместе с результатом, а не до похода к сервисам:
  // пока его нет, клиент сам крутит индикатор на кнопке (дизайн-код,
  // «Ожидание»). Отвечает первый видимый вызов Bot API либо `finish` ниже.
  const waiting = startWaiting(ctx);
  ctx.waiting = waiting;
  try {
    // Кнопки домена `auc` пишет и разбирает аукционное дерево (ADR-044):
    // до разбора хаба они не доходят.
    const data = ctx.callbackQuery?.data ?? "";
    if (isAuctionCallback(data)) {
      // Кнопка под адресным фактом сохраняет его в истории: снимаем trace-маркер
      // перед parser аукционного дерева и открываем карточку новым сообщением.
      const traced = data.startsWith("v1:t:auc:");
      const auctionData = traced ? `v1:${data.slice("v1:t:".length)}` : data;
      // Вход из «Событий» (PER-669) — домен `aue`; дерево разбирает `auc`.
      const treeData = auctionEntryOf(auctionData).data;
      if (traced) ctx.fresh = true;
      useCase = "view_auction";
      const pressedId = ctx.callbackQuery?.message?.message_id;
      // «Отмена» под вопросом листа ставки: вопрос удаляется, экран приходит
      // новым сообщением; не дал Telegram удалить — правится на месте.
      // «Как это работает» под вопросом лимита задаёт его заново тем же
      // путём: нажатый вопрос удаляется, новый приходит следом (PER-517).
      if (isAuctionQuestion(treeData) || replacesAuctionQuestion(treeData)) {
        if (pressedId !== undefined) {
          questions.delete(questionKey(ctx.chat?.id, pressedId));
        }
        const deleted = await deletePressed(ctx);
        // Вопрос под «Как это работает», который Telegram удалить не дал,
        // остаётся живым: клавиатура с шагом в «Отмене» с него не снимается.
        ctx.pressedGone = deleted || replacesAuctionQuestion(treeData);
        ctx.fresh = ctx.pressedGone;
      }
      await dropOpenQuestions(ctx, questions, pressedId);
      outcome = await handleAuctionCallback(
        ctx,
        runtime,
        auctionData,
        lotPhotos,
        {
          questions,
        },
      );
      return;
    }
    const pressed = parseCallback(ctx.callbackQuery?.data);
    // «Отмена» под вопросом: вопрос удаляется, а экран, с которого он задан,
    // приходит новым сообщением. Правка вопроса на месте режим ответа в
    // клиенте не снимает (зонд PER-443); она остаётся запасным путём, когда
    // Telegram удалить сообщение не дал. Дальше нажатие идёт как обычная
    // кнопка этого экрана.
    const action: ScreenAction =
      pressed.kind === "question" ? cancelTarget(pressed.step) : pressed;
    const pressedId = ctx.callbackQuery?.message?.message_id;
    // «Пропустить» под вопросом о фото нового лота (PER-618) и прежняя «Убрать
    // фото» под ним (PER-715) уходят от вопроса так же, как «Отмена»: вопрос
    // удаляется, итог или экран приходит новым сообщением.
    if (
      pressed.kind === "question" ||
      pressed.kind === "lot-skip" ||
      (pressed.kind === "lot-photos" && pressed.fromQuestion === true)
    ) {
      if (pressedId !== undefined) {
        questions.delete(questionKey(ctx.chat?.id, pressedId));
      }
      ctx.pressedGone = await deletePressed(ctx);
    }
    // Нажатие вне вопроса — человек ушёл от него: брошенные вопросы удаляются.
    await dropOpenQuestions(ctx, questions, pressedId);
    if (action.kind === "malformed") {
      outcome = {
        level: "warn",
        message: "malformed callback data",
        result: "error",
        error_category: "invariant",
        error: "callback data failed validation",
      };
      await showRefusal(
        ctx,
        "Не получилось прочитать эту кнопку. Открой раздел заново.",
        exitToMeetups(),
      );
      return;
    }
    ctx.fresh = action.trace === true || ctx.pressedGone === true;
    // «Отмена» под вопросом о названии нового лота возвращает в ленту
    // аукциона, а её рисует аукционное дерево: дальше нажатие идёт как кнопка ленты,
    // с той же политикой хаба и тем же шлюзом.
    if (action.kind === "lot-feed") {
      useCase = "view_auction";
      outcome = await handleAuctionCallback(
        ctx,
        runtime,
        encodeAuctionCallback({
          kind: "feed",
          auctionId: tokenToUuid(action.auction),
          page: 0,
        }),
        lotPhotos,
        { questions },
      );
      return;
    }
    if (action.kind === "auction-faq") {
      useCase = "view_auction";
      outcome = await handleAuctionFaqCallback(
        ctx,
        runtime,
        action.auction,
        action.viaEvents === true,
      );
      return;
    }
    useCase = callbackUseCase(action.kind);
    // Вопрос о прошедшей дате задают и в форме создания, и в правке: сценарий
    // тот же, что у ответа текстом, который его породил.
    if (
      ((action.kind === "manage-confirm-past-schedule" ||
        action.kind === "manage-retry-past-schedule") &&
        !action.editing) ||
      ((action.kind === "manage-pick-day" ||
        action.kind === "manage-pick-schedule" ||
        action.kind === "manage-type-schedule") &&
        action.mode === "c")
    ) {
      useCase = "create_meetup";
    }
    // «Подать заявку» — вход, а не нажатие по дереву: вместо разрешения
    // личности бот ставит заявку (дополнение ADR-060 от 2026-10-12).
    if (action.kind === "apply") {
      outcome = await applyForHub(ctx, runtime, action.sourceCode);
      return;
    }
    const retryCallback =
      action.kind === "outdated"
        ? "v1:nav:hub"
        : (ctx.callbackQuery?.data ?? "v1:nav:hub");
    const identity = await resolvePerson(ctx, runtime, useCase, retryCallback);
    if (identity.kind === "failed") {
      outcome = identity.outcome;
      return;
    }
    const denied = await denyHubAccessIfNeeded(
      ctx,
      runtime,
      identity,
      useCase,
      true,
    );
    if (denied !== undefined) {
      outcome = denied;
      return;
    }
    const person = identity.person;
    const readHeading = headingReader(ctx, runtime, person, useCase);
    // Вход в управление и его пункты бот показывает по правам (ADR-064,
    // пункт 6), но старая кнопка остаётся в чате, а нажатие можно подделать.
    // Меню сервиса за собой не имеет, а вопрос отказал бы лишь после набора
    // ответа, поэтому отказ приходит здесь, до Identity. Очередь аукциона
    // требует права модерировать аукцион, очередь сообщества, состав и каналы —
    // права управлять составом (решение владельца по PER-534). Остальные
    // кнопки меню, кроме объявления с его вопросом, бот пропускает: право на
    // них решают Meetups и Identity (PER-396). Отказ приходит правкой.
    const refusedText = managementRefusal(action, person);
    if (refusedText !== undefined) {
      await showRefusal(ctx, refusedText, exitToMeetups());
      outcome = {
        level: "warn",
        message: "management rejected",
        result: "error",
        use_case: useCase,
        identity_id: person.identityId,
        error_category: "authorization",
        error: "management_forbidden",
      };
      return;
    }
    // Форма лота (PER-319): входы в неё видит только держатель права вести
    // аукцион — по нему Auction пускает в каталог (PER-652), — но старая
    // кнопка остаётся в чате. Вопрос отказал бы лишь после набора ответа, а
    // экран правки без права ничего сделать не даёт, поэтому отказ приходит
    // здесь. Право на сами команды решают Auction и Meetups.
    if (
      action.kind === "lot-new" ||
      action.kind === "lot-form" ||
      action.kind === "lot-ask" ||
      action.kind === "lot-step-mode" ||
      action.kind === "lot-skip" ||
      action.kind === "lot-keep-step" ||
      action.kind === "lot-photos" ||
      action.kind === "lot-photo-remove" ||
      action.kind === "lot-photo-remove-confirm" ||
      action.kind === "lot-scope" ||
      action.kind === "lot-set-retry" ||
      action.kind === "lot-copy" ||
      action.kind === "lot-remove" ||
      action.kind === "lot-remove-confirm"
    ) {
      outcome = canRunAuctions(person)
        ? await handleLotFormCallback(ctx, runtime, questions, person, action)
        : await refuseLotForm(ctx, person);
      return;
    }
    // Лот глазами участника (PER-512) — экран формы и тот же отказ без права:
    // поддельная кнопка не открывает лот до Auction.
    if (action.kind === "lot-view") {
      outcome = canRunAuctions(person)
        ? await handleLotPreviewCallback(
            ctx,
            runtime,
            lotPhotos,
            person,
            action.lot,
          )
        : await refuseLotForm(ctx, person);
      return;
    }
    // Пульт аукциона (PER-320): вход видит только держатель права вести
    // аукцион (PER-654), старая кнопка получает отказ до Auction. Право на чтение и команды решает
    // Auction у Meetups и отвечает своим отказом.
    if (
      action.kind === "console-view" ||
      action.kind === "console-week" ||
      action.kind === "console-raffle" ||
      action.kind === "console-raffle-remove" ||
      action.kind === "console-raffle-prize" ||
      action.kind === "console-raffle-prize-remove" ||
      action.kind === "console-payment-term" ||
      action.kind === "console-final-time" ||
      action.kind === "console-final-time-remove" ||
      action.kind === "console-final" ||
      action.kind === "console-visibility" ||
      action.kind === "console-open" ||
      action.kind === "console-confirm" ||
      action.kind === "console-discard" ||
      action.kind === "console-discard-confirm" ||
      action.kind === "console-cancel" ||
      action.kind === "console-cancel-confirm" ||
      action.kind === "console-mark" ||
      action.kind === "console-lineup" ||
      action.kind === "console-lineup-confirm" ||
      action.kind === "console-start-final" ||
      action.kind === "console-next-lot" ||
      action.kind === "console-open-ask" ||
      action.kind === "console-ask" ||
      action.kind === "console-close" ||
      action.kind === "console-close-confirm" ||
      action.kind === "console-windows" ||
      action.kind === "console-day-summary" ||
      action.kind === "console-window" ||
      action.kind === "console-window-ask" ||
      action.kind === "console-window-lot" ||
      action.kind === "console-window-remove" ||
      action.kind === "console-window-launch" ||
      action.kind === "console-window-launch-lot" ||
      action.kind === "console-window-launch-go" ||
      action.kind === "console-window-launch-page" ||
      action.kind === "console-sets" ||
      action.kind === "console-set-ask" ||
      action.kind === "console-set" ||
      action.kind === "console-set-lot" ||
      action.kind === "console-set-delete" ||
      action.kind === "console-set-delete-confirm" ||
      action.kind === "console-layout" ||
      action.kind === "console-layout-list" ||
      action.kind === "console-layout-lot" ||
      action.kind === "console-layout-lot-move" ||
      action.kind === "console-layout-lot-place" ||
      action.kind === "console-section-ask" ||
      action.kind === "console-section-move" ||
      action.kind === "console-section-delete" ||
      action.kind === "console-section-delete-confirm"
    ) {
      outcome = canRunAuctions(person)
        ? await handleConsoleCallback(ctx, runtime, questions, person, action)
        : await refuseConsole(ctx, person);
      return;
    }
    // «Ставки зала» (PER-565): вход видит только держатель права вести
    // аукцион, подделанная кнопка получает отказ до Auction (ADR-070 п. 6).
    if (
      action.kind === "console-floor" ||
      action.kind === "console-floor-search" ||
      action.kind === "console-floor-edit" ||
      action.kind === "console-floor-add" ||
      action.kind === "console-floor-remove" ||
      action.kind === "console-floor-pick" ||
      action.kind === "console-floor-confirm" ||
      action.kind === "console-floor-leader"
    ) {
      outcome = canRunAuctions(person)
        ? await handleFloorCallback(ctx, runtime, questions, person, action)
        : await refuseConsole(ctx, person);
      return;
    }
    // Снятие участника с лота (PER-659): ряд на «Ставках» видит только
    // держатель права вести аукцион, подделанная кнопка получает отказ до
    // Auction.
    if (
      action.kind === "console-removal" ||
      action.kind === "console-removal-pick" ||
      action.kind === "console-removal-confirm"
    ) {
      outcome = canRunAuctions(person)
        ? await handleRemovalCallback(ctx, runtime, questions, person, action)
        : await refuseConsole(ctx, person);
      return;
    }
    // Счета аукциона (PER-321): ряд «Счета» пульта видит только держатель
    // права вести аукцион, подделанная кнопка получает отказ до Auction.
    if (
      action.kind === "console-invoices" ||
      action.kind === "console-invoice" ||
      action.kind === "console-invoice-mark" ||
      action.kind === "console-invoice-mark-confirm" ||
      action.kind === "console-payment-text" ||
      action.kind === "console-payment-text-remove"
    ) {
      outcome = canRunAuctions(person)
        ? await handleInvoicesCallback(ctx, runtime, questions, person, action)
        : await refuseConsole(ctx, person);
      return;
    }
    // Объявление аукциона (PER-765): ряд пульта видит только держатель
    // права вести аукцион, подделанная кнопка получает отказ до Auction и
    // Notifications.
    if (
      action.kind === "console-announcement" ||
      action.kind === "console-announcement-windows" ||
      action.kind === "console-announcement-lots" ||
      action.kind === "console-announcement-ask" ||
      action.kind === "console-announcement-button" ||
      action.kind === "console-announcement-photo" ||
      action.kind === "console-announcement-media" ||
      action.kind === "console-announcement-send" ||
      action.kind === "console-announcement-audience" ||
      action.kind === "console-announcement-recipients"
    ) {
      outcome = canRunAuctions(person)
        ? await handleAnnouncementCallback(
            ctx,
            runtime,
            questions,
            person,
            action,
          )
        : await refuseConsole(ctx, person);
      return;
    }
    // «Счастливые часы» периодами (PER-787): экраны пульта и карточки лота
    // видит только держатель права вести аукцион, подделанная кнопка получает
    // отказ до Auction.
    if (
      action.kind === "console-periods" ||
      action.kind === "console-period-ask" ||
      action.kind === "console-period" ||
      action.kind === "console-period-remove" ||
      action.kind === "console-period-remove-confirm" ||
      action.kind === "lot-happy-hours" ||
      action.kind === "lot-happy-hour" ||
      action.kind === "lot-happy-hour-ask" ||
      action.kind === "lot-happy-hour-clear"
    ) {
      outcome = canRunAuctions(person)
        ? await handleHappyHourCallback(ctx, runtime, questions, person, action)
        : await refuseConsole(ctx, person);
      return;
    }
    // Промо-видео (PER-774): вход корня видит только держатель права вести
    // аукцион, подделанная кнопка получает отказ до Auction.
    if (
      action.kind === "console-promo-video" ||
      action.kind === "console-promo-video-ask" ||
      action.kind === "console-promo-video-remove" ||
      action.kind === "console-promo-video-remove-confirm"
    ) {
      outcome = canRunAuctions(person)
        ? await handlePromoVideoCallback(
            ctx,
            runtime,
            questions,
            person,
            action,
          )
        : await refuseConsole(ctx, person);
      return;
    }
    // Смена приза идущего розыгрыша (PER-737): ряд пульта видит только
    // держатель права вести аукцион, подделанная кнопка получает отказ до
    // Auction.
    if (
      action.kind === "console-raffle-prize-change" ||
      action.kind === "console-raffle-prize-change-confirm"
    ) {
      outcome = canRunAuctions(person)
        ? await handleRafflePrizeChangeCallback(
            ctx,
            runtime,
            questions,
            person,
            action,
          )
        : await refuseConsole(ctx, person);
      return;
    }
    // Фото приза идущего розыгрыша (PER-773): ряд пульта видит только
    // держатель права вести аукцион, подделанная кнопка получает отказ до
    // Auction.
    if (
      action.kind === "console-raffle-prize-photo" ||
      action.kind === "console-raffle-prize-photo-ask" ||
      action.kind === "console-raffle-prize-photo-remove" ||
      action.kind === "console-raffle-prize-photo-remove-confirm"
    ) {
      outcome = canRunAuctions(person)
        ? await handleRafflePrizePhotoCallback(
            ctx,
            runtime,
            questions,
            person,
            action,
          )
        : await refuseConsole(ctx, person);
      return;
    }
    // Итог розыгрыша вручную (PER-727): ряд «Итог розыгрыша» пульта видит
    // только держатель права вести аукцион, подделанная кнопка получает отказ
    // до Auction.
    if (
      action.kind === "console-raffle-winner" ||
      action.kind === "console-raffle-winner-ask" ||
      action.kind === "console-raffle-winner-pick" ||
      action.kind === "console-raffle-winner-confirm"
    ) {
      outcome = canRunAuctions(person)
        ? await handleRaffleWinnerCallback(
            ctx,
            runtime,
            questions,
            person,
            action,
          )
        : await refuseConsole(ctx, person);
      return;
    }
    if (action.kind === "open-material-file") {
      const meetupId = tokenToUuid(action.token);
      const materialId = tokenToUuid(action.materialToken);
      const current = await runtime.dispatcher.execute({
        identity: person,
        intent: "view-meetup",
        meetupId,
        ...rpcCall(ctx, useCase),
      });
      if (current.kind !== "meetup-card") {
        await renderMeetupCard(
          ctx,
          current,
          true,
          runtime.presentation ?? "rich",
        );
        outcome = screenBoundary(current, {
          ok: ["meetup-card"],
          okMessage: "material file sent",
          rejectedMessage: "material file rejected",
          useCase,
          meetupId,
        });
        return;
      }
      const material = current.meetup.materials.find(
        (candidate) =>
          candidate.id === materialId && candidate.source.kind === "file",
      );
      if (material === undefined || material.source.kind !== "file") {
        await showRefusal(
          ctx,
          "Материал больше не найден. Открой актуальные материалы сходки.",
          exitToMaterials(action.token, action.origin),
        );
        outcome = {
          level: "warn",
          message: "material file missing",
          result: "error",
          use_case: useCase,
          meetup_id: meetupId,
          identity_id: person.identityId,
          error_category: "visibility",
          error: "material_not_visible",
        };
        return;
      }
      const delivery = await sendStoredMaterialFile(
        ctx,
        material.source,
        material.title,
        action.token,
        action.origin,
      );
      if (delivery.kind === "failed") {
        await showRefusal(
          ctx,
          "Не получилось показать материал. Возможно, файл больше недоступен или Telegram временно не отвечает.",
          exitToMaterials(action.token, action.origin),
        );
        outcome = unexpectedOutcome(
          delivery.cause,
          undefined,
          useCase,
          meetupId,
          person.identityId,
        );
        return;
      }
      outcome = {
        level: "info",
        message: "material file sent",
        result: "ok",
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "rename-pending-material") {
      const meetupId = tokenToUuid(action.token);
      if (!canOrganizeMeetups(person)) {
        await showRefusal(
          ctx,
          organizerOnlyText,
          exitToMaterials(action.token, action.origin),
        );
        outcome = materialForbiddenOutcome(person, meetupId);
        return;
      }
      const userId = ctx.from?.id ?? 0;
      const album = materialAlbums.peek(action.materialToken, meetupId, userId);
      if (album !== undefined) {
        const currentList = album.titles.join("\n");
        await askQuestion(
          ctx,
          questions,
          {
            kind: "material-rename-album",
            meetupId,
            version: album.version,
            origin: album.origin,
            albumToken: action.materialToken,
            photoCount: album.photos.length,
            telegramUserId: userId,
          },
          submenuText(
            "Названия фото",
            album.meetup,
            `Сейчас названия такие:\n<pre>${escapeHtml(currentList)}</pre>\n\nНапиши 1 строку — она станет основой («Название (1)», «Название (2)», …) — или ровно ${album.photos.length} строк через перенос, по одной на каждое фото.`,
          ),
          undefined,
          undefined,
          "HTML",
        );
        outcome = {
          level: "info",
          message: "material album titles requested",
          result: "ok",
          use_case: useCase,
          meetup_id: meetupId,
          identity_id: person.identityId,
        };
        return;
      }
      const parsedSingle = parseMaterialConfirmation(
        ctx.callbackQuery?.message,
      );
      const cachedSingle = photoRenames.peek(
        action.materialToken,
        meetupId,
        userId,
      );
      const single =
        parsedSingle !== undefined
          ? {
              meetupId,
              version: action.version,
              origin: action.origin,
              materialId: tokenToUuid(action.materialToken),
              source: parsedSingle.source,
              title: parsedSingle.title,
              telegramUserId: userId,
            }
          : cachedSingle;
      if (single === undefined) {
        await showRefusal(
          ctx,
          "Этот экран прикрепления устарел. Начни действие заново из материалов сходки.",
          exitToMaterials(action.token, action.origin),
        );
        outcome = {
          level: "info",
          message: "material rename expired",
          result: "ok",
          use_case: useCase,
          meetup_id: meetupId,
          identity_id: person.identityId,
        };
        return;
      }
      photoRenames.put(action.materialToken, single);
      await askQuestion(
        ctx,
        questions,
        {
          kind: "material-rename-single",
          meetupId: single.meetupId,
          version: single.version,
          origin: single.origin,
          materialId: single.materialId,
          source: single.source,
          telegramUserId: userId,
        },
        submenuText(
          "Название фото",
          await readHeading(meetupId),
          `Как назвать фото в карточке? Сейчас: <code>${escapeHtml(single.title)}</code>. Напиши новое название (до 200 символов).`,
        ),
        undefined,
        undefined,
        "HTML",
      );
      outcome = {
        level: "info",
        message: "material photo title requested",
        result: "ok",
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "material-album-confirm") {
      const meetupId = tokenToUuid(action.token);
      if (!canOrganizeMeetups(person)) {
        await showRefusal(
          ctx,
          organizerOnlyText,
          exitToMaterials(action.token, action.origin),
        );
        outcome = materialForbiddenOutcome(person, meetupId);
        return;
      }
      const album = materialAlbums.peek(
        action.materialToken,
        meetupId,
        ctx.from?.id ?? 0,
      );
      if (album === undefined) {
        await showRefusal(
          ctx,
          "Этот альбом устарел. Пришли альбом заново из материалов сходки.",
          exitToMaterials(action.token, action.origin),
        );
        outcome = {
          level: "info",
          message: "material album expired",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      await showScreen(ctx, {
        id: "material-confirm",
        text: albumConfirmationHtml(album.titles, escapeHtml, album.meetup),
        keyboard: materialConfirmationKeyboard(
          album.origin,
          uuidToToken(meetupId),
          action.materialToken,
          album.version,
          { kind: "file", fileId: "", fileKind: "photo" },
          "Изменить названия",
        ),
        format: "HTML",
      });
      outcome = {
        level: "info",
        message: "material album confirmation shown",
        result: "ok",
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "confirm-attach-material") {
      const meetupId = tokenToUuid(action.token);
      const callbackMessage = ctx.callbackQuery?.message;
      if (
        callbackMessage !== undefined &&
        "text" in callbackMessage &&
        callbackMessage.text?.startsWith("Прикрепить альбом?")
      ) {
        const album = materialAlbums.take(
          action.materialToken,
          meetupId,
          ctx.from?.id ?? 0,
        );
        if (album === undefined) {
          await showRefusal(
            ctx,
            "Этот альбом устарел. Пришли альбом заново из материалов сходки.",
            exitToMaterials(action.token, action.origin),
          );
          outcome = {
            level: "info",
            message: "material album expired",
            result: "ok",
            use_case: useCase,
          };
          return;
        }
        const current = await runtime.dispatcher.execute({
          identity: person,
          intent: "view-meetup",
          meetupId,
          ...rpcCall(ctx, useCase),
        });
        if (current.kind !== "meetup-card") {
          await renderMeetupCard(
            ctx,
            current,
            true,
            runtime.presentation ?? "rich",
          );
          if (current.kind !== "meetup-not-found") {
            await showRefusal(
              ctx,
              "Альбом не прикреплён. Открой материалы и пришли его заново.",
              exitToMaterials(action.token, action.origin),
              "new",
            );
          }
          outcome = screenBoundary(current, {
            ok: ["meetup-card"],
            okMessage: "material viewed",
            rejectedMessage: "material view rejected",
            useCase,
            meetupId,
          });
          return;
        }
        if (!(current.viewer?.manages ?? false)) {
          await showRefusal(
            ctx,
            organizerOnlyText,
            exitToMaterials(action.token, action.origin),
          );
          outcome = materialForbiddenOutcome(person, meetupId);
          return;
        }
        if (current.meetup.lifecycle === "cancelled") {
          await showRefusal(
            ctx,
            "Сходка уже отменена. Изменять её материалы больше нельзя.",
            exitToMaterials(action.token, action.origin),
          );
          outcome = {
            level: "info",
            message: "material album rejected for cancelled meetup",
            result: "ok",
            use_case: useCase,
            meetup_id: meetupId,
          };
          return;
        }
        if (current.meetup.version !== album.version) {
          await showRefusal(
            ctx,
            `${conflictText}\n\nПришли альбом заново из материалов сходки.`,
            exitToMaterials(action.token, action.origin),
          );
          outcome = {
            level: "info",
            message: "material album conflict",
            result: "ok",
            use_case: useCase,
          };
          return;
        }
        let snapshot = current.meetup;
        const showPartialAlbum = async (): Promise<void> => {
          let count: number | undefined;
          try {
            const latest = await runtime.dispatcher.execute({
              identity: person,
              intent: "view-meetup",
              meetupId,
              ...rpcCall(ctx, useCase),
            });
            if (latest.kind === "meetup-card") {
              count = album.photos.filter((item) =>
                latest.meetup.materials.some(
                  (material) =>
                    material.id === materialPhotoId(meetupId, item.uniqueId),
                ),
              ).length;
              if (count === album.photos.length) {
                await renderMaterialManagement(
                  ctx,
                  latest.meetup,
                  true,
                  0,
                  album.origin,
                );
                return;
              }
            }
          } catch {
            // The write may have succeeded even though its reply was lost.
          }
          const status =
            count === undefined
              ? "Не удалось уточнить, сколько фотографий прикреплено."
              : `Прикреплено ${count} из ${album.photos.length}.`;
          await showRefusal(
            ctx,
            `${status} Открой материалы и пришли альбом ещё раз, чтобы прикрепить остальные фотографии.`,
            exitToMaterials(action.token, action.origin),
          );
        };
        for (const [index, photo] of album.photos.entries()) {
          const id = materialPhotoId(meetupId, photo.uniqueId);
          if (snapshot.materials.some((material) => material.id === id)) {
            continue;
          }
          const plannedTitle =
            album.titles[index] ??
            `Фото ${nextPhotoNumber(snapshot.materials)}`;
          let result: ExecuteResult;
          try {
            result = await runtime.dispatcher.execute({
              identity: person,
              intent: "attach-material",
              meetupId,
              material: {
                id,
                title: plannedTitle,
                source: {
                  kind: "file",
                  fileId: photo.fileId,
                  fileKind: "photo",
                },
              },
              expectedVersion: snapshot.version,
              ...rpcCall(ctx, useCase),
            });
          } catch (cause) {
            await showPartialAlbum();
            outcome = unexpectedOutcome(
              cause,
              undefined,
              useCase,
              meetupId,
              person.identityId,
            );
            return;
          }
          if (result.kind !== "material-attached") {
            await showPartialAlbum();
            outcome = screenBoundary(result, {
              ok: ["material-attached"],
              okMessage: "material album attached",
              rejectedMessage: "material album partially attached",
              useCase,
              meetupId,
            });
            return;
          }
          snapshot = result.meetup;
        }
        await renderMaterialManagement(ctx, snapshot, true, 0, album.origin);
        outcome = {
          level: "info",
          message: "material album attached",
          result: "ok",
          use_case: useCase,
          meetup_id: meetupId,
        };
        return;
      }
      const confirmation = parseMaterialConfirmation(
        ctx.callbackQuery?.message,
      );
      if (confirmation === undefined) {
        await showRefusal(
          ctx,
          "Этот экран прикрепления устарел. Начни действие заново из материалов сходки.",
          exitToMaterials(action.token, action.origin),
        );
        outcome = {
          level: "warn",
          message: "material confirmation malformed",
          result: "error",
          use_case: useCase,
          meetup_id: meetupId,
          identity_id: person.identityId,
          error_category: "invariant",
          error: "material confirmation failed validation",
        };
        return;
      }
      const materialId = tokenToUuid(action.materialToken);
      const result =
        action.version === undefined
          ? await unversionedConfirmation(
              runtime,
              person,
              meetupId,
              rpcCall(ctx, useCase),
              {
                reached: (meetup) =>
                  meetup.materials.some(
                    (material) => material.id === materialId,
                  ),
                kind: "material-attached",
              },
            )
          : await runtime.dispatcher.execute({
              identity: person,
              intent: "attach-material",
              meetupId,
              material: {
                id: materialId,
                title: confirmation.title,
                source: confirmation.source,
              },
              expectedVersion: action.version,
              ...rpcCall(ctx, useCase),
            });
      if (result.kind === "conflict") {
        // Подтверждение — сообщение с источником, и его название и файл бот
        // читает обратно при нажатии. Поэтому текст конфликта уходит новым
        // сообщением, а у подтверждения меняется только версия в кнопке.
        const renewed = await renewConfirmationKeyboard(
          ctx,
          materialConfirmationKeyboard(
            action.origin,
            action.token,
            action.materialToken,
            result.meetup.version,
            confirmation.source,
            confirmation.source.kind === "file" &&
              confirmation.source.fileKind === "photo"
              ? "Изменить название"
              : undefined,
          ),
        );
        if (renewed) {
          await ctx.reply(
            `${conflictText}\n\nПроверь материал и подтверди прикрепление ещё раз.`,
          );
        } else {
          await showRefusal(
            ctx,
            `${conflictText}\n\nНачни прикрепление заново из материалов сходки.`,
            exitToMaterials(action.token, action.origin),
            "new",
          );
        }
      } else {
        photoRenames.delete(action.materialToken);
        await renderMaterialResult(
          ctx,
          result,
          action.token,
          action.origin,
          `Прикреплено: ${confirmation.title}`,
        );
      }
      outcome = screenBoundary(result, {
        ok: ["material-attached"],
        okMessage: "material attached",
        rejectedMessage: "material attach rejected",
        useCase,
        meetupId,
      });
      return;
    }
    if (action.kind === "material-edge") {
      await waiting.answer("Уже край.");
      outcome = {
        level: "info",
        message: "material already at edge",
        result: "ok",
        use_case: useCase,
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "move-material") {
      const meetupId = tokenToUuid(action.token);
      // Кнопка стоит только на экране того, кто ведёт сходку; подделку без
      // права бот отсекает сам, а чужую сходку — Meetups на команде.
      if (!canOrganizeMeetups(person)) {
        await showRefusal(
          ctx,
          organizerOnlyText,
          exitToMaterials(action.token, action.origin),
        );
        outcome = materialForbiddenOutcome(person, meetupId);
        return;
      }
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "move-material",
        meetupId,
        materialId: tokenToUuid(action.materialToken),
        direction: action.direction,
        expectedVersion: action.version,
        ...rpcCall(ctx, useCase),
      });
      if (result.kind === "conflict") {
        await showScreen(ctx, {
          id: "outcome",
          text: outcomeText(conflictText, result.meetup.title),
          keyboard: withNav(
            new InlineKeyboard(),
            toMaterials(action.token, action.origin),
          ),
          format: "HTML",
        });
      } else if (result.kind === "materials-reordered") {
        const index = result.meetup.materials.findIndex(
          (material) => material.id === tokenToUuid(action.materialToken),
        );
        // После сдвига остаёмся в режиме «Материалы · порядок» на странице
        // переставленного материала (PER-972).
        await renderMaterialOrder(
          ctx,
          result.meetup,
          true,
          Math.floor(Math.max(0, index) / pageSize),
          action.origin,
        );
      } else {
        await renderMaterialResult(ctx, result, action.token, action.origin);
      }
      outcome = screenBoundary(result, {
        ok: ["materials-reordered"],
        okMessage: "materials reordered",
        rejectedMessage: "material reorder rejected",
        useCase,
        meetupId,
      });
      return;
    }
    if (action.kind === "confirm-remove-material") {
      const meetupId = tokenToUuid(action.token);
      const materialId = tokenToUuid(action.materialToken);
      // После отзыва права старая кнопка подтверждения не удаляет материал
      // (PER-972): отказ до Meetups, а окончательно право проверяет Meetups.
      if (!canOrganizeMeetups(person)) {
        await showRefusal(
          ctx,
          organizerOnlyText,
          exitToMaterials(action.token, action.origin),
        );
        outcome = materialForbiddenOutcome(person, meetupId);
        return;
      }
      const result =
        action.version === undefined
          ? await unversionedConfirmation(
              runtime,
              person,
              meetupId,
              rpcCall(ctx, useCase),
              {
                reached: (meetup) =>
                  !meetup.materials.some(
                    (material) => material.id === materialId,
                  ),
                kind: "material-removed",
              },
            )
          : await runtime.dispatcher.execute({
              identity: person,
              intent: "remove-material",
              meetupId,
              materialId,
              expectedVersion: action.version,
              ...rpcCall(ctx, useCase),
            });
      if (result.kind === "conflict") {
        // Уже убранный материал Meetups отдаёт успехом по любой версии, а кнопка
        // без версии проверяет это сама, так что здесь он ещё на месте. Исход —
        // свой экран (PER-472): «‹ Материалы» открывает список по свежей
        // версии, и убрать материал можно оттуда.
        const material = result.meetup.materials.find(
          (candidate) => candidate.id === materialId,
        );
        await showScreen(ctx, {
          id: "outcome",
          text: outcomeText(
            conflictText,
            material === undefined ? undefined : materialTitle(material, 1),
          ),
          keyboard: withNav(
            new InlineKeyboard(),
            toMaterials(action.token, action.origin),
          ),
          format: "HTML",
        });
      } else {
        await renderMaterialResult(
          ctx,
          result,
          action.token,
          action.origin,
          undefined,
          "order",
          materialOrderPageFromConfirmation(ctx, action.token, action.origin),
        );
      }
      outcome = screenBoundary(result, {
        ok: ["material-removed"],
        okMessage: "material removed",
        rejectedMessage: "material removal rejected",
        useCase,
        meetupId,
      });
      return;
    }
    if (
      action.kind === "manage-materials" ||
      action.kind === "manage-material-order" ||
      action.kind === "decline-attach-material" ||
      action.kind === "begin-attach-material" ||
      action.kind === "remove-material"
    ) {
      const meetupId = tokenToUuid(action.token);
      const current = await runtime.dispatcher.execute({
        identity: person,
        intent: "view-meetup",
        meetupId,
        ...rpcCall(ctx, useCase),
      });
      if (current.kind !== "meetup-card") {
        await renderMeetupCard(
          ctx,
          current,
          true,
          runtime.presentation ?? "rich",
        );
        outcome = screenBoundary(current, {
          ok: ["meetup-card"],
          okMessage: "material management opened",
          rejectedMessage: "material management rejected",
          useCase,
          meetupId,
        });
        return;
      }
      // Отношение решается по снимку, который Meetups отдал смотрящему
      // (ADR-076, п. 4): чужую скрытую сходку он не отдаёт вовсе, и отказ
      // выше одинаков с отсутствующей.
      const canManageMaterials = current.viewer?.manages ?? false;
      if (
        action.kind !== "manage-materials" &&
        action.kind !== "manage-material-order" &&
        action.kind !== "decline-attach-material" &&
        !canManageMaterials
      ) {
        await showRefusal(
          ctx,
          organizerOnlyText,
          exitToMaterials(action.token, action.origin),
        );
        outcome = materialForbiddenOutcome(person, meetupId);
        return;
      }
      if (
        current.meetup.lifecycle === "cancelled" &&
        action.kind !== "manage-materials" &&
        action.kind !== "manage-material-order" &&
        action.kind !== "decline-attach-material"
      ) {
        await showRefusal(
          ctx,
          "Сходка уже отменена. Изменять её материалы больше нельзя.",
          exitToMaterials(action.token, action.origin),
        );
      } else if (
        action.kind === "manage-materials" ||
        action.kind === "manage-material-order"
      ) {
        // «‹ Черновик» — только тому, кто ведёт сходку: подделанная кнопка
        // домена `md` участнику открывает список с обычным возвратом на карточку.
        const origin =
          action.origin === "draft" && canManageMaterials ? "draft" : "card";
        if (
          action.kind === "manage-material-order" &&
          canManageMaterials &&
          current.meetup.lifecycle !== "cancelled" &&
          current.meetup.materials.length > 0
        ) {
          await renderMaterialOrder(
            ctx,
            current.meetup,
            true,
            action.page ?? 0,
            origin,
          );
        } else {
          await renderMaterialManagement(
            ctx,
            current.meetup,
            canManageMaterials,
            action.page ?? 0,
            origin,
          );
        }
      } else if (action.kind === "decline-attach-material") {
        const buttons =
          ctx.callbackQuery?.message?.reply_markup?.inline_keyboard.flat() ??
          [];
        for (const button of buttons) {
          const candidate = parseCallback(
            "callback_data" in button ? button.callback_data : undefined,
          );
          if (
            candidate.kind === "confirm-attach-material" &&
            candidate.token === action.token
          ) {
            materialAlbums.discard(
              candidate.materialToken,
              meetupId,
              ctx.from?.id ?? 0,
            );
            photoRenames.delete(candidate.materialToken);
          }
        }
        // «Нет» под только что присланным материалом — экран исхода с «Ввести
        // заново» (решение владельца 10 октября 2026 года). Файл в
        // подтверждении остаётся следом с подписью «Не прикреплено.».
        const step = {
          kind: "material-title",
          token: action.token,
          origin: action.origin,
        } as const;
        await showScreen(ctx, {
          id: "outcome",
          text: outcomeText(
            "Не прикреплено. Связь со сходкой не появилась.",
            current.meetup.title,
          ),
          keyboard: withNav(
            new InlineKeyboard().text(retryAnswerLabel, reopenData(step)),
            answerParent(step),
          ),
          format: "HTML",
          fileTrace: "Не прикреплено.",
        });
      } else if (action.kind === "begin-attach-material") {
        await askQuestion(
          ctx,
          questions,
          {
            kind: "material-source",
            meetupId,
            version: current.meetup.version,
            origin: action.origin,
            telegramUserId: ctx.from?.id ?? 0,
          },
          submenuText(
            "Добавить материал",
            current.meetup,
            "Пришли фото или документ, ссылку на сообщение чата или пересылку из канала — название можно написать подписью.",
          ),
          undefined,
          undefined,
          "HTML",
        );
      } else {
        const materialId = tokenToUuid(action.materialToken);
        const material = current.meetup.materials.find(
          (candidate) => candidate.id === materialId,
        );
        if (material === undefined) {
          await showRefusal(
            ctx,
            "Материал уже отсутствует. Оригинал в Telegram не изменён.",
            withNav(
              new InlineKeyboard(),
              toMaterials(action.token, action.origin),
            ),
          );
        } else {
          await showScreen(
            ctx,
            removeConfirmScreen({
              meetup: current.meetup,
              token: action.token,
              origin: action.origin,
              materialToken: action.materialToken,
              version: current.meetup.version,
              title: materialTitle(material, 1),
              ...(action.page === undefined ? {} : { page: action.page }),
            }),
          );
        }
      }
      outcome = {
        level: "info",
        message: "material management step sent",
        result: "ok",
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "community" || action.kind === "community-usernames") {
      const result = await renderCommunity(
        ctx,
        runtime,
        person,
        action.kind === "community"
          ? { kind: "list", place: action.place ?? firstCommunityPlace }
          : { kind: "usernames", page: action.page },
      );
      outcome = adminOutcome(result, person.identityId);
      return;
    }
    // Карточка и вопрос о закрытии доступа читают человека заново: его могли
    // закрыть или назначить администратором, пока экран висел. Право решает
    // Identity и отказывает значением ответа (PER-547).
    if (
      action.kind === "community-member" ||
      action.kind === "ask-block-member" ||
      action.kind === "ask-demote-member"
    ) {
      const result = await renderCommunityMember(
        ctx,
        runtime,
        person,
        tokenToUuid(action.token),
        action.place,
        action.kind === "community-member"
          ? "card"
          : action.kind === "ask-block-member"
            ? "close-access"
            : "demote",
      );
      outcome = memberOutcome(result, person.identityId);
      return;
    }
    if (
      action.kind === "refused-applications" ||
      action.kind === "ask-reconsider"
    ) {
      const result = await readRefused(ctx, runtime, person, action.queue);
      if (result.kind !== "ok") {
        await showRefusedRefusal(ctx, result, action.queue);
      } else if (action.kind === "refused-applications") {
        await showScreen(
          ctx,
          refusedScreen(
            action.queue,
            result.value,
            action.page,
            communityToday(ctx),
            canManageMembers(person),
            manageItemParent("applications"),
          ),
        );
      } else {
        const applicationId = tokenToUuid(action.token);
        const application = result.value.find(
          (candidate) => candidate.applicationId === applicationId,
        );
        if (application === undefined) {
          // Отказ пересмотрел другой администратор, пока этот экран был открыт.
          await waiting.answer(reconsideredText);
          await showScreen(
            ctx,
            refusedScreen(
              action.queue,
              result.value,
              action.page,
              communityToday(ctx),
              canManageMembers(person),
              manageItemParent("applications"),
            ),
          );
        } else {
          await showScreen(
            ctx,
            reconsiderConfirmScreen(action.queue, application, action.page),
          );
        }
      }
      outcome = adminOutcome(result, person.identityId);
      return;
    }
    if (action.kind === "reconsider") {
      const result: ReconsiderResult =
        runtime.identity.reconsiderApplication === undefined
          ? {
              kind: "unavailable",
              cause: new Error("application administration is not configured"),
            }
          : await runtime.identity.reconsiderApplication(
              person,
              tokenToUuid(action.token),
              rpcCall(ctx, "manage_community"),
            );
      // `changed = false` — круг уже выдан после отказа: пересмотр опередил
      // другой администратор или выдача иным путём.
      const toast =
        result.kind === "ok"
          ? result.value
            ? "Отказ пересмотрен."
            : reconsideredText
          : result.kind === "not-refused"
            ? "Пересмотреть нельзя: профиль заблокирован."
            : result.kind === "invalid"
              ? "Изменение не сохранилось. Список перечитан заново."
              : result.kind === "forbidden"
                ? forbiddenToast(action.queue)
                : "Не получилось сохранить. Попробуй ещё раз.";
      await waiting.answer(toast);
      await renderRefused(ctx, runtime, person, action.queue, action.page);
      outcome = adminOutcome(result, person.identityId);
      return;
    }
    if (action.kind === "grant-record" || action.kind === "revoke-record") {
      const identityId = tokenToUuid(action.token);
      const records = runtime.identity;
      const result: GrantRecordResult =
        action.kind === "grant-record"
          ? records.grantRightRecord === undefined
            ? {
                kind: "unavailable",
                cause: new Error("right records are not configured"),
              }
            : await records.grantRightRecord(
                person,
                identityId,
                action.right,
                rpcCall(ctx, "manage_community"),
              )
          : records.revokeRightRecord === undefined
            ? {
                kind: "unavailable",
                cause: new Error("right records are not configured"),
              }
            : await records.revokeRightRecord(
                person,
                identityId,
                action.right,
                rpcCall(ctx, "manage_community"),
              );
      await waiting.answer(recordToast(action.kind, action.right, result));
      // После команды карточка перечитывается из Identity: она показывает то,
      // что сохранилось, а не то, что нажали.
      await renderCommunityMember(
        ctx,
        runtime,
        person,
        identityId,
        action.place,
        "card",
      );
      // Не участник или заблокирован — штатный ответ контракта, а не сбой.
      outcome =
        result.kind === "not-member"
          ? {
              level: "info",
              message: "auction moderation not granted",
              result: "ok",
              use_case: "manage_community",
              identity_id: person.identityId,
            }
          : adminOutcome(result, person.identityId);
      return;
    }
    if (action.kind === "administrators") {
      const result = await renderAdministrators(ctx, runtime, person);
      outcome = adminOutcome(result, person.identityId);
      return;
    }
    if (action.kind === "ask-appoint-administrator") {
      await askQuestion(
        ctx,
        questions,
        { kind: "administrator-username", telegramUserId: ctx.from?.id ?? 0 },
        appointPrompt,
      );
      outcome = {
        level: "info",
        message: "administrator username requested",
        result: "ok",
        use_case: "manage_community",
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "decline-appoint-administrator") {
      // «Нет» под только что присланным ником — исход с «Ввести заново»:
      // ник жил только в кнопке «Да» (дизайн-код, «Вопросы»).
      await showScreen(
        ctx,
        appointRetryScreen("Не назначено. Никому ничего не выдано."),
      );
      outcome = {
        level: "info",
        message: "administrator appointment declined",
        result: "ok",
        use_case: "manage_community",
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "confirm-appoint-administrator") {
      const result =
        runtime.identity.appointAdministrator === undefined
          ? {
              kind: "unavailable" as const,
              cause: new Error("administrators are not configured"),
            }
          : await runtime.identity.appointAdministrator(
              person,
              action.username,
              rpcCall(ctx, "manage_community"),
            );
      // `invalid` — Identity не разобрал запрос, который бот уже проверил:
      // это не ошибка ника, а рассинхрон, и человек видит сбой.
      if (
        result.kind === "forbidden" ||
        result.kind === "unavailable" ||
        result.kind === "invalid"
      ) {
        await refuseAdministrators(ctx, result);
        outcome = adminOutcome(result, person.identityId);
        return;
      }
      const shown = appointOutcome(result, person.identityId);
      const subject = `@${action.username}`;
      await showScreen(
        ctx,
        shown.retry
          ? appointRetryScreen(shown.text, subject)
          : administratorOutcomeScreen(shown.text, subject),
      );
      // Отказ по цели — штатный ответ Identity, а не сбой: метрика отказов на
      // нём не растёт.
      outcome = {
        level: "info",
        message:
          result.kind === "ok"
            ? "administrator appointed"
            : `administrator not appointed: ${result.kind}`,
        result: "ok",
        use_case: "manage_community",
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "ask-dismiss-administrator") {
      const list = await readAdministrators(ctx, runtime, person);
      if (list.kind !== "ok") {
        await refuseAdministrators(ctx, list);
        outcome = adminOutcome(list, person.identityId);
        return;
      }
      const identityId = tokenToUuid(action.token);
      const target = list.value.find(
        (administrator) =>
          administrator.identityId === identityId && administrator.admin,
      );
      // Набор сняли, пока экран был открыт: спрашивать не о чем.
      await showScreen(
        ctx,
        target === undefined
          ? administratorOutcomeScreen(
              "Уже не администратор. Список изменился, пока экран был открыт.",
            )
          : dismissConfirmScreen(target, person.identityId),
      );
      outcome = adminOutcome(list, person.identityId);
      return;
    }
    if (action.kind === "dismiss-administrator") {
      const result =
        runtime.identity.dismissAdministrator === undefined
          ? {
              kind: "unavailable" as const,
              cause: new Error("administrators are not configured"),
            }
          : await runtime.identity.dismissAdministrator(
              person,
              tokenToUuid(action.token),
              rpcCall(ctx, "manage_community"),
            );
      if (
        result.kind === "forbidden" ||
        result.kind === "unavailable" ||
        result.kind === "invalid"
      ) {
        await refuseAdministrators(ctx, result);
        outcome = adminOutcome(result, person.identityId);
        return;
      }
      await showScreen(ctx, administratorOutcomeScreen(dismissOutcome(result)));
      outcome =
        result.kind === "identity-unknown"
          ? {
              level: "info",
              message: "administrator not dismissed: identity-unknown",
              result: "ok",
              use_case: "manage_community",
              identity_id: person.identityId,
            }
          : adminOutcome(result, person.identityId);
      return;
    }
    if (action.kind === "source-channels") {
      const result = await renderSourceChannels(ctx, runtime, person, {
        page: action.page,
      });
      outcome = adminOutcome(result, person.identityId);
      return;
    }
    if (action.kind === "ask-source-channel") {
      await askQuestion(
        ctx,
        questions,
        { kind: "channel-code", telegramUserId: ctx.from?.id ?? 0 },
        channelCodePrompt,
      );
      outcome = {
        level: "info",
        message: "source channel code requested",
        result: "ok",
        use_case: "manage_community",
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "application-card") {
      const result = await renderApplicationCard(
        ctx,
        runtime,
        person,
        action.queue,
        action.cursor === undefined
          ? undefined
          : queueCursor(action.cursor, action.from ?? "after"),
      );
      outcome = adminOutcome(result, person.identityId);
      return;
    }
    if (action.kind === "ask-decline-application") {
      const result = await readApplicationQueue(
        ctx,
        runtime,
        person,
        action.queue,
        queueCursor(action.cursor, "at"),
      );
      if (result.kind !== "ok") {
        await showApplicationRefusal(ctx, result, action.queue);
      } else {
        const card = result.value.card;
        if (
          card?.application.applicationId === tokenToUuid(action.cursor.token)
        ) {
          await showScreen(
            ctx,
            declineConfirmScreen(action.queue, card.application),
          );
        } else {
          // Заявку решил другой администратор, пока карточка висела: исход
          // назовёт только решение, а вопрос о нём уже не к месту.
          await waiting.answer("Эту заявку уже решили.");
          await showApplicationQueue(ctx, action.queue, result.value, true);
        }
      }
      outcome = adminOutcome(result, person.identityId);
      return;
    }
    if (
      action.kind === "admit-application" ||
      action.kind === "decline-application"
    ) {
      const decide =
        action.kind === "admit-application"
          ? runtime.identity.admitApplication
          : runtime.identity.declineApplication;
      // Ответ решения не называет человека, поэтому допуск читает карточку до
      // решения: экран после него называет допущенного (прогон 14.10, №51).
      // Чтение не прошло или заявка уже другая — строки нет, решение идёт.
      const before =
        action.kind === "admit-application" && decide !== undefined
          ? await readApplicationQueue(
              ctx,
              runtime,
              person,
              action.queue,
              queueCursor(action.cursor, "at"),
            )
          : undefined;
      const admitted =
        before?.kind === "ok" &&
        before.value.card?.application.applicationId ===
          tokenToUuid(action.cursor.token)
          ? before.value.card.application
          : undefined;
      const result =
        decide === undefined
          ? {
              kind: "unavailable" as const,
              cause: new Error("application moderation is not configured"),
            }
          : await decide(
              person,
              tokenToUuid(action.cursor.token),
              rpcCall(ctx, "manage_community"),
            );
      // Сбой не значит, что решения нет: ответ мог потеряться после записи
      // или не разобраться. Поэтому ответ не утверждает ни того, ни другого,
      // а экран перечитывает заявку: открыта — та же карточка, решена —
      // следующая.
      await waiting.answer(
        result.kind === "ok"
          ? decisionToast(result.value)
          : result.kind === "forbidden"
            ? forbiddenToast(action.queue)
            : "Решение не подтвердилось. Карточка перечитана заново.",
      );
      // Решённая заявка уступает место следующей. Неподтверждённое решение
      // перечитывает ту же: уйди очередь дальше, отказ выглядел бы принятым.
      await renderApplicationCard(
        ctx,
        runtime,
        person,
        action.queue,
        queueCursor(action.cursor, result.kind === "ok" ? "after" : "at"),
        result.kind === "ok" &&
          !result.value.already &&
          result.value.outcome === "admitted" &&
          admitted !== undefined
          ? admittedNote(admitted)
          : undefined,
      );
      outcome = adminOutcome(result, person.identityId);
      return;
    }
    if (action.kind === "ask-allowed-username") {
      await askQuestion(
        ctx,
        questions,
        { kind: "allowed-username", telegramUserId: ctx.from?.id ?? 0 },
        "Какой ник разрешить? Отправь его с @ или без.",
      );
      outcome = {
        level: "info",
        message: "allowed username requested",
        result: "ok",
        use_case: "manage_community",
        identity_id: person.identityId,
      };
      return;
    }
    if (
      action.kind === "block-member" ||
      action.kind === "remove-allowed-username"
    ) {
      const result =
        action.kind === "block-member"
          ? runtime.identity.block === undefined
            ? {
                kind: "unavailable" as const,
                cause: new Error("community administration is not configured"),
              }
            : await runtime.identity.block(
                person,
                tokenToUuid(action.token),
                rpcCall(ctx, "manage_community"),
              )
          : runtime.identity.removeAllowedUsername === undefined
            ? {
                kind: "unavailable" as const,
                cause: new Error("community administration is not configured"),
              }
            : await runtime.identity.removeAllowedUsername(
                person,
                action.username,
                rpcCall(ctx, "manage_community"),
              );
      // Чем кончилось нажатие, говорит ответ на него: экран после действия
      // показывает уже ту же страницу списка.
      const toast =
        result.kind === "ok"
          ? result.value
            ? action.kind === "block-member"
              ? "Доступ закрыт."
              : "Ник убран."
            : "Состояние уже было актуальным."
          : result.kind === "invalid"
            ? "Изменение не сохранилось. Экран перечитан заново."
            : result.kind === "forbidden"
              ? "Это может только администратор."
              : "Не получилось сохранить. Попробуй ещё раз.";
      await waiting.answer(toast);
      // Закрытый уходит из списка, и экран возвращается на его страницу.
      // Отказ оставляет карточку того же человека: список без него выглядел бы
      // так, будто доступ закрыт.
      if (action.kind === "block-member" && result.kind !== "ok") {
        await renderCommunityMember(
          ctx,
          runtime,
          person,
          tokenToUuid(action.token),
          action.place,
          "card",
        );
      } else {
        await renderCommunity(
          ctx,
          runtime,
          person,
          action.kind === "block-member"
            ? { kind: "list", place: action.place }
            : { kind: "usernames", page: action.page },
        );
      }
      outcome = adminOutcome(result, person.identityId);
      return;
    }
    // Понижение до гостя (PER-642): Identity одной транзакцией меняет круг,
    // пишет заявку `declined` и событие `circle_changed`, по которому человеку
    // уходит весть о смене круга. Карточка перечитывается и показывает итог:
    // она говорит то, что сохранилось, а не то, что нажали.
    if (action.kind === "demote-member") {
      const identityId = tokenToUuid(action.token);
      const result =
        runtime.identity.demote === undefined
          ? {
              kind: "unavailable" as const,
              cause: new Error("community administration is not configured"),
            }
          : await runtime.identity.demote(
              person,
              identityId,
              rpcCall(ctx, "manage_community"),
            );
      const demoted = result.kind === "ok" && result.value;
      await waiting.answer(demoteToast(result));
      await renderCommunityMember(
        ctx,
        runtime,
        person,
        identityId,
        action.place,
        "card",
        demoted ? demotedNotice : undefined,
      );
      outcome = adminOutcome(result, person.identityId);
      return;
    }
    if (action.kind === "settings") {
      await showScreen(ctx, settingsScreen());
      outcome = {
        level: "info",
        message: "settings sent",
        result: "ok",
        use_case: useCase,
      };
      return;
    }
    if (action.kind === "help") {
      outcome = await openHelp(ctx, runtime, person, useCase);
      return;
    }
    if (action.kind === "release-notes") {
      outcome = await openReleaseNotes(ctx, runtime, person, action, useCase);
      return;
    }
    // «Расширения» в «Настройках» (PER-605): только список расширений (№74),
    // ни Notifications, ни Auction экран не зовёт.
    if (action.kind === "settings-extensions") {
      await showScreen(
        ctx,
        settingsExtensionsScreen(runtime.auction !== undefined),
      );
      outcome = {
        level: "info",
        message: "settings extensions sent",
        result: "ok",
        use_case: useCase,
      };
      return;
    }
    // «Аукцион» в «Расширениях» настроек (№74): Notifications экран не зовёт —
    // настройки читает экран «Уведомления» за ним. Идущий аукцион для пункта
    // «Имя в аукционе» (PER-595) читается у Auction; отказ убирает пункт, а не
    // роняет экран: уведомления от него не зависят. Кнопка из сборки с
    // Auction в сборке без него открывает пустые «Расширения».
    if (action.kind === "settings-auction") {
      if (runtime.auction === undefined) {
        await showScreen(ctx, settingsExtensionsScreen(false));
      } else {
        const current = await runtime.auction.currentAuction(
          person,
          rpcCall(ctx, useCase),
        );
        await showScreen(
          ctx,
          settingsAuctionScreen(
            current.kind === "ok" ? current.auctionId : undefined,
          ),
        );
      }
      outcome = {
        level: "info",
        message: "settings auction sent",
        result: "ok",
        use_case: useCase,
      };
      return;
    }
    if (action.kind === "meetup-extensions") {
      outcome = await openMeetupExtensions(
        ctx,
        runtime,
        person,
        action.token,
        useCase,
      );
      return;
    }
    if (action.kind === "next") {
      outcome = await openNextMeetup(ctx, runtime, person, useCase);
      return;
    }
    if (action.kind === "events") {
      outcome = await openEvents(ctx, runtime, person, useCase);
      return;
    }
    if (action.kind === "rewind") {
      outcome = await openRewind(ctx, runtime, person, useCase);
      return;
    }
    // «‹ Меню» и прежние кнопки «Меню» открывают корневое меню (PER-592).
    if (action.kind === "home") {
      outcome = await openMenu(ctx, runtime, person, useCase);
      return;
    }
    if (action.kind === "hub" || action.kind === "outdated") {
      outcome = await openNavScreen(
        ctx,
        runtime,
        person,
        "hub",
        useCase,
        action.kind === "hub" ? action.page : undefined,
      );
      return;
    }
    if (action.kind === "archive") {
      outcome = await openNavScreen(
        ctx,
        runtime,
        person,
        "archive",
        useCase,
        action.page,
      );
      return;
    }
    if (action.kind === "view-meetup") {
      const meetupId = tokenToUuid(action.token);
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "view-meetup",
        meetupId,
        ...rpcCall(ctx, useCase),
      });
      await renderMeetupCard(ctx, result, true, runtime.presentation ?? "rich");
      outcome = screenBoundary(result, {
        ok: ["meetup-card"],
        okMessage: "meetup card sent",
        rejectedMessage: "meetup card rejected",
        useCase,
        meetupId,
      });
      return;
    }
    if (
      action.kind === "manage-open" ||
      action.kind === "manage-edit" ||
      action.kind === "manage-field" ||
      action.kind === "manage-draft" ||
      action.kind === "manage-publication" ||
      action.kind === "manage-finish" ||
      action.kind === "manage-unpublish" ||
      action.kind === "manage-cancel" ||
      action.kind === "manage-hold" ||
      action.kind === "manage-publish" ||
      action.kind === "manage-publish-later" ||
      action.kind === "manage-unschedule" ||
      action.kind === "manage-retry-past-schedule"
    ) {
      const meetupId = tokenToUuid(action.token);
      const current = await runtime.dispatcher.execute({
        identity: person,
        intent: "view-meetup",
        meetupId,
        ...(action.kind === "manage-cancel"
          ? { withCancelConsequence: true as const }
          : {}),
        ...rpcCall(ctx, useCase),
      });
      if (current.kind !== "meetup-card") {
        await renderMeetupCard(
          ctx,
          current,
          true,
          runtime.presentation ?? "rich",
        );
        outcome = screenBoundary(current, {
          ok: ["meetup-card"],
          okMessage: "meetup management opened",
          rejectedMessage: "meetup management rejected",
          useCase,
          meetupId,
        });
        return;
      }
      const meetup = current.meetup;
      const token = uuidToToken(meetup.id);
      // Кнопок управления на чужой сходке нет, но `callback_data` можно
      // прислать и без них: отказ приходит до экрана «Управление», а не после
      // ввода, на команде Meetups (ADR-076, п. 4; PER-748).
      if (current.viewer?.manages !== true) {
        await showRefusal(ctx, organizerOnlyText, exitToCard(token));
        outcome = meetupForbiddenOutcome(person, meetupId, useCase);
        return;
      }
      if (meetup.lifecycle === "cancelled" && action.kind !== "manage-open") {
        await showRefusal(
          ctx,
          `Сходка «${meetup.title}» уже отменена. Изменять её больше нельзя.`,
          exitToCard(token),
        );
        outcome = {
          level: "info",
          message: "cancelled meetup management handled",
          result: "ok",
          use_case: "update_meetup",
          meetup_id: meetup.id,
        };
        return;
      }
      if (action.kind === "manage-open") {
        // «Управление» открывается и у отменённой сходки (PER-910): там
        // остаются анонсы и рассылка с составом. Текст экрана — полная
        // карточка без постеров, поэтому люди и строка аукциона идут те же,
        // что у карточки (PER-937).
        await showScreen(
          ctx,
          meetupManageScreen({
            meetup,
            ...(current.people === undefined ? {} : { people: current.people }),
            ...(current.attendees === undefined
              ? {}
              : { attendees: current.attendees }),
            ...(current.auction?.kind === "open" &&
            current.auction.auction !== undefined
              ? { auction: current.auction.auction }
              : {}),
            today: communityToday(ctx),
            ...(ctx.communityTimeZone === undefined
              ? {}
              : { timeZone: ctx.communityTimeZone }),
            announce: ctx.announceEnabled === true,
            presentation: runtime.presentation ?? "rich",
          }),
        );
      } else if (action.kind === "manage-edit") {
        // «Редактировать» — подэкран четырёх полей (PER-937); вопросы полей
        // прежние и возвращают в «Управление».
        await showScreen(ctx, meetupEditScreen(meetup));
      } else if (action.kind === "manage-field") {
        await renderFormResult(
          ctx,
          {
            kind: "edit-ask",
            field: action.field,
            meetup,
          },
          questions,
          runtime.presentation ?? "rich",
        );
      } else if (action.kind === "manage-draft" && action.field !== undefined) {
        // Под устаревшим черновиком сходку уже опубликовали: вопрос идёт как
        // точечная правка, и ответ вернёт карточку, а не черновик.
        await renderFormResult(
          ctx,
          {
            kind: meetup.visibility === "visible" ? "edit-ask" : "ask",
            field: action.field,
            meetup,
          },
          questions,
          runtime.presentation ?? "rich",
        );
      } else if (action.kind === "manage-draft") {
        // Опубликованная сходка уже не черновик: устаревшая кнопка и «Отмена»
        // под вопросом открывают её обычной карточкой.
        if (meetup.visibility === "visible") {
          await renderMeetupCard(
            ctx,
            current,
            true,
            runtime.presentation ?? "rich",
          );
        } else {
          await showScreen(
            ctx,
            draftScreen({
              meetup,
              presentation: runtime.presentation ?? "rich",
              today: communityToday(ctx),
              people: current.people,
              administrator: current.viewer?.administrator ?? false,
            }),
          );
        }
      } else if (action.kind === "manage-retry-past-schedule") {
        // Кадр подтверждения одноразовый: он правится в экран выбора даты,
        // и старое «Сохранить дату» не откатит дату позже.
        await renderFormResult(
          ctx,
          {
            kind: action.editing ? "edit-ask" : "ask",
            field: "schedule",
            meetup,
          },
          questions,
          runtime.presentation ?? "rich",
        );
      } else if (action.kind === "manage-publication") {
        // «Статус и публикация» (PER-937): публикация сверху, завершение и
        // отмена снизу. Старые данные «Публикации» ведут сюда же.
        await showScreen(ctx, meetupStatusScreen(meetup, communityToday(ctx)));
      } else if (
        action.kind === "manage-finish" &&
        meetup.lifecycle !== "planned"
      ) {
        // «Завершить или отменить» есть только у запланированной сходки:
        // устаревшая кнопка не задаёт подтверждение действия, которое уже
        // не изменит состояние.
        await showRefusal(
          ctx,
          meetup.lifecycle === "held"
            ? "Сходка уже отмечена состоявшейся."
            : `Сходка «${meetup.title}» уже отменена. Изменять её больше нельзя.`,
          exitToCard(token),
        );
      } else if (action.kind === "manage-finish") {
        // Старые данные «Завершить или отменить» открывают объединённый экран
        // «Статус и публикация» (PER-937).
        await showScreen(ctx, meetupStatusScreen(meetup, communityToday(ctx)));
      } else if (
        action.kind === "manage-cancel" &&
        meetup.lifecycle === "held"
      ) {
        await showRefusal(
          ctx,
          "Состоявшуюся сходку отменить нельзя.",
          exitToCard(token),
        );
      } else if (action.kind === "manage-hold" && meetup.lifecycle === "held") {
        // Устаревшая кнопка: кто-то уже отметил сходку состоявшейся. Confirm
        // здесь был бы подтверждением действия, которое уже не изменит
        // состояние, — то же обращение со stale-кнопкой, что и у отмены выше.
        await showRefusal(
          ctx,
          "Сходка уже отмечена состоявшейся.",
          exitToCard(token),
        );
      } else if (
        action.kind === "manage-publish-later" &&
        meetup.visibility === "visible"
      ) {
        // Устаревшая кнопка (E-04): сходку уже опубликовали — вручную или по
        // расписанию. Вопрос о моменте здесь закончился бы отказом домена.
        await showRefusal(
          ctx,
          "Сходка уже опубликована. Назначать публикацию больше не нужно.",
          exitToCard(token),
        );
      } else if (
        action.kind === "manage-publish-later" &&
        meetup.title.trim() === ""
      ) {
        // Черновик без названия Meetups опубликовать не даст ни сразу, ни по
        // расписанию (PER-457): вопрос о моменте закончился бы отказом домена.
        // Название добавляется в «Управлении» сходкой.
        await showRefusal(ctx, untitledPublicationText, exitToCard(token));
      } else if (action.kind === "manage-publish-later") {
        await renderFormResult(
          ctx,
          { kind: "ask-publish-moment", meetup },
          questions,
          runtime.presentation ?? "rich",
          action.origin,
        );
      } else if (
        action.kind === "manage-unschedule" &&
        meetup.publishAt === undefined
      ) {
        await showRefusal(
          ctx,
          "Отложенной публикации у сходки уже нет.",
          exitToCard(token),
        );
      } else if (
        action.kind === "manage-publish" &&
        meetup.visibility === "visible"
      ) {
        // Устаревшая кнопка: сходку уже опубликовали — вручную или по
        // расписанию. Подтверждать нечего; исход ведёт туда, откуда нажали.
        const published = `Сходка уже опубликована. Ссылка для чата: ${meetupStartLink(ctx.me.username, meetup.id)}`;
        if (action.origin === "publication") {
          await showScreen(ctx, {
            id: "outcome",
            text: outcomeText(published, meetupTitleLabel(meetup.title)),
            keyboard: exitToMeetupManage(token),
            format: "HTML",
          });
        } else {
          await renderMeetupCard(
            ctx,
            current,
            true,
            runtime.presentation ?? "rich",
            published,
          );
        }
      } else if (
        action.kind === "manage-publish" &&
        meetup.title.trim() === ""
      ) {
        // Без названия Meetups сходку не опубликует (PER-457): выбор
        // закончился бы отказом домена.
        await showRefusal(ctx, untitledPublishText, exitToCard(token));
      } else if (action.kind === "manage-publish") {
        // Публикация выходит наружу — через выбор, оповестить или нет
        // (PER-844); кнопки несут версию этого снимка.
        await showScreen(
          ctx,
          publishConfirmScreen({ meetup, origin: action.origin }),
        );
      } else {
        // Все действия смены состояния живут в «Статусе и публикации», и отказ
        // от подтверждения возвращает в тот же экран.
        await showScreen(
          ctx,
          stateConfirmScreen({
            action: stateActionByCallback[action.kind],
            meetup,
            // «Нет» подтверждения возвращает на экран, откуда оно открыто:
            // скрытие и отложенная публикация и отметка с отменой живут на
            // одном экране «Статус и публикация» (PER-937).
            back:
              action.kind === "manage-unpublish" ||
              action.kind === "manage-unschedule"
                ? publicationData(token)
                : finishData(token),
            ...(current.cancelConsequence === undefined
              ? {}
              : { consequence: current.cancelConsequence }),
          }),
        );
      }
      outcome = {
        level: "info",
        message: "meetup management step sent",
        result: "ok",
        use_case: "update_meetup",
        meetup_id: meetup.id,
      };
      return;
    }
    if (
      action.kind === "manage-confirm-unpublish" ||
      action.kind === "manage-confirm-cancel" ||
      action.kind === "manage-confirm-hold" ||
      action.kind === "manage-confirm-unschedule"
    ) {
      const meetupId = tokenToUuid(action.token);
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "change-meetup-state",
        action: stateActionByCallback[action.kind],
        meetupId,
        ...(action.version === undefined
          ? {}
          : { expectedVersion: action.version }),
        ...rpcCall(ctx, useCase),
      });
      await renderStateResult(ctx, result, runtime.presentation ?? "rich");
      outcome = screenBoundary(result, {
        ok: ["meetup-state-changed", "meetup-state-unchanged"],
        okMessage: "meetup state handled",
        rejectedMessage: "meetup state rejected",
        useCase,
        meetupId,
      });
      return;
    }
    if (action.kind === "manage-pick-day") {
      // Экран выбора даты правится на месте: день сменяется временем. Текущее
      // значение читается заново: callback_data его не несёт, а память процесса
      // после рестарта пуста (PER-935). Черновик с уже заданной датой открывает
      // выбор в режиме `c`, поэтому расписание читается и для него.
      let current: MeetupSchedule | undefined;
      let lead: string | undefined;
      const read = await runtime.dispatcher.execute({
        identity: person,
        intent: "view-meetup",
        meetupId: tokenToUuid(action.token),
        ...rpcCall(ctx, useCase),
      });
      if (read.kind === "meetup-card") {
        if (action.mode === "e" || action.mode === "c") {
          current = read.meetup.schedule;
          lead =
            current === undefined
              ? undefined
              : `Сейчас: ${formatLocalMoment(current)}`;
        } else {
          current = read.meetup.publishAt;
          lead =
            current === undefined
              ? undefined
              : `Сейчас назначено: ${formatLocalMoment(current)}`;
        }
      }
      await showScreen(
        ctx,
        datePresetsScreen({
          meetup:
            read.kind === "meetup-card" ? read.meetup : { title: "Сходка" },
          picker: { token: action.token, mode: action.mode },
          today: communityToday(ctx),
          picked: action.picked,
          ...(lead === undefined ? {} : { lead }),
          current,
        }),
      );
      outcome = {
        level: "info",
        message: "schedule presets shown",
        result: "ok",
        use_case: useCase,
        meetup_id: tokenToUuid(action.token),
      };
      return;
    }
    if (action.kind === "manage-type-schedule") {
      // «Ввести дату» и «Ввести время» (PER-907): экран выбора уступает место
      // вопросу. Он удаляется, а не остаётся без кнопок — иначе над вопросом
      // висел бы тот же вопрос. Удаление идёт после отправки вопроса: упавшая
      // отправка не должна оставить человека без обоих.
      const meetupId = tokenToUuid(action.token);
      ctx.pressedGone = true;
      const origin = publishOriginOf(action.mode);
      // Выбранный день ответ на вопрос не повторяет: он едет в кнопке, и
      // вопрос спрашивает только время (PER-907).
      const time = action.day !== undefined;
      const pending: PendingBody =
        origin === undefined
          ? {
              kind: "meetup",
              mode: action.mode === "e" ? "edit" : "create",
              field: "schedule",
              meetupId,
              ...(action.day === undefined ? {} : { day: action.day }),
              telegramUserId: ctx.from?.id ?? 0,
            }
          : {
              kind: "publish-moment",
              meetupId,
              origin,
              ...(action.day === undefined ? {} : { day: action.day }),
              telegramUserId: ctx.from?.id ?? 0,
            };
      await askQuestion(
        ctx,
        questions,
        pending,
        submenuText(
          origin === undefined ? "Дата и время" : "Публикация",
          await readHeading(meetupId),
          escapeHtml(
            origin === undefined
              ? time
                ? scheduleTimePrompt
                : formPrompts.schedule
              : time
                ? publishMomentTimePrompt
                : publishMomentPrompt,
          ),
        ),
        undefined,
        undefined,
        "HTML",
      );
      if (!(await deletePressed(ctx))) await clearCallbackKeyboard(ctx);
      outcome = {
        level: "info",
        message: "schedule question asked",
        result: "ok",
        use_case: useCase,
        meetup_id: meetupId,
      };
      return;
    }
    if (
      action.kind === "manage-confirm-past-schedule" ||
      action.kind === "manage-pick-schedule"
    ) {
      // Кадр подтверждения одноразовый: его кнопки снимаются до команды, чтобы
      // нажатие после «Нет» не переписало дату ещё раз.
      if (action.kind === "manage-confirm-past-schedule") {
        await clearCallbackKeyboard(ctx);
      }
      const meetupId = tokenToUuid(action.token);
      // Кнопка времени несёт тот же ответ, что и текст, и идёт тем же разбором:
      // дата сходки — в форму, момент публикации — в назначение. Экран выбора
      // правится в результат на месте, а при сбое сервиса остаётся как был.
      const origin =
        action.kind === "manage-pick-schedule"
          ? publishOriginOf(action.mode)
          : undefined;
      const editing =
        action.kind === "manage-pick-schedule"
          ? action.mode === "e"
          : action.editing;
      const result = await runtime.dispatcher.execute(
        origin !== undefined
          ? {
              identity: person,
              intent: "schedule-publication",
              value: action.value,
              meetupId,
              ...rpcCall(ctx, useCase),
            }
          : {
              identity: person,
              intent: editing ? "update-meetup-field" : "set-meetup-field",
              field: "schedule",
              value: action.value,
              meetupId,
              ...(action.kind === "manage-confirm-past-schedule"
                ? { confirmedPast: true as const }
                : {}),
              ...rpcCall(ctx, useCase),
            },
      );
      await renderFormResult(
        ctx,
        result,
        questions,
        runtime.presentation ?? "rich",
        origin,
      );
      outcome = screenBoundary(result, {
        ok: [
          "ask",
          "edit-ask",
          "draft",
          "meetup-updated",
          "edit-unavailable",
          "confirm-past-schedule",
          "ask-publish-moment",
          "publication-scheduled",
          "publication-unavailable",
        ],
        okMessage:
          action.kind === "manage-pick-schedule"
            ? "meetup date picked"
            : "past meetup date confirmed",
        rejectedMessage:
          action.kind === "manage-pick-schedule"
            ? "meetup date pick rejected"
            : "past meetup date rejected",
        useCase,
        meetupId,
      });
      return;
    }
    if (action.kind === "manage-hidden") {
      // Отдельного запроса нет: правило видимости ADR-022 уже отдало скрытые
      // сходки только тем, кому их можно видеть, и экран лишь выбирает их из
      // того же списка. Постороннему раздел поэтому показывает пустоту.
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "list-visible-meetups",
        ...rpcCall(ctx, useCase),
      });
      await renderHiddenMeetupList(ctx, result, action.page);
      outcome = screenBoundary(result, {
        ok: ["meetup-list"],
        okMessage: "hidden meetup list sent",
        rejectedMessage: "hidden meetup list rejected",
        useCase,
      });
      return;
    }
    if (action.kind === "edit-material-text") {
      // Кнопка «✏️ Изменить текст» из «Материалов» до PER-940: экран больше
      // не правит текст, а подсказывает, где правка живёт теперь.
      await showRefusal(
        ctx,
        "Правка текста анонса переехала: открой «Управление» сходкой → «Анонсы» и выбери пост там. Старая кнопка пост не меняет.",
        withNav(new InlineKeyboard(), toMaterials(action.token, action.origin)),
      );
      outcome = {
        level: "info",
        message: "material text edit moved to announcements",
        result: "ok",
        use_case: useCase,
        meetup_id: tokenToUuid(action.token),
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "edit-announcement-text") {
      const target = await resolveEditTextTarget(
        ctx,
        runtime,
        person,
        useCase,
        action,
      );
      if (target.kind === "denied") {
        outcome = target.outcome;
        return;
      }
      const source = target.record.source;
      if (source !== undefined)
        await sendCurrent(
          ctx,
          descriptionHtml(source.text, source.entities, { customEmoji: true }),
        );
      await askQuestion(
        ctx,
        questions,
        {
          kind: "edit-material-text-body",
          meetupId: target.meetupId,
          materialId: target.materialId,
          seq: target.seq,
          version: target.meetup.version,
          telegramUserId: ctx.from?.id ?? 0,
        },
        submenuText(
          "Изменить текст",
          target.meetup,
          source === undefined
            ? "Исходный текст старого анонса не сохранён. Скопируй его из поста в чате и пришли с правками."
            : "Пришли новый текст поста анонса.",
          "Бот заменит текст в чате сообщества на месте, сохранив исходные подпись и кнопку. Новый пост не публикуется, материал остаётся прежним.",
          "Я покажу предпросмотр и спрошу подтверждение.",
        ),
        undefined,
        undefined,
        "HTML",
      );
      outcome = {
        level: "info",
        message: "material text edit requested",
        result: "ok",
        use_case: useCase,
        meetup_id: target.meetupId,
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "cancel-edit-material-text") {
      const step: QuestionStep = {
        kind: "material-text",
        token: action.token,
        materialToken: action.materialToken,
      };
      await showScreen(ctx, {
        id: "outcome",
        text: outcomeText("Текст поста не изменён."),
        keyboard: withNav(
          new InlineKeyboard().text(retryAnswerLabel, reopenData(step)),
          toAnnouncements(action.token),
        ),
        format: "HTML",
      });
      outcome = {
        level: "info",
        message: "material text edit declined",
        result: "ok",
        use_case: useCase,
        meetup_id: tokenToUuid(action.token),
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "retry-edit-material-text") {
      const uc: ProductUseCase = "announce_meetup";
      const retryKey = questionKey(
        ctx.chat?.id ?? 0,
        ctx.callbackQuery?.message?.message_id ?? 0,
      );
      const preflight = announcementEditFrames.get(retryKey);
      const queueKey =
        preflight?.kind === "edit-material-text-retry"
          ? `${preflight.chatId}.${preflight.messageId}`
          : "unknown-post";
      await inAnnouncementEditQueue(queueKey, async () => {
        const storedRetry = announcementEditFrames.get(retryKey);
        const pending =
          storedRetry !== undefined && storedRetry.expiresAt > Date.now()
            ? storedRetry
            : undefined;
        if (storedRetry !== undefined && pending === undefined) {
          announcementEditFrames.delete(retryKey);
        }
        if (
          pending === undefined ||
          pending.kind !== "edit-material-text-retry" ||
          pending.telegramUserId !== (ctx.from?.id ?? 0)
        ) {
          await showRefusal(
            ctx,
            "Этот повтор больше недоступен. Открой «Анонсы» и начни правку заново.",
            exitToMeetups(),
          );
          outcome = {
            level: "info",
            message: "material text edit retry stale frame",
            result: "ok",
            use_case: uc,
          };
          return;
        }
        const target = await resolveEditTextTarget(ctx, runtime, person, uc, {
          token: uuidToToken(pending.meetupId),
          materialToken: uuidToToken(pending.materialId),
        });
        if (target.kind === "denied") {
          outcome = target.outcome;
          return;
        }
        // Если после таймаута подтвердили более новую редакцию, старый повтор
        // не должен вернуть пост к прежнему тексту.
        if (
          target.seq !== pending.seq ||
          target.meetup.version !== pending.version
        ) {
          announcementEditFrames.delete(retryKey);
          await showRefusal(
            ctx,
            "Пост или сходка изменились позже этого повтора. Открой свежий пост и начни правку заново.",
            exitToFreshAnnouncementPost({
              token: uuidToToken(pending.meetupId),
              materialToken: uuidToToken(pending.materialId),
              postUrl: communityMessageLink(
                target.ref.chatId,
                target.ref.messageId,
              ),
            }),
          );
          outcome = {
            level: "info",
            message: "material text edit retry superseded",
            result: "ok",
            use_case: uc,
            meetup_id: pending.meetupId,
          };
          return;
        }
        let editError: unknown;
        try {
          await withCustomEmojiFallback(
            pending.postHtml,
            (html) =>
              ctx.api.editMessageText(pending.chatId, pending.messageId, html, {
                ...screenMark("meetup-announcement-post"),
                parse_mode: "HTML",
                reply_markup: new InlineKeyboard().url(
                  pending.keyboard.text,
                  pending.keyboard.url,
                ),
              }),
            announceCustomEmojiFallback(runtime, "edit retry"),
          );
        } catch (cause) {
          editError = cause;
        }
        if (editError === undefined || isNotModified(editError)) {
          // Превью в реестре обновляется тем же текстом, что применён к посту
          // (PER-940): список «Анонсы» показывает свежее начало.
          const committed =
            (await runtime.announcementPostsRegistry?.commitEdit(
              withUpdatedPost(
                target.record,
                pending.body,
                pending.source,
                pending.editedAt,
              ),
              target.seq,
            )) ?? false;
          announcementEditFrames.delete(
            questionKey(
              ctx.chat?.id ?? 0,
              ctx.callbackQuery?.message?.message_id ?? 0,
            ),
          );
          if (!committed) {
            await showRefusal(
              ctx,
              "Не удалось подтвердить результат в реестре. Пост мог измениться позже этого повтора — открой свежий пост и проверь текст.",
              exitToFreshAnnouncementPost({
                token: uuidToToken(pending.meetupId),
                materialToken: uuidToToken(pending.materialId),
                postUrl: communityMessageLink(
                  target.ref.chatId,
                  target.ref.messageId,
                ),
              }),
            );
            outcome = {
              level: "info",
              message: "material text edit retry superseded",
              result: "ok",
              use_case: uc,
              meetup_id: pending.meetupId,
            };
            return;
          }
          await showScreen(ctx, {
            id: "outcome",
            text: outcomeText("Анонс обновлён."),
            keyboard: exitToAnnouncements(uuidToToken(pending.meetupId)),
            format: "HTML",
          });
          outcome = {
            level: "info",
            message: "material text edit confirmed",
            result: "ok",
            use_case: uc,
            meetup_id: pending.meetupId,
            identity_id: person.identityId,
          };
          return;
        }
        if (
          editError instanceof GrammyError &&
          editError.description.includes("message to edit not found")
        ) {
          announcementEditFrames.delete(
            questionKey(
              ctx.chat?.id ?? 0,
              ctx.callbackQuery?.message?.message_id ?? 0,
            ),
          );
          await showRefusal(
            ctx,
            "Не удалось найти сообщение в чате: возможно, оно удалено. Материал остался без изменений.",
            exitToAnnouncements(uuidToToken(pending.meetupId)),
          );
          outcome = {
            level: "warn",
            message: "material text edit post not found",
            result: "error",
            use_case: uc,
            meetup_id: pending.meetupId,
            error_category: "dependency_unavailable",
            error: "telegram_message_not_found",
          };
          return;
        }
        if (editError instanceof GrammyError && editError.error_code === 400) {
          announcementEditFrames.delete(
            questionKey(
              ctx.chat?.id ?? 0,
              ctx.callbackQuery?.message?.message_id ?? 0,
            ),
          );
          await showRefusal(
            ctx,
            "Telegram отклонил повтор правки. Материал остался без изменений.",
            exitToAnnouncements(uuidToToken(pending.meetupId)),
          );
          outcome = {
            level: "warn",
            message: "material text edit retry refused",
            result: "error",
            use_case: uc,
            meetup_id: pending.meetupId,
            error_category: "invariant",
            error: editError.description,
          };
          return;
        }
        // Второй таймаут: исход по-прежнему неизвестен, повтор остаётся доступным.
        await showEditRetry(ctx, pending);
        outcome = {
          level: "warn",
          message: "material text edit retry outcome unknown",
          result: "error",
          use_case: uc,
          meetup_id: pending.meetupId,
          identity_id: person.identityId,
          error_category: "dependency_unavailable",
          error:
            editError instanceof Error ? editError.message : String(editError),
        };
        return;
      });
      return;
    }
    if (action.kind === "confirm-edit-material-text") {
      const uc: ProductUseCase = "announce_meetup";
      const preflightKey = questionKey(
        ctx.chat?.id ?? 0,
        ctx.callbackQuery?.message?.message_id ?? 0,
      );
      const preflight = announcementEditFrames.get(preflightKey);
      const queueKey =
        preflight?.kind === "edit-material-text-confirm"
          ? `${preflight.chatId}.${preflight.messageId}`
          : "unknown-post";
      await inAnnouncementEditQueue(queueKey, async () => {
        const preview = parseAnnouncementHtmlPreview(
          ctx.callbackQuery?.message,
          ctx.me.id,
          action.print,
        );
        if (preview === undefined) {
          await showRefusal(
            ctx,
            "Этот предпросмотр устарел. Открой «Анонсы» и нажми «Изменить текст» заново.",
            exitToAnnouncements(action.token),
          );
          outcome = {
            level: "info",
            message: "material text edit preview stale",
            result: "ok",
            use_case: uc,
            meetup_id: tokenToUuid(action.token),
          };
          return;
        }
        const target = await resolveEditTextTarget(
          ctx,
          runtime,
          person,
          uc,
          action,
        );
        if (target.kind === "denied") {
          outcome = target.outcome;
          return;
        }
        // Предпросмотр привязан к версии сходки и ревизии записи реестра: старое
        // подтверждение после чужой правки, повтор update и кадр после рестарта
        // текст поста не меняют (ревью CodeRabbit, PER-926).
        const confirmKey = questionKey(
          ctx.chat?.id ?? 0,
          ctx.callbackQuery?.message?.message_id ?? 0,
        );
        const stored = announcementEditFrames.get(confirmKey);
        const confirmed =
          stored !== undefined && stored.expiresAt > Date.now()
            ? stored
            : undefined;
        if (stored !== undefined && confirmed === undefined) {
          announcementEditFrames.delete(confirmKey);
        }
        if (
          confirmed === undefined ||
          confirmed.kind !== "edit-material-text-confirm" ||
          confirmed.telegramUserId !== (ctx.from?.id ?? 0) ||
          confirmed.print !== action.print ||
          confirmed.meetupId !== target.meetupId ||
          confirmed.materialId !== target.materialId ||
          confirmed.seq !== target.seq ||
          confirmed.version !== target.meetup.version ||
          (action.version !== undefined && action.version !== confirmed.version)
        ) {
          if (
            confirmed?.kind === "edit-material-text-confirm" &&
            confirmed.telegramUserId === (ctx.from?.id ?? 0)
          ) {
            announcementEditFrames.delete(confirmKey);
          }
          await showRefusal(
            ctx,
            "Пост или сходка изменились с того момента, как ты смотрел предпросмотр. Открой свежий пост и начни правку заново.",
            exitToFreshAnnouncementPost({
              token: action.token,
              materialToken: action.materialToken,
              postUrl: communityMessageLink(
                target.ref.chatId,
                target.ref.messageId,
              ),
            }),
          );
          outcome = {
            level: "info",
            message: "material text edit preview conflict",
            result: "ok",
            use_case: uc,
            meetup_id: target.meetupId,
            identity_id: person.identityId,
          };
          return;
        }
        // Подпись и клавиатура — из постоянного реестра: Bot API не возвращает
        // текст поста, а менять их при правке нельзя (PER-926). Чтение ревизии,
        // вызов и CAS уже идут в общей критической секции. Момент правки —
        // момент подтверждения (PER-958): им же живёт повтор при сбое.
        const signature = target.record.signature;
        const editedAt = (runtime.now ?? Date.now)();
        const footerOptions = {
          editedAt,
          timeZone: runtime.communityTimeZone ?? "UTC",
          today: communityToday(ctx),
        };
        if (!announcementFits(signature, preview.html, footerOptions)) {
          await showRefusal(
            ctx,
            "Текст с подписью не помещается в сообщение Telegram. Сократи его и нажми «Изменить текст» заново.",
            exitToAnnouncements(action.token),
          );
          outcome = {
            level: "warn",
            message: "material text edit post too long",
            result: "error",
            use_case: uc,
            meetup_id: target.meetupId,
            identity_id: person.identityId,
            error_category: "invariant",
            error: "telegram_post_too_long",
          };
          return;
        }
        // Готовый текст собирается один раз: повтор после неопределённого
        // исхода шлёт тот же HTML с тем же футером, даже если граница суток
        // или года уже перешла (PER-958).
        const postText = announcementPostText(
          signature,
          preview.html,
          footerOptions,
        );
        try {
          await withCustomEmojiFallback(
            postText,
            (html) =>
              ctx.api.editMessageText(
                target.ref.chatId,
                target.ref.messageId,
                html,
                {
                  ...screenMark("meetup-announcement-post"),
                  parse_mode: "HTML",
                  reply_markup: new InlineKeyboard().url(
                    target.record.keyboard.text,
                    target.record.keyboard.url,
                  ),
                },
              ),
            announceCustomEmojiFallback(runtime, "edit"),
          );
        } catch (cause) {
          // Сеть, 429 и 5xx — неопределённость: Telegram мог применить правку.
          if (!(cause instanceof GrammyError && cause.error_code === 400)) {
            // Исходное подтверждение гасится: иначе повторное нажатие старой
            // кнопки пересчитало бы момент правки поверх уже применённой.
            announcementEditFrames.delete(confirmKey);
            await showEditRetry(ctx, {
              kind: "edit-material-text-retry",
              meetupId: target.meetupId,
              materialId: target.materialId,
              chatId: target.ref.chatId,
              messageId: target.ref.messageId,
              body: preview.html,
              source: preview.source,
              postHtml: postText,
              editedAt,
              keyboard: target.record.keyboard,
              print: action.print,
              version: target.meetup.version,
              seq: target.seq,
              telegramUserId: ctx.from?.id ?? 0,
              expiresAt: Date.now() + questionTtlMs,
            });
            outcome = {
              level: "warn",
              message: "material text edit outcome unknown",
              result: "error",
              use_case: uc,
              meetup_id: target.meetupId,
              identity_id: person.identityId,
              error_category: "dependency_unavailable",
              error: cause instanceof Error ? cause.message : String(cause),
            };
            return;
          }
          // Повтор того же текста (двойное нажатие, повторная доставка update,
          // оборванная отправка кадра исхода) — уже желаемое состояние, а не сбой.
          if (isNotModified(cause)) {
            // Telegram уже держит этот текст — это подтверждённый успех повтора.
            const committed =
              (await runtime.announcementPostsRegistry?.commitEdit(
                withUpdatedPost(
                  target.record,
                  preview.html,
                  preview.source,
                  editedAt,
                ),
                target.seq,
              )) ?? false;
            announcementEditFrames.delete(confirmKey);
            if (!committed) {
              await showRefusal(
                ctx,
                "Не удалось подтвердить результат в реестре. Пост мог измениться позже предпросмотра — открой свежий пост и проверь текст.",
                exitToFreshAnnouncementPost({
                  token: action.token,
                  materialToken: action.materialToken,
                  postUrl: communityMessageLink(
                    target.ref.chatId,
                    target.ref.messageId,
                  ),
                }),
              );
              outcome = {
                level: "info",
                message: "material text edit preview conflict",
                result: "ok",
                use_case: uc,
                meetup_id: target.meetupId,
                identity_id: person.identityId,
              };
              return;
            }
            await showScreen(ctx, {
              id: "outcome",
              text: outcomeText("Анонс обновлён."),
              keyboard: exitToAnnouncements(action.token),
              format: "HTML",
            });
            outcome = {
              level: "info",
              message: "material text edit confirmed",
              result: "ok",
              use_case: uc,
              meetup_id: target.meetupId,
              identity_id: person.identityId,
            };
            return;
          }
          if (
            cause instanceof GrammyError &&
            cause.description.includes(
              "there is no text in the message to edit",
            )
          ) {
            await showRefusal(
              ctx,
              "Сообщение в чате не текстовое, поэтому заменить в нём текст нельзя. Материал остался без изменений.",
              exitToAnnouncements(action.token),
            );
            outcome = {
              level: "warn",
              message: "material text edit non-text post",
              result: "error",
              use_case: uc,
              meetup_id: target.meetupId,
              error_category: "invariant",
              error: "telegram_no_text_to_edit",
            };
            return;
          }
          if (
            cause instanceof GrammyError &&
            cause.description.includes("message to edit not found")
          ) {
            // «Не найдено» не доказывает чужое авторство: пост мог быть удалён.
            await showRefusal(
              ctx,
              "Не удалось найти сообщение в чате: возможно, оно удалено или стало недоступно. Материал остался без изменений.",
              exitToAnnouncements(action.token),
            );
            outcome = {
              level: "warn",
              message: "material text edit post not found",
              result: "error",
              use_case: uc,
              meetup_id: target.meetupId,
              identity_id: person.identityId,
              error_category: "dependency_unavailable",
              error: "telegram_message_not_found",
            };
            return;
          }
          if (
            cause instanceof GrammyError &&
            cause.description.includes("message can't be edited")
          ) {
            await showRefusal(
              ctx,
              "Это сообщение в чате не принадлежит боту, поэтому Telegram не дал изменить его текст. Материал остался без изменений.",
              exitToAnnouncements(action.token),
            );
            outcome = {
              level: "warn",
              message: "material text edit denied by telegram",
              result: "error",
              use_case: uc,
              meetup_id: target.meetupId,
              identity_id: person.identityId,
              error_category: "authorization",
              error: "telegram_cannot_edit",
            };
            return;
          }
          if (postTooLongError(cause)) {
            await showRefusal(
              ctx,
              "Текст с подписью не помещается в сообщение Telegram. Сократи его и нажми «Изменить текст» заново.",
              exitToAnnouncements(action.token),
            );
            outcome = {
              level: "warn",
              message: "material text edit post too long",
              result: "error",
              use_case: uc,
              meetup_id: target.meetupId,
              error_category: "invariant",
              error: "telegram_post_too_long",
            };
            return;
          }
          await showScreen(ctx, {
            id: "outcome",
            text: outcomeText(
              "Не получилось изменить текст поста. Попробуй ещё раз.",
            ),
            keyboard: withNav(
              new InlineKeyboard().text(
                retryAnswerLabel,
                announcementEditTextData(action.token, action.materialToken),
              ),
              toAnnouncements(action.token),
            ),
            format: "HTML",
          });
          outcome = {
            level: "warn",
            message: "material text edit failed",
            result: "error",
            use_case: uc,
            meetup_id: target.meetupId,
            identity_id: person.identityId,
            error_category: "dependency_unavailable",
            error: cause instanceof Error ? cause.message : String(cause),
          };
          return;
        }
        const committed =
          (await runtime.announcementPostsRegistry?.commitEdit(
            withUpdatedPost(
              target.record,
              preview.html,
              preview.source,
              editedAt,
            ),
            target.seq,
          )) ?? false;
        announcementEditFrames.delete(confirmKey);
        if (!committed) {
          await showRefusal(
            ctx,
            "Не удалось подтвердить результат в реестре. Пост мог измениться позже предпросмотра — открой свежий пост и проверь текст.",
            exitToFreshAnnouncementPost({
              token: action.token,
              materialToken: action.materialToken,
              postUrl: communityMessageLink(
                target.ref.chatId,
                target.ref.messageId,
              ),
            }),
          );
          outcome = {
            level: "info",
            message: "material text edit preview conflict",
            result: "ok",
            use_case: uc,
            meetup_id: target.meetupId,
            identity_id: person.identityId,
          };
          return;
        }
        await showScreen(ctx, {
          id: "outcome",
          text: outcomeText("Анонс обновлён."),
          keyboard: exitToAnnouncements(action.token),
          format: "HTML",
        });
        outcome = {
          level: "info",
          message: "material text edit confirmed",
          result: "ok",
          use_case: uc,
          meetup_id: target.meetupId,
          identity_id: person.identityId,
        };
        return;
      });
      return;
    }
    if (action.kind === "announcements") {
      const meetupId = tokenToUuid(action.token);
      const current = await runtime.dispatcher.execute({
        identity: person,
        intent: "view-meetup",
        meetupId,
        ...rpcCall(ctx, useCase),
      });
      if (current.kind !== "meetup-card") {
        await renderMeetupCard(
          ctx,
          current,
          true,
          runtime.presentation ?? "rich",
        );
        outcome = screenBoundary(current, {
          ok: ["meetup-card"],
          okMessage: "meetup announcements reread",
          rejectedMessage: "meetup announcements rejected",
          useCase,
          meetupId,
        });
        return;
      }
      if (current.viewer?.manages !== true) {
        await showRefusal(ctx, organizerOnlyText, exitToCard(action.token));
        outcome = meetupForbiddenOutcome(person, meetupId, useCase);
        return;
      }
      const chat = runtime.communityChat;
      if (chat === undefined || !isCommunitySupergroup(chat.chatId)) {
        await showRefusal(
          ctx,
          "Чат сообщества не задан супергруппой, поэтому анонсов здесь нет.",
          exitToMeetupManage(action.token),
        );
        outcome = {
          level: "warn",
          message: "meetup announcements entry lacks community chat",
          result: "error",
          use_case: useCase,
          meetup_id: meetupId,
          error_category: "invariant",
          error: "community_chat_missing",
        };
        return;
      }
      if (
        current.meetup.visibility !== "visible" &&
        current.meetup.lifecycle !== "cancelled"
      ) {
        await showRefusal(
          ctx,
          "Анонсы есть у опубликованной или отменённой сходки. Опубликуй сходку в «Управлении».",
          exitToMeetupManage(action.token),
        );
        outcome = {
          level: "info",
          message: "meetup announcements rejected",
          result: "ok",
          use_case: useCase,
          meetup_id: meetupId,
          identity_id: person.identityId,
        };
        return;
      }
      const entries = await readAnnouncementEntries(
        runtime,
        chat.chatId,
        current.meetup,
      );
      if (entries === undefined) {
        await showRefusal(
          ctx,
          "Не получилось прочитать список анонсов: данные о постах сейчас недоступны. Попробуй позже.",
          exitToMeetupManage(action.token),
        );
        outcome = {
          level: "warn",
          message: "meetup announcements registry unavailable",
          result: "error",
          use_case: useCase,
          meetup_id: meetupId,
          error_category: "dependency_unavailable",
          error: "announcement_registry_unavailable",
        };
        return;
      }
      await showScreen(
        ctx,
        meetupAnnouncementsScreen({
          meetup: current.meetup,
          entries,
          canCreate:
            current.meetup.visibility === "visible" &&
            current.meetup.lifecycle !== "cancelled",
          requestedPage: action.page ?? 0,
          today: communityToday(ctx),
          timeZone: runtime.communityTimeZone ?? "UTC",
        }),
      );
      outcome = {
        level: "info",
        message: "meetup announcements shown",
        result: "ok",
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "announcement-item") {
      const target = await resolveEditTextTarget(
        ctx,
        runtime,
        person,
        useCase,
        action,
      );
      if (target.kind === "denied") {
        outcome = target.outcome;
        return;
      }
      const entries = await readAnnouncementEntries(
        runtime,
        target.chat.chatId,
        target.meetup,
      );
      const index =
        entries?.findIndex(
          (entry) => entry.materialToken === action.materialToken,
        ) ?? -1;
      await showScreen(
        ctx,
        meetupAnnouncementScreen({
          meetup: target.meetup,
          entry: {
            materialToken: action.materialToken,
            url: communityMessageLink(target.ref.chatId, target.ref.messageId),
            publishedAt: target.record.publishedAt,
            preview: target.record.preview,
          },
          number: index < 0 ? 1 : index + 1,
          today: communityToday(ctx),
          timeZone: runtime.communityTimeZone ?? "UTC",
        }),
      );
      outcome = {
        level: "info",
        message: "meetup announcement shown",
        result: "ok",
        use_case: useCase,
        meetup_id: target.meetupId,
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "new-announcement") {
      const chat = runtime.communityChat;
      if (chat === undefined) {
        await showRefusal(
          ctx,
          "Чат сообщества не задан, поэтому анонс опубликовать нельзя.",
          exitToMeetupManage(action.token),
        );
        outcome = {
          level: "warn",
          message: "meetup announcement entry lacks community chat",
          result: "error",
          use_case: useCase,
          error_category: "invariant",
          error: "community_chat_missing",
        };
        return;
      }
      if (!isCommunitySupergroup(chat.chatId)) {
        await showRefusal(
          ctx,
          "Чат сообщества должен быть супергруппой: только там ссылка на пост становится материалом.",
          exitToMeetupManage(action.token),
        );
        outcome = {
          level: "warn",
          message: "meetup announcement entry chat is not a supergroup",
          result: "error",
          use_case: useCase,
          error_category: "invariant",
          error: "community_chat_not_supergroup",
        };
        return;
      }
      const current = await runtime.dispatcher.execute({
        identity: person,
        intent: "view-meetup",
        meetupId: tokenToUuid(action.token),
        ...rpcCall(ctx, useCase),
      });
      if (current.kind !== "meetup-card") {
        await renderMeetupCard(
          ctx,
          current,
          true,
          runtime.presentation ?? "rich",
        );
        outcome = screenBoundary(current, {
          ok: ["meetup-card"],
          okMessage: "meetup announcement entry reread",
          rejectedMessage: "meetup announcement entry rejected",
          useCase,
          meetupId: tokenToUuid(action.token),
        });
        return;
      }
      if (
        current.viewer?.manages !== true ||
        current.meetup.visibility !== "visible" ||
        current.meetup.lifecycle === "cancelled"
      ) {
        // Кнопки «Новый анонс» у такой сходки нет; подделанное нажатие честно
        // возвращает в «Анонсы», где видно, почему.
        await showRefusal(
          ctx,
          current.meetup.lifecycle === "cancelled"
            ? "Новый анонс отменённой сходки опубликовать нельзя. Существующие посты открываются в «Анонсах»."
            : "Новый анонс доступен только у опубликованной неотменённой сходки.",
          exitToAnnouncements(action.token),
        );
        outcome = {
          level: "info",
          message: "meetup announcement entry rejected",
          result: "ok",
          use_case: useCase,
          identity_id: person.identityId,
        };
        return;
      }
      await askQuestion(
        ctx,
        questions,
        {
          kind: "meetup-announcement-body",
          meetupId: current.meetup.id,
          telegramUserId: ctx.from?.id ?? 0,
        },
        submenuText(
          "Новый анонс",
          current.meetup,
          "Напиши текст анонса сходки.",
          "Бот опубликует его в чате сообщества от себя с твоей подписью и кнопкой к сходке, затем добавит пост в «Материалы». Это отдельный пост: прошлые анонсы он не заменит, а удалить его через бота нельзя — только в чате.",
          "Я покажу предпросмотр и спрошу подтверждение.",
        ),
        undefined,
        undefined,
        "HTML",
      );
      outcome = {
        level: "info",
        message: "meetup announcement body requested",
        result: "ok",
        use_case: useCase,
        meetup_id: current.meetup.id,
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "cancel-meetup-announcement") {
      // Ключ в кнопке означает отказ от повтора после сбоя записи материала:
      // пост к тому моменту уже может быть в чате, и говорить обратное нельзя.
      const posted =
        action.key === undefined
          ? undefined
          : announcementPosts.posted(action.key);
      const unknown =
        action.key === undefined
          ? undefined
          : announcementPosts.unknown(action.key);
      await showScreen(ctx, {
        id: "outcome",
        text: outcomeText(
          posted !== undefined
            ? "Пост уже опубликован в чате сообщества, но добавление в «Материалы» могло не завершиться. Проверь «Материалы» сходки."
            : unknown !== undefined
              ? "Проверь чат: пост мог быть опубликован, исход отправки неизвестен. Материал не добавлен."
              : "Анонс не опубликован. Текст никуда не ушёл.",
        ),
        keyboard: exitToAnnouncements(action.token),
        format: "HTML",
      });
      outcome = {
        level: "info",
        message:
          posted === undefined
            ? "meetup announcement cancelled"
            : "meetup announcement cancelled after post",
        result: "ok",
        use_case: useCase,
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "confirm-meetup-announcement") {
      outcome = await publishMeetupAnnouncement(
        ctx,
        runtime,
        announcementPosts,
        person,
        action,
        useCase,
      );
      return;
    }
    if (action.kind === "ask-meetup-announcement-link") {
      if (announcementPosts.unknown(action.key) === undefined) {
        await showRefusal(
          ctx,
          "Эта операция уже завершена. Проверь чат и открой «Анонсы» заново.",
          exitToAnnouncements(action.token),
        );
        outcome = {
          level: "info",
          message: "meetup announcement link request stale",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      await askQuestion(
        ctx,
        questions,
        {
          kind: "meetup-announcement-link",
          meetupId: tokenToUuid(action.token),
          key: action.key,
          telegramUserId: ctx.from?.id ?? 0,
        },
        submenuText(
          "Ссылка на пост",
          await readHeading(tokenToUuid(action.token)),
          "Пришли ссылку на пост из чата сообщества вида https://t.me/c/…",
          "Я добавлю её материалом сходки и не буду публиковать пост заново.",
        ),
        undefined,
        undefined,
        "HTML",
      );
      outcome = {
        level: "info",
        message: "meetup announcement link requested",
        result: "ok",
        use_case: useCase,
      };
      return;
    }
    if (action.kind === "resend-meetup-announcement") {
      const storedForResend = announcementPosts.unknown(action.key);
      if (storedForResend === undefined) {
        await showRefusal(
          ctx,
          "Эта операция уже завершена. Проверь чат и открой «Анонсы» заново.",
          exitToAnnouncements(action.token),
        );
        outcome = {
          level: "info",
          message: "meetup announcement resend stale",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      const nonce = announcementKey();
      announcementPosts.setResendNonce(action.key, nonce);
      await showScreen(
        ctx,
        announcementResendScreen({
          ...action,
          nonce,
          meetup: await readHeading(tokenToUuid(action.token)),
        }),
      );
      outcome = {
        level: "info",
        message: "meetup announcement resend confirmation shown",
        result: "ok",
        use_case: useCase,
      };
      return;
    }
    if (action.kind === "resend-confirmed-meetup-announcement") {
      const stored = announcementPosts.unknown(action.key);
      if (stored === undefined || stored.nonce !== action.nonce) {
        await showRefusal(
          ctx,
          "Эта операция уже завершена. Проверь чат и открой «Анонсы» заново.",
          exitToAnnouncements(action.token),
        );
        outcome = {
          level: "info",
          message: "meetup announcement resend confirmed stale",
          result: "ok",
          use_case: useCase,
        };
        return;
      }
      // Повторное нажатие не найдёт запись: второй пост не уйдёт.
      announcementPosts.forget(action.key);
      outcome = await publishMeetupAnnouncement(
        ctx,
        runtime,
        announcementPosts,
        person,
        {
          token: action.token,
          version: stored.version,
          key: action.key,
          print: "00000",
        },
        useCase,
        { body: stored.body, source: stored.source, version: stored.version },
      );
      return;
    }
    if (
      action.kind === "begin-meetup-broadcast" ||
      action.kind === "begin-community-broadcast"
    ) {
      const audience: BroadcastAudience =
        action.kind === "begin-meetup-broadcast"
          ? { kind: "meetup", meetupId: tokenToUuid(action.token) }
          : { kind: "community" };
      const meetupId =
        audience.kind === "meetup" ? audience.meetupId : undefined;
      // Объявление сообществу — только администратору, рассылка подписчикам
      // — и организатору из состава (ADR-076, п. 5). Кнопки входа есть только
      // у них, но `callback_data` можно прислать и без неё. Отказ приходит до
      // набора текста, а окончательное решение о праве всё равно принимает
      // Notifications на отправке.
      const refuse = async () => {
        await showRefusal(
          ctx,
          broadcastForbiddenText[audience.kind],
          broadcastExit(audience),
        );
        outcome = broadcastForbiddenOutcome(person, meetupId);
      };
      if (!mayBroadcast(audience, person)) {
        await refuse();
        return;
      }
      let question = communityBroadcastPrompt;
      let meetupTitle: string | undefined;
      if (meetupId !== undefined) {
        const current = await runtime.dispatcher.execute({
          identity: person,
          intent: "view-meetup",
          meetupId,
          ...rpcCall(ctx, useCase),
        });
        if (current.kind !== "meetup-card") {
          await renderMeetupCard(
            ctx,
            current,
            true,
            runtime.presentation ?? "rich",
          );
          outcome = screenBoundary(current, {
            ok: ["meetup-card"],
            okMessage: "broadcast meetup reread",
            rejectedMessage: "broadcast meetup rejected",
            useCase,
            meetupId,
          });
          return;
        }
        // Отношение — по снимку, который Meetups отдал смотрящему: чужая
        // скрытая сходка сюда не доходит, отказ по ней — «не найдена» выше.
        if (current.viewer?.manages !== true) {
          await refuse();
          return;
        }
        meetupTitle = current.meetup.title;
        question = meetupBroadcastPrompt(meetupTitle);
      }
      await askQuestion(
        ctx,
        questions,
        {
          kind: "broadcast-body",
          audience,
          ...(meetupTitle === undefined ? {} : { meetupTitle }),
          telegramUserId: ctx.from?.id ?? 0,
        },
        question,
      );
      outcome = {
        level: "info",
        message: "broadcast body requested",
        result: "ok",
        use_case: useCase,
        ...(meetupId === undefined ? {} : { meetup_id: meetupId }),
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "cancel-broadcast") {
      // «Нет» под текстом, который человек только что прислал, — экран исхода
      // с «Ввести заново» (решение владельца 10 октября 2026 года): текст в
      // кнопку не помещается, и вопрос задаётся снова с начала.
      const step: QuestionStep =
        action.token === undefined
          ? { kind: "broadcast" }
          : { kind: "broadcast", token: action.token };
      await showScreen(ctx, {
        id: "outcome",
        text: outcomeText("Не отправлено. Текст никуда не ушёл."),
        keyboard: withNav(
          new InlineKeyboard().text(retryAnswerLabel, reopenData(step)),
          answerParent(step),
        ),
        format: "HTML",
      });
      outcome = {
        level: "info",
        message: "broadcast cancelled",
        result: "ok",
        use_case: useCase,
        identity_id: person.identityId,
      };
      return;
    }
    if (
      action.kind === "confirm-meetup-broadcast" ||
      action.kind === "confirm-community-broadcast"
    ) {
      const audience: BroadcastAudience =
        action.kind === "confirm-meetup-broadcast"
          ? { kind: "meetup", meetupId: tokenToUuid(action.token) }
          : { kind: "community" };
      const meetupId =
        audience.kind === "meetup" ? audience.meetupId : undefined;
      const body = parseBroadcastPreview(ctx.callbackQuery?.message, ctx.me.id);
      if (body === undefined) {
        await showRefusal(
          ctx,
          "Этот экран подтверждения устарел, и текста рассылки в нём больше нет. Начни рассылку заново. Ничего не отправлено.",
          broadcastExit(audience),
        );
        outcome = {
          level: "warn",
          message: "broadcast confirmation malformed",
          result: "error",
          use_case: useCase,
          ...(meetupId === undefined ? {} : { meetup_id: meetupId }),
          identity_id: person.identityId,
          error_category: "invariant",
          error: "broadcast confirmation failed validation",
        };
        return;
      }
      // Права бот здесь не проверяет: вход он уже скрыл, а отказ по праву
      // обязан прийти от Notifications, чтобы вызов мимо кадра отклонялся тем
      // же путём, что и нажатие в нём.
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "send-broadcast",
        audience,
        broadcastId: tokenToUuid(action.broadcastToken),
        body,
        ...rpcCall(ctx, useCase),
      });
      await renderBroadcastResult(ctx, result, audience, retryCallback);
      outcome = {
        ...screenBoundary(result, {
          ok: ["broadcast-accepted"],
          okMessage: "broadcast accepted",
          rejectedMessage: "broadcast rejected",
          useCase,
          ...(meetupId === undefined ? {} : { meetupId }),
        }),
        identity_id: person.identityId,
      };
      return;
    }
    if (action.kind === "manage-menu") {
      await showScreen(ctx, manageScreen(person));
      outcome = {
        level: "info",
        message: "manage menu sent",
        result: "ok",
        use_case: useCase,
      };
      return;
    }
    if (action.kind === "manage-group") {
      await showScreen(
        ctx,
        manageGroupScreen(
          person,
          action.group,
          uuidToToken(createUuidV7()),
          action.group === "applications"
            ? await readApplicationCounts(ctx, runtime, person)
            : undefined,
        ),
      );
      outcome = {
        level: "info",
        message: "manage group sent",
        result: "ok",
        use_case: useCase,
      };
      return;
    }
    // «Создать сходку» Meetups не зовёт: она задаёт вопрос о названии, а
    // черновик рождается ответом (прогон 14.10, №14 и №54). Id будущей сходки
    // едет в вопросе, поэтому ответ после рестарта создаёт ту же сходку.
    if (action.kind === "create-meetup") {
      await askQuestion(
        ctx,
        questions,
        {
          kind: "meetup",
          mode: "create",
          field: "title",
          meetupId: tokenToUuid(action.token),
          fresh: action.from ?? "manage",
          telegramUserId: ctx.from?.id ?? 0,
        },
        formPrompts.title,
      );
      outcome = {
        level: "info",
        message: "meetup title requested",
        result: "ok",
        use_case: useCase,
        identity_id: person.identityId,
      };
      return;
    }
    if (
      action.kind === "publish-meetup" ||
      action.kind === "manage-confirm-publish"
    ) {
      const meetupId = tokenToUuid(action.token);
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "publish-meetup",
        meetupId,
        ...(action.version === undefined
          ? {}
          : { expectedVersion: action.version }),
        ...(action.silent === true ? { silent: true } : {}),
        ...rpcCall(ctx, useCase),
      });
      // Публикацию можно начать с черновика и из «Публикации»; от источника
      // зависит, куда ведёт исход (PER-910).
      const origin =
        action.kind === "manage-confirm-publish" ? "publication" : "draft";
      if (result.kind === "conflict" && action.version !== undefined) {
        // Подтверждение устарело, пока человек решал: заново оно не задаётся,
        // приходит исход, и публикацию человек повторяет по свежим данным.
        await showScreen(ctx, {
          id: "outcome",
          text: outcomeText(
            conflictText,
            meetupTitleLabel(result.meetup.title),
          ),
          keyboard:
            origin === "publication"
              ? exitToMeetupManage(uuidToToken(result.meetup.id))
              : exitToCard(uuidToToken(result.meetup.id)),
          format: "HTML",
        });
      } else if (result.kind === "published" && result.repeated === true) {
        // Повтор (E-09) и устаревший предпросмотр (E-04): карточка по текущему
        // состоянию вместо второго «Сходка создана». При повторе правка стирает
        // сообщение первой публикации, поэтому ссылка для чата стоит на
        // карточке; при устаревшем предпросмотре она просто повторяется.
        const repeated = `Сходка уже опубликована. Ссылка для чата: ${meetupStartLink(ctx.me.username, result.meetup.id)}`;
        if (origin === "publication") {
          await showScreen(ctx, {
            id: "outcome",
            text: outcomeText(repeated, meetupTitleLabel(result.meetup.title)),
            keyboard: exitToMeetupManage(uuidToToken(result.meetup.id)),
            format: "HTML",
          });
        } else {
          await renderMeetupCard(
            ctx,
            cardFrom(result),
            true,
            runtime.presentation ?? "rich",
            repeated,
          );
        }
      } else {
        await renderFormResult(
          ctx,
          result,
          questions,
          runtime.presentation ?? "rich",
          origin,
        );
      }
      outcome = screenBoundary(result, {
        ok: ["published"],
        okMessage: "meetup published",
        rejectedMessage: "meetup publish rejected",
        useCase,
        meetupId,
      });
      return;
    }
    if (action.kind === "notify-global") {
      outcome = await openNavScreen(
        ctx,
        runtime,
        person,
        "notify-global",
        useCase,
      );
      return;
    }
    if (action.kind === "notify-set-global") {
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "set-global-category",
        category: action.category,
        enabled: action.enabled,
        ...rpcCall(ctx, useCase),
      });
      if (result.kind === "global-notification-settings") {
        await waiting.answer(toggleToast(action.category, action.enabled));
      }
      await renderNotificationSettings(
        ctx,
        result,
        "v1:notify:global",
        categoryForbiddenText(action.category),
      );
      outcome = screenBoundary(result, {
        ok: ["global-notification-settings"],
        okMessage: "global notification settings sent",
        rejectedMessage: "global notification settings rejected",
        useCase,
      });
      return;
    }
    // Настройки уведомлений аукциона (PER-552, PER-539, PER-645): частота
    // «перебили», «перебили» в живом финале и анонс финала. Выбор — целевое значение, и экран с подтверждением
    // показывают то, что ответил Notifications. Подтверждение уходит до показа
    // экрана: показ ответил бы на нажатие сам. «Частота уведомлений» под вестью
    // о торгах открывает тот же экран новым сообщением (`v1:t:`), а повтор
    // после сбоя — уже на месте, без следа.
    if (
      action.kind === "notify-outbid" ||
      action.kind === "notify-set-outbid" ||
      action.kind === "notify-set-final" ||
      action.kind === "notify-set-live" ||
      action.kind === "notify-set-news"
    ) {
      const change: AuctionNotificationChange | undefined =
        action.kind === "notify-set-outbid"
          ? { kind: "frequency", frequency: action.frequency }
          : action.kind === "notify-set-final"
            ? { kind: "final", enabled: action.enabled }
            : action.kind === "notify-set-live"
              ? { kind: "live", enabled: action.enabled }
              : action.kind === "notify-set-news"
                ? { kind: "announcements", enabled: action.enabled }
                : undefined;
      // Из вести экран открывается без возврата в дерево настроек (№73
      // прогона 14 октября 2026 года): след прежних вестей ведёт туда же.
      const detached = action.trace === true || action.detached === true;
      const result = await runtime.dispatcher.execute(
        change === undefined
          ? {
              identity: person,
              intent: "view-auction-notifications",
              ...rpcCall(ctx, useCase),
            }
          : {
              identity: person,
              intent: "set-auction-notifications",
              change,
              ...rpcCall(ctx, useCase),
            },
      );
      if (result.kind === "auction-notifications") {
        if (change !== undefined) {
          await waiting.answer(
            auctionNotificationsToast(change, result.settings),
          );
        }
        await showScreen(
          ctx,
          auctionNotificationsScreen(result.settings, detached),
        );
      } else {
        // Отвергнутый выбор не повторяется: экран устарел, и повтор
        // перечитывает его, а не шлёт то же значение.
        const stale =
          result.kind === "dependency-rejected" && result.reason === "invalid";
        await renderNotificationFailure(
          ctx,
          result,
          change === undefined || stale
            ? auctionNotificationsData(detached)
            : auctionNotificationsChangeData(change, detached),
        );
      }
      outcome = screenBoundary(result, {
        ok: ["auction-notifications"],
        okMessage: "auction notification settings sent",
        rejectedMessage: "auction notification settings rejected",
        useCase,
      });
      return;
    }
    // Кнопка из уведомления меняет ту же глобальную настройку, что и P-09, но
    // уведомление остаётся на месте: результат дописывается под ним, а отказ
    // приходит отдельным сообщением, чтобы не стереть то, о чём уведомляли.
    // Своей кнопки повтора у отказа нет: повтор — та же кнопка в уведомлении,
    // иначе успех дописался бы под текстом отказа, а не под уведомлением.
    if (action.kind === "notify-disable-global") {
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "set-global-category",
        category: action.category,
        enabled: false,
        ...rpcCall(ctx, useCase),
      });
      if (result.kind === "global-notification-settings") {
        await confirmCategoryDisabled(ctx, {
          note: globalCategoryDisabledNote(action.category),
          settings: {
            text: "Настроить уведомления",
            data: traceCallback("v1:notify:global"),
          },
        });
      } else {
        await showRefusal(
          ctx,
          result.kind === "dependency-rejected" && result.reason === "forbidden"
            ? categoryForbiddenText(action.category)
            : unavailableText,
          exitToMeetups(),
          "new",
        );
      }
      outcome = screenBoundary(result, {
        ok: ["global-notification-settings"],
        okMessage: "notification category disabled",
        rejectedMessage: "notification category disable rejected",
        useCase,
      });
      return;
    }
    // То же, что отключение из уведомления о новой сходке, но у одной сходки:
    // результат дописывается под уведомлением, отказ и исчезнувшая сходка
    // приходят отдельным сообщением, а текст уведомления остаётся.
    if (action.kind === "notify-disable-meetup") {
      const meetupId = tokenToUuid(action.token);
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "set-meetup-category",
        meetupId,
        category: action.category,
        enabled: false,
        ...rpcCall(ctx, useCase),
      });
      if (result.kind === "meetup-notification-settings") {
        await confirmCategoryDisabled(ctx, {
          note: meetupCategoryDisabledNote(action.category),
          settings: {
            text: meetupNotificationsLabel,
            data: traceCallback(`v1:notify:settings:${action.token}`),
          },
        });
      } else if (result.kind === "meetup-not-found") {
        // Настройка пишется раньше, чем читается карточка, поэтому «не
        // найдена» не значит «не выключено»: сходку могли скрыть между
        // уведомлением и нажатием. Текст не обещает ни того, ни другого, а
        // говорит то, что верно в обоих случаях.
        await showRefusal(
          ctx,
          "Сходка больше недоступна: пока её снова не опубликуют, уведомлений по ней не будет.",
          exitToMeetups(),
          "new",
        );
      } else {
        await showRefusal(
          ctx,
          result.kind === "dependency-rejected" && result.reason === "forbidden"
            ? forbiddenText
            : unavailableText,
          exitToMeetups(),
          "new",
        );
      }
      outcome = screenBoundary(result, {
        ok: ["meetup-notification-settings"],
        okMessage: "meetup notification category disabled",
        rejectedMessage: "meetup notification category disable rejected",
        useCase,
        meetupId,
      });
      return;
    }
    // Подписка и отписка правят карточку и клавиатуру на месте (PER-938,
    // пересматривает решение владельца 10 октября 2026 года): отдельный экран
    // исхода требовал лишнего перехода «‹ Сходка» ради той же кнопки, которую
    // человек только что нажал. Состояние видно на самой карточке, а настройки
    // сходки остаются её кнопкой.
    if (action.kind === "notify-subscription") {
      const meetupId = tokenToUuid(action.token);
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "set-meetup-subscription",
        meetupId,
        subscribed: action.subscribed,
        withCard: true,
        ...rpcCall(ctx, useCase),
      });
      if (result.kind === "meetup-card") {
        await renderMeetupCard(
          ctx,
          result,
          true,
          runtime.presentation ?? "rich",
        );
      } else if (result.kind === "meetup-not-found") {
        await renderMeetupCard(
          ctx,
          result,
          true,
          runtime.presentation ?? "rich",
        );
      } else {
        await renderNotificationFailure(ctx, result, `v1:view:${action.token}`);
      }
      outcome = screenBoundary(result, {
        ok: ["meetup-card"],
        okMessage: "meetup subscription changed",
        rejectedMessage: "meetup subscription rejected",
        useCase,
        meetupId,
      });
      return;
    }
    if (
      action.kind === "notify-settings" ||
      action.kind === "notify-set-meetup"
    ) {
      const meetupId = tokenToUuid(action.token);
      const call = { ...rpcCall(ctx, useCase) };
      const result = await runtime.dispatcher.execute(
        action.kind === "notify-settings"
          ? {
              identity: person,
              intent: "view-meetup-notifications",
              meetupId,
              ...call,
            }
          : {
              identity: person,
              intent: "set-meetup-category",
              meetupId,
              category: action.category,
              enabled: action.enabled,
              ...call,
            },
      );
      // Сходка могла исчезнуть между отрисовкой кнопки и нажатием: кадр
      // настроек читает её ради заголовка и отвечает тем же «не найдено», что и
      // карточка, а не пустым списком категорий.
      if (result.kind === "meetup-not-found") {
        await renderMeetupCard(
          ctx,
          result,
          true,
          runtime.presentation ?? "rich",
        );
      } else {
        if (
          action.kind === "notify-set-meetup" &&
          result.kind === "meetup-notification-settings"
        ) {
          await waiting.answer(toggleToast(action.category, action.enabled));
        }
        await renderNotificationSettings(
          ctx,
          result,
          `v1:notify:settings:${action.token}`,
        );
      }
      outcome = screenBoundary(result, {
        ok: ["meetup-notification-settings"],
        okMessage: "meetup notification settings sent",
        rejectedMessage: "meetup notification settings rejected",
        useCase,
        meetupId,
      });
      return;
    }
    if (isOrganizersAction(action)) {
      outcome = await handleOrganizersAction(
        ctx,
        runtime,
        questions,
        person,
        action,
        useCase,
      );
      return;
    }
    if (isAttendeesAction(action)) {
      outcome = await handleAttendeesAction(
        ctx,
        runtime,
        questions,
        person,
        action,
        useCase,
      );
      return;
    }
    // «Включить аукцион» видит только держатель права вести аукцион, но старая
    // кнопка остаётся в чате: отказ приходит до Auction (PER-654).
    if (action.kind === "enable-auction") {
      outcome = canRunAuctions(person)
        ? await enableAuction(ctx, runtime, person, action.token)
        : await refuseEnableAuction(ctx, person, action.token);
      return;
    }
    const _exhaustive: never = action;
    outcome = unexpectedOutcome(
      `unhandled callback ${_exhaustive}`,
      undefined,
      useCase,
    );
  } catch (cause) {
    if (isScreenDeliveryFailure(cause)) {
      outcome = await replyScreenFailure({
        ctx,
        cause,
        previous: outcome,
        useCase,
      });
    } else if (outcome === undefined) {
      outcome = unexpectedOutcome(cause, undefined, useCase);
    } else if (outcome.result === "error") {
      outcome = { ...outcome, reply_error: errorText(cause) };
    }
  } finally {
    await waiting.finish();
    if (outcome !== undefined) {
      writeBoundary(runtime.logger, ctx, outcome);
    }
  }
}

// Кнопка подтверждения прошлого релиза не несёт версии, по которой человек
// решал, а команда без неё Meetups не принимает. Решение по такой кнопке
// равносильно устаревшему экрану: человек получает кадр конфликта по текущей
// карточке и подтверждает её версию заново. Прежде кадра карточка отвечает
// тем же, что ответил бы Meetups: достигнутая цель — успех, отмена — отказ по
// состоянию, нет права — отказ по праву. Иначе кадр предлагал бы подтвердить
// заведомо невыполнимое или уже сделанное.
async function unversionedConfirmation(
  runtime: BotRuntime,
  person: Person,
  meetupId: string,
  call: RpcMetadata,
  target: {
    reached: (meetup: MeetupSnapshot) => boolean;
    kind: "material-attached" | "material-removed";
  },
): Promise<ExecuteResult> {
  if (!canOrganizeMeetups(person)) {
    return { kind: "dependency-rejected", reason: "forbidden" };
  }
  const current = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-meetup",
    meetupId,
    ...call,
  });
  if (current.kind !== "meetup-card") return current;
  if (current.viewer?.manages !== true) {
    return { kind: "dependency-rejected", reason: "forbidden" };
  }
  if (target.reached(current.meetup)) {
    return { kind: target.kind, meetup: current.meetup };
  }
  if (current.meetup.lifecycle === "cancelled") {
    return {
      kind: "dependency-rejected",
      reason: "invalid",
      cause: new Error("material confirmation on a cancelled meetup"),
      precondition: true,
    };
  }
  return { kind: "conflict", meetup: current.meetup };
}

// Подтверждение прикрепления живёт в сообщении с источником, поэтому после
// конфликта у него меняется только клавиатура. Повторная правка тем же
// содержимым и удалённое сообщение — ожидаемые отказы Telegram; в обоих
// случаях человек получает текст конфликта, а не тишину.
async function renewConfirmationKeyboard(
  ctx: UpdateContext,
  keyboard: InlineKeyboard,
): Promise<boolean> {
  try {
    await ctx.editMessageReplyMarkup({
      ...screenMark("material-confirm"),
      reply_markup: keyboard,
    });
    return true;
  } catch (cause) {
    return errorText(cause).includes("message is not modified");
  }
}

// Клавиатура подтверждения прикрепления. Ключ материала и источник в ней
// постоянны, меняется только версия: после конфликта та же кнопка несёт версию
// перечитанной карточки. Вход материалов (`origin`) задаёт домен `callback_data`
// — с черновика подтверждение возвращает туда же (PER-913).
function materialConfirmationKeyboard(
  origin: MaterialsOrigin,
  meetupToken: string,
  materialToken: string,
  version: number,
  source: MeetupMaterialSource,
  secondaryLabel?: "Изменить название" | "Изменить названия",
): InlineKeyboard {
  const keyboard = confirmKeyboard({
    yes: "Да, прикрепить",
    yesData: materialsConfirmAttachData(
      origin,
      meetupToken,
      materialToken,
      version,
    ),
    noData: materialsDeclineData(origin, meetupToken),
    ...(source.kind === "message-link"
      ? { lead: { text: "Открыть источник", url: source.url } }
      : {}),
  });
  if (secondaryLabel !== undefined) {
    keyboard
      .row()
      .text(
        secondaryLabel,
        materialsRenameData(origin, meetupToken, materialToken, version),
      );
  }
  return keyboard;
}

async function sendMaterialConfirmation(
  ctx: UpdateContext,
  meetup: MeetupHeading,
  meetupId: string,
  version: number,
  title: string,
  source: MaterialInputSource,
  origin: MaterialsOrigin,
  materialId?: string,
): Promise<void> {
  const other = {
    ...screenMark("material-confirm"),
    parse_mode: "HTML" as const,
    reply_markup: materialConfirmationKeyboard(
      origin,
      uuidToToken(meetupId),
      uuidToToken(materialId ?? createUuidV7()),
      version,
      source,
      source.kind === "file" && source.fileKind === "photo"
        ? "Изменить название"
        : undefined,
    ),
  };
  const text = materialConfirmationHtml(title, escapeHtml, meetup);
  if (source.kind === "message-link") {
    await ctx.reply(text, other);
  } else if (source.fileKind === "document") {
    await ctx.replyWithDocument(source.fileId, { caption: text, ...other });
  } else {
    await ctx.replyWithPhoto(source.fileId, { caption: text, ...other });
  }
}

// Подтверждение удаления: исчезнет только привязка, оригинал остаётся.
function removeConfirmScreen(confirm: {
  meetup: MeetupHeading;
  token: string;
  origin: MaterialsOrigin;
  materialToken: string;
  version: number;
  title: string;
  page?: number;
}): ShownScreen {
  return {
    id: "material-remove-confirm",
    text: [
      submenuText("Убрать материал?", confirm.meetup),
      "",
      `${confirm.title === "" ? "Привязка" : `«${escapeHtml(confirm.title)}»`} исчезнет из сходки. Оригинал в Telegram останется на месте.`,
    ].join("\n"),
    keyboard: confirmKeyboard({
      yes: "Да, убрать материал",
      yesData: materialsConfirmRemoveData(
        confirm.origin,
        confirm.token,
        confirm.materialToken,
        confirm.version,
      ),
      // «Нет» возвращает в экран, с которого открыто подтверждение (PER-972):
      // в «Материалы · порядок» той же страницы.
      noData: materialsOrderData(confirm.origin, confirm.token, confirm.page),
      irreversible: true,
    }),
    format: "HTML",
  };
}

// Файл уходит тем видом, каким записан. Второй вид остаётся запасным: у файла,
// прикреплённого до PER-443, вид не записан, и фото среди них читается
// документом. Под файлом — одна кнопка «‹ Материалы» (решение владельца по
// прогону 14 октября 2026 года, PER-644): список остаётся выше в чате, и без
// неё за следующим материалом пришлось бы листать вверх. Нажатие под файлом
// снимает с него кнопку и присылает «Материалы» новым сообщением.
async function sendStoredMaterialFile(
  ctx: UpdateContext,
  source: Extract<MeetupMaterialSource, { kind: "file" }>,
  title: string,
  token: string,
  origin: MaterialsOrigin,
): Promise<{ kind: "sent" } | { kind: "failed"; cause: unknown }> {
  const other = {
    caption: title,
    reply_markup: withNav(new InlineKeyboard(), toMaterials(token, origin)),
    ...screenMark("material-file"),
  };
  const asDocument = () => ctx.replyWithDocument(source.fileId, other);
  const asPhoto = () => ctx.replyWithPhoto(source.fileId, other);
  const [first, second] =
    source.fileKind === "photo" ? [asPhoto, asDocument] : [asDocument, asPhoto];
  try {
    await first();
    return { kind: "sent" };
  } catch (firstCause) {
    try {
      await second();
      return { kind: "sent" };
    } catch (secondCause) {
      return {
        kind: "failed",
        cause: new AggregateError(
          [firstCause, secondCause],
          "Telegram could not send the stored material file",
        ),
      };
    }
  }
}

/**
 * Вход материалов, который честно называет возврат: у опубликованной и у
 * отменённой сходки черновика нет, и старая кнопка домена `md` возвращает на
 * карточку (PER-913).
 */
function materialsEntryOrigin(
  meetup: MeetupSnapshot,
  origin: MaterialsOrigin,
): MaterialsOrigin {
  return origin === "draft" &&
    (meetup.visibility === "visible" || meetup.lifecycle === "cancelled")
    ? "card"
    : origin;
}

async function renderMaterialManagement(
  ctx: UpdateContext,
  meetup: MeetupSnapshot,
  canManage = true,
  requestedPage = 0,
  origin: MaterialsOrigin,
  fileTrace?: string,
): Promise<void> {
  await showScreen(ctx, {
    ...materialsScreen(
      meetup,
      canManage,
      requestedPage,
      materialsEntryOrigin(meetup, origin),
    ),
    ...(fileTrace === undefined ? {} : { fileTrace }),
  });
}

/** Режим «Материалы · порядок» (PER-972): тот же источник и та же отмена. */
async function renderMaterialOrder(
  ctx: UpdateContext,
  meetup: MeetupSnapshot,
  canManage = true,
  requestedPage = 0,
  origin: MaterialsOrigin,
): Promise<void> {
  await showScreen(ctx, {
    ...materialsOrderScreen(
      meetup,
      canManage,
      requestedPage,
      materialsEntryOrigin(meetup, origin),
    ),
  });
}

// Страница «Материалов · порядок» едет кнопкой «Нет» в подтверждении удаления
// (PER-972): `cr` с девятизначной версией уже занимает 64 байта, поэтому
// страницу читаем из соседней кнопки, только если её домен, сходка и источник
// совпали с нажатием.
function materialOrderPageFromConfirmation(
  ctx: UpdateContext,
  token: string,
  origin: MaterialsOrigin,
): number {
  const buttons =
    ctx.callbackQuery?.message?.reply_markup?.inline_keyboard.flat() ?? [];
  for (const button of buttons) {
    const candidate = parseCallback(
      "callback_data" in button ? button.callback_data : undefined,
    );
    if (
      candidate.kind === "manage-material-order" &&
      candidate.token === token &&
      candidate.origin === origin
    ) {
      return candidate.page ?? 0;
    }
  }
  return 0;
}

async function renderMaterialResult(
  ctx: UpdateContext,
  result: Awaited<ReturnType<Dispatcher["execute"]>>,
  meetupToken: string,
  origin: MaterialsOrigin,
  fileTrace?: string,
  afterRemove: "list" | "order" = "list",
  orderPage = 0,
): Promise<void> {
  if (result.kind === "material-attached") {
    await renderMaterialManagement(
      ctx,
      result.meetup,
      true,
      0,
      origin,
      fileTrace,
    );
    return;
  }
  if (result.kind === "material-removed") {
    if (afterRemove === "order" && result.meetup.materials.length > 0) {
      await renderMaterialOrder(ctx, result.meetup, true, orderPage, origin);
    } else {
      await renderMaterialManagement(ctx, result.meetup, true, 0, origin);
    }
    return;
  }
  const text =
    result.kind === "dependency-rejected" && result.reason === "forbidden"
      ? organizerOnlyText
      : result.kind === "dependency-rejected" && result.reason === "invalid"
        ? invalidMeetupText(result)
        : unavailableText;
  await showRefusal(ctx, text, exitToMaterials(meetupToken, origin));
}

type OrganizersAction = Extract<
  CallbackAction,
  {
    kind:
      | "meetup-organizers"
      | "ask-appoint-organizer"
      | "confirm-appoint-organizer"
      | "ask-dismiss-organizer"
      | "dismiss-organizer"
      | "ask-leave-organizers"
      | "leave-organizers";
  }
>;

const organizersActionKinds: readonly OrganizersAction["kind"][] = [
  "meetup-organizers",
  "ask-appoint-organizer",
  "confirm-appoint-organizer",
  "ask-dismiss-organizer",
  "dismiss-organizer",
  "ask-leave-organizers",
  "leave-organizers",
];

function isOrganizersAction(action: {
  kind: string;
}): action is OrganizersAction {
  return (organizersActionKinds as readonly string[]).includes(action.kind);
}

// «Организаторы» сходки (ADR-076, п. 6–8; PER-749). Каждое нажатие читает
// сходку заново тем же `view-meetup`, что карточка: снимок даёт отношение
// смотрящего и людей состава с их никами. Кнопки, которые заведомо ведут в
// отказ, экран прячет, а поддельное нажатие получает отказ здесь же, до
// Meetups; окончательно право решает Meetups на команде.
async function handleOrganizersAction(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: OrganizersAction,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  const meetupId = tokenToUuid(action.token);
  const current = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-meetup",
    meetupId,
    ...rpcCall(ctx, useCase),
  });
  if (current.kind !== "meetup-card") {
    await renderMeetupCard(ctx, current, true, runtime.presentation ?? "rich");
    return screenBoundary(current, {
      ok: ["meetup-card"],
      okMessage: "meetup organizers opened",
      rejectedMessage: "meetup organizers rejected",
      useCase,
      meetupId,
    });
  }
  const meetup = current.meetup;
  const view: OrganizersView = {
    meetup,
    roster:
      current.people?.roster ??
      meetup.organizers.map((identityId) => ({ identityId })),
    viewerId: person.identityId,
    administrator: current.viewer?.administrator ?? false,
  };
  const inRoster = meetup.organizers.includes(person.identityId);
  // Выйти может и тот, кто остался в составе без права (integration.md):
  // опора выхода — запись в составе, а не отношение. Повтор выхода тем, кто
  // уже вышел, — «уже не в составе»: сходку он читает, и Meetups ответил бы
  // успехом без события.
  const leaving =
    action.kind === "ask-leave-organizers" ||
    action.kind === "leave-organizers";
  if (!(current.viewer?.manages ?? false) && !leaving) {
    await showRefusal(ctx, organizersForbiddenText, exitToCard(action.token));
    return organizersForbiddenOutcome(person, meetupId, useCase);
  }
  const ok = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: useCase,
    meetup_id: meetupId,
    identity_id: person.identityId,
  });
  switch (action.kind) {
    case "meetup-organizers":
      await showScreen(ctx, organizersScreen(view));
      return ok("meetup organizers sent");
    case "ask-appoint-organizer":
      if (meetup.lifecycle === "cancelled") {
        await showRefusal(ctx, appointCancelledText, exitToCard(action.token));
        return organizersRejectedOutcome(
          person,
          meetupId,
          useCase,
          "invariant",
          "meetup_cancelled",
        );
      }
      await askQuestion(
        ctx,
        questions,
        {
          kind: "organizer-username",
          meetupId,
          telegramUserId: ctx.from?.id ?? 0,
        },
        appointOrganizerPrompt,
      );
      return ok("organizer username requested");
    case "ask-dismiss-organizer": {
      const target = tokenToUuid(action.person);
      if (!dismissable(view, target)) {
        return refuseDismiss(ctx, view, person, action.token, useCase);
      }
      const place = view.roster.findIndex(
        (entry) => entry.identityId === target,
      );
      const entry = view.roster[place];
      if (entry === undefined) {
        await showScreen(
          ctx,
          organizersOutcomeScreen(
            organizersChangedText("dismiss", false),
            meetupTitleLabel(meetup.title),
            toOrganizers(action.token),
          ),
        );
        return ok("organizer already dismissed");
      }
      await showScreen(
        ctx,
        dismissOrganizerConfirmScreen(
          meetup,
          entry,
          place + 1,
          person.identityId,
        ),
      );
      return ok("organizer dismissal asked");
    }
    case "ask-leave-organizers":
    case "leave-organizers":
      if (!inRoster) {
        await showScreen(
          ctx,
          organizersOutcomeScreen(
            organizersChangedText("leave", false),
            meetupTitleLabel(meetup.title),
            toCard(action.token),
          ),
        );
        return ok("organizer already left");
      }
      if (action.kind === "ask-leave-organizers") {
        await showScreen(ctx, leaveOrganizersConfirmScreen(meetup));
        return ok("organizer leave asked");
      }
      return changeOrganizers(ctx, runtime, person, meetupId, useCase, {
        kind: "leave",
      });
    case "confirm-appoint-organizer":
    case "dismiss-organizer": {
      // Право на снятие не зависит от состава: поддельное «Да, снять» без
      // права администратора получает отказ раньше, чем «уже не в составе».
      if (
        action.kind === "dismiss-organizer" &&
        !dismissable(view, tokenToUuid(action.person))
      ) {
        return refuseDismiss(ctx, view, person, action.token, useCase);
      }
      return changeOrganizers(
        ctx,
        runtime,
        person,
        meetupId,
        useCase,
        action.kind === "confirm-appoint-organizer"
          ? { kind: "appoint", identityId: tokenToUuid(action.person) }
          : { kind: "dismiss", identityId: tokenToUuid(action.person) },
      );
    }
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

async function changeOrganizers(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  meetupId: string,
  useCase: ProductUseCase,
  change: OrganizerChange,
): Promise<BoundaryOutcome> {
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "change-meetup-organizers",
    meetupId,
    change,
    ...rpcCall(ctx, useCase),
  });
  // FAILED_PRECONDITION назначения не говорит, что мешает: сходку отменили
  // или у человека больше нет права. Сходка перечитывается, чтобы кадр назвал
  // причину верно.
  const cancelled =
    change.kind === "appoint" &&
    result.kind === "dependency-rejected" &&
    result.reason === "invalid" &&
    result.precondition === true &&
    (await meetupCancelled(runtime, person, meetupId, ctx, useCase));
  await renderOrganizersResult(
    ctx,
    runtime,
    result,
    change,
    uuidToToken(meetupId),
    cancelled,
  );
  return screenBoundary(result, {
    ok: ["organizers-changed"],
    okMessage: organizersOkMessage[change.kind],
    rejectedMessage: "meetup organizers change rejected",
    useCase,
    meetupId,
  });
}

async function meetupCancelled(
  runtime: BotRuntime,
  person: Person,
  meetupId: string,
  ctx: UpdateContext,
  useCase: ProductUseCase,
): Promise<boolean> {
  const current = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-meetup",
    meetupId,
    ...rpcCall(ctx, useCase),
  });
  return (
    current.kind === "meetup-card" && current.meetup.lifecycle === "cancelled"
  );
}

const organizersOkMessage: Record<OrganizerChange["kind"], string> = {
  appoint: "organizer appointed",
  dismiss: "organizer dismissed",
  leave: "organizers left",
};

// «Снять» без права администратора или «Снять» себя — поддельное или старое
// нажатие: отказ до Meetups. Снимает только администратор (ADR-076,
// дополнение 2026-11-13 к п. 6), а себе на экране стоит «Выйти».
async function refuseDismiss(
  ctx: UpdateContext,
  view: OrganizersView,
  person: Person,
  token: string,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  await showRefusal(
    ctx,
    view.administrator ? organizersForbiddenText : dismissForbiddenText,
    withNav(new InlineKeyboard(), toOrganizers(token)),
  );
  return organizersForbiddenOutcome(person, view.meetup.id, useCase);
}

async function renderOrganizersResult(
  ctx: UpdateContext,
  runtime: BotRuntime,
  result: ExecuteResult,
  change: OrganizerChange,
  token: string,
  cancelled: boolean,
): Promise<void> {
  if (result.kind === "organizers-changed") {
    await showScreen(
      ctx,
      organizersOutcomeScreen(
        organizersChangedText(
          result.change,
          result.changed,
          result.meetup.organizers.length === 0,
        ),
        meetupTitleLabel(result.meetup.title),
        result.change === "leave" ? toCard(token) : toOrganizers(token),
      ),
    );
    return;
  }
  if (result.kind === "conflict") {
    await showScreen(
      ctx,
      organizersOutcomeScreen(
        organizersConflictText,
        meetupTitleLabel(result.meetup.title),
        toOrganizers(token),
      ),
    );
    return;
  }
  if (result.kind === "meetup-not-found") {
    await renderMeetupCard(ctx, result, true, runtime.presentation ?? "rich");
    return;
  }
  const exit =
    change.kind === "leave"
      ? exitToCard(token)
      : withNav(new InlineKeyboard(), toOrganizers(token));
  if (result.kind === "dependency-rejected" && result.reason === "forbidden") {
    await showRefusal(ctx, organizersForbiddenText, exit);
    return;
  }
  // FAILED_PRECONDITION у команд состава (integration.md): у назначения —
  // отменённая сходка или право назначаемого, у выхода — «последний в
  // составе». У снятия его нет: снимает администратор, ему можно и последнего.
  if (
    change.kind !== "dismiss" &&
    result.kind === "dependency-rejected" &&
    result.reason === "invalid" &&
    result.precondition === true
  ) {
    await showRefusal(
      ctx,
      change.kind === "appoint"
        ? cancelled
          ? appointCancelledText
          : appointPreconditionText
        : lastOrganizerText,
      exit,
    );
    return;
  }
  await showRefusal(
    ctx,
    result.kind === "dependency-rejected" && result.reason === "invalid"
      ? invalidMeetupText(result)
      : unavailableText,
    exit,
  );
}

function organizersForbiddenOutcome(
  person: Person,
  meetupId: string,
  useCase: ProductUseCase,
): BoundaryOutcome {
  return organizersRejectedOutcome(
    person,
    meetupId,
    useCase,
    "authorization",
    "organizers_action_forbidden",
  );
}

function organizersRejectedOutcome(
  person: Person,
  meetupId: string,
  useCase: ProductUseCase,
  category: "authorization" | "invariant",
  error: string,
): BoundaryOutcome {
  return {
    level: "warn",
    message: "meetup organizers rejected",
    result: "error",
    use_case: useCase,
    meetup_id: meetupId,
    identity_id: person.identityId,
    error_category: category,
    error,
  };
}

type AttendeesAction = Extract<
  CallbackAction,
  {
    kind:
      | "meetup-attendees"
      | "decline-own-attendance"
      | "decline-claimed-attendance"
      | "attendance-claim-page"
      | "return-own-attendance"
      | "meetup-attendees-manage"
      | "meetup-attendees-remove"
      | "ask-attendee-search"
      | "ask-attendee-username"
      | "add-attendee-bound"
      | "remove-attendee-bound"
      | "remove-attendee-unbound";
  }
>;

const attendeesActionKinds: readonly AttendeesAction["kind"][] = [
  "meetup-attendees",
  "decline-own-attendance",
  "decline-claimed-attendance",
  "attendance-claim-page",
  "return-own-attendance",
  "meetup-attendees-manage",
  "meetup-attendees-remove",
  "ask-attendee-search",
  "ask-attendee-username",
  "add-attendee-bound",
  "remove-attendee-bound",
  "remove-attendee-unbound",
];

function isAttendeesAction(action: {
  kind: string;
}): action is AttendeesAction {
  return (attendeesActionKinds as readonly string[]).includes(action.kind);
}

// Возврат с экрана привязки: его кнопка перехода несёт «‹ <имя>» и данные
// цели (меню или исходная deep link). Без разметки в нажатии — меню.
function claimContinueParent(ctx: UpdateContext): Parent {
  const parsed = CallbackKeyboardSchema.safeParse(ctx.callbackQuery?.message);
  if (parsed.success) {
    const last = parsed.data.reply_markup.inline_keyboard.at(-1);
    if (last !== undefined && last.length === 1) {
      const button = last[0];
      if (
        button !== undefined &&
        button.callback_data !== undefined &&
        button.text.startsWith("‹ ") &&
        button.text.length > 2
      ) {
        return { name: button.text.slice(2), data: button.callback_data };
      }
    }
  }
  return toMenu;
}

// Листание экрана привязки (PER-963): список сходок и переход страницы лежат
// в памяти процесса на сообщение; пропавший после рестарта экран честно
// отвечает кадром устаревшего экрана.
async function openAttendanceClaimPage(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  page: number,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  const record = currentAttendanceClaimRecord(ctx);
  if (record === undefined) {
    await showRefusal(ctx, attendanceClaimOutdatedText, exitToMeetups());
    return {
      level: "warn",
      message: "attendance claim screen outdated",
      result: "error",
      use_case: useCase,
      identity_id: person.identityId,
      error_category: "invariant",
      error: "attendance_claim_screen_outdated",
    };
  }
  const shown = await showAttendanceClaimRecordPage(
    ctx,
    runtime,
    person,
    record,
    page,
    useCase,
  );
  if (shown === "empty") {
    await showScreen(
      ctx,
      attendeesOutcomeScreen({
        outcome: attendanceClaimEmptyText,
        parent: record.continueTo,
      }),
    );
  }
  return {
    level: "info",
    message: "attendance claims page shown",
    result: "ok",
    use_case: useCase,
    identity_id: person.identityId,
  };
}

// Экран привязки, открытый до рестарта или вытеснения из памяти, теряет
// список страниц, но его сообщение ещё несёт кнопки текущей страницы: по ним
// список восстанавливается, чтобы отказ от одной сходки не терял остальные.
// Нечитаемая сходка — не то же самое, что исчезнувшая: её сбой отличает
// последующее решение о «Я не был» от устаревшей кнопки.
type RestoredAttendanceClaimEntry =
  | { kind: "item"; meetupId: string; title: string }
  | { kind: "unreadable"; meetupId: string };

async function restoreAttendanceClaimRecord(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  useCase: ProductUseCase,
): Promise<RestoredAttendanceClaimEntry[]> {
  const parsed = CallbackKeyboardSchema.safeParse(ctx.callbackQuery?.message);
  if (!parsed.success) return [];
  const tokens: string[] = [];
  for (const row of parsed.data.reply_markup.inline_keyboard) {
    for (const button of row) {
      if (button.callback_data === undefined) continue;
      const action = parseCallback(button.callback_data);
      if (
        action.kind === "decline-claimed-attendance" &&
        !tokens.includes(action.token)
      ) {
        tokens.push(action.token);
      }
    }
  }
  if (tokens.length === 0) return [];
  const failures: { reason: string; error: string }[] = [];
  const loaded = await Promise.all(
    tokens.map(
      async (token): Promise<RestoredAttendanceClaimEntry | undefined> => {
        const meetupId = tokenToUuid(token);
        const result = await runtime.dispatcher.execute({
          identity: person,
          intent: "read-meetup",
          meetupId,
          ...rpcCall(ctx, useCase),
        });
        if (result.kind === "meetup-card") {
          if (
            result.meetup.visibility !== "visible" ||
            result.meetup.lifecycle === "cancelled"
          ) {
            return undefined;
          }
          return { kind: "item", meetupId, title: result.meetup.title };
        }
        if (
          result.kind === "meetup-not-found" ||
          (result.kind === "rejected" &&
            result.reason === "meetups-not-configured")
        ) {
          return undefined;
        }
        if (result.kind === "dependency-rejected") {
          failures.push({
            reason: result.reason,
            error:
              result.reason === "invalid"
                ? errorText(result.cause)
                : result.reason,
          });
        } else {
          failures.push({
            reason: "unavailable",
            error: result.kind === "rejected" ? result.reason : result.kind,
          });
        }
        return { kind: "unreadable", meetupId };
      },
    ),
  );
  const entries = loaded.filter(
    (entry): entry is RestoredAttendanceClaimEntry => entry !== undefined,
  );
  const firstFailure = failures[0];
  if (firstFailure !== undefined) {
    logAttendanceClaimWarning(
      runtime,
      "attendance claim revalidation skipped",
      {
        useCase,
        person,
        outcome: entries.some((entry) => entry.kind === "item")
          ? "partial"
          : "unreadable",
        category: dependencyCategory(firstFailure.reason),
        error: firstFailure.error,
      },
    );
  }
  return entries;
}

// «Я не был» на экране «Тебя отметили на N сходках» (ADR-088, пп. 5–6;
// решение D-2; PER-963). Повтор при уже стоящей отметке у Meetups —
// идемпотентный OK, поэтому до команды читаем состояние смотрящего: не
// `attending` (или сходки уже нет в списке экрана) значит, что кнопка
// устарела или нажата повторно, и человек видит честный кадр «Тебя уже нет
// в составе» вместо ложного успеха. Список остальных сходок этой страницы
// при этом не теряется: он в памяти экрана или восстанавливается по кнопкам
// сообщения и перерисовывается без устаревшей строки.
async function declineClaimedAttendance(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  action: Extract<AttendeesAction, { kind: "decline-claimed-attendance" }>,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  const meetupId = tokenToUuid(action.token);
  let record = currentAttendanceClaimRecord(ctx);
  const restoredEntries =
    record === undefined
      ? await restoreAttendanceClaimRecord(ctx, runtime, person, useCase)
      : undefined;
  const continueTo = record?.continueTo ?? claimContinueParent(ctx);
  const pressedRestoreFailed =
    restoredEntries?.some(
      (entry) => entry.kind === "unreadable" && entry.meetupId === meetupId,
    ) ?? false;
  const before = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-meetup-attendees",
    meetupId,
    ...rpcCall(ctx, useCase),
  });
  const wasAttending =
    before.kind === "meetup-attendees"
      ? before.attendees.viewerState === "attending"
      : undefined;
  if (record === undefined && restoredEntries !== undefined) {
    const items: AttendanceClaimEntry[] = [];
    for (const entry of restoredEntries) {
      if (entry.kind === "item") {
        items.push({ meetupId: entry.meetupId, title: entry.title });
        continue;
      }
      // Сбой чтения при восстановлении — не отсутствие строки: сходку,
      // которую сейчас видно в составе, оставляем кнопкой для повтора.
      if (
        entry.meetupId === meetupId &&
        wasAttending === true &&
        before.kind === "meetup-attendees" &&
        before.meetup !== undefined &&
        before.meetup.visibility === "visible" &&
        before.meetup.lifecycle !== "cancelled"
      ) {
        items.push({ meetupId, title: before.meetup.title });
      }
    }
    if (items.length > 0) {
      record = {
        items,
        continueTo,
        page: 0,
        ackedTokens: new Set(),
      };
      rememberAttendanceClaimScreen(ctx, attendanceClaimScreenKey(ctx), record);
    }
  }
  const recordItem = record?.items.find((item) => item.meetupId === meetupId);
  const pressedInRecord =
    record === undefined
      ? undefined
      : recordItem !== undefined
        ? true
        : pressedRestoreFailed
          ? undefined
          : false;
  const pressedTitle =
    recordItem?.title ??
    (before.kind === "meetup-attendees" ? before.meetup?.title : undefined);
  const shortTitle =
    pressedTitle === undefined
      ? undefined
      : attendanceClaimTitleLabel(pressedTitle);
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "decline-own-attendance",
    meetupId,
    ...rpcCall(ctx, useCase),
  });
  const ok = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: useCase,
    meetup_id: meetupId,
    identity_id: person.identityId,
  });
  const rejected = (
    message: string,
    category: "visibility" | "invariant",
    error: string,
  ): BoundaryOutcome => {
    countFailure(category);
    return {
      level: "warn",
      message,
      result: "error",
      use_case: useCase,
      meetup_id: meetupId,
      identity_id: person.identityId,
      error_category: category,
      error,
    };
  };
  const leaveRecord = () => {
    if (record === undefined) return;
    record.items = record.items.filter((item) => item.meetupId !== meetupId);
  };
  const showRecordOrOutcome = async (
    note: string,
    outcome: string,
    subject?: string,
  ): Promise<void> => {
    if (record !== undefined) {
      leaveRecord();
      const shown = await showAttendanceClaimRecordPage(
        ctx,
        runtime,
        person,
        record,
        record.page,
        useCase,
        note,
      );
      if (shown === "shown") return;
    }
    await showScreen(
      ctx,
      attendeesOutcomeScreen({
        outcome,
        ...(subject === undefined ? {} : { subject }),
        parent: continueTo,
      }),
    );
  };
  if (result.kind === "meetup-attendees") {
    if (wasAttending === false || pressedInRecord === false) {
      await showRecordOrOutcome(declineStaleText, declineStaleText, shortTitle);
      return ok("claimed attendance already declined");
    }
    await showRecordOrOutcome(
      shortTitle === undefined
        ? "Ты отметил «Я не был» на этой сходке."
        : `Ты отметил «Я не был» на сходке «${shortTitle}».`,
      "Ты отметил «Я не был» на этой сходке.",
      shortTitle,
    );
    return ok("claimed attendance declined");
  }
  if (result.kind === "meetup-not-found") {
    await showRecordOrOutcome(
      attendanceClaimMeetupGoneText,
      attendanceClaimMeetupGoneText,
      shortTitle,
    );
    return rejected(
      "claimed attendance meetup gone",
      "visibility",
      "meetup_not_visible",
    );
  }
  if (
    result.kind === "dependency-rejected" &&
    result.reason === "invalid" &&
    result.precondition === true
  ) {
    await showRecordOrOutcome(declineStaleText, declineStaleText, shortTitle);
    return rejected(
      "claimed attendance already gone",
      "invariant",
      "attendance_claim_precondition",
    );
  }
  if (record !== undefined) {
    // Сбой команды не прячет подтверждённый список: человек видит его с
    // заметкой и может повторить нажатие той же кнопкой. Строки страницы
    // перепроверяются, чтобы скрытая сходка не вернулась на экран.
    const shown = await showAttendanceClaimRecordPage(
      ctx,
      runtime,
      person,
      record,
      record.page,
      useCase,
      attendanceClaimDeclineFailedText,
      true,
      false,
    );
    if (shown === "shown") {
      return screenBoundary(result, {
        ok: ["meetup-attendees"],
        okMessage: "claimed attendance declined",
        rejectedMessage: "claimed attendance rejected",
        useCase,
        meetupId,
      });
    }
  }
  await showRefusal(
    ctx,
    unavailableText,
    withNav(
      new InlineKeyboard().text(
        retryLabel,
        declineClaimedAttendanceData(action.token),
      ),
      toMeetups,
    ),
  );
  return screenBoundary(result, {
    ok: ["meetup-attendees"],
    okMessage: "claimed attendance declined",
    rejectedMessage: "claimed attendance rejected",
    useCase,
    meetupId,
  });
}

// Состав пришедших на сходку (ADR-088, пп. 2–5; решения D-2 и D-4 эпика
// PER-898; PER-962). Батч текущих ников у Identity вызывается только при
// отрисовке экрана «Пришедшие» и деградирует без падения. Правки проверяют
// отношение к сходке до мутации в Meetups; окончательно право решает Meetups.
async function handleAttendeesAction(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: AttendeesAction,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  if (action.kind === "attendance-claim-page") {
    return openAttendanceClaimPage(ctx, runtime, person, action.page, useCase);
  }
  const meetupId = tokenToUuid(action.token);
  const ok = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: useCase,
    meetup_id: meetupId,
    identity_id: person.identityId,
  });

  if (action.kind === "decline-claimed-attendance") {
    return declineClaimedAttendance(ctx, runtime, person, action, useCase);
  }

  if (action.kind === "meetup-attendees") {
    const current = await runtime.dispatcher.execute({
      identity: person,
      intent: "view-meetup-attendees",
      meetupId,
      ...rpcCall(ctx, useCase),
    });
    if (current.kind !== "meetup-attendees" || current.meetup === undefined) {
      await renderAttendeesFailure(
        ctx,
        runtime,
        current,
        action.token,
        toCard(action.token),
      );
      return screenBoundary(current, {
        ok: ["meetup-attendees"],
        okMessage: "meetup attendees sent",
        rejectedMessage: "meetup attendees rejected",
        useCase,
        meetupId,
      });
    }
    const resolved = await resolveAttendeeUsernames(
      ctx,
      runtime,
      person,
      meetupId,
      current.attendees,
      useCase,
    );
    await showScreen(
      ctx,
      attendeesScreen({
        meetup: current.meetup,
        attendees: current.attendees,
        viewerId: person.identityId,
        usernames: resolved.usernames,
        identityDegraded: resolved.identityDegraded,
        requestedPage: action.page,
      }),
    );
    return ok("meetup attendees sent");
  }

  if (
    action.kind === "decline-own-attendance" ||
    action.kind === "return-own-attendance"
  ) {
    const result = await runtime.dispatcher.execute({
      identity: person,
      intent: action.kind,
      meetupId,
      ...rpcCall(ctx, useCase),
    });
    if (result.kind === "meetup-attendees") {
      if (result.meetup === undefined) {
        // Сама запись в Meetups прошла, не ответило только дочитывание сходки:
        // показываем честный исход вместо ошибки.
        await showScreen(
          ctx,
          attendeesOutcomeScreen({
            outcome:
              action.kind === "decline-own-attendance"
                ? "Ты убран из состава. Открой список, чтобы увидеть актуальный состав."
                : "Ты снова в составе. Открой список, чтобы увидеть актуальный состав.",
            parent: toAttendees(action.token),
          }),
        );
      } else {
        const resolved = await resolveAttendeeUsernames(
          ctx,
          runtime,
          person,
          meetupId,
          result.attendees,
          useCase,
        );
        await showScreen(
          ctx,
          attendeesScreen({
            meetup: result.meetup,
            attendees: result.attendees,
            viewerId: person.identityId,
            usernames: resolved.usernames,
            identityDegraded: resolved.identityDegraded,
            requestedPage: 0,
          }),
        );
      }
      return ok(
        action.kind === "decline-own-attendance"
          ? "own attendance declined"
          : "own attendance returned",
      );
    }
    if (
      result.kind === "dependency-rejected" &&
      result.reason === "invalid" &&
      result.precondition === true
    ) {
      if (action.kind === "decline-own-attendance") {
        // Решение D-2 (Вариант А): если человека уже нет ни в составе, ни в
        // отметках отказа, Meetups отвечает FAILED_PRECONDITION без создания
        // отметки, а бот обновляет экран явным кадром устаревшей кнопки.
        await showScreen(
          ctx,
          attendeesOutcomeScreen({
            outcome: declineStaleText,
            parent: toAttendees(action.token),
          }),
        );
      } else {
        const lifecycle = await readMeetupLifecycle(
          runtime,
          person,
          meetupId,
          ctx,
          useCase,
        );
        await showScreen(
          ctx,
          attendeesOutcomeScreen({
            outcome:
              lifecycle === "cancelled"
                ? returnCancelledText
                : lifecycle === undefined
                  ? attendeesPreconditionUnknownText
                  : returnUnavailableText,
            parent: toAttendees(action.token),
          }),
        );
      }
      return screenBoundary(result, {
        ok: ["meetup-attendees"],
        okMessage: "own attendance updated",
        rejectedMessage: "own attendance rejected",
        useCase,
        meetupId,
      });
    }
    await renderAttendeesFailure(
      ctx,
      runtime,
      result,
      action.token,
      toAttendees(action.token),
    );
    return screenBoundary(result, {
      ok: ["meetup-attendees"],
      okMessage: "own attendance updated",
      rejectedMessage: "own attendance rejected",
      useCase,
      meetupId,
    });
  }

  // Все остальные действия домена `at` — правка состава из «Управления»:
  // перед показом, вопросом или мутацией проверяем отношение смотрящего к
  // этой сходке, чтобы поддельное нажатие по чужой сходке получило отказ.
  const current = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-meetup-attendees",
    meetupId,
    ...rpcCall(ctx, useCase),
  });
  if (current.kind !== "meetup-attendees" || current.meetup === undefined) {
    await renderAttendeesFailure(
      ctx,
      runtime,
      current,
      action.token,
      toMeetupManage(action.token),
    );
    return screenBoundary(current, {
      ok: ["meetup-attendees"],
      okMessage: "meetup attendees manage opened",
      rejectedMessage: "meetup attendees manage rejected",
      useCase,
      meetupId,
    });
  }
  if (!meetupViewer(person, current.meetup).manages) {
    await showRefusal(ctx, organizersForbiddenText, exitToCard(action.token));
    return organizersForbiddenOutcome(person, meetupId, useCase);
  }

  switch (action.kind) {
    case "meetup-attendees-manage": {
      const resolved = await resolveAttendeeUsernames(
        ctx,
        runtime,
        person,
        meetupId,
        current.attendees,
        useCase,
      );
      await showScreen(
        ctx,
        attendeesManageScreen({
          meetup: current.meetup,
          attendees: current.attendees,
          viewerId: person.identityId,
          usernames: resolved.usernames,
          identityDegraded: resolved.identityDegraded,
          requestedPage: action.page,
        }),
      );
      return ok("meetup attendees manage sent");
    }
    case "meetup-attendees-remove": {
      const resolved = await resolveAttendeeUsernames(
        ctx,
        runtime,
        person,
        meetupId,
        current.attendees,
        useCase,
      );
      await showScreen(
        ctx,
        attendeesRemoveScreen({
          meetup: current.meetup,
          attendees: current.attendees,
          viewerId: person.identityId,
          usernames: resolved.usernames,
          identityDegraded: resolved.identityDegraded,
          requestedPage: action.page,
        }),
      );
      return ok("meetup attendees remove sent");
    }
    case "ask-attendee-search":
    case "ask-attendee-username": {
      if (current.meetup.lifecycle === "cancelled") {
        await showScreen(
          ctx,
          attendeesOutcomeScreen({
            outcome: attendeesCancelledAddText,
            subject: meetupTitleLabel(current.meetup.title),
            parent: toAttendeesManage(action.token),
          }),
        );
        return organizersRejectedOutcome(
          person,
          meetupId,
          useCase,
          "invariant",
          "meetup_cancelled",
        );
      }
      await askQuestion(
        ctx,
        questions,
        {
          kind:
            action.kind === "ask-attendee-search"
              ? "attendee-search"
              : "attendee-username",
          meetupId,
          telegramUserId: ctx.from?.id ?? 0,
        },
        action.kind === "ask-attendee-search"
          ? attendeeSearchPrompt
          : attendeeUsernamePrompt,
      );
      return ok(
        action.kind === "ask-attendee-search"
          ? "attendee search requested"
          : "attendee username requested",
      );
    }
    case "add-attendee-bound": {
      if (current.meetup.lifecycle === "cancelled") {
        await showScreen(
          ctx,
          attendeesOutcomeScreen({
            outcome: attendeesCancelledAddText,
            subject: meetupTitleLabel(current.meetup.title),
            parent: toAttendeesManage(action.token),
          }),
        );
        return organizersRejectedOutcome(
          person,
          meetupId,
          useCase,
          "invariant",
          "meetup_cancelled",
        );
      }
      const targetId = tokenToUuid(action.person);
      const clickedUsername = clickedAttendeeUsername(
        ctx,
        ctx.callbackQuery?.data ?? "",
      );
      if (clickedUsername === undefined) {
        // Без ника на нажатой кнопке (например, устаревший «Повторить» или
        // поддельная кнопка) нельзя проверить актуальность профиля и ник для
        // очистки дубля: просим повторить поиск.
        await showScreen(
          ctx,
          attendeesOutcomeScreen({
            outcome: attendeeSearchStaleText,
            subject: meetupTitleLabel(current.meetup.title),
            parent: toAttendeesManage(action.token),
            action: {
              label: "Искать снова",
              data: askAttendeeSearchData(action.token),
            },
          }),
        );
        return ok("attendee search selection stale");
      }
      // Перепроверяем выбранного кандидата в Identity прямо перед записью в
      // Meetups: с момента поиска участник мог сменить ник, выйти из
      // сообщества или быть заблокирован.
      const verified =
        runtime.identity.resolveAttendeeByUsername === undefined
          ? {
              kind: "unavailable" as const,
              cause: new Error("attendee username lookup is not configured"),
            }
          : await runtime.identity.resolveAttendeeByUsername(
              person,
              clickedUsername,
              rpcCall(ctx, useCase),
            );
      if (verified.kind === "unavailable" || verified.kind === "invalid") {
        await showScreen(
          ctx,
          attendeesOutcomeScreen({
            outcome: attendeeUsernameFailedText,
            subject: `@${clickedUsername}`,
            parent: toAttendeesManage(action.token),
            action: {
              label: "Искать снова",
              data: askAttendeeSearchData(action.token),
            },
          }),
        );
        return {
          level: "error",
          message: "attendee search revalidation failed",
          result: "error",
          use_case: useCase,
          identity_id: person.identityId,
          meetup_id: meetupId,
          error_category:
            verified.kind === "invalid"
              ? "invariant"
              : "dependency_unavailable",
          error:
            verified.kind === "invalid"
              ? "identity_rejected_request"
              : errorText(verified.cause),
        };
      }
      if (verified.kind === "forbidden") {
        await showRefusal(
          ctx,
          organizersForbiddenText,
          exitToCard(action.token),
        );
        return organizersForbiddenOutcome(person, meetupId, useCase);
      }
      if (
        verified.kind === "username-unresolved" ||
        verified.kind === "not-member" ||
        verified.kind === "blocked"
      ) {
        await showScreen(
          ctx,
          attendeesOutcomeScreen({
            outcome: attendeeUsernameRefusalText(verified),
            subject: `@${clickedUsername}`,
            parent: toAttendeesManage(action.token),
            action: {
              label: "Искать снова",
              data: askAttendeeSearchData(action.token),
            },
          }),
        );
        return ok("attendee search selection refused");
      }
      if (verified.kind !== "bound" || verified.identityId !== targetId) {
        await showScreen(
          ctx,
          attendeesOutcomeScreen({
            outcome: attendeeSearchStaleText,
            subject: `@${clickedUsername}`,
            parent: toAttendeesManage(action.token),
            action: {
              label: "Искать снова",
              data: askAttendeeSearchData(action.token),
            },
          }),
        );
        return ok("attendee search selection stale");
      }
      const added = await runtime.dispatcher.execute({
        identity: person,
        intent: "add-meetup-attendee",
        meetupId,
        target: {
          kind: "bound",
          identityId: verified.identityId,
          currentNormalizedUsername: verified.normalizedUsername,
        },
        ...rpcCall(ctx, useCase),
      });
      if (added.kind === "meetup-attendees") {
        const resolved = await resolveAttendeeUsernames(
          ctx,
          runtime,
          person,
          meetupId,
          added.attendees,
          useCase,
        );
        await showScreen(
          ctx,
          attendeesManageScreen({
            meetup: added.meetup ?? current.meetup,
            attendees: added.attendees,
            viewerId: person.identityId,
            usernames: resolved.usernames,
            identityDegraded: resolved.identityDegraded,
            requestedPage: 0,
          }),
        );
        return ok("attendee added from search");
      }
      if (
        added.kind === "dependency-rejected" &&
        added.reason === "invalid" &&
        added.precondition === true
      ) {
        const lifecycle = await readMeetupLifecycle(
          runtime,
          person,
          meetupId,
          ctx,
          useCase,
        );
        await showScreen(
          ctx,
          attendeesOutcomeScreen({
            outcome:
              lifecycle === "cancelled"
                ? attendeesCancelledAddText
                : lifecycle === undefined
                  ? attendeesPreconditionUnknownText
                  : attendeeDeclinedBySelfText,
            subject: meetupTitleLabel(current.meetup.title),
            parent: toAttendeesManage(action.token),
          }),
        );
        return screenBoundary(added, {
          ok: ["meetup-attendees"],
          okMessage: "attendee added from search",
          rejectedMessage: "attendee add rejected",
          useCase,
          meetupId,
        });
      }
      await renderAttendeesFailure(
        ctx,
        runtime,
        added,
        action.token,
        toAttendeesManage(action.token),
      );
      return screenBoundary(added, {
        ok: ["meetup-attendees"],
        okMessage: "attendee added from search",
        rejectedMessage: "attendee add rejected",
        useCase,
        meetupId,
      });
    }
    case "remove-attendee-bound":
    case "remove-attendee-unbound": {
      const removed = await runtime.dispatcher.execute({
        identity: person,
        intent: "remove-meetup-attendee",
        meetupId,
        target:
          action.kind === "remove-attendee-bound"
            ? { kind: "bound", identityId: tokenToUuid(action.person) }
            : { kind: "unbound", normalizedUsername: action.username },
        ...rpcCall(ctx, useCase),
      });
      if (removed.kind === "meetup-attendees") {
        const resolved = await resolveAttendeeUsernames(
          ctx,
          runtime,
          person,
          meetupId,
          removed.attendees,
          useCase,
        );
        await showScreen(
          ctx,
          attendeesManageScreen({
            meetup: removed.meetup ?? current.meetup,
            attendees: removed.attendees,
            viewerId: person.identityId,
            usernames: resolved.usernames,
            identityDegraded: resolved.identityDegraded,
            requestedPage: action.page ?? 0,
          }),
        );
        return ok("attendee removed");
      }
      await renderAttendeesFailure(
        ctx,
        runtime,
        removed,
        action.token,
        toAttendeesManage(action.token),
      );
      return screenBoundary(removed, {
        ok: ["meetup-attendees"],
        okMessage: "attendee removed",
        rejectedMessage: "attendee remove rejected",
        useCase,
        meetupId,
      });
    }
    default: {
      const _exhaustive: never = action;
      return unexpectedOutcome(
        `unhandled attendees action ${_exhaustive}`,
        undefined,
        useCase,
      );
    }
  }
}

async function readMeetupLifecycle(
  runtime: BotRuntime,
  person: Person,
  meetupId: string,
  ctx: UpdateContext,
  useCase: ProductUseCase,
): Promise<MeetupSnapshot["lifecycle"] | undefined> {
  const current = await runtime.dispatcher.execute({
    identity: person,
    intent: "read-meetup",
    meetupId,
    ...rpcCall(ctx, useCase),
  });
  return current.kind === "meetup-card" ? current.meetup.lifecycle : undefined;
}

async function resolveAttendeeUsernames(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  meetupId: string,
  attendees: MeetupAttendeesSnapshot,
  useCase: ProductUseCase,
): Promise<{
  usernames: ReadonlyMap<string, string | undefined>;
  identityDegraded: boolean;
}> {
  const otherIds = attendees.identityIds.filter(
    (id) => id !== person.identityId,
  );
  if (otherIds.length === 0) {
    return { usernames: new Map(), identityDegraded: false };
  }
  if (runtime.identity.resolveMeetupAttendeeUsernames === undefined) {
    return { usernames: new Map(), identityDegraded: true };
  }
  const result = await runtime.identity.resolveMeetupAttendeeUsernames(
    person,
    { meetupId, identityIds: otherIds },
    rpcCall(ctx, useCase),
  );
  if (result.kind === "ok") {
    const usernames = new Map<string, string | undefined>();
    for (const entry of result.attendees) {
      usernames.set(entry.identityId, entry.telegramUsername);
    }
    const incomplete = otherIds.some((id) => !usernames.has(id));
    if (incomplete) {
      runtime.logger.warn("meetup attendee usernames incomplete", {
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
        outcome: "incomplete",
      });
    }
    return { usernames, identityDegraded: incomplete };
  }
  runtime.logger.warn("meetup attendee usernames degraded", {
    use_case: useCase,
    meetup_id: meetupId,
    identity_id: person.identityId,
    outcome: result.kind,
    ...(result.kind === "unavailable" || result.kind === "rejected"
      ? { error: errorText(result.cause) }
      : {}),
  });
  return { usernames: new Map(), identityDegraded: true };
}

// Ник выбранного из поиска участника берётся из текста нажатой кнопки `@nick`,
// чтобы без состояния в памяти передать `current_normalized_username` в Meetups
// и атомарно закрыть дублирующую непривязанную строку (ADR-088, п. 3).
function clickedAttendeeUsername(
  ctx: UpdateContext,
  callbackData: string,
): string | undefined {
  if (callbackData === "") return undefined;
  const parsed = CallbackKeyboardSchema.safeParse(ctx.callbackQuery?.message);
  if (!parsed.success) return undefined;
  for (const row of parsed.data.reply_markup.inline_keyboard) {
    for (const button of row) {
      if (button.callback_data !== callbackData) continue;
      if (!button.text.startsWith("@")) return undefined;
      const normalized = button.text.slice(1).toLowerCase();
      return normalizedUsernamePattern.test(normalized)
        ? normalized
        : undefined;
    }
  }
  return undefined;
}

async function renderAttendeesFailure(
  ctx: UpdateContext,
  runtime: BotRuntime,
  result: ExecuteResult,
  token: string,
  parent: Parent,
): Promise<void> {
  if (result.kind === "meetup-not-found") {
    await renderMeetupCard(ctx, result, true, runtime.presentation ?? "rich");
    return;
  }
  if (result.kind === "dependency-rejected" && result.reason === "forbidden") {
    await showRefusal(ctx, organizersForbiddenText, exitToCard(token));
    return;
  }
  await showRefusal(
    ctx,
    result.kind === "dependency-rejected" && result.reason === "invalid"
      ? invalidMeetupText(result)
      : unavailableText,
    withNav(new InlineKeyboard(), parent),
  );
}

function meetupForbiddenOutcome(
  person: Person,
  meetupId: string,
  useCase: ProductUseCase,
): BoundaryOutcome {
  return {
    level: "warn",
    message: "meetup management rejected",
    result: "error",
    use_case: useCase,
    meetup_id: meetupId,
    identity_id: person.identityId,
    error_category: "authorization",
    error: "meetup_action_forbidden",
  };
}

function materialForbiddenOutcome(
  person: Person,
  meetupId: string,
): BoundaryOutcome {
  return {
    level: "warn",
    message: "material management rejected",
    result: "error",
    use_case: "update_meetup",
    meetup_id: meetupId,
    identity_id: person.identityId,
    error_category: "authorization",
    error: "material_action_forbidden",
  };
}

// Право, без которого вопрос о тексте рассылки не задаётся: сообществу пишет
// только администратор, подписчикам сходки — и организатор (ADR-076, п. 5).
// Сходку решает отношение по снимку, а окончательно — Notifications у Meetups.
function mayBroadcast(audience: BroadcastAudience, person: Person): boolean {
  return audience.kind === "community"
    ? canManageMeetups(person)
    : canOrganizeMeetups(person);
}

// Кадры рассылки. Число — сколько человек получит сообщение сейчас. Пока
// предпросмотр его не назвал, кадра отправки нет: `BroadcastAccepted`
// подтверждает приём, а не доставку.
const broadcastForbiddenText: Record<BroadcastAudience["kind"], string> = {
  meetup: "Писать подписчикам может только организатор сходки.",
  community: "Объявления сообществу доступны администратору.",
};
const broadcastBodyRetryText: Record<
  Exclude<ReturnType<typeof checkBroadcastBody>["kind"], "ok">,
  string
> = {
  empty: "Нужен текст сообщения. Пришли его ответом на это сообщение.",
  "too-long": `Текст длиннее ${broadcastBodyLimit} символов, а столько Telegram одним сообщением не отправит. Сократи его и пришли ответом на это сообщение.`,
  nul: "В тексте есть символ, который нельзя отправить. Пришли текст заново ответом на это сообщение.",
};
const communityBroadcastPrompt =
  "Что написать сообществу? Пришли текст объявления ответом на это сообщение. До отправки я покажу, как он выглядит, и спрошу подтверждение.";
const broadcastIrreversibleText =
  "Отменить отправку будет нельзя: отозвать сообщение у получателей невозможно.";

function meetupBroadcastPrompt(title: string): string {
  return `Что написать подписчикам сходки «${meetupTitleLabel(title)}»? Пришли текст ответом на это сообщение. До отправки я покажу, как он выглядит, и спрошу подтверждение.`;
}

function broadcastExit(
  audience: BroadcastAudience,
  keyboard = new InlineKeyboard(),
): InlineKeyboard {
  return withNav(
    keyboard,
    audience.kind === "meetup"
      ? toMeetupManage(uuidToToken(audience.meetupId))
      : toManage,
  );
}

function broadcastForbiddenOutcome(
  person: Person,
  meetupId: string | undefined,
): BoundaryOutcome {
  return {
    level: "warn",
    message: "broadcast rejected",
    result: "error",
    use_case: "send_broadcast",
    ...(meetupId === undefined ? {} : { meetup_id: meetupId }),
    identity_id: person.identityId,
    error_category: "authorization",
    error: "broadcast_forbidden",
  };
}

function broadcastCountLine(recipientCount: number): string {
  return recipientCount === 0
    ? "Сообщение никто не получит."
    : `Его получит ${plural(recipientCount, ["человек", "человека", "человек"])}.`;
}

function previewFailureText(
  result: ExecuteResult,
  audience: BroadcastAudience,
): string {
  if (result.kind === "dependency-rejected" && result.reason === "forbidden") {
    return `${broadcastForbiddenText[audience.kind]} Ничего не отправлено.`;
  }
  if (result.kind === "dependency-rejected" && result.reason === "invalid") {
    return "Сообщение не принято. Ничего не отправлено.";
  }
  if (
    result.kind === "dependency-rejected" &&
    (result.reason === "timeout" || result.reason === "unavailable")
  ) {
    return "Не получилось узнать, сколько человек получит сообщение. Это на моей стороне. Ничего не отправлено.\n\nПришли текст ещё раз ответом на вопрос.";
  }
  return "Не получилось узнать, сколько человек получит сообщение. Это на моей стороне. Ничего не отправлено.";
}

// Предпросмотр — сам текст отдельным сообщением, без заголовка и разметки:
// ровно тот текст автора, что уйдёт получателям (заголовок и кнопки канал
// добавит при доставке), и ровно то, что кнопка подтверждения потом прочтёт
// обратно. Кадр подтверждения отвечает на него и несёт ключ рассылки.
async function sendBroadcastConfirmation(
  ctx: UpdateContext,
  audience: BroadcastAudience,
  body: string,
  meetupTitle: string | undefined,
  recipientCount: number,
): Promise<void> {
  const preview = await ctx.reply(body);
  const broadcastToken = uuidToToken(createUuidV7());
  const confirm =
    audience.kind === "meetup"
      ? `v1:bc:ms:${uuidToToken(audience.meetupId)}:${broadcastToken}`
      : `v1:bc:cs:${broadcastToken}`;
  const recipients =
    audience.kind === "meetup"
      ? `Выше — текст для подписчиков сходки «${meetupTitleLabel(meetupTitle ?? "")}». Его получат те из них, у кого включены сообщения организатора.`
      : "Выше — текст объявления. Его получат участники сообщества, у которых включены объявления.";
  const question =
    audience.kind === "meetup"
      ? "Отправить подписчикам?"
      : "Отправить объявление?";
  await ctx.reply(
    `${heading(question)}\n\n${escapeHtml(recipients)}\n\n${escapeHtml(broadcastCountLine(recipientCount))}\n\n${broadcastIrreversibleText}`,
    {
      reply_parameters: { message_id: preview.message_id },
      parse_mode: "HTML",
      ...screenMark("broadcast-confirm"),
      reply_markup: confirmKeyboard({
        yes: "Да, отправить",
        yesData: confirm,
        noData:
          audience.kind === "meetup"
            ? `v1:bc:no:${uuidToToken(audience.meetupId)}`
            : "v1:bc:no",
        irreversible: true,
      }),
    },
  );
}

// Анонс сходки (PER-925): текст живёт в сообщении предпросмотра, кнопка несёт
// ключ действия и отпечаток текста. Повтор той же кнопки после таймаута и
// повторная доставка update несут тот же ключ, поэтому материал выводится из
// него, а пост, уже отправленный до сбоя записи материала, — из памяти процесса.

/** След явного фолбэка custom emoji: пост ушёл базовыми символами. */
function announceCustomEmojiFallback(
  runtime: BotRuntime,
  operation: string,
): (cause: unknown) => void {
  return (cause) => {
    runtime.logger.warn("announcement custom emoji fallback", {
      operation,
      error: cause instanceof Error ? cause.message : String(cause),
    });
  };
}

/** Текст анонса отдельным сообщением и кадр подтверждения под ним. */
async function sendAnnouncementConfirmation(
  ctx: UpdateContext,
  runtime: BotRuntime,
  meetupId: string,
  version: number,
  html: string,
  meetupTitle: MeetupHeading,
): Promise<void> {
  const preview = await withCustomEmojiFallback(
    html,
    (text) => ctx.reply(text, { parse_mode: "HTML" }),
    announceCustomEmojiFallback(runtime, "publish preview"),
  );
  const token = uuidToToken(meetupId);
  await ctx.reply(
    `${submenuText("Опубликовать анонс?", meetupTitle)}\n\n${escapeHtml("Выше — текст, который увидят в чате сообщества. Бот опубликует его от себя с твоей подписью и кнопкой к сходке, затем добавит пост в «Материалы». Это новый отдельный пост: он не заменит прошлые анонсы, а удалить его через бота нельзя — только в чате.")}`,
    {
      reply_parameters: { message_id: preview.value.message_id },
      parse_mode: "HTML",
      ...screenMark("meetup-announcement-confirm"),
      reply_markup: confirmKeyboard({
        yes: "Да, опубликовать",
        yesData: confirmAnnouncementData(
          token,
          version,
          announcementKey(),
          announcementPrintOfMessage(preview.value, preview.html),
        ),
        noData: cancelAnnouncementData(token),
        irreversible: true,
      }),
    },
  );
}

function announcementRetry(
  action: { token: string; version: number; key: string; print: string },
  options: { version?: number; postFailed?: boolean } = {},
): ShownScreen {
  return {
    // «Повторить» не публикует второй пост и материал уже умеет досоздавать,
    // поэтому цвет обычный (PER-940).
    id: "meetup-announcement-retry",
    text: outcomeText(
      options.postFailed === true
        ? "Не получилось опубликовать анонс в чате. Повтори нажатие: если пост всё же ушёл, второй раз он не отправится."
        : "Пост опубликован в чате, но не добавлен в «Материалы». Повтори нажатие — материал запишется, второй пост не уйдёт.",
    ),
    format: "HTML",
    keyboard: confirmKeyboard({
      yes: "Да, повторить",
      yesData: confirmAnnouncementData(
        action.token,
        options.version ?? action.version,
        action.key,
        action.print,
      ),
      noData: cancelAnnouncementData(action.token, action.key),
      irreversible: false,
    }),
  };
}

/** Кадр неопределённого исхода: человек проверяет чат и выбирает путь. */
function announcementUnknownScreen(action: {
  token: string;
  key: string;
}): ShownScreen {
  return {
    id: "meetup-announcement-unknown",
    text: `${heading("Проверь чат сообщества")}\n\n${escapeHtml("Пост мог быть опубликован, но бот не получил ответ Telegram. Повторная отправка без проверки создала бы второй пост.")}\n\n${escapeHtml("Если пост там есть, пришли его ссылку — я добавлю материал, не публикуя заново. Если поста нет, выбери «Отправить заново».")}`,
    format: "HTML",
    keyboard: new InlineKeyboard()
      .text(
        "Указать ссылку на пост",
        announcementLinkData(action.token, action.key),
      )
      .row()
      .text(
        "Отправить заново",
        announcementResendData(action.token, action.key),
      )
      .row()
      .text(cancelLabel, cancelAnnouncementData(action.token, action.key)),
  };
}

/** Явное подтверждение новой отправки после проверки чата. */
function announcementResendScreen(action: {
  meetup: MeetupHeading;
  token: string;
  key: string;
  nonce: string;
}): ShownScreen {
  return {
    id: "meetup-announcement-confirm",
    text: submenuText(
      "Отправить заново?",
      action.meetup,
      "Проверь чат ещё раз и подтверди отправку. Если пост там уже есть, второй появится рядом, а удалить его через бота нельзя — только в чате.",
    ),
    format: "HTML",
    keyboard: confirmKeyboard({
      yes: "Да, отправить заново",
      yesData: announcementResendConfirmData(
        action.token,
        action.key,
        action.nonce,
      ),
      noData: cancelAnnouncementData(action.token, action.key),
      irreversible: true,
    }),
  };
}

/** Кадр неопределённого исхода: повтор того же текста по действию человека. */
async function showEditRetry(
  ctx: UpdateContext,
  pending: PendingEditTextRetry,
): Promise<void> {
  const frame = await ctx.reply(
    outcomeText(
      "Результат правки не подтверждён. Нажми «Повторить», чтобы применить тот же текст ещё раз.",
    ),
    {
      parse_mode: "HTML",
      ...screenMark("outcome"),
      // Возврат в «Анонсы» есть и здесь: кадр не должен оставлять человека без
      // выхода в источник правки (PER-940).
      reply_markup: withNav(
        new InlineKeyboard().text("Повторить", announcementRetryEditTextData),
        toAnnouncements(uuidToToken(pending.meetupId)),
      ),
    },
  );
  rememberEditFrame(questionKey(ctx.chat?.id ?? 0, frame.message_id), pending);
}

// Критическая секция правки конкретного поста в пределах процесса: чтение
// ревизии, вызов Telegram и CAS-фиксация идут в одной очереди на (чат, сообщение).
// Иначе два обработчика читают одну ревизию, а второй пишет устаревший текст
// уже после первого (ревью координатора PER-926). Разные посты не ждут друг
// друга; постоянной блокировки нет — очередь живёт только пока идёт запрос.
const announcementEditQueues = new Map<string, Promise<unknown>>();

function inAnnouncementEditQueue<T>(
  key: string,
  run: () => Promise<T>,
): Promise<T> {
  const previous = announcementEditQueues.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(run);
  announcementEditQueues.set(key, current);
  void current
    .finally(() => {
      if (announcementEditQueues.get(key) === current) {
        announcementEditQueues.delete(key);
      }
    })
    .catch(() => undefined);
  return current;
}

/**
 * Анонсы сходки для экрана «Анонсы» (PER-940): материалы-ссылки настроенного
 * чата сообщества, у которых в реестре есть запись этой же сходки. Порядок —
 * по номеру сообщения, то есть по времени публикации. `undefined` — реестр не
 * настроен или недоступен: пустой список соврал бы, что анонсов нет.
 */
function withUpdatedPost(
  record: AnnouncementPostRecord,
  html: string,
  source: FormattedText,
  editedAt: number,
): AnnouncementPostRecord {
  const { preview: _previous, ...rest } = record;
  const preview = announcementPreview(html);
  return {
    ...rest,
    source,
    editedAt,
    ...(preview === undefined ? {} : { preview }),
  };
}

async function readAnnouncementEntries(
  runtime: BotRuntime,
  chatId: number,
  meetup: MeetupSnapshot,
): Promise<AnnouncementEntry[] | undefined> {
  const registry = runtime.announcementPostsRegistry;
  if (registry === undefined) return undefined;
  const seen = new Set<number>();
  const pending = meetup.materials.flatMap((material) => {
    if (material.source.kind !== "message-link") return [];
    const ref = communityPostRef(material.source.url, chatId);
    if (ref === undefined || seen.has(ref.messageId)) return [];
    seen.add(ref.messageId);
    return [
      {
        materialToken: uuidToToken(material.id),
        url: material.source.url,
        messageId: ref.messageId,
        read: registry.read(ref.chatId, ref.messageId),
      },
    ];
  });
  const found: { messageId: number; entry: AnnouncementEntry }[] = [];
  for (const each of pending) {
    const result = await each.read;
    if (result.kind === "unavailable") return undefined;
    if (result.kind !== "found" || result.record.meetupId !== meetup.id) {
      continue;
    }
    found.push({
      messageId: each.messageId,
      entry: {
        materialToken: each.materialToken,
        url: each.url,
        publishedAt: result.record.publishedAt,
        preview: result.record.preview,
      },
    });
  }
  found.sort((left, right) => left.messageId - right.messageId);
  return found.map((each) => each.entry);
}

/** Запись происхождения поста сразу после отправки, до привязки материала. */
async function rememberAnnouncementPost(
  runtime: BotRuntime,
  record: AnnouncementPostRecord,
): Promise<"stored" | "exists" | "unavailable"> {
  const written =
    runtime.announcementPostsRegistry === undefined
      ? ({ kind: "unavailable", cause: "no_registry" } as const)
      : await runtime.announcementPostsRegistry.remember(record);
  if (written.kind === "unavailable") {
    runtime.logger.warn("announcement post provenance not saved", {
      error_category: "dependency_unavailable",
      error:
        written.cause instanceof Error
          ? written.cause.message
          : String(written.cause),
    });
  }
  return written.kind;
}

/**
 * Публикация анонса: пост в чат сообщества, затем материал `message-link`.
 * Шаги не транзакционны, поэтому номер поста запоминается до записи материала,
 * а id материала выводится из ключа подтверждения (ADR-087, п. 4).
 */
async function publishMeetupAnnouncement(
  ctx: UpdateContext,
  runtime: BotRuntime,
  posts: AnnouncementPosts,
  person: Person,
  action: { token: string; version: number; key: string; print: string },
  useCase: ProductUseCase,
  options: {
    body?: string;
    source?: FormattedText | undefined;
    version?: number;
  } = {},
): Promise<BoundaryOutcome> {
  const chat = runtime.communityChat;
  if (chat === undefined) {
    await showRefusal(
      ctx,
      "Чат сообщества не задан, поэтому анонс опубликовать нельзя.",
      exitToMeetupManage(action.token),
    );
    return {
      level: "warn",
      message: "meetup announcement lacks community chat",
      result: "error",
      use_case: useCase,
      error_category: "invariant",
      error: "community_chat_missing",
    };
  }
  if (!isCommunitySupergroup(chat.chatId)) {
    await showRefusal(
      ctx,
      "Чат сообщества должен быть супергруппой: только там ссылка на пост становится материалом.",
      exitToMeetupManage(action.token),
    );
    return {
      level: "warn",
      message: "meetup announcement community chat is not a supergroup",
      result: "error",
      use_case: useCase,
      error_category: "invariant",
      error: "community_chat_not_supergroup",
    };
  }
  const meetupId = tokenToUuid(action.token);
  const knownPost = posts.posted(action.key);
  const postedEntry = posts.postedEntry(action.key);
  const unknown = posts.unknown(action.key);
  // Сохранённый номер поста или явная новая отправка не нуждаются в исходном
  // предпросмотре: кнопка повтора может прийти из нового сообщения.
  let body = options.body;
  let source = options.source;
  if (knownPost === undefined && body === undefined) {
    if (unknown !== undefined) {
      await showScreen(ctx, announcementUnknownScreen(action));
      return {
        level: "info",
        message: "meetup announcement send outcome unknown",
        result: "ok",
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
      };
    }
    const preview = parseAnnouncementHtmlPreview(
      ctx.callbackQuery?.message,
      ctx.me.id,
      action.print,
    );
    if (preview === undefined) {
      await showRefusal(
        ctx,
        "Этот предпросмотр устарел. Открой «Анонсы» и напиши анонс заново.",
        exitToAnnouncements(action.token),
      );
      return {
        level: "info",
        message: "meetup announcement preview stale",
        result: "ok",
        use_case: useCase,
      };
    }
    body = preview.html;
    source = preview.source;
  }
  const current = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-meetup",
    meetupId,
    ...rpcCall(ctx, useCase),
  });
  if (current.kind !== "meetup-card") {
    // Пост уже опубликован: временный отказ чтения не должен выбрасывать кадр
    // повтора с ключом анонса и оставлять пост без материала.
    if (knownPost !== undefined) {
      await showScreen(
        ctx,
        announcementRetry(action, { version: action.version }),
      );
    } else if (options.body !== undefined) {
      // Явная повторная отправка ещё не состоялась: считать пост опубликованным
      // нельзя. Возвращаем исход неопределённости после проверки чата.
      posts.markUnknown(
        action.key,
        options.body,
        options.version ?? action.version,
        unknown?.publishedAt ?? (runtime.now ?? Date.now)(),
        source,
      );
      await showScreen(ctx, announcementUnknownScreen(action));
    } else {
      await renderMeetupCard(
        ctx,
        current,
        true,
        runtime.presentation ?? "rich",
      );
    }
    return screenBoundary(current, {
      ok: ["meetup-card"],
      okMessage: "meetup announcement reread",
      rejectedMessage: "meetup announcement reread rejected",
      useCase,
      meetupId,
    });
  }
  if (
    current.viewer?.manages !== true ||
    current.meetup.visibility !== "visible" ||
    current.meetup.lifecycle === "cancelled"
  ) {
    await showRefusal(
      ctx,
      "Анонсировать можно только опубликованную, не отменённую сходку, материалами которой ты управляешь.",
      current.viewer?.manages === true
        ? exitToAnnouncements(action.token)
        : exitToCard(action.token),
    );
    return {
      level: "info",
      message: "meetup announcement rejected",
      result: "ok",
      use_case: useCase,
      meetup_id: meetupId,
      identity_id: person.identityId,
    };
  }
  const materialId = announcementMaterialId(meetupId, action.key);
  const attached = (): boolean =>
    current.meetup.materials.some((material) => material.id === materialId);
  if (attached()) {
    await showScreen(ctx, {
      id: "outcome",
      text: outcomeText("Этот анонс уже опубликован и добавлен в «Материалы»."),
      keyboard: exitToAnnouncements(action.token),
      format: "HTML",
    });
    return {
      level: "info",
      message: "meetup announcement repeated",
      result: "ok",
      use_case: useCase,
      meetup_id: meetupId,
      identity_id: person.identityId,
    };
  }
  let messageId = knownPost;
  // Статус происхождения — из фактов реестра, а не из факта отправки: повтор
  // после сбоя привязки не шлёт пост повторно и не переподписывает его.
  let provenance: "saved" | "missing" | "unavailable" | "unconfirmed" =
    "missing";
  let expectedVersion = options.version ?? action.version;
  if (current.meetup.version !== expectedVersion) {
    if (messageId === undefined) {
      await showRefusal(
        ctx,
        "Сходка изменилась с того момента, как ты написал анонс. Открой «Анонсы» заново и повтори.",
        exitToAnnouncements(action.token),
      );
      return {
        level: "info",
        message: "meetup announcement conflict",
        result: "ok",
        use_case: useCase,
        meetup_id: meetupId,
      };
    }
    // Пост уже ушёл в чат, поэтому отказ «начни заново» привёл бы ко второму
    // посту. Повторяем запись материала с текущей версией: по id материала
    // Meetups дедуплицирует повтор, а пост публиковаться больше не будет.
    expectedVersion = current.meetup.version;
  }
  const organizer = ctx.from?.first_name ?? "Организатор";
  // Момент публикации и превью нужны и при повторной привязке после сбоя:
  // название материала выводится из них, а не из названия сходки (PER-958).
  let materialPublishedAt: number | undefined;
  let materialPreview =
    body === undefined ? undefined : announcementPreview(body);
  if (messageId === undefined) {
    // Момент попытки отправки переживает потерю ответа Telegram: по нему
    // материал, привязанный позже по ссылке, получает дату публикации (PER-958).
    const attemptedAt = (runtime.now ?? Date.now)();
    try {
      const posted = await withCustomEmojiFallback(
        announcementPostText(organizer, body ?? ""),
        (html) =>
          ctx.api.sendMessage(chat.chatId, html, {
            ...screenMark("meetup-announcement-post"),
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard().url(
              "Открыть сходку",
              meetupStartLink(ctx.me.username, meetupId),
            ),
          }),
        announceCustomEmojiFallback(runtime, "publish"),
      );
      messageId = posted.value.message_id;
    } catch (cause) {
      if (communityRightsError(cause)) {
        await showRefusal(
          ctx,
          "Бот не может писать в чат сообщества: у участников закрыто право отправлять сообщения. Анонс не опубликован, материал не добавлен.",
          exitToAnnouncements(action.token),
        );
        return {
          level: "warn",
          message: "meetup announcement denied by telegram",
          result: "error",
          use_case: useCase,
          meetup_id: meetupId,
          identity_id: person.identityId,
          error_category: "authorization",
          error: "telegram_no_rights",
        };
      }
      if (postTooLongError(cause)) {
        await showRefusal(
          ctx,
          "Анонс с подписью не помещается в сообщение Telegram. Сократи текст и открой «Анонсы» заново.",
          exitToAnnouncements(action.token),
        );
        return {
          level: "warn",
          message: "meetup announcement post too long",
          result: "error",
          use_case: useCase,
          meetup_id: meetupId,
          identity_id: person.identityId,
          error_category: "invariant",
          error: "telegram_post_too_long",
        };
      }
      // Исход отправки неизвестен: ответ Telegram мог потеряться после того,
      // как сервер принял пост. Автоматическая повторная отправка создала бы
      // второй пост, поэтому предлагаем проверить чат и привязать найденный.
      posts.markUnknown(
        action.key,
        body ?? "",
        expectedVersion,
        attemptedAt,
        source,
      );
      await showScreen(ctx, announcementUnknownScreen(action));
      return {
        level: "warn",
        message: "meetup announcement send outcome unknown",
        result: "error",
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
        error_category: "dependency_unavailable",
        error: cause instanceof Error ? cause.message : String(cause),
      };
    }
    // Происхождение пишется сразу после отправки поста, а не после записи
    // материала: повтор подтверждения другим организатором не должен
    // переподписать уже вышедший анонс (PER-926, ревью координатора).
    materialPublishedAt = (runtime.now ?? Date.now)();
    materialPreview = announcementPreview(body ?? "");
    posts.remember(action.key, messageId, {
      publishedAt: materialPublishedAt,
      ...(materialPreview === undefined ? {} : { preview: materialPreview }),
    });
    const written = await rememberAnnouncementPost(runtime, {
      chatId: chat.chatId,
      messageId,
      meetupId,
      signature: organizer,
      source,
      keyboard: {
        text: "Открыть сходку",
        url: meetupStartLink(ctx.me.username, meetupId),
      },
      // Момент публикации и превью (PER-940): по ним список «Анонсы»
      // различает посты одной сходки, а материал получает своё название
      // (PER-958). Часы бота подменяются в тестах.
      publishedAt: materialPublishedAt,
      ...(materialPreview === undefined ? {} : { preview: materialPreview }),
    });
    // Сбой записи — не то же, что сбой чтения: запись могла не сохраниться
    // навсегда, и повтор позже её не создаст (ревью CodeRabbit).
    provenance = written === "unavailable" ? "unconfirmed" : "saved";
  } else {
    // Пост уже отправлен в одной из прошлых попыток: повтор не шлёт его и не
    // перезаписывает происхождение. Статус берём чтением реестра.
    const entry = await runtime.announcementPostsRegistry?.read(
      chat.chatId,
      messageId,
    );
    if (entry?.kind === "found") {
      materialPublishedAt = entry.record.publishedAt;
      materialPreview = entry.record.preview ?? materialPreview;
    }
    // Память процесса хранит момент публикации и превью рядом с номером поста:
    // при недоступном KV повтор привязки не теряет дату и название (PER-958).
    materialPublishedAt ??= postedEntry?.publishedAt;
    materialPreview ??= postedEntry?.preview;
    provenance =
      entry === undefined || entry.kind === "unavailable"
        ? "unavailable"
        : entry.kind === "found"
          ? "saved"
          : "missing";
    if (provenance === "unavailable") {
      runtime.logger.warn("announcement post provenance not readable", {
        error_category: "dependency_unavailable",
        error:
          entry?.kind === "unavailable"
            ? entry.cause instanceof Error
              ? entry.cause.message
              : String(entry.cause)
            : "no_registry",
      });
    }
  }
  const materialTitle = announcementMaterialTitle({
    publishedAt: materialPublishedAt ?? (runtime.now ?? Date.now)(),
    preview: materialPreview,
    timeZone: runtime.communityTimeZone ?? "UTC",
    today: communityToday(ctx),
  });
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "attach-material",
    meetupId,
    material: {
      id: materialId,
      title: materialTitle,
      source: {
        kind: "message-link",
        url: communityMessageLink(chat.chatId, messageId),
      },
    },
    expectedVersion,
    ...afterTelegram(rpcCall(ctx, useCase)),
  });
  if (result.kind === "material-attached" || result.kind === "conflict") {
    // Конфликт приходит с перечитанным снимком: материал мог записаться до
    // таймаута, и повтор не должен ни писать его заново, ни публиковать второй пост.
    const success =
      result.kind === "material-attached" ||
      result.meetup.materials.some((material) => material.id === materialId);
    if (success) {
      await showScreen(ctx, {
        id: "outcome",
        text: outcomeText(
          provenance === "saved"
            ? "Анонс опубликован в чате сообщества и добавлен в «Материалы» сходки."
            : provenance === "unavailable"
              ? "Анонс опубликован в чате сообщества и добавлен в «Материалы», но проверить данные для правки сейчас не вышло. Попробуй позже."
              : provenance === "unconfirmed"
                ? "Анонс опубликован в чате сообщества и добавлен в «Материалы», но данные для правки не подтверждены: правка может остаться недоступной."
                : "Анонс опубликован в чате сообщества и добавлен в «Материалы», но данные для правки не сохранились. Изменить текст позже не получится.",
        ),
        keyboard: exitToAnnouncements(action.token),
        format: "HTML",
      });
      return {
        level: "info",
        message: "meetup announcement published",
        result: "ok",
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
      };
    }
  }
  // Конфликт приходит со свежим снимком: кнопка повтора несёт его версию,
  // иначе повтор упрется в отказ «сходка изменилась» и пост останется сиротой.
  const retryVersion =
    result.kind === "conflict" ? result.meetup.version : expectedVersion;
  await showScreen(ctx, announcementRetry(action, { version: retryVersion }));
  return {
    level: "warn",
    message: "meetup announcement material failed",
    result: "error",
    use_case: useCase,
    meetup_id: meetupId,
    identity_id: person.identityId,
    error_category:
      result.kind === "dependency-rejected" && retryable(result)
        ? "dependency_unavailable"
        : "invariant",
    error: result.kind,
  };
}

// Правка текста поста (PER-926, решение владельца 2026-11-23). Происхождение
// поста берётся только из постоянного реестра, заполненного при публикации:
// бот не выводит его из /attach или ручной привязки ссылки. Meetups не пишется.

type EditTextTarget =
  | {
      kind: "ready";
      meetupId: string;
      materialId: string;
      chat: CommunityChat;
      ref: { chatId: number; messageId: number };
      meetup: MeetupSnapshot;
      record: AnnouncementPostRecord;
      /** Ревизия записи реестра на момент предпросмотра. */
      seq: number;
    }
  | { kind: "denied"; outcome: BoundaryOutcome };

/**
 * Перечитывает сходку и проверяет право в момент правки (PER-926, ADR-087,
 * п. 6): organizer, потерявший право, пост не правит, администратор правит,
 * а отменённая сходка не закрывает правку сообщения Telegram.
 */
async function resolveEditTextTarget(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  useCase: ProductUseCase,
  action: {
    token: string;
    materialToken: string;
  },
): Promise<EditTextTarget> {
  const chat = runtime.communityChat;
  if (chat === undefined) {
    await showRefusal(
      ctx,
      "Чат сообщества не задан, поэтому изменить текст поста нельзя.",
      exitToAnnouncements(action.token),
    );
    return {
      kind: "denied",
      outcome: {
        level: "warn",
        message: "material text edit lacks community chat",
        result: "error",
        use_case: useCase,
        error_category: "invariant",
        error: "community_chat_missing",
      },
    };
  }
  const meetupId = tokenToUuid(action.token);
  const current = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-meetup",
    meetupId,
    ...rpcCall(ctx, useCase),
  });
  if (current.kind !== "meetup-card") {
    await renderMeetupCard(ctx, current, true, runtime.presentation ?? "rich");
    return {
      kind: "denied",
      outcome: screenBoundary(current, {
        ok: ["meetup-card"],
        okMessage: "material text edit reread",
        rejectedMessage: "material text edit reread rejected",
        useCase,
        meetupId,
      }),
    };
  }
  if ((current.viewer?.manages ?? false) !== true) {
    await showRefusal(
      ctx,
      organizerOnlyText,
      exitToAnnouncements(action.token),
    );
    return {
      kind: "denied",
      outcome: {
        level: "warn",
        message: "material text edit rejected",
        result: "error",
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
        error_category: "authorization",
        error: "material_action_forbidden",
      },
    };
  }
  const materialId = tokenToUuid(action.materialToken);
  const material = current.meetup.materials.find(
    (candidate) => candidate.id === materialId,
  );
  if (material === undefined || material.source.kind !== "message-link") {
    await showRefusal(
      ctx,
      "Этот материал больше недоступен. Открой «Анонсы» заново.",
      exitToAnnouncements(action.token),
    );
    return {
      kind: "denied",
      outcome: {
        level: "info",
        message: "material text edit stale material",
        result: "ok",
        use_case: useCase,
        meetup_id: meetupId,
      },
    };
  }
  const ref = communityPostRef(material.source.url, chat.chatId);
  if (ref === undefined) {
    await showRefusal(
      ctx,
      "Ссылка материала ведёт не на пост чата сообщества: изменить её текст бот не может.",
      exitToAnnouncements(action.token),
    );
    return {
      kind: "denied",
      outcome: {
        level: "warn",
        message: "material text edit foreign link",
        result: "error",
        use_case: useCase,
        meetup_id: meetupId,
        error_category: "invariant",
        error: "foreign_material_link",
      },
    };
  }
  // Происхождение поста — только из реестра. Без записи, при несовпадении
  // исходной сходки или недоступности KV пост не трогается (решение владельца).
  const entry = await runtime.announcementPostsRegistry?.read(
    chat.chatId,
    ref.messageId,
  );
  if (entry === undefined || entry.kind === "unavailable") {
    await showRefusal(
      ctx,
      "Данные о происхождении поста сейчас недоступны. Пост не изменён — попробуй позже.",
      exitToAnnouncements(action.token),
    );
    return {
      kind: "denied",
      outcome: {
        level: "warn",
        message: "material text edit registry unavailable",
        result: "error",
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
        error_category: "dependency_unavailable",
        error: "announcement_registry_unavailable",
      },
    };
  }
  if (entry.kind === "missing") {
    await showRefusal(
      ctx,
      "Этот пост не значится анонсом сходки: изменить его текст через бота нельзя. Материал остался без изменений.",
      exitToAnnouncements(action.token),
    );
    return {
      kind: "denied",
      outcome: {
        level: "warn",
        message: "material text edit unknown provenance",
        result: "error",
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
        error_category: "invariant",
        error: "announcement_provenance_missing",
      },
    };
  }
  if (entry.record.meetupId !== meetupId) {
    await showRefusal(
      ctx,
      "Этот пост опубликован для другой сходки. Материал остался без изменений.",
      exitToAnnouncements(action.token),
    );
    return {
      kind: "denied",
      outcome: {
        level: "warn",
        message: "material text edit meetup mismatch",
        result: "error",
        use_case: useCase,
        meetup_id: meetupId,
        identity_id: person.identityId,
        error_category: "authorization",
        error: "announcement_meetup_mismatch",
      },
    };
  }
  return {
    kind: "ready",
    meetupId,
    materialId,
    chat,
    ref,
    meetup: current.meetup,
    record: entry.record,
    seq: entry.seq,
  };
}

// Отказ Notifications отвечает кадром из принятого набора: E-01 по праву, E-05
// при недоступности, E-09 на повторе. «Повторить» после сбоя несёт тот же ключ
// рассылки, поэтому второго сообщения повтор не создаст.
async function renderBroadcastResult(
  ctx: UpdateContext,
  result: ExecuteResult,
  audience: BroadcastAudience,
  retry: string,
): Promise<void> {
  const back = broadcastExit(audience);
  if (result.kind === "broadcast-accepted") {
    await showFrame(
      ctx,
      "broadcast-result",
      result.repeated === true
        ? "Это сообщение уже принято к отправке раньше. Второй раз оно не уйдёт."
        : audience.kind === "meetup"
          ? "Сообщение принято к отправке подписчикам сходки."
          : "Объявление принято к отправке участникам сообщества.",
      back,
    );
    return;
  }
  if (result.kind === "dependency-rejected" && result.reason === "forbidden") {
    await showFrame(
      ctx,
      "broadcast-result",
      `${broadcastForbiddenText[audience.kind]} Ничего не отправлено.`,
      back,
    );
    return;
  }
  if (result.kind === "dependency-rejected" && result.reason === "invalid") {
    await showFrame(
      ctx,
      "broadcast-result",
      "Сообщение не принято. Ничего не отправлено.",
      back,
    );
    return;
  }
  if (result.kind === "dependency-rejected" && result.reason === "conflict") {
    await showFrame(
      ctx,
      "broadcast-result",
      "С этой кнопки уже отправлен другой текст. Начни рассылку заново.",
      back,
    );
    return;
  }
  // Сбой и истёкший срок ответа не говорят, принята ли рассылка: повтор с тем
  // же ключом это выяснит и второй раз её не разошлёт.
  await showFrame(
    ctx,
    "broadcast-result",
    "Не получилось подтвердить отправку. Это на моей стороне.\n\nНажми «Повторить» через минуту: второй раз сообщение не уйдёт.",
    broadcastExit(audience, new InlineKeyboard().text(retryLabel, retry)),
  );
}

function readCommunity(
  ctx: UpdateContext,
  runtime: BotRuntime,
  actor: Person,
  view: CommunityView,
): Promise<IdentityAdminResult<CommunitySnapshot>> {
  return runtime.identity.community === undefined
    ? Promise.resolve({
        kind: "unavailable" as const,
        cause: new Error("community administration is not configured"),
      })
    : runtime.identity.community(
        actor,
        view.kind === "list" ? view.place.filter : "members",
        rpcCall(ctx, "manage_community"),
      );
}

// Отказ возвращает на уровень выше экрана, который не открылся: со списка — в
// управление, с ников — в состав.
function showCommunityRefusal(
  ctx: UpdateContext,
  result: Exclude<IdentityAdminResult<unknown>, { kind: "ok" }>,
  view: CommunityView,
): Promise<void> {
  return showRefusal(
    ctx,
    result.kind === "forbidden" ? communityForbiddenText : unavailableText,
    withNav(
      new InlineKeyboard(),
      view.kind === "list" ? toManage : toCommunity,
    ),
  );
}

async function renderCommunity(
  ctx: UpdateContext,
  runtime: BotRuntime,
  actor: Person,
  view: CommunityView,
  notice?: string,
): Promise<IdentityAdminResult<CommunitySnapshot>> {
  const result = await readCommunity(ctx, runtime, actor, view);
  if (result.kind !== "ok") {
    await showCommunityRefusal(ctx, result, view);
    return result;
  }
  await showScreen(
    ctx,
    communityScreen(result.value, view, {
      notice,
      parent: manageItemParent("members"),
      viewerId: actor.identityId,
    }),
  );
  return result;
}

// Карточка человека или вопрос о закрытии его доступа. Отказ Identity — текстом
// экрана с возвратом на то же место списка (PER-547).
async function renderCommunityMember(
  ctx: UpdateContext,
  runtime: BotRuntime,
  actor: Person,
  identityId: string,
  place: CommunityPlace,
  screen: "card" | "close-access" | "demote",
  notice?: string,
): Promise<CommunityMemberResult> {
  const result: CommunityMemberResult =
    runtime.identity.communityMember === undefined
      ? {
          kind: "unavailable",
          cause: new Error("community administration is not configured"),
        }
      : await runtime.identity.communityMember(
          actor,
          identityId,
          rpcCall(ctx, "manage_community"),
        );
  if (result.kind !== "ok") {
    await showRefusal(
      ctx,
      communityMemberRefusalText(
        result,
        communityForbiddenText,
        unavailableText,
      ),
      communityMemberRefusalKeyboard(result, place, actor),
    );
    return result;
  }
  await showScreen(
    ctx,
    screen === "card"
      ? communityMemberScreen(result.value, place, notice)
      : screen === "close-access"
        ? closeAccessConfirmScreen(result.value, place)
        : demoteMemberConfirmScreen(result.value, place),
  );
  return result;
}

// Человек ушёл из состава, пока карточка висела, — штатный ответ контракта, а
// не сбой: метрика отказов на нём не растёт.
function memberOutcome(
  result: CommunityMemberResult,
  identityId: string,
): BoundaryOutcome {
  switch (result.kind) {
    case "identity-unknown":
    case "blocked":
    case "holds-preset":
      return {
        level: "info",
        message: "community member not shown",
        result: "ok",
        use_case: "manage_community",
        identity_id: identityId,
      };
    default:
      return adminOutcome(result, identityId);
  }
}

// Какой отказ бот даёт сам, до сервиса: пункт управления, на который у
// человека нет права. `undefined` — пропустить к обработчику.
function managementRefusal(
  action: CallbackAction,
  person: Person,
): string | undefined {
  switch (action.kind) {
    case "manage-menu":
      return canOpenManagement(person) ? undefined : managementForbiddenText;
    case "manage-group":
      return manageGroups(person).includes(action.group)
        ? undefined
        : managementForbiddenText;
    case "ask-allowed-username":
      return canManageMembers(person) ? undefined : communityForbiddenText;
    // Вопрос о названии новой сходки Meetups не спрашивает: сходка рождается
    // ответом, поэтому без права он не задаётся. Заводит держатель
    // `organize-meetups` или `manage-meetups` (ADR-076, п. 2).
    case "create-meetup":
      return canOrganizeMeetups(person) ? undefined : forbiddenText;
    // Вопрос о нике Identity не спрашивает, поэтому без права он не задаётся.
    // Список, назначение и снятие бот пропускает: право решает Identity и
    // отвечает отказом значением (PER-521).
    case "ask-appoint-administrator":
      return canGrantAdmins(person) ? undefined : administratorsForbiddenText;
    case "source-channels":
    case "ask-source-channel":
      return canManageMembers(person) ? undefined : sourceChannelsForbiddenText;
    case "application-card":
    case "admit-application":
    case "ask-decline-application":
    case "decline-application":
      return queueAllowed(action.queue, person)
        ? undefined
        : queueForbiddenText(action.queue);
    case "refused-applications":
    case "ask-reconsider":
    case "reconsider":
      return queueAllowed(action.queue, person)
        ? undefined
        : queueTexts[action.queue].refusedForbidden;
    default:
      return undefined;
  }
}

function queueAllowed(queue: ApplicationQueue, person: Person): boolean {
  return queue === "community"
    ? canManageMembers(person)
    : canAdmitBidders(person);
}

// Тексты отказа у каждой очереди свои: кто решает её заявки и отказанных.
// `toast` — всплывающий ответ на отказ сервиса посреди решения.
const queueTexts: Record<
  ApplicationQueue,
  { forbidden: string; refusedForbidden: string; toast: string }
> = {
  community: {
    forbidden: applicationsForbiddenText,
    refusedForbidden: refusedForbiddenText,
    toast: "Это может только администратор.",
  },
  auction: {
    forbidden: auctionQueueForbiddenText,
    refusedForbidden: auctionQueueForbiddenText,
    toast: "Это может только модератор аукциона.",
  },
};

function queueForbiddenText(queue: ApplicationQueue): string {
  return queueTexts[queue].forbidden;
}

function forbiddenToast(queue: ApplicationQueue): string {
  return queueTexts[queue].toast;
}

function recordToast(
  kind: "grant-record" | "revoke-record",
  right: RecordRight,
  result: GrantRecordResult,
): string {
  const texts = recordTexts[right];
  switch (result.kind) {
    case "ok":
      return !result.value
        ? "Состояние уже было актуальным."
        : kind === "grant-record"
          ? texts.granted
          : texts.revoked;
    case "not-member":
      return "Выдать нельзя: человек не участник сообщества.";
    case "forbidden":
      return texts.forbidden;
    case "invalid":
      return "Изменение не сохранилось. Список перечитан заново.";
    default:
      return "Не получилось сохранить. Попробуй ещё раз.";
  }
}

// Итог понижения до гостя (PER-642). Ответ на нажатие называет то же, что и
// строка карточки: понижение — смена круга, и человеку о ней ещё придёт весть.
const demotedNotice = "Понижен до гостя.";

function demoteToast(result: IdentityAdminResult<boolean>): string {
  switch (result.kind) {
    case "ok":
      return result.value ? demotedNotice : "Состояние уже было актуальным.";
    case "forbidden":
      return "Это может только администратор.";
    case "invalid":
      return "Изменение не сохранилось. Экран перечитан заново.";
    default:
      return "Не получилось сохранить. Попробуй ещё раз.";
  }
}

// Держатели наборов читаются заново на каждый показ: состав меняет и другой
// мейнтейнер, и общий секрет.
function readAdministrators(
  ctx: UpdateContext,
  runtime: BotRuntime,
  actor: Person,
): Promise<IdentityAdminResult<readonly Administrator[]>> {
  return runtime.identity.administrators === undefined
    ? Promise.resolve({
        kind: "unavailable" as const,
        cause: new Error("administrators are not configured"),
      })
    : runtime.identity.administrators(actor, rpcCall(ctx, "manage_community"));
}

async function renderAdministrators(
  ctx: UpdateContext,
  runtime: BotRuntime,
  actor: Person,
): Promise<IdentityAdminResult<unknown>> {
  const result = await readAdministrators(ctx, runtime, actor);
  if (result.kind !== "ok") {
    await refuseAdministrators(ctx, result);
    return result;
  }
  await showScreen(
    ctx,
    administratorsScreen(
      result.value,
      actor.identityId,
      manageItemParent("members"),
    ),
  );
  return result;
}

// Отказ Identity по праву уводит из раздела: экран без права ничего не даёт.
// Сбой и неразобранный запрос возвращают в список — его можно открыть заново.
function refuseAdministrators(
  ctx: UpdateContext,
  result: { kind: "forbidden" } | { kind: "invalid" } | { kind: "unavailable" },
): Promise<void> {
  return result.kind === "forbidden"
    ? showRefusal(ctx, administratorsForbiddenText, exitToMeetups())
    : showRefusal(
        ctx,
        unavailableText,
        withNav(new InlineKeyboard(), toAdministrators),
      );
}

function readRefused(
  ctx: UpdateContext,
  runtime: BotRuntime,
  actor: Person,
  queue: ApplicationQueue,
): Promise<IdentityAdminResult<readonly RefusedApplication[]>> {
  return runtime.identity.refusedApplications === undefined
    ? Promise.resolve({
        kind: "unavailable" as const,
        cause: new Error("application administration is not configured"),
      })
    : runtime.identity.refusedApplications(
        actor,
        queue,
        rpcCall(ctx, "manage_community"),
      );
}

// Список открывается из управления, туда и возвращает отказ.
function showRefusedRefusal(
  ctx: UpdateContext,
  result: Exclude<IdentityAdminResult<unknown>, { kind: "ok" }>,
  queue: ApplicationQueue,
): Promise<void> {
  return showRefusal(
    ctx,
    result.kind === "forbidden"
      ? queueTexts[queue].refusedForbidden
      : unavailableText,
    withNav(new InlineKeyboard(), toManage),
  );
}

async function renderRefused(
  ctx: UpdateContext,
  runtime: BotRuntime,
  actor: Person,
  queue: ApplicationQueue,
  page: number,
): Promise<void> {
  const result = await readRefused(ctx, runtime, actor, queue);
  if (result.kind !== "ok") {
    await showRefusedRefusal(ctx, result, queue);
    return;
  }
  await showScreen(
    ctx,
    refusedScreen(
      queue,
      result.value,
      page,
      communityToday(ctx),
      canManageMembers(actor),
      manageItemParent("applications"),
    ),
  );
}

// Экран каналов открывается из управления, туда и возвращает отказ. После
// заведения он открывается на странице нового канала: ссылку видно сразу.
async function renderSourceChannels(
  ctx: UpdateContext,
  runtime: BotRuntime,
  actor: Person,
  at: { page: number } | { code: string },
  notice?: string,
): Promise<IdentityAdminResult<readonly SourceChannel[]>> {
  // После заведения канал уже сохранён: сбой чтения списка не должен
  // выглядеть как сбой заведения, иначе администратор заведёт его заново.
  const saved = "code" in at;
  const result: IdentityAdminResult<readonly SourceChannel[]> =
    runtime.identity.sourceChannels === undefined
      ? {
          kind: "unavailable",
          cause: new Error("source channels are not configured"),
        }
      : await runtime.identity.sourceChannels(
          actor,
          rpcCall(ctx, "manage_community"),
        );
  if (result.kind !== "ok") {
    await showRefusal(
      ctx,
      result.kind === "forbidden"
        ? sourceChannelsForbiddenText
        : saved
          ? channelSavedListFailedText
          : unavailableText,
      withNav(new InlineKeyboard(), saved ? toSourceChannels : toManage),
    );
    return result;
  }
  const page =
    "page" in at ? at.page : sourceChannelPage(result.value, at.code);
  await showScreen(
    ctx,
    sourceChannelsScreen(
      result.value,
      page,
      {
        hub: ctx.me.username,
        ...(runtime.auctionBotUsername === undefined
          ? {}
          : { auction: runtime.auctionBotUsername }),
      },
      notice,
      manageItemParent("members"),
    ),
  );
  return result;
}

function sourceChannelsForbiddenOutcome(person: Person): BoundaryOutcome {
  return {
    level: "warn",
    message: "management rejected",
    result: "error",
    use_case: "manage_community",
    identity_id: person.identityId,
    error_category: "authorization",
    error: "management_forbidden",
  };
}

// Курсор очереди из кнопки. `after` — следующая заявка за этой, `at` — эта же,
// если она ещё открыта (`cursorAtApplication`).
function queueCursor(
  cursor: CardCursor,
  from: "after" | "at",
): ApplicationCursor {
  const applicationId = tokenToUuid(cursor.token);
  return from === "after"
    ? { createdAtMs: cursor.createdAtMs, applicationId }
    : cursorAtApplication({ applicationId, createdAtMs: cursor.createdAtMs });
}

function readApplicationQueue(
  ctx: UpdateContext,
  runtime: BotRuntime,
  actor: Person,
  queue: ApplicationQueue,
  after: ApplicationCursor | undefined,
): Promise<IdentityAdminResult<ApplicationQueueRead>> {
  return runtime.identity.readApplicationQueue === undefined
    ? Promise.resolve({
        kind: "unavailable" as const,
        cause: new Error("application moderation is not configured"),
      })
    : runtime.identity.readApplicationQueue(
        actor,
        queue,
        after,
        rpcCall(ctx, "manage_community"),
      );
}

// Числа на кнопках очередей заявок (PER-636): существующие чтения Identity идут
// параллельно, и отказ одного оставляет его кнопку без числа — экран всё равно
// открывается. Читаются только те очереди, которые смотрящий видит по праву.
async function readApplicationCounts(
  ctx: UpdateContext,
  runtime: BotRuntime,
  actor: Person,
): Promise<ApplicationCounts> {
  const [communityQueue, auctionQueue, communityRefused, auctionRefused] =
    await Promise.all([
      canManageMembers(actor)
        ? readApplicationQueue(ctx, runtime, actor, "community", undefined)
        : undefined,
      canAdmitBidders(actor)
        ? readApplicationQueue(ctx, runtime, actor, "auction", undefined)
        : undefined,
      canManageMembers(actor)
        ? readRefused(ctx, runtime, actor, "community")
        : undefined,
      canAdmitBidders(actor)
        ? readRefused(ctx, runtime, actor, "auction")
        : undefined,
    ]);
  const queue: Partial<Record<ApplicationQueue, number>> = {};
  const refused: Partial<Record<ApplicationQueue, number>> = {};
  if (communityQueue?.kind === "ok")
    queue.community = communityQueue.value.total;
  if (auctionQueue?.kind === "ok") queue.auction = auctionQueue.value.total;
  if (communityRefused?.kind === "ok")
    refused.community = communityRefused.value.length;
  if (auctionRefused?.kind === "ok")
    refused.auction = auctionRefused.value.length;
  return { queue, refused };
}

// Карточка открывается из управления, туда и возвращает отказ.
function showApplicationRefusal(
  ctx: UpdateContext,
  result: Exclude<IdentityAdminResult<unknown>, { kind: "ok" }>,
  queue: ApplicationQueue,
): Promise<void> {
  return showRefusal(
    ctx,
    result.kind === "forbidden" ? queueForbiddenText(queue) : unavailableText,
    withNav(new InlineKeyboard(), toManage),
  );
}

async function showApplicationQueue(
  ctx: UpdateContext,
  queue: ApplicationQueue,
  read: ApplicationQueueRead,
  afterCursor: boolean,
  note?: string,
): Promise<void> {
  const parent = manageItemParent("applications");
  await showScreen(
    ctx,
    read.card === undefined
      ? applicationQueueEndScreen(queue, read.total, afterCursor, parent, note)
      : applicationCardScreen(
          queue,
          read.card,
          read.total,
          Date.now(),
          parent,
          note,
        ),
  );
}

async function renderApplicationCard(
  ctx: UpdateContext,
  runtime: BotRuntime,
  actor: Person,
  queue: ApplicationQueue,
  after: ApplicationCursor | undefined,
  note?: string,
): Promise<IdentityAdminResult<ApplicationQueueRead>> {
  const result = await readApplicationQueue(ctx, runtime, actor, queue, after);
  if (result.kind !== "ok") {
    await showApplicationRefusal(ctx, result, queue);
    return result;
  }
  await showApplicationQueue(
    ctx,
    queue,
    result.value,
    after !== undefined,
    note,
  );
  return result;
}

function adminOutcome(
  result: IdentityAdminResult<unknown> | { kind: "not-refused" },
  identityId: string,
): BoundaryOutcome {
  // Отказ, который сейчас не пересмотреть, — штатный ответ контракта, а не
  // сбой: метрика отказов на нём не растёт.
  if (result.kind === "not-refused")
    return {
      level: "info",
      message: "refusal not reconsidered",
      result: "ok",
      use_case: "manage_community",
      identity_id: identityId,
    };
  if (result.kind === "ok")
    return {
      level: "info",
      message: "community changed",
      result: "ok",
      use_case: "manage_community",
      identity_id: identityId,
    };
  return {
    level: "warn",
    message: "community change rejected",
    result: "error",
    use_case: "manage_community",
    identity_id: identityId,
    error_category:
      result.kind === "forbidden"
        ? "authorization"
        : result.kind === "invalid"
          ? "invariant"
          : "dependency_unavailable",
    error: result.kind,
  };
}

// Итог точечной правки называет поле и новое значение, как сроки недели на
// пульте (прогон 14.10, №56). Описание длинное — оно только называется.
function changedField(
  result: Extract<ExecuteResult, { kind: "meetup-updated" }>,
  today: CommunityDay,
): string | undefined {
  const { meetup } = result;
  switch (result.field) {
    case undefined:
      return undefined;
    case "title":
      return `Название: ${meetup.title}.`;
    case "venue":
      return `Место: ${meetup.venue}.`;
    case "schedule":
      return meetup.schedule === undefined
        ? undefined
        : `Дата и время: ${readableMoment(meetup.schedule, today)}.`;
    case "description":
      return "Описание обновлено.";
    default: {
      const _exhaustive: never = result.field;
      return _exhaustive;
    }
  }
}

async function renderMeetupList(
  ctx: UpdateContext,
  person: Person,
  result: Awaited<ReturnType<Dispatcher["execute"]>>,
  page = 0,
): Promise<void> {
  if (result.kind === "meetup-list") {
    await showScreen(
      ctx,
      meetupsScreen(
        result.meetups,
        page,
        communityToday(ctx),
        canOrganizeMeetups(person) ? uuidToToken(createUuidV7()) : undefined,
      ),
    );
    return;
  }
  if (result.kind === "dependency-rejected" || result.kind === "rejected") {
    await renderMeetupListFailure(ctx, "v1:nav:hub");
  }
}

// «Сходки» и «Скрытые сходки» читают один и тот же список, поэтому и
// отказ у них один; различается только экран, на который ведёт повтор.
async function renderMeetupListFailure(
  ctx: UpdateContext,
  retry: string,
): Promise<void> {
  await showRefusal(
    ctx,
    `Не получилось загрузить сходки. Это на моей стороне.\n\nПопробуй ещё раз через минуту.`,
    exitRetry(retry),
  );
}

async function renderHiddenMeetupList(
  ctx: UpdateContext,
  result: Awaited<ReturnType<Dispatcher["execute"]>>,
  page = 0,
): Promise<void> {
  if (result.kind === "meetup-list") {
    await showScreen(
      ctx,
      hiddenScreen(
        result.meetups,
        page,
        communityToday(ctx),
        manageItemParent("meetups"),
      ),
    );
    return;
  }
  if (result.kind === "dependency-rejected" || result.kind === "rejected") {
    await renderMeetupListFailure(ctx, "v1:manage:hidden");
  }
}

async function renderArchiveList(
  ctx: UpdateContext,
  result: Awaited<ReturnType<Dispatcher["execute"]>>,
  page = 0,
): Promise<void> {
  if (result.kind === "archived-meetup-list") {
    await showScreen(
      ctx,
      archiveScreen(result.meetups, page, communityToday(ctx)),
    );
    return;
  }
  if (result.kind === "dependency-rejected" || result.kind === "rejected") {
    await showRefusal(
      ctx,
      `Не получилось загрузить архив. Это на моей стороне.\n\nПопробуй ещё раз через минуту.`,
      exitRetry("v1:nav:archive"),
    );
  }
}

// Кадр отказа или итоговый кадр: первое предложение жирным вместо заголовка
// и выход последним рядом. Тексты кадров ошибок по смыслу не меняются.
async function showFrame(
  ctx: UpdateContext,
  id: "refusal" | "broadcast-result" | "no-access" | "no-access-support",
  text: string,
  keyboard: InlineKeyboard,
  delivery?: "new",
): Promise<void> {
  await showScreen(ctx, {
    id,
    text: refusalText(text),
    keyboard,
    format: "HTML",
    ...(delivery === undefined ? {} : { delivery }),
  });
}

function showRefusal(
  ctx: UpdateContext,
  text: string,
  keyboard: InlineKeyboard,
  delivery?: "new",
): Promise<void> {
  return showFrame(ctx, "refusal", text, keyboard, delivery);
}

/** Выход к карточке сходки: `[‹ Сходка]`. */
function exitToCard(token: string): InlineKeyboard {
  return withNav(new InlineKeyboard(), toCard(token));
}

/**
 * Выход отказа, ошибки и устаревшего экрана материалов (PER-939): строго в
 * `[‹ Материалы]` того же источника (карточка или черновик).
 */
function exitToMaterials(
  token: string,
  origin: MaterialsOrigin,
): InlineKeyboard {
  return withNav(new InlineKeyboard(), toMaterials(token, origin));
}

/** Выход правки и её исходов в «Анонсы» (PER-940): `[‹ Анонсы]`. */
function exitToAnnouncements(token: string): InlineKeyboard {
  return withNav(new InlineKeyboard(), toAnnouncements(token));
}

/**
 * Выход при конфликте ревизии правки анонса (PER-934): ссылка на свежий пост
 * (когда он прочитан), новый вход в редактор и возврат в «Анонсы» (PER-940).
 */
function exitToFreshAnnouncementPost(options: {
  token: string;
  materialToken: string;
  postUrl?: string;
}): InlineKeyboard {
  const keyboard = new InlineKeyboard();
  if (options.postUrl !== undefined) {
    keyboard.url("Открыть пост", options.postUrl).row();
  }
  keyboard.text(
    "Изменить текст заново",
    announcementEditTextData(options.token, options.materialToken),
  );
  return withNav(keyboard, toAnnouncements(options.token));
}

/** Возврат исхода в «Управление» сходкой (PER-910). */
function exitToMeetupManage(token: string): InlineKeyboard {
  return withNav(new InlineKeyboard(), toMeetupManage(token));
}

function exitToExtensions(token: string): InlineKeyboard {
  return withNav(new InlineKeyboard(), toExtensions(token));
}

/**
 * Повтор после сбоя и выход: `[Повторить]`, под ним `[‹ Сходки]`. Сбой самих
 * «Сходок» несёт только повтор: возврат вёл бы туда же.
 */
function exitRetry(data: string): InlineKeyboard {
  const keyboard = new InlineKeyboard().text(retryLabel, data);
  return data === toMeetups.data ? keyboard : exitToMeetups(keyboard);
}

// Переходная форма единого отправителя: срезы перевёрстки заменяют её
// экранами-данными, а до тех пор каждое место называет свою запись каталога.
async function editScreen(
  ctx: UpdateContext,
  id: ScreenId,
  text: string,
  keyboard: InlineKeyboard,
  parseMode?: "HTML",
): Promise<void> {
  await showScreen(ctx, {
    id,
    text,
    keyboard,
    ...(parseMode === undefined ? {} : { format: parseMode }),
  });
}

// Экраны за кнопками навигации `v1:nav:*`: те же, что открывает стартовый
// экран. Это те же экраны, что за кнопками списка сходок, — кнопка даёт к ним
// вход, а не новый сценарий. Правит ли кнопка своё сообщение или отвечает
// новым, решает editScreen, а не вызывающий.
type NavScreen = "hub" | "archive" | "notify-global";

async function openNavScreen(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  screen: NavScreen,
  useCase: ProductUseCase,
  page = 0,
): Promise<BoundaryOutcome> {
  switch (screen) {
    case "hub": {
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "list-visible-meetups",
        ...rpcCall(ctx, useCase),
      });
      await renderMeetupList(ctx, person, result, page);
      return screenBoundary(result, {
        ok: ["meetup-list"],
        okMessage: "meetup list sent",
        rejectedMessage: "meetup list rejected",
        useCase,
      });
    }
    case "archive": {
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "list-archived-meetups",
        ...rpcCall(ctx, useCase),
      });
      await renderArchiveList(ctx, result, page);
      return screenBoundary(result, {
        ok: ["archived-meetup-list"],
        okMessage: "archive list sent",
        rejectedMessage: "archive list rejected",
        useCase,
      });
    }
    case "notify-global": {
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "view-global-notifications",
        ...rpcCall(ctx, useCase),
      });
      await renderNotificationSettings(
        ctx,
        result,
        "v1:notify:global",
        forbiddenText,
      );
      return screenBoundary(result, {
        ok: ["global-notification-settings"],
        okMessage: "global notification settings sent",
        rejectedMessage: "global notification settings rejected",
        useCase,
      });
    }
    default: {
      const _exhaustive: never = screen;
      return unexpectedOutcome(
        `unhandled navigation screen ${String(_exhaustive)}`,
        undefined,
        useCase,
      );
    }
  }
}

const commandUseCase: Record<SectionCommand, ProductUseCase> = {
  menu: "find_meetup",
  rewind: "find_meetup",
  meetups: "find_meetup",
  next: "view_meetup",
  events: "view_auction",
  settings: "manage_notifications",
  manage: "create_meetup",
  help: "find_meetup",
};

// Данные кнопки того же раздела: по ним «Повторить» под кадром сбоя повторяет
// команду нажатием.
const commandRetry: Record<SectionCommand, string> = {
  menu: toMenu.data,
  rewind: "v1:nav:rewind",
  meetups: "v1:nav:hub",
  next: "v1:nav:next",
  events: toEvents.data,
  settings: "v1:nav:settings",
  manage: "v1:manage:menu",
  help: "v1:nav:help",
};

/**
 * Команда раздела из кнопки меню клиента: корень раздела новым сообщением
 * (дизайн-код, «Доставка»). Команда входом не является — заявку она не
 * ставит: личность разрешается, как у нажатия, и недопущенный получает свой
 * кадр (решение владельца 10 октября 2026 года).
 */
async function handleSectionCommand(
  ctx: UpdateContext,
  runtime: BotRuntime,
  command: SectionCommand,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  const identity = await resolvePerson(
    ctx,
    runtime,
    useCase,
    commandRetry[command],
  );
  if (identity.kind === "failed") return identity.outcome;
  const denied = await denyHubAccessIfNeeded(
    ctx,
    runtime,
    identity,
    useCase,
    false,
  );
  if (denied !== undefined) return denied;
  const person = identity.person;
  switch (command) {
    case "menu":
      return openMenu(ctx, runtime, person, useCase);
    case "rewind":
      return openRewind(ctx, runtime, person, useCase);
    case "meetups":
      return openNavScreen(ctx, runtime, person, "hub", useCase);
    case "next":
      return openNextMeetup(ctx, runtime, person, useCase);
    case "events":
      return openEvents(ctx, runtime, person, useCase);
    case "settings":
      await showScreen(ctx, settingsScreen());
      return {
        level: "info",
        message: "settings sent",
        result: "ok",
        use_case: useCase,
      };
    case "help":
      return openHelp(ctx, runtime, person, useCase);
    case "manage":
      if (!canOpenManagement(person)) {
        await showRefusal(ctx, managementForbiddenText, exitToMeetups());
        return {
          level: "warn",
          message: "management rejected",
          result: "error",
          use_case: useCase,
          identity_id: person.identityId,
          error_category: "authorization",
          error: "management_forbidden",
        };
      }
      await showScreen(ctx, manageScreen(person));
      return {
        level: "info",
        message: "manage menu sent",
        result: "ok",
        use_case: useCase,
      };
    default: {
      const _exhaustive: never = command;
      return _exhaustive;
    }
  }
}

// Корневое меню — общий родитель разделов (PER-592): его открывают `/menu`,
// вход без ссылки на сходку, «‹ Меню» с разделов и прежние кнопки «Меню».
async function openMenu(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  // Меню — горячий путь `/start` и «‹ Меню»: список сходок и Auction идут
  // независимо и параллельно в одном бюджете меню (PER-669, PER-970).
  // Медленный источник не держит меню и не ждёт второй такой же срок: после
  // срока он пропадает, как при отказе, а доступный результат остаётся.
  const [meetups, events] = await Promise.all([
    within(currentMenuMeetups(ctx, runtime, person, useCase), menuBudgetMs, {
      kind: "unavailable" as const,
    }),
    within(currentEvents(ctx, runtime, person, useCase), menuBudgetMs, {
      kind: "unavailable" as const,
    }),
  ]);
  await showScreen(
    ctx,
    menuScreen(person, {
      meetups,
      events,
      timeZone: runtime.communityTimeZone ?? "UTC",
      today: communityToday(ctx),
      ...(runtime.rewindUrl === undefined
        ? {}
        : { rewindUrl: runtime.rewindUrl }),
    }),
  );
  return {
    level: "info",
    message: menuSentMessage(meetups, events),
    result: "ok",
    use_case: useCase,
  };
}

/**
 * Команда `/rewind` и повтор после её сбоя (PER-952): при заданном адресе
 * открывает экран с сезонным блоком и кнопкой Mini App; при выключенном входе
 * отвечает безопасной подсказкой с «‹ Меню», без ссылки. Допуск уже проверен
 * вызывающим: человек без `access_hub` получает свой кадр и сюда не доходит.
 */
async function openRewind(
  ctx: UpdateContext,
  runtime: BotRuntime,
  _person: Person,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  if (runtime.rewindUrl === undefined) {
    await showScreen(ctx, {
      id: "hint",
      text: refusalText(rewindUnavailableText),
      keyboard: withNav(new InlineKeyboard(), toMenu),
      format: "HTML",
    });
    return {
      level: "info",
      message: "rewind unavailable",
      result: "ok",
      use_case: useCase,
    };
  }
  await showScreen(ctx, rewindScreen(runtime.rewindUrl));
  return {
    level: "info",
    message: "rewind sent",
    result: "ok",
    use_case: useCase,
  };
}

function menuSentMessage(meetups: MenuMeetups, events: CurrentEvents): string {
  if (meetups.kind === "ok" && events.kind === "ok") return "menu sent";
  if (meetups.kind !== "ok" && events.kind !== "ok") {
    return "menu sent; meetups unavailable; events unavailable";
  }
  return meetups.kind !== "ok"
    ? "menu sent; meetups unavailable"
    : "menu sent; events unavailable";
}

// Вход с привязкой отметок по нику (ADR-088, п. 6; PER-963): после допуска
// бот зовёт ClaimPendingAttendance с нормализованным ником (пустой ник новых
// строк не привязывает и новые строки не заводит), показывает экран «Тебя
// отметили на N сходках» и только после успешного показа страницы подтверждает
// её AcknowledgeClaimedAttendance. Экран листается по восемь сходок; список
// его страниц живёт в памяти процесса на время жизни сообщения. Сбой Meetups
// или подтверждения пишется предупреждением в лог, а вход продолжает путь.
type AttendanceClaimEntry = {
  meetupId: string;
  claimToken?: string;
  title: string;
};

type AttendanceClaimScreenRecord = {
  items: AttendanceClaimEntry[];
  continueTo: Parent;
  page: number;
  ackedTokens: Set<string>;
};

type AttendanceClaimScreens = Map<string, AttendanceClaimScreenRecord>;

type AttendanceClaimLoadResult =
  | { kind: "ok"; item: AttendanceClaimEntry }
  | { kind: "skip" }
  | {
      kind: "failed";
      reason: "forbidden" | "invalid" | "conflict" | "timeout" | "unavailable";
      error: string;
    };

const attendanceClaimScreenLimit = 500;
const attendanceClaimOutdatedText = "Экран устарел. Открой /start заново.";
const attendanceClaimMeetupGoneText =
  "Сходка больше не видна или её нет. Отметить «Я не был» на ней нельзя.";
const attendanceClaimEmptyText =
  "Сходок в списке больше нет. Открой /start заново.";
const attendanceClaimDeclineFailedText =
  "Не получилось отметить «Я не был». Это на моей стороне. Попробуй ещё раз через минуту.";

function startContinueTarget(deepLink: DeepLink | undefined): Parent {
  if (deepLink?.kind === "meetup") {
    return { name: "Сходка", data: `v1:view:${deepLink.payload.slice(2)}` };
  }
  if (deepLink?.kind === "meetups") {
    return { name: "Сходки", data: "v1:nav:hub" };
  }
  if (deepLink?.kind === "events") {
    return { name: "События", data: "v1:nav:events" };
  }
  return toMenu;
}

function attendanceClaimScreenKey(
  ctx: UpdateContext,
  chatId?: number,
  messageId?: number,
): string | undefined {
  const room =
    chatId ??
    ctx.chat?.id ??
    ctx.callbackQuery?.message?.chat.id ??
    ctx.from?.id;
  const message = messageId ?? ctx.callbackQuery?.message?.message_id;
  return room === undefined || message === undefined
    ? undefined
    : `${room}:${message}`;
}

function currentAttendanceClaimRecord(
  ctx: UpdateContext,
): AttendanceClaimScreenRecord | undefined {
  const key = attendanceClaimScreenKey(ctx);
  return key === undefined ? undefined : ctx.attendanceClaimScreens?.get(key);
}

function rememberAttendanceClaimScreen(
  ctx: UpdateContext,
  key: string | undefined,
  record: AttendanceClaimScreenRecord,
): void {
  const store = ctx.attendanceClaimScreens;
  if (store === undefined || key === undefined) return;
  store.delete(key);
  store.set(key, record);
  while (store.size > attendanceClaimScreenLimit) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

function logAttendanceClaimWarning(
  runtime: BotRuntime,
  message: string,
  details: {
    useCase: ProductUseCase;
    person: Person;
    outcome: string;
    category: FailureCategory;
    error: string;
  },
): void {
  countFailure(details.category);
  runtime.logger.warn(message, {
    use_case: details.useCase,
    identity_id: details.person.identityId,
    outcome: details.outcome,
    error_category: details.category,
    error: details.error,
  });
}

async function loadAttendanceClaim(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  claim: PendingAttendanceClaim,
  useCase: ProductUseCase,
): Promise<AttendanceClaimLoadResult> {
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "read-meetup",
    meetupId: claim.meetupId,
    ...rpcCall(ctx, useCase),
  });
  if (result.kind === "meetup-card") {
    if (
      result.meetup.visibility !== "visible" ||
      result.meetup.lifecycle === "cancelled"
    ) {
      return { kind: "skip" };
    }
    return {
      kind: "ok",
      item: {
        meetupId: claim.meetupId,
        claimToken: claim.claimToken,
        title: result.meetup.title,
      },
    };
  }
  if (result.kind === "meetup-not-found") return { kind: "skip" };
  if (result.kind === "dependency-rejected") {
    return {
      kind: "failed",
      reason: result.reason,
      error:
        result.reason === "invalid" ? errorText(result.cause) : result.reason,
    };
  }
  return {
    kind: "failed",
    reason: "unavailable",
    error: result.kind === "rejected" ? result.reason : result.kind,
  };
}

async function acknowledgeAttendanceItems(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  record: AttendanceClaimScreenRecord,
  items: readonly AttendanceClaimEntry[],
  useCase: ProductUseCase,
): Promise<void> {
  const pending = items.filter(
    (item) =>
      item.claimToken !== undefined &&
      item.claimToken !== "" &&
      !record.ackedTokens.has(item.claimToken),
  );
  if (pending.length === 0) return;
  const ack = await runtime.dispatcher.execute({
    identity: person,
    intent: "acknowledge-claimed-attendance",
    claims: pending.flatMap(({ meetupId, claimToken }) =>
      claimToken === undefined ? [] : [{ meetupId, claimToken }],
    ),
    ...rpcCall(ctx, useCase),
  });
  if (ack.kind === "attendance-claims-acknowledged") {
    for (const item of pending) {
      if (item.claimToken !== undefined) {
        record.ackedTokens.add(item.claimToken);
      }
    }
    return;
  }
  if (ack.kind === "rejected" && ack.reason === "meetups-not-configured") {
    return;
  }
  const reason = ack.kind === "dependency-rejected" ? ack.reason : ack.kind;
  logAttendanceClaimWarning(
    runtime,
    "attendance claim acknowledgement skipped",
    {
      useCase,
      person,
      outcome: reason,
      category:
        ack.kind === "dependency-rejected"
          ? dependencyCategory(ack.reason)
          : "unexpected",
      error:
        ack.kind === "dependency-rejected" && ack.reason === "invalid"
          ? errorText(ack.cause)
          : reason,
    },
  );
}

// Перед перерисовкой страницы после действия проверяем, что человек всё ещё
// привязан к каждой её сходке: ведущий мог убрать его или скрыть сходку.
// Нечитаемая сходка строку не показывает и не подтверждает: иначе скрытая
// или отменённая сходка попала бы на экран и получила ACK; её привязка
// остаётся неподтверждённой до следующего входа.
async function revalidateAttendanceItems(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  items: readonly AttendanceClaimEntry[],
  useCase: ProductUseCase,
): Promise<AttendanceClaimEntry[]> {
  const failures: { reason: string; error: string }[] = [];
  const checked = await Promise.all(
    items.map(async (item) => {
      const result = await runtime.dispatcher.execute({
        identity: person,
        intent: "view-meetup-attendees",
        meetupId: item.meetupId,
        ...rpcCall(ctx, useCase),
      });
      if (result.kind === "meetup-attendees") {
        if (result.meetup === undefined) {
          failures.push({
            reason: "unavailable",
            error: "attendance_claim_meetup_unreadable",
          });
          return undefined;
        }
        return result.meetup.visibility === "visible" &&
          result.meetup.lifecycle !== "cancelled" &&
          result.attendees.viewerState === "attending"
          ? item
          : undefined;
      }
      if (result.kind === "meetup-not-found") return undefined;
      if (result.kind === "dependency-rejected") {
        failures.push({
          reason: result.reason,
          error:
            result.reason === "invalid"
              ? errorText(result.cause)
              : result.reason,
        });
        return undefined;
      }
      failures.push({
        reason: "unavailable",
        error: result.kind === "rejected" ? result.reason : result.kind,
      });
      return undefined;
    }),
  );
  const firstFailure = failures[0];
  if (firstFailure !== undefined) {
    logAttendanceClaimWarning(
      runtime,
      "attendance claim revalidation skipped",
      {
        useCase,
        person,
        outcome: failures.length === items.length ? "unreadable" : "partial",
        category: dependencyCategory(firstFailure.reason),
        error: firstFailure.error,
      },
    );
  }
  return checked.filter(
    (item): item is AttendanceClaimEntry => item !== undefined,
  );
}

async function showAttendanceClaimRecordPage(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  record: AttendanceClaimScreenRecord,
  requestedPage: number,
  useCase: ProductUseCase,
  note?: string,
  validate = true,
  acknowledge = true,
): Promise<"empty" | "shown"> {
  let target = Math.max(0, requestedPage);
  if (validate) {
    // Каждый проход сбрасывает хотя бы одну строку страницы, поэтому цикл
    // конечен; пока страница не проверена целиком, экран не показывается.
    while (record.items.length > 0) {
      const page = paginate(record.items, target);
      const kept = await revalidateAttendanceItems(
        ctx,
        runtime,
        person,
        page.items,
        useCase,
      );
      if (kept.length === page.items.length) break;
      const keptIds = new Set(kept.map((item) => item.meetupId));
      const pageIds = new Set(page.items.map((item) => item.meetupId));
      record.items = record.items.filter(
        (item) => !pageIds.has(item.meetupId) || keptIds.has(item.meetupId),
      );
      if (record.items.length === 0) return "empty";
      target = Math.min(
        target,
        Math.max(0, Math.ceil(record.items.length / pageSize) - 1),
      );
    }
  }
  if (record.items.length === 0) return "empty";
  const page = paginate(record.items, target);
  record.page = page.page;
  const sent = await showScreen(
    ctx,
    attendanceClaimScreen({
      items: record.items,
      page: page.page,
      continueTo: record.continueTo,
      ...(note === undefined ? {} : { note }),
    }),
  );
  // Telegram мог отклонить правку, и `showScreen` прислал экран новым
  // сообщением: состояние страницы переезжает на фактически отправленное,
  // иначе следующее листание ответило бы «Экран устарел».
  if (sent !== undefined) {
    const previousKey = attendanceClaimScreenKey(ctx);
    const key = attendanceClaimScreenKey(
      ctx,
      ctx.chat?.id ?? ctx.callbackQuery?.message?.chat.id,
      sent.message_id,
    );
    if (key !== undefined && key !== previousKey) {
      if (previousKey !== undefined) {
        ctx.attendanceClaimScreens?.delete(previousKey);
      }
      rememberAttendanceClaimScreen(ctx, key, record);
    }
  }
  if (acknowledge) {
    await acknowledgeAttendanceItems(
      ctx,
      runtime,
      person,
      record,
      page.items,
      useCase,
    );
  }
  return "shown";
}

async function claimAttendanceOnEntry(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  telegramUsername: string | undefined,
  continueTo: Parent,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome | undefined> {
  const normalizedUsername = normalizeTelegramUsername(telegramUsername);
  // Пустой ник новых привязок не заводит, но Meetups по нему возвращает уже
  // привязанные неподтверждённые строки: после удаления ника человек не
  // теряет повторный показ экрана (ADR-088, п. 6).
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "claim-pending-attendance",
    normalizedUsername,
    ...rpcCall(ctx, useCase),
  });
  if (result.kind === "rejected") {
    if (result.reason === "meetups-not-configured") return undefined;
    logAttendanceClaimWarning(runtime, "attendance claim skipped", {
      useCase,
      person,
      outcome: result.reason,
      category: "unexpected",
      error: result.reason,
    });
    return undefined;
  }
  if (result.kind !== "attendance-claims") {
    const reason =
      result.kind === "dependency-rejected" ? result.reason : result.kind;
    logAttendanceClaimWarning(runtime, "attendance claim skipped", {
      useCase,
      person,
      outcome: reason,
      category:
        result.kind === "dependency-rejected"
          ? dependencyCategory(result.reason)
          : "unexpected",
      error:
        result.kind === "dependency-rejected" && result.reason === "invalid"
          ? errorText(result.cause)
          : reason,
    });
    return undefined;
  }
  if (result.claims.length === 0) return undefined;
  const loaded = await Promise.all(
    result.claims.map((claim) =>
      loadAttendanceClaim(ctx, runtime, person, claim, useCase),
    ),
  );
  const readable: AttendanceClaimEntry[] = [];
  const failed: { reason: string; error: string }[] = [];
  for (const item of loaded) {
    if (item.kind === "ok") readable.push(item.item);
    else if (item.kind === "failed") {
      failed.push({ reason: item.reason, error: item.error });
    }
  }
  if (failed.length > 0) {
    const first = failed[0];
    logAttendanceClaimWarning(runtime, "attendance claim meetups unreadable", {
      useCase,
      person,
      outcome: readable.length === 0 ? "unreadable" : "partial",
      category:
        first === undefined
          ? "dependency_unavailable"
          : dependencyCategory(first.reason),
      error: first?.error ?? "attendance_claim_meetup_unavailable",
    });
  }
  if (readable.length === 0) return undefined;
  const record: AttendanceClaimScreenRecord = {
    items: readable,
    continueTo,
    page: 0,
    ackedTokens: new Set(),
  };
  const sent = await showScreen(
    ctx,
    attendanceClaimScreen({
      items: record.items,
      page: 0,
      continueTo,
    }),
  );
  const key = attendanceClaimScreenKey(
    ctx,
    ctx.chat?.id ?? ctx.callbackQuery?.message?.chat.id,
    sent?.message_id ?? ctx.callbackQuery?.message?.message_id,
  );
  rememberAttendanceClaimScreen(ctx, key, record);
  await acknowledgeAttendanceItems(
    ctx,
    runtime,
    person,
    record,
    record.items.slice(0, pageSize),
    useCase,
  );
  return {
    level: "info",
    message: "attendance claims shown",
    result: "ok",
    use_case: useCase,
    identity_id: person.identityId,
  };
}

// Идущие события расширений (PER-669) — одно чтение с шёпотом `/events`
// (`current-events.ts`). Отказ Auction меню не роняет: кнопка и строка событий
// пропадают, а запись границы называет деградацию.
async function currentEvents(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  useCase: ProductUseCase,
): Promise<CurrentEvents> {
  return readCurrentEvents(runtime.auction, person, rpcCall(ctx, useCase));
}

// Видимые сходки для меню (PER-970): тот же список, что читает `/next`, без
// запросов за деталями встречи. Отказ источника — отдельное состояние меню,
// а не пустой список.
async function currentMenuMeetups(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  useCase: ProductUseCase,
): Promise<MenuMeetups> {
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "list-visible-meetups",
    ...rpcCall(ctx, useCase),
  });
  return result.kind === "meetup-list"
    ? { kind: "ok", meetups: result.meetups }
    : { kind: "unavailable" };
}

const menuBudgetMs = 1_500;

// Ответ работы или запасной, если работа не успела к сроку или отказала.
async function within<T>(
  work: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  try {
    return await Promise.race([work.catch(() => fallback), late]);
  } finally {
    clearTimeout(timer);
  }
}

// «События» (PER-669) — раздел под меню. Отказ Auction — кадр сбоя с
// «Повторить»: раздел только из событий и состоит.
async function openEvents(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  const events = await currentEvents(ctx, runtime, person, useCase);
  if (events.kind === "unavailable") {
    await showRefusal(ctx, unavailableText, exitRetry(toEvents.data));
    return {
      level: "error",
      message: "events rejected",
      result: "error",
      use_case: useCase,
      identity_id: person.identityId,
      error_category: "dependency_unavailable",
      error: "auction_unavailable",
    };
  }
  await showScreen(
    ctx,
    eventsScreen(
      events.events,
      runtime.communityTimeZone ?? "UTC",
      communityToday(ctx),
    ),
  );
  return {
    level: "info",
    message: "events sent",
    result: "ok",
    use_case: useCase,
  };
}

/**
 * «Подать заявку» под приветствием — единственное действие, которое ставит
 * заявку (PER-592, дополнение ADR-060 от 2026-10-12): `RequestAccess` в
 * очередь сообщества с именем для карточки модератора и кодом канала из
 * кнопки. Исход политики дерева тот же, что у прежнего входа на `/start`:
 * белый список, сработавший между приветствием и нажатием, открывает меню,
 * остальным — кадр ожидания, отказа или блокировки на месте приветствия.
 */
async function applyForHub(
  ctx: UpdateContext,
  runtime: BotRuntime,
  sourceCode: string | undefined,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "find_meetup";
  const from = ctx.from;
  if (from === undefined) {
    return unexpectedOutcome("sender is missing", undefined, useCase);
  }
  const answer = await runtime.identity.requestAccess(
    hubAccessRequest(
      {
        ...toResolveIdentityInput(BigInt(from.id), from.username),
        firstName: from.first_name,
      },
      sourceCode === undefined
        ? undefined
        : { kind: "source", code: sourceCode },
    ),
    rpcCall(ctx, useCase),
  );
  if (answer.kind !== "answered") {
    // «Повторить» несёт ту же кнопку: заявка идемпотентна, и повтор с тем же
    // кодом канала второй заявки не поставит.
    await showRefusal(
      ctx,
      unavailableText,
      new InlineKeyboard().text(
        retryLabel,
        ctx.callbackQuery?.data ?? applyData,
      ),
    );
    return identityFailureOutcome(answer, useCase);
  }
  const entry = decideHubEntry(answer);
  if (entry.kind === "unknown-outcome") {
    return replyFailClosed(ctx, {
      level: "error",
      message: "identity answered an unknown access request outcome",
      result: "error",
      use_case: useCase,
      identity_id: entry.identityId,
      error_category: "invariant",
      error: "access_request_outcome_unspecified",
    });
  }
  ctx.commandsPerson = entry.person;
  ctx.commandsBlocked = entry.access !== "admitted";
  if (entry.access !== "admitted") {
    // Код канала нужен кадру закрытой очереди: его кнопка — та же «Подать
    // заявку».
    return denyHubAccess(
      ctx,
      runtime,
      entry.access,
      entry.person,
      useCase,
      true,
      sourceCode,
    );
  }
  const claimed = await claimAttendanceOnEntry(
    ctx,
    runtime,
    entry.person,
    from.username,
    toMenu,
    useCase,
  );
  if (claimed !== undefined) {
    return claimed;
  }
  return openMenu(ctx, runtime, entry.person, useCase);
}

/**
 * Сообщение, которое бот не читает (PER-592): текст без ответа на вопрос,
 * незнакомая команда, файл. Есть открытый вопрос в этом чате — подсказка, как
 * на него ответить: реплай слетает в Web K и при нажатии мимо. Нет — куда
 * идти. Выход — «‹ Меню». Личность не разрешается: подсказке она не нужна.
 */
async function hintStray(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
): Promise<BoundaryOutcome> {
  const prefix = `${ctx.chat?.id ?? "unknown"}:`;
  const open = [...questions.keys()].some((key) => key.startsWith(prefix));
  const hint = strayHintText(open);
  await showScreen(ctx, {
    id: "hint",
    text: `${heading(hint.lead)} ${escapeHtml(hint.rest)}`,
    keyboard: withNav(new InlineKeyboard(), toMenu),
    format: "HTML",
    delivery: "new",
  });
  return {
    level: "info",
    message: open ? "stray answer hinted" : "stray message hinted",
    result: "ok",
  };
}

// «Помощь» — корень раздела: текст о боте — тот же, что приветствие входа, —
// и команды строками.
async function openHelp(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "start",
  });
  if (result.kind !== "message") {
    return unexpectedOutcome(
      `unexpected start result ${result.kind}`,
      undefined,
      useCase,
    );
  }
  await showScreen(
    ctx,
    helpScreen(person, result.text, {
      build: runtime.build ?? localBuild,
      ...(runtime.supportBotUsername === undefined
        ? {}
        : { supportBotUsername: runtime.supportBotUsername }),
      rewind: runtime.rewindUrl !== undefined,
    }),
  );
  return {
    level: "info",
    message: "help sent",
    result: "ok",
    use_case: useCase,
  };
}

async function openReleaseNotes(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  action: { token?: string; part?: number },
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  const summaryId =
    action.token === undefined ? undefined : tokenToUuid(action.token);
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-release-notes",
    ...(summaryId === undefined ? {} : { summaryId }),
    ...(action.part === undefined ? {} : { part: action.part }),
    ...rpcCall(ctx, useCase),
  });
  const retry = releasePostData(
    summaryId === undefined ? undefined : { summaryId, part: action.part ?? 1 },
  );
  if (result.kind === "release-post") {
    const screen = releasePostScreen(
      result,
      communityToday(ctx),
      runtime.communityTimeZone ?? "UTC",
    );
    if (screen === undefined) {
      await showRefusal(ctx, unavailableText, exitRetry(retry));
      return {
        level: "error",
        message: "release notes rejected",
        result: "error",
        use_case: useCase,
        error_category: "invariant",
        error: "release summary date",
      };
    }
    await showScreen(ctx, screen);
  } else if (result.kind === "release-empty") {
    await showScreen(ctx, releaseEmptyScreen());
  } else {
    await showRefusal(ctx, unavailableText, exitRetry(retry));
  }
  return screenBoundary(result, {
    ok: ["release-post", "release-empty"],
    okMessage: "release notes sent",
    rejectedMessage: "release notes rejected",
    useCase,
  });
}

// `/next` открывает карточку ближайшей сходки; нет ни одной — «Сходки» с их
// пустым текстом (решение владельца 10 октября 2026 года).
async function openNextMeetup(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  const list = await runtime.dispatcher.execute({
    identity: person,
    intent: "list-visible-meetups",
    ...rpcCall(ctx, useCase),
  });
  const nearest =
    list.kind === "meetup-list"
      ? nextMeetupOf(list.meetups, communityToday(ctx))
      : undefined;
  if (nearest === undefined) {
    await renderMeetupList(ctx, person, list);
    return screenBoundary(list, {
      ok: ["meetup-list"],
      okMessage: "meetup list sent",
      rejectedMessage: "meetup list rejected",
      useCase,
    });
  }
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-meetup",
    meetupId: nearest.id,
    ...rpcCall(ctx, useCase),
  });
  await renderMeetupCard(
    ctx,
    result,
    ctx.callbackQuery !== undefined,
    runtime.presentation ?? "rich",
  );
  return screenBoundary(result, {
    ok: ["meetup-card"],
    okMessage: "meetup card sent",
    rejectedMessage: "meetup card rejected",
    useCase,
    meetupId: nearest.id,
  });
}

// Карточка, которую представление собирает из результата формы или команды —
// правки, публикации, смены статуса, — переносит сходку, того же автора, что и
// карточка просмотра, и аукцион, который к результату дописал диспетчер: так
// она не отличается от карточки, открытой из списка.
function cardFrom(result: {
  meetup: MeetupSnapshot;
  people?: MeetupPeople;
  viewer?: MeetupViewer;
  attendees?: MeetupAttendeesSummary;
  auction?: MeetupAuctionView;
}): Extract<ExecuteResult, { kind: "meetup-card" }> {
  return {
    kind: "meetup-card",
    meetup: result.meetup,
    ...(result.people === undefined ? {} : { people: result.people }),
    ...(result.viewer === undefined ? {} : { viewer: result.viewer }),
    ...(result.attendees === undefined ? {} : { attendees: result.attendees }),
    ...(result.auction === undefined ? {} : { auction: result.auction }),
  };
}

// Аукцион ленты, когда тело — лента: у карточки лота и хронологии свой экран,
// и лента в них не читается (тот же порядок, что у `auctionScreen`).
function feedAuctionOf(body: AuctionScreenBody): string | undefined {
  if (
    body.blocks.some(
      (block) => block.kind === "lot" || block.kind === "history",
    )
  ) {
    return undefined;
  }
  const feed = body.blocks.find(
    (block): block is Extract<AuctionBlock, { kind: "feed" }> =>
      block.kind === "feed",
  );
  return feed?.auctionId;
}

// Настоящий аккаунт победителя проданного лота (PER-648). Identity отдаёт его
// только держателю права вести аукцион, и остальным вызов не делается: экран
// всё равно остался бы с псевдонимом. Имя, которое уже является ником, тоже
// спрашивается: снимок ника в аукционе заморожен и может разойтись с
// Telegram, а организатору нужен свежий аккаунт. Отказ, недоступность и
// проданного лота без имени — поля нет, карточка показывает то, что дал
// Auction.
async function soldWinnerUsername(
  runtime: BotRuntime,
  viewer: Viewer,
  body: AuctionScreenBody,
): Promise<string | undefined> {
  const resolve = runtime.identity.resolveParticipantUsername;
  if (resolve === undefined || !canRunAuctions(viewer)) return undefined;
  const lot = body.blocks.find(
    (block): block is Extract<AuctionBlock, { kind: "lot" }> =>
      block.kind === "lot",
  );
  const winnerId =
    lot?.status.kind === "sold" ? lot.status.winnerId : undefined;
  if (winnerId === undefined || lot?.participantName === undefined) {
    return undefined;
  }
  const result = await resolve({ identityId: viewer.identityId }, winnerId);
  return result.kind === "resolved" && result.telegramUsername !== ""
    ? result.telegramUsername
    : undefined;
}

// «Добавить лот» в ленте — пока онлайн-неделя не открыта (PER-468). Статус
// аукциона лента пакета не несёт, его знает пульт, поэтому для ленты
// администратора бот читает пульт тем же бюджетом действия. Отказ и
// недоступность пульта ряд не убирают: отказ после вопроса — то, что было и
// раньше, а ленту ронять не за что.
async function auctionAcceptsLots(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  auctionId: string,
): Promise<boolean> {
  const console = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-auction-console",
    auctionId,
    ...rpcCall(ctx, "view_auction"),
  });
  return console.kind === "auction-console"
    ? acceptsLots(console.console.status)
    : true;
}

// Меню «Расширения» сходки (PER-605; ADR-064, дополнение 2026-10-12): сходка
// из Meetups и её аукцион из Auction. Отказ Auction меню не роняет — меню
// называет его с повтором; отказ Meetups — тот же кадр, что у карточки.
async function openMeetupExtensions(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  token: string,
  useCase: ProductUseCase,
): Promise<BoundaryOutcome> {
  const meetupId = tokenToUuid(token);
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-meetup-extensions",
    meetupId,
    ...rpcCall(ctx, useCase),
  });
  if (result.kind === "meetup-card") {
    // Пара «аукцион — сходка» запоминается здесь: из неё корень аукциона
    // берёт свой возврат «‹ Расширения».
    if (result.auction?.kind === "open") {
      ctx.auctionParents?.remember(result.auction.auctionId, result.meetup.id);
    }
    await showScreen(
      ctx,
      extensionsScreen({
        meetup: result.meetup,
        auction: result.auction,
        // Модель прав M2 (PER-937): включение аукциона показывает и объясняет
        // только тому, кто ведёт эту сходку и держит право вести аукцион.
        manageable: result.viewer?.manages ?? false,
        canRunAuctions: canRunAuctions(person),
        ...(runtime.hall === undefined ? {} : { hall: runtime.hall }),
      }),
    );
  } else {
    await renderMeetupCard(ctx, result, true, runtime.presentation ?? "rich");
  }
  // Меню показано, но без аукциона: отказ Auction — сбой соседа в записи
  // границы, а не успех.
  if (result.kind === "meetup-card" && result.auction?.kind === "unavailable") {
    return {
      level: "warn",
      message: "meetup extensions sent without the auction",
      result: "error",
      use_case: useCase,
      meetup_id: meetupId,
      identity_id: person.identityId,
      error_category: "dependency_unavailable",
      error: "auction_unavailable",
    };
  }
  return screenBoundary(result, {
    ok: ["meetup-card"],
    okMessage: "meetup extensions sent",
    rejectedMessage: "meetup extensions rejected",
    useCase,
    meetupId,
  });
}

// «Включить аукцион» в меню «Расширения» сходки (PER-307, PER-605). Край
// показывает и пропускает кнопку держателю права вести аукцион (PER-654), а
// команду решает Auction, спрашивая Meetups. Ключ команды рождается на нажатие, а аукцион сходки один при
// любом их числе: повторное нажатие отвечает тем же аукционом.
async function enableAuction(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  token: string,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "enable_auction";
  const meetupId = tokenToUuid(token);
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "enable-auction",
    meetupId,
    opId: createUuidV7(),
    ...rpcCall(ctx, useCase),
  });
  if (result.kind === "auction-enabled") {
    ctx.auctionParents?.remember(result.auctionId, result.meetupId);
    // Исход — свой экран с кнопкой «Аукцион»: корень открывает она, а не этот
    // ответ, потому что read model Auction может ещё не увидеть аукцион.
    await showScreen(
      ctx,
      auctionEnabledScreen({
        meetupToken: token,
        auctionId: result.auctionId,
        alreadyExisted: result.alreadyExisted,
      }),
    );
    return {
      level: "info",
      message: result.alreadyExisted
        ? "auction already enabled"
        : "auction enabled",
      result: "ok",
      use_case: useCase,
      meetup_id: meetupId,
      identity_id: person.identityId,
    };
  }
  if (result.kind === "auction-refused") {
    const cancelled = result.reason === "meetup-cancelled";
    await showRefusal(
      ctx,
      cancelled ? auctionMeetupCancelledText : forbiddenText,
      exitToExtensions(token),
    );
    return {
      level: "warn",
      message: "auction enabling rejected",
      result: "error",
      use_case: useCase,
      meetup_id: meetupId,
      identity_id: person.identityId,
      error_category: cancelled ? "invariant" : "authorization",
      error: cancelled ? "meetup_cancelled" : "not_meetup_administrator",
    };
  }
  if (result.kind === "meetup-not-found") {
    await renderMeetupCard(ctx, result, true, runtime.presentation ?? "rich");
    return screenBoundary(result, {
      ok: [],
      okMessage: "auction enabled",
      rejectedMessage: "auction enabling rejected",
      useCase,
      meetupId,
    });
  }
  const forbidden =
    result.kind === "dependency-rejected" && result.reason === "forbidden";
  await showRefusal(
    ctx,
    forbidden ? forbiddenText : unavailableText,
    forbidden
      ? exitToExtensions(token)
      : exitRetry(`v1:manage:auction:${token}`),
  );
  return screenBoundary(result, {
    ok: [],
    okMessage: "auction enabled",
    rejectedMessage: "auction enabling rejected",
    useCase,
    meetupId,
  });
}

// Форма лота администратора (PER-319): кнопки «Добавить лот», «Изменить лот»
// и ряды экрана правки. Сюда доходит только администратор. Идентификатор
// нового лота рождается на нажатии и едет в кнопке вопроса ключом создания,
// поэтому ответ после рестарта и повторный ответ создают тот же лот.
async function handleLotFormCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: Extract<
    CallbackAction,
    {
      kind:
        | "lot-new"
        | "lot-form"
        | "lot-ask"
        | "lot-step-mode"
        | "lot-skip"
        | "lot-keep-step"
        | "lot-photos"
        | "lot-photo-remove"
        | "lot-photo-remove-confirm"
        | "lot-scope"
        | "lot-set-retry"
        | "lot-copy"
        | "lot-remove"
        | "lot-remove-confirm";
    }
  >,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_lot";
  const sent = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: useCase,
    identity_id: person.identityId,
  });
  if (action.kind === "lot-new") {
    await askLotQuestion(ctx, questions, {
      question: {
        kind: "new",
        auctionId: tokenToUuid(action.auction),
        lotId: newLotId(createUuidV7()),
      },
    });
    return sent("lot title requested");
  }
  const lotId = tokenToUuid(action.lot);
  // «Оставить шаг» (PER-714): новая цена из кнопки с прежним шагом лота одной
  // командой. Лот читает юзкейс: шаг берётся из чтения. Ключ рождается на
  // нажатие, как у ответа на вопрос о шаге: условия Auction заменяет целиком,
  // и повтор даёт тот же итог.
  if (action.kind === "lot-keep-step") {
    const kept = await runtime.dispatcher.execute({
      identity: person,
      intent: "keep-lot-step",
      lotId,
      priceRubles: action.price,
      opId: createUuidV7(),
      ...setScope(action.set),
      ...rpcCall(ctx, useCase),
    });
    if (kept.kind === "lot-form") {
      await showScreen(ctx, lotSavedScreen(kept.lot, lotSavedNote.terms));
      return sent("lot price saved with the kept step");
    }
    if (kept.kind === "lot-set-applied") {
      await showScreen(ctx, lotSetAppliedScreen(kept.lot, kept));
      return sent("lot set price saved with the kept step");
    }
    // Шага у лота в чтении нет — снова выбор способа с той же ценой.
    if (kept.kind === "lot-step-mode") {
      await showScreen(
        ctx,
        lotStepModeScreen(kept.lot, kept.priceRubles, undefined, action.set),
      );
      return sent("lot step mode requested again");
    }
    // Auction не принял прежний шаг с новой ценой — вопрос о шаге с причиной.
    if (kept.kind === "lot-ask") {
      await askLotQuestion(ctx, questions, {
        question: kept.question,
        lot: kept.lot,
        error: kept.error,
      });
      return sent("lot step asked after the kept step was refused");
    }
    return showLotFailure(ctx, kept, {
      person,
      retry: ctx.callbackQuery?.data,
    });
  }
  // «Да, убрать фото» (PER-715, PER-721): лот читает сам юзкейс — фото ищется
  // по отпечатку из кнопки. Отказ Auction — кадр отказа формы, а не сбоя.
  if (action.kind === "lot-photo-remove-confirm") {
    const removed = await runtime.dispatcher.execute({
      identity: person,
      intent: "remove-lot-photo",
      lotId,
      photoPrint: action.print,
      ...rpcCall(ctx, useCase),
    });
    if (removed.kind === "lot-form") {
      await showScreen(
        ctx,
        lotPhotoSavedScreen(
          removed.lot,
          removed.saved === "photo-missing" ? "photo-missing" : "photo-removed",
        ),
      );
      return sent("lot photo removed");
    }
    return showLotFailure(ctx, removed, {
      person,
      retry: ctx.callbackQuery?.data,
    });
  }
  // «Да, удалить лот» (PER-716): ключ рождается на нажатие; повтор после
  // удаления Auction отвечает «лота в реестре нет», и исход тот же.
  if (action.kind === "lot-remove-confirm") {
    const removed = await runtime.dispatcher.execute({
      identity: person,
      intent: "remove-lot",
      lotId,
      opId: createUuidV7(),
      ...rpcCall(ctx, useCase),
    });
    if (removed.kind === "lot-removed") {
      await showScreen(ctx, lotRemovedScreen(removed));
      return sent(
        removed.already === true ? "lot already removed" : "lot removed",
      );
    }
    return showLotFailure(ctx, removed, {
      person,
      retry: ctx.callbackQuery?.data,
    });
  }
  // «Повторить для оставшихся» (PER-716): значение поля юзкейс берёт у лота и
  // разносит по сету заново.
  if (action.kind === "lot-set-retry") {
    const retried = await runtime.dispatcher.execute({
      identity: person,
      intent: "retry-lot-set",
      lotId,
      field: action.field,
      ...(action.print === undefined ? {} : { photoPrint: action.print }),
      opId: createUuidV7(),
      ...rpcCall(ctx, useCase),
    });
    if (retried.kind === "lot-set-applied") {
      await showScreen(ctx, lotSetAppliedScreen(retried.lot, retried));
      return sent("lot set edit retried");
    }
    if (retried.kind === "lot-form") {
      await showScreen(ctx, lotFormScreen(retried.lot));
      return sent("lot form sent: nothing to spread over the set");
    }
    return showLotFailure(ctx, retried, {
      person,
      retry: ctx.callbackQuery?.data,
    });
  }
  // Способ шага выбран (PER-491): цена уже принята и едет в кнопке, поэтому
  // лот читать не нужно — спрашивается сам шаг.
  // Реестр аукциона (PER-716) читается только там, где он нужен экрану:
  // форме, экрану фото, выбору правки сета, копиям, удалению и вопросу правки
  // сета.
  const needsRegistry =
    action.kind === "lot-form" ||
    action.kind === "lot-photos" ||
    action.kind === "lot-scope" ||
    action.kind === "lot-copy" ||
    action.kind === "lot-remove" ||
    ((action.kind === "lot-ask" || action.kind === "lot-step-mode") &&
      action.set === true);
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-lot-form",
    lotId,
    ...(needsRegistry ? { registry: true as const } : {}),
    ...rpcCall(ctx, useCase),
  });
  if (result.kind !== "lot-form") {
    return showLotFailure(ctx, result, {
      person,
      retry: ctx.callbackQuery?.data,
    });
  }
  if (action.kind === "lot-form") {
    await showScreen(ctx, lotFormScreen(result.lot));
    return sent("lot form sent");
  }
  const registry = result.lot.registry;
  // «Копировать» (PER-716): кнопка стоит, пока реестр открыт и лот вне сета,
  // но старая остаётся в чате. Реестр не прочитан — вопрос задаётся, а
  // решает ответ.
  if (action.kind === "lot-copy") {
    if (registry?.open === false) {
      return showLotFailure(
        ctx,
        { kind: "lot-refused", reason: "lots-frozen", lotId },
        { person },
      );
    }
    if (registry?.set !== undefined) {
      return showLotFailure(
        ctx,
        {
          kind: "lot-refused",
          reason: "lot-in-set",
          lotId,
          setName: registry.set.name,
        },
        { person },
      );
    }
    await askLotQuestion(ctx, questions, {
      question: { kind: "copies", lotId },
      lot: result.lot,
    });
    return sent("lot copies count requested");
  }
  // «Удалить лот» (PER-716): подтверждение, пока реестр открыт. Подделанное
  // «Да» после открытия недели получит отказ Auction.
  if (action.kind === "lot-remove") {
    if (registry?.open === false) {
      return showLotFailure(
        ctx,
        { kind: "lot-refused", reason: "removal-frozen", lotId },
        { person },
      );
    }
    await showScreen(ctx, lotRemoveConfirmScreen(result.lot));
    return sent("lot removal confirmation sent");
  }
  // Фото пропущено — цепочка нового лота кончилась (PER-618): тот же итог,
  // что после принятого фото. Вопрос удалён до чтения, итог — новым
  // сообщением.
  if (action.kind === "lot-skip") {
    await showScreen(ctx, lotSavedScreen(result.lot, lotSavedNote.ready));
    return sent("lot photo skipped");
  }
  // Экран «Фото лота» и «Убрать фото N» (PER-721). У проданного лота правок
  // нет, а фото, которого на этом месте уже нет, подтверждать нечего —
  // открывается экран фото, каким он стал.
  if (action.kind === "lot-photos" || action.kind === "lot-photo-remove") {
    if (isSold(result.lot.terms)) {
      return showLotFailure(
        ctx,
        { kind: "lot-refused", reason: "lot-sold", lotId },
        { person },
      );
    }
    const photo =
      action.kind === "lot-photo-remove"
        ? result.lot.photos[action.index - 1]
        : undefined;
    if (action.kind === "lot-photo-remove" && photo !== undefined) {
      await showScreen(
        ctx,
        lotPhotoRemoveConfirmScreen(result.lot, action.index, photo.print),
      );
      return sent("lot photo removal confirmation sent");
    }
    await showScreen(ctx, lotPhotosScreen(result.lot));
    return sent("lot photos sent");
  }
  // Способ шага выбран (PER-491): цена едет в кнопке. Условия могли замерзнуть
  // между ценой и этим нажатием — отказ приходит здесь, до вопроса, а не после
  // ответа, как у ряда цены.
  if (action.kind === "lot-step-mode") {
    if (result.lot.terms.kind === "closed") {
      return showLotFailure(
        ctx,
        { kind: "lot-refused", reason: "terms-closed", lotId },
        { person },
      );
    }
    await askLotQuestion(ctx, questions, {
      question: {
        kind: "step",
        lotId,
        priceRubles: action.price,
        mode: action.mode,
        ...chained(action.chain),
        ...setScope(action.set),
      },
      lot: result.lot,
    });
    return sent("lot step requested");
  }
  // Рядов полей у проданного лота нет; старая кнопка получает отказ до
  // вопроса (решение владельца 15 октября 2026 года).
  if (isSold(result.lot.terms)) {
    return showLotFailure(
      ctx,
      { kind: "lot-refused", reason: "lot-sold", lotId },
      { person },
    );
  }
  // Ряд цены на экране правки стоит, пока условия открыты; старая кнопка под
  // лотом в торгах получает отказ до вопроса, а не после двух ответов.
  if (action.field === "price" && result.lot.terms.kind === "closed") {
    return showLotFailure(
      ctx,
      { kind: "lot-refused", reason: "terms-closed", lotId },
      { person },
    );
  }
  // Поле лота полного сета (PER-716): сначала выбор «Только этот лот» или
  // «Все лоты сета». Сет разобрали, пока висела кнопка, — вопрос одного лота.
  if (
    action.kind === "lot-scope" &&
    registry?.set !== undefined &&
    registry.set.size >= 2
  ) {
    await showScreen(
      ctx,
      lotScopeScreen(result.lot, registry.set, action.field),
    );
    return sent("lot edit scope requested");
  }
  const tail =
    action.kind === "lot-ask"
      ? { ...chained(action.chain), ...setScope(action.set) }
      : {};
  // Фото, как и тексты, меняется и после старта торгов до продажи (ADR-057). Кнопка
  // цепочки нового лота (PER-618) — «Ввести заново» под ней — задаёт вопрос
  // цепочки.
  await askLotQuestion(ctx, questions, {
    question:
      action.field === "price"
        ? { kind: "price", lotId, ...tail }
        : action.field === "image"
          ? { kind: "image", lotId, ...tail }
          : {
              kind: "text",
              field: action.field,
              lotId,
              ...setScope(action.kind === "lot-ask" ? action.set : undefined),
            },
    lot: result.lot,
  });
  return sent("lot field requested");
}

// Признак цепочки нового лота (PER-618) полем вопроса: нет — нет и поля.
function chained(chain: boolean | undefined): { chain?: true } {
  return chain === true ? { chain: true } : {};
}

// Хвост кнопки повтора вопроса формы лота: цепочка (PER-618) или правка
// всех лотов сета (PER-716).
function stepScope(step: { chain?: true; set?: true }): boolean | "set" {
  return step.set === true ? "set" : step.chain === true;
}

// Признак правки всех лотов сета (PER-716) полем вопроса или запроса.
function setScope(set: boolean | undefined): { set?: true } {
  return set === true ? { set: true } : {};
}

// Идёт ли вопрос цепочкой нового лота (PER-618).
function inChain(question: LotQuestion): boolean {
  return (
    question.kind !== "new" &&
    question.kind !== "text" &&
    question.kind !== "copies" &&
    question.chain === true
  );
}

// Правит ли вопрос все лоты сета (PER-716).
function inSet(question: LotQuestion): boolean {
  return (
    question.kind !== "new" &&
    question.kind !== "copies" &&
    question.set === true
  );
}

// Вопрос, который юзкейс вернул заново, остаётся в цепочке или в правке сета,
// если в ней был отвеченный: проверка цены признаков не читает и не
// возвращает.
function keepChain(question: LotQuestion, answered: LotQuestion): LotQuestion {
  const chain = inChain(answered);
  const set = inSet(answered);
  if (!chain && !set) return question;
  switch (question.kind) {
    case "price":
    case "step":
    case "image":
      return { ...question, ...chained(chain), ...setScope(set) };
    case "text":
      return { ...question, ...setScope(set) };
    case "new":
    case "copies":
      return question;
    default: {
      const _exhaustive: never = question;
      return _exhaustive;
    }
  }
}

// Лот глазами участника (PER-512): снимок читается правом администратора, как
// у формы, тело — `previewLot` аукционного дерева, а вёрстка и фото — та же
// доставка, что у карточки участника. Возврат — в форму.
async function handleLotPreviewCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  lotPhotos: LotPhotos,
  person: Person,
  token: string,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_lot";
  // Без клиента Auction карточку нарисовать нечем: отказ до чтения лота и
  // без «Повторить», который не помог бы.
  if (runtime.auction === undefined) {
    return showLotFailure(
      ctx,
      { kind: "rejected", reason: "auction-not-configured" },
      { person },
    );
  }
  const lotId = tokenToUuid(token);
  const result = await runtime.dispatcher.execute({
    identity: person,
    intent: "view-lot-preview",
    lotId,
    ...rpcCall(ctx, useCase),
  });
  if (result.kind !== "lot-preview") {
    return showLotFailure(ctx, result, {
      person,
      retry: ctx.callbackQuery?.data,
    });
  }
  const ports = runtime.auction.screenPorts(rpcCall(ctx, useCase));
  const viewer = viewerOf(person);
  const body = await previewLot({
    auction: ports.auction,
    viewer,
    lot: result.lot,
  });
  const { note: photoNote } = await deliverAuctionScreen(ctx, {
    view: {
      body,
      rootParent: toMeetups,
      presentation: runtime.presentation ?? "rich",
      timeZone: runtime.communityTimeZone ?? "UTC",
      today: communityToday(ctx),
      preview: { name: "Изменить лот", data: lotFormData(token) },
    },
    lotPhotos,
    image: ports.image,
    viewer,
    logger: runtime.logger,
  });
  return {
    level: "info",
    message:
      photoNote === undefined
        ? "lot preview sent"
        : `lot preview sent; ${photoNote}`,
    result: "ok",
    use_case: useCase,
    identity_id: person.identityId,
  };
}

// `replaces` — номер прежнего вопроса: его закрывает новый, когда уже ушёл.
function askLotQuestion(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    question: LotQuestion;
    lot?: LotFormView | undefined;
    error?: LotAskError | undefined;
    maxImageBytes?: number | undefined;
    suggestedTiers?: LotTierView[] | undefined;
    replaces?: number | undefined;
    // Что уже сделано, строкой над вопросом цепочки нового лота (PER-618).
    lead?: string | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "lot",
    question: ask.question,
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      lotAskErrorText(ask.error, ask),
      ask.replaces,
    );
  }
  // Фото в цепочке нового лота можно пропустить (PER-618): кнопка стоит над
  // «Отменой» и, как она, уводит от вопроса. Убирают фото на экране «Фото
  // лота» (PER-721), а не под вопросом.
  const photoAction =
    ask.question.kind === "image" && ask.question.chain === true
      ? {
          text: skipPhotoLabel,
          data: lotSkipData(uuidToToken(ask.question.lotId)),
        }
      : undefined;
  return askQuestion(
    ctx,
    questions,
    pending,
    lotQuestionText(ask.question, ask.lot, ask.lead),
    ask.replaces,
    photoAction,
  );
}

// Команда формы по шагу вопроса. Ключ команды создания — идентификатор самого
// лота: он один на вопрос, поэтому повторный ответ и ответ после рестарта
// Auction узнаёт как повтор `AddLot`, а не как вторую команду. Ключ условий
// торгов рождается на каждый ответ: в кнопку вопроса о шаге он не помещается,
// а условия Auction заменяет целиком, и повтор даёт тот же итог.
function lotAnswerRequest(
  question: Exclude<LotQuestion, { kind: "image" }>,
  value: string,
  call: { identity: Person } & RpcMetadata,
): ExecuteRequest {
  switch (question.kind) {
    case "new":
      return {
        ...call,
        intent: "create-lot",
        auctionId: question.auctionId,
        lotId: question.lotId,
        title: value,
        opId: question.lotId,
      };
    case "text":
      return {
        ...call,
        intent: "set-lot-text",
        lotId: question.lotId,
        field: question.field,
        value,
        ...setScope(question.set),
      };
    case "price":
      return {
        ...call,
        intent: "check-lot-price",
        lotId: question.lotId,
        value,
      };
    case "step":
      return {
        ...call,
        intent: "set-lot-terms",
        lotId: question.lotId,
        priceRubles: question.priceRubles,
        mode: question.mode,
        value,
        opId: createUuidV7(),
        ...setScope(question.set),
      };
    // Копии (PER-716): лоты и сет выведены из исходного лота, поэтому
    // повторный ответ после сбоя дозаводит недостающее.
    case "copies":
      return {
        ...call,
        intent: "copy-lot",
        lotId: question.lotId,
        value,
        opId: createUuidV7(),
      };
    default: {
      const _exhaustive: never = question;
      return _exhaustive;
    }
  }
}

// Итог ответа на вопрос формы лота (дизайн-код, «Доставка»): экран правки с
// заметкой одним новым сообщением, следующий вопрос либо тот же заново.
async function renderLotAnswer(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  result: ExecuteResult,
  answer: { person: Person; answered: LotQuestion; replyId: number },
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_lot";
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: useCase,
    identity_id: answer.person.identityId,
  });
  const chain = inChain(answer.answered);
  // Цепочка нового лота (PER-618): после названия — цена, после цены и шага —
  // фото. Лот, у которого условия уже заданы или закрыты, — повторный ответ на
  // вопрос о названии — цепочку не начинает: правка идёт экраном исхода.
  if (
    result.kind === "lot-form" &&
    answer.answered.kind === "new" &&
    result.lot.terms.kind === "unset"
  ) {
    await askLotQuestion(ctx, questions, {
      question: { kind: "price", lotId: result.lot.lotId, chain: true },
      lead: lotChainLead.created,
    });
    return handled("lot price requested in the chain");
  }
  if (result.kind === "lot-form" && chain && result.saved === "terms") {
    await askLotQuestion(ctx, questions, {
      question: { kind: "image", lotId: result.lot.lotId, chain: true },
      lead: lotChainLead.terms,
    });
    return handled("lot photo requested in the chain");
  }
  if (result.kind === "lot-set-applied") {
    await showScreen(ctx, lotSetAppliedScreen(result.lot, result));
    return handled("lot set edit applied");
  }
  if (result.kind === "lot-copies") {
    await showScreen(ctx, lotCopiesScreen(result.lot, result));
    return handled("lot copied into a set");
  }
  if (result.kind === "lot-form") {
    await showScreen(
      ctx,
      result.saved === undefined
        ? lotFormScreen(result.lot)
        : result.saved === "photo-added" ||
            result.saved === "photo-removed" ||
            result.saved === "photo-missing"
          ? lotPhotoSavedScreen(result.lot, result.saved)
          : lotSavedScreen(result.lot, lotSavedNote[result.saved]),
    );
    return handled("lot form answer saved");
  }
  // Цена принята — спрашивается способ шага (PER-491) отдельным экраном:
  // вопрос о шаге предполагает текст, а способ — выбор кнопкой.
  if (result.kind === "lot-step-mode") {
    await showScreen(
      ctx,
      lotStepModeScreen(
        result.lot,
        result.priceRubles,
        chain,
        inSet(answer.answered),
      ),
    );
    return handled("lot step mode requested");
  }
  if (result.kind === "lot-ask") {
    await askLotQuestion(ctx, questions, {
      question: keepChain(result.question, answer.answered),
      lot: result.lot,
      error: result.error,
      maxImageBytes: result.maxImageBytes,
      suggestedTiers: result.suggestedTiers,
      replaces: answer.replyId,
    });
    return handled(
      result.error === undefined
        ? "lot form next step requested"
        : "lot form answer asked again",
    );
  }
  return showLotFailure(ctx, result, {
    person: answer.person,
    answered: answer.answered,
  });
}

// Ответ на вопрос о фото лота (PER-452). Фото скачивается здесь, на краю: путь
// файла даёт `getFile`, байты — порт скачивания, а юзкейс получает только
// байты. Не фото и альбом — тот же вопрос с причиной, без Auction. Telegram
// файл не отдал или Auction не ответил вовремя — тоже (PER-728): фото можно
// прислать ещё раз, а повтор второго фото не заводит — `photoId` выводится из
// лота и байтов.
async function answerLotPhoto(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  photos: { files: TelegramFiles; albums: SeenAlbums },
  answer: {
    person: Person;
    question: Extract<LotQuestion, { kind: "image" }>;
    replyId: number;
    answered: (result?: ExecuteResult) => Promise<void>;
  },
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_lot";
  const identity = { identity_id: answer.person.identityId };
  // Альбом приходит сообщением на каждый снимок, и каждый снимок — своё фото
  // (PER-721). Отказ на одном снимке — один на альбом: остальные снимки этого
  // альбома бот дальше не читает.
  const group = ctx.message?.media_group_id;
  const refuseAlbum = () => {
    if (group !== undefined) photos.albums.remember(group);
  };
  const askAgain = async (error: LotAskError, message: string) => {
    refuseAlbum();
    await askLotQuestion(ctx, questions, {
      question: answer.question,
      error,
      replaces: answer.replyId,
    });
    return {
      level: "info",
      message,
      result: "ok",
      use_case: useCase,
      ...identity,
    } satisfies BoundaryOutcome;
  };
  const input = parseLotPhoto(ctx.message);
  if (input.kind === "not-photo") {
    // Видео или документ внутри альбома, фото которого уже добавлены: снимок
    // пропускается, а не отменяет принятое отказом.
    if (group !== undefined && photos.albums.outcomeOf(group) !== undefined) {
      return {
        level: "info",
        message: "lot photo album item skipped: not a photo",
        result: "ok",
        use_case: useCase,
        ...identity,
      };
    }
    return askAgain("photo-needed", "lot photo answer asked again");
  }
  // Скачивание — тоже ожидание человека: «печатает…» идёт с него.
  ctx.waiting?.begin();
  const downloaded = await downloadPhoto(ctx, photos.files, input.fileId);
  if (downloaded.kind === "failed") {
    refuseAlbum();
    await askLotQuestion(ctx, questions, {
      question: answer.question,
      error: "photo-unavailable",
      replaces: answer.replyId,
    });
    return {
      level: "warn",
      message: "lot photo download failed",
      result: "error",
      use_case: useCase,
      ...identity,
      error_category:
        downloaded.reason === "timeout" ? "timeout" : "dependency_unavailable",
      error: downloaded.cause.message,
    };
  }
  const result = await runtime.dispatcher.execute({
    identity: answer.person,
    intent: "add-lot-photo",
    lotId: answer.question.lotId,
    photoId: lotPhotoIdOf(answer.question.lotId, downloaded.bytes),
    image: downloaded.bytes,
    ...setScope(answer.question.set),
    ...afterTelegram(rpcCall(ctx, useCase)),
  });
  if (retryable(result)) {
    refuseAlbum();
    await askLotQuestion(ctx, questions, {
      question: answer.question,
      error: "photo-not-saved",
      replaces: answer.replyId,
    });
    return {
      level: "warn",
      message: "lot photo not saved",
      result: "error",
      use_case: useCase,
      ...identity,
      error_category:
        result.kind === "dependency-rejected" && result.reason === "timeout"
          ? "timeout"
          : "dependency_unavailable",
      error: "add_lot_photo_failed",
    };
  }
  // Исход добавления — один экран на альбом: следующий снимок правит экран
  // предыдущего, и число фото растёт на месте. У правки всего сета (PER-716)
  // исход — «Применено к K из M»; исход с непрошедшими лотами приходит своим
  // сообщением и не правится следующим снимком: его «Повторить для
  // оставшихся» несёт своё фото, и удачный снимок после не прячет его.
  if (
    (result.kind === "lot-form" && result.saved === "photo-added") ||
    result.kind === "lot-set-applied"
  ) {
    const screen =
      result.kind === "lot-set-applied"
        ? lotSetAppliedScreen(result.lot, result)
        : inChain(answer.question)
          ? lotSavedScreen(result.lot, lotSavedNote.ready)
          : lotPhotoSavedScreen(result.lot, "photo-added");
    const partial =
      result.kind === "lot-set-applied" && result.missed.length > 0;
    const before =
      group === undefined || partial
        ? undefined
        : photos.albums.outcomeOf(group);
    const shown = await showScreen(
      ctx,
      before === undefined ? screen : { ...screen, editOf: before },
    );
    if (group !== undefined && shown !== undefined && !partial) {
      photos.albums.rememberOutcome(group, shown.message_id);
    }
    await answer.answered(result);
    return {
      level: "info",
      message: "lot photo added",
      result: "ok",
      use_case: useCase,
      ...identity,
    };
  }
  if (result.kind !== "lot-form") refuseAlbum();
  const outcome = await renderLotAnswer(ctx, questions, result, {
    person: answer.person,
    answered: answer.question,
    replyId: answer.replyId,
  });
  if (result.kind !== "lot-ask") await answer.answered(result);
  return outcome;
}

/** Свой срок `getFile` у ответа фото (PER-728): обычно Telegram отвечает за доли секунды. */
export const getFileTimeoutMs = 5_000;

// Путь файла у Telegram, затем байты. Отказ `getFile` — тоже отказ скачивания:
// человеку он говорит одно и то же. Залипший или сетевой отказ `getFile`
// повторяется один раз (PER-728): Telegram эпизодически отвечает на него за
// 6–12 секунд, а повтор обычно проходит сразу. Отказ Telegram по самому файлу
// повтор не исправит.
async function downloadPhoto(
  ctx: UpdateContext,
  files: TelegramFiles,
  fileId: string,
): Promise<FileDownload> {
  let path = await filePathOf(ctx, fileId);
  if (path.kind === "failed" && path.again) {
    path = await filePathOf(ctx, fileId);
  }
  if (path.kind === "failed") return path.failure;
  return files.download(path.path);
}

type FilePath =
  | { kind: "ok"; path: string }
  | {
      kind: "failed";
      again: boolean;
      failure: Extract<FileDownload, { kind: "failed" }>;
    };

async function filePathOf(
  ctx: UpdateContext,
  fileId: string,
): Promise<FilePath> {
  const failed = (
    again: boolean,
    reason: "timeout" | "unavailable",
    message: string,
  ): FilePath => ({
    kind: "failed",
    again,
    failure: { kind: "failed", reason, cause: new Error(message) },
  });
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  // Срок держит свой таймер, а не только сигнал: ответ, который транспорт не
  // оборвал по сигналу, ожидание всё равно не держит.
  const expired = new Promise<"expired">((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve("expired");
    }, getFileTimeoutMs);
  });
  try {
    const file = await Promise.race([
      // Сигнал обрывает и сам запрос: иначе брошенный `getFile` висел бы до
      // собственного таймаута grammY. Тип сигнала у grammY — из полифилла.
      ctx.api.getFile(
        fileId,
        controller.signal as Parameters<UpdateContext["api"]["getFile"]>[1],
      ),
      expired,
    ]);
    if (file === "expired") {
      return failed(
        true,
        "timeout",
        `getFile timed out after ${getFileTimeoutMs} ms`,
      );
    }
    return file.file_path === undefined
      ? failed(false, "unavailable", "getFile answered without file_path")
      : { kind: "ok", path: file.file_path };
  } catch (cause) {
    if (controller.signal.aborted) {
      return failed(
        true,
        "timeout",
        `getFile timed out after ${getFileTimeoutMs} ms`,
      );
    }
    return cause instanceof GrammyError
      ? failed(false, "unavailable", `getFile failed: ${cause.description}`)
      : failed(
          true,
          "unavailable",
          `getFile failed: ${cause instanceof HttpError ? "network" : "unknown"}`,
        );
  } finally {
    clearTimeout(timer);
  }
}

// Бюджет действия у ответа фото отсчитывается после скачивания (PER-728):
// вызовы Telegram в бюджет сервисов не входят (дизайн-код, «Ожидание»), и
// медленный `getFile` не съедает дедлайн `AddLotPhoto`.
function afterTelegram(call: RpcMetadata): RpcMetadata {
  return call.deadlineAt === undefined
    ? call
    : { ...call, deadlineAt: Date.now() + actionBudgetMs };
}

// Отказ формы лота: кадр с выходом туда, где видно текущее состояние. Сбой
// Auction на ответе оставляет вопрос открытым и просит прислать ответ ещё раз;
// на нажатии — предлагает повторить его.
async function showLotFailure(
  ctx: UpdateContext,
  result: ExecuteResult,
  context: {
    person: Person;
    retry?: string | undefined;
    answered?: LotQuestion;
  },
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_lot";
  const identity = { identity_id: context.person.identityId };
  if (result.kind === "lot-refused") {
    const exit =
      result.reason === "not-administrator" ||
      result.reason === "auction-not-found"
        ? exitToMeetups()
        : result.reason === "lot-not-found"
          ? // Чтения Auction отстают от команды: лот, который форма только что
            // завела, они могут не знать и после окна ожидания юзкейса
            // (PER-471). Нажатие можно повторить.
            context.retry === undefined
            ? exitToMeetups()
            : exitRetry(context.retry)
          : result.lotId !== undefined
            ? withNav(new InlineKeyboard(), toLot(result.lotId))
            : result.auctionId !== undefined
              ? withNav(new InlineKeyboard(), toLots(result.auctionId))
              : exitToMeetups();
    await showRefusal(
      ctx,
      result.reason === "not-administrator"
        ? forbiddenText
        : result.reason === "lot-in-set" && result.setName !== undefined
          ? lotInSetText(result.setName)
          : result.reason === "photo-limit" && result.maxPhotos !== undefined
            ? photoLimitText(result.maxPhotos)
            : lotRefusalText[result.reason],
      exit,
    );
    return {
      level: "warn",
      message: "lot form rejected",
      result: "error",
      use_case: useCase,
      ...identity,
      error_category:
        result.reason === "not-administrator"
          ? "authorization"
          : result.reason === "lot-not-found" ||
              result.reason === "auction-not-found"
            ? "visibility"
            : "invariant",
      error: result.reason.replaceAll("-", "_"),
    };
  }
  const forbidden =
    result.kind === "dependency-rejected" && result.reason === "forbidden";
  await showRefusal(
    ctx,
    forbidden
      ? forbiddenText
      : context.answered !== undefined && retryable(result)
        ? lotSaveRetryText
        : unavailableText,
    forbidden || context.retry === undefined
      ? exitToMeetups()
      : exitRetry(context.retry),
  );
  return {
    ...screenBoundary(result, {
      ok: [],
      okMessage: "lot form handled",
      rejectedMessage: "lot form rejected",
      useCase,
    }),
    ...identity,
  };
}

// «Включить аукцион» от человека без права вести аукцион (PER-654).
async function refuseEnableAuction(
  ctx: UpdateContext,
  person: Person,
  token: string,
): Promise<BoundaryOutcome> {
  await showRefusal(ctx, forbiddenText, exitToExtensions(token));
  return {
    level: "warn",
    message: "auction enabling rejected",
    result: "error",
    use_case: "enable_auction",
    identity_id: person.identityId,
    error_category: "authorization",
    error: "enable_auction_forbidden",
  };
}

// Кнопка или ответ формы лота от человека без права вести аукцион.
async function refuseLotForm(
  ctx: UpdateContext,
  person: Person,
): Promise<BoundaryOutcome> {
  await showRefusal(ctx, forbiddenText, exitToMeetups());
  return {
    level: "warn",
    message: "lot form rejected",
    result: "error",
    use_case: "manage_lot",
    identity_id: person.identityId,
    error_category: "authorization",
    error: "lot_form_forbidden",
  };
}

// Пульт аукциона администратора (PER-320). Сюда доходит только
// администратор. Своего состояния у пульта нет: каждое нажатие читает пульт
// у Auction заново, а ключ открытия недели рождается на подтверждении и едет
// в его «Да».
async function handleConsoleCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: Extract<
    CallbackAction,
    {
      kind:
        | "console-view"
        | "console-week"
        | "console-raffle"
        | "console-raffle-remove"
        | "console-raffle-prize"
        | "console-raffle-prize-remove"
        | "console-payment-term"
        | "console-final"
        | "console-final-time"
        | "console-final-time-remove"
        | "console-visibility"
        | "console-open"
        | "console-confirm"
        | "console-discard"
        | "console-discard-confirm"
        | "console-cancel"
        | "console-cancel-confirm"
        | "console-mark"
        | "console-lineup"
        | "console-lineup-confirm"
        | "console-start-final"
        | "console-next-lot"
        | "console-open-ask"
        | "console-ask"
        | "console-close"
        | "console-close-confirm"
        | "console-windows"
        | "console-day-summary"
        | "console-window"
        | "console-window-ask"
        | "console-window-lot"
        | "console-window-remove"
        | "console-window-launch"
        | "console-window-launch-lot"
        | "console-window-launch-go"
        | "console-window-launch-page"
        | "console-sets"
        | "console-set-ask"
        | "console-set"
        | "console-set-lot"
        | "console-set-delete"
        | "console-set-delete-confirm"
        | "console-layout"
        | "console-layout-list"
        | "console-layout-lot"
        | "console-layout-lot-move"
        | "console-layout-lot-place"
        | "console-section-ask"
        | "console-section-move"
        | "console-section-delete"
        | "console-section-delete-confirm";
    }
  >,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  const auctionId = tokenToUuid(action.auction);
  const call = {
    identity: person,
    auctionId,
    ...rpcCall(ctx, useCase),
  };
  const render = (
    result: ExecuteResult,
    page = 0,
    sort = defaultConsoleSort,
    section?: ConsoleSection,
  ) =>
    renderConsoleResult(ctx, runtime, result, {
      person,
      questions,
      page,
      sort,
      ...(section === undefined ? {} : { section }),
      retry: ctx.callbackQuery?.data,
    });
  switch (action.kind) {
    // Экран под пультом (PER-802) — то же чтение пульта с разделом.
    case "console-view":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-auction-console",
          ...(action.section === "payment" ? { payment: true as const } : {}),
        }),
        action.page,
        action.sort,
        action.section,
      );
    case "console-week":
      // Можно ли ещё менять сроки, решает юзкейс: вопрос либо пульт с причиной.
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "ask-auction-week",
        }),
      );
    // Розыгрыш (PER-593): можно ли ещё менять момент, решает юзкейс. Ключ
    // снятия рождается на нажатие: конфигурацию Auction заменяет целиком, и
    // повтор даёт тот же итог.
    case "console-raffle":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "ask-auction-raffle",
        }),
        0,
        defaultConsoleSort,
        "raffle",
      );
    case "console-raffle-remove":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "remove-auction-raffle",
          opId: createUuidV7(),
        }),
        0,
        defaultConsoleSort,
        "raffle",
      );
    // Приз розыгрыша (PER-649): живёт рядом с моментом, поэтому и вопрос, и
    // снятие решает юзкейс по прочитанной конфигурации.
    case "console-raffle-prize":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "ask-auction-raffle-prize",
        }),
        0,
        defaultConsoleSort,
        "raffle",
      );
    case "console-raffle-prize-remove":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "remove-auction-raffle-prize",
          opId: createUuidV7(),
        }),
        0,
        defaultConsoleSort,
        "raffle",
      );
    // Срок оплаты счёта (PER-722): вопрос решает юзкейс по прочитанной
    // конфигурации — без сроков недели вопроса нет.
    case "console-payment-term":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "ask-auction-payment-term",
        }),
      );
    case "console-final":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "set-auction-final",
          final: action.final,
          opId: createUuidV7(),
        }),
      );
    // Ориентировочное время финала (PER-663): вопрос спрашивает момент, а
    // снятие идёт без вопроса — ключ рождается на нажатие, потому что
    // выставление и снятие под одним ключом — разные события Auction.
    case "console-final-time":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "ask-auction-final-time",
        }),
      );
    // С открытия недели время финала живёт на «Финале» пульта (PER-802):
    // исход возвращает туда, а до открытия — в пульт.
    case "console-final-time-remove":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "remove-auction-final-time",
          opId: createUuidV7(),
        }),
        0,
        defaultConsoleSort,
        "final",
      );
    case "console-visibility":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "set-auction-visibility",
          published: action.published,
          opId: createUuidV7(),
        }),
      );
    case "console-open":
      // Подтверждение либо пульт с причиной решает юзкейс; ключ открытия
      // рождается здесь и уедет в «Да».
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "prepare-auction-week-start",
          opId: createUuidV7(),
        }),
      );
    case "console-confirm":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "start-auction-week",
          opId: tokenToUuid(action.op),
        }),
      );
    case "console-discard":
      // Подтверждение либо пульт с причиной решает юзкейс; ключ удаления
      // рождается здесь и уедет в «Да».
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "prepare-auction-discard",
          opId: createUuidV7(),
        }),
      );
    case "console-discard-confirm":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "discard-auction",
          opId: tokenToUuid(action.op),
        }),
      );
    case "console-cancel":
      // Подтверждение либо пульт с причиной решает юзкейс; ключ отмены
      // рождается здесь и уедет в «Да».
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "prepare-auction-cancel",
          opId: createUuidV7(),
        }),
      );
    case "console-cancel-confirm":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "cancel-auction",
          opId: tokenToUuid(action.op),
        }),
      );
    // Отметка финала живёт на экране «Финал» (PER-802): туда и исход, и
    // старая кнопка отметки из прежнего пульта.
    case "console-mark":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "mark-auction-finalist",
          lotId: tokenToUuid(action.lot),
          selected: action.selected,
          opId: createUuidV7(),
        }),
        action.page,
        action.sort,
        "final",
      );
    // Состав финала (PER-619). Выбранный порядок едет в кнопках, ключ
    // объявления рождается на нажатие «Да»: повтор после принятого
    // объявления пульт узнаёт по статусу аукциона и к Auction не идёт.
    case "console-lineup":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "order-final-lineup",
          ...(action.pick === undefined ? {} : { pick: action.pick }),
          page: action.page,
        }),
      );
    case "console-lineup-confirm":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "freeze-final-lineup",
          pick: action.pick,
          opId: createUuidV7(),
        }),
      );
    // Финал ведущего (PER-337). Ключ начала финала и следующего лота
    // рождается на нажатие: повтор с новым ключом Auction называет отказом
    // словами состояния. Ключ закрытия рождается на подтверждении и едет в
    // «Да»: второе нажатие того же «Да» — повтор, а не вторая продажа.
    case "console-start-final":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "start-auction-final",
          opId: createUuidV7(),
        }),
      );
    case "console-next-lot":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "start-final-lot",
          opId: createUuidV7(),
        }),
      );
    case "console-open-ask":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "prepare-final-open",
        }),
      );
    case "console-ask":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "ask-final-price",
          position: action.position,
        }),
      );
    case "console-close":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "prepare-final-close",
          position: action.position,
          opId: createUuidV7(),
        }),
      );
    // «Счастливые часы» (PER-504). Ключ команды рождается на нажатие: окна
    // Auction заменяет вместе с конфигурацией, а кнопка лота несёт целевое
    // состояние, и повтор даёт тот же итог.
    case "console-windows":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-step-windows",
        }),
      );
    case "console-day-summary":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-day-summary",
        }),
      );
    case "console-window":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-step-window",
          window: action.window,
          page: action.page,
        }),
      );
    case "console-window-ask":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "ask-step-window",
        }),
      );
    case "console-window-lot":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "set-step-window-lot",
          window: action.window,
          lotId: tokenToUuid(action.lot),
          selected: action.selected,
          opId: createUuidV7(),
        }),
      );
    case "console-window-remove":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "remove-step-window",
          window: action.window,
          opId: createUuidV7(),
        }),
      );
    // Сеты лотов (PER-509). Ключ команды рождается на нажатие: кнопка лота
    // несёт целевое состояние, и повтор даёт тот же итог; «Да» удаления
    // называет сет номером и отпечатком, и ключ в 64 байта не помещается.
    case "console-sets":
      return render(
        await runtime.dispatcher.execute({ ...call, intent: "view-lot-sets" }),
      );
    case "console-set-ask":
      return render(
        await runtime.dispatcher.execute({ ...call, intent: "ask-lot-set" }),
      );
    case "console-set":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-lot-set",
          set: action.set,
          page: action.page,
        }),
      );
    case "console-set-lot":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "set-lot-set-lot",
          set: action.set,
          lotId: tokenToUuid(action.lot),
          selected: action.selected,
          opId: createUuidV7(),
        }),
      );
    case "console-set-delete":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "prepare-lot-set-delete",
          set: action.set,
        }),
      );
    case "console-set-delete-confirm":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "delete-lot-set",
          set: action.set,
          opId: createUuidV7(),
        }),
      );
    // Порядок и разделы ленты (PER-719). Ключ команды рождается на нажатие:
    // кнопка несёт лот и направление либо место назначения, и в 64 байта ключ
    // не помещается. Повтор нажатия — новая правка от прочитанной раскладки.
    case "console-layout":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-lot-layout",
        }),
      );
    case "console-layout-list":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-lot-layout-list",
          place: action.place,
          page: action.page,
        }),
      );
    case "console-layout-lot":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-lot-layout-lot",
          lotId: tokenToUuid(action.lot),
        }),
      );
    case "console-layout-lot-move":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "move-lot-layout-lot",
          lotId: tokenToUuid(action.lot),
          direction: action.direction,
          opId: createUuidV7(),
        }),
      );
    case "console-layout-lot-place":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "place-lot-layout-lot",
          lotId: tokenToUuid(action.lot),
          place: action.place,
          opId: createUuidV7(),
        }),
      );
    case "console-section-ask":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "ask-lot-section",
          ...(action.section === undefined
            ? {}
            : { sectionId: action.section }),
        }),
      );
    case "console-section-move":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "move-lot-section",
          sectionId: action.section,
          direction: action.direction,
          opId: createUuidV7(),
        }),
      );
    case "console-section-delete":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "prepare-lot-section-delete",
          sectionId: action.section,
        }),
      );
    case "console-section-delete-confirm":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "delete-lot-section",
          sectionId: action.section,
          opId: createUuidV7(),
        }),
      );
    // Запуск окна сниженного шага по ходу торгов (PER-615). Ключ команды
    // рождается на нажатии «Запустить окно»: черновик едет в кнопке, и 64
    // байта на ключ не остаётся.
    case "console-window-launch":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "ask-step-window-launch",
        }),
      );
    case "console-window-launch-lot":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "set-step-window-launch-lot",
          draft: action.draft,
          lot: action.lot,
        }),
      );
    case "console-window-launch-page":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-step-window-launch",
          draft: action.draft,
          page: action.page,
        }),
      );
    case "console-window-launch-go":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "launch-step-window",
          draft: action.draft,
          opId: createUuidV7(),
        }),
      );
    case "console-close-confirm":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "close-final-lot",
          position: action.position,
          opId: tokenToUuid(action.op),
          quote: action.quote,
          // Ключ нового подтверждения, если лот изменился после прежнего.
          freshOpId: createUuidV7(),
        }),
      );
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

// Аукцион с идущими торгами исход называет сходкой (PER-618), но Auction по
// аукциону сходку не отдаёт намеренно: её знает только память процесса —
// пара, которую бот видел в меню «Расширения». Название читается у Meetups от
// имени администратора; нет пары или чтение отказало — исход называет
// аукцион сроками недели.
async function withMeetupTitle(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  holder: TradingHolder,
): Promise<TradingHolder> {
  const meetupId = ctx.auctionParents?.meetupOf(holder.auctionId);
  if (meetupId === undefined) return holder;
  try {
    const meetup = await runtime.dispatcher.execute({
      identity: person,
      intent: "view-meetup-extensions",
      meetupId,
      ...rpcCall(ctx, "manage_auction"),
    });
    return meetup.kind === "meetup-card"
      ? { ...holder, meetupTitle: meetup.meetup.title }
      : holder;
  } catch {
    return holder;
  }
}

// Исход пульта: экран пульта с исходом первой строкой, вопрос о сроках либо
// кадр отказа. `replyId` — ответ на вопрос о сроках: новый вопрос закрывает
// прежний, а сбой Auction оставляет его открытым.
async function renderConsoleResult(
  ctx: UpdateContext,
  runtime: BotRuntime,
  result: ExecuteResult,
  context: {
    person: Person;
    questions: Map<string, PendingInput>;
    page?: number;
    sort?: ConsoleSort;
    section?: ConsoleSection;
    retry?: string | undefined;
    replyId?: number;
  },
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  const identity = { identity_id: context.person.identityId };
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: useCase,
    ...identity,
  });
  const timeZone = runtime.communityTimeZone ?? "UTC";
  switch (result.kind) {
    case "auction-console": {
      // Переключатель финала подтверждает себя всплывающим текстом (P-08).
      if (result.toggled === true) {
        await ctx.waiting?.answer(
          finalToast(result.console.week?.final === true),
        );
      }
      const holder =
        result.holder === undefined
          ? undefined
          : await withMeetupTitle(ctx, runtime, context.person, result.holder);
      const view: ConsoleScreenView = {
        console: result.console,
        ...(result.note === undefined ? {} : { note: result.note }),
        ...(result.noteLot === undefined ? {} : { noteLot: result.noteLot }),
        ...(holder === undefined ? {} : { holder }),
        page: context.page ?? 0,
        sort: context.sort ?? defaultConsoleSort,
        ...(context.section === undefined ? {} : { section: context.section }),
        ...(runtime.mediaChat?.enabled === true ? { media: true } : {}),
        timeZone,
        today: communityToday(ctx),
        updatedAt: (runtime.now ?? Date.now)(),
      };
      const sent = await showScreen(ctx, consoleScreen(view));
      // Пульт финала (PER-566): сообщение, в котором он оказался, правится
      // дальше по потоку аукциона. Без нового сообщения пульт остался в
      // нажатом — тот же экран или правка без ответа.
      const chatId = ctx.chat?.id;
      const pressed = ctx.callbackQuery?.message;
      const messageId =
        sent?.message_id ??
        (ctx.fresh === true ? undefined : pressed?.message_id);
      if (
        ctx.liveConsoles !== undefined &&
        chatId !== undefined &&
        messageId !== undefined
      ) {
        const kept = ctx.liveConsoles.shown(chatId, messageId, {
          person: context.person,
          view,
        });
        if (messageId === pressed?.message_id) ctx.liveConsoleShown = kept;
      }
      return handled(
        result.note === undefined
          ? "auction console sent"
          : `auction console sent: ${result.note}`,
      );
    }
    case "auction-week-confirm":
      await showScreen(
        ctx,
        weekConfirmScreen({
          console: result.console,
          opId: result.opId,
          opening: result.opening,
          idle: result.idle,
          timeZone,
          today: communityToday(ctx),
          ...(result.early === undefined ? {} : { early: result.early }),
        }),
      );
      return handled("auction week confirmation sent");
    case "auction-discard-confirm":
      await showScreen(ctx, discardConfirmScreen(result));
      return handled("auction discard confirmation sent");
    case "auction-cancel-confirm":
      await showScreen(ctx, cancelConfirmScreen(result));
      return handled("auction cancel confirmation sent");
    case "auction-discarded": {
      // Возврат — к сходке, у которой был аукцион: там снова «Включить
      // аукцион». После рестарта бот сходку может не знать.
      const meetupId = ctx.auctionParents?.meetupOf(result.auctionId);
      await showScreen(ctx, {
        id: "outcome",
        text: outcomeText(auctionDiscardedText),
        keyboard: withNav(
          new InlineKeyboard(),
          meetupId === undefined ? toMeetups : toCard(uuidToToken(meetupId)),
        ),
        format: "HTML",
      });
      return handled("auction discarded");
    }
    case "auction-week-ask":
      await askConsoleWeek(ctx, context.questions, {
        auctionId: result.auctionId,
        timeZone,
        week: result.week,
        error: result.error,
        window: result.window,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "auction week requested"
          : "auction week asked again",
      );
    case "auction-raffle-ask":
      await askConsoleRaffle(ctx, context.questions, {
        auctionId: result.auctionId,
        timeZone,
        week: result.week,
        error: result.error,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "auction raffle requested"
          : "auction raffle asked again",
      );
    case "auction-raffle-prize-ask":
      await askConsolePrize(ctx, context.questions, {
        auctionId: result.auctionId,
        prize: result.prize,
        error: result.error,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "raffle prize requested"
          : "raffle prize asked again",
      );
    case "auction-payment-term-ask":
      await askConsolePaymentTerm(ctx, context.questions, {
        auctionId: result.auctionId,
        days: result.days,
        error: result.error,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "payment term requested"
          : "payment term asked again",
      );
    case "auction-final-time-ask":
      await askConsoleFinalTime(ctx, context.questions, {
        auctionId: result.auctionId,
        timeZone,
        finalAt: result.finalAt,
        error: result.error,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "auction final time requested"
          : "auction final time asked again",
      );
    case "auction-day-summary":
      await showScreen(
        ctx,
        daySummaryScreen({
          auctionId: result.auctionId,
          day: result.day,
          today: communityToday(ctx),
          lots: result.lots,
          ...(runtime.auctionBotUsername === undefined
            ? {}
            : { auctionBotUsername: runtime.auctionBotUsername }),
        }),
      );
      return handled("auction day summary sent");
    case "step-windows":
      await showScreen(
        ctx,
        windowsScreen({
          console: result.console,
          note: result.note,
          launch: result.launch,
          timeZone,
          today: communityToday(ctx),
        }),
      );
      return handled(
        result.note === undefined
          ? "step windows sent"
          : `step windows sent: ${result.note.kind}`,
      );
    case "step-window-launch":
      // Переключатель лота подтверждает себя всплывающим текстом, как окно.
      if (result.toggled !== undefined) {
        await ctx.waiting?.answer(windowLotToast(result.toggled.selected));
      }
      await showScreen(
        ctx,
        launchScreen({
          console: result.console,
          draft: result.draft,
          at: result.at,
          timeZone,
          today: communityToday(ctx),
        }),
      );
      return handled("step window launch sent");
    case "step-window-launch-ask":
      await askConsoleLaunch(ctx, context.questions, {
        auctionId: result.auctionId,
        timeZone,
        week: result.week,
        error: result.error,
        lot: result.lot,
        other: result.other,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "step window launch requested"
          : "step window launch asked again",
      );
    case "step-window":
      // Переключатель лота подтверждает себя всплывающим текстом, как финал.
      if (result.toggled !== undefined) {
        await ctx.waiting?.answer(windowLotToast(result.toggled.selected));
      }
      await showScreen(
        ctx,
        windowScreen({
          console: result.console,
          index: result.index,
          at: result.at,
          timeZone,
          today: communityToday(ctx),
        }),
      );
      return handled("step window sent");
    case "lot-sets":
      await showScreen(
        ctx,
        lotSetsScreen({ console: result.console, note: result.note }),
      );
      return handled(
        result.note === undefined
          ? "lot sets sent"
          : `lot sets sent: ${result.note.kind}`,
      );
    case "lot-set":
      // Переключатель лота подтверждает себя всплывающим текстом, как окно.
      if (result.toggled !== undefined) {
        await ctx.waiting?.answer(lotSetLotToast(result.toggled.selected));
      }
      await showScreen(
        ctx,
        lotSetScreen({
          console: result.console,
          index: result.index,
          at: result.at,
        }),
      );
      return handled("lot set sent");
    case "lot-set-delete-confirm":
      await showScreen(
        ctx,
        lotSetDeleteConfirmScreen({
          console: result.console,
          index: result.index,
        }),
      );
      return handled("lot set delete confirmation sent");
    case "lot-layout":
      await showScreen(
        ctx,
        lotLayoutScreen({ console: result.console, note: result.note }),
      );
      return handled(
        result.note === undefined
          ? "lot layout sent"
          : `lot layout sent: ${result.note.kind}`,
      );
    case "lot-layout-list":
      await showScreen(
        ctx,
        lotLayoutListScreen({
          console: result.console,
          place: result.place,
          at: result.at,
        }),
      );
      return handled("lot layout list sent");
    case "lot-layout-lot":
      // Принятый перенос подтверждает себя всплывающим текстом, как сет.
      if (result.moved === true) {
        await ctx.waiting?.answer(lotLayoutMovedToast);
      }
      await showScreen(
        ctx,
        lotLayoutLotScreen({ console: result.console, lotId: result.lotId }),
      );
      return handled("lot layout lot sent");
    case "lot-section-delete-confirm":
      await showScreen(
        ctx,
        lotSectionDeleteConfirmScreen({
          console: result.console,
          sectionId: result.sectionId,
        }),
      );
      return handled("lot section delete confirmation sent");
    case "lot-section-ask":
      await askConsoleSection(ctx, context.questions, {
        auctionId: result.auctionId,
        sectionId: result.sectionId,
        error: result.error,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "lot section name requested"
          : "lot section name asked again",
      );
    case "lot-set-ask":
      await askConsoleSet(ctx, context.questions, {
        auctionId: result.auctionId,
        error: result.error,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "lot set name requested"
          : "lot set name asked again",
      );
    case "step-window-ask":
      await askConsoleWindow(ctx, context.questions, {
        auctionId: result.auctionId,
        timeZone,
        week: result.week,
        error: result.error,
        window: result.window,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "step window requested"
          : "step window asked again",
      );
    case "final-ask":
      await askFinalPrice(ctx, context.questions, {
        auctionId: result.auctionId,
        position: result.position,
        title: result.title,
        nextPrice: result.nextPrice,
        error: result.error,
        mustExceed: result.mustExceed,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "final ask requested"
          : "final ask asked again",
      );
    case "final-open-confirm":
      await showScreen(ctx, openConfirmScreen(result));
      return handled("final lot open confirmation sent");
    case "final-close-confirm":
      await showScreen(ctx, closeConfirmScreen(result));
      return handled("final lot close confirmation sent");
    case "lineup-order":
      await showScreen(ctx, lineupOrderScreen(result));
      return handled(
        result.changed === true
          ? "final lineup order restarted"
          : "final lineup order sent",
      );
    case "lineup-confirm":
      await showScreen(ctx, lineupConfirmScreen(result));
      return handled("final lineup confirmation sent");
    case "final-lot-closed":
      await showScreen(ctx, closedScreen(result));
      return handled(
        result.closure.kind === "sold" ? "final lot sold" : "final lot unsold",
      );
    case "auction-console-refused":
      await showRefusal(
        ctx,
        result.reason === "not-administrator"
          ? forbiddenText
          : result.reason === "meetup-cancelled"
            ? consoleMeetupCancelledText
            : consoleMissingText,
        exitToMeetups(),
      );
      return {
        level: "warn",
        message: "auction console rejected",
        result: "error",
        use_case: useCase,
        ...identity,
        error_category:
          result.reason === "not-administrator"
            ? "authorization"
            : result.reason === "auction-not-found"
              ? "visibility"
              : "invariant",
        error: result.reason.replaceAll("-", "_"),
      };
    default: {
      const forbidden =
        result.kind === "dependency-rejected" && result.reason === "forbidden";
      await showRefusal(
        ctx,
        forbidden
          ? forbiddenText
          : context.replyId !== undefined && retryable(result)
            ? lotSaveRetryText
            : unavailableText,
        forbidden || context.retry === undefined
          ? exitToMeetups()
          : exitRetry(context.retry),
      );
      return {
        ...screenBoundary(result, {
          ok: [],
          okMessage: "auction console handled",
          rejectedMessage: "auction console rejected",
          useCase,
        }),
        ...identity,
      };
    }
  }
}

function askConsoleWeek(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    timeZone: string;
    week?: AuctionWeek | undefined;
    error?: WeekAskError | undefined;
    window?: number | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-week",
    auctionId: ask.auctionId,
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      weekAskError(ask.error, ask.window),
      ask.replaces,
    );
  }
  return askQuestion(
    ctx,
    questions,
    pending,
    weekQuestionText(ask.timeZone, ask.week),
    ask.replaces,
  );
}

function askConsoleRaffle(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    timeZone: string;
    week: AuctionWeek;
    error?: RaffleAskError | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-raffle",
    auctionId: ask.auctionId,
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      raffleAskErrorText[ask.error],
      ask.replaces,
    );
  }
  return askQuestion(
    ctx,
    questions,
    pending,
    raffleQuestionText(ask.timeZone, ask.week),
    ask.replaces,
  );
}

// Вопрос об ориентировочном времени финала (PER-663): момент в формате ввода
// хаба, текущее время — в подсказке.
function askConsoleFinalTime(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    timeZone: string;
    finalAt?: string | undefined;
    error?: FinalTimeAskError | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-final-time",
    auctionId: ask.auctionId,
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      finalTimeAskErrorText[ask.error],
      ask.replaces,
    );
  }
  return askQuestion(
    ctx,
    questions,
    pending,
    finalTimeQuestionText(ask.timeZone, ask.finalAt),
    ask.replaces,
  );
}

// Вопрос о призе розыгрыша (PER-649): приз одной строкой, текущий — в подсказке.
function askConsolePrize(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    prize?: string | undefined;
    error?: RafflePrizeAskError | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-raffle-prize",
    auctionId: ask.auctionId,
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      rafflePrizeAskErrorText[ask.error],
      ask.replaces,
    );
  }
  return askQuestion(
    ctx,
    questions,
    pending,
    rafflePrizeQuestionText(ask.prize),
    ask.replaces,
  );
}

// Вопрос о сроке оплаты счёта (PER-722): целое число дней, текущий — в
// подсказке.
function askConsolePaymentTerm(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    days?: number | undefined;
    error?: PaymentTermAskError | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-payment-term",
    auctionId: ask.auctionId,
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      paymentTermAskErrorText[ask.error],
      ask.replaces,
    );
  }
  return askQuestion(
    ctx,
    questions,
    pending,
    paymentTermQuestionText(ask.days),
    ask.replaces,
  );
}

function askConsoleWindow(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    timeZone: string;
    week?: AuctionWeek | undefined;
    error?: WindowAskError | undefined;
    window?: number | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-window",
    auctionId: ask.auctionId,
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      windowAskErrorText(ask.error, ask),
      ask.replaces,
    );
  }
  return askQuestion(
    ctx,
    questions,
    pending,
    windowQuestionText(ask.timeZone, ask.week),
    ask.replaces,
  );
}

// Вопрос о названии нового сета лотов (PER-509): название одной строкой.
function askConsoleSet(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    error?: "name-empty" | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-set",
    auctionId: ask.auctionId,
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      lotSetAskErrorText[ask.error],
      ask.replaces,
    );
  }
  return askQuestion(ctx, questions, pending, lotSetPrompt, ask.replaces);
}

// Вопрос о названии раздела ленты (PER-719): нового или переименуемого.
function askConsoleSection(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    sectionId?: number | undefined;
    error?: "name-empty" | "name-taken" | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-section",
    auctionId: ask.auctionId,
    ...(ask.sectionId === undefined ? {} : { sectionId: ask.sectionId }),
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      lotSectionAskErrorText[ask.error],
      ask.replaces,
    );
  }
  return askQuestion(
    ctx,
    questions,
    pending,
    ask.sectionId === undefined ? lotSectionPrompt : lotSectionRenamePrompt,
    ask.replaces,
  );
}

// Вопрос о запуске окна по ходу торгов (PER-615): отказ приходит текстом
// формы — тем же, что у планирования окна.
function askConsoleLaunch(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    timeZone: string;
    week?: AuctionWeek | undefined;
    error?: WindowAskError | undefined;
    lot?: string | undefined;
    other?: { from: string; until: string } | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-launch",
    auctionId: ask.auctionId,
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      windowAskErrorText(ask.error, {
        timeZone: ask.timeZone,
        week: ask.week,
        lot: ask.lot,
        other: ask.other,
      }),
      ask.replaces,
    );
  }
  return askQuestion(
    ctx,
    questions,
    pending,
    launchQuestionText(ask.timeZone, ask.week),
    ask.replaces,
  );
}

function askFinalPrice(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    position: number;
    title?: string | undefined;
    nextPrice?: LotAmount | undefined;
    error?: FinalAskError | undefined;
    mustExceed?: LotAmount | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "final-ask",
    auctionId: ask.auctionId,
    position: ask.position,
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      finalAskErrorText(ask.error, ask.mustExceed),
      ask.replaces,
    );
  }
  return askQuestion(ctx, questions, pending, finalAskText(ask), ask.replaces);
}

// Кнопка или ответ пульта от человека без права вести аукцион.
async function refuseConsole(
  ctx: UpdateContext,
  person: Person,
): Promise<BoundaryOutcome> {
  await showRefusal(ctx, forbiddenText, exitToMeetups());
  return {
    level: "warn",
    message: "auction console rejected",
    result: "error",
    use_case: "manage_auction",
    identity_id: person.identityId,
    error_category: "authorization",
    error: "auction_console_forbidden",
  };
}

// Снятие участника с лота (PER-659, ADR-072). Сюда доходит только держатель
// права вести аукцион; право на снятие решает Auction у Meetups. Лот,
// человек и номер лота едут в кнопке, ключ снятия рождается на нажатие «Да».
async function handleRemovalCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: Extract<
    CallbackAction,
    {
      kind:
        | "console-removal"
        | "console-removal-pick"
        | "console-removal-confirm";
    }
  >,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  const call = { identity: person, ...rpcCall(ctx, useCase) };
  // «Повторить» после сбоя на «Да» ведёт к предпросмотру, а не к снятию:
  // снятие, ответ на которое потерялся, могло пройти.
  const retry =
    action.kind === "console-removal-confirm"
      ? removalPickData(action.lot, action.person)
      : ctx.callbackQuery?.data;
  const lotId = tokenToUuid(action.lot);
  const result = await runtime.dispatcher.execute(
    action.kind === "console-removal"
      ? { ...call, intent: "view-lot-removal", lotId, page: action.page }
      : action.kind === "console-removal-pick"
        ? {
            ...call,
            intent: "prepare-participant-removal",
            target: { lotId, participantId: tokenToUuid(action.person) },
          }
        : {
            ...call,
            intent: "remove-participant",
            target: { lotId, participantId: tokenToUuid(action.person) },
            version: action.version,
            opId: createUuidV7(),
          },
  );
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: useCase,
    identity_id: person.identityId,
  });
  const clock = {
    timeZone: runtime.communityTimeZone ?? "UTC",
    today: communityToday(ctx),
  };
  switch (result.kind) {
    case "removal-people":
      await showScreen(ctx, removalPeopleScreen(result));
      return handled("lot removal people sent");
    case "removal-confirm":
      await showScreen(ctx, removalConfirmScreen({ ...result, ...clock }));
      return handled(
        result.changed === true
          ? "participant removal confirmation restarted"
          : "participant removal confirmation sent",
      );
    case "removal-outcome":
      await showScreen(ctx, removalOutcomeScreen({ ...result, ...clock }));
      return handled(
        result.note.kind === "refused"
          ? `participant removal refused: ${result.note.reason}`
          : result.note.kind === "removed"
            ? "participant removed"
            : "lot removal without participants",
      );
    default:
      return renderConsoleResult(ctx, runtime, result, {
        person,
        questions,
        retry,
      });
  }
}

// Счета аукциона (PER-321). Сюда доходит только держатель права вести
// аукцион; право на чтение и отметку решает Auction. Своего состояния нет:
// аукцион и счёт едут в кнопке, а ключ отметки рождается на нажатие «Да».
async function handleInvoicesCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: Extract<
    CallbackAction,
    {
      kind:
        | "console-invoices"
        | "console-invoice"
        | "console-invoice-mark"
        | "console-invoice-mark-confirm"
        | "console-payment-text"
        | "console-payment-text-remove";
    }
  >,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  const call = {
    identity: person,
    ...rpcCall(ctx, useCase),
    auctionId: tokenToUuid(action.auction),
  };
  // «Повторить» после сбоя на «Да» ведёт к подтверждению, а не к отметке:
  // отметка, ответ на которую потерялся, могла пройти.
  const retry =
    action.kind === "console-invoice-mark-confirm"
      ? consoleInvoiceMarkData(action.auction, action.invoice, action.mark)
      : ctx.callbackQuery?.data;
  const request = (): ExecuteRequest => {
    switch (action.kind) {
      case "console-invoices":
        return { ...call, intent: "view-auction-invoices", page: action.page };
      case "console-invoice":
        return {
          ...call,
          intent: "view-auction-invoice",
          invoiceId: tokenToUuid(action.invoice),
        };
      case "console-invoice-mark":
        return {
          ...call,
          intent: "prepare-invoice-mark",
          invoiceId: tokenToUuid(action.invoice),
          mark: action.mark,
        };
      case "console-invoice-mark-confirm":
        return {
          ...call,
          intent: "mark-invoice",
          invoiceId: tokenToUuid(action.invoice),
          mark: action.mark,
          opId: createUuidV7(),
        };
      // Текст оплаты (PER-322): вопрос спрашивает текст, а снятие идёт без
      // вопроса — ключ рождается на нажатие.
      case "console-payment-text":
        return { ...call, intent: "ask-auction-payment-text" };
      case "console-payment-text-remove":
        return {
          ...call,
          intent: "remove-auction-payment-text",
          opId: createUuidV7(),
        };
      default: {
        const _exhaustive: never = action;
        return _exhaustive;
      }
    }
  };
  const result = await runtime.dispatcher.execute(request());
  return renderInvoicesResult(ctx, runtime, result, {
    person,
    questions,
    retry,
  });
}

// Экраны счетов (PER-321) и вопрос о тексте оплаты (PER-322); остальное —
// исходы пульта: отказы и сбои рисуются, как у его команд.
async function renderInvoicesResult(
  ctx: UpdateContext,
  runtime: BotRuntime,
  result: ExecuteResult,
  context: {
    person: Person;
    questions: Map<string, PendingInput>;
    retry?: string | undefined;
    replyId?: number;
  },
): Promise<BoundaryOutcome> {
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: "manage_auction",
    identity_id: context.person.identityId,
  });
  const clock = {
    timeZone: runtime.communityTimeZone ?? "UTC",
    today: communityToday(ctx),
  };
  switch (result.kind) {
    case "auction-invoices":
      await showScreen(ctx, invoicesScreen({ ...result, ...clock }));
      return handled(
        result.note === undefined
          ? "auction invoices sent"
          : `auction invoices sent: ${result.note}`,
      );
    case "auction-invoice":
      await showScreen(ctx, invoiceScreen({ ...result, ...clock }));
      return handled("auction invoice sent");
    case "invoice-mark-confirm":
      await showScreen(ctx, invoiceMarkConfirmScreen(result));
      return handled(`invoice ${result.mark} confirmation sent`);
    case "invoice-mark-outcome":
      await showScreen(ctx, invoiceMarkOutcomeScreen(result));
      return handled(`invoice ${result.mark}: ${result.note}`);
    case "invoice-missing":
      await showScreen(ctx, invoiceMissingScreen(result.auctionId));
      return handled("invoice not found");
    case "payment-text-ask":
      await askConsolePaymentText(ctx, context.questions, {
        auctionId: result.auctionId,
        error: result.error,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "payment text requested"
          : "payment text asked again",
      );
    default:
      return renderConsoleResult(ctx, runtime, result, context);
  }
}

// Вопрос о тексте «Как оплатить и получить» (PER-322): свободный текст в
// несколько строк; текущий текст — на экране «Счета» над вопросом.
function askConsolePaymentText(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    error?: PaymentTextAskError | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-payment-text",
    auctionId: ask.auctionId,
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      paymentTextAskErrorText[ask.error],
      ask.replaces,
    );
  }
  return askQuestion(ctx, questions, pending, paymentTextPrompt, ask.replaces);
}

// Итог розыгрыша вручную (PER-727). Сюда доходит только держатель права
// вести аукцион; право на назначение решает Auction у Meetups. Своего
// состояния нет: аукцион и номер билета едут в кнопке, а ключ итога рождается
// на нажатие «Да».
async function handleRaffleWinnerCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: Extract<
    CallbackAction,
    {
      kind:
        | "console-raffle-winner"
        | "console-raffle-winner-ask"
        | "console-raffle-winner-pick"
        | "console-raffle-winner-confirm";
    }
  >,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  const call = {
    identity: person,
    ...rpcCall(ctx, useCase),
    auctionId: tokenToUuid(action.auction),
  };
  // «Повторить» после сбоя на «Да» ведёт к подтверждению, а не к итогу:
  // итог, ответ на который потерялся, мог пройти.
  const retry =
    action.kind === "console-raffle-winner-confirm"
      ? consoleRaffleWinnerPickData(action.auction, action.ticket)
      : ctx.callbackQuery?.data;
  const request = (): ExecuteRequest => {
    switch (action.kind) {
      case "console-raffle-winner":
        return { ...call, intent: "view-raffle-winner", page: action.page };
      case "console-raffle-winner-ask":
        return { ...call, intent: "ask-raffle-winner" };
      case "console-raffle-winner-pick":
        return {
          ...call,
          intent: "prepare-raffle-winner",
          ticket: action.ticket,
        };
      case "console-raffle-winner-confirm":
        return {
          ...call,
          intent: "assign-raffle-winner",
          ticket: action.ticket,
          opId: createUuidV7(),
        };
      default: {
        const _exhaustive: never = action;
        return _exhaustive;
      }
    }
  };
  const result = await runtime.dispatcher.execute(request());
  return renderRaffleWinnerResult(ctx, runtime, result, {
    person,
    questions,
    retry,
  });
}

// Экраны итога розыгрыша (PER-727); остальное — исходы пульта: отказы и сбои
// рисуются, как у его команд.
async function renderRaffleWinnerResult(
  ctx: UpdateContext,
  runtime: BotRuntime,
  result: ExecuteResult,
  context: {
    person: Person;
    questions: Map<string, PendingInput>;
    retry?: string | undefined;
    replyId?: number;
  },
): Promise<BoundaryOutcome> {
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: "manage_auction",
    identity_id: context.person.identityId,
  });
  switch (result.kind) {
    case "raffle-winner":
      await showScreen(ctx, raffleWinnerScreen(result));
      return handled("raffle winner screen sent");
    case "raffle-winner-ask":
      await askRaffleWinner(ctx, context.questions, {
        auctionId: result.auctionId,
        tickets: result.tickets,
        error: result.error,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "raffle winner requested"
          : "raffle winner asked again",
      );
    case "raffle-winner-confirm":
      await showScreen(ctx, raffleWinnerConfirmScreen(result));
      return handled("raffle winner confirmation sent");
    case "raffle-winner-outcome":
      await showScreen(ctx, raffleWinnerOutcomeScreen(result));
      return handled(`raffle winner: ${result.note}`);
    default:
      return renderConsoleResult(ctx, runtime, result, context);
  }
}

// Вопрос о номере выигравшего билета (PER-727): диапазон — число билетов
// пула, прочитанного перед вопросом.
function askRaffleWinner(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    tickets: number;
    error?: RaffleWinnerAskError | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-raffle-winner",
    auctionId: ask.auctionId,
    telegramUserId: ctx.from?.id ?? 0,
  };
  // Непринятый ответ — свой экран с «Ввести заново» (PER-472).
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      raffleWinnerAskErrorText(ask.error, ask.tickets),
      ask.replaces,
    );
  }
  return askQuestion(
    ctx,
    questions,
    pending,
    raffleWinnerQuestionText(ask.tickets),
    ask.replaces,
  );
}

// Смена приза идущего розыгрыша (PER-737). Сюда доходит только держатель
// права вести аукцион; право на смену решает Auction у Meetups. Своего
// состояния нет: аукцион едет в кнопке, новый приз — строкой экрана
// подтверждения, а ключ смены рождается на нажатие «Да».
async function handleRafflePrizeChangeCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: Extract<
    CallbackAction,
    {
      kind:
        | "console-raffle-prize-change"
        | "console-raffle-prize-change-confirm";
    }
  >,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  const auctionId = tokenToUuid(action.auction);
  const call = { identity: person, ...rpcCall(ctx, useCase), auctionId };
  // «Повторить» после сбоя на «Да» задаёт вопрос заново: текст жил в экране
  // подтверждения, который сменил экран сбоя, а смена, ответ на которую
  // потерялся, могла пройти — вопрос покажет приз сейчас.
  const retry = consoleRafflePrizeChangeData(action.auction);
  if (action.kind === "console-raffle-prize-change") {
    const result = await runtime.dispatcher.execute({
      ...call,
      intent: "ask-raffle-prize-change",
    });
    return renderRafflePrizeChangeResult(ctx, runtime, result, {
      person,
      questions,
      retry,
    });
  }
  const prize = parseConfirmedPrize(
    ctx.callbackQuery?.message,
    ctx.me.id,
    action.print,
  );
  if (prize === undefined) {
    await showScreen(ctx, rafflePrizeChangeStaleScreen(auctionId));
    return {
      level: "warn",
      message: "raffle prize confirmation malformed",
      result: "error",
      use_case: useCase,
      identity_id: person.identityId,
      error_category: "invariant",
      error: "raffle prize confirmation failed validation",
    };
  }
  const result = await runtime.dispatcher.execute({
    ...call,
    intent: "change-raffle-prize",
    prize,
    opId: createUuidV7(),
  });
  return renderRafflePrizeChangeResult(ctx, runtime, result, {
    person,
    questions,
    retry,
  });
}

// Промо-видео аукциона (PER-774): экран из пульта (PER-802), вопрос о видео,
// подтверждение снятия и «Да». Своего состояния нет: аукцион едет в кнопке, а
// ключ снятия рождается на нажатие «Да».
// «Счастливые часы» периодами (PER-787): ключ удаления периода и снятия
// условий рождается на нажатие — повтор застаёт период удалённым или лот без
// условий, и Auction отвечает тем же исходом.
async function handleHappyHourCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: Extract<
    CallbackAction,
    {
      kind:
        | "console-periods"
        | "console-period-ask"
        | "console-period"
        | "console-period-remove"
        | "console-period-remove-confirm"
        | "lot-happy-hours"
        | "lot-happy-hour"
        | "lot-happy-hour-ask"
        | "lot-happy-hour-clear";
    }
  >,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  const base = { identity: person, ...rpcCall(ctx, useCase) };
  const context = { person, questions, retry: ctx.callbackQuery?.data };
  const run = async (request: ExecuteRequest) =>
    renderHappyHourResult(
      ctx,
      runtime,
      await runtime.dispatcher.execute(request),
      context,
    );
  switch (action.kind) {
    case "console-periods":
      return run({
        ...base,
        auctionId: tokenToUuid(action.auction),
        intent: "view-happy-hour-periods",
      });
    case "console-period-ask":
      return run({
        ...base,
        auctionId: tokenToUuid(action.auction),
        intent: "ask-happy-hour-period",
      });
    case "console-period":
      return run({
        ...base,
        auctionId: tokenToUuid(action.auction),
        intent: "view-happy-hour-period",
        period: action.period,
      });
    case "console-period-remove":
      return run({
        ...base,
        auctionId: tokenToUuid(action.auction),
        intent: "prepare-happy-hour-period-delete",
        period: action.period,
      });
    case "console-period-remove-confirm":
      return run({
        ...base,
        auctionId: tokenToUuid(action.auction),
        intent: "delete-happy-hour-period",
        period: action.period,
        opId: createUuidV7(),
      });
    case "lot-happy-hours":
      return run({
        ...base,
        lotId: tokenToUuid(action.lot),
        intent: "view-lot-happy-hours",
      });
    case "lot-happy-hour":
      return run({
        ...base,
        lotId: tokenToUuid(action.lot),
        intent: "view-lot-happy-hour",
        period: action.period,
      });
    case "lot-happy-hour-ask":
      return run({
        ...base,
        lotId: tokenToUuid(action.lot),
        intent: "ask-lot-happy-hour",
        period: action.period,
        field: action.field,
      });
    case "lot-happy-hour-clear":
      return run({
        ...base,
        lotId: tokenToUuid(action.lot),
        intent: "clear-lot-happy-hour",
        period: action.period,
        opId: createUuidV7(),
      });
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

// Экраны периодов и условий лота (PER-787); отказ лота — кадр формы лота,
// остальное — исходы пульта: отказы и сбои рисуются, как у его команд.
async function renderHappyHourResult(
  ctx: UpdateContext,
  runtime: BotRuntime,
  result: ExecuteResult,
  context: {
    person: Person;
    questions: Map<string, PendingInput>;
    retry?: string | undefined;
    replyId?: number;
  },
): Promise<BoundaryOutcome> {
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: "manage_auction",
    identity_id: context.person.identityId,
  });
  const moments = {
    timeZone: runtime.communityTimeZone ?? "UTC",
    today: communityToday(ctx),
  };
  switch (result.kind) {
    case "happy-hour-periods":
      await showScreen(ctx, happyHourPeriodsScreen({ ...result, ...moments }));
      return handled("happy hour periods sent");
    case "happy-hour-period":
      await showScreen(ctx, happyHourPeriodScreen({ ...result, ...moments }));
      return handled("happy hour period sent");
    case "happy-hour-period-remove-confirm":
      await showScreen(
        ctx,
        happyHourPeriodRemoveScreen({ ...result, ...moments }),
      );
      return handled("happy hour period removal confirmation sent");
    case "happy-hour-period-ask": {
      const pending: PendingBody = {
        kind: "console-period",
        auctionId: result.auctionId,
        telegramUserId: ctx.from?.id ?? 0,
      };
      if (result.error !== undefined) {
        await refuseAnswer(
          ctx,
          context.questions,
          pending,
          periodAskErrorText(result.error, {
            timeZone: moments.timeZone,
            week: result.week,
          }),
          context.replyId,
        );
        return handled("happy hour period asked again");
      }
      await askQuestion(
        ctx,
        context.questions,
        pending,
        periodQuestionText(moments.timeZone, result.week),
        context.replyId,
      );
      return handled("happy hour period requested");
    }
    case "happy-hour-outcome":
      await showScreen(ctx, happyHourOutcomeScreen({ ...result, ...moments }));
      return handled(`happy hour: ${result.note.kind}`);
    case "lot-happy-hours":
      await showScreen(ctx, lotHappyHoursScreen({ ...result, ...moments }));
      return handled("lot happy hours sent");
    case "lot-happy-hour":
      await showScreen(ctx, lotHappyHourScreen({ ...result, ...moments }));
      return handled("lot happy hour sent");
    case "lot-happy-hour-ask": {
      const pending: PendingBody = {
        kind: "happy-hour-lot",
        lotId: result.lot.lotId,
        period: periodRef(result.period, result.index),
        field: result.field,
        telegramUserId: ctx.from?.id ?? 0,
      };
      if (result.error !== undefined) {
        await refuseAnswer(
          ctx,
          context.questions,
          pending,
          happyHourAmountErrorText(
            result.error,
            result.regular ??
              (result.field === "start"
                ? result.lot.regularStart
                : result.lot.regularStep),
          ),
          context.replyId,
        );
        return handled("lot happy hour asked again");
      }
      await askQuestion(
        ctx,
        context.questions,
        pending,
        lotHappyHourQuestionText({ ...result, ...moments }),
        context.replyId,
      );
      return handled("lot happy hour requested");
    }
    case "lot-happy-hour-outcome":
      await showScreen(
        ctx,
        lotHappyHourOutcomeScreen({ ...result, ...moments }),
      );
      return handled(`lot happy hour: ${result.note.kind}`);
    case "lot-refused":
      return showLotFailure(ctx, result, context);
    default:
      return renderConsoleResult(ctx, runtime, result, context);
  }
}

async function handlePromoVideoCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: Extract<
    CallbackAction,
    {
      kind:
        | "console-promo-video"
        | "console-promo-video-ask"
        | "console-promo-video-remove"
        | "console-promo-video-remove-confirm";
    }
  >,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  const auctionId = tokenToUuid(action.auction);
  const call = { identity: person, ...rpcCall(ctx, useCase), auctionId };
  const context = { person, questions, retry: ctx.callbackQuery?.data };
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: useCase,
    identity_id: person.identityId,
  });
  switch (action.kind) {
    case "console-promo-video":
      return renderPromoVideoResult(
        ctx,
        runtime,
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-promo-video",
        }),
        context,
      );
    // Без чата медиа видео сохранить некуда: подделанная кнопка вопроса не
    // задаёт.
    case "console-promo-video-ask":
      if (runtime.mediaChat?.enabled !== true) {
        await showScreen(
          ctx,
          promoVideoOutcomeScreen({ auctionId, note: "media-off" }),
        );
        return handled("promo video: media-off");
      }
      await askQuestion(
        ctx,
        questions,
        {
          kind: "console-promo-video",
          auctionId,
          telegramUserId: ctx.from?.id ?? 0,
        },
        promoVideoQuestionText(),
      );
      return handled("promo video requested");
    case "console-promo-video-remove":
      await showScreen(ctx, promoVideoRemoveScreen(auctionId));
      return handled("promo video removal confirmation sent");
    case "console-promo-video-remove-confirm":
      return renderPromoVideoResult(
        ctx,
        runtime,
        await runtime.dispatcher.execute({
          ...call,
          intent: "set-promo-video",
          opId: createUuidV7(),
        }),
        context,
      );
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

// Ответ на вопрос о промо-видео (PER-774). Бот копирует видео человека в чат
// медиа ботов, а Auction получает номер поста: так видео одинаково покажут
// оба бота. Прежний пост остаётся в канале — его не удаляет никто. Повтор
// доставки того же ответа — повтор команды (PER-793): ключ выводится из
// сообщения, а пост берётся из памяти процесса, а не публикуется вторым.
async function handlePromoVideoAnswer(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  { albums, posts }: { albums: SeenAlbums; posts: PublishedPosts },
  pending: PendingConsolePromoVideo,
  replyId: number,
  answered: (result?: ExecuteResult) => Promise<void>,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  if (ctx.from?.id !== pending.telegramUserId) {
    return {
      level: "info",
      message: "foreign promo video answer ignored",
      result: "ok",
      use_case: useCase,
    };
  }
  const identity = await resolvePerson(ctx, runtime, useCase);
  if (identity.kind === "failed") return identity.outcome;
  const denied = await denyHubAccessIfNeeded(
    ctx,
    runtime,
    identity,
    useCase,
    false,
  );
  if (denied !== undefined) return denied;
  const { person } = identity;
  if (!canRunAuctions(person)) {
    await answered();
    return refuseConsole(ctx, person);
  }
  const { auctionId } = pending;
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: useCase,
    identity_id: person.identityId,
  });
  // Видео без звуковой дорожки Telegram присылает анимацией (PER-801): пост
  // в чат медиа уходит тем же `copyMessage`.
  if (
    ctx.message?.video === undefined &&
    ctx.message?.animation === undefined
  ) {
    // Тот же вопрос заново, а прежний закрывается.
    await askQuestion(
      ctx,
      questions,
      {
        kind: "console-promo-video",
        auctionId,
        telegramUserId: ctx.from?.id ?? 0,
      },
      promoVideoQuestionText(true),
      replyId,
    );
    return handled("promo video asked again");
  }
  // Видео у аукциона одно: из альбома берётся первое, остальные пропускает
  // проверка альбомов в начале `handleMessage`.
  const message = ctx.message;
  const album = message.media_group_id;
  if (album !== undefined) albums.remember(album);
  const media = runtime.mediaChat;
  const source = questionKey(message.chat.id, message.message_id);
  const remembered = posts.postOf(source);
  const published =
    media === undefined || !media.enabled
      ? undefined
      : remembered !== undefined
        ? { kind: "published" as const, postId: remembered }
        : await media.publish(ctx.api, message.chat.id, message.message_id);
  if (published?.kind !== "published") {
    await answered();
    const note = published === undefined ? "media-off" : "media-failed";
    await showScreen(ctx, promoVideoOutcomeScreen({ auctionId, note }));
    // Отказ Telegram чат медиа уже записал на warn: граница пишет исход.
    return handled(`promo video: ${note}`);
  }
  posts.remember(source, published.postId);
  const result = await runtime.dispatcher.execute({
    identity: person,
    // Медленный `copyMessage` не съедает бюджет `SetPromoVideo`, как
    // `getFile` у фото (PER-728).
    ...afterTelegram(rpcCall(ctx, useCase)),
    auctionId,
    intent: "set-promo-video",
    opId: answerOpId(message, "console-promo-video"),
    postId: published.postId,
  });
  await answered(result);
  return renderPromoVideoResult(ctx, runtime, result, {
    person,
    questions,
    replyId,
  });
}

// Экраны промо-видео (PER-774); остальное — исходы пульта: отказы и сбои
// рисуются, как у его команд.
async function renderPromoVideoResult(
  ctx: UpdateContext,
  runtime: BotRuntime,
  result: ExecuteResult,
  context: {
    person: Person;
    questions: Map<string, PendingInput>;
    retry?: string | undefined;
    replyId?: number;
  },
): Promise<BoundaryOutcome> {
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: "manage_auction",
    identity_id: context.person.identityId,
  });
  switch (result.kind) {
    case "promo-video":
      await showScreen(ctx, promoVideoScreen(result));
      return handled("promo video sent");
    case "promo-video-outcome":
      await showScreen(ctx, promoVideoOutcomeScreen(result));
      return handled(`promo video: ${result.note}`);
    default:
      return renderConsoleResult(ctx, runtime, result, context);
  }
}

// Экраны смены приза (PER-737); остальное — исходы пульта: отказы и сбои
// рисуются, как у его команд.
async function renderRafflePrizeChangeResult(
  ctx: UpdateContext,
  runtime: BotRuntime,
  result: ExecuteResult,
  context: {
    person: Person;
    questions: Map<string, PendingInput>;
    retry?: string | undefined;
    replyId?: number;
  },
): Promise<BoundaryOutcome> {
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: "manage_auction",
    identity_id: context.person.identityId,
  });
  switch (result.kind) {
    case "raffle-prize-change-ask":
      await askRafflePrizeChange(ctx, context.questions, {
        auctionId: result.auctionId,
        prize: result.prize,
        error: result.error,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "raffle prize change requested"
          : "raffle prize change asked again",
      );
    case "raffle-prize-change-confirm":
      await showScreen(ctx, rafflePrizeChangeConfirmScreen(result));
      return handled("raffle prize change confirmation sent");
    case "raffle-prize-change-outcome":
      await showScreen(ctx, rafflePrizeChangeOutcomeScreen(result));
      return handled(`raffle prize change: ${result.note}`);
    default:
      return renderConsoleResult(ctx, runtime, result, context);
  }
}

// Вопрос о новом призе (PER-737): те же текст и отказы, что у «Приза»
// запланированного аукциона; текущий приз — розыгрыша, а не сроков.
function askRafflePrizeChange(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    prize?: string | undefined;
    error?: RafflePrizeAskError | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-raffle-prize-change",
    auctionId: ask.auctionId,
    telegramUserId: ctx.from?.id ?? 0,
  };
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      rafflePrizeAskErrorText[ask.error],
      ask.replaces,
    );
  }
  return askQuestion(
    ctx,
    questions,
    pending,
    rafflePrizeQuestionText(ask.prize),
    ask.replaces,
  );
}

// Объявление аукциона (PER-765). Сюда доходит только держатель права вести
// аукцион; право на приём решает Notifications у Meetups. Своего состояния
// нет: шаблон, лот и фото едут в кнопках номерами, текст — хвостом кадра шага
// и в предпросмотре, а ключ объявления рождается на «Отправить» из
// предпросмотра, на который отвечает подтверждение: второе нажатие того же
// «Отправить» несёт тот же ключ, и второй рассылки не будет.
async function handleAnnouncementCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: Extract<
    CallbackAction,
    {
      kind:
        | "console-announcement"
        | "console-announcement-windows"
        | "console-announcement-lots"
        | "console-announcement-ask"
        | "console-announcement-button"
        | "console-announcement-photo"
        | "console-announcement-media"
        | "console-announcement-send"
        | "console-announcement-audience"
        | "console-announcement-recipients";
    }
  >,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  const auctionId = tokenToUuid(action.auction);
  const call = { identity: person, ...rpcCall(ctx, useCase), auctionId };
  const context = {
    person,
    questions,
    retry: ctx.callbackQuery?.data,
    auctionId,
  };
  const stale = async (): Promise<BoundaryOutcome> => {
    await showScreen(ctx, announcementStaleScreen(auctionId));
    return {
      level: "warn",
      message: "announcement step malformed",
      result: "error",
      use_case: useCase,
      identity_id: person.identityId,
      error_category: "invariant",
      error: "announcement text failed validation",
    };
  };
  switch (action.kind) {
    case "console-announcement":
      return renderAnnouncementResult(
        ctx,
        runtime,
        await runtime.dispatcher.execute({
          ...call,
          intent: "open-announcement",
        }),
        context,
      );
    case "console-announcement-windows":
      return renderAnnouncementResult(
        ctx,
        runtime,
        await runtime.dispatcher.execute({
          ...call,
          intent: "list-announcement-windows",
        }),
        context,
      );
    case "console-announcement-lots":
      return renderAnnouncementResult(
        ctx,
        runtime,
        await runtime.dispatcher.execute({
          ...call,
          intent: "list-announcement-lots",
        }),
        { ...context, page: action.page },
      );
    case "console-announcement-ask":
      return renderAnnouncementResult(
        ctx,
        runtime,
        await runtime.dispatcher.execute({
          ...call,
          intent: "ask-announcement",
          template: action.template,
          ...(action.ref === undefined ? {} : { ref: action.ref }),
        }),
        context,
      );
    case "console-announcement-button":
    case "console-announcement-photo": {
      const text = parseStepText(
        ctx.callbackQuery?.message,
        ctx.me.id,
        action.print,
      );
      if (text === undefined) return stale();
      const result = await runtime.dispatcher.execute(
        action.kind === "console-announcement-button"
          ? {
              ...call,
              intent: "pick-announcement-button",
              button: action.button,
              audience: action.audience,
              ...(action.lot === undefined ? {} : { lot: action.lot }),
            }
          : {
              ...call,
              intent: "ask-announcement-audience",
              button: action.button,
              audience: action.audience,
              ...(action.lot === undefined ? {} : { lot: action.lot }),
              ...(action.photo === undefined ? {} : { photo: action.photo }),
            },
      );
      return renderAnnouncementResult(ctx, runtime, result, {
        ...context,
        text,
      });
    }
    // «Своё фото или видео» (PER-776): вопрос о медиа несёт текст хвостом.
    case "console-announcement-media": {
      const text = parseStepText(
        ctx.callbackQuery?.message,
        ctx.me.id,
        action.print,
      );
      if (text === undefined) return stale();
      const result = await runtime.dispatcher.execute({
        ...call,
        intent: "ask-announcement-media",
        button: action.button,
        audience: action.audience,
        ...(action.lot === undefined ? {} : { lot: action.lot }),
      });
      return renderAnnouncementResult(ctx, runtime, result, {
        ...context,
        text,
      });
    }
    // Аудитория шага «Кому» (PER-779) ведёт к предпросмотру; текст — хвост
    // кадра шага.
    case "console-announcement-recipients": {
      const text = parseStepText(
        ctx.callbackQuery?.message,
        ctx.me.id,
        action.print,
      );
      if (text === undefined) return stale();
      const result = await runtime.dispatcher.execute({
        ...call,
        intent: "preview-announcement",
        button: action.button,
        audience: action.audience,
        ...(action.lot === undefined ? {} : { lot: action.lot }),
        ...(action.photo === undefined ? {} : { photo: action.photo }),
        ...(action.post === undefined ? {} : { post: action.post }),
      });
      return renderAnnouncementResult(ctx, runtime, result, {
        ...context,
        text,
      });
    }
    // «Нет» подтверждения — обратно в «Кому» с той же аудиторией; текст
    // читается из предпросмотра, на который подтверждение отвечает.
    case "console-announcement-audience": {
      const preview = parsePreviewText(
        ctx.callbackQuery?.message,
        ctx.me.id,
        action.print,
      );
      if (preview === undefined) return stale();
      const result = await runtime.dispatcher.execute({
        ...call,
        intent: "ask-announcement-audience",
        button: action.button,
        audience: action.audience,
        ...(action.lot === undefined ? {} : { lot: action.lot }),
        ...(action.photo === undefined ? {} : { photo: action.photo }),
        ...(action.post === undefined ? {} : { post: action.post }),
      });
      return renderAnnouncementResult(ctx, runtime, result, {
        ...context,
        text: preview.text,
      });
    }
    case "console-announcement-send": {
      const preview = parsePreviewText(
        ctx.callbackQuery?.message,
        ctx.me.id,
        action.print,
      );
      if (preview === undefined) return stale();
      const result = await runtime.dispatcher.execute({
        ...call,
        intent: "send-announcement",
        announcementId: uuidV7Of(
          `auction-announcement:${ctx.chat?.id ?? 0}:${preview.messageId}`,
          preview.sentAt,
        ),
        text: preview.text,
        button: action.button,
        audience: action.audience,
        ...(action.lot === undefined ? {} : { lot: action.lot }),
        ...(action.photo === undefined ? {} : { photo: action.photo }),
        ...(action.photoPrint === undefined
          ? {}
          : { photoPrint: action.photoPrint }),
        ...(action.post === undefined ? {} : { post: action.post }),
      });
      return renderAnnouncementResult(ctx, runtime, result, context);
    }
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

// Ответ на вопрос о своём медиа объявления (PER-776). Бот копирует сообщение
// человека в чат медиа ботов и ведёт к предпросмотру с номером поста: так
// медиа одинаково покажут оба бота, а в команду уходит только номер. Текст
// объявления ответ читает из хвоста вопроса, на который отвечает.
async function handleAnnouncementMedia(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  albums: SeenAlbums,
  pending: PendingConsoleAnnouncementMedia,
  replyId: number,
  answered: (result?: ExecuteResult) => Promise<void>,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  if (ctx.from?.id !== pending.telegramUserId) {
    return {
      level: "info",
      message: "foreign announcement media answer ignored",
      result: "ok",
      use_case: useCase,
    };
  }
  const identity = await resolvePerson(ctx, runtime, useCase);
  if (identity.kind === "failed") return identity.outcome;
  const denied = await denyHubAccessIfNeeded(
    ctx,
    runtime,
    identity,
    useCase,
    false,
  );
  if (denied !== undefined) return denied;
  const { person } = identity;
  if (!canRunAuctions(person)) {
    await answered();
    return refuseConsole(ctx, person);
  }
  const { auctionId } = pending;
  const context = { person, questions, replyId };
  const text = parseStepText(
    ctx.message?.reply_to_message,
    ctx.me.id,
    pending.print,
  );
  if (text === undefined) {
    await answered();
    await showScreen(ctx, announcementStaleScreen(auctionId));
    return {
      level: "warn",
      message: "announcement step malformed",
      result: "error",
      use_case: useCase,
      identity_id: person.identityId,
      error_category: "invariant",
      error: "announcement text failed validation",
    };
  }
  const step = {
    button: pending.button,
    audience: pending.audience,
    ...(pending.lot === undefined ? {} : { lot: pending.lot }),
  };
  if (!parseAnnouncementMedia(ctx.message)) {
    // Тот же шаг заново: вопрос несёт текст, а прежний вопрос закрывается.
    await askQuestion(
      ctx,
      questions,
      bodyOf(pending),
      announcementMediaQuestionText(text, true),
      replyId,
      undefined,
      "HTML",
    );
    return {
      level: "info",
      message: "announcement media asked again",
      result: "ok",
      use_case: useCase,
      identity_id: person.identityId,
    };
  }
  // Альбом приходит сообщением на каждый снимок, а объявление несёт одно
  // медиа: берётся первый снимок, остальные пропускает проверка альбомов в
  // начале `handleMessage`, и второго поста в канале нет.
  const album = ctx.message?.media_group_id;
  if (album !== undefined) albums.remember(album);
  const media = runtime.mediaChat;
  const published =
    media === undefined || !media.enabled
      ? undefined
      : await media.publish(
          ctx.api,
          ctx.chat?.id ?? 0,
          ctx.message?.message_id ?? 0,
        );
  if (published?.kind !== "published") {
    await answered();
    const note = published === undefined ? "media-off" : "media-failed";
    await showScreen(
      ctx,
      announcementOutcomeScreen({
        kind: "announcement-outcome",
        auctionId,
        note,
      }),
    );
    // Отказ Telegram чат медиа уже записал на warn: граница пишет исход.
    return {
      level: "info",
      message: `announcement: ${note}`,
      result: "ok",
      use_case: useCase,
      identity_id: person.identityId,
    };
  }
  const result = await runtime.dispatcher.execute({
    identity: person,
    ...rpcCall(ctx, useCase),
    auctionId,
    intent: "ask-announcement-audience",
    ...step,
    post: published.postId,
  });
  await answered(result);
  return renderAnnouncementResult(ctx, runtime, result, { ...context, text });
}

// Экраны объявления (PER-765); остальное — исходы пульта: отказы и сбои
// рисуются, как у его команд.
async function renderAnnouncementResult(
  ctx: UpdateContext,
  runtime: BotRuntime,
  result: ExecuteResult,
  context: {
    person: Person;
    questions: Map<string, PendingInput>;
    retry?: string | undefined;
    replyId?: number;
    text?: string;
    page?: number;
    auctionId?: string;
  },
): Promise<BoundaryOutcome> {
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: "manage_auction",
    identity_id: context.person.identityId,
  });
  // Сбой, который повтор вылечит, на шаге с текстом хвостом или до рассылки,
  // которая ещё не видит публикацию (PER-792): кадр несёт текст шага, и
  // «Повторить» доходит до подсчёта, а не до «Шаг устарел».
  const { retry, auctionId } = context;
  if (retry !== undefined && auctionId !== undefined) {
    if (
      result.kind === "announcement-outcome" &&
      result.note === "not-replicated"
    ) {
      await showScreen(
        ctx,
        announcementRetryScreen({
          auctionId,
          reason: "not-replicated",
          retry,
          text: context.text,
        }),
      );
      return handled("announcement: not-replicated");
    }
    if (retryable(result) && context.text !== undefined) {
      await showScreen(
        ctx,
        announcementRetryScreen({
          auctionId,
          reason: "unavailable",
          retry,
          text: context.text,
        }),
      );
      return {
        ...screenBoundary(result, {
          ok: [],
          okMessage: "auction console handled",
          rejectedMessage: "auction console rejected",
          useCase: "manage_auction",
        }),
        identity_id: context.person.identityId,
      };
    }
  }
  const moments = {
    timeZone: runtime.communityTimeZone ?? "UTC",
    today: (runtime.today ?? utcToday)(),
  };
  switch (result.kind) {
    case "announcement-menu":
      await showScreen(ctx, announcementMenuScreen(result));
      return handled("announcement menu sent");
    case "announcement-windows":
      await showScreen(ctx, announcementWindowsScreen(result, moments));
      return handled("announcement windows sent");
    case "announcement-lots":
      await showScreen(ctx, announcementLotsScreen(result, context.page ?? 0));
      return handled("announcement lots sent");
    case "announcement-ask": {
      const pending: PendingBody = {
        kind: "console-announcement",
        auctionId: result.auctionId,
        template: result.template,
        ...(result.ref === undefined ? {} : { ref: result.ref }),
        telegramUserId: ctx.from?.id ?? 0,
      };
      if (result.error !== undefined) {
        await refuseAnswer(
          ctx,
          context.questions,
          pending,
          announcementAskErrorText[result.error],
          context.replyId,
        );
        return handled("announcement asked again");
      }
      await askQuestion(
        ctx,
        context.questions,
        pending,
        announcementQuestionText(result.draft, moments),
        context.replyId,
        undefined,
        "HTML",
      );
      return handled("announcement requested");
    }
    case "announcement-button-ask":
      await showScreen(ctx, announcementButtonScreen(result));
      return handled("announcement button asked");
    case "announcement-photo-ask":
      if (context.text === undefined) break;
      await showScreen(
        ctx,
        announcementPhotoScreen({ ...result, text: context.text }),
      );
      return handled("announcement photo asked");
    case "announcement-media-ask":
      if (context.text === undefined) break;
      await askQuestion(
        ctx,
        context.questions,
        {
          kind: "console-announcement-media",
          auctionId: result.auctionId,
          button: result.button,
          print: fingerprint(context.text),
          audience: result.audience,
          ...(result.lot === undefined ? {} : { lot: result.lot.index }),
          telegramUserId: ctx.from?.id ?? 0,
        },
        announcementMediaQuestionText(context.text),
        context.replyId,
        undefined,
        "HTML",
      );
      return handled("announcement media requested");
    case "announcement-audience-ask":
      if (context.text === undefined) break;
      await showScreen(
        ctx,
        announcementAudienceScreen({ ...result, text: context.text }),
      );
      return handled("announcement audience asked");
    case "announcement-preview":
      if (context.text === undefined) break;
      await sendAnnouncementPreview(ctx, runtime, context.person, {
        ...result,
        text: context.text,
      });
      return handled("announcement preview sent");
    case "announcement-sent":
    case "announcement-outcome":
      await showScreen(ctx, announcementOutcomeScreen(result));
      return handled(
        result.kind === "announcement-sent"
          ? result.repeated
            ? "announcement repeated"
            : "announcement accepted"
          : `announcement: ${result.note}`,
      );
    default:
      return renderConsoleResult(ctx, runtime, result, context);
  }
  return unexpectedOutcome(
    `announcement step without text: ${result.kind}`,
    context.person.identityId,
    "manage_auction",
  );
}

// Предпросмотр — ровно то сообщение, которое получит участник: тот же рендер
// вести и та же отправка с фото лота, что у доставки хаба. Фото читается
// правами автора; не прочиталось — предпросмотр, как и рассылка, уходит
// текстом. Подтверждение отвечает на предпросмотр: «Отправить» читает текст
// оттуда.
async function sendAnnouncementPreview(
  ctx: UpdateContext,
  runtime: BotRuntime,
  person: Person,
  preview: Extract<ExecuteResult, { kind: "announcement-preview" }> & {
    text: string;
  },
): Promise<void> {
  const button =
    preview.button === "none"
      ? undefined
      : preview.button === "lot"
        ? preview.lot === undefined
          ? undefined
          : { kind: "lot" as const, lotId: preview.lot.lotId }
        : { kind: preview.button };
  const notice = {
    kind: "organizer-announcement" as const,
    auctionId: preview.auctionId,
    text: preview.text,
    ...(button === undefined ? {} : { button }),
    ...(preview.photo === undefined
      ? {}
      : {
          photo: { lotId: preview.photo.lotId, photoId: preview.photo.photoId },
        }),
    ...(preview.post === undefined ? {} : { post: preview.post }),
  };
  const message = renderOutgoingNotification(notice);
  const photos = createAnnouncementPhotos(async (photo) => {
    const screens = runtime.auction;
    if (screens === undefined) throw new Error("auction not configured");
    return screens
      .screenPorts(rpcCall(ctx, "manage_auction"))
      .image.getLotPhoto({ viewer: viewerOf(person), ...photo });
  }, logMissingAnnouncementPhoto(runtime.logger));
  if (ctx.callbackQuery !== undefined && ctx.pressedGone !== true) {
    await clearCallbackKeyboard(ctx);
  }
  const chatId = ctx.chat?.id ?? 0;
  const sent = await sendOrganizerAnnouncement(
    ctx.api,
    chatId,
    {
      text: message.text,
      ...(notice.photo === undefined ? {} : { photo: notice.photo }),
      ...(notice.post === undefined ? {} : { post: notice.post }),
    },
    {
      photos,
      media: runtime.mediaChat,
      viewerId: person.identityId,
      markup: message.keyboard,
      mark: screenMark("notification"),
    },
  );
  const confirm = announcementConfirmScreen({
    auctionId: preview.auctionId,
    text: preview.text,
    button: preview.button,
    lot: preview.lot,
    // Фото или пост, которых автор не увидел, получатели тоже не получат.
    photo: sent.withPhoto ? preview.photo?.index : undefined,
    photoPrint:
      sent.withPhoto && preview.photo !== undefined
        ? fingerprint(preview.photo.photoId)
        : undefined,
    post: sent.withPost ? preview.post : undefined,
    audience: preview.audience,
    audiences: preview.audiences,
    recipientCount: preview.recipientCount,
  });
  await ctx.reply(confirm.text, {
    reply_parameters: { message_id: sent.messageId },
    parse_mode: "HTML",
    ...screenMark(confirm.id),
    reply_markup: confirm.keyboard,
  });
}

// Фото приза идущего розыгрыша (PER-773). Сюда доходит только держатель
// права вести аукцион; право на фото решает Auction у Meetups. Своего
// состояния нет: аукцион едет в кнопке, а ключ снятия рождается на «Да».
async function handleRafflePrizePhotoCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: Extract<
    CallbackAction,
    {
      kind:
        | "console-raffle-prize-photo"
        | "console-raffle-prize-photo-ask"
        | "console-raffle-prize-photo-remove"
        | "console-raffle-prize-photo-remove-confirm";
    }
  >,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  const auctionId = tokenToUuid(action.auction);
  const call = { identity: person, ...rpcCall(ctx, useCase), auctionId };
  // «Повторить» после сбоя ведёт на экран фото: он прочитает розыгрыш заново,
  // а снятие, ответ на которое потерялся, могло пройти.
  const context = {
    person,
    questions,
    retry: consoleRafflePrizePhotoData(action.auction),
  };
  switch (action.kind) {
    case "console-raffle-prize-photo":
      return renderRafflePrizePhotoResult(
        ctx,
        runtime,
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-raffle-prize-photo",
        }),
        context,
      );
    case "console-raffle-prize-photo-ask":
      return renderRafflePrizePhotoResult(
        ctx,
        runtime,
        await runtime.dispatcher.execute({
          ...call,
          intent: "ask-raffle-prize-photo",
        }),
        context,
      );
    // Подтверждение Auction не читает: розыгрыш, приз которого уже не
    // меняется, ответит отказом на «Да».
    case "console-raffle-prize-photo-remove":
      await showScreen(ctx, rafflePrizePhotoRemoveConfirmScreen(auctionId));
      return {
        level: "info",
        message: "raffle prize photo removal confirmation sent",
        result: "ok",
        use_case: useCase,
        identity_id: person.identityId,
      };
    case "console-raffle-prize-photo-remove-confirm":
      return renderRafflePrizePhotoResult(
        ctx,
        runtime,
        await runtime.dispatcher.execute({
          ...call,
          intent: "remove-raffle-prize-photo",
          opId: createUuidV7(),
        }),
        context,
      );
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

// Экраны фото приза (PER-773); остальное — исходы пульта: отказы и сбои
// рисуются, как у его команд.
async function renderRafflePrizePhotoResult(
  ctx: UpdateContext,
  runtime: BotRuntime,
  result: ExecuteResult,
  context: {
    person: Person;
    questions: Map<string, PendingInput>;
    retry?: string | undefined;
    replyId?: number;
  },
): Promise<BoundaryOutcome> {
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: "manage_auction",
    identity_id: context.person.identityId,
  });
  switch (result.kind) {
    case "raffle-prize-photo":
      await showScreen(ctx, rafflePrizePhotoScreen(result));
      return handled("raffle prize photo sent");
    case "raffle-prize-photo-ask":
      await askRafflePrizePhoto(ctx, context.questions, {
        auctionId: result.auctionId,
        error: result.error,
        maxBytes: result.maxBytes,
        replaces: context.replyId,
      });
      return handled(
        result.error === undefined
          ? "raffle prize photo requested"
          : "raffle prize photo asked again",
      );
    case "raffle-prize-photo-outcome":
      await showScreen(ctx, rafflePrizePhotoOutcomeScreen(result));
      return handled(`raffle prize photo: ${result.note}`);
    default:
      return renderConsoleResult(ctx, runtime, result, context);
  }
}

// Вопрос о фото приза (PER-773): ответ — фотография; отказ — тот же вопрос с
// причиной, как у фото лота.
function askRafflePrizePhoto(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  ask: {
    auctionId: string;
    error?: RafflePrizePhotoAskError | undefined;
    maxBytes?: number | undefined;
    replaces?: number | undefined;
  },
): Promise<void> {
  const pending: PendingBody = {
    kind: "console-raffle-prize-photo",
    auctionId: ask.auctionId,
    telegramUserId: ctx.from?.id ?? 0,
  };
  if (ask.error !== undefined) {
    return refuseAnswer(
      ctx,
      questions,
      pending,
      rafflePrizePhotoAskErrorText(ask.error, ask.maxBytes),
      ask.replaces,
    );
  }
  return askQuestion(
    ctx,
    questions,
    pending,
    rafflePrizePhotoPrompt,
    ask.replaces,
  );
}

// Ответ на вопрос о фото приза (PER-773). Фото скачивается здесь, на краю,
// как фото лота: путь даёт `getFile`, байты — порт скачивания, а юзкейс
// получает только байты. `photoId` выводится из самого ответа (PER-699):
// повторная доставка того же сообщения приходит в Auction повтором, а то же
// фото, присланное заново после замены, — новой командой, и Auction не
// примет его за повтор старой. Альбом даёт приз одним фото — первым
// снимком: остальные пропускает проверка альбомов в начале `handleMessage`.
async function answerRafflePrizePhoto(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  photos: { files: TelegramFiles; albums: SeenAlbums },
  pending: PendingConsoleRafflePrizePhoto,
  replyId: number,
  answered: (result?: ExecuteResult) => Promise<void>,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  if (ctx.from?.id !== pending.telegramUserId) {
    return {
      level: "info",
      message: "foreign raffle prize photo answer ignored",
      result: "ok",
      use_case: useCase,
    };
  }
  const identity = await resolvePerson(ctx, runtime, useCase);
  if (identity.kind === "failed") return identity.outcome;
  const denied = await denyHubAccessIfNeeded(
    ctx,
    runtime,
    identity,
    useCase,
    false,
  );
  if (denied !== undefined) return denied;
  const { person } = identity;
  if (!canRunAuctions(person)) {
    await answered();
    return refuseConsole(ctx, person);
  }
  const message = ctx.message;
  const { auctionId } = pending;
  const album = message?.media_group_id;
  if (album !== undefined) photos.albums.remember(album);
  const again = (error: RafflePrizePhotoAskError) =>
    askRafflePrizePhoto(ctx, questions, {
      auctionId,
      error,
      replaces: replyId,
    });
  const input = parseLotPhoto(message);
  if (message === undefined || input.kind === "not-photo") {
    await again("photo-needed");
    return {
      level: "info",
      message: "raffle prize photo asked again",
      result: "ok",
      use_case: useCase,
      identity_id: person.identityId,
    };
  }
  // Скачивание — тоже ожидание человека: «печатает…» идёт с него.
  ctx.waiting?.begin();
  const downloaded = await downloadPhoto(ctx, photos.files, input.fileId);
  if (downloaded.kind === "failed") {
    await again("photo-unavailable");
    return {
      level: "warn",
      message: "raffle prize photo download failed",
      result: "error",
      use_case: useCase,
      identity_id: person.identityId,
      error_category:
        downloaded.reason === "timeout" ? "timeout" : "dependency_unavailable",
      error: downloaded.cause.message,
    };
  }
  const result = await runtime.dispatcher.execute({
    identity: person,
    auctionId,
    intent: "set-raffle-prize-photo",
    photoId: answerOpId(message, "console-raffle-prize-photo"),
    image: downloaded.bytes,
    ...afterTelegram(rpcCall(ctx, useCase)),
  });
  if (retryable(result)) {
    await again("photo-not-saved");
    return {
      level: "warn",
      message: "raffle prize photo not saved",
      result: "error",
      use_case: useCase,
      identity_id: person.identityId,
      error_category:
        result.kind === "dependency-rejected" && result.reason === "timeout"
          ? "timeout"
          : "dependency_unavailable",
      error: "set_raffle_prize_photo_failed",
    };
  }
  const outcome = await renderRafflePrizePhotoResult(ctx, runtime, result, {
    person,
    questions,
    replyId,
  });
  if (result.kind !== "raffle-prize-photo-ask") await answered(result);
  return outcome;
}

// «Ставки зала» помощника (PER-565, ADR-070). Сюда доходит только держатель
// права вести аукцион; право на чтение и ставку решает Auction. Своего
// состояния нет: лот, человек и цена едут в кнопке, а ключ ставки рождается
// на нажатие «Да».
async function handleFloorCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  questions: Map<string, PendingInput>,
  person: Person,
  action: Extract<
    CallbackAction,
    {
      kind:
        | "console-floor"
        | "console-floor-search"
        | "console-floor-edit"
        | "console-floor-add"
        | "console-floor-remove"
        | "console-floor-pick"
        | "console-floor-confirm"
        | "console-floor-leader";
    }
  >,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "manage_auction";
  const call = { identity: person, ...rpcCall(ctx, useCase) };
  // «Повторить» после сбоя на «Да» ведёт к подтверждению, а не к ставке:
  // ставка, ответ на которую потерялся, могла пройти (ADR-070 п. 5).
  const retry =
    action.kind === "console-floor-confirm"
      ? floorPickData(action.lot, action.person, action.minorUnits)
      : ctx.callbackQuery?.data;
  const render = (result: ExecuteResult) =>
    renderFloorResult(ctx, runtime, result, { person, questions, retry });
  switch (action.kind) {
    case "console-floor":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-floor-bids",
          auctionId: tokenToUuid(action.auction),
          page: action.page,
        }),
      );
    case "console-floor-search":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "ask-floor-search",
          auctionId: tokenToUuid(action.auction),
        }),
      );
    case "console-floor-edit":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "view-floor-bids",
          auctionId: tokenToUuid(action.auction),
          page: 0,
          edit: true,
        }),
      );
    case "console-floor-add":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "add-floor-member",
          auctionId: tokenToUuid(action.auction),
          memberId: tokenToUuid(action.member),
        }),
      );
    case "console-floor-remove":
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "remove-floor-member",
          auctionId: tokenToUuid(action.auction),
          memberId: tokenToUuid(action.member),
        }),
      );
    // Лидер — на своём месте с пометкой (решение владельца 20.10.2026):
    // нажатие отвечает подсказкой, экран остаётся, Auction не зовётся.
    case "console-floor-leader":
      await ctx.waiting?.answer(floorLeaderToast);
      ctx.liveFloorShown = true;
      return {
        level: "info",
        message: "floor leader press answered",
        result: "ok",
        use_case: useCase,
        identity_id: person.identityId,
      };
    case "console-floor-pick":
    case "console-floor-confirm": {
      const target = {
        lotId: tokenToUuid(action.lot),
        participantId: tokenToUuid(action.person),
        amount: { minorUnits: action.minorUnits, currency: lotCurrency },
      };
      // Ставка без подтверждения (PER-816): защита от миссклика — явный состав
      // зала, а ошибку исправляет снятие участника с лота. Старая кнопка «Да»
      // ставит так же.
      return render(
        await runtime.dispatcher.execute({
          ...call,
          intent: "place-floor-bid",
          target,
          opId: createUuidV7(),
        }),
      );
    }
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

// Исход «Ставок зала»: экран людей, подтверждение, вопрос об имени либо кадр
// отказа пульта — отказы у экрана те же, что у пульта.
async function renderFloorResult(
  ctx: UpdateContext,
  runtime: BotRuntime,
  result: ExecuteResult,
  context: {
    person: Person;
    questions: Map<string, PendingInput>;
    retry?: string | undefined;
    replyId?: number;
  },
): Promise<BoundaryOutcome> {
  const handled = (message: string): BoundaryOutcome => ({
    level: "info",
    message,
    result: "ok",
    use_case: "manage_auction",
    identity_id: context.person.identityId,
  });
  switch (result.kind) {
    case "floor-bids": {
      const view: FloorScreenView = {
        floor: result.floor,
        page: result.page,
        ...(result.note === undefined ? {} : { note: result.note }),
        ...(result.search === undefined ? {} : { search: result.search }),
        ...(result.edit === true ? { edit: true } : {}),
        ...(result.stale === true ? { stale: true } : {}),
      };
      const sent = await showScreen(ctx, floorScreen(view));
      // Экран правится дальше по потоку аукциона, как пульт ведущего.
      const chatId = ctx.chat?.id;
      const pressed = ctx.callbackQuery?.message;
      const messageId =
        sent?.message_id ??
        (ctx.fresh === true ? undefined : pressed?.message_id);
      if (
        ctx.liveFloors !== undefined &&
        chatId !== undefined &&
        messageId !== undefined
      ) {
        const kept = ctx.liveFloors.shown(chatId, messageId, {
          person: context.person,
          view,
        });
        if (messageId === pressed?.message_id) ctx.liveFloorShown = kept;
      }
      return handled(
        result.note === undefined
          ? "floor bids sent"
          : `floor bids sent: ${result.note.kind}`,
      );
    }
    case "floor-confirm":
      await showScreen(ctx, floorConfirmScreen(result));
      return handled("floor bid confirmation sent");
    case "floor-search-ask":
      await askQuestion(
        ctx,
        context.questions,
        {
          kind: "floor-search",
          auctionId: result.auctionId,
          telegramUserId: ctx.from?.id ?? 0,
        },
        escapeHtml(floorSearchQuestionText),
        context.replyId,
      );
      return handled("floor search requested");
    default:
      return renderConsoleResult(ctx, runtime, result, context);
  }
}

// Чтение «Ставок зала» вне update (PER-565): тот же юзкейс, что у «Обновить»,
// правами помощника, открывшего экран, с той же страницей людей.
async function readLiveFloor(
  runtime: BotRuntime,
  entry: LiveScreenTarget,
): Promise<LiveScreenRead<FloorScreenView>> {
  const result = await runtime.dispatcher.execute({
    identity: entry.person,
    auctionId: entry.auctionId,
    intent: "view-floor-bids",
    page: entry.params.page,
    requestId: createUuidV7(),
    useCase: "manage_auction",
  });
  switch (result.kind) {
    case "floor-bids":
      return {
        kind: "view",
        view: { floor: result.floor, page: result.page },
      };
    case "auction-console-refused":
      return { kind: "refused" };
    default:
      reportLiveConsoleFailure(runtime.logger, result.kind);
      return { kind: "failed" };
  }
}

// FAQ аукциона — экран оболочки хаба. Кнопка несёт аукцион, чтобы возврат не
// зависел от памяти процесса и повторно проходил общий шлюз аукционного дерева.
async function handleAuctionFaqCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  auction: string,
  fromEvents: boolean,
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "view_auction";
  const data = auctionFaqData(auction, fromEvents);
  const identity = await resolvePerson(ctx, runtime, useCase, data);
  if (identity.kind === "failed") return identity.outcome;
  const denied = await denyHubAccessIfNeeded(
    ctx,
    runtime,
    identity,
    useCase,
    true,
  );
  if (denied !== undefined) return denied;

  await showScreen(
    ctx,
    auctionFaqScreen(runtime.faq ?? defaultFaq, auction, fromEvents),
  );
  return {
    level: "info",
    message: "auction FAQ screen sent",
    result: "ok",
    use_case: useCase,
    identity_id: identity.person.identityId,
  };
}

// Кнопка аукциона сходки (PER-307). Политика хаба идёт первой — кадры P-14 и
// P-17, как у любой кнопки, — затем шлюз пакета с поверхностью `hub`. Отказ
// Auction — кадр недоступности с повтором: экран не показывается без чтения.
async function handleAuctionCallback(
  ctx: UpdateContext,
  runtime: BotRuntime,
  data: string,
  lotPhotos: LotPhotos,
  delivery: {
    questions: Map<string, PendingInput>;
    // Ответ на вопрос листа ставки: на какое сообщение ответили и чем.
    answer?: { replyId: number; text?: string };
  },
): Promise<BoundaryOutcome> {
  const useCase: ProductUseCase = "view_auction";
  const identity = await resolvePerson(ctx, runtime, useCase, data);
  // Вход из «Событий» (PER-669): дерево разбирает кнопку без отметки, а
  // готовый экран её получает обратно — повтор после сбоя идёт исходной.
  const { data: treeData, entry } = auctionEntryOf(data);
  if (identity.kind === "failed") return identity.outcome;
  const denied = await denyHubAccessIfNeeded(
    ctx,
    runtime,
    identity,
    useCase,
    true,
  );
  if (denied !== undefined) return denied;
  const person = identity.person;
  if (runtime.auction === undefined) {
    await showRefusal(ctx, unavailableText, exitToMeetups());
    return {
      level: "error",
      message: "auction is not configured",
      result: "error",
      use_case: useCase,
      identity_id: person.identityId,
      error_category: "dependency_unavailable",
      error: "auction_not_configured",
    };
  }
  const resolved = packageIdentity(person, identity.blocked);
  const ports = runtime.auction.screenPorts(rpcCall(ctx, useCase));
  const { answer } = delivery;
  const input: AuctionUpdate["input"] =
    answer === undefined
      ? { kind: "callback", data: treeData }
      : {
          kind: "reply",
          data: treeData,
          ...(answer.text === undefined ? {} : { text: answer.text }),
        };
  let result: AuctionResult;
  try {
    result = await hubTradeCallback({
      ports: {
        // Личность уже разрешена этим update: шлюз её не перечитывает.
        identity: { resolveIdentity: () => Promise.resolve(resolved) },
        auction: ports.auction,
        ...(runtime.achievements === undefined
          ? {}
          : { achievements: runtime.achievements(rpcCall(ctx, useCase)) }),
        operations: ports.operations,
        ...(runtime.favorites === undefined
          ? {}
          : { favorites: runtime.favorites(rpcCall(ctx, useCase)) }),
        ...(runtime.proxyExplainer === undefined
          ? {}
          : {
              proxyExplainer: runtime.proxyExplainer(rpcCall(ctx, useCase)),
            }),
        // Промо-видео (PER-774): корень ставит «🎬 Промо» только тогда, когда
        // пост есть чем показать.
        ...(runtime.mediaChat?.enabled === true
          ? { media: true as const }
          : {}),
      },
      identity: resolved,
      user: {
        telegramUserId: ctx.from?.id ?? 0,
        ...(ctx.from?.username === undefined
          ? {}
          : { telegramUsername: ctx.from.username }),
      },
      input,
    });
  } catch (cause) {
    // Лот, которого Auction не знает или который смотрящему не виден, —
    // NOT_FOUND у `GetLot`, им начинаются карточка, хронология и экран сета.
    // Лента на аукцион, которого нет, отвечает пустой страницей, так что её
    // отказ — всегда сбой.
    const failure =
      cause instanceof FinalBidReadUnavailable ? cause.cause : cause;
    const parsed = parseAuctionCallback(treeData);
    const notFound =
      failure instanceof ConnectError &&
      failure.code === Code.NotFound &&
      parsed.ok &&
      (parsed.intent.kind === "lot" ||
        parsed.intent.kind === "set" ||
        parsed.intent.kind === "history" ||
        parsed.intent.kind === "follow" ||
        parsed.intent.kind === "unfollow");
    // Сбой на ответе вопроса оставляет вопрос открытым: повтор — тот же
    // ответ ещё раз, а «Повторить» с шагом вопроса сработало бы как «Отмена».
    await showRefusal(
      ctx,
      notFound
        ? "Лот не найден или больше недоступен."
        : cause instanceof FinalBidReadUnavailable
          ? cause.message
          : unavailableText,
      (() => {
        const back = auctionRootFrom([
          treeData,
          ...(ctx.callbackQuery?.message?.reply_markup?.inline_keyboard.flatMap(
            (row) =>
              row.flatMap((button) =>
                "callback_data" in button
                  ? [auctionEntryOf(button.callback_data).data]
                  : [],
              ),
          ) ?? []),
        ]);
        return back === undefined
          ? notFound || answer !== undefined
            ? exitToMeetups()
            : exitRetry(data)
          : withNav(
              answer !== undefined || notFound
                ? new InlineKeyboard()
                : new InlineKeyboard().text(retryLabel, data),
              {
                name: "Аукцион",
                data: back,
              },
            );
      })(),
    );
    return {
      level: notFound ? "warn" : "error",
      message: "auction screen rejected",
      result: "error",
      use_case: useCase,
      identity_id: person.identityId,
      error_category: notFound
        ? "visibility"
        : failure instanceof ConnectError
          ? grpcFailureCategory(Code[failure.code])
          : "unexpected",
      ...(failure instanceof ConnectError
        ? { grpc_code: Code[failure.code] }
        : {}),
      error: errorText(cause),
    };
  }
  switch (result.kind) {
    case "denied": {
      // Политика хаба уже пропустила человека, поэтому отказ шлюза — расхождение
      // кругов, а не штатный путь; кадр тот же, что у политики хаба.
      const access = result.reason === "blocked" ? "blocked" : "pending";
      const frame = noAccessFrame(runtime, access);
      await showFrame(
        ctx,
        frame.id,
        hubAccessText(access, person.identityId, ctx.from?.username),
        frame.keyboard,
      );
      return hubAccessOutcome(access, person.identityId, useCase);
    }
    case "unreadable":
      await showRefusal(
        ctx,
        "Не получилось прочитать эту кнопку. Открой раздел заново.",
        exitToMeetups(),
      );
      return {
        level: "warn",
        message: "malformed auction callback data",
        result: "error",
        use_case: useCase,
        identity_id: person.identityId,
        error_category: "invariant",
        error: result.error.reason,
      };
    case "screen":
      break;
    default: {
      const _exhaustive: never = result;
      return unexpectedOutcome(String(_exhaustive), undefined, useCase);
    }
  }
  const canManage = canRunAuctions(person);
  const shownBody =
    ctx.liveCards !== undefined &&
    ctx.chat?.id !== undefined &&
    ctx.liveCards.watching(ctx.chat.id)
      ? keepWatching(result.body)
      : result.body;
  // Статус нужен только ряду «Добавить лот»; читается он у пульта, который
  // Auction отдаёт держателю права вести аукцион.
  const feedAuctionId = canManage ? feedAuctionOf(shownBody) : undefined;
  const canAddLots =
    feedAuctionId === undefined
      ? undefined
      : await auctionAcceptsLots(ctx, runtime, person, feedAuctionId);
  const winnerUsername = await soldWinnerUsername(
    runtime,
    viewerOf(person),
    shownBody,
  );
  const view: AuctionView = {
    body: shownBody,
    rootParent: rootParentOf(ctx, shownBody, entry),
    entry,
    presentation: runtime.presentation ?? "rich",
    timeZone: runtime.communityTimeZone ?? "UTC",
    today: communityToday(ctx),
    // Пульт и входы в форму лота видит держатель права вести аукцион — того
    // же, что «Включить аукцион» (ADR-070, RFC-016).
    canManage,
    ...(runtime.mediaChat?.enabled === true ? { media: true } : {}),
    ...(runtime.hall === undefined ? {} : { hall: runtime.hall }),
    ...(canAddLots === undefined ? {} : { canAddLots }),
    ...(winnerUsername === undefined ? {} : { winnerUsername }),
  };
  const shown = auctionScreen(view);
  if (shown.asks === true) {
    // Вопрос — новым сообщением с режимом ответа; отвергнутый ответ задаёт
    // его заново, а прежний вопрос закрывается после нового.
    await askAuctionQuestion(
      ctx,
      delivery.questions,
      shown.screen,
      answer?.replyId,
    );
    // Вопрос автоставки не занимает сообщение живой карточки. Оставляем её в
    // реестре: поток должен обновить карточку после принятого лимита (PER-823).
    if (
      result.body.blocks.some(
        (block) => block.kind === "question" && block.liveFinal === true,
      )
    ) {
      ctx.liveShown = true;
    }
    return {
      level: "info",
      message: "auction question asked",
      result: "ok",
      use_case: useCase,
      identity_id: person.identityId,
    };
  }
  // Промо-видео (PER-774): копия поста новым сообщением, а экран, с которого
  // нажали, остаётся. Поста нет или Telegram его не отдал — ответ на нажатие
  // «видео недоступно», и корень цел.
  if (shown.promo !== undefined) {
    const postId = shown.promo.postId;
    const media = runtime.mediaChat;
    const sent =
      postId === undefined || media === undefined
        ? undefined
        : await media.show(ctx.api, ctx.chat?.id ?? 0, postId, {
            caption: shown.screen.text,
            format: "HTML",
            markup: shown.screen.keyboard,
            mark: screenMark(shown.screen.id),
          });
    if (sent?.kind !== "shown") {
      await ctx.waiting?.answer(promoUnavailableText);
    }
    return {
      level: "info",
      message:
        sent?.kind === "shown"
          ? "auction promo video sent"
          : "auction promo video unavailable",
      result: "ok",
      use_case: useCase,
      identity_id: person.identityId,
    };
  }
  // Ответ принят: результат приходит одним новым сообщением, а «Отмена»
  // вопроса снимается.
  if (answer !== undefined) ctx.fresh = true;
  const achievementReads = runtime.achievements?.(rpcCall(ctx, useCase));
  const delivered = await deliverAuctionScreen(ctx, {
    view,
    lotPhotos,
    image: {
      ...ports.image,
      ...(achievementReads === undefined
        ? {}
        : {
            getAchievementImage: (code: string) =>
              achievementReads.getImage(code),
          }),
    },
    viewer: viewerOf(person),
    logger: runtime.logger,
  });
  const photoNote = delivered.note;
  // Карточка финала (PER-336): сообщение, в котором она оказалась, правится
  // дальше по потоку аукциона.
  const chatId = ctx.chat?.id;
  if (ctx.liveCards !== undefined && chatId !== undefined) {
    const live = liveCardOf(shownBody, viewerOf(person));
    if (delivered.messageId !== undefined) {
      const kept = ctx.liveCards.shown(chatId, delivered.messageId, live);
      if (delivered.messageId === ctx.callbackQuery?.message?.message_id) {
        ctx.liveShown = kept;
      }
    }
    for (const block of result.body.blocks) {
      if (
        block.kind === "accepted" &&
        block.command === "proxy" &&
        block.liveFinal === true
      ) {
        ctx.liveCards.proxyLimitSet({
          chatId,
          lotId: block.lotId,
          amount: block.amount,
        });
      }
    }
  }
  if (answer !== undefined) {
    delivery.questions.delete(questionKey(ctx.chat?.id, answer.replyId));
    await closeQuestion(ctx, answer.replyId);
  }
  return {
    level: "info",
    message:
      photoNote === undefined
        ? "auction screen sent"
        : `auction screen sent; ${photoNote}`,
    result: "ok",
    use_case: useCase,
    identity_id: person.identityId,
  };
}

// Родитель корня аукциона: «События», если аукцион открыт из них (PER-669),
// иначе меню «Расширения» его сходки, если бот её видел, иначе «Сходки»
// (ADR-030, дополнение 2026-10-04; PER-605). Остальные экраны
// аукциона возвращают в корень сами: ему хватает идентификатора аукциона.
function rootParentOf(
  ctx: UpdateContext,
  body: AuctionScreenBody,
  entry: AuctionEntry,
): Parent {
  for (const block of body.blocks) {
    if (block.kind !== "root") continue;
    // Открыт из «Событий» — туда и возвращает (PER-669).
    if (entry === "events") return toEvents;
    const meetupId = ctx.auctionParents?.meetupOf(block.auctionId);
    return meetupId === undefined
      ? toMeetups
      : toExtensions(uuidToToken(meetupId));
  }
  return toMeetups;
}

// Доставка экрана аукциона (дизайн-код, «Показ фото лота»). Лента и карточка
// делят одно сообщение: rich-карточка правится на месте в обе стороны. Фото —
// из кэша `file_id` либо загрузкой байтов из Auction; загрузка — тот же вызов
// Bot API, что доставляет карточку, и обрывать его по времени нельзя.
// Изображение не получилось — карточка уходит без фото, а не пропадает.
// Возвращает пометку о деградации для записи границы и сообщение, в котором
// экран оказался.
async function deliverAuctionScreen(
  ctx: UpdateContext,
  input: {
    view: AuctionView;
    lotPhotos: LotPhotos;
    image: LotImagePort;
    viewer: Viewer;
    logger: Logger;
  },
): Promise<{ note?: string; messageId?: number }> {
  // Правка того же содержимого ответа не даёт: экран остался в нажатом
  // сообщении.
  const at = (sent: { message_id: number } | undefined) => {
    const messageId =
      sent?.message_id ?? ctx.callbackQuery?.message?.message_id;
    return messageId === undefined ? {} : { messageId };
  };
  const shownIn = async (
    note: string | undefined,
    screen: ShownScreen,
  ): Promise<{ note?: string; messageId?: number }> => ({
    ...(note === undefined ? {} : { note }),
    ...at(await showScreen(ctx, screen)),
  });
  const { lotPhotos } = input;
  const warn = (message: string, cause: unknown) =>
    input.logger.warn(message, {
      ...(ctx.requestId === undefined ? {} : { request_id: ctx.requestId }),
      error: errorText(cause),
    });
  const shown = auctionScreen(input.view);
  const keys = shown.images ?? [];
  if (keys.length === 0) {
    return shownIn(undefined, shown.screen);
  }
  const withPhotos = (photos: readonly ScreenPhoto[]) =>
    auctionScreen({ ...input.view, photos }).screen;
  // Версии, которые Telegram уже не принял, до рестарта не грузятся.
  const shownKeys = keys.filter(
    (key) => lotPhotos.get(key)?.kind !== "rejected",
  );
  if (shownKeys.length === 0) {
    return shownIn("lot image skipped: rejected earlier", shown.screen);
  }
  const cachedIds = shownKeys.map((key) => {
    const cached = lotPhotos.get(key);
    return cached?.kind === "file" ? cached.fileId : undefined;
  });
  if (cachedIds.every((fileId) => fileId !== undefined)) {
    const screen = withPhotos(
      cachedIds.map((fileId, index) => ({ id: richPhotoId(index), fileId })),
    );
    try {
      return at(await showScreen(ctx, { ...screen, strict: true }));
    } catch (cause) {
      if (!rejectedFile(cause)) {
        // Отказ не про файл — сообщение не правится или Telegram моргнул:
        // записи остаются, а экран идёт обычным путём края с теми же фото.
        return shownIn(undefined, screen);
      }
      // Telegram больше не принимает один из `file_id`, и какой — не
      // сказано: записи вытесняются, и показ один раз повторяется загрузкой.
      for (const key of shownKeys) lotPhotos.delete(key);
      warn("cached lot photo rejected", cause);
    }
  }
  // Фото без записи грузятся из Auction параллельно. Фото, которое Auction не
  // отдал, выпадает из карусели; не отдал ни одного — карточка без фото
  // (дизайн-код, «Показ фото лота»).
  const loaded = await Promise.all(
    shownKeys.map(async (key) => {
      const cached = lotPhotos.get(key);
      if (cached?.kind === "file") {
        return { kind: "cached" as const, key, fileId: cached.fileId };
      }
      try {
        const bytes = await loadLotPhoto(input.image, input.viewer, key);
        // Ключ — версия самих байтов: фото могли сменить между чтением
        // карточки и загрузкой, и старое фото не ляжет под новым ключом.
        return {
          kind: "upload" as const,
          key: { lotId: key.lotId, version: bytes.version },
          file: new InputFile(bytes.content, "lot"),
        };
      } catch (cause) {
        warn("lot image unavailable", cause);
        return undefined;
      }
    }),
  );
  const present = loaded.filter((photo) => photo !== undefined);
  if (present.length === 0) {
    return shownIn("lot image unavailable", shown.screen);
  }
  const uploads = present.flatMap((photo, index) =>
    photo.kind === "upload" ? [{ index, key: photo.key }] : [],
  );
  const upload = withPhotos(
    present.map((photo, index) =>
      photo.kind === "cached"
        ? { id: richPhotoId(index), fileId: photo.fileId }
        : { id: richPhotoId(index), upload: photo.file },
    ),
  );
  // `file_id` в ответе идут в порядке фото карточки; не сошлось число — запись
  // не делается, иначе фото легло бы под чужой версией.
  const remember = (sent: { message_id: number } | undefined) => {
    const fileIds = richPhotoFileIds(sent);
    if (fileIds.length === present.length) {
      for (const { index, key } of uploads) {
        const fileId = fileIds[index];
        if (fileId !== undefined) {
          lotPhotos.set(key, { kind: "file", fileId });
        }
      }
    }
    return at(sent);
  };
  try {
    return remember(await showScreen(ctx, { ...upload, strict: true }));
  } catch (cause) {
    if (cause instanceof GrammyError && notEditable(cause.description)) {
      // Сообщение не правится — карточка уходит новым сообщением с той же
      // загрузкой: изображение тут ни при чём.
      return remember(await showScreen(ctx, { ...upload, delivery: "new" }));
    }
    // Отказ на `file_id` из кэша рядом с загрузкой: виновата запись кэша, а не
    // загруженные байты. Записи кэша этой карточки вытесняются, загруженные
    // версии не помечаются, и следующий показ грузит всё заново.
    if (rejectedFile(cause) && uploads.length < present.length) {
      for (const photo of present) {
        if (photo.kind === "cached") lotPhotos.delete(photo.key);
      }
      warn("cached lot photo rejected", cause);
      return shownIn("lot image rejected", shown.screen);
    }
    // Telegram отверг сам запрос (400) — какое фото виновато, он не говорит,
    // и загруженные версии до рестарта больше не грузятся. Обрыв соединения,
    // лимит и сбой Telegram отметки не оставляют: следующее открытие лота
    // грузит фото снова. В обоих случаях сообщение правится в карточку без
    // фото обычной правкой.
    if (cause instanceof GrammyError && cause.error_code === 400) {
      for (const { key } of uploads) {
        lotPhotos.set(key, { kind: "rejected" });
      }
    }
    warn("lot image rejected by Telegram", cause);
    return shownIn("lot image rejected", shown.screen);
  }
}

// Хранилище и паузы восстановления живых экранов (PER-815); без хранилища
// реестр живёт, пока жив процесс.
function liveStoreOptions(
  runtime: BotRuntime,
  kind: "console" | "floor",
): { store?: LiveScreenStore; restorePauses?: readonly number[] } {
  const live = runtime.live;
  return {
    ...(live?.screens === undefined ? {} : { store: live.screens(kind) }),
    ...(live?.restorePauses === undefined
      ? {}
      : { restorePauses: live.restorePauses }),
  };
}

// Чтение пульта ведущего вне update (PER-566): тот же юзкейс, что у
// «Обновить», правами ведущего, открывшего пульт. Страница и сортировка — те,
// что он видит.
async function readLiveConsole(
  runtime: BotRuntime,
  entry: LiveScreenTarget,
): Promise<LiveConsoleRead> {
  const result = await runtime.dispatcher.execute({
    identity: entry.person,
    auctionId: entry.auctionId,
    intent: "view-auction-console",
    requestId: createUuidV7(),
    useCase: "manage_auction",
  });
  switch (result.kind) {
    case "auction-console":
      return {
        kind: "console",
        view: {
          console: result.console,
          page: entry.params.page,
          sort: entry.params.sort ?? defaultConsoleSort,
          // «Промо-видео» пульта ведущего (PER-802) живёт и в живой правке.
          ...(entry.params.media === true ? { media: true } : {}),
          timeZone: runtime.communityTimeZone ?? "UTC",
          today: (runtime.today ?? utcToday)(),
          updatedAt: (runtime.now ?? Date.now)(),
        },
      };
    case "auction-console-refused":
      return { kind: "refused" };
    default:
      reportLiveConsoleFailure(runtime.logger, result.kind);
      return { kind: "failed" };
  }
}

// Правка пульта ведущего вне update (PER-566): отказы Telegram разбираются
// так же, как у карточки финала.
async function editLiveConsole(
  api: Bot<UpdateContext>["api"],
  runtime: BotRuntime,
  entry: { chatId: number; messageId: number },
  screen: ShownScreen,
): Promise<LiveEditOutcome> {
  try {
    await api.editMessageText(entry.chatId, entry.messageId, screen.text, {
      ...screenMark(screen.id),
      reply_markup: screen.keyboard,
      ...(screen.format === "HTML" ? { parse_mode: "HTML" as const } : {}),
    });
    return { kind: "done" };
  } catch (cause) {
    return liveEditFailure(cause, (error) =>
      reportLiveEditFailure(runtime.logger, error),
    );
  }
}

// Правка карточки финала вне update (PER-336): та же оболочка, что у показа
// по нажатию. Фото — только из кэша `file_id`: загрузка байтов на каждой цене
// залпа съела бы и время, и лимит; без записи в кэше карточка правится без
// фото. Ряд «Изменить лот» — по правам смотрящего, с которыми карточку
// открыли.
async function editLiveLotCard(
  api: Bot<UpdateContext>["api"],
  input: {
    card: LiveCardEntry;
    body: AuctionScreenBody;
    runtime: BotRuntime;
    lotPhotos: LotPhotos;
  },
): Promise<LiveEditOutcome> {
  const { card, runtime } = input;
  const winnerUsername = await soldWinnerUsername(
    runtime,
    card.viewer,
    input.body,
  );
  const view: AuctionView = {
    body: input.body,
    rootParent: toMeetups,
    presentation: runtime.presentation ?? "rich",
    timeZone: runtime.communityTimeZone ?? "UTC",
    today: (runtime.today ?? utcToday)(),
    canManage: canRunAuctions(card.viewer),
    ...(runtime.hall === undefined ? {} : { hall: runtime.hall }),
    ...(winnerUsername === undefined ? {} : { winnerUsername }),
  };
  const shown = auctionScreen(view);
  // Фото без записи в кэше из карусели выпадают: загрузки здесь нет.
  const cached = (shown.images ?? []).flatMap((key) => {
    const photo = input.lotPhotos.get(key);
    return photo?.kind === "file" ? [{ key, fileId: photo.fileId }] : [];
  });
  const withPhoto =
    cached.length > 0
      ? auctionScreen({
          ...view,
          photos: cached.map((photo, index) => ({
            id: richPhotoId(index),
            fileId: photo.fileId,
          })),
        }).screen
      : undefined;
  const edit = (screen: ShownScreen) => {
    const other = {
      ...screenMark(screen.id),
      reply_markup: screen.keyboard,
      ...(screen.format === "HTML" ? { parse_mode: "HTML" as const } : {}),
    };
    return screen.format === "rich"
      ? api.editMessageText(
          card.chatId,
          card.messageId,
          {
            html: screen.text,
            ...(screen.media === undefined || screen.media.length === 0
              ? {}
              : {
                  media: screen.media.map((photo) => ({
                    id: photo.id,
                    media: {
                      type: "photo" as const,
                      media: "fileId" in photo ? photo.fileId : photo.upload,
                    },
                  })),
                }),
          },
          other,
        )
      : api.editMessageText(card.chatId, card.messageId, screen.text, other);
  };
  try {
    try {
      await edit(withPhoto ?? shown.screen);
    } catch (cause) {
      // Telegram больше не знает один из `file_id` кэша: записи вытесняются, и
      // правка идёт без фото — иначе каждая следующая цена падала бы на нём же.
      if (withPhoto === undefined || !rejectedFile(cause)) {
        throw cause;
      }
      for (const photo of cached) input.lotPhotos.delete(photo.key);
      await edit(shown.screen);
    }
    return { kind: "done" };
  } catch (cause) {
    return liveEditFailure(cause, (error) =>
      reportLiveEditFailure(runtime.logger, error),
    );
  }
}

// Описания отказов Bot API не закреплены контрактом: сравнение без учёта
// регистра и по известным написаниям — как у бота аукциона.
const REJECTED_FILE =
  /wrong (remote )?file identifier|file[_ ]reference|wrong file_id/i;

function rejectedFile(cause: unknown): boolean {
  return cause instanceof GrammyError && REJECTED_FILE.test(cause.description);
}

function notEditable(description: string): boolean {
  return (
    description.includes("message can't be edited") ||
    description.includes("message to edit not found")
  );
}

async function renderMeetupCard(
  ctx: UpdateContext,
  result: Awaited<ReturnType<Dispatcher["execute"]>>,
  edit: boolean,
  presentation: "rich" | "plain",
  note?: string,
): Promise<void> {
  if (result.kind === "meetup-not-found") {
    await showRefusal(
      ctx,
      "Сходка не найдена или больше недоступна.",
      withNav(new InlineKeyboard(), toMeetups),
      edit ? undefined : "new",
    );
    return;
  }
  if (result.kind === "meetup-card") {
    // Исход действия — свой экран (PER-472): карточку открывает «‹ Сходка».
    if (note !== undefined) {
      await showScreen(ctx, {
        id: "outcome",
        text: outcomeText(note, result.meetup.title),
        keyboard: exitToCard(uuidToToken(result.meetup.id)),
        format: "HTML",
        delivery: edit ? "auto" : "new",
      });
      return;
    }
    // Кнопки управления и возврат решает отношение смотрящего к этой сходке,
    // которое обёртка `withMeetupPeople` дописала по снимку (ADR-076, п. 4):
    // без него карточка — как у постороннего.
    const view = {
      meetup: result.meetup,
      people: result.people,
      ...(result.attendees === undefined
        ? {}
        : { attendees: result.attendees }),
      subscribed: result.subscribed,
      manageable: result.viewer?.manages ?? false,
      administrator: result.viewer?.administrator ?? false,
      presentation,
      today: communityToday(ctx),
      ...(result.auction?.kind === "open" &&
      result.auction.auction !== undefined
        ? { auction: result.auction.auction }
        : {}),
      timeZone: ctx.communityTimeZone ?? "UTC",
    };
    const card = cardScreen(view);
    const delivery = edit ? "auto" : "new";
    try {
      await showScreen(ctx, { ...card, delivery });
    } catch (cause) {
      // Telegram отверг карточку с постерами — файл мог стать недоступным.
      // Сама карточка от постера не зависит и приходит без них. Повтор идёт
      // только на отказ запроса (400): сеть, лимит и остальное — не про фото,
      // и второе сообщение там дало бы дубль.
      const deliveryCause =
        cause instanceof ScreenDeliveryError ? cause.cause : cause;
      const telegramCause =
        deliveryCause instanceof AggregateError
          ? deliveryCause.cause
          : deliveryCause;
      if (
        card.media === undefined ||
        !(telegramCause instanceof GrammyError) ||
        telegramCause.error_code !== 400
      ) {
        throw cause;
      }
      ctx.postersRejected = telegramCause.description;
      await showScreen(ctx, {
        ...cardScreen({ ...view, posters: false }),
        delivery: "new",
      });
    }
    return;
  }
  await showRefusal(
    ctx,
    unavailableText,
    exitRetry("v1:nav:hub"),
    edit ? undefined : "new",
  );
}

// Оба кадра настроек живут в одном рендере: у них одна механика — список
// отметок, переключение на месте, ответ на нажатие уходит вместе с правкой — и
// различаются только словарём категорий, заголовком и кнопкой возврата.
async function renderNotificationSettings(
  ctx: UpdateContext,
  result: Awaited<ReturnType<Dispatcher["execute"]>>,
  retry: string,
  forbidden: string = forbiddenText,
): Promise<void> {
  if (result.kind === "global-notification-settings") {
    await showScreen(ctx, globalNotificationsScreen(result.categories));
    return;
  }
  if (result.kind === "meetup-notification-settings") {
    await showScreen(ctx, meetupNotificationsScreen(result));
    return;
  }
  await renderNotificationFailure(ctx, result, retry, forbidden);
}

function categoryForbiddenText(category: NotificationCategory): string {
  return accessRequestCategories.includes(category)
    ? accessRequestsForbiddenText
    : forbiddenText;
}

// Настройка у сходки сильнее общей, а снять её одной кнопкой контракт не даёт:
// напоминание, включённое у сходки отдельно, после общего выключения придёт.
function globalCategoryDisabledNote(category: NotificationCategory): string {
  if (category === "reminder") {
    return "Больше не присылаю напоминания, кроме сходок, где они включены отдельно: их выключают в уведомлениях сходки. Включить снова можно в настройках уведомлений.";
  }
  return `Больше не присылаю: ${categoryLabels[category].toLowerCase()}. Включить снова можно в настройках уведомлений.`;
}

// Изменения и снятие с публикации идут по одной категории, поэтому
// подтверждение говорит и о снятии: иначе его отсутствие стало бы сюрпризом.
const meetupCategoryDisabledNotes: Record<NotifiedMeetupCategory, string> = {
  changes:
    "Больше не присылаю по этой сходке изменения данных и статуса, включая снятие с публикации. Включить снова можно в уведомлениях сходки.",
  material:
    "Больше не присылаю по этой сходке новые материалы. Включить снова можно в уведомлениях сходки.",
  organizer:
    "Больше не присылаю по этой сходке сообщения организатора. Включить снова можно в уведомлениях сходки.",
};

function meetupCategoryDisabledNote(category: NotifiedMeetupCategory): string {
  return meetupCategoryDisabledNotes[category];
}

type CategoryDisabledConfirmation = {
  note: string;
  settings: { text: string; data: string };
};

async function confirmCategoryDisabled(
  ctx: UpdateContext,
  { note, settings }: CategoryDisabledConfirmation,
): Promise<void> {
  const message = ctx.callbackQuery?.message;
  const pressed = ctx.callbackQuery?.data;
  const current = message?.reply_markup?.inline_keyboard ?? [];
  // Подтверждение уже стоит, если нажатой кнопки под сообщением нет: она
  // снимается той же правкой, что дописывает заметку. Признак берётся из
  // клавиатуры, а не из текста: текст рассылки пишет автор, и совпадение с
  // заметкой в нём не должно глушить подтверждение.
  const confirmed = !current.some((row) =>
    row.some(
      (button) => "callback_data" in button && button.callback_data === pressed,
    ),
  );
  // Кнопки уведомления, кроме нажатой, остаются: «Открыть сходку» по-прежнему
  // нужна, а отключать уже нечего.
  const rows = current
    .map((row) =>
      row.filter(
        (button) =>
          !("callback_data" in button) || button.callback_data !== pressed,
      ),
    )
    .filter((row) => row.length > 0);
  const keyboard = InlineKeyboard.from(rows)
    .row()
    .text(settings.text, settings.data);
  const original =
    message !== undefined && "text" in message ? message.text : undefined;
  if (original === undefined) {
    await editScreen(ctx, "notification", note, keyboard);
    return;
  }
  const tail = `\n\n${note}`;
  if (confirmed) {
    await editScreen(ctx, "notification", original, keyboard);
  } else if (original.length + tail.length <= telegramTextLimit) {
    await editScreen(ctx, "notification", `${original}${tail}`, keyboard);
  } else {
    // Рассылка у предела длины: заметка под ней не поместится, и правка
    // текста получила бы 400. Текст остаётся, меняются кнопки, а заметка
    // приходит отдельным сообщением.
    await editScreen(ctx, "notification", original, keyboard);
    await ctx.reply(note);
  }
}

// Отказ Notifications отвечает кадром по природе отказа, а не одним «сбой на
// моей стороне»: бриф компонента обещает разные кадры, и «Повторить» на отказе
// по праву или на устаревшем экране не лечит ничего.
async function renderNotificationFailure(
  ctx: UpdateContext,
  result: Awaited<ReturnType<Dispatcher["execute"]>>,
  retry: string,
  forbidden: string = forbiddenText,
): Promise<void> {
  if (result.kind === "dependency-rejected" && result.reason === "forbidden") {
    await showRefusal(ctx, forbidden, exitToMeetups());
    return;
  }
  if (result.kind === "dependency-rejected" && result.reason === "invalid") {
    // Кнопка, которую сервис не принял, построена по устаревшему экрану:
    // перерисовка по текущему состоянию, а не повтор того же нажатия.
    await showRefusal(
      ctx,
      "Этот экран устарел. Открой настройки заново.",
      exitRetry(retry),
    );
    return;
  }
  if (result.kind === "dependency-rejected" && result.reason === "conflict") {
    await showRefusal(
      ctx,
      "Это уже сделано. Ничего не изменилось.",
      exitRetry(retry),
    );
    return;
  }
  await showRefusal(ctx, unavailableText, exitRetry(retry));
}

async function renderStateResult(
  ctx: UpdateContext,
  result: Awaited<ReturnType<Dispatcher["execute"]>>,
  presentation: "rich" | "plain",
): Promise<void> {
  // Отмена — исход своим экраном «Сходка отменена» с возвратом к карточке:
  // перерисованная карточка не говорила, что отмена прошла (прогон 14.10,
  // №103). Остальные смены состояния видны на самой карточке.
  if (result.kind === "meetup-state-changed" && result.action === "cancel") {
    await renderMeetupCard(
      ctx,
      cardFrom(result),
      true,
      presentation,
      "Сходка отменена.",
    );
    return;
  }
  if (result.kind === "meetup-state-changed") {
    // Остальные исходы ведут в «Управление» (PER-910): там видна строка
    // состояния, и человек продолжает работу, а не ищет карточку. Отмена
    // сходки — исключение выше: после неё управление может быть недоступно.
    await showScreen(ctx, {
      id: "outcome",
      text: outcomeText(
        result.action === "unpublish"
          ? "Сходка скрыта. Теперь она не видна в списке."
          : result.action === "hold"
            ? "Сходка отмечена состоявшейся."
            : "Отложенная публикация отменена. Сходка остаётся скрытой.",
        meetupTitleLabel(result.meetup.title),
      ),
      keyboard: exitToMeetupManage(uuidToToken(result.meetup.id)),
      format: "HTML",
    });
    return;
  }
  if (result.kind === "published") {
    await renderMeetupCard(ctx, cardFrom(result), true, presentation);
    return;
  }
  if (result.kind === "meetup-state-unchanged") {
    const token = uuidToToken(result.meetup.id);
    const text =
      result.reason === "already-cancelled"
        ? "Сходка уже отменена. Повторно ничего не изменилось."
        : result.reason === "not-scheduled"
          ? "Отложенной публикации у сходки уже нет."
          : "Сходка уже скрыта из общего списка.";
    // Отмена сходки уводит на карточку, остальные действия — в «Управление»
    // (PER-910): там видно, что состояние уже такое.
    await showRefusal(
      ctx,
      text,
      result.reason === "already-cancelled"
        ? exitToCard(token)
        : exitToMeetupManage(token),
    );
    return;
  }
  if (result.kind === "meetup-not-found") {
    await renderMeetupCard(ctx, result, true, presentation);
    return;
  }
  if (result.kind === "conflict" && result.action !== undefined) {
    // Исход — свой экран (PER-472): действие человек повторяет по свежим
    // данным. Отмена сходки отдаёт карточку, остальные — «Управление».
    const token = uuidToToken(result.meetup.id);
    await showScreen(ctx, {
      id: "outcome",
      text: outcomeText(conflictText, meetupTitleLabel(result.meetup.title)),
      keyboard:
        result.action === "cancel"
          ? exitToCard(token)
          : exitToMeetupManage(token),
      format: "HTML",
    });
    return;
  }
  const text =
    result.kind === "dependency-rejected" && result.reason === "invalid"
      ? invalidMeetupText(result)
      : result.kind === "dependency-rejected" && result.reason === "forbidden"
        ? forbiddenText
        : unavailableText;
  await showRefusal(ctx, text, exitToMeetups());
}

async function denyHubAccessIfNeeded(
  ctx: UpdateContext,
  runtime: BotRuntime,
  identity: { person: Person; blocked: boolean },
  useCase: ProductUseCase | undefined,
  edit: boolean,
  // Код канала из ссылки `/start`: едет в кнопке «Подать заявку».
  sourceCode?: string,
): Promise<BoundaryOutcome | undefined> {
  const access = decideHubAccess(identity.person.rights, identity.blocked);
  if (access === "admitted") {
    return undefined;
  }
  return denyHubAccess(
    ctx,
    runtime,
    access,
    identity.person,
    useCase,
    edit,
    sourceCode,
  );
}

// Кадр ожидания допуска с адресом бота поддержки несёт одну кнопку-ссылку
// (PER-625, ADR-068): «?start=hub» говорит боту поддержки, откуда человек.
// Без адреса, а также у отказа и блокировки клавиатуры нет.
function noAccessFrame(
  runtime: BotRuntime,
  access: Exclude<HubAccess, "admitted" | "unapplied" | "invitation-only">,
): {
  id: "no-access" | "no-access-support";
  keyboard: InlineKeyboard;
} {
  if (access !== "pending" || runtime.supportBotUsername === undefined) {
    return { id: "no-access", keyboard: new InlineKeyboard() };
  }
  return {
    id: "no-access-support",
    keyboard: new InlineKeyboard().url(
      supportLabel,
      supportBotLink(runtime.supportBotUsername, "hub"),
    ),
  };
}

// Кадр отказа хаба без выхода: гостю намёк на бот аукциона не нужен, он там
// уже есть (RFC-015, С-4). Человеку без права, о заявке которого разрешение
// личности не знает, — приветствие с кнопкой «Подать заявку» (PER-592).
async function denyHubAccess(
  ctx: UpdateContext,
  runtime: BotRuntime,
  access: Exclude<HubAccess, "admitted">,
  person: Person,
  useCase: ProductUseCase | undefined,
  edit: boolean,
  sourceCode?: string,
): Promise<BoundaryOutcome> {
  if (access === "unapplied") {
    await showScreen(ctx, {
      id: "welcome",
      text: screenText(
        hubWelcome.title,
        ...hubWelcome.paragraphs.map(escapeHtml),
      ),
      keyboard: new InlineKeyboard().text(
        applyLabel,
        withSourceCode(applyData, sourceCode),
      ),
      format: "HTML",
      ...(edit ? {} : { delivery: "new" as const }),
    });
    return hubAccessOutcome(access, person.identityId, useCase);
  }
  // Закрытая очередь сообщества (дополнение ADR-060 от 2026-10-25): кадр того
  // же вида, что приветствие, и та же кнопка — ник, добавленный в список
  // позже, она пропустит.
  if (access === "invitation-only") {
    await showScreen(ctx, {
      id: "invitation-only",
      text: screenText(
        invitationOnlyHub.title,
        ...invitationOnlyHub.paragraphs.map(escapeHtml),
      ),
      keyboard: new InlineKeyboard().text(
        applyLabel,
        withSourceCode(applyData, sourceCode),
      ),
      format: "HTML",
      ...(edit ? {} : { delivery: "new" as const }),
    });
    return hubAccessOutcome(access, person.identityId, useCase);
  }
  const text = hubAccessText(access, person.identityId, ctx.from?.username);
  const frame = noAccessFrame(runtime, access);
  await showFrame(
    ctx,
    frame.id,
    text,
    frame.keyboard,
    edit ? undefined : "new",
  );
  return hubAccessOutcome(access, person.identityId, useCase);
}

function hubAccessOutcome(
  access: Exclude<HubAccess, "admitted">,
  identityId: string,
  useCase: ProductUseCase | undefined,
): BoundaryOutcome {
  return {
    level: "warn",
    message: "hub access denied",
    result: "error",
    ...(useCase === undefined ? {} : { use_case: useCase }),
    identity_id: identityId,
    error_category: "authorization",
    error: hubAccessErrors[access],
  };
}

async function resolvePerson(
  ctx: UpdateContext,
  runtime: BotRuntime,
  useCase?: ProductUseCase,
  retryCallback?: string,
): Promise<
  | { kind: "resolved"; person: Person; blocked: boolean }
  | { kind: "failed"; outcome: BoundaryOutcome }
> {
  const from = ctx.from;
  if (from === undefined) {
    return {
      kind: "failed",
      outcome: unexpectedOutcome("sender is missing", undefined, useCase),
    };
  }
  const resolved = await runtime.identity.resolve(
    toResolveIdentityInput(BigInt(from.id), from.username),
    rpcCall(ctx, useCase),
  );
  if (resolved.kind !== "resolved") {
    await showRefusal(
      ctx,
      unavailableText,
      retryCallback === undefined ? exitToMeetups() : exitRetry(retryCallback),
    );
    return {
      kind: "failed",
      outcome: identityFailureOutcome(resolved, useCase),
    };
  }
  const person = {
    identityId: resolved.identityId,
    rights: resolved.rights,
  };
  ctx.commandsPerson = person;
  ctx.commandsBlocked = resolved.blocked;
  return { kind: "resolved", person, blocked: resolved.blocked };
}

/// Прошедшая дата цифрами `ДДММГГГГЧЧММ` для данных кнопки подтверждения;
/// обратно её собирает разбор кнопки.
function pastScheduleDigits(value: MeetupSchedule): string {
  const pad = (part: number, width = 2) => String(part).padStart(width, "0");
  return `${pad(value.day)}${pad(value.month)}${pad(value.year, 4)}${pad(value.hours)}${pad(value.minutes)}`;
}

async function sendCurrent(ctx: UpdateContext, html: string) {
  await withCustomEmojiFallback(html, (text) =>
    ctx.reply(text, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    }),
  );
}

async function renderFormResult(
  ctx: UpdateContext,
  result: Awaited<ReturnType<Dispatcher["execute"]>>,
  questions: Map<string, PendingInput>,
  presentation: "rich" | "plain",
  // Экран, с которого назначают публикацию: нужен только вопросу о её моменте.
  origin: PublishOrigin = "publication",
  // Вопрос о названии новой сходки: повтор вопроса сохраняет, откуда он задан.
  fresh?: NewMeetupOrigin,
): Promise<void> {
  // Дату по нажатию выбирают кнопками на экране без режима ответа. Вопрос
  // текстом остаётся ответу на вопрос: человек уже пишет, и ему нужен формат.
  const pressed = ctx.callbackQuery !== undefined;
  if (result.kind === "ask" || result.kind === "edit-ask") {
    const currentValue =
      result.field === "schedule"
        ? formatSchedule(result.meetup)
        : result.meetup[result.field] === ""
          ? "не задано"
          : result.meetup[result.field];
    if (result.field === "schedule" && pressed) {
      await showScreen(
        ctx,
        datePresetsScreen({
          meetup: result.meetup,
          picker: {
            token: uuidToToken(result.meetup.id),
            mode: result.kind === "edit-ask" ? "e" : "c",
          },
          today: communityToday(ctx),
          lead: [
            // «Сейчас» показывает и черновик с уже заданной датой (PER-935):
            // у создания поле пустое, и строки нет.
            ...(result.kind === "edit-ask" ||
            result.meetup.schedule !== undefined
              ? [`Сейчас: ${currentValue}`]
              : []),
            ...(result.error === undefined ? [] : [result.error]),
          ].join("\n"),
          current: result.meetup.schedule,
        }),
      );
      return;
    }
    const pending: PendingBody = {
      kind: "meetup",
      mode: result.kind === "edit-ask" ? "edit" : "create",
      field: result.field,
      meetupId: result.meetup.id,
      ...(fresh === undefined ||
      result.kind !== "ask" ||
      result.field !== "title"
        ? {}
        : { fresh }),
      telegramUserId: ctx.from?.id ?? 0,
    };
    // Непринятый ответ — свой экран (PER-472): формат поля покажет вопрос за
    // «Ввести заново».
    if (result.error !== undefined) {
      await refuseAnswer(ctx, questions, pending, result.error);
      return;
    }
    const field = result.field;
    const meetup = result.meetup;
    const value = field === "schedule" ? "" : meetup[field];
    if (field === "description" && value !== "")
      await sendCurrent(ctx, descriptionMessage(meetup));
    if (field === "title" && meetup.titleEntities?.length)
      await sendCurrent(
        ctx,
        descriptionHtml(value, meetup.titleEntities, { customEmoji: true }),
      );
    const question =
      field !== "schedule" && (result.kind === "edit-ask" || value !== "")
        ? meetupFieldEditQuestion(field, value)
        : escapeHtml(formPrompts[field]);
    const step = {
      title: "Название",
      venue: "Место",
      description: "Описание",
      schedule: "Дата и время",
    }[field];
    await askQuestion(
      ctx,
      questions,
      pending,
      submenuText(step, meetup, question),
      undefined,
      undefined,
      "HTML",
    );
    return;
  }
  if (result.kind === "conflict") {
    const stored = result.meetup;
    const lines = [
      conflictText,
      "",
      `Сейчас: ${stored.title}`,
      formatSchedule(stored),
      stored.venue,
      // Экран конфликта экранирует строки целиком: описание идёт видимым
      // текстом, без тегов (PER-902).
      stored.descriptionEntities?.length
        ? stored.description
        : visibleDescription(stored.description),
      ...(result.input === undefined
        ? []
        : ["", `Твоё значение: ${result.input}`]),
    ];
    // Публикация выбирается повторно по обновлённым данным: кнопки снова
    // несут снимок, который человек только что видел.
    if (result.field === undefined) {
      const token = uuidToToken(stored.id);
      await showScreen(ctx, {
        id: "publish-confirm",
        text: `${refusalText(lines.join("\n"))}\n\nПроверь данные и выбери публикацию ещё раз.`,
        keyboard: publishChoiceKeyboard({
          notifyData: `v1:manage:publish:${token}`,
          silentData: `v1:manage:publish:${token}:s`,
          cancelData: `v1:view:${token}`,
        }),
        format: "HTML",
        delivery: "new",
      });
      return;
    }
    if (result.field === "schedule" && pressed) {
      await showScreen(
        ctx,
        datePresetsScreen({
          meetup: stored,
          picker: {
            token: uuidToToken(stored.id),
            mode: result.editing === true ? "e" : "c",
          },
          today: communityToday(ctx),
          lead: lines.join("\n"),
          current: stored.schedule,
        }),
      );
      return;
    }
    // Правка поля: сохранённый ввод показан, но повторно не отправляется — его
    // вводят заново, уже по актуальным данным, за «Ввести заново» (PER-472).
    // Режим вопроса сохраняет ту же форму, в которой конфликт случился.
    await refuseAnswer(
      ctx,
      questions,
      {
        kind: "meetup",
        mode: result.editing === true ? "edit" : "create",
        field: result.field,
        meetupId: stored.id,
        telegramUserId: ctx.from?.id ?? 0,
      },
      lines.join("\n"),
    );
    return;
  }
  if (result.kind === "confirm-past-schedule") {
    // Кадр подтверждения, а не отказ: сходку с прошедшей датой завести можно,
    // но она сразу окажется в архиве, и чаще такая дата — опечатка (PER-342).
    const token = uuidToToken(result.meetup.id);
    const mode = result.editing === true ? "e" : "c";
    const value = formatLocalMoment(result.schedule);
    await showScreen(ctx, {
      id: "past-date-confirm",
      text: `${submenuText("Сохранить прошедшую дату?", result.meetup)}\n\nДата ${value} уже прошла. Сходка с этой датой сразу уйдёт в архив и не появится в «Сходках».`,
      // «Нет» задаёт вопрос о дате заново: человек чаще ошибся в дате, чем
      // передумал её менять.
      keyboard: confirmKeyboard({
        yes: "Да, сохранить дату",
        yesData: `v1:manage:past:${token}:${mode}:${pastScheduleDigits(result.schedule)}`,
        noData: `v1:manage:past-retry:${token}:${mode}`,
      }),
      format: "HTML",
    });
    return;
  }
  if (result.kind === "meetup-updated") {
    // Исход правки поля — свой экран с возвратом в «Управление» (PER-910,
    // дизайн-код, «Возвраты»): человек продолжает работу там же, а карточку
    // открывает «‹ Сходка».
    await showScreen(ctx, {
      id: "outcome",
      text: outcomeText(
        [
          "Изменение сохранено.",
          changedField(result, communityToday(ctx)),
          result.archived === true
            ? "Дата сходки уже прошла, поэтому она в архиве, а не в «Сходках»."
            : undefined,
        ]
          .filter((part) => part !== undefined)
          .join(" "),
        meetupTitleLabel(result.meetup.title),
      ),
      keyboard: exitToMeetupManage(uuidToToken(result.meetup.id)),
      format: "HTML",
    });
    return;
  }
  // Старая кнопка «Создать сходку» несёт id уже созданной сходки: её ответ
  // ничего не переименовывает, а показывает, что сходка уже есть.
  if (result.kind === "meetup-exists") {
    await showScreen(ctx, {
      id: "outcome",
      text: outcomeText(
        "Эта сходка уже создана. Новую создаёт свежая кнопка «Создать сходку».",
        meetupTitleLabel(result.meetup.title),
      ),
      keyboard: exitToCard(uuidToToken(result.meetup.id)),
      format: "HTML",
    });
    return;
  }
  if (result.kind === "edit-unavailable") {
    await showRefusal(
      ctx,
      "Сходка уже отменена. Изменять её больше нельзя.",
      exitToCard(uuidToToken(result.meetup.id)),
    );
    return;
  }
  if (result.kind === "draft" && result.meetup.visibility === "visible") {
    // Ответ на вопрос формы пришёл после публикации: черновика уже нет.
    await renderMeetupCard(
      ctx,
      cardFrom(result),
      true,
      presentation,
      "Изменение сохранено.",
    );
    return;
  }
  if (result.kind === "draft") {
    await showScreen(
      ctx,
      draftScreen({
        meetup: result.meetup,
        presentation,
        today: communityToday(ctx),
        people: result.people,
        administrator: result.viewer?.administrator ?? false,
      }),
    );
    return;
  }
  if (result.kind === "ask-publish-moment") {
    const current =
      result.meetup.publishAt === undefined
        ? ""
        : `Сейчас назначено: ${formatLocalMoment(result.meetup.publishAt)}\n`;
    if (pressed) {
      await showScreen(
        ctx,
        datePresetsScreen({
          meetup: result.meetup,
          picker: {
            token: uuidToToken(result.meetup.id),
            mode: origin === "draft" ? "d" : "p",
          },
          today: communityToday(ctx),
          lead: `${current}${result.retry === undefined ? "" : publishMomentRetryLead[result.retry]}`.trim(),
          current: result.meetup.publishAt,
        }),
      );
      return;
    }
    const pending: PendingBody = {
      kind: "publish-moment",
      meetupId: result.meetup.id,
      origin,
      telegramUserId: ctx.from?.id ?? 0,
    };
    // Непринятый момент — свой экран с «Ввести заново» (PER-472).
    if (result.retry !== undefined) {
      await refuseAnswer(
        ctx,
        questions,
        pending,
        publishMomentRetryLead[result.retry],
      );
      return;
    }
    await askQuestion(
      ctx,
      questions,
      pending,
      submenuText(
        "Публикация",
        result.meetup,
        escapeHtml(current + publishMomentPrompt),
      ),
      undefined,
      undefined,
      "HTML",
    );
    return;
  }
  if (result.kind === "publication-scheduled") {
    // О самом срабатывании бот не рассказывает: уведомление о публикации —
    // блок Notifications. Здесь только подтверждение назначения. Из
    // «Публикации» исход ведёт в «Управление» (PER-910), а с черновика —
    // обновлённый черновик с кнопкой «Перенести» (PER-954): карточка сходки
    // уводила бы из формы создания.
    const scheduled =
      result.meetup.publishAt === undefined
        ? "Публикация назначена."
        : `Публикация назначена на ${formatLocalMoment(result.meetup.publishAt)}. До этого момента сходка остаётся скрытой.`;
    if (origin === "draft") {
      await showScreen(
        ctx,
        draftScreen({
          meetup: result.meetup,
          presentation,
          today: communityToday(ctx),
          people: result.people,
          administrator: result.viewer?.administrator ?? false,
        }),
      );
    } else {
      await showScreen(ctx, {
        id: "outcome",
        text: outcomeText(scheduled, meetupTitleLabel(result.meetup.title)),
        keyboard: exitToMeetupManage(uuidToToken(result.meetup.id)),
        format: "HTML",
      });
    }
    return;
  }
  if (result.kind === "publication-unavailable") {
    // E-04: ответ по текущему состоянию, а не по экрану, с которого пришёл ввод.
    // FAILED_PRECONDITION назначения означает три причины, и различает их
    // перечитанный снимок, а не текст статуса: скрытая неотменённая сходка
    // получила отказ за пустое название (PER-457).
    const text =
      result.meetup.lifecycle === "cancelled"
        ? "Сходка отменена. Назначить ей публикацию нельзя."
        : result.meetup.visibility === "visible"
          ? "Сходка уже опубликована. Назначать публикацию больше не нужно."
          : result.meetup.title.trim() === ""
            ? untitledPublicationText
            : staleMeetupText;
    await renderMeetupCard(ctx, cardFrom(result), true, presentation, text);
    return;
  }
  if (result.kind === "published") {
    // Исход публикации из «Публикации» ведёт в «Управление» (PER-910), с
    // черновика — карточкой: там форма создания и закончилась. С прошедшей
    // датой сходка сразу в архиве: ответ не обещает её в «Сходках», где её
    // нет (PER-342).
    const published =
      result.archived === true
        ? "Сходка опубликована. Её дата уже прошла, поэтому она сразу в архиве, а не в «Сходках»."
        : "Сходка опубликована. Теперь она видна в списке.";
    const link = `Ссылка для чата: ${meetupStartLink(ctx.me.username, result.meetup.id)}`;
    if (origin === "draft") {
      await renderMeetupCard(
        ctx,
        cardFrom(result),
        true,
        presentation,
        `${published} ${link}`,
      );
    } else {
      await showScreen(ctx, {
        id: "outcome",
        text: outcomeText(
          `${published} ${link}`,
          meetupTitleLabel(result.meetup.title),
        ),
        keyboard: exitToMeetupManage(uuidToToken(result.meetup.id)),
        format: "HTML",
      });
    }
    return;
  }
  if (result.kind === "dependency-rejected") {
    await showRefusal(
      ctx,
      result.reason === "invalid"
        ? invalidMeetupText(result)
        : result.reason === "conflict"
          ? conflictText
          : result.reason === "forbidden"
            ? forbiddenText
            : unavailableText,
      exitToMeetups(),
      "new",
    );
  }
}

// Пересланное сообщение Telegram ответом на вопрос не отправит: клиент
// пересылает без ответа. Пересылка, фото или документ без ответа идут ответом
// на открытый вопрос об источнике материала того же человека. Набранный текст
// так не идёт: подпись к пересылке приходит отдельным сообщением до неё и
// иначе сняла бы вопрос отказом. Набранная ссылка на сообщение — идёт: она
// сама источник (PER-762). Вопрос, заданный до рестарта, карта уже не
// знает, и такое сообщение получает подсказку, как раньше.
function openMaterialSourceQuestion(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
): number | undefined {
  const message = ctx.message;
  if (
    message === undefined ||
    (isTypedText(message) && parseMaterialInput(message) === undefined)
  ) {
    return undefined;
  }
  const prefix = `${ctx.chat?.id ?? "unknown"}:`;
  let found: number | undefined;
  for (const [key, question] of questions) {
    if (
      key.startsWith(prefix) &&
      question.kind === "material-source" &&
      question.telegramUserId === ctx.from?.id
    ) {
      found = Number(key.slice(prefix.length));
    }
  }
  return found;
}

function removeExpiredQuestions(
  questions: Map<string, PendingInput>,
  now: number,
): void {
  for (const [key, question] of questions) {
    if (question.expiresAt <= now) questions.delete(key);
  }
}

// Тело ожидаемого ответа без срока жизни: срок ставит `askQuestion`.
type PendingBody = HubPendingInput extends infer Each
  ? Each extends HubPendingInput
    ? Omit<Each, "expiresAt">
    : never
  : never;

// Момент из дня заготовок (`ДДММГГГГ`) и времени `ЧЧ:ММ`: так ответ «Ввести
// время» доезжает до формы в том же виде, в котором его пишут текстом (PER-907).
function momentOf(day: string, time: string): string {
  return `${day.slice(0, 2)}.${day.slice(2, 4)}.${day.slice(4, 8)} ${time}`;
}

function stepOf(pending: PendingBody): QuestionStep {
  switch (pending.kind) {
    case "meetup":
      return {
        kind: "field",
        mode: pending.mode,
        token: uuidToToken(pending.meetupId),
        field: pending.field,
        ...(pending.fresh === undefined ? {} : { fresh: pending.fresh }),
        ...(pending.day === undefined ? {} : { day: pending.day }),
        ...(pending.sourceShown === true ? { source: "shown" as const } : {}),
      };
    case "publish-moment":
      return {
        kind: "publish-moment",
        token: uuidToToken(pending.meetupId),
        origin: pending.origin,
        ...(pending.day === undefined ? {} : { day: pending.day }),
      };
    case "material-source":
      return {
        kind: "material-source",
        token: uuidToToken(pending.meetupId),
        version: pending.version,
        origin: pending.origin,
      };
    case "material-title":
      return {
        kind: "material-title",
        token: uuidToToken(pending.meetupId),
        origin: pending.origin,
      };
    case "material-rename-single":
      return {
        kind: "material-rename",
        token: uuidToToken(pending.meetupId),
        origin: pending.origin,
        materialToken: uuidToToken(pending.materialId),
        version: pending.version,
      };
    case "material-rename-album":
      return {
        kind: "material-rename",
        token: uuidToToken(pending.meetupId),
        origin: pending.origin,
        materialToken: pending.albumToken,
        version: pending.version,
        album: true,
      };
    case "meetup-announcement-body":
      return {
        kind: "meetup-announcement",
        token: uuidToToken(pending.meetupId),
      };
    case "meetup-announcement-link":
      return {
        kind: "meetup-announcement-link",
        token: uuidToToken(pending.meetupId),
        key: pending.key,
      };
    case "edit-material-text-body":
    case "edit-material-text-confirm":
    case "edit-material-text-retry":
      return {
        kind: "material-text",
        token: uuidToToken(pending.meetupId),
        materialToken: uuidToToken(pending.materialId),
      };
    case "broadcast-body":
      return pending.audience.kind === "meetup"
        ? { kind: "broadcast", token: uuidToToken(pending.audience.meetupId) }
        : { kind: "broadcast" };
    case "allowed-username":
      return { kind: "username" };
    case "administrator-username":
      return { kind: "administrator" };
    case "organizer-username":
      return { kind: "organizer", token: uuidToToken(pending.meetupId) };
    case "attendee-search":
      return {
        kind: "attendee-search",
        token: uuidToToken(pending.meetupId),
      };
    case "attendee-username":
      return {
        kind: "attendee-username",
        token: uuidToToken(pending.meetupId),
      };
    case "channel-code":
      return { kind: "channel-code" };
    case "channel-label":
      return { kind: "channel-label" };
    case "lot":
      return lotStepOf(pending.question);
    case "console-week":
      return { kind: "console-week", auction: uuidToToken(pending.auctionId) };
    case "console-raffle":
      return {
        kind: "console-raffle",
        auction: uuidToToken(pending.auctionId),
      };
    case "console-raffle-prize":
      return {
        kind: "console-raffle-prize",
        auction: uuidToToken(pending.auctionId),
      };
    case "console-payment-term":
      return {
        kind: "console-payment-term",
        auction: uuidToToken(pending.auctionId),
      };
    case "console-final-time":
      return {
        kind: "console-final-time",
        auction: uuidToToken(pending.auctionId),
      };
    case "console-payment-text":
      return {
        kind: "console-payment-text",
        auction: uuidToToken(pending.auctionId),
      };
    case "console-window":
      return {
        kind: "console-window",
        auction: uuidToToken(pending.auctionId),
      };
    case "console-launch":
      return {
        kind: "console-launch",
        auction: uuidToToken(pending.auctionId),
      };
    case "console-set":
      return {
        kind: "console-set",
        auction: uuidToToken(pending.auctionId),
      };
    case "console-section":
      return {
        kind: "console-section",
        auction: uuidToToken(pending.auctionId),
        ...(pending.sectionId === undefined
          ? {}
          : { section: pending.sectionId }),
      };
    case "final-ask":
      return {
        kind: "final-ask",
        auction: uuidToToken(pending.auctionId),
        position: pending.position,
      };
    case "floor-search":
      return { kind: "floor-search", auction: uuidToToken(pending.auctionId) };
    case "console-raffle-winner":
      return {
        kind: "console-raffle-winner",
        auction: uuidToToken(pending.auctionId),
      };
    case "console-raffle-prize-change":
      return {
        kind: "console-raffle-prize-change",
        auction: uuidToToken(pending.auctionId),
      };
    case "console-raffle-prize-photo":
      return {
        kind: "console-raffle-prize-photo",
        auction: uuidToToken(pending.auctionId),
      };
    case "console-promo-video":
      return {
        kind: "console-promo-video",
        auction: uuidToToken(pending.auctionId),
      };
    case "console-period":
      return {
        kind: "console-period",
        auction: uuidToToken(pending.auctionId),
      };
    case "happy-hour-lot":
      return {
        kind: "happy-hour-lot",
        lot: uuidToToken(pending.lotId),
        period: pending.period,
        field: pending.field,
      };
    case "console-announcement":
      return {
        kind: "console-announcement",
        auction: uuidToToken(pending.auctionId),
        template: pending.template,
        ...(pending.ref === undefined ? {} : { ref: pending.ref }),
      };
    case "console-announcement-media":
      return {
        kind: "console-announcement-media",
        auction: uuidToToken(pending.auctionId),
        button: pending.button,
        print: pending.print,
        audience: pending.audience,
        ...(pending.lot === undefined ? {} : { lot: pending.lot }),
      };
    default: {
      const _exhaustive: never = pending;
      return _exhaustive;
    }
  }
}

function lotStepOf(question: LotQuestion): QuestionStep {
  if (question.kind === "new") {
    return {
      kind: "lot-new",
      auction: uuidToToken(question.auctionId),
      key: newLotKey(question.lotId),
    };
  }
  const lot = uuidToToken(question.lotId);
  switch (question.kind) {
    case "text":
      return {
        kind: "lot-text",
        lot,
        field: question.field,
        ...setScope(question.set),
      };
    case "price":
      return {
        kind: "lot-price",
        lot,
        ...chained(question.chain),
        ...setScope(question.set),
      };
    case "step":
      return {
        kind: "lot-step",
        lot,
        price: question.priceRubles,
        mode: question.mode,
        ...chained(question.chain),
        ...setScope(question.set),
      };
    case "image":
      return {
        kind: "lot-image",
        lot,
        ...chained(question.chain),
        ...setScope(question.set),
      };
    case "copies":
      return { kind: "lot-copies", lot };
    default: {
      const _exhaustive: never = question;
      return _exhaustive;
    }
  }
}

function lotQuestionOf(
  step: Extract<QuestionStep, { kind: `lot-${string}` }>,
): LotQuestion {
  if (step.kind === "lot-new") {
    return {
      kind: "new",
      auctionId: tokenToUuid(step.auction),
      lotId: newLotIdOf(step.key),
    };
  }
  const lotId = tokenToUuid(step.lot);
  switch (step.kind) {
    case "lot-text":
      return { kind: "text", field: step.field, lotId, ...setScope(step.set) };
    case "lot-price":
      return {
        kind: "price",
        lotId,
        ...chained(step.chain),
        ...setScope(step.set),
      };
    case "lot-step":
      return {
        kind: "step",
        lotId,
        priceRubles: step.price,
        mode: step.mode,
        ...chained(step.chain),
        ...setScope(step.set),
      };
    case "lot-image":
      return {
        kind: "image",
        lotId,
        ...chained(step.chain),
        ...setScope(step.set),
      };
    case "lot-copies":
      return { kind: "copies", lotId };
    default: {
      const _exhaustive: never = step;
      return _exhaustive;
    }
  }
}

// Ожидаемый ответ по шагу из кнопки вопроса — то, что раньше жило только в
// памяти процесса. `telegramUserId` — спрашиваемый из той же кнопки, а не
// автор ответа: иначе после рестарта чужой ответ проходил бы проверку.
// Название материала по шагу не восстановить: источник файла в кнопку не
// помещается.
function pendingOf(
  step: QuestionStep,
  telegramUserId: number,
): PendingInput | undefined {
  const expiresAt = Date.now() + questionTtlMs;
  switch (step.kind) {
    case "field":
      return {
        kind: "meetup",
        mode: step.mode,
        field: step.field,
        meetupId: tokenToUuid(step.token),
        ...(step.fresh === undefined ? {} : { fresh: step.fresh }),
        ...(step.day === undefined ? {} : { day: step.day }),
        ...(step.source === undefined ? {} : { sourceShown: true as const }),
        telegramUserId,
        expiresAt,
      };
    case "publish-moment":
      return {
        kind: "publish-moment",
        meetupId: tokenToUuid(step.token),
        origin: step.origin,
        ...(step.day === undefined ? {} : { day: step.day }),
        telegramUserId,
        expiresAt,
      };
    case "material-source":
      return {
        kind: "material-source",
        meetupId: tokenToUuid(step.token),
        version: step.version,
        origin: step.origin,
        telegramUserId,
        expiresAt,
      };
    case "material-title":
    case "material-rename":
      return undefined;
    case "material-text":
      // Ревизия поста при входе в редактор не помещается в 64 байта кнопки
      // вопроса (packMaterialTextQuestion занимает 63 байта). Без неё ответ
      // после рестарта не может сверить ревизию и мог бы затереть свежую
      // правку (PER-934).
      return undefined;
    case "meetup-announcement":
      return {
        kind: "meetup-announcement-body",
        meetupId: tokenToUuid(step.token),
        telegramUserId,
        expiresAt,
      };
    case "meetup-announcement-link":
      return {
        kind: "meetup-announcement-link",
        meetupId: tokenToUuid(step.token),
        key: step.key,
        telegramUserId,
        expiresAt,
      };
    case "broadcast":
      return {
        kind: "broadcast-body",
        audience:
          step.token === undefined
            ? { kind: "community" }
            : { kind: "meetup", meetupId: tokenToUuid(step.token) },
        telegramUserId,
        expiresAt,
      };
    case "username":
      return { kind: "allowed-username", telegramUserId, expiresAt };
    case "administrator":
      return { kind: "administrator-username", telegramUserId, expiresAt };
    case "organizer":
      return {
        kind: "organizer-username",
        meetupId: tokenToUuid(step.token),
        telegramUserId,
        expiresAt,
      };
    case "attendee-search":
      return {
        kind: "attendee-search",
        meetupId: tokenToUuid(step.token),
        telegramUserId,
        expiresAt,
      };
    case "attendee-username":
      return {
        kind: "attendee-username",
        meetupId: tokenToUuid(step.token),
        telegramUserId,
        expiresAt,
      };
    case "channel-code":
      return { kind: "channel-code", telegramUserId, expiresAt };
    case "channel-label":
      return undefined;
    case "lot-new":
    case "lot-text":
    case "lot-price":
    case "lot-step":
    case "lot-image":
    case "lot-copies":
      return {
        kind: "lot",
        question: lotQuestionOf(step),
        telegramUserId,
        expiresAt,
      };
    case "console-week":
      return {
        kind: "console-week",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-raffle":
      return {
        kind: "console-raffle",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-raffle-prize":
      return {
        kind: "console-raffle-prize",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-payment-term":
      return {
        kind: "console-payment-term",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-final-time":
      return {
        kind: "console-final-time",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-payment-text":
      return {
        kind: "console-payment-text",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-window":
      return {
        kind: "console-window",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-launch":
      return {
        kind: "console-launch",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-set":
      return {
        kind: "console-set",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-section":
      return {
        kind: "console-section",
        auctionId: tokenToUuid(step.auction),
        ...(step.section === undefined ? {} : { sectionId: step.section }),
        telegramUserId,
        expiresAt,
      };
    case "final-ask":
      return {
        kind: "final-ask",
        auctionId: tokenToUuid(step.auction),
        position: step.position,
        telegramUserId,
        expiresAt,
      };
    case "floor-search":
      return {
        kind: "floor-search",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-raffle-winner":
      return {
        kind: "console-raffle-winner",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-raffle-prize-change":
      return {
        kind: "console-raffle-prize-change",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-raffle-prize-photo":
      return {
        kind: "console-raffle-prize-photo",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-promo-video":
      return {
        kind: "console-promo-video",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "console-period":
      return {
        kind: "console-period",
        auctionId: tokenToUuid(step.auction),
        telegramUserId,
        expiresAt,
      };
    case "happy-hour-lot":
      return {
        kind: "happy-hour-lot",
        lotId: tokenToUuid(step.lot),
        period: step.period,
        field: step.field,
        telegramUserId,
        expiresAt,
      };
    case "console-announcement":
      return {
        kind: "console-announcement",
        auctionId: tokenToUuid(step.auction),
        template: step.template,
        ...(step.ref === undefined ? {} : { ref: step.ref }),
        telegramUserId,
        expiresAt,
      };
    case "console-announcement-media":
      return {
        kind: "console-announcement-media",
        auctionId: tokenToUuid(step.auction),
        button: step.button,
        print: step.print,
        audience: step.audience,
        ...(step.lot === undefined ? {} : { lot: step.lot }),
        telegramUserId,
        expiresAt,
      };
    default: {
      const _exhaustive: never = step;
      return _exhaustive;
    }
  }
}

// Действие экрана: всё, что несёт кнопка, кроме самой «Отмены» под вопросом, —
// она сводится к действию экрана, с которого вопрос задан.
// Лента аукциона — не действие кнопки хаба: её рисует аукционное дерево под доменом
// `auc`, а сюда ведёт только «Отмена» вопроса о новом лоте.
type ScreenAction =
  | Exclude<CallbackAction, { kind: "question" }>
  | { kind: "lot-feed"; auction: string; trace?: never };

// Куда возвращает «Отмена»: экран, с которого вопрос задан.
function cancelTarget(step: QuestionStep): ScreenAction {
  switch (step.kind) {
    case "field":
      // Вопрос о названии новой сходки задан до черновика — из «Сходок» или
      // из группы «Сходки и объявления», туда «Отмена» и ведёт: черновика
      // нет (прогон 14.10, №14). Остальные вопросы формы создания заданы с
      // черновика, точечной правки — с карточки.
      if (step.fresh !== undefined) {
        return step.fresh === "meetups"
          ? { kind: "hub" }
          : { kind: "manage-group", group: "meetups" };
      }
      return step.mode === "create"
        ? { kind: "manage-draft", token: step.token }
        : { kind: "manage-open", token: step.token };
    case "publish-moment":
      // Отложенную публикацию назначают из «Публикации» и с черновика.
      return step.origin === "draft"
        ? { kind: "manage-draft", token: step.token }
        : { kind: "manage-publication", token: step.token };
    case "material-source":
    case "material-title":
    case "material-rename":
      return {
        kind: "manage-materials",
        token: step.token,
        origin: step.origin,
      };
    case "material-text":
      return { kind: "announcements", token: step.token };
    case "meetup-announcement":
    case "meetup-announcement-link":
      return { kind: "announcements", token: step.token };
    case "broadcast":
      return step.token === undefined
        ? { kind: "manage-menu" }
        : { kind: "manage-open", token: step.token };
    case "username":
      return { kind: "community-usernames", page: 0 };
    case "administrator":
      return { kind: "administrators" };
    case "organizer":
      return { kind: "meetup-organizers", token: step.token };
    case "attendee-search":
    case "attendee-username":
      return { kind: "meetup-attendees-manage", token: step.token, page: 0 };
    case "channel-code":
    case "channel-label":
      return { kind: "source-channels", page: 0 };
    case "lot-new":
      // Вопрос о названии задан из ленты аукциона: лота ещё нет.
      return { kind: "lot-feed", auction: step.auction };
    case "lot-text":
    case "lot-price":
    case "lot-step":
    case "lot-image":
    case "lot-copies":
      return { kind: "lot-form", lot: step.lot };
    case "console-raffle":
    case "console-raffle-prize":
    case "console-raffle-prize-change":
      // Вопросы о розыгрыше, о призе и о новом призе идущего розыгрыша заданы
      // с «Розыгрыша» пульта (PER-802).
      return {
        kind: "console-view",
        auction: step.auction,
        page: 0,
        sort: defaultConsoleSort,
        section: "raffle",
      };
    case "console-week":
    case "console-payment-term":
    case "console-final-time":
    case "final-ask":
      // Вопросы о сроках, о сроке оплаты, о времени финала и о цене заданы с
      // пульта аукциона.
      return {
        kind: "console-view",
        auction: step.auction,
        page: 0,
        sort: defaultConsoleSort,
      };
    case "console-window":
      // Вопрос о новом окне задан со «Счастливых часов».
      return { kind: "console-windows", auction: step.auction };
    case "floor-search":
      return { kind: "console-floor", auction: step.auction, page: 0 };
    case "console-launch":
      // Вопрос о запуске окна задан со «Счастливых часов».
      return { kind: "console-windows", auction: step.auction };
    case "console-set":
      // Вопрос о названии сета задан с «Сетов».
      return { kind: "console-sets", auction: step.auction };
    case "console-section":
      // Новый раздел заводят с «Порядка», переименовывают — со списка раздела.
      return step.section === undefined
        ? { kind: "console-layout", auction: step.auction }
        : {
            kind: "console-layout-list",
            auction: step.auction,
            place: step.section,
            page: 0,
          };
    case "console-payment-text":
      // Вопрос о тексте оплаты задан со «Счетов».
      return { kind: "console-invoices", auction: step.auction, page: 0 };
    case "console-raffle-winner":
      // Вопрос о номере победителя задан с «Итога розыгрыша».
      return { kind: "console-raffle-winner", auction: step.auction, page: 0 };
    case "console-raffle-prize-photo":
      // Вопрос о фото приза задан с экрана «Фото приза».
      return { kind: "console-raffle-prize-photo", auction: step.auction };
    case "console-announcement":
    case "console-announcement-media":
      // Вопросы объявления заданы с меню «Объявления» и его шагов.
      return { kind: "console-announcement", auction: step.auction };
    case "console-promo-video":
      // Вопрос о видео задан с экрана «Промо-видео».
      return { kind: "console-promo-video", auction: step.auction };
    case "console-period":
      // Вопрос о сроках периода задан с «Периодов».
      return { kind: "console-periods", auction: step.auction };
    case "happy-hour-lot":
      // Вопрос о сумме задан с условий лота в периоде.
      return { kind: "lot-happy-hour", lot: step.lot, period: step.period };
    default: {
      const _exhaustive: never = step;
      return _exhaustive;
    }
  }
}

function questionStepOf(
  replied: unknown,
): { step: QuestionStep; askedBy: number | undefined } | undefined {
  const parsed = RepliedKeyboardSchema.safeParse(replied);
  if (!parsed.success) return undefined;
  for (const button of parsed.data.reply_markup.inline_keyboard.flat()) {
    const action = parseCallback(button.callback_data);
    if (action.kind === "question") {
      return { step: action.step, askedBy: action.askedBy };
    }
  }
  return undefined;
}

// Сбой сервиса, после которого тот же ответ стоит прислать ещё раз.
function retryable(result: ExecuteResult): boolean {
  return (
    result.kind === "dependency-rejected" &&
    (result.reason === "timeout" || result.reason === "unavailable")
  );
}

/**
 * Задаёт вопрос (дизайн-код, «Вопросы»): клиент сам открывает режим ответа, а
 * под вопросом стоит «Отмена» с его шагом. Экран, с которого вопрос задан,
 * теряет клавиатуру: в чате остаётся одно место, где можно действовать.
 * `replaces` — вопрос, на который человек ответил неудачно: он снимается только
 * после того, как ушёл новый, чтобы упавшая отправка не теряла шаг формы.
 */
async function askQuestion(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  pending: PendingBody,
  text: string,
  replaces?: number,
  // Кнопка над «Отменой», которая тоже уводит от вопроса: «Пропустить» фото
  // нового лота (PER-618).
  above?: { text: string; data: string },
  // Вопрос с разметкой: черновик объявления блоком `<code>` (PER-765).
  format?: "HTML",
): Promise<void> {
  if (ctx.callbackQuery !== undefined && ctx.pressedGone !== true) {
    await clearCallbackKeyboard(ctx);
  }
  const keyboard = new InlineKeyboard();
  if (above !== undefined) keyboard.text(above.text, above.data).row();
  keyboard.text(
    cancelLabel,
    questionData(stepOf(pending), pending.telegramUserId),
  );
  const editing =
    pending.kind === "meetup"
      ? pending.fresh === undefined
      : [
          "publish-moment",
          "material-source",
          "material-title",
          "material-rename-album",
          "material-rename-single",
          "meetup-announcement-body",
          "meetup-announcement-link",
          "edit-material-text-body",
        ].includes(pending.kind);
  const prompt = await ctx.reply(text, {
    ...screenMark(editing ? "meetup-edit-question" : "question"),
    ...(format === undefined ? {} : { parse_mode: format }),
    reply_markup: {
      force_reply: true,
      inline_keyboard: keyboard.inline_keyboard,
    },
  });
  if (replaces !== undefined) {
    questions.delete(questionKey(ctx.chat?.id, replaces));
    await closeQuestion(ctx, replaces);
  }
  // Запись в карте нужна названию материала и подписи рассылки: остальное
  // читается из кнопки вопроса и рестарт переживает.
  questions.set(questionKey(ctx.chat?.id, prompt.message_id), {
    ...pending,
    expiresAt: Date.now() + questionTtlMs,
    // `PendingBody` — тот же union без срока жизни: разворот его варианта с
    // `expiresAt` даёт вариант `PendingInput`, но TypeScript распределённый
    // `Omit` обратно в union не сводит.
  } as PendingInput);
  evictOldestQuestions(questions);
}

const retryAnswerLabel = "Ввести заново";

/**
 * Непринятый ответ на вопрос — свой экран (дизайн-код, «Экран исхода»,
 * PER-472): причина в заголовке, «Ввести заново» задаёт вопрос снова, возврат
 * ведёт туда, куда вела «Отмена». Прежний вопрос закрывается после отправки,
 * как у `askQuestion`.
 */
async function refuseAnswer(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  pending: PendingBody,
  reason: string,
  replaces?: number,
): Promise<void> {
  const step = stepOf(pending);
  await showScreen(ctx, {
    id: "outcome",
    text: outcomeText(reason),
    keyboard: withNav(
      new InlineKeyboard().text(retryAnswerLabel, reopenData(step)),
      answerParent(step),
    ),
    format: "HTML",
    delivery: "new",
  });
  if (replaces !== undefined) {
    questions.delete(questionKey(ctx.chat?.id, replaces));
    await closeQuestion(ctx, replaces);
  }
}

// Кнопка «Ввести заново» — то же действие, что открыло вопрос. Цепочка из двух
// вопросов начинается сначала: первый ответ жил в памяти процесса или уже
// принят командой.
function reopenData(step: QuestionStep): string {
  switch (step.kind) {
    case "field":
      // Сходки по вопросу «Создать сходку» ещё может не быть: «Ввести заново»
      // задаёт тот же вопрос с тем же id (прогон 14.10, №14).
      if (step.fresh !== undefined) {
        return `v1:manage:new:${step.token}${step.fresh === "meetups" ? ":s" : ""}`;
      }
      // Вопрос «Ввести время» повторяется тем же вопросом того же дня
      // (PER-907): «Ввести заново» спрашивает время, а не открывает заготовки.
      if (step.day !== undefined) {
        return `v1:manage:when:${step.token}:${step.mode === "edit" ? "e" : "c"}:t:${step.day}`;
      }
      return step.mode === "create"
        ? `v1:manage:draft:${step.token}:${step.field}`
        : `v1:manage:field:${step.token}:${step.field}`;
    case "publish-moment":
      if (step.day !== undefined) {
        return `v1:manage:when:${step.token}:${step.origin === "draft" ? "d" : "p"}:t:${step.day}`;
      }
      return step.origin === "draft"
        ? `v1:manage:publish-later:${step.token}:d`
        : `v1:manage:publish-later:${step.token}`;
    case "material-source":
    case "material-title":
      return materialsAddData(step.origin, step.token);
    case "material-rename":
      return materialsRenameData(
        step.origin,
        step.token,
        step.materialToken,
        step.version,
      );
    case "material-text":
      return announcementEditTextData(step.token, step.materialToken);
    case "meetup-announcement":
      return newAnnouncementData(step.token);
    case "meetup-announcement-link":
      return announcementLinkData(step.token, step.key);
    case "broadcast":
      return step.token === undefined ? "v1:bc:c" : `v1:bc:m:${step.token}`;
    case "username":
      return "v1:community:allow";
    case "administrator":
      return "v1:ad:n";
    case "organizer":
      return `v1:mo:a:${step.token}`;
    case "attendee-search":
      return askAttendeeSearchData(step.token);
    case "attendee-username":
      return askAttendeeUsernameData(step.token);
    case "channel-code":
    case "channel-label":
      return "v1:sc:a";
    case "lot-new":
      return lotNewData(step.auction);
    case "lot-text":
      return lotAskData(step.lot, step.field, stepScope(step));
    // Вопрос цепочки нового лота (PER-618) повтор задаёт в цепочке: после
    // него она идёт дальше. Вопрос правки сета (PER-716) — тоже для сета.
    case "lot-price":
      return lotAskData(step.lot, "price", stepScope(step));
    // Цена уже в шаге, как в кнопке выбора способа (PER-491): повтор задаёт
    // тот же вопрос о шаге, а не цену заново.
    case "lot-step":
      return lotStepModeData(step.lot, step.price, step.mode, stepScope(step));
    case "lot-image":
      return lotAskData(step.lot, "image", stepScope(step));
    case "lot-copies":
      return lotCopyData(step.lot);
    case "console-week":
      return consoleWeekData(step.auction);
    case "console-raffle":
      return consoleRaffleData(step.auction);
    case "console-raffle-prize":
      return consoleRafflePrizeData(step.auction);
    case "console-payment-term":
      return consolePaymentTermData(step.auction);
    case "console-final-time":
      return consoleFinalTimeData(step.auction);
    case "console-payment-text":
      return consolePaymentTextData(step.auction);
    case "console-window":
      return consoleWindowAskData(step.auction);
    case "console-launch":
      return consoleWindowLaunchData(step.auction);
    case "console-set":
      return consoleSetAskData(step.auction);
    case "console-section":
      return consoleSectionAskData(step.auction, step.section);
    case "final-ask":
      return consoleAskData(step.auction, step.position);
    case "floor-search":
      return floorSearchData(step.auction);
    case "console-raffle-winner":
      return consoleRaffleWinnerAskData(step.auction);
    case "console-raffle-prize-change":
      return consoleRafflePrizeChangeData(step.auction);
    case "console-raffle-prize-photo":
      return consoleRafflePrizePhotoAskData(step.auction);
    case "console-promo-video":
      return consolePromoVideoAskData(step.auction);
    case "console-period":
      return consolePeriodAskData(step.auction);
    case "happy-hour-lot":
      return lotHappyHourAskData(step.lot, step.period, step.field);
    case "console-announcement":
      return consoleAnnouncementAskData(step.auction, step.template, step.ref);
    // Текст объявления в кнопку не помещается: «Ввести заново» начинает
    // объявление с меню (PER-776).
    case "console-announcement-media":
      return consoleAnnouncementData(step.auction);
    default: {
      const _exhaustive: never = step;
      return _exhaustive;
    }
  }
}

// Возврат с экрана отказа — туда же, куда «Отмена» под вопросом.
function answerParent(step: QuestionStep): Parent {
  switch (step.kind) {
    case "field":
      if (step.fresh !== undefined) {
        return step.fresh === "meetups"
          ? toMeetups
          : manageItemParent("meetups");
      }
      return step.mode === "create"
        ? { name: "Сходка", data: `v1:manage:draft:${step.token}` }
        : toMeetupManage(step.token);
    case "publish-moment":
      return step.origin === "draft"
        ? { name: "Сходка", data: `v1:manage:draft:${step.token}` }
        : { name: "Публикация", data: publicationData(step.token) };
    case "material-source":
    case "material-title":
      return toMaterials(step.token, step.origin);
    case "material-rename":
      // Ошибка правки названий альбома возвращает к подтверждению этого же
      // альбома, а не сбрасывает его в «Материалы» (PER-954).
      return step.album === true
        ? {
            name: "Альбом",
            data: materialsAlbumConfirmData(
              step.origin,
              step.token,
              step.materialToken,
              step.version,
            ),
          }
        : toMaterials(step.token, step.origin);
    case "material-text":
      return toAnnouncements(step.token);
    case "meetup-announcement":
    case "meetup-announcement-link":
      return toAnnouncements(step.token);
    case "broadcast":
      return step.token === undefined ? toManage : toMeetupManage(step.token);
    case "username":
      return { name: "Ники", data: "v1:cm:u" };
    case "administrator":
      return toAdministrators;
    case "organizer":
      return toOrganizers(step.token);
    case "attendee-search":
    case "attendee-username":
      return toAttendeesManage(step.token);
    case "channel-code":
    case "channel-label":
      return toSourceChannels;
    case "lot-new":
      return toLots(tokenToUuid(step.auction));
    case "lot-text":
    case "lot-price":
    case "lot-step":
    case "lot-image":
    case "lot-copies":
      return toLot(tokenToUuid(step.lot));
    case "console-raffle":
    case "console-raffle-prize":
    case "console-raffle-prize-change":
      return { name: "Розыгрыш", data: consoleRaffleScreenData(step.auction) };
    case "console-week":
    case "console-payment-term":
    case "console-final-time":
    case "final-ask":
      return { name: "Пульт", data: consoleViewData(step.auction) };
    case "console-window":
      return {
        name: "Счастливые часы",
        data: consoleWindowsData(step.auction),
      };
    case "floor-search":
      return { name: floorTitle, data: floorData(step.auction) };
    case "console-launch":
      return {
        name: "Счастливые часы",
        data: consoleWindowsData(step.auction),
      };
    case "console-set":
      return { name: "Сеты", data: consoleSetsData(step.auction) };
    case "console-section":
      return step.section === undefined
        ? { name: "Порядок", data: consoleLayoutData(step.auction) }
        : {
            name: "Список",
            data: consoleLayoutListData(step.auction, step.section),
          };
    case "console-payment-text":
      return {
        name: invoicesLabel,
        data: consoleInvoicesData(step.auction),
      };
    case "console-raffle-winner":
      return {
        name: raffleWinnerLabel,
        data: consoleRaffleWinnerData(step.auction),
      };
    case "console-raffle-prize-photo":
      return {
        name: rafflePrizePhotoLabel,
        data: consoleRafflePrizePhotoData(step.auction),
      };
    case "console-announcement":
    case "console-announcement-media":
      return {
        name: "Объявление",
        data: consoleAnnouncementData(step.auction),
      };
    case "console-promo-video":
      return {
        name: "Промо-видео",
        data: consolePromoVideoData(step.auction),
      };
    case "console-period":
      return { name: periodsTitle, data: consolePeriodsData(step.auction) };
    case "happy-hour-lot":
      return {
        name: `Период ${step.period.index + 1}`,
        data: lotHappyHourData(step.lot, step.period),
      };
    default: {
      const _exhaustive: never = step;
      return _exhaustive;
    }
  }
}

/**
 * Вопрос листа ставки (PER-317) по правилам вопросов: новое сообщение с
 * режимом ответа, экран над ним теряет клавиатуру. Шаг и адресат — в «Отмене»
 * из тела пакета; карта помнит вопрос только ради уборки брошенного.
 */
async function askAuctionQuestion(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  screen: ShownScreen,
  replaces?: number,
): Promise<void> {
  if (ctx.callbackQuery !== undefined && ctx.pressedGone !== true) {
    await clearCallbackKeyboard(ctx);
  }
  const prompt = await ctx.reply(screen.text, {
    ...screenMark("question"),
    parse_mode: "HTML",
    reply_markup: {
      force_reply: true,
      inline_keyboard: screen.keyboard.inline_keyboard,
    },
  });
  if (replaces !== undefined) {
    questions.delete(questionKey(ctx.chat?.id, replaces));
    await closeQuestion(ctx, replaces);
  }
  questions.set(questionKey(ctx.chat?.id, prompt.message_id), {
    kind: "auction",
    telegramUserId: ctx.from?.id ?? 0,
    expiresAt: Date.now() + questionTtlMs,
  });
  evictOldestQuestions(questions);
}

// Шаг вопроса листа ставки из сообщения, на которое ответили: `callback_data`
// его «Отмены», если это вопрос домена `auc`.
function auctionQuestionOf(replied: unknown): string | undefined {
  const parsed = RepliedKeyboardSchema.safeParse(replied);
  if (!parsed.success) return undefined;
  return parsed.data.reply_markup.inline_keyboard
    .flat()
    .map((button) => button.callback_data)
    .find(
      (data): data is string =>
        typeof data === "string" &&
        isAuctionQuestion(auctionEntryOf(data).data),
    );
}

/** Момент публикации выбирают в режимах `p` и `d`; остальные — дата сходки. */
function publishOriginOf(mode: WhenMode): PublishOrigin | undefined {
  return mode === "p" ? "publication" : mode === "d" ? "draft" : undefined;
}

// Тело ожидаемого ответа из записи карты: срок жизни вопрос получит заново.
function bodyOf(pending: HubPendingInput): PendingBody {
  const { expiresAt: _expiresAt, ...body } = pending;
  return body;
}

/** Удаляет сообщение нажатой кнопки; `false` — Telegram удалить не дал. */
async function deletePressed(ctx: UpdateContext): Promise<boolean> {
  try {
    await ctx.deleteMessage();
    return true;
  } catch {
    return false;
  }
}

// Брошенные вопросы: человек не ответил и не отменил, а пошёл дальше. Пока
// вопрос висит, мобильный клиент включает режим ответа на него при каждом
// входе в чат, а снимает его только удаление сообщения (зонд PER-443). Бот
// помнит вопросы в памяти процесса: после рестарта удалять нечего, и такие
// вопросы остаются. `except` — сообщение нажатой кнопки: с ним разбирается
// само нажатие.
async function dropOpenQuestions(
  ctx: UpdateContext,
  questions: Map<string, PendingInput>,
  except?: number,
): Promise<void> {
  const chatId = ctx.chat?.id;
  if (chatId === undefined) return;
  const prefix = `${chatId}:`;
  for (const key of [...questions.keys()]) {
    if (!key.startsWith(prefix)) continue;
    const messageId = Number(key.slice(prefix.length));
    if (messageId === except) continue;
    questions.delete(key);
    try {
      await ctx.api.deleteMessage(chatId, messageId);
    } catch {
      // Сообщение уже удалено или старше, чем Telegram даёт удалять.
    }
  }
}

// Вопрос, на который ответ принят, больше не ждёт: «Отмена» под ним снимается.
async function closeQuestion(
  ctx: UpdateContext,
  messageId: number,
): Promise<void> {
  if (ctx.chat === undefined) return;
  try {
    await ctx.api.editMessageReplyMarkup(ctx.chat.id, messageId, {
      reply_markup: new InlineKeyboard(),
    });
  } catch {
    // Вопрос прошлого релиза кнопки не несёт, и править у него нечего.
  }
}

function evictOldestQuestions(questions: Map<string, PendingInput>): void {
  while (questions.size > questionLimit) {
    const oldest = questions.keys().next().value;
    if (oldest === undefined) return;
    questions.delete(oldest);
  }
}

// Альбом приходит отдельным update на каждую фотографию, и все они отвечают
// на один вопрос (PER-721). Отказ нужен один раз на альбом, а не по сообщению
// на снимок, а исход добавления — один экран, который следующий снимок правит.
// Память процесса: после рестарта посреди альбома исход придёт новым
// сообщением, и это не теряет ничего.
type SeenAlbums = {
  seen(group: string): boolean;
  remember(group: string): void;
  outcomeOf(group: string): number | undefined;
  rememberOutcome(group: string, messageId: number): void;
};

const albumMemory = 64;

function createSeenAlbums(): SeenAlbums {
  const seen = new Set<string>();
  const outcomes = new Map<string, number>();
  return {
    seen(group) {
      return seen.has(group);
    },
    remember(group) {
      seen.add(group);
      if (seen.size > albumMemory) {
        const oldest = seen.values().next().value;
        if (oldest !== undefined) seen.delete(oldest);
      }
    },
    outcomeOf(group) {
      return outcomes.get(group);
    },
    rememberOutcome(group, messageId) {
      outcomes.set(group, messageId);
      if (outcomes.size > albumMemory) {
        const oldest = outcomes.keys().next().value;
        if (oldest !== undefined) outcomes.delete(oldest);
      }
    },
  };
}

// Пост чата медиа, опубликованный из ответа человека (PER-793): повторная
// доставка того же ответа берёт пост отсюда, и второго поста в канале нет.
// Память процесса, как у альбомов: после рестарта повтор опубликует пост
// заново, Auction откажет тому же `op_id` с другим постом, а адаптер прочтёт
// отказ как прикреплённое видео — первым постом; второй останется в канале.
type PublishedPosts = {
  postOf(source: string): number | undefined;
  remember(source: string, postId: number): void;
};

function createPublishedPosts(): PublishedPosts {
  const posts = new Map<string, number>();
  return {
    postOf(source) {
      return posts.get(source);
    },
    remember(source, postId) {
      posts.delete(source);
      posts.set(source, postId);
      if (posts.size > albumMemory) {
        const oldest = posts.keys().next().value;
        if (oldest !== undefined) posts.delete(oldest);
      }
    },
  };
}

function communityToday(ctx: UpdateContext) {
  return (ctx.today ?? utcToday)();
}

// Метаданные вызова сервиса. Их собирают прямо перед вызовом, поэтому здесь
// же начинается ожидание человека: с этого момента идёт счёт до «печатает…»,
// а вызов получает общий дедлайн действия.
function rpcCall(ctx: UpdateContext, useCase?: ProductUseCase): RpcMetadata {
  ctx.waiting?.begin();
  return {
    ...(ctx.requestId === undefined ? {} : { requestId: ctx.requestId }),
    ...(useCase === undefined ? {} : { useCase }),
    ...(ctx.waiting === undefined
      ? {}
      : { deadlineAt: ctx.waiting.deadlineAt }),
  };
}

function callbackUseCase(
  kind:
    | "announcements"
    | "announcement-item"
    | "new-announcement"
    | "edit-announcement-text"
    | "confirm-meetup-announcement"
    | "cancel-meetup-announcement"
    | "ask-meetup-announcement-link"
    | "resend-meetup-announcement"
    | "resend-confirmed-meetup-announcement"
    | "home"
    | "apply"
    | "settings"
    | "settings-extensions"
    | "settings-auction"
    | "meetup-extensions"
    | "help"
    | "rewind"
    | "release-notes"
    | "next"
    | "events"
    | "manage-group"
    | "hub"
    | "archive"
    | "outdated"
    | "view-meetup"
    | "manage-menu"
    | "manage-hidden"
    | "community"
    | "community-usernames"
    | "ask-allowed-username"
    | "community-member"
    | "ask-block-member"
    | "block-member"
    | "ask-demote-member"
    | "demote-member"
    | "remove-allowed-username"
    | "refused-applications"
    | "ask-reconsider"
    | "reconsider"
    | "grant-record"
    | "revoke-record"
    | "administrators"
    | "ask-appoint-administrator"
    | "confirm-appoint-administrator"
    | "decline-appoint-administrator"
    | "ask-dismiss-administrator"
    | "dismiss-administrator"
    | "source-channels"
    | "ask-source-channel"
    | "application-card"
    | "admit-application"
    | "ask-decline-application"
    | "decline-application"
    | "create-meetup"
    | "publish-meetup"
    | "manage-open"
    | "manage-edit"
    | "manage-field"
    | "manage-draft"
    | "manage-publication"
    | "manage-finish"
    | "enable-auction"
    | "lot-new"
    | "lot-form"
    | "lot-view"
    | "lot-ask"
    | "lot-step-mode"
    | "lot-skip"
    | "lot-keep-step"
    | "lot-photos"
    | "lot-photo-remove"
    | "lot-photo-remove-confirm"
    | "lot-scope"
    | "lot-set-retry"
    | "lot-copy"
    | "lot-remove"
    | "lot-remove-confirm"
    | "console-view"
    | "console-week"
    | "console-raffle"
    | "console-raffle-remove"
    | "console-raffle-prize"
    | "console-raffle-prize-remove"
    | "console-payment-term"
    | "console-final"
    | "console-final-time"
    | "console-final-time-remove"
    | "console-visibility"
    | "console-open"
    | "console-confirm"
    | "console-discard"
    | "console-discard-confirm"
    | "console-cancel"
    | "console-cancel-confirm"
    | "console-mark"
    | "console-lineup"
    | "console-lineup-confirm"
    | "console-start-final"
    | "console-next-lot"
    | "console-open-ask"
    | "console-ask"
    | "console-close"
    | "console-close-confirm"
    | "console-floor"
    | "console-floor-search"
    | "console-floor-edit"
    | "console-floor-add"
    | "console-floor-remove"
    | "console-floor-pick"
    | "console-floor-confirm"
    | "console-floor-leader"
    | "console-removal"
    | "console-removal-pick"
    | "console-removal-confirm"
    | "console-windows"
    | "console-day-summary"
    | "console-invoices"
    | "console-invoice"
    | "console-invoice-mark"
    | "console-invoice-mark-confirm"
    | "console-payment-text"
    | "console-payment-text-remove"
    | "console-raffle-winner"
    | "console-raffle-winner-ask"
    | "console-raffle-winner-pick"
    | "console-raffle-winner-confirm"
    | "console-raffle-prize-change"
    | "console-raffle-prize-change-confirm"
    | "console-raffle-prize-photo"
    | "console-raffle-prize-photo-ask"
    | "console-raffle-prize-photo-remove"
    | "console-raffle-prize-photo-remove-confirm"
    | "console-promo-video"
    | "console-promo-video-ask"
    | "console-promo-video-remove"
    | "console-promo-video-remove-confirm"
    | "console-periods"
    | "console-period-ask"
    | "console-period"
    | "console-period-remove"
    | "console-period-remove-confirm"
    | "lot-happy-hours"
    | "lot-happy-hour"
    | "lot-happy-hour-ask"
    | "lot-happy-hour-clear"
    | "console-announcement"
    | "console-announcement-windows"
    | "console-announcement-lots"
    | "console-announcement-ask"
    | "console-announcement-button"
    | "console-announcement-photo"
    | "console-announcement-media"
    | "console-announcement-send"
    | "console-announcement-audience"
    | "console-announcement-recipients"
    | "console-window"
    | "console-window-ask"
    | "console-window-lot"
    | "console-window-remove"
    | "console-window-launch"
    | "console-window-launch-lot"
    | "console-window-launch-go"
    | "console-window-launch-page"
    | "console-sets"
    | "console-set-ask"
    | "console-set"
    | "console-set-lot"
    | "console-set-delete"
    | "console-set-delete-confirm"
    | "console-layout"
    | "console-layout-list"
    | "console-layout-lot"
    | "console-layout-lot-move"
    | "console-layout-lot-place"
    | "console-section-ask"
    | "console-section-move"
    | "console-section-delete"
    | "console-section-delete-confirm"
    | "manage-publish"
    | "manage-confirm-publish"
    | "manage-unpublish"
    | "manage-confirm-unpublish"
    | "manage-cancel"
    | "manage-confirm-cancel"
    | "notify-global"
    | "notify-set-global"
    | "notify-outbid"
    | "notify-set-outbid"
    | "notify-set-final"
    | "notify-set-live"
    | "notify-set-news"
    | "notify-disable-global"
    | "notify-disable-meetup"
    | "notify-settings"
    | "notify-subscription"
    | "notify-set-meetup"
    | "manage-hold"
    | "manage-confirm-hold"
    | "manage-publish-later"
    | "manage-unschedule"
    | "manage-confirm-unschedule"
    | "manage-confirm-past-schedule"
    | "manage-pick-day"
    | "manage-pick-schedule"
    | "manage-type-schedule"
    | "manage-retry-past-schedule"
    | "manage-materials"
    | "manage-material-order"
    | "material-edge"
    | "move-material"
    | "begin-attach-material"
    | "decline-attach-material"
    | "confirm-attach-material"
    | "rename-pending-material"
    | "material-album-confirm"
    | "remove-material"
    | "confirm-remove-material"
    | "meetup-organizers"
    | "ask-appoint-organizer"
    | "confirm-appoint-organizer"
    | "ask-dismiss-organizer"
    | "dismiss-organizer"
    | "ask-leave-organizers"
    | "leave-organizers"
    | "meetup-attendees"
    | "decline-own-attendance"
    | "decline-claimed-attendance"
    | "attendance-claim-page"
    | "return-own-attendance"
    | "meetup-attendees-manage"
    | "meetup-attendees-remove"
    | "ask-attendee-search"
    | "ask-attendee-username"
    | "add-attendee-bound"
    | "remove-attendee-bound"
    | "remove-attendee-unbound"
    | "open-material-file"
    | "edit-material-text"
    | "confirm-edit-material-text"
    | "cancel-edit-material-text"
    | "retry-edit-material-text"
    | "begin-meetup-broadcast"
    | "begin-community-broadcast"
    | "confirm-meetup-broadcast"
    | "confirm-community-broadcast"
    | "cancel-broadcast",
): ProductUseCase {
  switch (kind) {
    case "view-meetup":
    case "meetup-extensions":
    case "meetup-attendees":
      return "view_meetup";
    case "manage-hidden":
      return "find_meetup";
    case "create-meetup":
    case "manage-draft":
    case "publish-meetup":
    case "manage-menu":
    case "manage-group":
      return "create_meetup";
    case "manage-open":
    case "manage-edit":
    case "manage-field":
    case "manage-publication":
    case "manage-finish":
    case "manage-publish":
    case "manage-confirm-publish":
    case "manage-unpublish":
    case "manage-confirm-unpublish":
    case "manage-cancel":
    case "manage-confirm-cancel":
    case "manage-hold":
    case "manage-confirm-hold":
    case "manage-publish-later":
    case "manage-unschedule":
    case "manage-confirm-unschedule":
    case "manage-confirm-past-schedule":
    case "manage-retry-past-schedule":
    case "manage-pick-day":
    case "manage-pick-schedule":
    case "manage-type-schedule":
    case "manage-materials":
    case "manage-material-order":
    case "material-edge":
    case "move-material":
    case "begin-attach-material":
    case "decline-attach-material":
    case "confirm-attach-material":
    case "rename-pending-material":
    case "material-album-confirm":
    case "remove-material":
    case "confirm-remove-material":
    case "meetup-organizers":
    case "ask-appoint-organizer":
    case "confirm-appoint-organizer":
    case "ask-dismiss-organizer":
    case "dismiss-organizer":
    case "ask-leave-organizers":
    case "leave-organizers":
    case "decline-own-attendance":
    case "decline-claimed-attendance":
    case "attendance-claim-page":
    case "return-own-attendance":
    case "meetup-attendees-manage":
    case "meetup-attendees-remove":
    case "ask-attendee-search":
    case "ask-attendee-username":
    case "add-attendee-bound":
    case "remove-attendee-bound":
    case "remove-attendee-unbound":
      return "update_meetup";
    case "open-material-file":
      return "view_meetup";
    case "edit-material-text":
    case "confirm-edit-material-text":
    case "cancel-edit-material-text":
    case "retry-edit-material-text":
    case "announcements":
    case "announcement-item":
    case "new-announcement":
    case "edit-announcement-text":
    case "confirm-meetup-announcement":
    case "cancel-meetup-announcement":
    case "ask-meetup-announcement-link":
    case "resend-meetup-announcement":
    case "resend-confirmed-meetup-announcement":
      return "announce_meetup";
    case "begin-meetup-broadcast":
    case "begin-community-broadcast":
    case "confirm-meetup-broadcast":
    case "confirm-community-broadcast":
    case "cancel-broadcast":
      return "send_broadcast";
    case "refused-applications":
    case "ask-reconsider":
    case "reconsider":
    case "source-channels":
    case "ask-source-channel":
    case "application-card":
    case "admit-application":
    case "ask-decline-application":
    case "decline-application":
    case "community":
    case "community-usernames":
    case "ask-allowed-username":
    case "community-member":
    case "ask-block-member":
    case "block-member":
    case "ask-demote-member":
    case "demote-member":
    case "remove-allowed-username":
    case "grant-record":
    case "revoke-record":
    case "administrators":
    case "ask-appoint-administrator":
    case "confirm-appoint-administrator":
    case "decline-appoint-administrator":
    case "ask-dismiss-administrator":
    case "dismiss-administrator":
      return "manage_community";
    case "settings":
    case "settings-extensions":
    case "settings-auction":
    case "notify-global":
    case "notify-set-global":
    case "notify-outbid":
    case "notify-set-outbid":
    case "notify-set-final":
    case "notify-set-live":
    case "notify-set-news":
    case "notify-disable-global":
    case "notify-disable-meetup":
    case "notify-settings":
    case "notify-subscription":
    case "notify-set-meetup":
      return "manage_notifications";
    case "enable-auction":
      return "enable_auction";
    case "lot-new":
    case "lot-form":
    case "lot-view":
    case "lot-ask":
    case "lot-step-mode":
    case "lot-skip":
    case "lot-keep-step":
    case "lot-photos":
    case "lot-photo-remove":
    case "lot-photo-remove-confirm":
    case "lot-scope":
    case "lot-set-retry":
    case "lot-copy":
    case "lot-remove":
    case "lot-remove-confirm":
      return "manage_lot";
    case "console-view":
    case "console-week":
    case "console-raffle":
    case "console-raffle-remove":
    case "console-raffle-prize":
    case "console-raffle-prize-remove":
    case "console-payment-term":
    case "console-final":
    case "console-visibility":
    case "console-open":
    case "console-confirm":
    case "console-discard":
    case "console-discard-confirm":
    case "console-cancel":
    case "console-cancel-confirm":
    case "console-mark":
    case "console-lineup":
    case "console-lineup-confirm":
    case "console-start-final":
    case "console-next-lot":
    case "console-open-ask":
    case "console-ask":
    case "console-close":
    case "console-close-confirm":
    case "console-floor":
    case "console-floor-search":
    case "console-floor-edit":
    case "console-floor-add":
    case "console-floor-remove":
    case "console-floor-pick":
    case "console-floor-confirm":
    case "console-floor-leader":
    case "console-removal":
    case "console-removal-pick":
    case "console-removal-confirm":
    case "console-windows":
    case "console-day-summary":
    case "console-invoices":
    case "console-invoice":
    case "console-invoice-mark":
    case "console-invoice-mark-confirm":
    case "console-payment-text":
    case "console-payment-text-remove":
    case "console-raffle-winner":
    case "console-raffle-winner-ask":
    case "console-raffle-winner-pick":
    case "console-raffle-winner-confirm":
    case "console-raffle-prize-change":
    case "console-raffle-prize-change-confirm":
    case "console-raffle-prize-photo":
    case "console-raffle-prize-photo-ask":
    case "console-raffle-prize-photo-remove":
    case "console-raffle-prize-photo-remove-confirm":
    case "console-promo-video":
    case "console-promo-video-ask":
    case "console-promo-video-remove":
    case "console-promo-video-remove-confirm":
    case "console-periods":
    case "console-period-ask":
    case "console-period":
    case "console-period-remove":
    case "console-period-remove-confirm":
    case "lot-happy-hours":
    case "lot-happy-hour":
    case "lot-happy-hour-ask":
    case "lot-happy-hour-clear":
    case "console-announcement":
    case "console-announcement-windows":
    case "console-announcement-lots":
    case "console-announcement-ask":
    case "console-announcement-button":
    case "console-announcement-photo":
    case "console-announcement-media":
    case "console-announcement-send":
    case "console-announcement-audience":
    case "console-announcement-recipients":
    case "console-window":
    case "console-window-ask":
    case "console-window-lot":
    case "console-window-remove":
    case "console-window-launch":
    case "console-window-launch-lot":
    case "console-window-launch-go":
    case "console-window-launch-page":
    case "console-final-time":
    case "console-final-time-remove":
    case "console-sets":
    case "console-set-ask":
    case "console-set":
    case "console-set-lot":
    case "console-set-delete":
    case "console-set-delete-confirm":
    case "console-layout":
    case "console-layout-list":
    case "console-layout-lot":
    case "console-layout-lot-move":
    case "console-layout-lot-place":
    case "console-section-ask":
    case "console-section-move":
    case "console-section-delete":
    case "console-section-delete-confirm":
      return "manage_auction";
    case "home":
    case "apply":
    case "help":
    case "rewind":
      return "find_meetup";
    case "release-notes":
      return "view_release_notes";
    case "hub":
    case "archive":
    case "outdated":
      return "find_meetup";
    case "next":
      return "view_meetup";
    case "events":
      return "view_auction";
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

// Назначения ключей из ответа: вид вопроса пульта, цена ведущего и
// идентификатор нового сета — у одного сообщения бывает и ключ команды, и id.
type AnswerKeyPurpose =
  | ConsoleQuestionPending["kind"]
  | "console-raffle-prize-photo"
  | "console-promo-video"
  | "happy-hour-lot"
  | "final-ask"
  | "console-set-id";

/**
 * `op_id` ответа на вопрос из самого сообщения Telegram (PER-699): чат,
 * `message_id` и назначение ключа. Повторная доставка того же сообщения даёт
 * тот же ключ, и Auction отвечает исходным исходом (ADR-047, окно `op_id`), а
 * новое сообщение — новый. Назначение разводит ключи разных команд одного
 * сообщения, а время UUIDv7 — дата сообщения, она у повтора та же.
 */
function answerOpId(
  message: { chat: { id: number }; message_id: number; date: number },
  purpose: AnswerKeyPurpose,
): string {
  return uuidV7Of(
    `hub-bot:${purpose}:${message.chat.id}:${message.message_id}`,
    message.date * 1000,
  );
}

function questionKey(chatId: number | undefined, messageId: number): string {
  return `${chatId ?? "unknown"}:${messageId}`;
}
// Экран границы кончается либо отрисовкой, либо отказом. Разбор отказа везде
// один и тот же, поэтому вызывающий называет только те kind, которые считает
// успехом своего экрана; всё остальное — отказ зависимости или дефект.
type BoundaryScreen = {
  ok: readonly ExecuteResult["kind"][];
  okMessage: string;
  rejectedMessage: string;
  useCase: ProductUseCase;
  meetupId?: string;
};

function screenBoundary(
  result: ExecuteResult,
  screen: BoundaryScreen,
): BoundaryOutcome {
  const meetup =
    screen.meetupId === undefined ? {} : { meetup_id: screen.meetupId };
  // Карточка ушла без строки аукциона, потому что Auction не ответил
  // (PER-594): человек видит верную карточку, но для записи границы это
  // сбой соседа, а не успех, — иначе его не отличить от сходки без аукциона.
  if (result.kind === "meetup-card" && result.auction?.kind === "unavailable") {
    return {
      level: "warn",
      message: `${screen.okMessage} without the auction`,
      result: "error",
      use_case: screen.useCase,
      ...meetup,
      error_category: "dependency_unavailable",
      error: "auction_unavailable",
    };
  }
  if (result.kind === "meetup-not-found") {
    return {
      level: "warn",
      message: "meetup not visible",
      result: "error",
      use_case: screen.useCase,
      ...meetup,
      error_category: "visibility",
      error: "meetup_not_visible",
    };
  }
  // Вопрос формы, заданный заново из-за отказа Meetups, — для человека шаг
  // формы, а для записи границы — отказ с кодом и текстом сервиса (PER-397).
  if (
    (result.kind === "ask" || result.kind === "edit-ask") &&
    "rejected" in result
  ) {
    return {
      level: "warn",
      message: screen.rejectedMessage,
      result: "error",
      use_case: screen.useCase,
      ...meetup,
      error_category: "invariant",
      ...rejectionFields(result.rejected),
    };
  }
  if (screen.ok.includes(result.kind)) {
    return {
      level: "info",
      message: screen.okMessage,
      result: "ok",
      use_case: screen.useCase,
      ...meetup,
    };
  }
  // Конфликт версий — не сбой зависимости и не неожиданность: запрос собран
  // верно, но показанный снимок устарел. Человеку уходит текущая карточка, а в
  // записи границы отказ отличим от отказа по праву собственным error.
  if (result.kind === "conflict") {
    return {
      level: "warn",
      message: screen.rejectedMessage,
      result: "error",
      use_case: screen.useCase,
      ...meetup,
      error_category: "invariant",
      error: "version_conflict",
    };
  }
  if (result.kind === "dependency-rejected") {
    return {
      level: "warn",
      message: screen.rejectedMessage,
      result: "error",
      use_case: screen.useCase,
      ...meetup,
      error_category: dependencyCategory(result.reason),
      ...(result.reason === "invalid"
        ? rejectionFields(result.cause)
        : { error: result.reason }),
    };
  }
  return {
    level: "error",
    message: screen.rejectedMessage,
    result: "error",
    use_case: screen.useCase,
    ...meetup,
    error_category: "unexpected",
    error: result.kind === "rejected" ? result.reason : result.kind,
  };
}

// Недоступность зависимости и отвергнутый ею вызов — разные отказы: первый
// проходит по повтору, второй никогда. Человеку в обоих случаях уходит один и
// тот же fail-closed ответ, различие живёт в записи границы.
function identityFailureOutcome(
  resolved:
    | { kind: "unavailable"; cause: unknown }
    | { kind: "rejected"; code: string; cause: unknown },
  useCase?: ProductUseCase,
): BoundaryOutcome {
  if (resolved.kind === "rejected") {
    return {
      level: "error",
      message: "identity rejected the request",
      result: "error",
      ...(useCase === undefined ? {} : { use_case: useCase }),
      error_category: grpcFailureCategory(resolved.code),
      grpc_code: resolved.code,
      error: errorText(resolved.cause),
    };
  }
  return {
    level: "error",
    message: "identity unavailable",
    result: "error",
    ...(useCase === undefined ? {} : { use_case: useCase }),
    error_category: unavailableCategory(resolved.cause),
    error: errorText(resolved.cause),
  };
}

// Кадр не повторяет действие: юзкейс мог уже успешно изменить состояние.
// Отказ самого кадра не запускает восстановление снова.
async function replyScreenFailure({
  ctx,
  cause,
  previous,
  useCase,
}: {
  ctx: UpdateContext;
  cause: unknown;
  previous: BoundaryOutcome | undefined;
  useCase: ProductUseCase | undefined;
}): Promise<BoundaryOutcome> {
  const outcome: BoundaryOutcome =
    previous?.result === "error"
      ? { ...previous, reply_error: errorText(cause) }
      : unexpectedOutcome(
          cause,
          undefined,
          useCase,
          previous?.meetup_id,
          previous?.identity_id,
        );
  try {
    await showRefusal(
      ctx,
      "Не получилось показать экран. Это на моей стороне.\n\nОткрой раздел заново и проверь состояние перед повтором действия.",
      exitToMeetups(),
      // Предыдущая попытка могла снять клавиатуру. Snapshot callback ещё
      // содержит её: правка того же кадра была бы ошибочно пропущена.
      "new",
    );
  } catch (replyCause) {
    if (outcome.result === "error") {
      return {
        ...outcome,
        reply_error: [outcome.reply_error, errorText(replyCause)]
          .filter(Boolean)
          .join("; "),
      };
    }
  }
  return outcome;
}

// Отказ самого ответа человеку нельзя терять: раньше outcome присваивался до
// await, поэтому catch видел его непустым и 403 от Bot API не попадал ни в
// запись границы, ни в bot.catch.
async function replyFailClosed(
  ctx: UpdateContext,
  outcome: BoundaryOutcome,
): Promise<BoundaryOutcome> {
  try {
    await showRefusal(ctx, unavailableText, exitToMeetups());
    return outcome;
  } catch (cause) {
    return await replyScreenFailure({
      ctx,
      cause,
      previous: outcome,
      useCase: outcome.use_case,
    });
  }
}

// Некоторые вопросы и подтверждения ещё идут прямо через Context. Ошибки
// доставки от grammY ловим и для них, не принимая отказ ack за отказ экрана.
function isScreenDeliveryFailure(cause: unknown): boolean {
  return (
    cause instanceof ScreenDeliveryError ||
    cause instanceof HttpError ||
    (cause instanceof GrammyError && /^(send|editMessage)/.test(cause.method))
  );
}

function unexpectedOutcome(
  cause: unknown,
  fallback?: unknown,
  useCase?: ProductUseCase,
  meetupId?: string,
  identityId?: string,
): BoundaryOutcome {
  const outcome: BoundaryOutcome = {
    level: "error",
    message: "update handler failed",
    result: "error",
    error_category: "unexpected",
    error: errorText(cause),
  };
  if (useCase !== undefined) {
    outcome.use_case = useCase;
  }
  if (meetupId !== undefined) {
    outcome.meetup_id = meetupId;
  }
  if (identityId !== undefined) {
    outcome.identity_id = identityId;
  }
  const stack = errorStack(cause) ?? errorStack(fallback);
  if (stack !== undefined) {
    outcome.stack = stack;
  }
  return outcome;
}

function writeBoundary(
  logger: Logger,
  ctx: UpdateContext,
  outcome: BoundaryOutcome,
): void {
  const fields: LogFields = {
    operation: boundaryOperation(ctx),
    result: outcome.result,
  };
  if (ctx.requestId !== undefined && ctx.requestId !== "") {
    fields.request_id = ctx.requestId;
  }
  if (outcome.identity_id !== undefined) {
    fields.identity_id = outcome.identity_id;
  }
  if (ctx.startedAt !== undefined) {
    fields.duration_us = elapsedUs(ctx.startedAt);
  }
  if (outcome.use_case !== undefined) {
    fields.use_case = outcome.use_case;
  }
  if (outcome.meetup_id !== undefined) {
    fields.meetup_id = outcome.meetup_id;
  }
  if (ctx.postersRejected !== undefined) {
    fields.posters_error = ctx.postersRejected;
  }
  if (outcome.result === "ok" && outcome.message_kind !== undefined) {
    fields.message_kind = outcome.message_kind;
  }
  if (outcome.result === "error") {
    countFailure(outcome.error_category);
    markUpdateFailed(ctx.updateSpan, outcome.error_category);
    fields.error_category = outcome.error_category;
    fields.error = outcome.error;
    if (outcome.stack !== undefined) {
      fields.stack = outcome.stack;
    }
    if (outcome.grpc_code !== undefined) {
      fields.grpc_code = outcome.grpc_code;
    }
    if (outcome.reply_error !== undefined) {
      fields.reply_error = outcome.reply_error;
    }
  }
  // Отказ ответа на нажатие действие не отменяет, но в записи остаётся: без
  // него «кнопка крутилась до лимита» не отличить от обычного успеха.
  const answerError = ctx.waiting?.answerError;
  if (answerError !== undefined && fields.reply_error === undefined) {
    fields.reply_error = answerError;
  }
  logger[outcome.level](outcome.message, fields);
}

function boundaryOperation(ctx: UpdateContext): "message" | "callback_query" {
  return ctx.update.callback_query === undefined ? "message" : "callback_query";
}

// Код gRPC — в том же виде, что у отказа Identity (`InvalidArgument`), а текст
// сервиса — в `error`: здесь его единственное место (PER-397).
function rejectionFields(cause: unknown): {
  error: string;
  grpc_code?: string;
} {
  return cause instanceof ConnectError
    ? { error: cause.rawMessage, grpc_code: Code[cause.code] }
    : { error: errorText(cause) };
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function errorStack(cause: unknown): string | undefined {
  if (
    cause instanceof Error &&
    cause.stack !== undefined &&
    cause.stack !== ""
  ) {
    return cause.stack;
  }
  return undefined;
}

function elapsedUs(started: bigint): number {
  return Number((process.hrtime.bigint() - started) / 1000n);
}
