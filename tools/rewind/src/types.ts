import type { KindSlug } from "./kinds.js";

export const REWIND_YEAR = 2026;
export const REWIND_FROZEN_AT = "2026-12-30";
export const REWIND_WORKING_TITLE = "Солегуфики: Распаковка 2026";
export const REWIND_SCHEMA_VERSION = 1;

export type EdgeCase =
  "zero_activity" | "one_meetup" | "auction_only" | "active";

export type AccentSlug = KindSlug | "auction" | "community";

export type ChatCounterKey =
  "beglov" | "ya_ne_pridu" | "i_bez_nas" | "top_drop" | "do_in_advance";

export type Portrait = {
  code: string;
  source: "override" | "generated" | "fallback";
  title: string;
  subtitle: string;
  accent_slug: AccentSlug;
  hat: string;
  props: string[];
  palette: string;
  tag: string;
};

export type CommunitySnapshot = {
  cover: {
    working_title: string;
    frozen_at: string;
  };
  meetups: {
    total_count: number;
    active_months_count: number;
    by_month: Array<{ month: number; count: number }>;
    peak_months: Array<{ month: number; count: number }>;
    by_kind: Array<{
      slug: KindSlug;
      label: string;
      count: number;
      eligible_for_full_kind: boolean;
    }>;
    uncategorized_count: number;
    calendar: Array<{
      meetup_id: string;
      date: string;
      title: string;
      kind_slug: KindSlug | "";
      kind_label: string;
      tags: string[];
      attendees_count: number;
    }>;
  };
  highlights: {
    barhopping: {
      events_count: number;
      bars_total: number;
      bars_spring: number;
      bars_autumn: number;
      distance_km_min: number;
      distance_km_max: number;
    };
    cinema: {
      total_films: number;
      by_event: { cottage: number; halloween: number; new_year_stream: number };
      roulette_titles: string[];
    };
    music: {
      total_tracks: number;
      unique_tracks: number;
      playlists: { cottage: number; halloween: number };
      top_artists: Array<{ name: string; count: number }>;
      crossover_track: string;
      crossover_artists: string[];
      genres_overall: Array<{
        label: string;
        count: number;
        share_pct: number;
      }>;
      genres_by_playlist: {
        cottage: Array<{ label: string; count: number; share_pct: number }>;
        halloween: Array<{ label: string; count: number; share_pct: number }>;
      } | null;
    };
    quizzes: {
      team_name: string;
      games_count: number;
      awards_note: string | null;
    };
    secret_santa: {
      participants_count: number;
    };
  };
  chat: {
    counters: Array<{
      key: ChatCounterKey;
      label: string;
      count: number;
      note: string | null;
    }>;
    dates_rhetorical: {
      question: string;
      answer: string;
    };
    // Устаревшее поле для совместимости: канонический источник —
    // счётчик chat.counters с key = "do_in_advance".
    do_in_advance_note: string | null;
  };
  auction: {
    auction_id: string;
    lots_total: number;
    lots_sold: number;
    revenue_rub: number;
    donation_goal_rub: number;
    donation_goal_reached: boolean;
    bids_total: number;
    bids_manual: number;
    bids_proxy: number;
    participants_count: number;
    buyers_count: number;
    predictions_participants: number;
    raffle_tickets_count: number;
    creators_count: number;
    featured_lots: Array<{
      lot_id: string;
      title: string;
      image_asset: string | null;
    }>;
  };
  conditional_stories: {
    oprichnik_goyda: {
      chat_mentions: number;
      book_mentions: number | null;
    };
    halloween: {
      duration_hours: number;
      lectures: string[];
      // Исключено решением 31.12.2026; поле остаётся пустой строкой ради
      // обратной совместимости схемы v1.
      food_story: string;
    };
    dnd: {
      players_count: number;
      has_gm: boolean;
    };
  };
};

export type PersonalSnapshot = {
  edge_case: EdgeCase;
  profile: {
    display_name: string;
  };
  meetups: {
    attended_count: number;
    attended_meetup_ids: string[];
    by_month: Array<{ month: number; count: number }>;
    peak_month: { month: number; count: number } | null;
    favorite_kinds: Array<{
      slug: KindSlug;
      label: string;
      count: number;
    }>;
    unique_people_met: number;
    consecutive_months_streak: number | null;
    full_kinds: Array<{
      slug: KindSlug;
      label: string;
      total_in_year: number;
    }>;
    single_meetup_highlight: {
      meetup_id: string;
      date: string;
      title: string;
      kind_label: string;
    } | null;
  };
  companions: Array<{
    display_name: string;
    initials: string;
    shared_meetups: number;
    avatar_data_url: string | null;
  }>;
  memories: {
    oprichnik_2026_08_15: boolean;
    halloween_2026_10_31: boolean;
    jazz_visits_count: 0 | 1 | 2;
    dnd_2026_02_28: boolean;
    murino_2026_03_01: boolean;
    cottage_2026_07_18: boolean;
  };
  auction: {
    roles: {
      bidder: boolean;
      buyer: boolean;
      creator: boolean;
      predictor_winner: boolean;
      raffle_participant: boolean;
      raffle_winner: boolean;
      set_collector: boolean;
    };
    bidding: {
      bids_count: number;
      lots_bid_on_count: number;
      purchases: Array<{
        lot_id: string;
        title: string;
        price_rub: number;
        image_asset: string | null;
      }>;
      total_spent_rub: number;
    } | null;
    creator: {
      lots_count: number;
      sold_revenue_rub: number;
      bids_count: number;
      lots: Array<{
        lot_id: string;
        title: string;
        sold: boolean;
        final_price_rub: number | null;
        image_asset: string | null;
      }>;
    } | null;
    predictions: {
      guessed_count: number;
      nominations_guessed: string[];
      is_prophet: boolean;
    } | null;
    raffle: {
      ticket_number: number;
      won: boolean;
    } | null;
    lot_sets_collected: string[];
  } | null;
  // Основной портрет = первый из portrait_candidates; null, когда портрета
  // нет (0/0, personal = null, только билет розыгрыша без значимых фактов).
  archetype: Portrait | null;
  // Все подходящие портреты в порядке примерки; опционален для обратной
  // совместимости старых снимков v1, генератор пишет всегда.
  portrait_candidates?: Portrait[];
  share_card_defaults: {
    headline: string;
    subtitle: string;
    stats: Array<{
      key:
        | "attended_count"
        | "favorite_kind"
        | "peak_month"
        | "streak"
        | "unique_people_met"
        | "auction_badge"
        | "community_meetups"
        | "community_auction";
      label: string;
      value: string;
      default_enabled: boolean;
    }>;
  };
};

export type SnapshotV1 = {
  schema_version: 1;
  year: 2026;
  generated_at: string;
  community: CommunitySnapshot;
  personal_by_identity_id: Record<string, PersonalSnapshot>;
};

export type MeetupAnnotation = {
  kind_slug: KindSlug | "";
  kind_label: string;
  tags: string[];
  public_title_override?: string | null;
};

export type ArchetypeOverride = {
  code: string;
  title: string;
  subtitle: string;
  accent_slug: AccentSlug;
  // Визуал ручного портрета опционален; безопасные дефолты применяет
  // генератор (hat = "", props = [], palette = accent_slug, tag = "").
  hat?: string;
  props?: string[];
  palette?: string;
  tag?: string;
};

export type GenreStat = { label: string; count: number; share_pct: number };

export type CuratedFacts = {
  cover_working_title?: string;
  donation_goal_rub: number;
  featured_lot_ids?: string[];
  highlights: CommunitySnapshot["highlights"];
  chat: CommunitySnapshot["chat"];
  conditional_stories: CommunitySnapshot["conditional_stories"];
};

export type CuratedConfig = {
  year: number;
  frozen_at: string;
  auction_id: string;
  meetup_annotations: Record<string, MeetupAnnotation>;
  lot_creators: Record<string, string>;
  lot_image_assets?: Record<string, string>;
  display_name_overrides?: Record<string, string>;
  archetype_overrides?: Record<string, ArchetypeOverride>;
  avatars?: {
    enabled: boolean;
    max_bytes_per_avatar: number;
    max_total_snapshot_bytes: number;
  };
  curated_facts: CuratedFacts;
};

export type RawMeetup = {
  id: string;
  title: string;
  date: string;
  lifecycle: string;
  visibility: string;
};

export type RawAttendance = {
  meetup_id: string;
  identity_id: string | null;
  normalized_username: string | null;
};

export type RawIdentity = {
  identity_id: string;
  telegram_user_id: string;
  username: string | null;
};

export type RawLot = {
  lot_id: string;
  title: string;
  sold: boolean;
  winner_id: string | null;
  final_price_minor: number | null;
};

export type RawBid = {
  lot_id: string;
  participant_id: string;
  origin: "Manual" | "Proxy";
  source: string | null;
  removed: boolean;
};

export type RawInvoice = {
  lot_id: string;
  winner_id: string;
  amount_minor: number;
  currency: string;
  status: string;
};

export type RawPredictionResult = {
  participant_id: string;
  nomination: string;
  guessed: boolean;
};

export type RawPredictionEntry = {
  participant_id: string;
  round: string;
  nomination: string;
};

export type RawLotSet = {
  name: string;
  collector_id: string;
};

export type RawSettledNomination = {
  nomination: string;
  winners: number;
};

export type RawAuctionData = {
  auction_id: string;
  auction_status?: string | null;
  lots: RawLot[];
  bids: RawBid[];
  invoices: RawInvoice[];
  predictions: RawPredictionResult[];
  prediction_entries?: RawPredictionEntry[];
  raffle_tickets: string[];
  raffle_winner_ticket: number | null;
  lot_sets: RawLotSet[];
  settled_nominations: RawSettledNomination[];
};

export type RawDecline = {
  meetup_id: string;
  identity_id: string;
};

export type RawRewindData = {
  year: number;
  meetups: RawMeetup[];
  attendances: RawAttendance[];
  declines: RawDecline[];
  identities: RawIdentity[];
  auction: RawAuctionData;
};

export type ResolvedProfile = {
  display_name: string;
  initials: string;
  avatar_data_url: string | null;
};
