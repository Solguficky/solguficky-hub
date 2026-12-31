import {
  freshTelegramUserId,
  type openBotWire,
  type openDirectClients,
  type Person,
  startConversation,
  usernameFor,
} from "../../../apps/hub-bot/testkit/index.js";

// Шаги, которые сценарии провода проходят одинаково. Файл не `*.test.ts`, и
// vitest его как набор не собирает.

type Wire = ReturnType<typeof openBotWire>;
type Direct = ReturnType<typeof openDirectClients>;

/** Администратор с настоящим набором `admin`, уже открывший бота. */
export async function organizerAtStart(wire: Wire, direct: Direct) {
  const telegramUserId = freshTelegramUserId();
  const adminId = await direct.grantAdmin(telegramUserId);
  const person = startConversation(wire.bot, wire.calls, telegramUserId);
  await person.says("/start");
  return { telegramUserId, adminId, person };
}

/**
 * Солегуфик из сценария среза: ник заранее внесён администратором в
 * whitelist, и круг `member` он получит на своём первом `/start`.
 */
export async function memberAllowedBy(
  wire: Wire,
  direct: Direct,
  adminId: string,
) {
  const telegramUserId = freshTelegramUserId();
  const username = usernameFor(telegramUserId);
  await direct.allowUsername(adminId, username);
  const person = startConversation(wire.bot, wire.calls, telegramUserId, {
    username,
  });
  return { telegramUserId, person };
}

/**
 * Администратор называет сходку и заполняет поля с черновика: кнопка поля,
 * затем ответ на её вопрос. В конце на экране черновик с «Опубликовать».
 * Дата — через год: сегодняшняя граница «прошедшей» даты сценарий не касается,
 * и среди заготовок такой даты нет — её пишут текстом через «Ввести дату».
 */
export async function fillsMeetupForm(
  organizer: Person,
  title: string,
): Promise<void> {
  const year = new Date().getUTCFullYear() + 1;
  await organizer.says(title);
  await organizer.presses("📅 Дата и время");
  await organizer.presses("Ввести дату");
  await organizer.says(`12.06.${year} 19:00`);
  await organizer.presses("📍 Место");
  await organizer.says("Циферблат");
  await organizer.presses("📝 Описание");
  await organizer.says("Берём свои игры");
}

/**
 * Подпись кнопки сходки в списке `person`: номер берётся из нумерованной
 * строки тела, а сама подпись — из кнопки с тем же номером. Подпись кнопки
 * серединно сокращена, поэтому полное название сценарий ищет в теле.
 */
export function listedButton(
  person: Person,
  title: string,
): string | undefined {
  const line = person
    .sees()
    .split("\n")
    .find(
      (candidate) => /^\d+\. /u.test(candidate) && candidate.includes(title),
    );
  if (line === undefined) return undefined;
  const number = /^(\d+)\. /u.exec(line)?.[1];
  return person.buttons().find((label) => label.startsWith(`${number} · `));
}

/** Подпись кнопки сходки сценария; нет строки — ошибка сценария. */
export function listedAs(person: Person, title: string): string {
  const label = listedButton(person, title);
  if (label === undefined) {
    throw new Error(
      `в списке нет сходки «${title}»: ${JSON.stringify(person.buttons())}`,
    );
  }
  return label;
}

/**
 * Название на прогон: база контура общая на все файлы и живёт дольше прогона в
 * режиме `just contour-up`, поэтому чужая сходка с тем же названием в списке
 * сделала бы проверку видимости бессмысленной.
 */
export function titleFor(scenario: string, telegramUserId: bigint): string {
  return `${scenario} ${telegramUserId}`;
}
