import { describe, expect, it } from "vitest";
import { meetupFieldEditQuestion } from "./meetup-field-question.js";

describe("meetup field edit question", () => {
  it("does not offer an empty block", () => {
    expect(meetupFieldEditQuestion("title", "")).toBe(
      "Добавь название сходки?",
    );
    expect(meetupFieldEditQuestion("venue", "")).toBe("Добавь место встречи?");
    expect(meetupFieldEditQuestion("description", "")).toBe(
      "Добавь короткое описание сходки.",
    );
  });
  it("copies the venue even if escaping expands it beyond 4096 bytes", () => {
    expect(meetupFieldEditQuestion("venue", "&".repeat(1000))).toContain(
      `<code>${"&amp;".repeat(1000)}</code>`,
    );
  });
  it("leaves the description to the separate message", () => {
    expect(meetupFieldEditQuestion("description", "Текст")).toBe(
      "Новое описание сходки?",
    );
  });
});
