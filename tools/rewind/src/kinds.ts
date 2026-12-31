// Утверждённая разметка форматов 2026 года (PER-951, 2026-12-30):
// 8 канонических категорий kind и 4 разовые сходки с kind = "".

export const KIND_SLUGS = [
  "quiz",
  "seasonal",
  "jazz",
  "concert",
  "outdoors",
  "barhopping",
  "book_club",
  "murino",
] as const;

export type KindSlug = (typeof KIND_SLUGS)[number];

export const KIND_LABELS: Readonly<Record<KindSlug, string>> = {
  quiz: "Квизы",
  seasonal: "Сезонная сходка",
  jazz: "Джазогуфики",
  concert: "Концерты",
  outdoors: "Выезды на природу",
  barhopping: "Бархоппинг",
  book_club: "Книжный клуб",
  murino: "Муринская сходка",
};

// Порядок словаря kind в community.meetups.by_kind и в favorite_kinds.
export const KIND_CANONICAL_ORDER: readonly KindSlug[] = [
  "quiz",
  "seasonal",
  "jazz",
  "concert",
  "outdoors",
  "barhopping",
  "book_club",
  "murino",
];

// Фиксированный приоритет разрешения ничьей роли (спецификация 5.1, п. 1):
// murino > jazz > book_club > barhopping > outdoors > concert > seasonal > quiz.
export const KIND_TIE_PRIORITY: readonly KindSlug[] = [
  "murino",
  "jazz",
  "book_club",
  "barhopping",
  "outdoors",
  "concert",
  "seasonal",
  "quiz",
];

export const KIND_ELIGIBLE_MIN_COUNT = 2;

export function isKindSlug(value: unknown): value is KindSlug {
  return (
    typeof value === "string" &&
    (KIND_SLUGS as readonly string[]).includes(value)
  );
}

export function kindLabel(slug: KindSlug): string {
  return KIND_LABELS[slug];
}

export function isKindSlugOrEmpty(value: unknown): value is KindSlug | "" {
  return value === "" || isKindSlug(value);
}
