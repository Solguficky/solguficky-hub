module Meetups.DomainTests.TextEntityTests

open System
open Meetups.Domain
open Swensen.Unquote
open Xunit

[<Fact>]
let ``TextEntity should accept every supported formatting kind within UTF-16 bounds`` () =
    let text = "🎉 F# after hours — ссылка и код"

    let kinds =
        [
            0, 2, CustomEmoji "5368324170671202286"
            3, 2, Bold
            3, 2, Italic
            3, 2, Underline
            3, 2, Strikethrough
            3, 2, Spoiler
            3, 2, Code
            3, 2, Pre None
            3, 2, Pre(Some "fsharp")
            3, 2, Blockquote
            3, 2, ExpandableBlockquote
            20, 6, TextLink "https://example.com"
        ]

    let created =
        kinds
        |> List.map (fun (offset, length, kind) -> TextEntity.create text offset length kind)

    let allOk =
        created
        |> List.forall (
            function
            | Ok _ -> true
            | Error _ -> false
        )

    test <@ allOk @>

[<Fact>]
let ``TextEntity should reject a negative offset`` () =
    test <@ TextEntity.create "hello" -1 2 Bold = Error NegativeOffset @>

[<Fact>]
let ``TextEntity should reject a zero or negative length`` () =
    test
        <@
            TextEntity.create "hello" 0 0 Bold = Error NonPositiveLength
            && TextEntity.create "hello" 0 -3 Bold = Error NonPositiveLength
        @>

[<Fact>]
let ``TextEntity should reject a span exceeding the UTF-16 length of the text`` () =
    test
        <@
            TextEntity.create "hello" 3 3 Bold = Error OutOfTextBounds
            && TextEntity.create "" 0 1 Bold = Error OutOfTextBounds
            && TextEntity.create "hello" Int32.MaxValue 1 Bold = Error OutOfTextBounds
        @>

[<Fact>]
let ``TextEntity should reject a span that splits a UTF-16 surrogate pair`` () =
    let text = "🎉 hi"

    test
        <@
            TextEntity.create text 0 1 (CustomEmoji "123") = Error SplitsSurrogatePair
            && TextEntity.create text 1 2 Bold = Error SplitsSurrogatePair
        @>

[<Fact>]
let ``TextEntity should reject missing required attributes for text_link and custom_emoji`` () =
    test
        <@
            TextEntity.create "link" 0 4 (TextLink "") = Error EmptyUrl
            && TextEntity.create "link" 0 4 (TextLink "   ") = Error EmptyUrl
            && TextEntity.create "🎉" 0 2 (CustomEmoji "") = Error EmptyCustomEmojiId
            && TextEntity.create "🎉" 0 2 (CustomEmoji "  ") = Error EmptyCustomEmojiId
        @>

[<Fact>]
let ``TextEntity should reject a blank programming language on pre`` () =
    test <@ TextEntity.create "code" 0 4 (Pre(Some "   ")) = Error BlankLanguage @>

[<Fact>]
let ``TextEntity should reject NUL characters in string attributes`` () =
    test
        <@
            TextEntity.create "link" 0 4 (TextLink "https://a\u0000b") = Error ContainsNulCharacter
            && TextEntity.create "🎉" 0 2 (CustomEmoji "12\u000034") = Error ContainsNulCharacter
            && TextEntity.create "code" 0 4 (Pre(Some "fs\u0000")) = Error ContainsNulCharacter
        @>
