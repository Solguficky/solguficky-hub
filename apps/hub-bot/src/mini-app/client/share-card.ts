import {
  effectiveEdgeCase,
  fallbackArchetype,
  isOnlyFailedPredictions,
  monthName,
  resolveArchetype,
  sanitizeStoryText,
} from "./deck.js";
import type {
  CommunitySnapshot,
  PersonalSnapshot,
  ShareStatKey,
} from "./schema.js";

// Ядро итоговой карточки 9:16 (PER-981, PER-951 §5.2): строгий allowlist
// полей и denylist приватности. Карточка строится только из перечисленных
// безопасных значений — без личных сумм, чужих имён, @username, напарников
// и неловких нулей; обещание на 2027 добавляется только по выбору зрителя.
export type PledgeId =
  | "first_meetup"
  | "bring_friend"
  | "host_meetup"
  | "more_often";

export const pledgeOptions: ReadonlyArray<{
  id: PledgeId;
  label: string;
}> = [
  { id: "first_meetup", label: "Прийти на первую сходку 2027" },
  { id: "bring_friend", label: "Позвать друга на сходку" },
  { id: "host_meetup", label: "Организовать свою сходку" },
  { id: "more_often", label: "Встречаться чаще" },
];

export type ShareCardStat = {
  key: ShareStatKey;
  label: string;
  value: string;
};

export type ShareCardFieldOption = ShareCardStat & {
  available: boolean;
  defaultEnabled: boolean;
  enabled: boolean;
};

export type ShareCardPayload = {
  communityTitle: string;
  year: number;
  archetype: {
    title: string;
    subtitle: string;
  } | null;
  stats: ShareCardStat[];
  pledge2027: {
    id: PledgeId;
    label: string;
  } | null;
};

export type ShareCardInput = {
  community: CommunitySnapshot;
  personal: PersonalSnapshot | null;
  enabled?: Partial<Record<ShareStatKey, boolean>> | undefined;
  pledge2027?: PledgeId | null | undefined;
};

const defaultCommunityTitle = "Солегуфики: итоги 2026";

export const shareStatOrder: readonly ShareStatKey[] = [
  "attended_count",
  "favorite_kind",
  "peak_month",
  "streak",
  "unique_people_met",
  "auction_badge",
  "community_meetups",
  "community_auction",
];

const personalMoneyPattern = /\d[\d\s\u00a0]*\s*(?:₽|руб\.?|р\.?\b)/i;

function safeCardText(value: string): string {
  return sanitizeStoryText(value)
    .replace(/@[A-Za-z0-9_]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isSafePersonalCardText(
  text: string,
  personal: PersonalSnapshot | null,
): boolean {
  if (personalMoneyPattern.test(text)) return false;
  if (personal === null) return true;
  const lowered = text.toLocaleLowerCase("ru");
  for (const companion of personal.companions) {
    const name = companion.display_name
      .replace(/@[A-Za-z0-9_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLocaleLowerCase("ru");
    if (name !== "" && lowered.includes(name)) return false;
  }
  return true;
}

function safePersonalCardText(
  value: string,
  personal: PersonalSnapshot | null,
): string | null {
  const cleaned = safeCardText(value);
  if (cleaned === "") return null;
  return isSafePersonalCardText(cleaned, personal) ? cleaned : null;
}

function defaultLabels(): Record<ShareStatKey, string> {
  return {
    attended_count: "Сходок за год",
    favorite_kind: "Любимый формат",
    peak_month: "Самый активный месяц",
    streak: "Месяцев подряд",
    unique_people_met: "Людей рядом",
    auction_badge: "На аукционе",
    community_meetups: "Сходок сообщества",
    community_auction: "Итоги аукциона",
  };
}

function auctionBadge(personal: PersonalSnapshot | null): string | null {
  const auction = personal?.auction ?? null;
  if (auction === null) return null;
  if (isOnlyFailedPredictions(auction)) return null;
  const parts: string[] = [];
  if (auction.creator !== null) {
    parts.push(
      auction.creator.lots_count > 0
        ? `Креатор лотов: ${auction.creator.lots_count}`
        : "Креатор лотов",
    );
  }
  const bids = auction.bidding?.bids_count ?? 0;
  const purchases = auction.bidding?.purchases.length ?? 0;
  if (bids > 0 || purchases > 0) {
    parts.push(bids > 0 ? `Ставок: ${bids}` : "Участник торгов");
  }
  const predictions = auction.predictions;
  if (predictions !== null && predictions.guessed_count > 0) {
    parts.push(
      predictions.is_prophet
        ? "Пророк Аукциона"
        : `Угадано прогнозов: ${predictions.guessed_count}`,
    );
  }
  if (auction.raffle !== null) {
    parts.push(
      auction.raffle.won ? "Победитель розыгрыша" : "Участник розыгрыша",
    );
  }
  if (auction.lot_sets_collected.length > 0) {
    parts.push(`Собрано сетов: ${auction.lot_sets_collected.length}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

function computedValues(
  community: CommunitySnapshot,
  personal: PersonalSnapshot | null,
): Record<ShareStatKey, { available: boolean; value: string }> {
  const attended = personal?.meetups.attended_count ?? 0;
  const meetups = personal?.meetups;
  const favorite = meetups?.favorite_kinds[0];
  const peak = meetups?.peak_month ?? null;
  const streak = meetups?.consecutive_months_streak ?? null;
  const uniquePeople = meetups?.unique_people_met ?? 0;
  const badge = auctionBadge(personal);
  const communityAuctions = community.auction;

  return {
    attended_count: {
      available: personal !== null && attended >= 1,
      value: String(attended),
    },
    favorite_kind: {
      available: attended >= 2 && favorite !== undefined,
      value: favorite?.label ?? "",
    },
    peak_month: {
      available: attended >= 2 && peak !== null,
      value:
        peak === null
          ? ""
          : peak.count > 1
            ? `${monthName(peak.month)} · ${peak.count}`
            : monthName(peak.month),
    },
    streak: {
      available: streak !== null && streak >= 3,
      value: streak === null ? "" : String(streak),
    },
    unique_people_met: {
      available: personal !== null && uniquePeople > 0,
      value: String(uniquePeople),
    },
    auction_badge: {
      available: badge !== null,
      value: badge ?? "",
    },
    community_meetups: {
      available: true,
      value: `${community.meetups.total_count} сходок`,
    },
    community_auction: {
      available: true,
      value: `${communityAuctions.lots_sold} из ${communityAuctions.lots_total} лотов · ${communityAuctions.revenue_rub.toLocaleString("ru-RU")} ₽`,
    },
  };
}

function defaultsFromInput(
  input: ShareCardInput,
  values: Record<ShareStatKey, { available: boolean; value: string }>,
): { enabled: Record<ShareStatKey, boolean> } {
  const enabled: Record<ShareStatKey, boolean> = {
    attended_count: false,
    favorite_kind: false,
    peak_month: false,
    streak: false,
    unique_people_met: false,
    auction_badge: false,
    community_meetups: false,
    community_auction: false,
  };
  const zeroLike =
    input.personal === null || input.personal.meetups.attended_count === 0;
  if (zeroLike) {
    enabled.community_meetups = true;
    enabled.community_auction = true;
  }
  if (input.personal !== null) {
    for (const stat of input.personal.share_card_defaults.stats) {
      enabled[stat.key] = stat.default_enabled;
    }
  }
  for (const key of shareStatOrder) {
    enabled[key] = enabled[key] && values[key].available;
  }
  return { enabled };
}

export function buildShareCardOptions(
  input: ShareCardInput,
): ShareCardFieldOption[] {
  const values = computedValues(input.community, input.personal);
  const defaults = defaultsFromInput(input, values);
  const labels = defaultLabels();
  return shareStatOrder.map((key) => {
    const available = values[key].available;
    const defaultEnabled = defaults.enabled[key] === true;
    const override = input.enabled?.[key];
    return {
      key,
      label: labels[key],
      value: safeCardText(values[key].value),
      available,
      defaultEnabled,
      enabled:
        available &&
        (typeof override === "boolean" ? override : defaultEnabled),
    };
  });
}

function resolvePledge(
  pledge: PledgeId | null | undefined,
): { id: PledgeId; label: string } | null {
  if (pledge === null || pledge === undefined) return null;
  const option = pledgeOptions.find((candidate) => candidate.id === pledge);
  return option === undefined
    ? null
    : { id: option.id, label: safeCardText(option.label) };
}

export function buildShareCardPayload(input: ShareCardInput): ShareCardPayload {
  const options = buildShareCardOptions(input);
  const edge = effectiveEdgeCase(input.personal);
  const fallback = fallbackArchetype(edge);
  const resolved = resolveArchetype(input.personal, edge);
  const safeResolvedTitle =
    safePersonalCardText(resolved.title, input.personal) ?? fallback.title;
  const safeResolvedSubtitle =
    safePersonalCardText(resolved.subtitle, input.personal) ??
    fallback.subtitle;
  const rawTitle = input.community.cover.working_title.trim();
  const communityTitle =
    rawTitle === ""
      ? defaultCommunityTitle
      : safeCardText(rawTitle) || defaultCommunityTitle;
  const defaultHeadline = safePersonalCardText(
    input.personal?.share_card_defaults.headline ?? "",
    input.personal,
  );
  const zeroStartHeadline =
    input.personal === null && edge === "zero_activity"
      ? "Мой старт в 2027"
      : null;
  const headline = defaultHeadline ?? zeroStartHeadline ?? safeResolvedTitle;
  return {
    communityTitle,
    year: 2026,
    archetype: {
      title: headline,
      subtitle: safeResolvedSubtitle,
    },
    stats: options
      .filter((option) => option.available && option.enabled)
      .map((option) => ({
        key: option.key,
        label: safeCardText(option.label),
        value: safeCardText(option.value),
      })),
    pledge2027: resolvePledge(input.pledge2027),
  };
}

export function shareCardText(payload: ShareCardPayload): string {
  return [
    payload.communityTitle,
    `${payload.year}`,
    payload.archetype?.title ?? "",
    payload.archetype?.subtitle ?? "",
    ...payload.stats.flatMap((stat) => [stat.label, stat.value]),
    payload.pledge2027?.label ?? "",
  ].join("\n");
}
