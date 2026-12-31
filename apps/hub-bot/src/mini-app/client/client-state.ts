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
  empty_personal: "",
  invalid_context: "Открой через бот сообщества",
  access_denied: "Доступ только для участников сообщества",
  unavailable: "Итоги временно недоступны. Попробуй ещё раз.",
};

const hints: Partial<Record<ClientState, string>> = {
  invalid_context:
    "Ссылка открыта вне Telegram или срок входа истёк — открой Rewind заново из бота сообщества.",
  access_denied:
    "Rewind доступен только участникам сообщества с правом доступа к хабу.",
};

export function stateView(state: ClientState): StateView {
  return {
    state,
    message: messages[state],
    hint: hints[state] ?? null,
    showRetry:
      state === "loading" ||
      state === "invalid_context" ||
      state === "access_denied" ||
      state === "unavailable",
    showStory: state === "ready" || state === "empty_personal",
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
    response = await fetchImpl(url, {
      method: "GET",
      credentials: "omit",
      headers: { Authorization: `tma ${options.initData}` },
    });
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
