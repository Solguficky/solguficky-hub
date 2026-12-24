import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  meetupIdFromStartLink,
  openBotWire,
  openDirectClients,
  type Person,
  readContourEnvironment,
} from "../../../apps/hub-bot/testkit/index.js";
import { fillsMeetupForm, organizerAtStart, titleFor } from "./steps.js";

// Материалы сходки через настоящий Meetups. Команды материала несут
// `expected_version`, которую Meetups проверяет только значением, а тип
// init-формы клиента её не требует: без этого провода бот неделю слал их без
// версии, и расхождение нашёл лишь живой прогон (наблюдение 2026-09-27, PER-393).
const environment = readContourEnvironment();
const direct = openDirectClients(environment);
const wire = openBotWire(environment);

beforeAll(async () => {
  await direct.waitUntilReachable();
});

afterAll(() => {
  wire.close();
  direct.close();
});

function buttonOf(person: Person, label: string) {
  const button = person
    .history()
    .at(-1)
    ?.rows.flat()
    .find((candidate) => candidate.text === label);
  if (button === undefined) throw new Error(`кнопки «${label}» нет`);
  return button;
}

/**
 * Опубликованная сходка, у которой администратор открыл материалы и дошёл до
 * подтверждения пересланного поста канала.
 */
async function organizerConfirmingMaterial(scenario: string) {
  const {
    telegramUserId,
    adminId,
    person: organizer,
  } = await organizerAtStart(wire, direct);
  const title = titleFor(scenario, telegramUserId);
  await organizer.says("/manage");
  await organizer.presses("Сходки и объявления");
  await organizer.presses("Создать сходку");
  await fillsMeetupForm(organizer, title);
  await organizer.presses("🌐 Опубликовать");
  await organizer.presses("Опубликовать и оповестить");
  const meetupId = meetupIdFromStartLink(organizer.sees());

  await organizer.opensLink(meetupId);
  await organizer.presses("📎 Материалы (0)");
  await organizer.presses("📎 Прикрепить");
  await organizer.forwardsChannelPost("solguficky_contour", 77);
  await organizer.says("Программа вечера");
  expect(organizer.sees()).toContain("Прикрепить материал?");
  return { adminId, meetupId, organizer };
}

describe("материалы сходки", () => {
  it("администратор прикрепляет и убирает материал, и Meetups хранит это", async () => {
    const { adminId, meetupId, organizer } =
      await organizerConfirmingMaterial("материал");

    await organizer.presses("✔️ Да, прикрепить");

    expect(organizer.sees()).toContain("1. 🔗 Программа вечера");
    // Ссылка — URL-кнопка: её нет в `buttons()`, а клавиатура последнего
    // экрана хранит подпись, вид и адрес.
    expect(buttonOf(organizer, "1 · 🔗 Программа вечера")).toEqual({
      text: "1 · 🔗 Программа вечера",
      kind: "url",
      target: "https://t.me/solguficky_contour/77",
    });
    expect(organizer.buttons()).toEqual(
      expect.arrayContaining(["📎 Прикрепить", "↕️ Порядок", "‹ Сходка"]),
    );
    expect(await direct.materialsAsAdmin(adminId, meetupId)).toEqual([
      "Программа вечера",
    ]);

    await organizer.presses("↕️ Порядок");
    expect(organizer.sees()).toContain("Материалы · порядок");
    expect(organizer.sees()).toContain("1. 🔗 Программа вечера");
    expect(buttonOf(organizer, "1")).toEqual({
      text: "1",
      kind: "url",
      target: "https://t.me/solguficky_contour/77",
    });
    expect(organizer.buttons()).toEqual(
      expect.arrayContaining(["↑", "↓", "🗑", "‹ Материалы"]),
    );

    await organizer.presses("🗑");
    expect(organizer.sees()).toContain("Убрать материал?");
    expect(organizer.sees()).toContain(
      "Оригинал в Telegram останется на месте",
    );
    await organizer.presses("✔️ Да, убрать материал");

    expect(organizer.sees()).toContain("Пока ничего не прикреплено.");
    expect(organizer.buttons()).toContain("📎 Прикрепить");
    expect(organizer.buttons()).not.toContain("↕️ Порядок");
    expect(await direct.materialsAsAdmin(adminId, meetupId)).toEqual([]);
  });

  it("фото доезжает до Meetups с видом и возвращается постером в карточке", async () => {
    const { telegramUserId, person: organizer } = await organizerAtStart(
      wire,
      direct,
    );
    await organizer.says("/manage");
    await organizer.presses("Сходки и объявления");
    await organizer.presses("Создать сходку");
    await fillsMeetupForm(organizer, titleFor("постер", telegramUserId));
    await organizer.presses("🌐 Опубликовать");
    await organizer.presses("Опубликовать и оповестить");
    await organizer.opensLink(meetupIdFromStartLink(organizer.sees()));
    await organizer.presses("📎 Материалы (0)");
    await organizer.presses("📎 Прикрепить");
    await organizer.sendsPhoto("jpeg", "Афиша");
    // Подпись стала названием: подтверждение пришло без вопроса о названии.
    expect(organizer.sees()).toContain("Прикрепить материал?");
    expect(organizer.sees()).toContain("Название: Афиша");
    await organizer.presses("✔️ Да, прикрепить");
    expect(organizer.sees()).toContain("1. 🖼 Афиша");
    expect(organizer.buttons()).toEqual(
      expect.arrayContaining([
        "1 · 🖼 Афиша",
        "📎 Прикрепить",
        "↕️ Порядок",
        "‹ Сходка",
      ]),
    );

    await organizer.presses("‹ Сходка");

    // Вид файла пережил круг через Meetups: без него карточка пришла бы без фото.
    expect(organizer.posters()).toBe(1);
  });

  it("прикрепление по устаревшей карточке даёт кадр конфликта и повторяется по свежей", async () => {
    const { adminId, meetupId, organizer } = await organizerConfirmingMaterial(
      "материал поверх правки",
    );
    await direct.renameAsAdmin(adminId, meetupId, "Переименована мимо бота");

    await organizer.presses("✔️ Да, прикрепить");

    expect(organizer.sees()).toContain("Сходка уже изменилась.");
    expect(await direct.materialsAsAdmin(adminId, meetupId)).toEqual([]);

    await organizer.presses("✔️ Да, прикрепить");

    expect(organizer.sees()).toContain("1. 🔗 Программа вечера");
    expect(buttonOf(organizer, "1 · 🔗 Программа вечера")).toEqual({
      text: "1 · 🔗 Программа вечера",
      kind: "url",
      target: "https://t.me/solguficky_contour/77",
    });
    expect(organizer.buttons()).toEqual(
      expect.arrayContaining(["📎 Прикрепить", "↕️ Порядок", "‹ Сходка"]),
    );
    expect(await direct.materialsAsAdmin(adminId, meetupId)).toEqual([
      "Программа вечера",
    ]);
  });
});
