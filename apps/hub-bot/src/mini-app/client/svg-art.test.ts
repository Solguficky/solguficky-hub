import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildDeck, portraitCandidatesForStory, type Slide } from "./deck.js";
import { portraitCodes } from "./portrait-catalog.js";
import type {
  CommunitySnapshot,
  PersonalSnapshot,
  Portrait,
} from "./schema.js";
import {
  renderPortraitSvg,
  renderSlideSvg,
  type SlideRenderView,
} from "./svg-art.js";

const fixturePath = fileURLToPath(
  new URL("../../../fixtures/rewind/snapshot.synthetic.json", import.meta.url),
);
const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as {
  community: CommunitySnapshot;
  personal_by_identity_id: Record<string, PersonalSnapshot>;
};

const idVeteran = "0190c0de-0000-7000-8000-000000000001";
const idZero = "0190c0de-0000-7000-8000-000000000003";
const idAuctionOnly = "0190c0de-0000-7000-8000-000000000004";
const idCreator = "0190c0de-0000-7000-8000-000000000006";

function profile(id: string): PersonalSnapshot {
  const value = fixture.personal_by_identity_id[id];
  if (value === undefined) throw new Error(`missing profile ${id}`);
  return structuredClone(value);
}

function viewFor(
  personal: PersonalSnapshot | null,
  overrides: Partial<SlideRenderView> = {},
): SlideRenderView {
  return {
    community: fixture.community,
    personal,
    beat: 0,
    barsAnswer: null,
    moviePick: null,
    portraitFlipped: false,
    portraits: portraitCandidatesForStory(personal),
    ...overrides,
  };
}

function allSlides(personal: PersonalSnapshot | null): Slide[] {
  return buildDeck({ community: fixture.community, personal }).slides;
}

function assertCleanSvg(svg: string, label: string): void {
  expect(svg, label).toContain("<svg");
  expect(svg, label).not.toContain("style=");
  expect(svg, label).not.toContain("blob:");
  expect(svg, label).not.toContain("<script");
  expect(svg, label).not.toContain("javascript:");
  expect(svg, label).not.toContain("onload=");
}

describe("renderers: финальный SVG всех кадров", () => {
  it("рендерит каждый кадр активной истории в обоих тактах без inline style и blob", () => {
    const personal = profile(idVeteran);
    for (const slide of allSlides(personal)) {
      if (slide.kind === "final_cards") continue;
      for (const beat of [0, 1] as const) {
        const rendered = renderSlideSvg(slide, viewFor(personal, { beat }));
        assertCleanSvg(rendered.svg, `${slide.kind}:${beat}`);
        expect(rendered.svg.length).toBeGreaterThan(200);
      }
    }
  });

  it("рендерит все кадры краевых профилей без inline style и blob", () => {
    for (const personal of [null, profile(idZero), profile(idCreator)]) {
      for (const slide of allSlides(personal)) {
        if (slide.kind === "final_cards") continue;
        const rendered = renderSlideSvg(slide, viewFor(personal));
        assertCleanSvg(rendered.svg, slide.kind);
      }
    }
  });

  it("рисует все 40 портретов через безопасные скины и без inline style", () => {
    expect(portraitCodes).toHaveLength(40);
    const palettes = [
      "book_club",
      "murino",
      "auction",
      "jazz",
      "outdoors",
      "seasonal",
    ];
    for (const [index, code] of portraitCodes.entries()) {
      const title = code
        .split("_")
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(" ");
      const portrait: Portrait = {
        code,
        source: "generated",
        title,
        subtitle: "Реплика Гуфена для портрета.",
        accent_slug: "community",
        hat: "цилиндр",
        props: ["книга", "кружка"],
        palette: palettes[index % palettes.length] ?? "community",
        tag: "Плашка",
      };
      const svg = renderPortraitSvg(portrait, {
        uid: `p${index}`,
        showHeader: true,
      });
      assertCleanSvg(svg, code);
      expect(svg).toContain(title.split(" ")[0] ?? "");
    }
  });

  it("рисует ручной override с безопасными дефолтами", () => {
    const override: Portrait = {
      code: "special_manual",
      source: "override",
      title: "Хранитель традиций",
      subtitle: "Особый портрет.",
      accent_slug: "seasonal",
      hat: "",
      props: [],
      palette: "seasonal",
      tag: "Особый портрет",
    };
    const svg = renderPortraitSvg(override, {
      uid: "ovr",
      personalFacts: [
        ["9", "моих", "сходок"],
        ["2", "точных", "прогноза"],
      ],
    });
    assertCleanSvg(svg, "override");
    expect(svg).toContain("Хранитель");
    expect(svg).toContain("Особый портрет");
  });
});

describe("renderers: содержимое кадров и 2 такта", () => {
  it("2 такта меняют кадры календаря, джаза, аукциона и чата", () => {
    const personal = profile(idVeteran);
    const slides = allSlides(personal);
    const svgOf = (kind: string, beat: 0 | 1): string => {
      const slide = slides.find((entry) => entry.kind === kind);
      if (slide === undefined) throw new Error(`missing ${kind}`);
      return renderSlideSvg(slide, viewFor(personal, { beat })).svg;
    };
    const calendar0 = svgOf("calendar", 0);
    const calendar1 = svgOf("calendar", 1);
    expect(calendar0).toContain("Календарь на 2026-й");
    expect(calendar0).toContain("Февраль — четыре встречи");
    expect(calendar1).toContain("Твои встречи — красным");
    expect(calendar1).not.toBe(calendar0);

    expect(svgOf("memory_jazz", 0)).toContain("31 ЯНВАРЯ");
    expect(svgOf("memory_jazz", 1)).toContain("29 АВГУСТА");
    expect(svgOf("memory_jazz", 1)).toContain("Оба раза с тобой.");

    expect(svgOf("community_auction_totals", 0)).toContain("Аукцион");
    const struck = svgOf("community_auction_totals", 1);
    expect(struck).toContain("Продано!");
    expect(struck).toContain("22 из 23 лотов обрели хозяев.");
    expect(struck).toContain("60 089 ₽");
    expect(struck).toContain("323 ставки");
    expect(struck).toContain("60 000 ₽");
    expect(struck).toContain("донат 60 000 ₽ закрыт");

    const chat0 = svgOf("community_chat", 0);
    expect(chat0).toContain("Беглов");
    expect(chat0).toContain("39");
    expect(chat0).toContain("Топ дроп");
    expect(chat0).toContain("9");
    const chat1 = svgOf("community_chat", 1);
    expect(chat1).toContain("Делай всё");
    expect(chat1).toContain("13");
    expect(chat1).toContain("25 декабря");
  });

  it("джаз без фразы «Оба раза с тобой.» при одном посещении", () => {
    const personal = profile(idVeteran);
    personal.memories.jazz_visits_count = 1;
    const slide = allSlides(personal).find(
      (entry) => entry.kind === "memory_jazz",
    );
    if (slide === undefined) throw new Error("missing jazz");
    const second = renderSlideSvg(slide, viewFor(personal, { beat: 1 })).svg;
    expect(second).not.toContain("Оба раза с тобой.");
  });

  it("«Вопрос года»: свидания и ответ «Узнаем в следующем году.»", () => {
    const slide = allSlides(profile(idVeteran)).find(
      (entry) => entry.kind === "community_dates",
    );
    if (slide === undefined) throw new Error("missing dates");
    const svg = renderSlideSvg(slide, viewFor(profile(idVeteran))).svg;
    expect(svg).toContain("А свидания");
    expect(svg).toContain("существуют?");
    expect(svg).toContain("Узнаем");
    expect(svg).toContain("в следующем году.");
  });

  it("Лекторий Хэллоуина не содержит истории доставки even если поле заполнено", () => {
    const community = structuredClone(fixture.community);
    community.conditional_stories.halloween.food_story =
      "пироги → пицца → приехало всё";
    const personal = profile(idVeteran);
    const slide = allSlides(personal).find(
      (entry) => entry.kind === "memory_halloween",
    );
    if (slide === undefined) throw new Error("missing halloween");
    const view = viewFor(personal, { community });
    const svg = renderSlideSvg(slide, view).svg;
    expect(svg).toContain("Четыре доклада");
    expect(svg).not.toContain("пироги");
    expect(svg).not.toContain("приехало");
  });

  it("«Обращение»: точные фразы для 0 и >= 1 сходки", () => {
    const zeroSlides = allSlides(null);
    const zeroClosing = zeroSlides.find((entry) => entry.kind === "closing");
    if (zeroClosing === undefined) throw new Error("missing closing");
    const zeroSvg = renderSlideSvg(zeroClosing, viewFor(null)).svg;
    expect(zeroSvg).toContain("Спасибо за этот год.");
    expect(zeroSvg).toContain("Увидимся на сходках");
    expect(zeroSvg).toContain("в следующем?");
    expect(zeroSvg).toContain("2027");

    const veteran = profile(idVeteran);
    const closing = allSlides(veteran).find(
      (entry) => entry.kind === "closing",
    );
    if (closing === undefined) throw new Error("missing closing");
    const svg = renderSlideSvg(closing, viewFor(veteran)).svg;
    expect(svg).toContain("А куда ты нас позовёшь");
  });

  it("интерактивы: оверлей баров, кинорулетки и переворота портрета", () => {
    const personal = profile(idVeteran);
    const slides = allSlides(personal);
    const bars = slides.find((entry) => entry.kind === "community_barhopping");
    const cinema = slides.find((entry) => entry.kind === "community_cinema");
    const portrait = slides.find(
      (entry) => entry.kind === "personal_archetype",
    );
    if (bars === undefined || cinema === undefined || portrait === undefined) {
      throw new Error("missing interactive slides");
    }
    const barsClosed = renderSlideSvg(bars, viewFor(personal));
    expect(barsClosed.overlay).toEqual({
      kind: "bars",
      answered: false,
      answer: null,
    });
    expect(barsClosed.svg).toContain("Сколько баров в сумме?");
    const barsOpen = renderSlideSvg(
      bars,
      viewFor(personal, { barsAnswer: 12 }),
    );
    expect(barsOpen.overlay).toEqual({
      kind: "bars",
      answered: true,
      answer: 12,
    });
    expect(barsOpen.svg).toContain("8 весной, 7 осенью");
    expect(barsOpen.svg).toContain("Пешком около 8–10 км");

    const cinemaClosed = renderSlideSvg(cinema, viewFor(personal));
    expect(cinemaClosed.overlay).toEqual({ kind: "cinema", spun: false });
    expect(cinemaClosed.svg).toContain("24 фильма в заявках");
    const cinemaOpen = renderSlideSvg(
      cinema,
      viewFor(personal, { moviePick: "«Такси 2»" }),
    );
    expect(cinemaOpen.overlay).toEqual({ kind: "cinema", spun: true });
    expect(cinemaOpen.svg).toContain("Такси 2");

    const portraitClosed = renderSlideSvg(portrait, viewFor(personal));
    expect(portraitClosed.overlay).toEqual({ kind: "portrait" });
    expect(portraitClosed.svg).toContain("Узнаёшь себя?");
    const portraitOpen = renderSlideSvg(
      portrait,
      viewFor(personal, { portraitFlipped: true }),
    );
    expect(portraitOpen.overlay).toBeNull();
    expect(portraitOpen.svg).toContain("Книжный");
  });

  it("личный аукцион: креатор без ставок — «Твои работы» и все 3 метрики, без сумм на карточке «Твой год»", () => {
    const creator = profile(idCreator);
    const slide = allSlides(creator).find(
      (entry) => entry.kind === "personal_auction",
    );
    if (slide === undefined) throw new Error("missing personal auction");
    const svg = renderSlideSvg(slide, viewFor(creator)).svg;
    expect(svg).toContain("Твои работы");
    expect(svg).toMatch(/Лотов: \d+/u);
    expect(svg).toContain("выручка:");
    expect(svg).toContain("ставок на лоты:");
    expect(svg).toContain("₽");
  });

  it("колонка разделена на все роли личного аукциона без сумм в «Твой год»", () => {
    const veteran = profile(idVeteran);
    const slide = allSlides(veteran).find(
      (entry) => entry.kind === "personal_auction",
    );
    if (slide === undefined) throw new Error("missing personal auction");
    const svg = renderSlideSvg(slide, viewFor(veteran)).svg;
    expect(svg).toContain("Твой аукцион");
    expect(svg).toContain("₽");
    expect(svg).not.toContain("Безмолвный пациент");
  });

  it("короткие подписи не получают textLength, длинные сохраняют сжатие", () => {
    const personal = profile(idVeteran);
    const slides = allSlides(personal);
    const cover = slides.find((entry) => entry.kind === "cover");
    const halloween = slides.find((entry) => entry.kind === "memory_halloween");
    const oprichnik = slides.find((entry) => entry.kind === "memory_oprichnik");
    if (
      cover === undefined ||
      halloween === undefined ||
      oprichnik === undefined
    ) {
      throw new Error("missing slides");
    }
    const coverSvg = renderSlideSvg(cover, viewFor(personal)).svg;
    const longTag =
      coverSvg.match(/<text[^>]*>Солегуфики:<\/text>/u)?.[0] ?? "";
    expect(longTag).toContain('data-cap="313"');
    expect(longTag).not.toContain("textLength");
    expect(longTag).not.toContain("lengthAdjust");

    const halloweenSvg = renderSlideSvg(halloween, viewFor(personal)).svg;
    const shortTag =
      halloweenSvg.match(/<text[^>]*>Хэллоуин<\/text>/u)?.[0] ?? "";
    expect(shortTag).toContain("Хэллоуин");
    expect(shortTag).not.toContain("textLength");

    const oprichnikSvg = renderSlideSvg(oprichnik, viewFor(personal)).svg;
    const goydaTag =
      oprichnikSvg.match(/<text[^>]*>Гойда!<\/text>/u)?.[0] ?? "";
    expect(goydaTag).toContain("Гойда!");
    expect(goydaTag).not.toContain("textLength");
  });

  it("companions показывает 3 напарников без debug-подписей и склоняет общие сходки", () => {
    const personal = profile(idVeteran);
    const slide = allSlides(personal).find(
      (entry) => entry.kind === "companions",
    );
    if (slide === undefined) throw new Error("missing companions");
    const svg = renderSlideSvg(slide, viewFor(personal)).svg;
    for (const name of ["Анна", "Борис", "Виктор"]) {
      expect(svg).toContain(name);
    }
    expect(svg).not.toContain("inline-аватар");
    expect(svg).not.toContain("fallback инициалов");
    expect(svg).not.toContain("только в сторис");
    expect(svg).toContain("Эти имена видишь только ты");
    expect(svg).toContain("4 общие сходки");
    expect(svg).toContain("3 общие сходки");

    const custom = {
      ...slide,
      companions: [
        {
          displayName: "Два",
          initials: "Д",
          sharedMeetups: 2,
          avatarDataUrl: null,
        },
        {
          displayName: "Пять",
          initials: "П",
          sharedMeetups: 5,
          avatarDataUrl: null,
        },
        {
          displayName: "Один",
          initials: "О",
          sharedMeetups: 1,
          avatarDataUrl: null,
        },
      ],
    };
    const customSvg = renderSlideSvg(custom, viewFor(personal)).svg;
    expect(customSvg).toContain("2 общие сходки");
    expect(customSvg).toContain("5 общих сходок");
    expect(customSvg).toContain("1 общая сходка");
  });

  it("personal_auction: компактные метрики, фото без перекрытия и один общий defs", () => {
    const personal = profile(idVeteran);
    personal.auction!.creator!.lots[0]!.image_asset =
      "/app/rewind/assets/lots/cover.png";
    const slide = allSlides(personal).find(
      (entry) => entry.kind === "personal_auction",
    );
    if (slide === undefined) throw new Error("missing personal auction");
    const svg = renderSlideSvg(slide, viewFor(personal)).svg;

    expect(svg).toContain('href="/app/rewind/assets/lots/cover.png"');
    expect((svg.match(/<defs>/g) ?? []).length).toBe(1);
    expect(svg).toContain("Лотов: 2 · ставок на лоты: 19");
    expect(svg).toContain("выручка: 4 200 ₽");
    expect(svg).not.toContain(
      "Лотов: 2 · выручка: 4 200 ₽ · ставок на лоты: 19",
    );

    assertMetricsDoNotOverlapImage(svg);
  });

  it("Жанры: пятый жанр сокращён и не заходит на 16% (cap 240 справа зарезервировано 50)", () => {
    const personal = profile(idVeteran);
    const genres = allSlides(personal).find(
      (entry) => entry.kind === "community_genres",
    );
    if (genres === undefined) throw new Error("missing genres");
    const svg = renderSlideSvg(genres, viewFor(personal)).svg;
    expect(svg).toContain("Электроника / синт / поп");
    expect(svg).not.toContain("поп-ностальгия");
    const labelTag =
      svg.match(/<text[^>]*>Электроника \/ синт \/ поп<\/text>/u)?.[0] ?? "";
    expect(labelTag).toContain('data-cap="240"');
    expect(Number(attrOf(labelTag, "x"))).toBe(10);
    expect(svg).toContain(">16%</text>");
  });

  it("Твой аукцион: ticket-only без «Ставки сделаны!» и без дубля номера билета", () => {
    const personal = profile(idAuctionOnly);
    personal.auction!.bidding = null;
    personal.auction!.predictions = null;
    personal.auction!.raffle = { ticket_number: 7, won: false };
    const slide = allSlides(personal).find(
      (entry) => entry.kind === "personal_auction",
    );
    if (slide === undefined) throw new Error("missing personal auction");
    const svg = renderSlideSvg(slide, viewFor(personal)).svg;
    expect(svg).not.toContain("Ставки сделаны!");
    expect((svg.match(/Билет №7/gu) ?? []).length).toBe(1);
    expect(svg).toContain("Билет №7 — в розыгрыше");
  });

  it("Твой аукцион: реквизит Гуфена не притворяется билетом №7", () => {
    const personal = profile(idAuctionOnly);
    const slide = allSlides(personal).find(
      (entry) => entry.kind === "personal_auction",
    );
    if (slide === undefined) throw new Error("missing personal auction");
    const svg = renderSlideSvg(slide, viewFor(personal)).svg;
    expect(svg).not.toContain("№7");
    expect(svg).toContain("Билет №3 — в розыгрыше");
  });

  it("Твой аукцион: плашка активного профиля короткая и не сжимается до нечитаемой", () => {
    const personal = profile(idVeteran);
    const slide = allSlides(personal).find(
      (entry) => entry.kind === "personal_auction",
    );
    if (slide === undefined) throw new Error("missing personal auction");
    for (const beat of [0, 1] as const) {
      const svg = renderSlideSvg(slide, viewFor(personal, { beat })).svg;
      expect(svg).toMatch(/<text[^>]*>2 лота · 11 ставок<\/text>/u);
      expect(svg).toContain('data-cap="220"');
    }
    const beatZero = renderSlideSvg(slide, viewFor(personal, { beat: 0 })).svg;
    const beatOne = renderSlideSvg(slide, viewFor(personal, { beat: 1 })).svg;
    const combined = beatZero + beatOne;
    expect(combined).toContain("Лотов: 2 · ставок на лоты: 19");
    expect(combined).toContain("Билет №7 — счастливый");
    expect(combined).toContain("Собрано: 1 сет");
  });

  it("personal_auction: image_asset ищется также в bidding.purchases", () => {
    const personal = profile(idAuctionOnly);
    personal.auction!.bidding!.purchases[0]!.image_asset =
      "/app/rewind/assets/lots/purchase.png";
    const slide = allSlides(personal).find(
      (entry) => entry.kind === "personal_auction",
    );
    if (slide === undefined) throw new Error("missing personal auction");
    const svg = renderSlideSvg(slide, viewFor(personal)).svg;

    expect(svg).toContain('href="/app/rewind/assets/lots/purchase.png"');
    expect((svg.match(/<defs>/g) ?? []).length).toBe(1);
    expect(svg).toContain("покупок: 1");
    assertMetricsDoNotOverlapImage(svg);
  });
});

function attrOf(attrs: string, name: string): string | null {
  return new RegExp(`${name}="([^"]+)"`, "u").exec(attrs)?.[1] ?? null;
}

function assertMetricsDoNotOverlapImage(svg: string): void {
  const imageTag = svg.match(/<image[^>]*>/u)?.[0];
  if (imageTag === undefined) throw new Error("missing image");
  const imageX = Number(attrOf(imageTag, "x"));
  const imageY = Number(attrOf(imageTag, "y"));
  const imageWidth = Number(attrOf(imageTag, "width"));
  const imageHeight = Number(attrOf(imageTag, "height"));
  expect(imageX).toBeGreaterThan(0);
  expect(imageY).toBeGreaterThan(0);
  expect(imageX + imageWidth).toBeLessThanOrEqual(360);
  expect(imageY + imageHeight).toBeLessThanOrEqual(640);

  const metricPattern =
    /Лотов:|выручка:|Ставок:|покупок:|Максимум попаданий|номинация «Пророк|Точных прогнозов|Билет|Собрано сетов/u;
  const metricTexts = Array.from(
    svg.matchAll(/<text([^>]*)>([^<]*)<\/text>/gu),
  ).filter((match) => metricPattern.test(match[2] ?? ""));
  expect(metricTexts.length).toBeGreaterThan(0);
  for (const match of metricTexts) {
    const attrs = match[1] ?? "";
    const label = match[2] ?? "";
    const x = Number(attrOf(attrs, "x"));
    const y = Number(attrOf(attrs, "y"));
    const size = Number(attrOf(attrs, "font-size"));
    const anchor = attrOf(attrs, "text-anchor") ?? "start";
    const textLength = attrOf(attrs, "textLength");
    const dataCap = attrOf(attrs, "data-cap");
    const estimated = Array.from(label).length * size * 0.62;
    const width =
      textLength !== null
        ? Number(textLength)
        : dataCap !== null
          ? Math.min(estimated, Number(dataCap))
          : estimated;
    const left = anchor === "start" ? x : x - width / 2;
    const right = left + width;
    const top = y - size * 0.8;
    const bottom = y + size * 0.25;
    const overlapsHorizontally = right > imageX && left < imageX + imageWidth;
    const overlapsVertically = bottom > imageY && top < imageY + imageHeight;
    expect(
      overlapsHorizontally && overlapsVertically,
      `metric overlaps image: ${label}`,
    ).toBe(false);
  }
}
