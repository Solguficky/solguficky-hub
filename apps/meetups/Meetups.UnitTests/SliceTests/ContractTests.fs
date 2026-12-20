/// Разбор запроса и отрисовка снимка — единственное место, где сгенерированный
/// контракт встречается с доменом. Проверяется здесь, потому что дальше по границе
/// эти же случаи стоили бы поднятого хоста.
module Meetups.SliceTests.ContractTests

open System
open Meetups.Domain
open Meetups.Slices
open Meetups.TestData
open Swensen.Unquote
open Xunit

let private minute hours minutes =
    LocalTime.create (TimeOnly(hours, minutes))
    |> Result.defaultWith (fun _ -> failwith "the sample time must have minute precision")

let private canonical = "0199c0de-0000-7000-8000-0000000000f1"

let private viewerWith (rights: Identity.V1.AccessRight seq) =
    let viewer = Meetups.V1.Viewer(IdentityId = canonical)
    viewer.Rights.AddRange rights
    viewer

let private problem (result: Result<'a, Contract.InvalidRequest>) =
    match result with
    | Ok _ -> None
    | Error invalid -> Some invalid.Field

[<Fact>]
let ``Meetup id should be accepted in canonical form`` () =
    test <@ Contract.Inbound.meetupId canonical = Ok(MeetupId(Guid.Parse canonical)) @>

/// Канонический вид требует нижнего регистра, а TryParseExact "D" принимает и
/// верхний: без сравнения со своей формой запись прошла бы.
[<Fact>]
let ``Meetup id should be refused in upper case`` () =
    test <@ problem (Contract.Inbound.meetupId (canonical.ToUpperInvariant())) = Some "id" @>

[<Fact>]
let ``Meetup id should be refused without hyphens`` () =
    test <@ problem (Contract.Inbound.meetupId (canonical.Replace("-", ""))) = Some "id" @>

/// Домен обещает, что версию UUID проверяет граница (Domain/Ids.fs). Здесь это
/// обещание и исполняется.
[<Fact>]
let ``Meetup id should be refused when the UUID version is not seven`` () =
    test <@ problem (Contract.Inbound.meetupId "0199c0de-0000-4000-8000-0000000000f1") = Some "id" @>

[<Fact>]
let ``Meetup id should be refused when it is empty`` () = test <@ problem (Contract.Inbound.meetupId "") = Some "id" @>

[<Fact>]
let ``Viewer should be refused when the message is absent`` () =
    test <@ problem (Contract.Inbound.viewer null) = Some "viewer" @>

[<Fact>]
let ``Viewer should be refused when the identity is not a canonical UUIDv7`` () =
    test <@ problem (Contract.Inbound.viewer (Meetups.V1.Viewer())) = Some "viewer.identity_id" @>

[<Fact>]
let ``Viewer without rights should be an ordinary user`` () =
    let expected =
        {
            IdentityId = PersonId(Guid.Parse canonical)
            Rights = Set.empty
        }

    test <@ Contract.Inbound.viewer (viewerWith []) = Ok expected @>

[<Fact>]
let ``Viewer with the manage_meetups right should carry it into the domain`` () =
    let parsed =
        Contract.Inbound.viewer (
            viewerWith
                [
                    Identity.V1.AccessRight.ManageMeetups
                ]
        )

    test
        <@
            parsed
            |> Result.map (fun viewer -> Viewer.canManageMeetups viewer) = Ok true
        @>

[<Fact>]
let ``Viewer with every known right should carry all of them into the domain`` () =
    let rights =
        [
            Identity.V1.AccessRight.AccessHub
            Identity.V1.AccessRight.PlaceBids
            Identity.V1.AccessRight.ManageMembers
            Identity.V1.AccessRight.AdmitBidders
            Identity.V1.AccessRight.ManageMeetups
            Identity.V1.AccessRight.GrantAdmins
            Identity.V1.AccessRight.RunAuctions
            Identity.V1.AccessRight.OrganizeMeetups
        ]

    let parsed = Contract.Inbound.viewer (viewerWith rights)

    let carried = parsed |> Result.map (fun viewer -> viewer.Rights)

    test
        <@
            carried = Ok(
                Set.ofList
                    [
                        AccessHub
                        PlaceBids
                        ManageMembers
                        AdmitBidders
                        ManageMeetups
                        GrantAdmins
                        RunAuctions
                        OrganizeMeetups
                    ]
            )
        @>

/// Схема объявляет UNSPECIFIED значением «право неизвестно потребителю», поэтому
/// неизвестное значение отбрасывается, а не отвергается: отказ превратил бы
/// добавление права в Identity в отказ обслуживания у Meetups.
[<Fact>]
let ``Unknown right should be dropped instead of refusing the request`` () =
    let rights =
        [
            Identity.V1.AccessRight.Unspecified
            enum<Identity.V1.AccessRight> 99
            Identity.V1.AccessRight.ManageMeetups
        ]

    let parsed = Contract.Inbound.viewer (viewerWith rights)

    test <@ parsed |> Result.map (fun viewer -> viewer.Rights) = Ok(Set.singleton ManageMeetups) @>

[<Fact>]
let ``Unknown right alone should not grant anything`` () =
    let parsed =
        Contract.Inbound.viewer (viewerWith [ enum<Identity.V1.AccessRight> 99 ])

    test <@ parsed |> Result.map (fun viewer -> viewer.Rights) = Ok Set.empty @>

[<Fact>]
let ``Snapshot of a draft should leave the first publication mark unset`` () =
    let contract = Contract.Outbound.snapshot (Meetup.toSnapshot Sample.draft)

    test <@ not contract.HasFirstPublishedAt @>

/// Контракт требует RFC 3339 UTC: формат "o" у DateTimeOffset печатает смещение
/// +00:00, поэтому отметка снимается с UtcDateTime.
[<Fact>]
let ``Snapshot of a published meetup should carry the mark as RFC 3339 UTC`` () =
    let contract = Contract.Outbound.snapshot (Meetup.toSnapshot Sample.published)

    test
        <@
            contract.HasFirstPublishedAt
            && contract.FirstPublishedAt.EndsWith "Z"
        @>

    test <@ DateTimeOffset.Parse contract.FirstPublishedAt = Sample.fixedNow @>

[<Fact>]
let ``Snapshot of a meetup with a scheduled publication should carry the moment as RFC 3339 UTC`` () =
    // Момент уезжает мгновением: в каком поясе его показать, решает вызывающая
    // сторона, а состояние хранит однозначное время.
    let contract = Contract.Outbound.snapshot (Meetup.toSnapshot Sample.scheduled)

    test
        <@
            contract.HasScheduledPublishAt
            && contract.ScheduledPublishAt.EndsWith "Z"
        @>

    test <@ DateTimeOffset.Parse contract.ScheduledPublishAt = Sample.later @>

[<Fact>]
let ``Snapshot of a meetup without a scheduled publication should leave the moment unset`` () =
    let contract = Contract.Outbound.snapshot (Meetup.toSnapshot Sample.titled)

    test <@ not contract.HasScheduledPublishAt @>

[<Fact>]
let ``A local date and time should be parsed as the community local pair`` () =
    let value =
        Meetups.V1.LocalDateTime(
            Date = Meetups.V1.CalendarDate(Year = 2026, Month = 10, Day = 3),
            Time = Meetups.V1.LocalTime(Hours = 18, Minutes = 30)
        )

    let expected =
        Ok
            {
                Date = DateOnly(2026, 10, 3)
                Time = minute 18 30
            }

    test <@ Contract.Inbound.localDateTime "moment" value = expected @>

[<Fact>]
let ``A local date without a time should name the missing part`` () =
    let value =
        Meetups.V1.LocalDateTime(Date = Meetups.V1.CalendarDate(Year = 2026, Month = 10, Day = 3))

    test <@ problem (Contract.Inbound.localDateTime "moment" value) = Some "moment.time" @>

[<Fact>]
let ``Snapshot should render identifiers in the same canonical form the border demands`` () =
    let contract = Contract.Outbound.snapshot (Meetup.toSnapshot Sample.published)

    test
        <@
            Contract.Inbound.meetupId contract.Id = Ok Sample.meetupId
            && Contract.Inbound.viewer (Meetups.V1.Viewer(IdentityId = contract.Author))
               |> Result.map (fun viewer -> viewer.IdentityId) = Ok Sample.authorId
        @>

[<Fact>]
let ``Snapshot should render both state axes and the version`` () =
    let contract = Contract.Outbound.snapshot (Meetup.toSnapshot Sample.published)

    test
        <@
            contract.Lifecycle = Meetups.V1.MeetupLifecycle.Planned
            && contract.Visibility = Meetups.V1.MeetupVisibility.Visible
            && contract.Version = 3L
        @>

/// «Даты нет» — форма no_date, а не пустой oneof: контракт вторым написанием этого
/// не читает, и отрисовка обязана ставить форму явно.
[<Fact>]
let ``Absent date should be rendered as the no_date form`` () =
    let contract = Contract.Outbound.schedule NoDate

    test <@ contract.FormCase = Meetups.V1.Schedule.FormOneofCase.NoDate @>

[<Fact>]
let ``Tentative day should keep its form and precision`` () =
    let contract = Contract.Outbound.schedule (Tentative Sample.day)

    test
        <@
            contract.FormCase = Meetups.V1.Schedule.FormOneofCase.Tentative
            && contract.Tentative.PrecisionCase = Meetups.V1.DateValue.PrecisionOneofCase.Day
            && contract.Tentative.Day.Year = 2026
            && contract.Tentative.Day.Month = 10
            && contract.Tentative.Day.Day = 3
        @>

[<Fact>]
let ``Fixed interval should keep both bounds with minute precision`` () =
    let start =
        {
            Date = DateOnly(2026, 10, 3)
            Time = minute 18 30
        }

    let finish =
        {
            Date = DateOnly(2026, 10, 3)
            Time = minute 21 0
        }

    let interval =
        LocalInterval.create start finish
        |> Result.defaultWith (fun _ -> failwith "the sample interval must be valid")

    let contract = Contract.Outbound.schedule (Fixed(Interval interval))

    test
        <@
            contract.Fixed.Interval.Start.Time.Hours = 18
            && contract.Fixed.Interval.Start.Time.Minutes = 30
            && contract.Fixed.Interval.End.Time.Hours = 21
            && contract.Fixed.Interval.End.Time.Minutes = 0
        @>

/// DayStart — единственная форма, где отрисовка собирает и дату, и время в одном
/// значении, поэтому проверяется отдельно от Day и Interval.
[<Fact>]
let ``Tentative day start should keep both the date and the minute`` () =
    let moment =
        {
            Date = DateOnly(2026, 10, 3)
            Time = minute 18 5
        }

    let contract = Contract.Outbound.schedule (Tentative(DayStart moment))

    test
        <@
            contract.Tentative.PrecisionCase = Meetups.V1.DateValue.PrecisionOneofCase.DayStart
            && contract.Tentative.DayStart.Date.Day = 3
            && contract.Tentative.DayStart.Time.Hours = 18
            && contract.Tentative.DayStart.Time.Minutes = 5
        @>

[<Fact>]
let ``Fixed day and tentative interval should keep their own forms`` () =
    let interval =
        LocalInterval.create
            {
                Date = DateOnly(2026, 10, 3)
                Time = minute 18 0
            }
            {
                Date = DateOnly(2026, 10, 3)
                Time = minute 21 0
            }
        |> Result.defaultWith (fun _ -> failwith "the sample interval must be valid")

    let fixedDay = Contract.Outbound.schedule (Fixed Sample.day)
    let tentativeInterval = Contract.Outbound.schedule (Tentative(Interval interval))

    test
        <@
            fixedDay.FormCase = Meetups.V1.Schedule.FormOneofCase.Fixed
            && fixedDay.Fixed.PrecisionCase = Meetups.V1.DateValue.PrecisionOneofCase.Day
            && tentativeInterval.FormCase = Meetups.V1.Schedule.FormOneofCase.Tentative
            && tentativeInterval.Tentative.PrecisionCase = Meetups.V1.DateValue.PrecisionOneofCase.Interval
        @>

/// Вариант RFC 9562 у UUIDv7 обязателен наравне с версией: строка с верной версией
/// и нулевым вариантом каноническим UUIDv7 не является.
[<Fact>]
let ``Meetup id should be refused when the UUID variant is not RFC 9562`` () =
    test <@ problem (Contract.Inbound.meetupId "0199c0de-0000-7000-0000-0000000000f1") = Some "id" @>

[<Fact>]
let ``Material id should be accepted in canonical form`` () =
    test <@ Contract.Inbound.materialId "0199c0de-0000-7000-8000-0000000000a1" = Ok Sample.materialId @>

[<Fact>]
let ``Material id should be refused when the UUID version is not seven`` () =
    test <@ problem (Contract.Inbound.materialId "0199c0de-0000-4000-8000-0000000000a1") = Some "material_id" @>

[<Fact>]
let ``A material should be rendered with its id, title and source`` () =
    let contract = Contract.Outbound.material Sample.material

    test
        <@
            contract.Id = "0199c0de-0000-7000-8000-0000000000a1"
            && contract.Title = Sample.material.Title
            && contract.Source.SourceCase = Meetups.V1.MeetupMaterialSource.SourceOneofCase.MessageLink
            && contract.Source.MessageLink = "https://t.me/solguficky/42"
        @>

[<Fact>]
let ``A file source should be rendered as a file id`` () =
    let contract =
        Contract.Outbound.material
            { Sample.material with
                Source = FileId("AgACAgIAAxkBAAI", OtherFile)
            }

    test
        <@
            contract.Source.SourceCase = Meetups.V1.MeetupMaterialSource.SourceOneofCase.FileId
            && contract.Source.FileId = "AgACAgIAAxkBAAI"
        @>

/// Вид файла выходит наружу только у фото: файл без записанного вида и документ
/// неотличимы и оба несут UNSPECIFIED (PER-443).
[<Fact>]
let ``A photo should be rendered with its file kind and any other file without one`` () =
    let rendered (kind: FileKind) =
        (Contract.Outbound.material
            { Sample.material with
                Source = FileId("AgACAgIAAxkBAAI", kind)
            })
            .Source.FileKind

    test <@ rendered Photo = Meetups.V1.MeetupMaterialFileKind.Photo @>
    test <@ rendered OtherFile = Meetups.V1.MeetupMaterialFileKind.Unspecified @>

/// Порядок коллекции несёт порядок repeated-поля: отдельного position в контракте
/// нет, и отрисовка обязана сохранить порядок снимка.
[<Fact>]
let ``The snapshot should render the materials in the collection order`` () =
    let second =
        {
            Id = Sample.otherMaterialId
            Position = 2
            Title = "Вторая афиша"
            Source = FileId("file-2", OtherFile)
            BoundBy = Sample.authorId
        }

    let snapshot =
        { Meetup.toSnapshot Sample.withMaterial with
            Materials = [ Sample.material; second ]
        }

    let contract = Contract.Outbound.snapshot snapshot

    let ids =
        contract.Materials
        |> Seq.map (fun material -> material.Id)
        |> List.ofSeq

    test
        <@
            ids = [
                "0199c0de-0000-7000-8000-0000000000a1"
                "0199c0de-0000-7000-8000-0000000000a2"
            ]
        @>

[<Fact>]
let ``Every text entity kind should survive the round trip between domain and contract`` () =
    let text = "🎉 Bold italic under strike spoiler code pre quote exp link"

    let mk offset length kind =
        TextEntity.create text offset length kind
        |> Result.defaultWith (fun _ -> failwith "unreachable")

    let domainEntities =
        [
            mk 0 2 (CustomEmoji "5368324170671202286")
            mk 3 4 Bold
            mk 8 6 Italic
            mk 15 5 Underline
            mk 21 6 Strikethrough
            mk 28 7 Spoiler
            mk 36 4 Code
            mk 41 3 (Pre None)
            mk 41 3 (Pre(Some "fsharp"))
            mk 45 5 Blockquote
            mk 51 3 ExpandableBlockquote
            mk 55 4 (TextLink "https://example.com")
        ]

    let wire =
        domainEntities
        |> List.map Contract.Outbound.textEntity

    let parsed = Contract.Inbound.textEntities "description_entities" text wire

    test <@ parsed = Ok domainEntities @>

[<Fact>]
let ``Empty text entities should be accepted`` () =
    test <@ Contract.Inbound.textEntities "title_entities" "Plain title" [] = Ok [] @>

[<Fact>]
let ``Unspecified or unknown text entity kind should be refused`` () =
    let unspecified =
        Meetups.V1.TextEntity(Kind = Meetups.V1.TextEntityKind.Unspecified, Offset = 0, Length = 2)

    let unknown =
        Meetups.V1.TextEntity(Kind = enum<Meetups.V1.TextEntityKind> 99, Offset = 0, Length = 2)

    test
        <@
            problem (Contract.Inbound.textEntities "title_entities" "Hello" [ unspecified ]) = Some
                "title_entities[0].kind"
            && problem (Contract.Inbound.textEntities "title_entities" "Hello" [ unknown ]) = Some
                "title_entities[0].kind"
        @>

[<Fact>]
let ``Text entity with invalid UTF-16 offset or length should be refused`` () =
    let negative =
        Meetups.V1.TextEntity(Kind = Meetups.V1.TextEntityKind.Bold, Offset = -1, Length = 2)

    let zeroLen =
        Meetups.V1.TextEntity(Kind = Meetups.V1.TextEntityKind.Bold, Offset = 0, Length = 0)

    let outOfBounds =
        Meetups.V1.TextEntity(Kind = Meetups.V1.TextEntityKind.Bold, Offset = 4, Length = 3)

    let splitSurrogate =
        Meetups.V1.TextEntity(
            Kind = Meetups.V1.TextEntityKind.CustomEmoji,
            Offset = 0,
            Length = 1,
            CustomEmojiId = "123"
        )

    test
        <@
            problem (Contract.Inbound.textEntities "title_entities" "Hello" [ negative ]) = Some
                "title_entities[0].offset"
            && problem (Contract.Inbound.textEntities "title_entities" "Hello" [ zeroLen ]) = Some
                "title_entities[0].length"
            && problem (Contract.Inbound.textEntities "title_entities" "Hello" [ outOfBounds ]) = Some
                "title_entities[0]"
            && problem (Contract.Inbound.textEntities "title_entities" "🎉 Hi" [ splitSurrogate ]) = Some
                "title_entities[0]"
        @>

[<Fact>]
let ``Text entity with missing required field or stray field should be refused`` () =
    let missingUrl =
        Meetups.V1.TextEntity(Kind = Meetups.V1.TextEntityKind.TextLink, Offset = 0, Length = 4)

    let missingEmoji =
        Meetups.V1.TextEntity(Kind = Meetups.V1.TextEntityKind.CustomEmoji, Offset = 0, Length = 2)

    let blankLang =
        Meetups.V1.TextEntity(Kind = Meetups.V1.TextEntityKind.Pre, Offset = 0, Length = 4, Language = "  ")

    let strayUrl =
        Meetups.V1.TextEntity(
            Kind = Meetups.V1.TextEntityKind.Bold,
            Offset = 0,
            Length = 4,
            Url = "https://example.com"
        )

    let strayEmoji =
        Meetups.V1.TextEntity(
            Kind = Meetups.V1.TextEntityKind.TextLink,
            Offset = 0,
            Length = 4,
            Url = "https://example.com",
            CustomEmojiId = "123"
        )

    let strayLanguage =
        Meetups.V1.TextEntity(Kind = Meetups.V1.TextEntityKind.Code, Offset = 0, Length = 4, Language = "fsharp")

    test
        <@
            problem (Contract.Inbound.textEntities "description_entities" "link" [ missingUrl ]) = Some
                "description_entities[0].url"
            && problem (Contract.Inbound.textEntities "description_entities" "🎉" [ missingEmoji ]) = Some
                "description_entities[0].custom_emoji_id"
            && problem (Contract.Inbound.textEntities "description_entities" "code" [ blankLang ]) = Some
                "description_entities[0].language"
            && problem (Contract.Inbound.textEntities "description_entities" "bold" [ strayUrl ]) = Some
                "description_entities[0].url"
            && problem (Contract.Inbound.textEntities "description_entities" "link" [ strayEmoji ]) = Some
                "description_entities[0].custom_emoji_id"
            && problem (Contract.Inbound.textEntities "description_entities" "code" [ strayLanguage ]) = Some
                "description_entities[0].language"
        @>

[<Fact>]
let ``Snapshot, summary and event state should carry text entities alongside plain text`` () =
    let title = "🎉 F# after hours"
    let description = "Жирный текст"

    let titleEntity =
        TextEntity.create title 0 2 (CustomEmoji "5368324170671202286")
        |> Result.defaultWith (fun _ -> failwith "unreachable")

    let descriptionEntity =
        TextEntity.create description 0 6 Bold
        |> Result.defaultWith (fun _ -> failwith "unreachable")

    let snapshot =
        { Meetup.toSnapshot Sample.titled with
            Title = title
            TitleEntities = [ titleEntity ]
            Description = description
            DescriptionEntities = [ descriptionEntity ]
        }

    let wireSnapshot = Contract.Outbound.snapshot snapshot
    let wireSummary = Contract.Outbound.summary snapshot
    let wireState = Contract.Outbound.state snapshot

    test
        <@
            wireSnapshot.Title = title
            && wireSnapshot.TitleEntities.Count = 1
            && wireSnapshot.TitleEntities[0].Kind = Meetups.V1.TextEntityKind.CustomEmoji
            && wireSnapshot.TitleEntities[0].CustomEmojiId = "5368324170671202286"
            && wireSnapshot.DescriptionEntities.Count = 1
            && wireSnapshot.DescriptionEntities[0].Kind = Meetups.V1.TextEntityKind.Bold
            && wireSummary.Title = title
            && wireSummary.TitleEntities.Count = 1
            && wireSummary.TitleEntities[0].CustomEmojiId = "5368324170671202286"
            && wireState.TitleEntities.Count = 1
            && wireState.DescriptionEntities.Count = 1
        @>

[<Fact>]
let ``Text entity with NUL character in string attribute should be refused`` () =
    let badUrl =
        Meetups.V1.TextEntity(
            Kind = Meetups.V1.TextEntityKind.TextLink,
            Offset = 0,
            Length = 4,
            Url = "https://a\u0000b"
        )

    let badEmoji =
        Meetups.V1.TextEntity(
            Kind = Meetups.V1.TextEntityKind.CustomEmoji,
            Offset = 0,
            Length = 2,
            CustomEmojiId = "12\u000034"
        )

    let badLang =
        Meetups.V1.TextEntity(Kind = Meetups.V1.TextEntityKind.Pre, Offset = 0, Length = 4, Language = "fs\u0000")

    test
        <@
            problem (Contract.Inbound.textEntities "description_entities" "link" [ badUrl ]) = Some
                "description_entities[0].url"
            && problem (Contract.Inbound.textEntities "description_entities" "🎉" [ badEmoji ]) = Some
                "description_entities[0].custom_emoji_id"
            && problem (Contract.Inbound.textEntities "description_entities" "code" [ badLang ]) = Some
                "description_entities[0].language"
        @>
