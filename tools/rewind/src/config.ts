import { isKindSlug, isKindSlugOrEmpty, KIND_LABELS } from "./kinds.js";
import {
  imageAssetPattern,
  isChatCounterKey,
  isPlainObject,
  isValidChatCounterNote,
  isValidImageAsset,
} from "./snapshot.js";
import {
  type AccentSlug,
  type ArchetypeOverride,
  type CuratedConfig,
  type CuratedFacts,
  type MeetupAnnotation,
  REWIND_FROZEN_AT,
  REWIND_YEAR,
} from "./types.js";

export class ConfigError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(
      `курируемый конфиг не принят:\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
    );
    this.name = "ConfigError";
    this.problems = problems;
  }
}

function isAccentSlug(value: unknown): value is AccentSlug {
  return value === "auction" || value === "community" || isKindSlug(value);
}

function stringRecord(
  raw: unknown,
  name: string,
  problems: string[],
): Record<string, string> {
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) {
    problems.push(`${name}: нужен объект`);
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== "string" || value.trim() === "") {
      problems.push(`${name}[${key}]: нужна непустая строка`);
      continue;
    }
    result[key] = value;
  }
  return result;
}

function parseAnnotations(
  raw: unknown,
  problems: string[],
): Record<string, MeetupAnnotation> {
  if (!isPlainObject(raw)) {
    problems.push("meetup_annotations: нужен объект");
    return {};
  }
  const result: Record<string, MeetupAnnotation> = {};
  for (const [meetupId, value] of Object.entries(raw)) {
    if (!isPlainObject(value)) {
      problems.push(`meetup_annotations[${meetupId}]: нужен объект`);
      continue;
    }
    const slug = value["kind_slug"];
    const label = value["kind_label"];
    const tags = value["tags"];
    const override = value["public_title_override"];
    if (!isKindSlugOrEmpty(slug)) {
      problems.push(
        `meetup_annotations[${meetupId}].kind_slug: неизвестный kind`,
      );
    }
    if (typeof label !== "string") {
      problems.push(`meetup_annotations[${meetupId}].kind_label: нужна строка`);
    } else if (isKindSlug(slug) && label !== KIND_LABELS[slug]) {
      problems.push(
        `meetup_annotations[${meetupId}].kind_label: для ${slug} канонический вид — ${KIND_LABELS[slug]}`,
      );
    }
    if (
      !Array.isArray(tags) ||
      tags.some((tag) => typeof tag !== "string" || tag === "")
    ) {
      problems.push(`meetup_annotations[${meetupId}].tags: нужны строки`);
    }
    if (
      override !== undefined &&
      override !== null &&
      (typeof override !== "string" || override.trim() === "")
    ) {
      problems.push(
        `meetup_annotations[${meetupId}].public_title_override: нужна непустая строка или null`,
      );
    }
    if (
      isKindSlugOrEmpty(slug) &&
      typeof label === "string" &&
      Array.isArray(tags) &&
      tags.every((tag) => typeof tag === "string" && tag !== "") &&
      (override === undefined ||
        override === null ||
        (typeof override === "string" && override.trim() !== ""))
    ) {
      result[meetupId] = {
        kind_slug: slug,
        kind_label: label,
        tags: tags as string[],
        public_title_override: typeof override === "string" ? override : null,
      };
    }
  }
  return result;
}

function parseArchetypeOverrides(
  raw: unknown,
  problems: string[],
): Record<string, ArchetypeOverride> {
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) {
    problems.push("archetype_overrides: нужен объект");
    return {};
  }
  const result: Record<string, ArchetypeOverride> = {};
  for (const [identityId, value] of Object.entries(raw)) {
    if (!isPlainObject(value)) {
      problems.push(`archetype_overrides[${identityId}]: нужен объект`);
      continue;
    }
    const code = value["code"];
    const title = value["title"];
    const subtitle = value["subtitle"];
    const accent = value["accent_slug"];
    const hat = value["hat"];
    const props = value["props"];
    const palette = value["palette"];
    const tag = value["tag"];
    if (
      typeof code !== "string" ||
      typeof title !== "string" ||
      typeof subtitle !== "string" ||
      !isAccentSlug(accent) ||
      code.trim() === "" ||
      title.trim() === ""
    ) {
      problems.push(
        `archetype_overrides[${identityId}]: нужны code, title, subtitle и accent_slug`,
      );
      continue;
    }
    if (
      (hat !== undefined && typeof hat !== "string") ||
      (props !== undefined &&
        (!Array.isArray(props) ||
          props.some((item) => typeof item !== "string"))) ||
      (palette !== undefined &&
        (typeof palette !== "string" || palette.trim() === "")) ||
      (tag !== undefined && typeof tag !== "string")
    ) {
      problems.push(
        `archetype_overrides[${identityId}]: визуал hat/props/palette/tag неверной формы`,
      );
      continue;
    }
    if (
      title.includes("@") ||
      subtitle.includes("@") ||
      (typeof tag === "string" && tag.includes("@")) ||
      (typeof hat === "string" && hat.includes("@"))
    ) {
      problems.push(
        `archetype_overrides[${identityId}]: title и subtitle без @username`,
      );
      continue;
    }
    if (
      `${title} ${subtitle} ${typeof tag === "string" ? tag : ""} ${typeof hat === "string" ? hat : ""}`
        .toLowerCase()
        .includes("безмолвный пациент")
    ) {
      problems.push(
        `archetype_overrides[${identityId}]: типаж не должен ссылаться на «Безмолвного пациента»`,
      );
      continue;
    }
    result[identityId] = {
      code,
      title,
      subtitle,
      accent_slug: accent,
      ...(typeof hat === "string" ? { hat } : {}),
      ...(Array.isArray(props) ? { props: props as string[] } : {}),
      ...(typeof palette === "string" ? { palette } : {}),
      ...(typeof tag === "string" ? { tag } : {}),
    };
  }
  return result;
}

function numberField(
  raw: Record<string, unknown>,
  name: string,
  path: string,
  problems: string[],
  integer = false,
): number {
  const value = raw[name];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    problems.push(`${path}.${name}: нужно число`);
    return 0;
  }
  if (value < 0) {
    problems.push(`${path}.${name}: нужно неотрицательное число`);
    return 0;
  }
  if (integer && !Number.isInteger(value)) {
    problems.push(`${path}.${name}: нужно целое число`);
    return 0;
  }
  return value;
}

function parseFacts(raw: unknown, problems: string[]): CuratedFacts {
  if (!isPlainObject(raw)) {
    problems.push("curated_facts: нужен объект");
    return {
      donation_goal_rub: 0,
      highlights: {
        barhopping: {
          events_count: 0,
          bars_total: 0,
          bars_spring: 0,
          bars_autumn: 0,
          distance_km_min: 0,
          distance_km_max: 0,
        },
        cinema: {
          total_films: 0,
          by_event: { cottage: 0, halloween: 0, new_year_stream: 0 },
          roulette_titles: [],
        },
        music: {
          total_tracks: 0,
          unique_tracks: 0,
          playlists: { cottage: 0, halloween: 0 },
          top_artists: [],
          crossover_track: "",
          crossover_artists: [],
          genres_overall: [],
          genres_by_playlist: null,
        },
        quizzes: { team_name: "", games_count: 0, awards_note: null },
        secret_santa: { participants_count: 0 },
      },
      chat: {
        counters: [],
        dates_rhetorical: { question: "", answer: "" },
        do_in_advance_note: null,
      },
      conditional_stories: {
        oprichnik_goyda: { chat_mentions: 0, book_mentions: null },
        halloween: { duration_hours: 0, lectures: [], food_story: "" },
        dnd: { players_count: 0, has_gm: false },
      },
    };
  }
  const highlightsRaw = raw["highlights"];
  const chatRaw = raw["chat"];
  const storiesRaw = raw["conditional_stories"];
  if (!isPlainObject(highlightsRaw)) {
    problems.push("curated_facts.highlights: нужен объект");
  }
  if (!isPlainObject(chatRaw)) {
    problems.push("curated_facts.chat: нужен объект");
  }
  if (!isPlainObject(storiesRaw)) {
    problems.push("curated_facts.conditional_stories: нужен объект");
  }
  const highlights = isPlainObject(highlightsRaw) ? highlightsRaw : {};
  const barhopping = isPlainObject(highlights["barhopping"])
    ? highlights["barhopping"]
    : {};
  const cinema = isPlainObject(highlights["cinema"])
    ? highlights["cinema"]
    : {};
  const byEvent = isPlainObject(cinema["by_event"]) ? cinema["by_event"] : {};
  const music = isPlainObject(highlights["music"]) ? highlights["music"] : {};
  const playlists = isPlainObject(music["playlists"]) ? music["playlists"] : {};
  const quizzes = isPlainObject(highlights["quizzes"])
    ? highlights["quizzes"]
    : {};
  const secretSanta = isPlainObject(highlights["secret_santa"])
    ? highlights["secret_santa"]
    : {};
  const chat = isPlainObject(chatRaw) ? chatRaw : {};
  const dates = isPlainObject(chat["dates_rhetorical"])
    ? chat["dates_rhetorical"]
    : {};
  const stories = isPlainObject(storiesRaw) ? storiesRaw : {};
  const oprichnik = isPlainObject(stories["oprichnik_goyda"])
    ? stories["oprichnik_goyda"]
    : {};
  const halloween = isPlainObject(stories["halloween"])
    ? stories["halloween"]
    : {};
  const dnd = isPlainObject(stories["dnd"]) ? stories["dnd"] : {};

  const topArtists = Array.isArray(music["top_artists"])
    ? music["top_artists"]
    : [];
  const genresOverall = Array.isArray(music["genres_overall"])
    ? music["genres_overall"]
    : [];
  const genresByPlaylistRaw = music["genres_by_playlist"];
  const roulette = Array.isArray(cinema["roulette_titles"])
    ? cinema["roulette_titles"]
    : [];
  const countersRaw = Array.isArray(chat["counters"]) ? chat["counters"] : [];
  const lectures = Array.isArray(halloween["lectures"])
    ? halloween["lectures"]
    : [];

  const counters: CuratedFacts["chat"]["counters"] = [];
  for (const item of countersRaw) {
    if (!isPlainObject(item)) continue;
    const key = item["key"];
    if (!isChatCounterKey(key)) {
      problems.push("curated_facts.chat.counters: неизвестный key");
      continue;
    }
    const label = item["label"];
    const note = item["note"];
    if (typeof label !== "string") {
      problems.push("curated_facts.chat.counters: нужна строка label");
      continue;
    }
    if (note !== null && note !== undefined && typeof note !== "string") {
      problems.push("curated_facts.chat.counters: note — строка или null");
      continue;
    }
    const normalizedNote = typeof note === "string" ? note : null;
    if (!isValidChatCounterNote(key, normalizedNote)) {
      problems.push(
        key === "top_drop"
          ? "curated_facts.chat.counters: top_drop требует note «не число обзоров»"
          : "curated_facts.chat.counters: do_in_advance требует непустую note",
      );
      continue;
    }
    counters.push({
      key: key as CuratedFacts["chat"]["counters"][number]["key"],
      label,
      count: numberField(item, "count", "chat.counters", problems, true),
      note: normalizedNote,
    });
  }

  const topArtistsParsed: Array<{ name: string; count: number }> = [];
  for (const item of topArtists) {
    if (!isPlainObject(item)) continue;
    if (typeof item["name"] !== "string") {
      problems.push(
        "curated_facts.highlights.music.top_artists: нужна строка name",
      );
      continue;
    }
    topArtistsParsed.push({
      name: item["name"],
      count: numberField(item, "count", "music.top_artists", problems, true),
    });
  }

  const parseGenreList = (
    list: unknown[],
    path: string,
  ): Array<{ label: string; count: number; share_pct: number }> => {
    const result: Array<{ label: string; count: number; share_pct: number }> =
      [];
    for (const item of list) {
      if (!isPlainObject(item)) continue;
      if (typeof item["label"] !== "string") {
        problems.push(`${path}: нужна строка label`);
        continue;
      }
      result.push({
        label: item["label"],
        count: numberField(item, "count", path, problems, true),
        share_pct: numberField(item, "share_pct", path, problems),
      });
    }
    return result;
  };

  let genresByPlaylist: CuratedFacts["highlights"]["music"]["genres_by_playlist"] =
    null;
  if (isPlainObject(genresByPlaylistRaw)) {
    genresByPlaylist = {
      cottage: parseGenreList(
        Array.isArray(genresByPlaylistRaw["cottage"])
          ? genresByPlaylistRaw["cottage"]
          : [],
        "music.genres_by_playlist.cottage",
      ),
      halloween: parseGenreList(
        Array.isArray(genresByPlaylistRaw["halloween"])
          ? genresByPlaylistRaw["halloween"]
          : [],
        "music.genres_by_playlist.halloween",
      ),
    };
  }

  const coverTitle = raw["cover_working_title"];
  if (coverTitle !== undefined && typeof coverTitle !== "string") {
    problems.push("curated_facts.cover_working_title: нужна строка");
  } else if (typeof coverTitle === "string") {
    if (coverTitle.includes("@")) {
      problems.push("curated_facts.cover_working_title: без @username");
    }
    if (coverTitle.toLowerCase().includes("безмолвный пациент")) {
      problems.push(
        "curated_facts.cover_working_title: не должен ссылаться на «Безмолвного пациента»",
      );
    }
  }
  const featuredIds = raw["featured_lot_ids"];
  if (
    featuredIds !== undefined &&
    (!Array.isArray(featuredIds) ||
      featuredIds.some((id) => typeof id !== "string" || id === ""))
  ) {
    problems.push("curated_facts.featured_lot_ids: нужен массив строк");
  }
  const bookMentions = oprichnik["book_mentions"];
  if (
    bookMentions !== null &&
    bookMentions !== undefined &&
    (typeof bookMentions !== "number" ||
      !Number.isInteger(bookMentions) ||
      bookMentions < 0)
  ) {
    problems.push(
      "conditional_stories.oprichnik_goyda.book_mentions: неотрицательное целое число или null",
    );
  }
  const awardsNote = quizzes["awards_note"];
  if (
    awardsNote !== null &&
    awardsNote !== undefined &&
    typeof awardsNote !== "string"
  ) {
    problems.push("highlights.quizzes.awards_note: строка или null");
  }

  const facts: CuratedFacts = {
    donation_goal_rub: numberField(
      raw,
      "donation_goal_rub",
      "curated_facts",
      problems,
      true,
    ),
    highlights: {
      barhopping: {
        events_count: numberField(
          barhopping,
          "events_count",
          "highlights.barhopping",
          problems,
          true,
        ),
        bars_total: numberField(
          barhopping,
          "bars_total",
          "highlights.barhopping",
          problems,
          true,
        ),
        bars_spring: numberField(
          barhopping,
          "bars_spring",
          "highlights.barhopping",
          problems,
          true,
        ),
        bars_autumn: numberField(
          barhopping,
          "bars_autumn",
          "highlights.barhopping",
          problems,
          true,
        ),
        distance_km_min: numberField(
          barhopping,
          "distance_km_min",
          "highlights.barhopping",
          problems,
        ),
        distance_km_max: numberField(
          barhopping,
          "distance_km_max",
          "highlights.barhopping",
          problems,
        ),
      },
      cinema: {
        total_films: numberField(
          cinema,
          "total_films",
          "highlights.cinema",
          problems,
          true,
        ),
        by_event: {
          cottage: numberField(
            byEvent,
            "cottage",
            "highlights.cinema.by_event",
            problems,
            true,
          ),
          halloween: numberField(
            byEvent,
            "halloween",
            "highlights.cinema.by_event",
            problems,
            true,
          ),
          new_year_stream: numberField(
            byEvent,
            "new_year_stream",
            "highlights.cinema.by_event",
            problems,
            true,
          ),
        },
        roulette_titles: roulette.filter(
          (title): title is string => typeof title === "string",
        ),
      },
      music: {
        total_tracks: numberField(
          music,
          "total_tracks",
          "highlights.music",
          problems,
          true,
        ),
        unique_tracks: numberField(
          music,
          "unique_tracks",
          "highlights.music",
          problems,
          true,
        ),
        playlists: {
          cottage: numberField(
            playlists,
            "cottage",
            "highlights.music.playlists",
            problems,
            true,
          ),
          halloween: numberField(
            playlists,
            "halloween",
            "highlights.music.playlists",
            problems,
            true,
          ),
        },
        top_artists: topArtistsParsed,
        crossover_track:
          typeof music["crossover_track"] === "string"
            ? music["crossover_track"]
            : "",
        crossover_artists: Array.isArray(music["crossover_artists"])
          ? music["crossover_artists"].filter(
              (name): name is string => typeof name === "string",
            )
          : [],
        genres_overall: parseGenreList(
          genresOverall,
          "highlights.music.genres_overall",
        ),
        genres_by_playlist: genresByPlaylist,
      },
      quizzes: {
        team_name:
          typeof quizzes["team_name"] === "string" ? quizzes["team_name"] : "",
        games_count: numberField(
          quizzes,
          "games_count",
          "highlights.quizzes",
          problems,
          true,
        ),
        awards_note: typeof awardsNote === "string" ? awardsNote : null,
      },
      secret_santa: {
        participants_count: numberField(
          secretSanta,
          "participants_count",
          "highlights.secret_santa",
          problems,
          true,
        ),
      },
    },
    chat: {
      counters,
      dates_rhetorical: {
        question:
          typeof dates["question"] === "string" ? dates["question"] : "",
        answer: typeof dates["answer"] === "string" ? dates["answer"] : "",
      },
      do_in_advance_note:
        typeof chat["do_in_advance_note"] === "string"
          ? chat["do_in_advance_note"]
          : null,
    },
    conditional_stories: {
      oprichnik_goyda: {
        chat_mentions: numberField(
          oprichnik,
          "chat_mentions",
          "conditional_stories.oprichnik_goyda",
          problems,
          true,
        ),
        book_mentions: typeof bookMentions === "number" ? bookMentions : null,
      },
      halloween: {
        duration_hours: numberField(
          halloween,
          "duration_hours",
          "conditional_stories.halloween",
          problems,
        ),
        lectures: lectures.filter(
          (lecture): lecture is string => typeof lecture === "string",
        ),
        // История доставки исключена решением 31.12.2026; поле остаётся
        // пустой строкой в снимке v1 ради обратной совместимости.
        food_story: "",
      },
      dnd: {
        players_count: numberField(
          dnd,
          "players_count",
          "conditional_stories.dnd",
          problems,
          true,
        ),
        has_gm: dnd["has_gm"] === true,
      },
    },
  };
  if (typeof coverTitle === "string") facts.cover_working_title = coverTitle;
  if (Array.isArray(featuredIds)) {
    facts.featured_lot_ids = featuredIds.filter(
      (id): id is string => typeof id === "string",
    );
  }
  return facts;
}

export function parseCuratedConfig(text: string): CuratedConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    throw new ConfigError([
      `файл не JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
    ]);
  }
  if (!isPlainObject(raw)) {
    throw new ConfigError(["корень конфига — не объект"]);
  }
  const problems: string[] = [];
  const year = raw["year"];
  if (year !== REWIND_YEAR) {
    problems.push(`year: нужен ${REWIND_YEAR}`);
  }
  const frozenAt = raw["frozen_at"];
  if (typeof frozenAt !== "string" || frozenAt.trim() === "") {
    problems.push("frozen_at: нужна строка даты");
  }
  const auctionId = raw["auction_id"];
  if (typeof auctionId !== "string" || auctionId.trim() === "") {
    problems.push("auction_id: нужен идентификатор аукциона");
  }
  const meetupAnnotations = parseAnnotations(
    raw["meetup_annotations"],
    problems,
  );
  const lotCreators = stringRecord(
    raw["lot_creators"],
    "lot_creators",
    problems,
  );
  const lotImageRaw = stringRecord(
    raw["lot_image_assets"],
    "lot_image_assets",
    problems,
  );
  const lotImageAssets: Record<string, string> = {};
  for (const [lotId, asset] of Object.entries(lotImageRaw)) {
    if (!isValidImageAsset(asset)) {
      problems.push(
        `lot_image_assets[${lotId}]: нужен путь вида /app/rewind/assets/<slug>.<ext> (${imageAssetPattern.source})`,
      );
      continue;
    }
    lotImageAssets[lotId] = asset;
  }
  const displayOverrides = stringRecord(
    raw["display_name_overrides"],
    "display_name_overrides",
    problems,
  );
  for (const [identityId, name] of Object.entries(displayOverrides)) {
    if (name.includes("@") || name.trim() !== name) {
      problems.push(
        `display_name_overrides[${identityId}]: имя без @username и лишних пробелов`,
      );
    }
  }
  const archetypeOverrides = parseArchetypeOverrides(
    raw["archetype_overrides"],
    problems,
  );
  const avatarsRaw = raw["avatars"];
  let avatars: CuratedConfig["avatars"];
  if (avatarsRaw !== undefined) {
    if (!isPlainObject(avatarsRaw)) {
      problems.push("avatars: нужен объект");
    } else {
      const enabled = avatarsRaw["enabled"] === true;
      const maxBytes = avatarsRaw["max_bytes_per_avatar"];
      const maxTotal = avatarsRaw["max_total_snapshot_bytes"];
      if (
        maxBytes !== undefined &&
        (typeof maxBytes !== "number" ||
          !Number.isInteger(maxBytes) ||
          maxBytes <= 0 ||
          maxBytes > 16 * 1024)
      ) {
        problems.push("avatars.max_bytes_per_avatar: целое 1..16384");
      }
      if (
        maxTotal !== undefined &&
        (typeof maxTotal !== "number" ||
          !Number.isInteger(maxTotal) ||
          maxTotal <= 0 ||
          maxTotal >= 1024 * 1024)
      ) {
        problems.push("avatars.max_total_snapshot_bytes: целое меньше 1 MiB");
      }
      avatars = {
        enabled,
        max_bytes_per_avatar:
          typeof maxBytes === "number" ? maxBytes : 16 * 1024,
        max_total_snapshot_bytes:
          typeof maxTotal === "number" ? maxTotal : 1_000_000,
      };
    }
  }
  const facts = parseFacts(raw["curated_facts"], problems);

  if (problems.length > 0) throw new ConfigError(problems);
  return {
    year: REWIND_YEAR,
    frozen_at: typeof frozenAt === "string" ? frozenAt : REWIND_FROZEN_AT,
    auction_id: typeof auctionId === "string" ? auctionId : "",
    meetup_annotations: meetupAnnotations,
    lot_creators: lotCreators,
    lot_image_assets: lotImageAssets,
    display_name_overrides: displayOverrides,
    archetype_overrides: archetypeOverrides,
    ...(avatars === undefined ? {} : { avatars }),
    curated_facts: facts,
  };
}
