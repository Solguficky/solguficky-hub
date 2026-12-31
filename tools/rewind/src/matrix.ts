import { createHash } from "node:crypto";
import type { EdgeCase, PersonalSnapshot, SnapshotV1 } from "./types.js";

// Локальная диагностическая матрица (К-5): только в CLI, без прод-имперсонации.
// Обезличена: наружу идут псевдонимы P-<hash> и ветки кадров, без имён,
// аватаров, identity_id и любых денежных сумм.

export type Frame = {
  id: string;
  label: string;
  duration_seconds: number;
};

export type MatrixRow = {
  participant: string;
  edge_case: EdgeCase | "missing";
  meetups_bucket: "0" | "1" | "2+";
  auction_present: boolean;
  frames: Frame[];
  frame_count: number;
  estimated_duration_seconds: number;
};

export type MatrixReport = {
  distribution: {
    total_participants: number;
    meetups: { zero: number; one: number; many: number };
    auction: { none: number; present: number };
    edge_cases: Record<string, number>;
  };
  participants: MatrixRow[];
};

const COMMON_FRAMES: readonly Frame[] = [
  {
    id: "cover",
    label: "Обложка «Солегуфики: итоги 2026»",
    duration_seconds: 6,
  },
  {
    id: "year_rhythm",
    label: "Ритм года: 20 сходок в 11 месяцах",
    duration_seconds: 10,
  },
  {
    id: "barhopping",
    label: "Бархоппинги: 15 заведений",
    duration_seconds: 10,
  },
  { id: "cinema", label: "Кинорулетка: 24 фильма", duration_seconds: 10 },
  { id: "music", label: "Музыка: 93 трека", duration_seconds: 12 },
  { id: "quizzes", label: "Игровые квизы", duration_seconds: 8 },
  { id: "secret_santa", label: "Тайный Санта", duration_seconds: 8 },
  { id: "chat_memes", label: "Мемы чата", duration_seconds: 10 },
  {
    id: "auction_community",
    label: "Общие итоги аукциона",
    duration_seconds: 10,
  },
  { id: "new_year", label: "Новогодняя мини-сходка", duration_seconds: 8 },
];

function pctHash(identityId: string): string {
  return createHash("sha256").update(identityId).digest("hex").slice(0, 8);
}

export function buildFramePlan(personal: PersonalSnapshot | null): Frame[] {
  const frames: Frame[] = [...COMMON_FRAMES];
  if (personal === null) {
    frames.push(
      {
        id: "invitation_2027",
        label: "Приглашение в 2027",
        duration_seconds: 8,
      },
      {
        id: "archetype",
        label: "Тёплый типаж нового года",
        duration_seconds: 10,
      },
      { id: "share_card", label: "Карточка 9:16", duration_seconds: 12 },
    );
    return frames;
  }
  const memories = personal.memories;
  if (memories.oprichnik_2026_08_15) {
    frames.push({
      id: "memory_oprichnik",
      label: "Условное воспоминание: «День опричника»",
      duration_seconds: 10,
    });
  }
  if (memories.halloween_2026_10_31) {
    frames.push({
      id: "memory_halloween",
      label: "Условное воспоминание: Хэллоуин",
      duration_seconds: 12,
    });
  }
  if (memories.jazz_visits_count >= 1) {
    frames.push({
      id: "memory_jazz",
      label:
        memories.jazz_visits_count === 2
          ? "Условное воспоминание: оба раза с тобой"
          : "Условное воспоминание: Джазогуфики",
      duration_seconds: 8,
    });
  }
  if (memories.dnd_2026_02_28) {
    frames.push({
      id: "memory_dnd",
      label: "Условное воспоминание: D&D",
      duration_seconds: 8,
    });
  }
  if (memories.murino_2026_03_01) {
    frames.push({
      id: "memory_murino",
      label: "Условное воспоминание: Мурино",
      duration_seconds: 8,
    });
  }
  if (memories.cottage_2026_07_18) {
    frames.push({
      id: "memory_cottage",
      label: "Условное воспоминание: Коттедж",
      duration_seconds: 8,
    });
  }

  const meetups = personal.meetups;
  if (personal.meetups.single_meetup_highlight !== null) {
    frames.push({
      id: "first_meetup",
      label: "Первая встреча: начало положено",
      duration_seconds: 10,
    });
  }
  if (meetups.attended_count >= 1) {
    frames.push({
      id: "meetups_summary",
      label: "Личные сходки",
      duration_seconds: 10,
    });
  }
  if (meetups.favorite_kinds.length > 0) {
    frames.push({
      id: "favorite_kind",
      label: "Любимый формат",
      duration_seconds: 8,
    });
  }
  if (meetups.peak_month !== null) {
    frames.push({
      id: "peak_month",
      label: "Самый активный месяц",
      duration_seconds: 8,
    });
  }
  if (meetups.consecutive_months_streak !== null) {
    frames.push({
      id: "streak",
      label: "Серия месяцев подряд",
      duration_seconds: 8,
    });
  }
  if (meetups.full_kinds.length > 0) {
    frames.push({
      id: "full_kinds",
      label: "Все встречи формата",
      duration_seconds: 8,
    });
  }
  if (meetups.unique_people_met > 0) {
    frames.push({
      id: "unique_people_met",
      label: "Сколько людей рядом",
      duration_seconds: 8,
    });
  }
  if (personal.companions.length > 0) {
    frames.push({
      id: "companions",
      label: "Напарник по сходкам",
      duration_seconds: 12,
    });
  }
  if (personal.auction !== null) {
    frames.push({
      id: "auction_personal",
      label: "Личный аукцион",
      duration_seconds: 12,
    });
  }
  if (
    personal.edge_case === "auction_only" ||
    personal.edge_case === "zero_activity"
  ) {
    frames.push({
      id: "invitation_2027",
      label: "Приглашение на живые встречи 2027",
      duration_seconds: 8,
    });
  }
  frames.push(
    {
      id: "archetype",
      label: `Типаж: ${personal.archetype.title}`,
      duration_seconds: 10,
    },
    { id: "share_card", label: "Карточка 9:16", duration_seconds: 12 },
  );
  return frames;
}

function bucketOf(count: number): "0" | "1" | "2+" {
  if (count === 0) return "0";
  if (count === 1) return "1";
  return "2+";
}

export function buildMatrix(snapshot: SnapshotV1): MatrixReport {
  const distribution: MatrixReport["distribution"] = {
    total_participants: 0,
    meetups: { zero: 0, one: 0, many: 0 },
    auction: { none: 0, present: 0 },
    edge_cases: {},
  };
  const participants: MatrixRow[] = [];
  const keys = Object.keys(snapshot.personal_by_identity_id).sort();
  for (const identityId of keys) {
    const personal = snapshot.personal_by_identity_id[identityId];
    if (personal === undefined) continue;
    const frames = buildFramePlan(personal);
    const duration = frames.reduce(
      (sum, frame) => sum + frame.duration_seconds,
      0,
    );
    const bucket = bucketOf(personal.meetups.attended_count);
    const row: MatrixRow = {
      participant: `P-${pctHash(identityId)}`,
      edge_case: personal.edge_case,
      meetups_bucket: bucket,
      auction_present: personal.auction !== null,
      frames,
      frame_count: frames.length,
      estimated_duration_seconds: duration,
    };
    participants.push(row);
    distribution.total_participants += 1;
    if (bucket === "0") distribution.meetups.zero += 1;
    else if (bucket === "1") distribution.meetups.one += 1;
    else distribution.meetups.many += 1;
    if (personal.auction !== null) distribution.auction.present += 1;
    else distribution.auction.none += 1;
    distribution.edge_cases[personal.edge_case] =
      (distribution.edge_cases[personal.edge_case] ?? 0) + 1;
  }
  return { distribution, participants };
}

export function formatMatrixText(report: MatrixReport): string {
  const lines: string[] = [];
  lines.push(
    `Всего профилей: ${report.distribution.total_participants} | сходки 0/1/2+: ${report.distribution.meetups.zero}/${report.distribution.meetups.one}/${report.distribution.meetups.many} | аукцион нет/есть: ${report.distribution.auction.none}/${report.distribution.auction.present}`,
  );
  const edgeCases = Object.entries(report.distribution.edge_cases)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, count]) => `${name}=${count}`)
    .join(", ");
  lines.push(`Краевые случаи: ${edgeCases}`);
  for (const row of report.participants) {
    lines.push(
      `${row.participant} | ${row.edge_case} | сходки ${row.meetups_bucket} | аукцион ${row.auction_present ? "да" : "нет"} | кадров ${row.frame_count} | ~${row.estimated_duration_seconds}с`,
    );
    lines.push(`  ветки: ${row.frames.map((frame) => frame.id).join(", ")}`);
  }
  return `${lines.join("\n")}\n`;
}
