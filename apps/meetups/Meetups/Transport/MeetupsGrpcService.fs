namespace Meetups.Transport

open Grpc.Core
open Meetups.Observability
open Meetups.Slices
open Meetups.V1

/// Цепочка входящего вызова для вопроса к Identity: заголовки, срок и отмена.
/// Сборка зависимостей, а не решение, поэтому живёт рядом с диспетчером, а не в срезе.
module private Chain =
    let forwarded (context: ServerCallContext) : CheckMeetupAuthority.Forwarded =
        {
            RequestId = IncomingMetadata.requestId context
            UseCase = IncomingMetadata.useCase context
            Deadline = context.Deadline
            Cancellation = context.CancellationToken
        }

/// Транспортная граница всех тридцати операций контракта.
///
/// ASP.NET Core требует один класс-наследник сгенерированной базы со всеми
/// операциями сервиса сразу, поэтому разложить его по срезам нельзя: это
/// свойство gRPC, а не выбор раскладки. Класс остаётся диспетчером — тело
/// сценария живёт в срезе, а не здесь.
///
/// Форма метода: собрать зависимости своего среза, отдать их его же границе.
/// Разбор запроса, решение и отображение отказа в код принадлежат срезу; общий
/// mapError на сервис запрещён нормативом. Ветвление по содержимому запроса,
/// проверка инвариантов и вызов инфраструктуры в этом файле означают, что граница
/// поехала.
///
/// ServerCallContext глубже диспетчера не проходит: наружу из него берутся только
/// RequestServices и значения сквозных заголовков, и срез о существовании контекста
/// не знает. `request_id` команде нужен для строки журнала (PER-227), и передаётся он
/// значением в composition root среза — видимой зависимостью, а не состоянием запроса.
///
type MeetupsGrpcService() =
    inherit MeetupsService.MeetupsServiceBase()

    override _.CreateMeetupDraft(request: CreateMeetupDraftRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        CreateMeetupDraft.Api.handle
            (CreateMeetupDraft.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.ChangeMeetupAttributes(request: ChangeMeetupAttributesRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        ChangeMeetupAttributes.Api.handle
            (ChangeMeetupAttributes.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.SetMeetupSchedule(request: SetMeetupScheduleRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        SetMeetupSchedule.Api.handle
            (SetMeetupSchedule.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.PublishMeetup(request: PublishMeetupRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        PublishMeetup.Api.handle
            (PublishMeetup.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.ScheduleMeetupPublication(request: ScheduleMeetupPublicationRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        ScheduleMeetupPublication.Api.handle
            (ScheduleMeetupPublication.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.CancelMeetupPublication(request: CancelMeetupPublicationRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        CancelMeetupPublication.Api.handle
            (CancelMeetupPublication.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.UnpublishMeetup(request: UnpublishMeetupRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        UnpublishMeetup.Api.handle
            (UnpublishMeetup.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.CancelMeetup(request: CancelMeetupRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        CancelMeetup.Api.handle
            (CancelMeetup.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.AttachMaterial(request: AttachMaterialRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        AttachMaterial.Api.handle
            (AttachMaterial.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.ReorderMaterials(request: ReorderMaterialsRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        ReorderMaterials.Api.handle
            (ReorderMaterials.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.RemoveMaterial(request: RemoveMaterialRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        RemoveMaterial.Api.handle
            (RemoveMaterial.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.MarkMeetupHeld(request: MarkMeetupHeldRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        MarkMeetupHeld.Api.handle
            (MarkMeetupHeld.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.AppointMeetupOrganizer(request: AppointMeetupOrganizerRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        // Право назначаемого Meetups спрашивает у Identity в той же цепочке вызова:
        // заголовки, срок и отмена входящего вызова ограничивают и этот вопрос.
        AppointMeetupOrganizer.Api.handle
            (AppointMeetupOrganizer.Composition.buildDeps
                services
                (IncomingMetadata.requestId context)
                (Chain.forwarded context))
            request

    override _.DismissMeetupOrganizer(request: DismissMeetupOrganizerRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        DismissMeetupOrganizer.Api.handle
            (DismissMeetupOrganizer.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.LeaveMeetupOrganizers(request: LeaveMeetupOrganizersRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        LeaveMeetupOrganizers.Api.handle
            (LeaveMeetupOrganizers.Composition.buildDeps services (IncomingMetadata.requestId context))
            request

    override _.GetMeetup(request: GetMeetupRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices
        GetMeetup.Api.handle (GetMeetup.Composition.buildRead services) request

    override _.ListVisibleMeetups(request: ListVisibleMeetupsRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices
        ListVisibleMeetups.Api.handle (ListVisibleMeetups.Composition.buildDeps services) request

    override _.ListArchivedMeetups(request: ListArchivedMeetupsRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices
        ListArchivedMeetups.Api.handle (ListArchivedMeetups.Composition.buildDeps services) request

    override _.ListMeetupStates(request: ListMeetupStatesRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices
        ListMeetupStates.Api.handle (ListMeetupStates.Composition.buildRead services) request

    override _.CheckMeetupAuthority(request: CheckMeetupAuthorityRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        CheckMeetupAuthority.Api.handle
            (CheckMeetupAuthority.Composition.buildDeps services (Chain.forwarded context))
            request

    override _.GetMeetupStanding(request: GetMeetupStandingRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices
        GetMeetupStanding.Api.handle (GetMeetupStanding.Composition.buildLoad services) request

    override _.ConfirmMeetupContact(request: ConfirmMeetupContactRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        // Права смотрящего Meetups спрашивает у Identity в той же цепочке вызова,
        // как у CheckMeetupAuthority: срок и отмена входящего вызова ограничивают и их.
        ConfirmMeetupContact.Api.handle
            (ConfirmMeetupContact.Composition.buildDeps services (Chain.forwarded context))
            request

    override _.GetMeetupAttendees(request: GetMeetupAttendeesRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices
        GetMeetupAttendees.Api.handle (GetMeetupAttendees.Composition.buildDeps services) request

    override _.AddMeetupAttendee(request: AddMeetupAttendeeRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices
        AddMeetupAttendee.Api.handle (AddMeetupAttendee.Composition.buildDeps services) request

    override _.RemoveMeetupAttendee(request: RemoveMeetupAttendeeRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices
        RemoveMeetupAttendee.Api.handle (RemoveMeetupAttendee.Composition.buildDeps services) request

    override _.DeclineOwnAttendance(request: DeclineOwnAttendanceRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices
        DeclineOwnAttendance.Api.handle (DeclineOwnAttendance.Composition.buildDeps services) request

    override _.ReturnOwnAttendance(request: ReturnOwnAttendanceRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices
        ReturnOwnAttendance.Api.handle (ReturnOwnAttendance.Composition.buildDeps services) request

    override _.ClaimPendingAttendance(request: ClaimPendingAttendanceRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices
        ClaimPendingAttendance.Api.handle (ClaimPendingAttendance.Composition.buildDeps services) request

    override _.AcknowledgeClaimedAttendance(request: AcknowledgeClaimedAttendanceRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices
        AcknowledgeClaimedAttendance.Api.handle (AcknowledgeClaimedAttendance.Composition.buildDeps services) request

    override _.ConfirmMeetupAttendees(request: ConfirmMeetupAttendeesRequest, context: ServerCallContext) =
        let services = context.GetHttpContext().RequestServices

        ConfirmMeetupAttendees.Api.handle
            (ConfirmMeetupAttendees.Composition.buildDeps services (Chain.forwarded context))
            request
