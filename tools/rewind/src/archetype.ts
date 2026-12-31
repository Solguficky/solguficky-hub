import { KIND_CANONICAL_ORDER, type KindSlug } from "./kinds.js";
import type {
  AccentSlug,
  ArchetypeOverride,
  EdgeCase,
  PersonalSnapshot,
  Portrait,
} from "./types.js";

// Детерминированный каталог 40 портретов Rewind 2026 (PER-982, монтажная
// 31.12.2026). Условия, имена, аксессуары, реплики Гуфена и порядок примерки
// зафиксированы в docs/product/future/rewind-2026.md §5.1 и в рабочем
// каталоге rewind-2026-portraits.md. Ручной образ (archetype_overrides)
// всегда стоит первым, даже если автоматических портретов нет.

export type AttendedMeetupForArchetype = {
  kind_slug: KindSlug | "";
  tags: readonly string[];
  date: string;
};

export type ArchetypeContext = {
  identityId: string;
  edgeCase: EdgeCase;
  attendedMeetups: readonly AttendedMeetupForArchetype[];
  kindTotals?: ReadonlyMap<KindSlug, number>;
  tagTotals?: ReadonlyMap<string, number>;
  auction: PersonalSnapshot["auction"] | null;
  override?: ArchetypeOverride;
};

export type BuiltArchetype = Portrait;

type PortraitGroup =
  "combination" | "auction" | "tradition" | "one_meetup" | "own";

type MatchInput = {
  attendedCount: number;
  dates: ReadonlySet<string>;
  kinds: ReadonlyMap<KindSlug, number>;
  tags: ReadonlySet<string>;
  gamingQuizzes: number;
  auction: PersonalSnapshot["auction"] | null;
  bidsCount: number;
  purchasesCount: number;
  creator: boolean;
  guessedCount: number;
  nominationsGuessed: number;
};

type PortraitDefinition = {
  number: string;
  code: string;
  title: string;
  quote: string;
  condition: string;
  hat: string;
  props: readonly string[];
  palette: string;
  accent_slug: AccentSlug;
  group: PortraitGroup;
  matches: (input: MatchInput) => boolean;
};

const HALLOWEEN = "2026-10-31";
const COTTAGE = "2026-07-18";
const DND = "2026-02-28";
const MURINO = "2026-03-01";
const LIGHTHOUSE = "2026-02-08";
const FOREST = "2026-09-05";
const GARAGESALE = "2026-06-14";
const JUNE_MEETUP = "2026-06-21";
const NEW_YEAR = "2026-12-26";
const CONCERT_ONE = "2026-02-06";
const CONCERT_TWO = "2026-02-20";

const kindCount = (input: MatchInput, slug: KindSlug): number =>
  input.kinds.get(slug) ?? 0;
const hasDate = (input: MatchInput, date: string): boolean =>
  input.dates.has(date);
const isHalloween = (input: MatchInput): boolean => hasDate(input, HALLOWEEN);
const hasMusic = (input: MatchInput): boolean =>
  kindCount(input, "concert") >= 1;
const hasJazz = (input: MatchInput): boolean => kindCount(input, "jazz") >= 1;
const hasBooks = (input: MatchInput): boolean =>
  kindCount(input, "book_club") >= 1;
const hasBars = (input: MatchInput): boolean =>
  kindCount(input, "barhopping") >= 1;
const hasQuiz = (input: MatchInput): boolean => kindCount(input, "quiz") >= 1;

const CATALOG: readonly PortraitDefinition[] = [
  {
    number: "01",
    code: "book_baron",
    title: "Книжный барон",
    quote: "Книги — от корки до корки. А бархоппинг? От бара до бара!",
    condition: "2 клуба · 2 маршрута",
    hat: "берет с пером",
    props: ["книга", "бокал"],
    palette: "book_club",
    accent_slug: "book_club",
    group: "combination",
    matches: (i) =>
      kindCount(i, "book_club") >= 2 && kindCount(i, "barhopping") >= 2,
  },
  {
    number: "02",
    code: "murino_mage",
    title: "Муринский маг",
    quote: "В субботу — бросок на ловкость. В воскресенье — бросок на диван.",
    condition: "D&D · Мурино",
    hat: "колпак",
    props: ["двадцатигранник"],
    palette: "murino",
    accent_slug: "murino",
    group: "combination",
    matches: (i) => hasDate(i, DND) && hasDate(i, MURINO),
  },
  {
    number: "03",
    code: "jack_of_all_trades",
    title: "Мастер на все руки",
    quote: "Одной рукой делаешь лоты. А другой? Ставишь через бота!",
    condition: "Лоты и ставки",
    hat: "берет с карандашом",
    props: ["кисть", "номерок"],
    palette: "auction",
    accent_slug: "auction",
    group: "combination",
    matches: (i) => i.creator && i.bidsCount >= 1,
  },
  {
    number: "04",
    code: "jazz_barhopper",
    title: "Джазовый бархоппер",
    quote: "Сначала идём в такт. Потом — по маршруту. Бабочку оставим?",
    condition: "Джаз · бархоппинг",
    hat: "цилиндр",
    props: ["труба", "бокал"],
    palette: "jazz",
    accent_slug: "jazz",
    group: "combination",
    matches: (i) => hasJazz(i) && hasBars(i),
  },
  {
    number: "05",
    code: "forest_scholar",
    title: "Лесной эрудит",
    quote: "Внимание, вопрос. Как выйти из леса? Минута пошла!",
    condition: "Лес · квиз",
    hat: "берет",
    props: ["ель", "карточка с вопросом"],
    palette: "outdoors",
    accent_slug: "outdoors",
    group: "combination",
    matches: (i) => hasDate(i, FOREST) && hasQuiz(i),
  },
  {
    number: "06",
    code: "murino_book_lover",
    title: "Муринский книголюб",
    quote: "Тут такая глава… Ставь чайник в Мурине. Сейчас обсудим.",
    condition: "Мурино · книги",
    hat: "берет",
    props: ["книга", "кружка"],
    palette: "book_club",
    accent_slug: "book_club",
    group: "combination",
    matches: (i) =>
      kindCount(i, "murino") >= 1 && kindCount(i, "book_club") >= 1,
  },
  {
    number: "07",
    code: "midnight_music_lover",
    title: "Полуночный меломан",
    quote: "С концерта — с гулом в ушах. С Хэллоуина — с мурашками!",
    condition: "Хэллоуин · концерт",
    hat: "наушники",
    props: ["летучая мышь", "билет"],
    palette: "seasonal",
    accent_slug: "seasonal",
    group: "combination",
    matches: (i) => isHalloween(i) && hasMusic(i),
  },
  {
    number: "08",
    code: "spell_connoisseur",
    title: "Знаток заклинаний",
    quote:
      "На квизе вспоминай ответ. А если выпадет двадцать? Ой, это за другим столом.",
    condition: "D&D · игровой квиз",
    hat: "колпак",
    props: ["кубик", "геймпад"],
    palette: "community",
    accent_slug: "community",
    group: "combination",
    matches: (i) => hasDate(i, DND) && i.gamingQuizzes >= 1,
  },
  {
    number: "09",
    code: "finale_guest",
    title: "Гость финала",
    quote: "В боте — твои ставки. На Хэллоуине — ты. Полный комплект!",
    condition: "Хэллоуин · торги",
    hat: "ведьмин колпак",
    props: ["номерок", "молоток"],
    palette: "auction",
    accent_slug: "auction",
    group: "combination",
    matches: (i) => isHalloween(i) && i.bidsCount >= 1,
  },
  {
    number: "10",
    code: "golden_hands",
    title: "Золотые руки",
    quote: "Вижу знакомый почерк. Это ведь твоя работа? Спасибо за неё!",
    condition: "Автор лотов",
    hat: "берет с карандашом",
    props: ["кисть"],
    palette: "auction",
    accent_slug: "auction",
    group: "auction",
    matches: (i) => i.creator,
  },
  {
    number: "11",
    code: "auction_oracle",
    title: "Оракул аукциона",
    quote: "Я ещё молоток не поднял, а ты уже знаешь, чем всё закончится.",
    condition: "Точные прогнозы",
    hat: "колпак с месяцем",
    props: ["хрустальный шар"],
    palette: "auction",
    accent_slug: "auction",
    group: "auction",
    matches: (i) => i.guessedCount >= 2,
  },
  {
    number: "12",
    code: "sure_eye",
    title: "Верный глаз",
    quote: "Я тут глазом моргнуть не успел. А у тебя уже попадание в точку!",
    condition: "1 точный прогноз",
    hat: "цилиндр",
    props: ["мишень"],
    palette: "auction",
    accent_slug: "auction",
    group: "auction",
    matches: (i) => i.guessedCount === 1,
  },
  {
    number: "13",
    code: "lot_collector",
    title: "Собиратель лотов",
    quote: "Я тут полку примеряю. Кажется, для твоих лотов пора брать пошире.",
    condition: "Несколько покупок",
    hat: "цилиндр",
    props: ["две коробки"],
    palette: "auction",
    accent_slug: "auction",
    group: "auction",
    matches: (i) => i.purchasesCount >= 2,
  },
  {
    number: "14",
    code: "lucky_buyer",
    title: "Счастливый покупатель",
    quote: "Слышу «Продано!». Смотрю, кому досталось. Так это же тебе!",
    condition: "1 покупка",
    hat: "берет",
    props: ["коробка", "ключ"],
    palette: "auction",
    accent_slug: "auction",
    group: "auction",
    matches: (i) => i.purchasesCount === 1,
  },
  {
    number: "15",
    code: "nomination_hero",
    title: "Герой номинации",
    quote: "А теперь читаю номинации. О, знакомое имя! Твоё.",
    condition: "Номинация аукциона",
    hat: "цилиндр",
    props: ["розетка со звездой"],
    palette: "auction",
    accent_slug: "auction",
    group: "auction",
    // Источник — auction_result (participant_id = identity_id, guessed = true):
    // в снимке это непустой predictions.nominations_guessed; имя участника
    // есть в списке победителей хотя бы одной номинации по итогам торгов.
    matches: (i) =>
      i.auction?.predictions !== null &&
      i.auction?.predictions !== undefined &&
      i.nominationsGuessed >= 1,
  },
  {
    number: "16",
    code: "lot_hunter",
    title: "Охотник за лотами",
    quote: "Раз… Два… О, твоя ставка! Тогда считаю заново.",
    condition: "Участник торгов",
    hat: "цилиндр с бабочкой",
    props: ["номерок"],
    palette: "auction",
    accent_slug: "auction",
    group: "auction",
    matches: (i) => i.bidsCount >= 1,
  },
  {
    number: "17",
    code: "jazz_dandy",
    title: "Джазовый франт",
    quote: "Два раза джаз. Два раза приоделись. Я вот бабочку так и не снял.",
    condition: "2 джазовых вечера",
    hat: "цилиндр",
    props: ["бабочка", "труба"],
    palette: "jazz",
    accent_slug: "jazz",
    group: "tradition",
    matches: (i) => kindCount(i, "jazz") >= 2,
  },
  {
    number: "18",
    code: "bar_helmsman",
    title: "Штурман баров",
    quote:
      "Весной на карте восемь точек. Осенью ещё семь. Мне уже нужен атлас.",
    condition: "2 маршрута",
    hat: "берет",
    props: ["карта", "компас"],
    palette: "barhopping",
    accent_slug: "barhopping",
    group: "tradition",
    matches: (i) => kindCount(i, "barhopping") >= 2,
  },
  {
    number: "19",
    code: "book_soul",
    title: "Книжная душа",
    quote: "В этом году у нас с тобой уже две главы. Когда пишем третью?",
    condition: "2 книжных клуба",
    hat: "берет",
    props: ["две книги"],
    palette: "book_club",
    accent_slug: "book_club",
    group: "tradition",
    matches: (i) => kindCount(i, "book_club") >= 2,
  },
  {
    number: "20",
    code: "game_connoisseur",
    title: "Игровой знаток",
    quote: "Один вопрос у нашей команды всегда с собой. Где стрим, Гуфовский?",
    condition: "2 игровых квиза",
    hat: "наушники",
    props: ["геймпад"],
    palette: "quiz",
    accent_slug: "quiz",
    group: "tradition",
    matches: (i) => i.gamingQuizzes >= 2,
  },
  {
    number: "21",
    code: "walking_encyclopedia",
    title: "Ходячая энциклопедия",
    quote:
      "У меня последний вопрос. Кто был на всех трёх квизах? Ответ передо мной.",
    condition: "3 квиза",
    hat: "цилиндр",
    props: ["книга", "карточка с вопросом"],
    palette: "quiz",
    accent_slug: "quiz",
    group: "tradition",
    matches: (i) => kindCount(i, "quiz") >= 3,
  },
  {
    number: "22",
    code: "february_music_lover",
    title: "Февральский меломан",
    quote:
      "Между концертами две недели. Самый длинный антракт за весь февраль.",
    condition: "2 концерта",
    hat: "наушники",
    props: ["два билета"],
    palette: "concert",
    accent_slug: "concert",
    group: "tradition",
    matches: (i) => hasDate(i, CONCERT_ONE) && hasDate(i, CONCERT_TWO),
  },
  {
    number: "23",
    code: "nature_friend",
    title: "Друг природы",
    quote:
      "В феврале — к маяку. В сентябре — в лес. Что берём в следующий раз?",
    condition: "Маяк · лес",
    hat: "берет",
    props: ["маяк", "ель"],
    palette: "outdoors",
    accent_slug: "outdoors",
    group: "tradition",
    matches: (i) => hasDate(i, LIGHTHOUSE) && hasDate(i, FOREST),
  },
  {
    number: "24",
    code: "two_seasons_guest",
    title: "Гость двух сезонов",
    quote: "Летом сняли целый дом. Осенью — квартиру. Ты с нами оба раза!",
    condition: "Коттедж · Хэллоуин",
    hat: "наушники",
    props: ["ключ", "тыква"],
    palette: "seasonal",
    accent_slug: "seasonal",
    group: "tradition",
    matches: (i) => hasDate(i, COTTAGE) && isHalloween(i),
  },
  {
    number: "25",
    code: "halloween_guest",
    title: "Гость Хэллоуина",
    quote: "Зашли на сходку в октябре. А разошлись мы уже в ноябре.",
    condition: "31 октября · Петроградка",
    hat: "колпак с летучей мышью",
    props: [],
    palette: "seasonal",
    accent_slug: "seasonal",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && isHalloween(i),
  },
  {
    number: "26",
    code: "cottage_music_lover",
    title: "Дачный меломан",
    quote:
      "Сняли дом на пару дней. А в плейлисте 55 треков. Хорошо, что с ночёвкой!",
    condition: "18 июля · коттедж",
    hat: "наушники",
    props: ["ключ"],
    palette: "seasonal",
    accent_slug: "seasonal",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasDate(i, COTTAGE),
  },
  {
    number: "27",
    code: "adventurer",
    title: "Искатель приключений",
    quote:
      "Шесть игроков и мастер. А я? Я слежу, чтобы кубик не ушёл под шкаф.",
    condition: "28 февраля · D&D",
    hat: "колпак",
    props: ["кубик в правой руке"],
    palette: "community",
    accent_slug: "community",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasDate(i, DND),
  },
  {
    number: "28",
    code: "murino_guest",
    title: "Муринский гость",
    quote:
      "Как узнать, что ты на месте? Очень просто. Тебе говорят «Разувайся».",
    condition: "1 марта · Мурино",
    hat: "берет",
    props: ["кружка чая"],
    palette: "murino",
    accent_slug: "murino",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasDate(i, MURINO),
  },
  {
    number: "29",
    code: "lighthouse_keeper",
    title: "Смотритель маяка",
    quote: "В феврале рано темнеет. Хорошо, что мы с тобой знаем, где маяк.",
    condition: "8 февраля · маяк",
    hat: "зимняя шапка",
    props: ["маяк"],
    palette: "outdoors",
    accent_slug: "outdoors",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasDate(i, LIGHTHOUSE),
  },
  {
    number: "30",
    code: "forest_guest",
    title: "Лесной гость",
    quote: "За городом я наконец снял наушники. Там и так всё шуршит.",
    condition: "5 сентября · лес",
    hat: "берет",
    props: ["ёлочка"],
    palette: "outdoors",
    accent_slug: "outdoors",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasDate(i, FOREST),
  },
  {
    number: "31",
    code: "bargain_hunter",
    title: "Охотник за находками",
    quote: "Я сюда просто посмотреть. Кстати, а вот это ещё свободно?",
    condition: "14 июня · гаражсейл",
    hat: "берет",
    props: ["ценник со звездой"],
    palette: "community",
    accent_slug: "community",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasDate(i, GARAGESALE),
  },
  {
    number: "32",
    code: "june_guest",
    title: "Июньский гость",
    quote: "Планы на 21 июня? Увидеться. Сбылось!",
    condition: "21 июня",
    hat: "берет",
    props: ["календарь с числом 21"],
    palette: "community",
    accent_slug: "community",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasDate(i, JUNE_MEETUP),
  },
  {
    number: "33",
    code: "new_year_guest",
    title: "Новогодний гость",
    quote: "До Нового года ещё почти неделя. А мы уже вместе!",
    condition: "26 декабря · мини-сходка",
    hat: "шапка с помпоном",
    props: ["какао", "подарок"],
    palette: "community",
    accent_slug: "community",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasDate(i, NEW_YEAR),
  },
  {
    number: "34",
    code: "quiz_connoisseur",
    title: "Знаток квизов",
    quote: "Сейчас будет вопрос без вариантов ответа. Когда ещё сыграем?",
    condition: "Квиз",
    hat: "берет",
    props: ["карточка с вопросом"],
    palette: "quiz",
    accent_slug: "quiz",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasQuiz(i),
  },
  {
    number: "35",
    code: "jazz_friend",
    title: "Друг джаза",
    quote: "У музыкантов всё начинается с первой ноты. У меня — с бабочки.",
    condition: "Джазогуфики",
    hat: "цилиндр",
    props: ["нота"],
    palette: "jazz",
    accent_slug: "jazz",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasJazz(i),
  },
  {
    number: "36",
    code: "concert_guest",
    title: "Концертный гость",
    quote: "Люблю этот момент, когда со сцены кричат… «Теперь вы!»",
    condition: "Концерт",
    hat: "наушники",
    props: ["билет"],
    palette: "concert",
    accent_slug: "concert",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasMusic(i),
  },
  {
    number: "37",
    code: "bookmark_person",
    title: "Человек с закладкой",
    quote: "На какой странице закончилась книга? А разговор-то ещё идёт.",
    condition: "Книжный клуб",
    hat: "берет с пером",
    props: ["книга"],
    palette: "book_club",
    accent_slug: "book_club",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasBooks(i),
  },
  {
    number: "38",
    code: "city_helmsman",
    title: "Городской штурман",
    quote: "Где следующая точка? Придержи мой монокль. Сейчас разверну карту.",
    condition: "Бархоппинг",
    hat: "берет",
    props: ["карта"],
    palette: "barhopping",
    accent_slug: "barhopping",
    group: "one_meetup",
    matches: (i) => i.attendedCount === 1 && hasBars(i),
  },
  {
    number: "39",
    code: "own_person",
    title: "Свой человек",
    quote: "Я уже по привычке оставляю тебе место. Вот тут, рядом.",
    condition: "На наших сходках",
    hat: "новогодняя шапка",
    props: ["шарф", "машущая рука"],
    palette: "community",
    accent_slug: "community",
    group: "own",
    matches: (i) => i.attendedCount >= 5,
  },
  {
    number: "40",
    code: "kind_acquaintance",
    title: "Добрый знакомый",
    quote: "Вроде только попрощались. А я снова машу тебе. Привет!",
    condition: "Наши встречи",
    hat: "цилиндр",
    props: ["два билета"],
    palette: "community",
    accent_slug: "community",
    group: "own",
    // Заполняет случай 2–4 встреч, когда больше ничего не подошло;
    // добавляется отдельно в buildPortraitCandidates.
    matches: () => false,
  },
];

const CATALOG_BY_CODE = new Map(
  CATALOG.map((definition) => [definition.code, definition]),
);

// Порядок примерки из монтажной 31.12.2026:
// 01–09, 10, 21, 17–20, 22–24, 11–16, 25–38, 39–40.
const PRIORITY_CODES: readonly string[] = [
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
  "walking_encyclopedia",
  "jazz_dandy",
  "bar_helmsman",
  "book_soul",
  "game_connoisseur",
  "february_music_lover",
  "nature_friend",
  "two_seasons_guest",
  "auction_oracle",
  "sure_eye",
  "lot_collector",
  "lucky_buyer",
  "nomination_hero",
  "lot_hunter",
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

export const PORTRAIT_CATALOG: readonly Portrait[] = CATALOG.map(
  (definition) => ({
    code: definition.code,
    source: "generated" as const,
    title: definition.title,
    subtitle: definition.quote,
    accent_slug: definition.accent_slug,
    hat: definition.hat,
    props: [...definition.props],
    palette: definition.palette,
    tag: definition.condition,
  }),
);

export const PORTRAIT_NUMBERS: Readonly<Record<string, string>> =
  Object.fromEntries(
    CATALOG.map((definition) => [definition.code, definition.number]),
  );

export const PORTRAIT_PRIORITY_CODES: readonly string[] = [...PRIORITY_CODES];

function portraitOf(
  definition: PortraitDefinition,
  source: Portrait["source"],
): Portrait {
  return {
    code: definition.code,
    source,
    title: definition.title,
    subtitle: definition.quote,
    accent_slug: definition.accent_slug,
    hat: definition.hat,
    props: [...definition.props],
    palette: definition.palette,
    tag: definition.condition,
  };
}

function overridePortrait(override: ArchetypeOverride): Portrait {
  return {
    code: override.code,
    source: "override",
    title: override.title,
    subtitle: override.subtitle,
    accent_slug: override.accent_slug,
    hat: override.hat ?? "",
    props: override.props === undefined ? [] : [...override.props],
    palette:
      override.palette === undefined || override.palette === ""
        ? override.accent_slug
        : override.palette,
    tag: override.tag ?? "",
  };
}

function matchInput(context: ArchetypeContext): MatchInput {
  const kinds = new Map<KindSlug, number>();
  const dates = new Set<string>();
  const tags = new Set<string>();
  let gamingQuizzes = 0;
  for (const meetup of context.attendedMeetups) {
    dates.add(meetup.date);
    if (meetup.kind_slug !== "") {
      kinds.set(meetup.kind_slug, (kinds.get(meetup.kind_slug) ?? 0) + 1);
    }
    for (const tag of meetup.tags) tags.add(tag);
    if (meetup.kind_slug === "quiz" && meetup.tags.includes("gaming_quiz")) {
      gamingQuizzes += 1;
    }
  }
  const auction = context.auction;
  const bidsCount = auction?.bidding?.bids_count ?? 0;
  const purchasesCount = auction?.bidding?.purchases.length ?? 0;
  const predictions = auction?.predictions ?? null;
  return {
    attendedCount: context.attendedMeetups.length,
    dates,
    kinds,
    tags,
    gamingQuizzes,
    auction,
    bidsCount,
    purchasesCount,
    creator: auction?.creator !== null && auction?.creator !== undefined,
    guessedCount: predictions?.guessed_count ?? 0,
    nominationsGuessed: predictions?.nominations_guessed.length ?? 0,
  };
}

export function buildPortraitCandidates(
  context: ArchetypeContext,
): BuiltArchetype[] {
  const input = matchInput(context);
  const catalogCandidates: Portrait[] = [];
  for (const code of PRIORITY_CODES) {
    if (code === "kind_acquaintance") continue;
    const definition = CATALOG_BY_CODE.get(code);
    if (definition === undefined) continue;
    if (definition.matches(input)) {
      catalogCandidates.push(portraitOf(definition, "generated"));
    }
  }
  if (
    input.attendedCount >= 2 &&
    input.attendedCount <= 4 &&
    catalogCandidates.length === 0
  ) {
    const fallback = CATALOG_BY_CODE.get("kind_acquaintance");
    if (fallback !== undefined) {
      catalogCandidates.push(portraitOf(fallback, "generated"));
    }
  }
  if (context.override !== undefined) {
    return [overridePortrait(context.override), ...catalogCandidates];
  }
  return catalogCandidates;
}

export function buildArchetype(
  context: ArchetypeContext,
): BuiltArchetype | null {
  return buildPortraitCandidates(context)[0] ?? null;
}

// Проверка, что разметка kind не изменилась внезапно: канонический порядок
// используется в community.meetups.by_kind и favorite_kinds.
export const canonicalKindOrder: readonly KindSlug[] = KIND_CANONICAL_ORDER;
