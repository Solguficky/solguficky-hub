using Notifications.Facts;
using Notifications.Infrastructure;

namespace Notifications.Replica;

/// <summary>
/// Разобранное чужое событие: конверт и снимок в тех значениях, которые
/// хранит реплика.
/// </summary>
/// <remarks>
/// Идентификаторы и момент уже проверены: до хранилища доходит только то, что
/// ему можно записать, а всё остальное стало <see cref="Decoded.Poison" />.
/// </remarks>
public abstract record ReplicaEvent(Guid EventId, Guid AggregateId, long Version, DateTimeOffset OccurredAt)
{
    /// <summary>Источник факта — строка <c>consumed_event.source</c>.</summary>
    public abstract string Source { get; }
}

/// <summary>Факт о сходке из Meetups.</summary>
/// <param name="RequestId">
/// Сквозной идентификатор цепочки из конверта; <c>null</c> — поля не было.
/// Факт, порождённый этим событием, переносит его без изменений.
/// </param>
/// <param name="Card">
/// Карточка сходки для адресного факта. Собрана из снимка события, а не из
/// реплики: запоздавшее событие реплику не трогает, но поводом остаётся, и
/// описывать оно обязано себя.
/// </param>
/// <param name="Occasion">Повод события в той мере, в какой он различает адресные факты.</param>
/// <param name="Material">Прикреплённый материал, если повод — его появление; иначе <c>null</c>.</param>
/// <param name="PerformedBy">
/// Человек, чья команда породила событие; <c>null</c> — человека не было
/// (публикация по расписанию) или поля не было. Адресатом факта он не
/// становится: о собственном действии человеку не сообщают.
/// </param>
/// <param name="Silent">
/// Первая публикация без адресного факта «новая сходка». Unset и false
/// сохраняют прежнее поведение. На возврате после снятия поле не бывает:
/// повод тогда не <see cref="MeetupOccasion.FirstPublication" />.
/// </param>
/// <param name="OrganizerId">
/// Человек, чей состав изменился, у поводов <see cref="MeetupOccasion.OrganizerAppointed" />
/// и <see cref="MeetupOccasion.OrganizerDismissed" />; у остальных поводов <c>null</c>.
/// </param>
/// <param name="Organizers">
/// Состав организаторов из снимка события, по порядку вступления, — те, кто
/// остался, если повод назвал ушедшего. Реплика состава не хранит, а весть
/// оставшимся (PER-930, ADR-076, дополнение 2026-11-22) адресуется именно ему, и
/// её число считается по этим записям.
/// </param>
public sealed record MeetupFact(
    Guid EventId,
    Guid MeetupId,
    long Version,
    DateTimeOffset OccurredAt,
    MeetupReplicaState State,
    Notifications.V1.MeetupCard Card,
    IReadOnlyList<Guid> Organizers,
    MeetupOccasion Occasion = MeetupOccasion.Other,
    string? RequestId = null,
    AttachedMaterial? Material = null,
    Guid? PerformedBy = null,
    bool Silent = false,
    Guid? OrganizerId = null) : ReplicaEvent(EventId, MeetupId, Version, OccurredAt)
{
    public override string Source => ReplicaFeeds.MeetupsSource;
}

/// <summary>
/// Повод события Meetups, сведённый к тому, что различает адресные факты.
/// </summary>
/// <remarks>
/// Своего типа факта удостоены пять поводов, два из них — состав организаторов
/// (PER-746, ADR-076). Остальные — правка, отмена,
/// проведение, возврат в публикацию, отложенная публикация, пустой oneof —
/// одинаковы: их факт, если он есть, вычисляется сравнением снимка с репликой,
/// а не выводится из повода (ADR-031).
///
/// <see cref="Created" /> факта не даёт и поводом уведомления не является: он
/// различает вход в состав — автор, заведя сходку, становится её первым
/// организатором и подписывается на неё (PER-909, ADR-076, п. 5).
/// </remarks>
public enum MeetupOccasion
{
    Other,

    /// <summary><c>meetup_created</c>: сходку завели, и автор вошёл в её состав.</summary>
    Created,

    /// <summary><c>meetup_published</c>: сходка стала видна впервые.</summary>
    FirstPublication,

    /// <summary><c>meetup_unpublished</c>: сходку сняли с публикации.</summary>
    Unpublication,

    /// <summary><c>meetup_material_attached</c>: у сходки появился материал.</summary>
    MaterialAttached,

    /// <summary><c>meetup_organizer_appointed</c>: человека добавили в состав организаторов.</summary>
    OrganizerAppointed,

    /// <summary>
    /// <c>meetup_organizer_dismissed</c>: человек покинул состав — снят другим или
    /// вышел сам; различает их <see cref="MeetupFact.PerformedBy" />.
    /// </summary>
    OrganizerDismissed,
}

/// <summary>Материал из коллекции снимка, названный поводом его появления.</summary>
public sealed record AttachedMaterial(Guid Id, string Title);

/// <summary>Снимок сходки в колонках <c>meetup_replica</c>.</summary>
public sealed record MeetupReplicaState(
    Guid Author,
    string Title,
    string Description,
    string Venue,
    string Kind,
    string CalendarLink,
    string Lifecycle,
    string Visibility,
    DateTimeOffset? FirstPublishedAt,
    ScheduleColumns Schedule);

/// <summary>
/// Расписание в той же раскладке, что у владельца: форма, точность и локальные
/// дата и время без зоны.
/// </summary>
public sealed record ScheduleColumns(
    string Form,
    string? Precision,
    DateOnly? StartDate,
    TimeOnly? StartTime,
    DateOnly? EndDate,
    TimeOnly? EndTime)
{
    public static readonly ScheduleColumns NoDate = new("no_date", null, null, null, null, null);
}

/// <summary>Факт о допуске человека из Identity.</summary>
/// <param name="Circle">
/// Круг именем — <c>member</c> или <c>guest</c>; <c>null</c> — круга нет:
/// человек не допущен или заблокирован. Круг решает только бот доставки.
/// </param>
/// <param name="Presets">Наборы именами. Адресация их не читает: права приходят в <paramref name="Rights" />.</param>
/// <param name="Rights">
/// Права, которые вывел Identity, именами. Реплика пишет их как есть: из круга
/// и наборов права не выводятся (RFC-016).
/// </param>
/// <param name="OccasionPreset">Выданный набор у <c>preset_granted</c>; у остальных поводов пусто.</param>
/// <param name="OccasionQueue">Очередь заявки у заявки и допуска; у остальных поводов пусто.</param>
/// <param name="OccasionRight">Выданное право у <c>right_granted</c>; у остальных поводов пусто.</param>
/// <param name="Application">
/// Курсор открытой заявки у <c>application_submitted</c>; пусто у события,
/// которое его ещё не несёт, и у остальных поводов.
/// </param>
public sealed record IdentityFact(
    Guid EventId,
    Guid IdentityId,
    long Version,
    DateTimeOffset OccurredAt,
    string? Circle,
    IReadOnlyList<string> Presets,
    IReadOnlyList<string> Rights,
    bool Blocked,
    IdentityOccasion Occasion = IdentityOccasion.Other,
    string? OccasionPreset = null,
    AccessQueue? OccasionQueue = null,
    string? OccasionRight = null,
    SubmittedApplication? Application = null) : ReplicaEvent(EventId, IdentityId, Version, OccurredAt)
{
    public override string Source => ReplicaFeeds.IdentitySource;
}

/// <summary>
/// Курсор заявки в очереди: по нему бот модератора читает её карточку
/// (PER-634). Значения — строки события как пришли: Notifications их только
/// переносит, а сравнивает с очередью Identity.
/// </summary>
/// <param name="Id">Каноническая UUIDv7-строка заявки.</param>
/// <param name="CreatedAt">Момент создания заявки, RFC 3339 с миллисекундами.</param>
public sealed record SubmittedApplication(string Id, string CreatedAt);

/// <summary>
/// Повод события Identity, сведённый к тому, что различает адресные факты.
/// </summary>
/// <remarks>
/// Своего типа факта удостоены заявка, допуск по ней и выдача набора
/// <c>admin</c> (PER-468). Смена круга, выдача права и блокировка различаются
/// потому, что закрывают заявку и снимают неотправленный факт о ней. Остальные
/// поводы, включая отзыв права или набора и неизвестные этому потребителю,
/// только двигают реплику.
/// </remarks>
public enum IdentityOccasion
{
    Other,

    /// <summary><c>application_submitted</c>: открыта новая заявка в очередь.</summary>
    ApplicationSubmitted,

    /// <summary><c>application_admitted</c>: модератор очереди допустил по заявке.</summary>
    ApplicationAdmitted,

    /// <summary><c>circle_changed</c>: человек получил круг или сменил его.</summary>
    CircleChanged,

    /// <summary><c>preset_granted</c>: выдан набор.</summary>
    PresetGranted,

    /// <summary><c>right_granted</c>: право выдано поштучной записью.</summary>
    RightGranted,

    /// <summary><c>profile_blocked</c>: человек заблокирован.</summary>
    ProfileBlocked,
}

/// <summary>Очередь заявки (ADR-064, пункт 12): очереди независимы.</summary>
public enum AccessQueue
{
    /// <summary>Заявка в сообщество: допуск выдаёт круг <c>member</c>.</summary>
    Community,

    /// <summary>Заявка на право <c>place_bids</c>.</summary>
    Auction,
}

/// <summary>Итог разбора сообщения шины.</summary>
public abstract record Decoded
{
    private Decoded()
    {
    }

    /// <summary>Сообщение разобрано и может быть применено.</summary>
    public sealed record Fact(ReplicaEvent Event) : Decoded;

    /// <summary>
    /// Сообщение нарушает контракт. Повтор его не исправит, поэтому оно не
    /// возвращается в шину, а снимается с доставки.
    /// </summary>
    public sealed record Poison(string Reason) : Decoded;
}

/// <summary>Итог применения одного события: реплика и порождённые им факты.</summary>
/// <param name="Facts">Разворот повода; <c>null</c>, если событие поводом не было.</param>
/// <param name="Entry">
/// Вход в состав организаторов и что он сделал с подпиской; <c>null</c>, если
/// событие в состав никого не вводило.
/// </param>
public sealed record ReplicaApplication(ReplicaOutcome Outcome, ProducedFacts? Facts, OrganizerEntry? Entry = null)
{
    public static readonly ReplicaApplication Duplicate = new(ReplicaOutcome.Duplicate, null);
}

/// <summary>
/// Человек, вошедший в состав организаторов этим событием, и итог его
/// автоподписки (PER-909, PER-936).
/// </summary>
public sealed record OrganizerEntry(Guid IdentityId, OrganizerSubscription Subscription);

/// <summary>Что применение сделало с репликой.</summary>
public enum ReplicaOutcome
{
    /// <summary>Снимок новее того, что было, и записан.</summary>
    Applied,

    /// <summary>Это событие уже обработано: ключ дедупликации записан раньше.</summary>
    Duplicate,

    /// <summary>
    /// Событие новое, но реплика уже держит версию не старше: ключ записан,
    /// реплика не тронута.
    /// </summary>
    Stale,
}
