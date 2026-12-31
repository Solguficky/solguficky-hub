import type { Portrait } from "./schema.js";

// Визуальный каталог 40 портретов (PER-977/PER-982, PER-978): снимок несёт
// человекочитаемые hat/props/palette/tag, а здесь стабильный code (или
// безопасные дефолты для source = "override") переводится в ключи скина
// маскота Гуфена: actor, hat, номер палитры и два слота предметов.
export const portraitCodes: readonly string[] = [
  "book_baron",
  "murino_mage",
  "jack_of_all_trades",
  "jazz_barhopper",
  "forest_scholar",
  "murino_book_lover",
  "midnight_music_lover",
  "spell_connoisseur",
  "finale_guest",
  "golden_hands",
  "auction_oracle",
  "sure_eye",
  "lot_collector",
  "lucky_buyer",
  "nomination_hero",
  "lot_hunter",
  "jazz_dandy",
  "bar_helmsman",
  "book_soul",
  "game_connoisseur",
  "walking_encyclopedia",
  "february_music_lover",
  "nature_friend",
  "two_seasons_guest",
  "halloween_guest",
  "cottage_music_lover",
  "adventurer",
  "murino_guest",
  "lighthouse_keeper",
  "forest_guest",
  "bargain_hunter",
  "june_guest",
  "new_year_guest",
  "quiz_connoisseur",
  "jazz_friend",
  "concert_guest",
  "bookmark_person",
  "city_helmsman",
  "own_person",
  "kind_acquaintance",
];

export type PortraitSkin = {
  actor: string;
  hat: string;
  color: number;
  left: string;
  right: string;
};

export const portraitColors: ReadonlyArray<readonly [string, string, string]> =
  [
    ["#ffecaf", "#ff946f", "#9fcde9"],
    ["#bdf3da", "#7cb7fa", "#ffc947"],
    ["#dcd5ff", "#b087f9", "#ffdc91"],
    ["#ffe398", "#ff9675", "#a0e5d7"],
    ["#ffbf90", "#ad8bea", "#ffe899"],
    ["#a8e8f4", "#c9a1f2", "#fff0af"],
  ];

const skins: Readonly<Record<string, PortraitSkin>> = {
  book_baron: {
    actor: "books",
    hat: "beret",
    color: 1,
    left: "book",
    right: "drink",
  },
  murino_mage: {
    actor: "murino",
    hat: "witch",
    color: 2,
    left: "die",
    right: "-",
  },
  jack_of_all_trades: {
    actor: "maker",
    hat: "beret",
    color: 2,
    left: "brush",
    right: "paddle",
  },
  jazz_barhopper: {
    actor: "jazzbar",
    hat: "hat",
    color: 3,
    left: "horn",
    right: "drink",
  },
  forest_scholar: {
    actor: "forestquiz",
    hat: "beret",
    color: 1,
    left: "tree",
    right: "question",
  },
  murino_book_lover: {
    actor: "homebook",
    hat: "beret",
    color: 3,
    left: "book",
    right: "mug",
  },
  midnight_music_lover: {
    actor: "night",
    hat: "phones",
    color: 4,
    left: "bat",
    right: "ticket",
  },
  spell_connoisseur: {
    actor: "spell",
    hat: "witch",
    color: 5,
    left: "die",
    right: "pad",
  },
  finale_guest: {
    actor: "hammer",
    hat: "witch",
    color: 4,
    left: "paddle",
    right: "hammer",
  },
  golden_hands: {
    actor: "artisan",
    hat: "beret",
    color: 3,
    left: "brush",
    right: "-",
  },
  auction_oracle: {
    actor: "oracle",
    hat: "witch",
    color: 5,
    left: "-",
    right: "crystal",
  },
  sure_eye: {
    actor: "target",
    hat: "hat",
    color: 1,
    left: "-",
    right: "target",
  },
  lot_collector: {
    actor: "collection",
    hat: "hat",
    color: 4,
    left: "gift",
    right: "box",
  },
  lucky_buyer: {
    actor: "buyer",
    hat: "beret",
    color: 0,
    left: "box",
    right: "key",
  },
  nomination_hero: {
    actor: "nom",
    hat: "hat",
    color: 2,
    left: "-",
    right: "ribbon",
  },
  lot_hunter: {
    actor: "auction",
    hat: "hat",
    color: 1,
    left: "-",
    right: "paddle",
  },
  jazz_dandy: { actor: "gigs", hat: "hat", color: 3, left: "-", right: "horn" },
  bar_helmsman: {
    actor: "nav",
    hat: "beret",
    color: 0,
    left: "map",
    right: "compass",
  },
  book_soul: {
    actor: "reader",
    hat: "beret",
    color: 2,
    left: "book",
    right: "bluebook",
  },
  game_connoisseur: {
    actor: "games",
    hat: "phones",
    color: 1,
    left: "-",
    right: "pad",
  },
  walking_encyclopedia: {
    actor: "trivia",
    hat: "hat",
    color: 5,
    left: "book",
    right: "question",
  },
  february_music_lover: {
    actor: "live",
    hat: "phones",
    color: 4,
    left: "ticket",
    right: "ticket",
  },
  nature_friend: {
    actor: "hiker",
    hat: "beret",
    color: 1,
    left: "light",
    right: "tree",
  },
  two_seasons_guest: {
    actor: "season",
    hat: "phones",
    color: 0,
    left: "key",
    right: "pumpkin",
  },
  halloween_guest: {
    actor: "spooky",
    hat: "witch",
    color: 4,
    left: "-",
    right: "-",
  },
  cottage_music_lover: {
    actor: "cottage",
    hat: "phones",
    color: 1,
    left: "key",
    right: "-",
  },
  adventurer: {
    actor: "party",
    hat: "witch",
    color: 3,
    left: "-",
    right: "die",
  },
  murino_guest: {
    actor: "home",
    hat: "beret",
    color: 4,
    left: "mug",
    right: "-",
  },
  lighthouse_keeper: {
    actor: "beacon",
    hat: "cap",
    color: 5,
    left: "light",
    right: "-",
  },
  forest_guest: {
    actor: "woods",
    hat: "beret",
    color: 1,
    left: "-",
    right: "tree",
  },
  bargain_hunter: {
    actor: "sale",
    hat: "beret",
    color: 3,
    left: "tag",
    right: "-",
  },
  june_guest: {
    actor: "june",
    hat: "beret",
    color: 0,
    left: "-",
    right: "calendar",
  },
  new_year_guest: {
    actor: "winter",
    hat: "cap",
    color: 0,
    left: "mug",
    right: "gift",
  },
  quiz_connoisseur: {
    actor: "quiz",
    hat: "beret",
    color: 5,
    left: "-",
    right: "question",
  },
  jazz_friend: {
    actor: "jazz",
    hat: "hat",
    color: 3,
    left: "-",
    right: "music",
  },
  concert_guest: {
    actor: "concert",
    hat: "phones",
    color: 2,
    left: "ticket",
    right: "-",
  },
  bookmark_person: {
    actor: "bookworm",
    hat: "beret",
    color: 3,
    left: "book",
    right: "-",
  },
  city_helmsman: {
    actor: "city",
    hat: "beret",
    color: 1,
    left: "map",
    right: "-",
  },
  own_person: { actor: "regular", hat: "cap", color: 0, left: "-", right: "-" },
  kind_acquaintance: {
    actor: "friends",
    hat: "hat",
    color: 5,
    left: "ticket",
    right: "ticket",
  },
};

const paletteToColor: Readonly<Record<string, number>> = {
  book_club: 0,
  murino: 1,
  auction: 2,
  jazz: 3,
  outdoors: 4,
  seasonal: 5,
  quiz: 0,
  barhopping: 1,
  concert: 3,
  community: 4,
};

const hatByText: ReadonlyArray<readonly [string, string]> = [
  ["карандаш", "beret"],
  ["перо", "beret"],
  ["берет", "beret"],
  ["колпак", "witch"],
  ["цилиндр", "hat"],
  ["наушник", "phones"],
  ["шапк", "cap"],
];

const propByText: ReadonlyArray<readonly [string, string]> = [
  ["двадцатигран", "die"],
  ["кубик", "die"],
  ["хрустальн", "crystal"],
  ["карточк", "question"],
  ["ценник", "tag"],
  ["календар", "calendar"],
  ["розетк", "ribbon"],
  ["летуч", "bat"],
  ["коробк", "box"],
  ["подар", "gift"],
  ["кружк", "mug"],
  ["бокал", "drink"],
  ["кисть", "brush"],
  ["номерок", "paddle"],
  ["труб", "horn"],
  ["ёлк", "tree"],
  ["елк", "tree"],
  ["геймпад", "pad"],
  ["молот", "hammer"],
  ["мишен", "target"],
  ["ключ", "key"],
  ["карт", "map"],
  ["компас", "compass"],
  ["маяк", "light"],
  ["тыкв", "pumpkin"],
  ["нот", "music"],
  ["книг", "book"],
  ["билет", "ticket"],
];

function mapHat(text: string): string {
  const normalized = text.toLocaleLowerCase("ru");
  for (const [needle, hat] of hatByText) {
    if (normalized.includes(needle)) return hat;
  }
  return "beret";
}

function mapProps(props: readonly string[]): [string, string] {
  const mapped: string[] = [];
  for (const prop of props) {
    const normalized = prop.toLocaleLowerCase("ru");
    if (normalized.includes("две книг")) {
      mapped.push("book", "bluebook");
      continue;
    }
    if (normalized.includes("две коробк")) {
      mapped.push("gift", "box");
      continue;
    }
    const found = propByText.find(([needle]) => normalized.includes(needle));
    if (found !== undefined) mapped.push(found[1]);
  }
  const left = mapped[0] ?? "-";
  const right = mapped[1] ?? "-";
  return [left, right];
}

export function portraitSkinOf(portrait: Portrait): PortraitSkin {
  const known = skins[portrait.code];
  if (known !== undefined) return known;
  const normalizedHat = portrait.hat.trim();
  const props = mapProps(portrait.props);
  return {
    actor: "",
    hat: normalizedHat === "" ? "beret" : mapHat(normalizedHat),
    color:
      paletteToColor[portrait.palette] ??
      paletteToColor[portrait.accent_slug] ??
      2,
    left: props[0],
    right: props[1],
  };
}

export function portraitPalette(
  portrait: Portrait,
): readonly [string, string, string] {
  const { color } = portraitSkinOf(portrait);
  return portraitColors[color] ?? portraitColors[0]!;
}

export function portraitTitleLines(title: string): [string, string] {
  const trimmed = title.trim();
  const space = trimmed.indexOf(" ");
  if (space === -1) return [trimmed, ""];
  return [trimmed.slice(0, space), trimmed.slice(space + 1)];
}
