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
    expect(struck).toContain("60 089 ₽");
    expect(struck).toContain("323 ставки");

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
});
