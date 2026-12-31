import type { CommunitySnapshot, PersonalSnapshot } from "./schema.js";

// Технические состояния клиента Mini App (docs/services/mini-app.md,
// PER-976/PER-981): loading, ready, empty_personal, invalid_context (401),
// access_denied (403), unavailable (503/сеть). Модуль чистый: сеть и DOM
// передаются портами, поэтому все ветки проверяются unit-тестами.
export type ClientState =
  | "loading"
  | "ready"
  | "empty_personal"
  | "invalid_context"
  | "access_denied"
  | "unavailable";

export type StateView = {
  state: ClientState;
  message: string;
  hint: string | null;
  showRetry: boolean;
  showStory: boolean;
};

const messages: Readonly<Record<ClientState, string>> = {
  loading: "Загружаем итоги…",
  ready: "",
  empty_personal: "Подводим твои персональные итоги",
  invalid_context: "Открой итоги в боте сообщества",
  access_denied: "Доступ только для участников сообщества",
  unavailable: "Итоги временно недоступны. Попробуй ещё раз.",
};

const hints: Partial<Record<ClientState, string>> = {
  empty_personal:
    "Персональные итоги ещё готовятся. Проверим автоматически или по кнопке.",
  invalid_context:
    "Сессия истекла — переоткрой «Распаковку 2026» из бота сообщества.",
};

export function stateView(state: ClientState): StateView {
  return {
    state,
    message: messages[state],
    hint: hints[state] ?? null,
    showRetry:
      state === "loading" ||
      state === "empty_personal" ||
      state === "invalid_context" ||
      state === "access_denied" ||
      state === "unavailable",
    showStory: state === "ready",
  };
}

export type RewindEnvelope = {
  schema_version: 1;
  year: number;
  generated_at: string;
  community: CommunitySnapshot;
  personal: PersonalSnapshot | null;
};

export type LoadOutcome =
  | {
      ok: true;
      state: "ready" | "empty_personal";
      envelope: RewindEnvelope;
    }
  | {
      ok: false;
      state: "invalid_context" | "access_denied" | "unavailable";
      status?: number;
    };

function isEnvelope(value: unknown): value is RewindEnvelope {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  if (record["schema_version"] !== 1) return false;
  if (typeof record["community"] !== "object" || record["community"] === null) {
    return false;
  }
  const personal = record["personal"];
  return (
    personal === null || (typeof personal === "object" && personal !== null)
  );
}

export function clientStateForResponse(
  status: number,
  payload?: unknown,
): ClientState {
  if (status === 200) {
    if (
      typeof payload === "object" &&
      payload !== null &&
      "personal" in payload &&
      (payload as { personal?: unknown }).personal === null
    ) {
      return "empty_personal";
    }
    return "ready";
  }
  if (status === 401) return "invalid_context";
  if (status === 403) return "access_denied";
  return "unavailable";
}

export type LoadRewindOptions = {
  initData: string;
  fetchImpl?: typeof fetch;
  url?: string;
};

export async function loadRewind(
  options: LoadRewindOptions,
): Promise<LoadOutcome> {
  if (options.initData.trim() === "") {
    return { ok: false, state: "invalid_context" };
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return { ok: false, state: "unavailable" };
  }
  const url = options.url ?? "/app/api/rewind/2026";
  let response: Response;
  try {
    const init: RequestInit & { cache: "no-store" } = {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      headers: { Authorization: `tma ${options.initData}` },
    };
    response = await fetchImpl(url, init);
  } catch {
    return { ok: false, state: "unavailable" };
  }

  if (response.status === 401) {
    return { ok: false, state: "invalid_context", status: 401 };
  }
  if (response.status === 403) {
    return { ok: false, state: "access_denied", status: 403 };
  }
  if (response.status !== 200) {
    return { ok: false, state: "unavailable", status: response.status };
  }
  try {
    const payload: unknown = await response.json();
    if (!isEnvelope(payload)) {
      return { ok: false, state: "unavailable", status: 200 };
    }
    return payload.personal === null
      ? { ok: true, state: "empty_personal", envelope: payload }
      : { ok: true, state: "ready", envelope: payload };
  } catch {
    return { ok: false, state: "unavailable", status: 200 };
  }
}

// Локальный переключатель профилей синтетической фикстуры (PER-951 §5.3):
// показывается только при явном dev-маркере сервера и вне production.
export const devProfilesMetaName = "rewind-dev-profiles";
export const devSnapshotPath = "/app/rewind/dev/snapshot";

export function devProfilesEnabled(
  metaContent: string | null | undefined,
  production: boolean,
): boolean {
  return !production && metaContent === "1";
}

export type InitialAction = "load" | "dev" | "invalid_context";

export function initialAction(
  initData: string,
  devEnabled: boolean,
): InitialAction {
  if (initData.trim() !== "") return "load";
  return devEnabled ? "dev" : "invalid_context";
}

export function firstDevEnvelope(snapshot: DevSnapshot): {
  community: CommunitySnapshot;
  personal: PersonalSnapshot | null;
} {
  const first = snapshot.profiles[0];
  return {
    community: snapshot.community,
    personal: first?.personal ?? null,
  };
}

export type DevProfileView = {
  identityId: string;
  displayName: string;
  edgeCase: PersonalSnapshot["edge_case"];
};

export type DevSnapshot = {
  community: CommunitySnapshot;
  profiles: Array<{
    identityId: string;
    personal: PersonalSnapshot;
  }>;
};

export function parseDevSnapshot(value: unknown): DevSnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const community = record["community"];
  const map = record["personal_by_identity_id"];
  if (
    typeof community !== "object" ||
    community === null ||
    typeof map !== "object" ||
    map === null ||
    Array.isArray(map)
  ) {
    return null;
  }
  const profiles: DevSnapshot["profiles"] = [];
  for (const [identityId, personal] of Object.entries(
    map as Record<string, unknown>,
  )) {
    if (typeof personal !== "object" || personal === null) continue;
    const candidate = personal as Partial<PersonalSnapshot>;
    if (typeof candidate.edge_case !== "string") continue;
    profiles.push({
      identityId,
      personal: personal as PersonalSnapshot,
    });
  }
  profiles.sort((left, right) =>
    left.identityId.localeCompare(right.identityId),
  );
  return { community: community as CommunitySnapshot, profiles };
}

export function devProfileViews(snapshot: DevSnapshot): DevProfileView[] {
  return snapshot.profiles.map((profile) => ({
    identityId: profile.identityId,
    displayName:
      profile.personal.profile.display_name || profile.identityId.slice(-4),
    edgeCase: profile.personal.edge_case,
  }));
}

// Локальный dev-переключатель профилей на синтетической фикстуре (PER-951
// §5.3, PER-978, К-5): только синтетика, без прод-имперсонации. Профили
// personal = null, ticket-only и 0/0 подаются пресетами переключателя, не
// меняя фикстуру и tools/rewind/.
export type DevProfilePreset = {
  id: string;
  label: string;
  personal: PersonalSnapshot | null;
};

function withTicketOnly(base: PersonalSnapshot): PersonalSnapshot {
  const personal = structuredClone(base);
  personal.edge_case = "zero_activity";
  personal.archetype = null;
  personal.portrait_candidates = [];
  personal.companions = [];
  personal.memories = {
    oprichnik_2026_08_15: false,
    halloween_2026_10_31: false,
    jazz_visits_count: 0,
    dnd_2026_02_28: false,
    murino_2026_03_01: false,
    cottage_2026_07_18: false,
  };
  personal.meetups = {
    attended_count: 0,
    attended_meetup_ids: [],
    by_month: [],
    peak_month: null,
    favorite_kinds: [],
    unique_people_met: 0,
    consecutive_months_streak: null,
    full_kinds: [],
    single_meetup_highlight: null,
  };
  personal.auction = {
    roles: {
      bidder: false,
      buyer: false,
      creator: false,
      predictor_winner: false,
      raffle_participant: true,
      raffle_winner: false,
      set_collector: false,
    },
    bidding: null,
    creator: null,
    predictions: null,
    raffle: { ticket_number: 7, won: false },
    lot_sets_collected: [],
  };
  return personal;
}

export function devProfilePresets(snapshot: DevSnapshot): DevProfilePreset[] {
  const profiles = snapshot.profiles;
  const find = (
    predicate: (personal: PersonalSnapshot) => boolean,
  ): PersonalSnapshot | null => {
    const found = profiles.find((entry) => predicate(entry.personal));
    return found === undefined ? null : structuredClone(found.personal);
  };
  const active =
    find(
      (personal) =>
        personal.edge_case === "active" &&
        (personal.portrait_candidates?.length ?? 0) > 1 &&
        personal.companions.length > 0,
    ) ?? find((personal) => personal.edge_case === "active");
  const oneMeetup = find((personal) => personal.edge_case === "one_meetup");
  const zero = find(
    (personal) =>
      personal.edge_case === "zero_activity" && personal.auction === null,
  );
  const auctionOnly = find((personal) => personal.edge_case === "auction_only");
  const creatorRaw = find((personal) => personal.auction?.creator !== null);
  const creator =
    creatorRaw === null
      ? null
      : (() => {
          const copy = structuredClone(creatorRaw);
          if (copy.auction !== null) {
            copy.auction.bidding = null;
            copy.auction.roles.bidder = false;
            copy.auction.roles.buyer = false;
          }
          return copy;
        })();
  const baseForTicket =
    zero ??
    find((personal) => personal.edge_case === "zero_activity") ??
    active;
  const presets: DevProfilePreset[] = [
    {
      id: "active",
      label: "Активный · несколько портретов, напарник, воспоминания",
      personal: active,
    },
    { id: "personal-null", label: "personal = null", personal: null },
    {
      id: "zero",
      label: "0/0 · без личных фактов",
      personal: zero,
    },
    {
      id: "one-meetup",
      label: "1/0 · одна встреча",
      personal: oneMeetup,
    },
    {
      id: "ticket-only",
      label: "Только билет розыгрыша",
      personal: baseForTicket === null ? null : withTicketOnly(baseForTicket),
    },
    {
      id: "auction-only",
      label: "Только торги",
      personal: auctionOnly,
    },
    {
      id: "creator-no-bids",
      label: "Креатор без ставок",
      personal: creator,
    },
  ];
  return presets.filter(
    (preset): preset is DevProfilePreset =>
      preset.personal !== null || preset.id === "personal-null",
  );
}

// Выбор dev-пресета с сохранением ранее выбранного id при повторе и
// безопасным откатом к первому доступному пресету.
export function devProfilePreset(
  snapshot: DevSnapshot,
  selectedId: string | undefined,
): DevProfilePreset | undefined {
  const presets = devProfilePresets(snapshot);
  if (selectedId !== undefined) {
    const found = presets.find((preset) => preset.id === selectedId);
    if (found !== undefined) return found;
  }
  return presets[0];
}
