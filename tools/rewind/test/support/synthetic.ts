import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseCuratedConfig } from "../../src/config.js";
import type { TelegramFetcher } from "../../src/telegram.js";
import type {
  CuratedConfig,
  RawAuctionData,
  RawRewindData,
} from "../../src/types.js";

export const exampleConfigPath = fileURLToPath(
  new URL("../../config/curated-2026.example.json", import.meta.url),
);

// Явные UUIDv7 из 20 сходок: индексы 1..20 совпадают с config-примером.
export const meetupIds = Array.from({ length: 20 }, (_, index) => {
  const suffix = String(index + 1).padStart(3, "0");
  return `01940000-0000-7000-8000-000000000${suffix}`;
});

export const identityIds = {
  alice: "0190c0de-0000-7000-8000-000000000001",
  boris: "0190c0de-0000-7000-8000-000000000002",
  vera: "0190c0de-0000-7000-8000-000000000003",
  gleb: "0190c0de-0000-7000-8000-000000000004",
  dina: "0190c0de-0000-7000-8000-000000000005",
  egor: "0190c0de-0000-7000-8000-000000000006",
  zhenya: "0190c0de-0000-7000-8000-000000000007",
  zoya: "0190c0de-0000-7000-8000-000000000008",
  ira: "0190c0de-0000-7000-8000-000000000009",
} as const;

export const lotIds = {
  first: "01940000-0000-7000-8000-000000000101",
  second: "01940000-0000-7000-8000-000000000102",
  third: "01940000-0000-7000-8000-000000000103",
  excluded: "01940000-0000-7000-8000-000000000104",
} as const;

export const eventDateAndTitle: Array<{ date: string; title: string }> = [
  { date: "2026-01-14", title: "Квиз 300к1" },
  { date: "2026-01-31", title: "Джаз #1" },
  { date: "2026-02-06", title: "Порез на собаке" },
  { date: "2026-02-08", title: "Маякогуфики" },
  { date: "2026-02-20", title: "Lithum" },
  { date: "2026-02-28", title: "D&D" },
  { date: "2026-03-01", title: "Мурино" },
  { date: "2026-04-05", title: "Книжный клуб #1: Безмолвный пациент" },
  { date: "2026-05-10", title: "Игровой квиз #1" },
  { date: "2026-05-16", title: "Бархоппинг #1 (весна)" },
  { date: "2026-06-14", title: "Гаражсейл" },
  { date: "2026-06-21", title: "Сходка 21.06" },
  { date: "2026-07-18", title: "Коттедж" },
  { date: "2026-08-08", title: "Игровой квиз #2" },
  { date: "2026-08-15", title: "Книжный клуб #2: День опричника" },
  { date: "2026-08-29", title: "Джаз #2" },
  { date: "2026-09-05", title: "Лесогуфики" },
  { date: "2026-09-26", title: "Бархоппинг #2 (осень)" },
  { date: "2026-10-31", title: "Хэллоуин" },
  { date: "2026-12-26", title: "Новогодняя мини-сходка / стрим" },
];

// 1x1 PNG (валидный image/png, маленький data URL <= 16 KiB).
export const tinyPngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
export const tinyPngDataUrl = `data:image/png;base64,${tinyPngBase64}`;

export function syntheticTelegramFetcher(): TelegramFetcher & {
  chatCalls: string[];
} {
  const chatCalls: string[] = [];
  return {
    chatCalls,
    async getChat(userId: string) {
      chatCalls.push(userId);
      if (userId === "1002") {
        return { first_name: "Борис", username: "@ignored_nick" };
      }
      if (userId === "1009") {
        return { first_name: "@handle_only" };
      }
      return null;
    },
    async getUserProfilePhotos(userId: string) {
      if (userId === "1002") {
        return {
          photos: [
            [
              { file_id: "small", width: 10, height: 10 },
              { file_id: "big", width: 50, height: 50 },
            ],
          ],
        };
      }
      return { photos: [] };
    },
    async getFile(fileId: string) {
      return fileId === "big" ? { file_path: "photos/big.png" } : null;
    },
    async downloadFile(filePath: string) {
      if (filePath !== "photos/big.png") return null;
      return Buffer.from(tinyPngBase64, "base64");
    },
  };
}

export async function syntheticConfig(): Promise<CuratedConfig> {
  return parseCuratedConfig(await readFile(exampleConfigPath, "utf8"));
}

export function syntheticRaw(): RawRewindData {
  const meetups = eventDateAndTitle.map((event, index) => ({
    id: meetupIds[index]!,
    title: event.title,
    date: event.date,
    lifecycle: "held",
    visibility: "visible",
  }));
  // Отменённая и скрытая сходки не входят в Rewind, даже если на них есть отметки.
  meetups.push(
    {
      id: "01940000-0000-7000-8000-000000000901",
      title: "Отменённая сходка",
      date: "2026-05-01",
      lifecycle: "cancelled",
      visibility: "visible",
    },
    {
      id: "01940000-0000-7000-8000-000000000902",
      title: "Скрытая сходка",
      date: "2026-05-02",
      lifecycle: "held",
      visibility: "hidden",
    },
  );

  const attendances = [
    // Алиса — полный ветеран: 8 сходок, янв/мар/апр/май/авг/окт.
    {
      meetup_id: meetupIds[0]!,
      identity_id: identityIds.alice,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[1]!,
      identity_id: identityIds.alice,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[6]!,
      identity_id: identityIds.alice,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[7]!,
      identity_id: identityIds.alice,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[9]!,
      identity_id: identityIds.alice,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[14]!,
      identity_id: identityIds.alice,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[15]!,
      identity_id: identityIds.alice,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[18]!,
      identity_id: identityIds.alice,
      normalized_username: null,
    },
    // Борис — 6 сходок, общих с Алисой.
    {
      meetup_id: meetupIds[0]!,
      identity_id: identityIds.boris,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[6]!,
      identity_id: identityIds.boris,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[7]!,
      identity_id: identityIds.boris,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[9]!,
      identity_id: identityIds.boris,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[14]!,
      identity_id: identityIds.boris,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[18]!,
      identity_id: identityIds.boris,
      normalized_username: null,
    },
    // Зоя и Ира — по 2 общих с Алисой и Борисом сходки (ничья напарников).
    {
      meetup_id: meetupIds[6]!,
      identity_id: identityIds.zoya,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[7]!,
      identity_id: identityIds.zoya,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[6]!,
      identity_id: identityIds.ira,
      normalized_username: null,
    },
    {
      meetup_id: meetupIds[7]!,
      identity_id: identityIds.ira,
      normalized_username: null,
    },
    // Вера — одна сходка.
    {
      meetup_id: meetupIds[2]!,
      identity_id: identityIds.vera,
      normalized_username: null,
    },
    // Женя — отметка и отказ «Я не был»: в счёт не идёт.
    {
      meetup_id: meetupIds[0]!,
      identity_id: identityIds.zhenya,
      normalized_username: null,
    },
    // Глеб — 0 сходок.
    // Непривязанные ники участвуют в attendees_count и unique_people_met.
    {
      meetup_id: meetupIds[0]!,
      identity_id: null,
      normalized_username: "guest_one",
    },
    {
      meetup_id: meetupIds[0]!,
      identity_id: null,
      normalized_username: "guest_two",
    },
    {
      meetup_id: meetupIds[6]!,
      identity_id: null,
      normalized_username: "guest_one",
    },
    // Посещения отменённой и скрытой сходок не считаются.
    {
      meetup_id: "01940000-0000-7000-8000-000000000901",
      identity_id: identityIds.alice,
      normalized_username: null,
    },
    {
      meetup_id: "01940000-0000-7000-8000-000000000902",
      identity_id: identityIds.alice,
      normalized_username: null,
    },
  ];

  const identities = [
    {
      identity_id: identityIds.alice,
      telegram_user_id: "1001",
      username: "alice_nick",
    },
    {
      identity_id: identityIds.boris,
      telegram_user_id: "1002",
      username: "boris_nick",
    },
    {
      identity_id: identityIds.vera,
      telegram_user_id: "1003",
      username: "vera_nick",
    },
    {
      identity_id: identityIds.gleb,
      telegram_user_id: "1004",
      username: "gleb_nick",
    },
    {
      identity_id: identityIds.dina,
      telegram_user_id: "1005",
      username: "dina_nick",
    },
    {
      identity_id: identityIds.egor,
      telegram_user_id: "1006",
      username: "egor_nick",
    },
    {
      identity_id: identityIds.zhenya,
      telegram_user_id: "1007",
      username: "zhenya_nick",
    },
    {
      identity_id: identityIds.zoya,
      telegram_user_id: "1008",
      username: "zoya_nick",
    },
    {
      identity_id: identityIds.ira,
      telegram_user_id: "1009",
      username: "ira_nick",
    },
  ];

  const auction: RawAuctionData = {
    auction_id: "01940000-0000-5000-8000-000000000099",
    lots: [
      {
        lot_id: lotIds.first,
        title: "Синтетический лот",
        sold: true,
        winner_id: identityIds.boris,
        final_price_minor: 5_000_000,
      },
      {
        lot_id: lotIds.second,
        title: "Авторский лот",
        sold: true,
        winner_id: identityIds.dina,
        final_price_minor: 1_008_900,
      },
      {
        lot_id: lotIds.third,
        title: "Второй авторский лот",
        sold: false,
        winner_id: null,
        final_price_minor: null,
      },
      {
        lot_id: lotIds.excluded,
        title: "Свыня",
        sold: true,
        winner_id: identityIds.boris,
        final_price_minor: 900_000,
      },
    ],
    bids: [
      {
        lot_id: lotIds.first,
        participant_id: identityIds.boris,
        origin: "Manual",
        source: "Bot",
        removed: false,
      },
      {
        lot_id: lotIds.first,
        participant_id: identityIds.dina,
        origin: "Manual",
        source: "Bot",
        removed: false,
      },
      {
        lot_id: lotIds.first,
        participant_id: identityIds.dina,
        origin: "Proxy",
        source: "Bot",
        removed: false,
      },
      {
        lot_id: lotIds.first,
        participant_id: identityIds.dina,
        origin: "Manual",
        source: "Floor",
        removed: false,
      },
      {
        lot_id: lotIds.second,
        participant_id: identityIds.dina,
        origin: "Manual",
        source: "Bot",
        removed: true,
      },
      {
        lot_id: lotIds.second,
        participant_id: identityIds.boris,
        origin: "Proxy",
        source: "Bot",
        removed: false,
      },
      {
        lot_id: lotIds.third,
        participant_id: identityIds.zoya,
        origin: "Manual",
        source: "Bot",
        removed: false,
      },
      {
        lot_id: lotIds.third,
        participant_id: identityIds.zhenya,
        origin: "Manual",
        source: "Bot",
        removed: true,
      },
      {
        lot_id: lotIds.excluded,
        participant_id: identityIds.boris,
        origin: "Manual",
        source: "Bot",
        removed: false,
      },
    ],
    invoices: [
      {
        lot_id: lotIds.first,
        winner_id: identityIds.boris,
        amount_minor: 5_000_000,
        currency: "RUB",
        status: "Paid",
      },
      {
        lot_id: lotIds.second,
        winner_id: identityIds.dina,
        amount_minor: 1_008_900,
        currency: "RUB",
        status: "HandedOver",
      },
      {
        lot_id: lotIds.third,
        winner_id: identityIds.zoya,
        amount_minor: 100_000,
        currency: "RUB",
        status: "Unredeemed",
      },
      {
        lot_id: lotIds.excluded,
        winner_id: identityIds.boris,
        amount_minor: 50_000,
        currency: "RUB",
        status: "Unredeemed",
      },
    ],
    predictions: [
      {
        participant_id: identityIds.dina,
        nomination: "most_expensive_lot",
        guessed: true,
      },
      {
        participant_id: identityIds.dina,
        nomination: "total_bids",
        guessed: true,
      },
      {
        participant_id: identityIds.dina,
        nomination: "most_bids_lot",
        guessed: false,
      },
      {
        participant_id: identityIds.boris,
        nomination: "most_expensive_lot",
        guessed: true,
      },
      {
        participant_id: identityIds.boris,
        nomination: "total_bids",
        guessed: false,
      },
      {
        participant_id: identityIds.egor,
        nomination: "total_bids",
        guessed: false,
      },
      {
        participant_id: identityIds.egor,
        nomination: "total_sales",
        guessed: false,
      },
      {
        participant_id: identityIds.zoya,
        nomination: "total_sales",
        guessed: false,
      },
    ],
    raffle_tickets: [identityIds.boris, identityIds.dina, identityIds.zoya],
    raffle_winner_ticket: 2,
    lot_sets: [{ name: "Новогодний сет", collector_id: identityIds.dina }],
    settled_nominations: [
      { nomination: "most_expensive_lot", winners: 2 },
      { nomination: "total_bids", winners: 1 },
      { nomination: "total_sales", winners: 0 },
      { nomination: "most_bids_lot", winners: 0 },
    ],
  };

  return {
    year: 2026,
    meetups,
    attendances,
    declines: [{ meetup_id: meetupIds[0]!, identity_id: identityIds.zhenya }],
    identities,
    auction,
  };
}
