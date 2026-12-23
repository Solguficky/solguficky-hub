namespace Meetups.Domain

open System

/// Вид форматирующей сущности Telegram Bot API (ADR-089, PER-964).
/// Автоопределяемые сущности (`mention`, `hashtag`, `url` и др.) и персональная
/// `text_mention` (объект Telegram User) сюда не входят.
type TextEntityKind =
    | Bold
    | Italic
    | Underline
    | Strikethrough
    | Spoiler
    | Code
    | Pre of language: string option
    | Blockquote
    | ExpandableBlockquote
    | TextLink of url: string
    | CustomEmoji of customEmojiId: string

/// Отказ разбора одной форматирующей сущности относительно текста.
type TextEntityError =
    | NegativeOffset
    | NonPositiveLength
    | OutOfTextBounds
    | SplitsSurrogatePair
    | EmptyUrl
    | EmptyCustomEmojiId
    | BlankLanguage
    | ContainsNulCharacter

/// Форматирующая сущность поверх текста в единицах UTF-16 (`System.String.Length`),
/// совпадающих со спецификацией Telegram Bot API. Конструктор приватен: валидное
/// значение рождается только через `TextEntity.create`.
type TextEntity =
    private
        {
            Offset: int
            Length: int
            Kind: TextEntityKind
        }

module TextEntity =

    let private splitsSurrogatePairAt (text: string) (index: int) : bool =
        index > 0
        && index < text.Length
        && Char.IsHighSurrogate text[index - 1]
        && Char.IsLowSurrogate text[index]

    let create (text: string) (offset: int) (length: int) (kind: TextEntityKind) : Result<TextEntity, TextEntityError> =
        let textLength = if isNull text then 0 else text.Length

        if offset < 0 then
            Error NegativeOffset
        elif length <= 0 then
            Error NonPositiveLength
        elif int64 offset + int64 length > int64 textLength then
            Error OutOfTextBounds
        elif
            splitsSurrogatePairAt text offset
            || splitsSurrogatePairAt text (offset + length)
        then
            Error SplitsSurrogatePair
        else
            match kind with
            | TextLink url when String.IsNullOrWhiteSpace url -> Error EmptyUrl
            | TextLink url when url.Contains '\000' -> Error ContainsNulCharacter
            | CustomEmoji customEmojiId when String.IsNullOrWhiteSpace customEmojiId -> Error EmptyCustomEmojiId
            | CustomEmoji customEmojiId when customEmojiId.Contains '\000' -> Error ContainsNulCharacter
            | Pre(Some language) when String.IsNullOrWhiteSpace language -> Error BlankLanguage
            | Pre(Some language) when language.Contains '\000' -> Error ContainsNulCharacter
            | _ ->
                Ok
                    {
                        Offset = offset
                        Length = length
                        Kind = kind
                    }

    let offset (entity: TextEntity) : int = entity.Offset
    let length (entity: TextEntity) : int = entity.Length
    let kind (entity: TextEntity) : TextEntityKind = entity.Kind
