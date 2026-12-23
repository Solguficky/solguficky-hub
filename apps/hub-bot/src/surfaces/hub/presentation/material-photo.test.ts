import { describe, expect, it } from "vitest";
import type { MeetupMaterial } from "../meetups/port.js";
import {
  albumConfirmationHtml,
  materialPhoto,
  materialPhotoId,
  nextPhotoNumber,
  parseAlbumTitlesInput,
  planAlbumTitles,
} from "./material-photo.js";

describe("material photos", () => {
  it("uses the largest Telegram photo and its stable identifier", () => {
    expect(
      materialPhoto({
        photo: [
          { file_id: "small", file_unique_id: "small-unique" },
          { file_id: "large", file_unique_id: "large-unique" },
        ],
      }),
    ).toEqual({ fileId: "large", uniqueId: "large-unique" });
    expect(
      materialPhoto({ photo: [{ file_id: "missing-unique" }] }),
    ).toBeUndefined();
  });

  it("derives the same id for a repeat in one meetup only", () => {
    expect(materialPhotoId("meetup", "photo")).toBe(
      materialPhotoId("meetup", "photo"),
    );
    expect(materialPhotoId("meetup", "photo")).not.toBe(
      materialPhotoId("other", "photo"),
    );
    expect(materialPhotoId("meetup", "photo")).not.toBe(
      materialPhotoId("meetup", "other"),
    );
  });

  it("continues after the largest existing automatic photo name", () => {
    const materials: MeetupMaterial[] = [
      {
        id: "a",
        title: "Афиша",
        source: { kind: "file", fileId: "a", fileKind: "photo" },
      },
      {
        id: "b",
        title: "Фото 3",
        source: { kind: "file", fileId: "b", fileKind: "photo" },
      },
      {
        id: "c",
        title: "Фото 99",
        source: { kind: "file", fileId: "c", fileKind: "document" },
      },
    ];
    expect(nextPhotoNumber([])).toBe(1);
    expect(nextPhotoNumber(materials)).toBe(4);
  });

  it("plans album titles with common caption, individual captions, or automatic names", () => {
    expect(planAlbumTitles([{ caption: "Афиша" }, {}, {}], 3)).toEqual([
      "Афиша (1)",
      "Афиша (2)",
      "Афиша (3)",
    ]);

    expect(
      planAlbumTitles([{ caption: "Сцена" }, {}, { caption: "Зал" }], 5),
    ).toEqual(["Сцена", "Фото 5", "Зал"]);

    expect(planAlbumTitles([{}, {}], 2)).toEqual(["Фото 2", "Фото 3"]);

    expect(planAlbumTitles([{ caption: "Одиночное" }], 1)).toEqual([
      "Одиночное",
    ]);

    // Длинная общая подпись не превышает 200 символов вместе с суффиксом `(10)`.
    const longBase = "я".repeat(200);
    const planned = planAlbumTitles(
      [{ caption: longBase }, ...Array.from({ length: 9 }, () => ({}))],
      1,
    );
    expect(planned).toHaveLength(10);
    for (const title of planned) {
      expect(title.length).toBeLessThanOrEqual(200);
    }
    expect(planned[9]).toMatch(/ \(10\)$/);
  });

  it("parses 1-line and N-line album title edits and rejects invalid counts or empty input", () => {
    expect(parseAlbumTitlesInput("Фото со сходки", 3)).toEqual({
      kind: "ok",
      titles: [
        "Фото со сходки (1)",
        "Фото со сходки (2)",
        "Фото со сходки (3)",
      ],
    });
    expect(parseAlbumTitlesInput("Первый\nВторой\nТретий", 3)).toEqual({
      kind: "ok",
      titles: ["Первый", "Второй", "Третий"],
    });
    expect(parseAlbumTitlesInput("Только одна\nДве", 3)).toEqual({
      kind: "error",
      reason: expect.stringContaining("ровно 3"),
    });
    expect(parseAlbumTitlesInput("   \n  ", 3)).toEqual({
      kind: "error",
      reason: expect.any(String),
    });
    expect(parseAlbumTitlesInput("Первая\n\nТретья", 3)).toEqual({
      kind: "error",
      reason: expect.stringContaining("непустое"),
    });
    expect(parseAlbumTitlesInput("Первая\n", 2)).toEqual({
      kind: "error",
      reason: expect.stringContaining("непустое"),
    });
    expect(
      parseAlbumTitlesInput(`Первая\n${"а".repeat(201)}\nТретья`, 3),
    ).toEqual({
      kind: "error",
      reason: expect.stringContaining("200"),
    });
  });

  it("formats album confirmation HTML with copyable planned titles", () => {
    const html = albumConfirmationHtml(
      ["А < Б", "В"],
      (s) => s.replaceAll("<", "&lt;"),
      { title: "Зал" },
    );
    expect(html).toBe(
      "<b>Прикрепить альбом?</b>\n<i>Зал</i>\n\nФотографий: 2\n<pre>А &lt; Б\nВ</pre>",
    );
  });
});
