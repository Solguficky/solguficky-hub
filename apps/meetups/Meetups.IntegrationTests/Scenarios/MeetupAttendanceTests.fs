namespace Meetups.IntegrationTests.Scenarios

open System
open Grpc.Core
open Meetups.Domain
open Meetups.IntegrationTests.Infrastructure
open Meetups.Slices
open Meetups.V1
open Swensen.Unquote
open Xunit

/// Состав пришедших на сходку, «Я не был», автопривязка по нику, батч-подтверждение
/// для Identity и стирание субъекта по RFC-009 через настоящие gRPC и PostgreSQL (ADR-088).
type MeetupAttendanceTests() =

    let authorId = "0199c0de-0000-7000-8000-000000000101"
    let adminId = "0199c0de-0000-7000-8000-000000000102"
    let memberAId = "0199c0de-0000-7000-8000-000000000103"
    let memberBId = "0199c0de-0000-7000-8000-000000000104"
    let strangerId = "0199c0de-0000-7000-8000-000000000105"

    let viewer (id: string) (rights: Identity.V1.AccessRight list) =
        let value = Viewer(IdentityId = id)

        for right in rights do
            value.Rights.Add right

        value

    let organizer id =
        viewer
            id
            [
                Identity.V1.AccessRight.AccessHub
                Identity.V1.AccessRight.OrganizeMeetups
            ]

    let administrator () =
        viewer
            adminId
            [
                Identity.V1.AccessRight.AccessHub
                Identity.V1.AccessRight.ManageMeetups
            ]

    let hubMember id = viewer id [ Identity.V1.AccessRight.AccessHub ]

    let statusOf (action: unit -> unit) =
        try
            action ()
            None
        with :? RpcException as ex ->
            Some ex.Status

    let identityPort (admins: Set<string>) =
        let ask: CheckMeetupAuthority.AskRight =
            fun (PersonId person) right ->
                Threading.Tasks.Task.FromResult(
                    Ok(
                        right = ManageMeetups
                        && admins.Contains(person.ToString "D")
                    )
                )

        fun (services: Microsoft.Extensions.DependencyInjection.IServiceCollection) ->
            Microsoft.Extensions.DependencyInjection.ServiceCollectionServiceExtensions.AddSingleton<
                CheckMeetupAuthority.Port
             >(
                services,
                CheckMeetupAuthority.Port.Connected(fun _ -> ask)
            )
            |> ignore

    let createTitled (client: MeetupsService.MeetupsServiceClient) (who: Viewer) =
        let id = (Guid.CreateVersion7()).ToString "D"

        let draft =
            client.CreateMeetupDraft(CreateMeetupDraftRequest(Viewer = who, Id = id))

        let titled =
            client.ChangeMeetupAttributes(
                ChangeMeetupAttributesRequest(
                    Viewer = who,
                    Id = id,
                    ExpectedVersion = draft.Version,
                    Title = "Сходка с составом"
                )
            )

        id, titled

    let publish (client: MeetupsService.MeetupsServiceClient) (who: Viewer) (id: string) (version: int64) =
        client.PublishMeetup(PublishMeetupRequest(Viewer = who, Id = id, ExpectedVersion = version))

    let markHeld (client: MeetupsService.MeetupsServiceClient) (who: Viewer) (id: string) (version: int64) =
        client.MarkMeetupHeld(MarkMeetupHeldRequest(Viewer = who, Id = id, ExpectedVersion = version))

    let cancel (client: MeetupsService.MeetupsServiceClient) (who: Viewer) (id: string) (version: int64) =
        client.CancelMeetup(CancelMeetupRequest(Viewer = who, Id = id, ExpectedVersion = version))

    /// Общая подготовка сценариев стирания субъекта: две опубликованные сходки с
    /// привязанной строкой, непривязанной строкой субъекта, чужими строками с
    /// `added_by = subject` и отметкой «Я не был».
    let seedErasureScenario (bot: MeetupsService.MeetupsServiceClient) (subjectNick: string) (keepNick: string) =
        let author = organizer authorId
        let subjectViewer = organizer memberAId
        let admin = administrator ()

        let boundMeetupId, boundTitled = createTitled bot author

        publish bot author boundMeetupId boundTitled.Version
        |> ignore

        let ownedMeetupId, ownedTitled = createTitled bot subjectViewer

        publish bot subjectViewer ownedMeetupId ownedTitled.Version
        |> ignore

        bot.AddMeetupAttendee(
            AddMeetupAttendeeRequest(Viewer = author, MeetupId = boundMeetupId, IdentityId = memberAId)
        )
        |> ignore

        bot.AddMeetupAttendee(
            AddMeetupAttendeeRequest(Viewer = subjectViewer, MeetupId = ownedMeetupId, IdentityId = memberBId)
        )
        |> ignore

        bot.AddMeetupAttendee(
            AddMeetupAttendeeRequest(Viewer = subjectViewer, MeetupId = ownedMeetupId, NormalizedUsername = subjectNick)
        )
        |> ignore

        bot.AddMeetupAttendee(
            AddMeetupAttendeeRequest(Viewer = subjectViewer, MeetupId = ownedMeetupId, NormalizedUsername = keepNick)
        )
        |> ignore

        bot.AddMeetupAttendee(
            AddMeetupAttendeeRequest(Viewer = admin, MeetupId = ownedMeetupId, IdentityId = memberAId)
        )
        |> ignore

        bot.DeclineOwnAttendance(DeclineOwnAttendanceRequest(Viewer = subjectViewer, MeetupId = ownedMeetupId))
        |> ignore

        boundMeetupId, ownedMeetupId

    [<Fact>]
    member _.``When leaders edit attendance on Planned Held and Cancelled meetups expect rules and stranger refusal``
        ()
        =
        use live = new LiveMeetupsHost(identityPort (set [ adminId ]))
        let bot = AuthenticatedClient.bot live.Channel
        let author = organizer authorId
        let admin = administrator ()
        let outsider = organizer strangerId

        let plannedId, _ = createTitled bot author
        let heldId, heldTitled = createTitled bot author
        let held = markHeld bot author heldId heldTitled.Version
        let cancelledId, cancelledTitled = createTitled bot author
        let eventsBefore = AttendanceReader.eventCount live.ConnectionString

        // Организатор добавляет непривязанного и привязанного на Planned; очистка дубля.
        let addedUnbound =
            bot.AddMeetupAttendee(
                AddMeetupAttendeeRequest(Viewer = author, MeetupId = plannedId, NormalizedUsername = "alice_old")
            )

        let addedBoundWithCleanup =
            bot.AddMeetupAttendee(
                AddMeetupAttendeeRequest(
                    Viewer = author,
                    MeetupId = plannedId,
                    IdentityId = memberAId,
                    CurrentNormalizedUsername = "alice_old"
                )
            )

        // Повтор привязанной строки идемпотентен и тоже очищает переданный дубль.
        bot.AddMeetupAttendee(
            AddMeetupAttendeeRequest(Viewer = admin, MeetupId = plannedId, NormalizedUsername = "alice_dup")
        )
        |> ignore

        let repeatWithCleanup =
            bot.AddMeetupAttendee(
                AddMeetupAttendeeRequest(
                    Viewer = admin,
                    MeetupId = plannedId,
                    IdentityId = memberAId,
                    CurrentNormalizedUsername = "alice_dup"
                )
            )

        // Администратор и организатор правят Held.
        let heldAdded =
            bot.AddMeetupAttendee(AddMeetupAttendeeRequest(Viewer = admin, MeetupId = heldId, IdentityId = memberAId))

        // Перед отменой вписываем человека, затем отменяем сходку: добавление закрыто, удаление открыто.
        bot.AddMeetupAttendee(AddMeetupAttendeeRequest(Viewer = author, MeetupId = cancelledId, IdentityId = memberAId))
        |> ignore

        cancel bot author cancelledId cancelledTitled.Version
        |> ignore

        let addOnCancelled =
            statusOf (fun () ->
                bot.AddMeetupAttendee(
                    AddMeetupAttendeeRequest(Viewer = admin, MeetupId = cancelledId, IdentityId = memberBId)
                )
                |> ignore
            )

        let repeatOnCancelled =
            statusOf (fun () ->
                bot.AddMeetupAttendee(
                    AddMeetupAttendeeRequest(Viewer = admin, MeetupId = cancelledId, IdentityId = memberAId)
                )
                |> ignore
            )

        let removedOnCancelled =
            bot.RemoveMeetupAttendee(
                RemoveMeetupAttendeeRequest(Viewer = author, MeetupId = cancelledId, IdentityId = memberAId)
            )

        // Посторонний получает одинаковый PERMISSION_DENIED на чужой и отсутствующей сходке.
        let missingId = (Guid.CreateVersion7()).ToString "D"

        let foreignAdd =
            statusOf (fun () ->
                bot.AddMeetupAttendee(
                    AddMeetupAttendeeRequest(Viewer = outsider, MeetupId = plannedId, IdentityId = memberBId)
                )
                |> ignore
            )

        let missingAdd =
            statusOf (fun () ->
                bot.AddMeetupAttendee(
                    AddMeetupAttendeeRequest(Viewer = outsider, MeetupId = missingId, IdentityId = memberBId)
                )
                |> ignore
            )

        let adminMissingAdd =
            statusOf (fun () ->
                bot.AddMeetupAttendee(
                    AddMeetupAttendeeRequest(Viewer = admin, MeetupId = missingId, IdentityId = memberBId)
                )
                |> ignore
            )

        // Ни одно изменение состава не пишет в meetup_events (после отмены выше добавилось ровно 1 событие Cancel).
        let eventsAfter = AttendanceReader.eventCount live.ConnectionString

        test
            <@
                List.ofSeq addedUnbound.NormalizedUsernames = [ "alice_old" ]
                && List.ofSeq addedBoundWithCleanup.IdentityIds = [ memberAId ]
                && addedBoundWithCleanup.NormalizedUsernames.Count = 0
                && List.ofSeq repeatWithCleanup.IdentityIds = [ memberAId ]
                && repeatWithCleanup.NormalizedUsernames.Count = 0
                && held.Lifecycle = MeetupLifecycle.Held
                && List.ofSeq heldAdded.IdentityIds = [ memberAId ]
                && (addOnCancelled |> Option.map _.StatusCode) = Some StatusCode.FailedPrecondition
                && (repeatOnCancelled |> Option.map _.StatusCode) = Some StatusCode.FailedPrecondition
                && removedOnCancelled.IdentityIds.Count = 0
                && foreignAdd = missingAdd
                && (foreignAdd |> Option.map _.StatusCode) = Some StatusCode.PermissionDenied
                && (adminMissingAdd |> Option.map _.StatusCode) = Some StatusCode.NotFound
                && eventsAfter = eventsBefore + 1L
            @>

    [<Fact>]
    member _.``When a member declines attendance expect re-add blocked self-return allowed and stranger spoofing blocked``
        ()
        =
        use live = new LiveMeetupsHost(identityPort (set [ adminId ]))
        let bot = AuthenticatedClient.bot live.Channel
        let author = organizer authorId
        let admin = administrator ()
        let memberA = hubMember memberAId
        let stranger = hubMember strangerId

        let meetupId, titled = createTitled bot author
        let published = publish bot author meetupId titled.Version

        bot.AddMeetupAttendee(AddMeetupAttendeeRequest(Viewer = author, MeetupId = meetupId, IdentityId = memberAId))
        |> ignore

        // Участник жмёт «Я не был»; повтор идемпотентен.
        let declined =
            bot.DeclineOwnAttendance(DeclineOwnAttendanceRequest(Viewer = memberA, MeetupId = meetupId))

        let declinedAgain =
            bot.DeclineOwnAttendance(DeclineOwnAttendanceRequest(Viewer = memberA, MeetupId = meetupId))

        // Ни организатор, ни администратор не могут снова вписать человека поверх отметки «Я не был».
        let organizerReAdd =
            statusOf (fun () ->
                bot.AddMeetupAttendee(
                    AddMeetupAttendeeRequest(Viewer = author, MeetupId = meetupId, IdentityId = memberAId)
                )
                |> ignore
            )

        let adminReAdd =
            statusOf (fun () ->
                bot.AddMeetupAttendee(
                    AddMeetupAttendeeRequest(Viewer = admin, MeetupId = meetupId, IdentityId = memberAId)
                )
                |> ignore
            )

        // Посторонний без строки в составе получает FAILED_PRECONDITION и не может вернуться через «Я не был» → «Вернуться».
        let strangerDecline =
            statusOf (fun () ->
                bot.DeclineOwnAttendance(DeclineOwnAttendanceRequest(Viewer = stranger, MeetupId = meetupId))
                |> ignore
            )

        let strangerReturn =
            statusOf (fun () ->
                bot.ReturnOwnAttendance(ReturnOwnAttendanceRequest(Viewer = stranger, MeetupId = meetupId))
                |> ignore
            )

        // Сам участник возвращает себя; повтор возврата идемпотентен.
        let returned =
            bot.ReturnOwnAttendance(ReturnOwnAttendanceRequest(Viewer = memberA, MeetupId = meetupId))

        let returnedAgain =
            bot.ReturnOwnAttendance(ReturnOwnAttendanceRequest(Viewer = memberA, MeetupId = meetupId))

        // На отменённой сходке «Я не был» работает, а возврат поверх отметки закрыт.
        cancel bot author meetupId published.Version
        |> ignore

        let declinedOnCancelled =
            bot.DeclineOwnAttendance(DeclineOwnAttendanceRequest(Viewer = memberA, MeetupId = meetupId))

        let returnOnCancelled =
            statusOf (fun () ->
                bot.ReturnOwnAttendance(ReturnOwnAttendanceRequest(Viewer = memberA, MeetupId = meetupId))
                |> ignore
            )

        test
            <@
                declined.ViewerState = MeetupAttendanceViewerState.Declined
                && declined.IdentityIds.Count = 0
                && declinedAgain.ViewerState = MeetupAttendanceViewerState.Declined
                && (organizerReAdd |> Option.map _.StatusCode) = Some StatusCode.FailedPrecondition
                && (adminReAdd |> Option.map _.StatusCode) = Some StatusCode.FailedPrecondition
                && (strangerDecline |> Option.map _.StatusCode) = Some StatusCode.FailedPrecondition
                && (strangerReturn |> Option.map _.StatusCode) = Some StatusCode.FailedPrecondition
                && returned.ViewerState = MeetupAttendanceViewerState.Attending
                && List.ofSeq returned.IdentityIds = [ memberAId ]
                && returnedAgain.ViewerState = MeetupAttendanceViewerState.Attending
                && declinedOnCancelled.ViewerState = MeetupAttendanceViewerState.Declined
                && (returnOnCancelled |> Option.map _.StatusCode) = Some StatusCode.FailedPrecondition
            @>

    [<Fact>]
    member _.``When ClaimPendingAttendance and AcknowledgeClaimedAttendance run expect filtering token rotation and cleanup``
        ()
        =
        use live = new LiveMeetupsHost(identityPort (set [ adminId ]))
        let bot = AuthenticatedClient.bot live.Channel
        let author = organizer authorId
        let memberA = hubMember memberAId

        // 1. Видимая Planned — должна привязаться.
        let visibleId, visibleTitled = createTitled bot author
        let visiblePub = publish bot author visibleId visibleTitled.Version

        bot.AddMeetupAttendee(
            AddMeetupAttendeeRequest(Viewer = author, MeetupId = visibleId, NormalizedUsername = "alice_tg")
        )
        |> ignore

        // 2. Скрытая сходка — пропускается при привязке.
        let hiddenId, _ = createTitled bot author

        bot.AddMeetupAttendee(
            AddMeetupAttendeeRequest(Viewer = author, MeetupId = hiddenId, NormalizedUsername = "alice_tg")
        )
        |> ignore

        // 3. Видимая Cancelled — пропускается при привязке.
        let cancelledId, cancelledTitled = createTitled bot author
        let cancelledPub = publish bot author cancelledId cancelledTitled.Version

        bot.AddMeetupAttendee(
            AddMeetupAttendeeRequest(Viewer = author, MeetupId = cancelledId, NormalizedUsername = "alice_tg")
        )
        |> ignore

        cancel bot author cancelledId cancelledPub.Version
        |> ignore

        // 4. Видимая с уже стоящей отметкой «Я не был» — дубль удаляется, человек не возвращается.
        let declinedMeetupId, declinedTitled = createTitled bot author

        publish bot author declinedMeetupId declinedTitled.Version
        |> ignore

        bot.AddMeetupAttendee(
            AddMeetupAttendeeRequest(Viewer = author, MeetupId = declinedMeetupId, IdentityId = memberAId)
        )
        |> ignore

        bot.DeclineOwnAttendance(DeclineOwnAttendanceRequest(Viewer = memberA, MeetupId = declinedMeetupId))
        |> ignore

        bot.AddMeetupAttendee(
            AddMeetupAttendeeRequest(Viewer = author, MeetupId = declinedMeetupId, NormalizedUsername = "alice_tg")
        )
        |> ignore

        // Первый вход с ником: привязывается только visibleId; дубль на declinedMeetupId очищается.
        let firstClaim =
            bot.ClaimPendingAttendance(ClaimPendingAttendanceRequest(Viewer = memberA, NormalizedUsername = "alice_tg"))

        // Повторный вход даже с пустым ником отдаёт ту же неподтверждённую привязку.
        let repeatClaim =
            bot.ClaimPendingAttendance(ClaimPendingAttendanceRequest(Viewer = memberA, NormalizedUsername = ""))

        let firstToken = firstClaim.Claims[0].ClaimToken

        // Скрытая и отменённая сходки сохранили непривязанную строку; на declinedMeetupId дубль удалён и статус остался DECLINED.
        let hiddenAttendees =
            bot.GetMeetupAttendees(GetMeetupAttendeesRequest(Viewer = author, MeetupId = hiddenId))

        let cancelledAttendees =
            bot.GetMeetupAttendees(GetMeetupAttendeesRequest(Viewer = author, MeetupId = cancelledId))

        let declinedAttendees =
            bot.GetMeetupAttendees(GetMeetupAttendeesRequest(Viewer = memberA, MeetupId = declinedMeetupId))

        // Снимаем привязанную строку, снова добавляем по нику и привязываем повторно — должен родиться НОВЫЙ claim_token.
        bot.RemoveMeetupAttendee(
            RemoveMeetupAttendeeRequest(Viewer = author, MeetupId = visibleId, IdentityId = memberAId)
        )
        |> ignore

        bot.AddMeetupAttendee(
            AddMeetupAttendeeRequest(Viewer = author, MeetupId = visibleId, NormalizedUsername = "alice_tg")
        )
        |> ignore

        let secondClaim =
            bot.ClaimPendingAttendance(ClaimPendingAttendanceRequest(Viewer = memberA, NormalizedUsername = "alice_tg"))

        let secondToken = secondClaim.Claims[0].ClaimToken

        // Устаревший токен игнорируется и не гасит новую привязку.
        let staleAckReq = AcknowledgeClaimedAttendanceRequest(Viewer = memberA)
        staleAckReq.Claims.Add(PendingAttendanceClaim(MeetupId = visibleId, ClaimToken = firstToken))

        bot.AcknowledgeClaimedAttendance staleAckReq
        |> ignore

        let stillPending =
            bot.ClaimPendingAttendance(ClaimPendingAttendanceRequest(Viewer = memberA, NormalizedUsername = ""))

        // Снимаем сходку с публикации — AcknowledgeClaimedAttendance всё равно гасит привязку с верным токеном.
        let unpublished =
            bot.UnpublishMeetup(
                UnpublishMeetupRequest(Viewer = author, Id = visibleId, ExpectedVersion = visiblePub.Version)
            )

        let validAckReq = AcknowledgeClaimedAttendanceRequest(Viewer = memberA)
        validAckReq.Claims.Add(PendingAttendanceClaim(MeetupId = visibleId, ClaimToken = secondToken))

        bot.AcknowledgeClaimedAttendance validAckReq
        |> ignore

        // Возвращаем сходку в видимые — привязка уже погашена и больше не возвращается.
        bot.PublishMeetup(PublishMeetupRequest(Viewer = author, Id = visibleId, ExpectedVersion = unpublished.Version))
        |> ignore

        let afterAck =
            bot.ClaimPendingAttendance(ClaimPendingAttendanceRequest(Viewer = memberA, NormalizedUsername = ""))

        test
            <@
                firstClaim.Claims.Count = 1
                && firstClaim.Claims[0].MeetupId = visibleId
                && repeatClaim.Claims.Count = 1
                && repeatClaim.Claims[0].ClaimToken = firstToken
                && List.ofSeq hiddenAttendees.NormalizedUsernames = [ "alice_tg" ]
                && hiddenAttendees.IdentityIds.Count = 0
                && List.ofSeq cancelledAttendees.NormalizedUsernames = [ "alice_tg" ]
                && cancelledAttendees.IdentityIds.Count = 0
                && declinedAttendees.NormalizedUsernames.Count = 0
                && declinedAttendees.ViewerState = MeetupAttendanceViewerState.Declined
                && secondClaim.Claims.Count = 1
                && secondToken <> firstToken
                && stillPending.Claims.Count = 1
                && stillPending.Claims[0].ClaimToken = secondToken
                && afterAck.Claims.Count = 0
            @>

    [<Fact>]
    member _.``When Identity calls ConfirmMeetupAttendees expect confirmed subset and hidden meetup protection``() =
        use live = new LiveMeetupsHost(identityPort (set [ adminId ]))
        let bot = AuthenticatedClient.bot live.Channel
        let identity = AuthenticatedClient.identity live.Channel
        let author = organizer authorId

        let hiddenId, _ = createTitled bot author
        let visibleId, visibleTitled = createTitled bot author

        publish bot author visibleId visibleTitled.Version
        |> ignore

        bot.AddMeetupAttendee(AddMeetupAttendeeRequest(Viewer = author, MeetupId = hiddenId, IdentityId = memberAId))
        |> ignore

        bot.AddMeetupAttendee(AddMeetupAttendeeRequest(Viewer = author, MeetupId = visibleId, IdentityId = memberAId))
        |> ignore

        let confirm (meetupId: string) (viewerId: string) (ids: string list) =
            let req =
                ConfirmMeetupAttendeesRequest(MeetupId = meetupId, ViewerIdentityId = viewerId)

            for id in ids do
                req.IdentityIds.Add id

            identity.ConfirmMeetupAttendees req

        // Видимая сходка: подтверждается только memberAId, memberBId отбрасывается без раскрытия.
        let visibleRes = confirm visibleId strangerId [ memberAId; memberBId; memberAId ]
        let emptyRes = confirm visibleId strangerId []

        // Скрытая сходка: автор и администратор видят, посторонний получает тот же NOT_FOUND, что и для отсутствующей.
        let authorHiddenRes = confirm hiddenId authorId [ memberAId; memberBId ]
        let adminHiddenRes = confirm hiddenId adminId [ memberAId; memberBId ]

        let missingId = (Guid.CreateVersion7()).ToString "D"

        let strangerHidden =
            statusOf (fun () ->
                confirm hiddenId strangerId [ memberAId ]
                |> ignore
            )

        let strangerMissing =
            statusOf (fun () ->
                confirm missingId strangerId [ memberAId ]
                |> ignore
            )

        let adminMissing =
            statusOf (fun () -> confirm missingId adminId [ memberAId ] |> ignore)

        test
            <@
                List.ofSeq visibleRes.IdentityIds = [ memberAId ]
                && emptyRes.IdentityIds.Count = 0
                && List.ofSeq authorHiddenRes.IdentityIds = [ memberAId ]
                && List.ofSeq adminHiddenRes.IdentityIds = [ memberAId ]
                && strangerHidden = strangerMissing
                && (strangerHidden |> Option.map _.StatusCode) = Some StatusCode.NotFound
                && (adminMissing |> Option.map _.StatusCode) = Some StatusCode.NotFound
            @>

    [<Fact>]
    member _.``When subject erasure runs via slice expect attendance and declines cleared without touching meetup_events``
        ()
        =
        use live = new LiveMeetupsHost(identityPort (set [ adminId ]))
        let bot = AuthenticatedClient.bot live.Channel

        let boundMeetupId, ownedMeetupId =
            seedErasureScenario bot "subject_old" "other_guest"

        let eventsBefore = AttendanceReader.eventCount live.ConnectionString

        let oldNick =
            match NormalizedUsername.create "subject_old" with
            | Ok u -> u
            | Error _ -> failwith "unreachable"

        use dataSource = Meetups.Infrastructure.Db.source live.ConnectionString
        let deps = EraseSubjectAttendance.Composition.buildDeps dataSource

        let command: EraseSubjectAttendance.Command =
            {
                Subject = PersonId(Guid.Parse memberAId)
                Usernames = [ oldNick ]
            }

        let summary =
            EraseSubjectAttendance.execute deps command
            |> Async.AwaitTask
            |> Async.RunSynchronously

        let boundAfter =
            bot.GetMeetupAttendees(GetMeetupAttendeesRequest(Viewer = organizer authorId, MeetupId = boundMeetupId))

        let ownedAfter =
            bot.GetMeetupAttendees(GetMeetupAttendeesRequest(Viewer = organizer memberAId, MeetupId = ownedMeetupId))

        let remainingAddedBy =
            AttendanceReader.remainingAddedByCount live.ConnectionString memberAId

        let eventsAfter = AttendanceReader.eventCount live.ConnectionString

        test
            <@
                summary.BoundRowsDeleted = 1
                && summary.UnboundRowsDeleted = 1
                && summary.DeclinesDeleted = 1
                && summary.AddedByCleared = 2
                && boundAfter.IdentityIds.Count = 0
                && List.ofSeq ownedAfter.IdentityIds = [ memberBId ]
                && List.ofSeq ownedAfter.NormalizedUsernames = [ "other_guest" ]
                && ownedAfter.ViewerState = MeetupAttendanceViewerState.None
                && remainingAddedBy = 0L
                && eventsAfter = eventsBefore
            @>

    [<Fact>]
    member _.``When maintainer SQL erasure script runs expect identical RFC-009 erasure without touching meetup_events``
        ()
        =
        use live = new LiveMeetupsHost(identityPort (set [ adminId ]))
        let bot = AuthenticatedClient.bot live.Channel

        let boundMeetupId, ownedMeetupId =
            seedErasureScenario bot "subject_prev" "keep_guest"

        let eventsBefore = AttendanceReader.eventCount live.ConnectionString

        AttendanceReader.runMaintainerErasureSql live.ConnectionString memberAId "subject_prev"
        // Повторный запуск с пустым usernames_csv идемпотентен и не трогает чужие непривязанные строки.
        AttendanceReader.runMaintainerErasureSql live.ConnectionString memberAId ""

        let boundAfter =
            bot.GetMeetupAttendees(GetMeetupAttendeesRequest(Viewer = organizer authorId, MeetupId = boundMeetupId))

        let ownedAfter =
            bot.GetMeetupAttendees(GetMeetupAttendeesRequest(Viewer = organizer memberAId, MeetupId = ownedMeetupId))

        let remainingAddedBy =
            AttendanceReader.remainingAddedByCount live.ConnectionString memberAId

        let eventsAfter = AttendanceReader.eventCount live.ConnectionString

        test
            <@
                List.ofSeq ownedAfter.IdentityIds = [ memberBId ]
                && List.ofSeq ownedAfter.NormalizedUsernames = [ "keep_guest" ]
                && ownedAfter.ViewerState = MeetupAttendanceViewerState.None
                && boundAfter.IdentityIds.Count = 0
                && remainingAddedBy = 0L
                && eventsAfter = eventsBefore
            @>

    [<Fact>]
    member _.``When ReturnOwnAttendance races with RFC-009 erasure expect zero residual personal data``() =
        use live = new LiveMeetupsHost(identityPort (set [ adminId ]))
        let bot = AuthenticatedClient.bot live.Channel
        let meetupId, titled = createTitled bot (organizer authorId)

        publish bot (organizer authorId) meetupId titled.Version
        |> ignore

        use dataSource = Meetups.Infrastructure.Db.source live.ConnectionString
        let eraseDeps = EraseSubjectAttendance.Composition.buildDeps dataSource

        let mutable unexpectedError: exn option = None

        for i in 1..10 do
            bot.AddMeetupAttendee(
                AddMeetupAttendeeRequest(Viewer = organizer authorId, MeetupId = meetupId, IdentityId = memberAId)
            )
            |> ignore

            bot.DeclineOwnAttendance(DeclineOwnAttendanceRequest(Viewer = hubMember memberAId, MeetupId = meetupId))
            |> ignore

            let returnTask =
                System.Threading.Tasks.Task.Run(fun () ->
                    try
                        bot.ReturnOwnAttendance(
                            ReturnOwnAttendanceRequest(Viewer = hubMember memberAId, MeetupId = meetupId)
                        )
                        |> ignore
                    with :? RpcException as ex when ex.StatusCode = StatusCode.FailedPrecondition ->
                        ()
                )

            let eraseTask =
                System.Threading.Tasks.Task.Run(fun () ->
                    if i % 2 = 1 then
                        let command: EraseSubjectAttendance.Command =
                            {
                                Subject = PersonId(Guid.Parse memberAId)
                                Usernames = []
                            }

                        EraseSubjectAttendance.execute eraseDeps command
                        |> Async.AwaitTask
                        |> Async.RunSynchronously
                        |> ignore
                    else
                        AttendanceReader.runMaintainerErasureSql live.ConnectionString memberAId ""
                )

            try
                System.Threading.Tasks.Task.WaitAll([| returnTask; eraseTask |])
            with ex ->
                unexpectedError <- Some ex

            // Повторное стирание после гонки не должно находить «убежавших» строк:
            // если `Return` прошёл первым, `Erase` уже удалил его строку; если `Erase`
            // прошёл первым, `Return` не нашёл отметку отказа и вернул FailedPrecondition.
            let after =
                bot.GetMeetupAttendees(GetMeetupAttendeesRequest(Viewer = hubMember memberAId, MeetupId = meetupId))

            test
                <@
                    unexpectedError.IsNone
                    && not (Seq.contains memberAId after.IdentityIds)
                    && after.ViewerState = MeetupAttendanceViewerState.None
                @>

    [<Fact>]
    member _.``When bound add with cleanup races with unbound add and claim expect no deadlock``() =
        use live = new LiveMeetupsHost(identityPort (set [ adminId ]))
        let bot = AuthenticatedClient.bot live.Channel
        let meetupId, titled = createTitled bot (organizer authorId)

        publish bot (organizer authorId) meetupId titled.Version
        |> ignore

        for i in 1..10 do
            let nick = $"race_user_{i}"

            let boundAddTask =
                System.Threading.Tasks.Task.Run(fun () ->
                    bot.AddMeetupAttendee(
                        AddMeetupAttendeeRequest(
                            Viewer = organizer authorId,
                            MeetupId = meetupId,
                            IdentityId = memberAId,
                            CurrentNormalizedUsername = nick
                        )
                    )
                    |> ignore
                )

            let unboundAddTask =
                System.Threading.Tasks.Task.Run(fun () ->
                    bot.AddMeetupAttendee(
                        AddMeetupAttendeeRequest(
                            Viewer = organizer authorId,
                            MeetupId = meetupId,
                            NormalizedUsername = nick
                        )
                    )
                    |> ignore
                )

            let claimTask =
                System.Threading.Tasks.Task.Run(fun () ->
                    bot.ClaimPendingAttendance(
                        ClaimPendingAttendanceRequest(Viewer = hubMember memberAId, NormalizedUsername = nick)
                    )
                    |> ignore
                )

            System.Threading.Tasks.Task.WaitAll(
                [|
                    boundAddTask
                    unboundAddTask
                    claimTask
                |]
            )

            // Очищаем состав для следующей итерации.
            bot.RemoveMeetupAttendee(
                RemoveMeetupAttendeeRequest(Viewer = organizer authorId, MeetupId = meetupId, IdentityId = memberAId)
            )
            |> ignore

            bot.RemoveMeetupAttendee(
                RemoveMeetupAttendeeRequest(Viewer = organizer authorId, MeetupId = meetupId, NormalizedUsername = nick)
            )
            |> ignore

        let finalState =
            bot.GetMeetupAttendees(GetMeetupAttendeesRequest(Viewer = organizer authorId, MeetupId = meetupId))

        test
            <@
                finalState.IdentityIds.Count = 0
                && finalState.NormalizedUsernames.Count = 0
            @>
