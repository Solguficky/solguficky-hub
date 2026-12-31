import { createHash } from "node:crypto";
import { buildPortraitCandidates } from "./archetype.js";
import {
  KIND_CANONICAL_ORDER,
  KIND_ELIGIBLE_MIN_COUNT,
  KIND_LABELS,
  type KindSlug,
} from "./kinds.js";
import { nominationLabel } from "./nominations.js";
import {
  type CommunitySnapshot,
  type CuratedConfig,
  type EdgeCase,
  type MeetupAnnotation,
  type PersonalSnapshot,
  type RawAuctionData,
  type RawRewindData,
  REWIND_FROZEN_AT,
  REWIND_SCHEMA_VERSION,
  REWIND_WORKING_TITLE,
  REWIND_YEAR,
  type SnapshotV1,
} from "./types.js";

export const FORBIDDEN_LOT_TITLE_FRAGMENTS = [
  "свыня",
  "костяной инженер",
  "обличия гуфена",
] as const;

export const NO_PATIENT_TITLE = "Книжный клуб #1";
export const NO_PATIENT_DATE = "2026-04-05";

export const MONTH_NAMES_RU = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
] as const;

export type ProfileNames = {
  display_name: string;
  initials: string;
};

export type BuildSnapshotOptions = {
  raw: RawRewindData;
  config: CuratedConfig;
  profiles: ReadonlyMap<string, ProfileNames>;
  avatars?: ReadonlyMap<string, string | null>;
  generated_at: string;
};

type CalendarMeetup = {
  meetup_id: string;
  date: string;
  title: string;
  kind_slug: KindSlug | "";
  kind_label: string;
  tags: string[];
  annotation: MeetupAnnotation;
};

type AttendanceRow = {
  identity_id: string | null;
  normalized_username: string | null;
};

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function roundRub(minorUnits: number): number {
  return Math.round(minorUnits / 100);
}

export function publicTitleOf(
  meetup: { title: string; date: string },
  annotation: MeetupAnnotation,
): string {
  const candidate =
    annotation.public_title_override ??
    (meetup.date === NO_PATIENT_DATE ? NO_PATIENT_TITLE : meetup.title);
  if (candidate.toLowerCase().includes("безмолвный пациент")) {
    return NO_PATIENT_TITLE;
  }
  return candidate;
}

function declinesSet(raw: RawRewindData): Set<string> {
  return new Set(
    raw.declines.map(
      (decline) => `${decline.meetup_id}|${decline.identity_id}`,
    ),
  );
}

function effectiveAttendance(
  raw: RawRewindData,
  meetupIds: Set<string>,
): Map<string, AttendanceRow[]> {
  const declined = declinesSet(raw);
  const byMeetup = new Map<string, AttendanceRow[]>();
  for (const row of raw.attendances) {
    if (!meetupIds.has(row.meetup_id)) continue;
    if (
      row.identity_id !== null &&
      declined.has(`${row.meetup_id}|${row.identity_id}`)
    ) {
      continue;
    }
    if (row.identity_id === null && row.normalized_username === null) continue;
    const list = byMeetup.get(row.meetup_id) ?? [];
    list.push({
      identity_id: row.identity_id,
      normalized_username: row.normalized_username,
    });
    byMeetup.set(row.meetup_id, list);
  }
  return byMeetup;
}

function filteredMeetups(
  raw: RawRewindData,
  config: CuratedConfig,
): CalendarMeetup[] {
  const annotations = config.meetup_annotations;
  const meetups = raw.meetups
    .filter(
      (meetup) =>
        meetup.lifecycle === "held" &&
        meetup.visibility === "visible" &&
        meetup.date.startsWith(`${config.year}-`),
    )
    .sort((a, b) => {
      if (a.date !== b.date) return compareText(a.date, b.date);
      return compareText(a.id, b.id);
    });
  const missing: string[] = [];
  const result: CalendarMeetup[] = [];
  for (const meetup of meetups) {
    const annotation = annotations[meetup.id];
    if (annotation === undefined) {
      missing.push(meetup.id);
      continue;
    }
    result.push({
      meetup_id: meetup.id,
      date: meetup.date,
      title: publicTitleOf(meetup, annotation),
      kind_slug: annotation.kind_slug,
      kind_label:
        annotation.kind_label !== ""
          ? annotation.kind_label
          : annotation.kind_slug === ""
            ? ""
            : KIND_LABELS[annotation.kind_slug],
      tags: [...annotation.tags],
      annotation,
    });
  }
  if (missing.length > 0) {
    throw new Error(`в meetup_annotations нет сходок: ${missing.join(", ")}`);
  }
  return result;
}

export function buildCommunity(
  raw: RawRewindData,
  config: CuratedConfig,
  calendar: CalendarMeetup[],
  attendanceByMeetup: Map<string, AttendanceRow[]>,
): CommunitySnapshot {
  const totalCount = calendar.length;
  const monthCounts = new Map<number, number>();
  for (const meetup of calendar) {
    const month = Number(meetup.date.slice(5, 7));
    monthCounts.set(month, (monthCounts.get(month) ?? 0) + 1);
  }
  const byMonth = Array.from({ length: 12 }, (_, index) => ({
    month: index + 1,
    count: monthCounts.get(index + 1) ?? 0,
  }));
  const activeMonths = byMonth.filter((entry) => entry.count > 0).length;
  const peakMonths = [...byMonth]
    .filter((entry) => entry.count > 0)
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.month - b.month;
    })
    .slice(0, 2)
    .sort((a, b) => a.month - b.month);

  const kindCounts = new Map<KindSlug, number>();
  let uncategorized = 0;
  for (const meetup of calendar) {
    if (meetup.kind_slug === "") {
      uncategorized += 1;
    } else {
      kindCounts.set(
        meetup.kind_slug,
        (kindCounts.get(meetup.kind_slug) ?? 0) + 1,
      );
    }
  }
  const byKind = KIND_CANONICAL_ORDER.map((slug) => {
    const count = kindCounts.get(slug) ?? 0;
    return {
      slug,
      label: KIND_LABELS[slug],
      count,
      eligible_for_full_kind: count >= KIND_ELIGIBLE_MIN_COUNT,
    };
  });

  const facts = structuredClone(config.curated_facts);
  const auctionStats = buildCommunityAuction(raw.auction, config, facts);

  return {
    cover: {
      working_title: facts.cover_working_title ?? REWIND_WORKING_TITLE,
      frozen_at: config.frozen_at || REWIND_FROZEN_AT,
    },
    meetups: {
      total_count: totalCount,
      active_months_count: activeMonths,
      by_month: byMonth,
      peak_months: peakMonths,
      by_kind: byKind,
      uncategorized_count: uncategorized,
      calendar: calendar.map((meetup) => ({
        meetup_id: meetup.meetup_id,
        date: meetup.date,
        title: meetup.title,
        kind_slug: meetup.kind_slug,
        kind_label: meetup.kind_label,
        tags: [...meetup.tags],
        attendees_count: (attendanceByMeetup.get(meetup.meetup_id) ?? [])
          .length,
      })),
    },
    highlights: facts.highlights,
    chat: facts.chat,
    auction: auctionStats,
    conditional_stories: facts.conditional_stories,
  };
}

function isExcludedLotTitle(title: string): boolean {
  const normalized = title.toLowerCase();
  return FORBIDDEN_LOT_TITLE_FRAGMENTS.some((fragment) =>
    normalized.includes(fragment),
  );
}

function buildCommunityAuction(
  auction: RawAuctionData,
  config: CuratedConfig,
  facts: CuratedConfig["curated_facts"],
): CommunitySnapshot["auction"] {
  const lotsById = new Map(auction.lots.map((lot) => [lot.lot_id, lot]));
  const validInvoices = auction.invoices.filter(
    (invoice) =>
      invoice.status !== "Unredeemed" && lotsById.has(invoice.lot_id),
  );
  const soldInvoiceLots = new Set(
    validInvoices.map((invoice) => invoice.lot_id),
  );
  const lotsSold = soldInvoiceLots.size;
  const revenueMinor = validInvoices.reduce(
    (sum, invoice) => sum + invoice.amount_minor,
    0,
  );
  const revenueRub = roundRub(revenueMinor);
  const validBids = auction.bids.filter(
    (bid) => !bid.removed && lotsById.has(bid.lot_id),
  );
  const bidsManual = validBids.filter((bid) => bid.origin === "Manual").length;
  const bidsProxy = validBids.filter((bid) => bid.origin === "Proxy").length;
  const participants = new Set(validBids.map((bid) => bid.participant_id));
  const buyers = new Set(validInvoices.map((invoice) => invoice.winner_id));
  const predictors = new Set([
    ...auction.predictions.map((prediction) => prediction.participant_id),
    ...(auction.prediction_entries ?? []).map(
      (prediction) => prediction.participant_id,
    ),
  ]);
  const creators = new Set<string>();
  for (const [lotId, creatorId] of Object.entries(config.lot_creators)) {
    if (creatorId !== "" && lotsById.has(lotId)) creators.add(creatorId);
  }

  const imageAssets = config.lot_image_assets ?? {};
  const featuredLots: CommunitySnapshot["auction"]["featured_lots"] = [];
  const featuredIds = facts.featured_lot_ids;
  if (featuredIds !== undefined && featuredIds.length > 0) {
    for (const lotId of featuredIds) {
      const lot = lotsById.get(lotId);
      if (lot === undefined || isExcludedLotTitle(lot.title)) continue;
      featuredLots.push({
        lot_id: lot.lot_id,
        title: lot.title,
        image_asset: imageAssets[lot.lot_id] ?? null,
      });
    }
  } else {
    const candidates = auction.lots
      .filter((lot) => lot.sold && !isExcludedLotTitle(lot.title))
      .sort((a, b) => compareText(a.lot_id, b.lot_id))
      .slice(0, 3);
    for (const lot of candidates) {
      featuredLots.push({
        lot_id: lot.lot_id,
        title: lot.title,
        image_asset: imageAssets[lot.lot_id] ?? null,
      });
    }
  }

  const donationGoalRub = facts.donation_goal_rub;
  return {
    auction_id: auction.auction_id || config.auction_id,
    lots_total: auction.lots.length,
    lots_sold: lotsSold,
    revenue_rub: revenueRub,
    donation_goal_rub: donationGoalRub,
    donation_goal_reached:
      donationGoalRub > 0 ? revenueRub >= donationGoalRub : false,
    bids_total: validBids.length,
    bids_manual: bidsManual,
    bids_proxy: bidsProxy,
    participants_count: participants.size,
    buyers_count: buyers.size,
    predictions_participants: predictors.size,
    raffle_tickets_count: auction.raffle_tickets.length,
    creators_count: creators.size,
    featured_lots: featuredLots,
  };
}

type PersonalAuctionContext = {
  auction: RawAuctionData;
  config: CuratedConfig;
  lotsById: Map<string, RawAuctionData["lots"][number]>;
  validBids: RawAuctionData["bids"];
  validInvoices: RawAuctionData["invoices"];
  maxGuessed: number;
  settledOrder: Map<string, number>;
  imageAssets: Readonly<Record<string, string>>;
};

function auctionContext(
  auction: RawAuctionData,
  config: CuratedConfig,
): PersonalAuctionContext {
  const lotsById = new Map(auction.lots.map((lot) => [lot.lot_id, lot]));
  const validBids = auction.bids.filter(
    (bid) => !bid.removed && lotsById.has(bid.lot_id),
  );
  const validInvoices = auction.invoices.filter(
    (invoice) =>
      invoice.status !== "Unredeemed" && lotsById.has(invoice.lot_id),
  );
  const guessedByParticipant = new Map<string, number>();
  for (const prediction of auction.predictions) {
    if (!prediction.guessed) continue;
    guessedByParticipant.set(
      prediction.participant_id,
      (guessedByParticipant.get(prediction.participant_id) ?? 0) + 1,
    );
  }
  let maxGuessed = 0;
  for (const count of guessedByParticipant.values()) {
    if (count > maxGuessed) maxGuessed = count;
  }
  const settledOrder = new Map<string, number>();
  for (const [index, settled] of auction.settled_nominations.entries()) {
    settledOrder.set(settled.nomination, index);
  }
  return {
    auction,
    config,
    lotsById,
    validBids,
    validInvoices,
    maxGuessed,
    settledOrder,
    imageAssets: config.lot_image_assets ?? {},
  };
}

function auctionTitle(context: PersonalAuctionContext, lotId: string): string {
  return context.lotsById.get(lotId)?.title ?? lotId;
}

function buildPersonalAuction(
  identityId: string,
  context: PersonalAuctionContext,
): PersonalSnapshot["auction"] | null {
  const { auction, config } = context;
  const viewerBids = context.validBids.filter(
    (bid) => bid.participant_id === identityId,
  );
  const bidsCount = viewerBids.length;
  const lotsBidOn = new Set(viewerBids.map((bid) => bid.lot_id));
  const purchaseInvoices = context.validInvoices.filter(
    (invoice) => invoice.winner_id === identityId,
  );
  const purchases = purchaseInvoices
    .map((invoice) => ({
      lot_id: invoice.lot_id,
      title: auctionTitle(context, invoice.lot_id),
      price_rub: roundRub(invoice.amount_minor),
      image_asset: context.imageAssets[invoice.lot_id] ?? null,
    }))
    .sort((a, b) => compareText(a.lot_id, b.lot_id));
  const totalSpentMinor = purchaseInvoices.reduce(
    (sum, invoice) => sum + invoice.amount_minor,
    0,
  );

  const creatorLots = Object.entries(config.lot_creators)
    .filter(
      ([lotId, creatorId]) =>
        creatorId === identityId && context.lotsById.has(lotId),
    )
    .map(([lotId]) => context.lotsById.get(lotId)!)
    .sort((a, b) => compareText(a.lot_id, b.lot_id));
  let creator: NonNullable<
    NonNullable<PersonalSnapshot["auction"]>["creator"]
  > | null = null;
  if (creatorLots.length > 0) {
    const creatorLotIds = new Set(creatorLots.map((lot) => lot.lot_id));
    const invoiceByLot = new Map(
      context.validInvoices.map((invoice) => [invoice.lot_id, invoice]),
    );
    let soldRevenueMinor = 0;
    const lots = creatorLots.map((lot) => {
      const invoice = invoiceByLot.get(lot.lot_id);
      if (invoice !== undefined) soldRevenueMinor += invoice.amount_minor;
      return {
        lot_id: lot.lot_id,
        title: lot.title,
        sold: invoice !== undefined,
        final_price_rub:
          invoice !== undefined ? roundRub(invoice.amount_minor) : null,
        image_asset: context.imageAssets[lot.lot_id] ?? null,
      };
    });
    const soldRevenueRub = roundRub(soldRevenueMinor);
    const creatorBidsCount = context.validBids.filter((bid) =>
      creatorLotIds.has(bid.lot_id),
    ).length;
    creator = {
      lots_count: lots.length,
      sold_revenue_rub: soldRevenueRub,
      bids_count: creatorBidsCount,
      lots,
    };
  }

  const viewerPredictions = auction.predictions.filter(
    (prediction) => prediction.participant_id === identityId,
  );
  const guessedRows = viewerPredictions.filter(
    (prediction) => prediction.guessed,
  );
  const guessedCount = guessedRows.length;
  let predictions: NonNullable<PersonalSnapshot["auction"]>["predictions"] =
    null;
  if (guessedCount > 0) {
    const nominations = [
      ...new Set(guessedRows.map((row) => row.nomination)),
    ].sort((a, b) => {
      const orderA = context.settledOrder.get(a);
      const orderB = context.settledOrder.get(b);
      if (orderA !== undefined && orderB !== undefined) return orderA - orderB;
      if (orderA !== undefined) return -1;
      if (orderB !== undefined) return 1;
      return compareText(a, b);
    });
    predictions = {
      guessed_count: guessedCount,
      nominations_guessed: nominations.map(nominationLabel),
      is_prophet: context.maxGuessed > 0 && guessedCount === context.maxGuessed,
    };
  }

  const ticketIndex = auction.raffle_tickets.indexOf(identityId);
  const raffle =
    ticketIndex >= 0
      ? {
          ticket_number: ticketIndex + 1,
          won: auction.raffle_winner_ticket === ticketIndex + 1,
        }
      : null;
  const sets = auction.lot_sets
    .filter((set) => set.collector_id === identityId)
    .map((set) => set.name)
    .sort(compareText);

  const onlyFailed =
    bidsCount === 0 &&
    purchases.length === 0 &&
    creator === null &&
    raffle === null &&
    sets.length === 0 &&
    guessedCount === 0;
  if (onlyFailed) return null;

  return {
    roles: {
      bidder: bidsCount > 0,
      buyer: purchases.length > 0,
      creator: creator !== null,
      predictor_winner: guessedCount > 0,
      raffle_participant: raffle !== null,
      raffle_winner: raffle?.won ?? false,
      set_collector: sets.length > 0,
    },
    bidding:
      bidsCount > 0 || purchases.length > 0
        ? {
            bids_count: bidsCount,
            lots_bid_on_count: lotsBidOn.size,
            purchases,
            total_spent_rub: roundRub(totalSpentMinor),
          }
        : null,
    creator,
    predictions,
    raffle,
    lot_sets_collected: sets,
  };
}

function edgeCaseOf(
  attendedCount: number,
  auction: PersonalSnapshot["auction"] | null,
): EdgeCase {
  if (attendedCount === 0 && auction === null) return "zero_activity";
  if (attendedCount === 1 && auction === null) return "one_meetup";
  if (attendedCount === 0 && auction !== null) return "auction_only";
  return "active";
}

function maxConsecutiveMonths(months: readonly number[]): number {
  const sorted = [...new Set(months)].sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  let previous: number | undefined;
  for (const month of sorted) {
    if (previous !== undefined && month === previous + 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > best) best = run;
    previous = month;
  }
  return best;
}

function auctionBadge(
  auction: NonNullable<PersonalSnapshot["auction"]>,
): string {
  if (auction.roles.creator) return "Креатор лотов";
  if (auction.predictions?.is_prophet === true) return "Пророк аукциона";
  if (auction.roles.predictor_winner) {
    return `Угадано прогнозов: ${auction.predictions?.guessed_count ?? 0}`;
  }
  if (auction.roles.raffle_winner) return "Победитель розыгрыша";
  if (auction.roles.set_collector) return "Собрал сет";
  if (auction.bidding !== null && auction.bidding.bids_count > 0) {
    return `Ставок: ${auction.bidding.bids_count}`;
  }
  if (auction.roles.buyer) return "Покупатель лота";
  return "Участник аукциона";
}

function shareCardDefaults(
  archetype: PersonalSnapshot["archetype"],
  coverTitle: string,
  meetups: PersonalSnapshot["meetups"],
  auction: PersonalSnapshot["auction"],
  community: CommunitySnapshot,
): PersonalSnapshot["share_card_defaults"] {
  const stats: PersonalSnapshot["share_card_defaults"]["stats"] = [];
  if (meetups.attended_count >= 1) {
    stats.push({
      key: "attended_count",
      label: "Сходок за год",
      value: String(meetups.attended_count),
      default_enabled: true,
    });
  }
  if (meetups.attended_count >= 2 && meetups.favorite_kinds[0] !== undefined) {
    stats.push({
      key: "favorite_kind",
      label: "Любимый формат",
      value: meetups.favorite_kinds[0].label,
      default_enabled: true,
    });
  }
  if (meetups.attended_count >= 2 && meetups.peak_month !== null) {
    stats.push({
      key: "peak_month",
      label: "Самый активный месяц",
      value: MONTH_NAMES_RU[meetups.peak_month.month - 1] ?? "",
      default_enabled: true,
    });
  }
  if (meetups.consecutive_months_streak !== null) {
    stats.push({
      key: "streak",
      label: "Месяцев подряд",
      value: String(meetups.consecutive_months_streak),
      default_enabled: true,
    });
  }
  if (meetups.unique_people_met > 0) {
    stats.push({
      key: "unique_people_met",
      label: "Людей рядом",
      value: String(meetups.unique_people_met),
      default_enabled: true,
    });
  }
  if (auction !== null) {
    stats.push({
      key: "auction_badge",
      label: "На аукционе",
      value: auctionBadge(auction),
      default_enabled: true,
    });
  }
  stats.push({
    key: "community_meetups",
    label: "Сходок в сообществе",
    value: String(community.meetups.total_count),
    default_enabled: true,
  });
  if (community.auction.lots_sold > 0) {
    stats.push({
      key: "community_auction",
      label: "Итоги аукциона",
      value: `${community.auction.lots_sold} лота · ${community.auction.revenue_rub} ₽`,
      default_enabled: true,
    });
  }
  return {
    headline: archetype?.title ?? "",
    subtitle: coverTitle,
    stats,
  };
}

type CompanionRecord = {
  identityId: string;
  shared: number;
  displayName: string;
  initials: string;
  avatar: string | null;
};

export function buildSnapshot(options: BuildSnapshotOptions): SnapshotV1 {
  const { raw, config, profiles, generated_at } = options;
  const avatars = options.avatars ?? new Map<string, string | null>();
  const calendar = filteredMeetups(raw, config);
  const meetupIds = new Set(calendar.map((meetup) => meetup.meetup_id));
  const attendanceByMeetup = effectiveAttendance(raw, meetupIds);
  const community = buildCommunity(raw, config, calendar, attendanceByMeetup);

  const kindTotals = new Map<KindSlug, number>(
    community.meetups.by_kind.map((entry) => [entry.slug, entry.count]),
  );
  const tagTotals = new Map<string, number>();
  for (const meetup of calendar) {
    for (const tag of meetup.tags) {
      tagTotals.set(tag, (tagTotals.get(tag) ?? 0) + 1);
    }
  }

  const attendedMeetupsByPerson = new Map<string, CalendarMeetup[]>();
  for (const meetup of calendar) {
    const rows = attendanceByMeetup.get(meetup.meetup_id) ?? [];
    for (const row of rows) {
      if (row.identity_id === null) continue;
      const list = attendedMeetupsByPerson.get(row.identity_id) ?? [];
      list.push(meetup);
      attendedMeetupsByPerson.set(row.identity_id, list);
    }
  }
  const activeIdentities = [...raw.identities].sort((a, b) =>
    compareText(a.identity_id, b.identity_id),
  );
  const auction = auctionContext(raw.auction, config);

  const personalByIdentityId: Record<string, PersonalSnapshot> = {};
  for (const identity of activeIdentities) {
    const identityId = identity.identity_id;
    const attendedMeetups = attendedMeetupsByPerson.get(identityId) ?? [];
    const attendedMeetupIds = attendedMeetups.map((meetup) => meetup.meetup_id);
    const attendedSet = new Set(attendedMeetupIds);
    const attendedCount = attendedMeetups.length;

    const monthCounts = new Map<number, number>();
    for (const meetup of attendedMeetups) {
      const month = Number(meetup.date.slice(5, 7));
      monthCounts.set(month, (monthCounts.get(month) ?? 0) + 1);
    }
    const byMonth = [...monthCounts.entries()]
      .map(([month, count]) => ({ month, count }))
      .sort((a, b) => a.month - b.month);
    let peakMonth: PersonalSnapshot["meetups"]["peak_month"] = null;
    if (attendedCount >= 2 && byMonth.length > 0) {
      const best = [...byMonth].sort((a, b) => {
        if (b.count !== a.count) return b.count - a.count;
        return a.month - b.month;
      })[0]!;
      peakMonth = { month: best.month, count: best.count };
    }

    const kindVisits = new Map<KindSlug, number>();
    for (const meetup of attendedMeetups) {
      if (meetup.kind_slug === "") continue;
      kindVisits.set(
        meetup.kind_slug,
        (kindVisits.get(meetup.kind_slug) ?? 0) + 1,
      );
    }
    const favoriteKinds: PersonalSnapshot["meetups"]["favorite_kinds"] =
      attendedCount < 2
        ? []
        : [...kindVisits.entries()]
            .sort((a, b) => {
              if (b[1] !== a[1]) return b[1] - a[1];
              return (
                KIND_CANONICAL_ORDER.indexOf(a[0]) -
                KIND_CANONICAL_ORDER.indexOf(b[0])
              );
            })
            .map(([slug, count]) => ({
              slug,
              label: KIND_LABELS[slug],
              count,
            }));
    const fullKinds: PersonalSnapshot["meetups"]["full_kinds"] = [];
    if (attendedCount > 0) {
      for (const kind of KIND_CANONICAL_ORDER) {
        const total = kindTotals.get(kind) ?? 0;
        if (total < KIND_ELIGIBLE_MIN_COUNT) continue;
        const visited = kindVisits.get(kind) ?? 0;
        if (visited === total) {
          fullKinds.push({
            slug: kind,
            label: KIND_LABELS[kind],
            total_in_year: total,
          });
        }
      }
    }
    const streakMonths = byMonth.map((entry) => entry.month);
    const streak = maxConsecutiveMonths(streakMonths);
    const consecutiveMonthsStreak = streak >= 3 ? streak : null;

    const peopleMet = new Set<string>();
    for (const meetupId of attendedMeetupIds) {
      for (const row of attendanceByMeetup.get(meetupId) ?? []) {
        if (row.identity_id === identityId) continue;
        if (row.identity_id !== null) {
          peopleMet.add(`id:${row.identity_id}`);
        } else if (row.normalized_username !== null) {
          peopleMet.add(`nick:${row.normalized_username}`);
        }
      }
    }

    const personalAuction = buildPersonalAuction(identityId, auction);
    const edgeCase = edgeCaseOf(attendedCount, personalAuction);

    const companionCandidates: CompanionRecord[] = [];
    for (const other of activeIdentities) {
      const otherId = other.identity_id;
      if (otherId === identityId) continue;
      const otherMeetups = attendedMeetupsByPerson.get(otherId) ?? [];
      let shared = 0;
      for (const meetup of otherMeetups) {
        if (attendedSet.has(meetup.meetup_id)) shared += 1;
      }
      if (shared < 2) continue;
      const names = profiles.get(otherId);
      const displayName = names?.display_name ?? fallbackInitials(otherId);
      companionCandidates.push({
        identityId: otherId,
        shared,
        displayName,
        initials: names?.initials ?? fallbackInitials(otherId),
        avatar: avatars.get(otherId) ?? null,
      });
    }
    companionCandidates.sort((a, b) => {
      if (b.shared !== a.shared) return b.shared - a.shared;
      const byName = compareText(a.displayName, b.displayName);
      if (byName !== 0) return byName;
      return compareText(a.identityId, b.identityId);
    });
    const maxShared = companionCandidates[0]?.shared;
    const companions: PersonalSnapshot["companions"] = companionCandidates
      .filter((candidate) => candidate.shared === maxShared)
      .slice(0, 3)
      .map((companion) => ({
        display_name: companion.displayName,
        initials: companion.initials,
        shared_meetups: companion.shared,
        avatar_data_url: companion.avatar,
      }));

    const singles =
      attendedCount === 1 && attendedMeetups[0] !== undefined
        ? {
            meetup_id: attendedMeetups[0].meetup_id,
            date: attendedMeetups[0].date,
            title: attendedMeetups[0].title,
            kind_label: attendedMeetups[0].kind_label,
          }
        : null;
    const attendedDates = new Set(attendedMeetups.map((meetup) => meetup.date));
    const jazzVisits = attendedMeetups.filter(
      (meetup) => meetup.kind_slug === "jazz",
    ).length;
    const jazzCount: 0 | 1 | 2 = jazzVisits >= 2 ? 2 : jazzVisits === 1 ? 1 : 0;
    const memories: PersonalSnapshot["memories"] = {
      oprichnik_2026_08_15: attendedDates.has("2026-08-15"),
      halloween_2026_10_31: attendedDates.has("2026-10-31"),
      jazz_visits_count: jazzCount,
      dnd_2026_02_28: attendedDates.has("2026-02-28"),
      murino_2026_03_01: attendedDates.has("2026-03-01"),
      cottage_2026_07_18: attendedDates.has("2026-07-18"),
    };

    const override = config.archetype_overrides?.[identityId];
    const portraitCandidates = buildPortraitCandidates({
      identityId,
      edgeCase,
      attendedMeetups: attendedMeetups.map((meetup) => ({
        kind_slug: meetup.kind_slug,
        tags: meetup.tags,
        date: meetup.date,
      })),
      kindTotals,
      tagTotals,
      auction: personalAuction,
      ...(override === undefined ? {} : { override }),
    });
    const archetype = portraitCandidates[0] ?? null;

    const meetupSection: PersonalSnapshot["meetups"] = {
      attended_count: attendedCount,
      attended_meetup_ids: attendedMeetupIds,
      by_month: byMonth,
      peak_month: peakMonth,
      favorite_kinds: favoriteKinds,
      unique_people_met: peopleMet.size,
      consecutive_months_streak: consecutiveMonthsStreak,
      full_kinds: fullKinds,
      single_meetup_highlight: singles,
    };
    const resolved = profiles.get(identityId);
    const displayName = resolved?.display_name ?? fallbackInitials(identityId);
    const personal: PersonalSnapshot = {
      edge_case: edgeCase,
      profile: { display_name: displayName },
      meetups: meetupSection,
      companions,
      memories,
      auction: personalAuction,
      archetype,
      portrait_candidates: portraitCandidates,
      share_card_defaults: shareCardDefaults(
        archetype,
        community.cover.working_title,
        meetupSection,
        personalAuction,
        community,
      ),
    };
    personalByIdentityId[identityId] = personal;
  }

  return {
    schema_version: REWIND_SCHEMA_VERSION,
    year: REWIND_YEAR,
    generated_at,
    community,
    personal_by_identity_id: personalByIdentityId,
  };
}

const FALLBACK_INITIALS_ALPHABET = Array.from("АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЭЮЯ");

export function fallbackInitials(identityId: string): string {
  const digest = createHash("sha256").update(identityId).digest();
  const first =
    FALLBACK_INITIALS_ALPHABET[
      (digest[0] ?? 0) % FALLBACK_INITIALS_ALPHABET.length
    ] ?? "А";
  const second =
    FALLBACK_INITIALS_ALPHABET[
      (digest[1] ?? 0) % FALLBACK_INITIALS_ALPHABET.length
    ] ?? "Б";
  return `${first}${second}`;
}
