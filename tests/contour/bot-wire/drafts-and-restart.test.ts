import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  openBotWire,
  openDirectClients,
  readContourEnvironment,
  unusedMeetupId,
} from "../../../apps/hub-bot/testkit/index.js";
import { organizerAtStart } from "./steps.js";

// Висящие вопросы формы — угловые случаи 7 и 8. Черновик живёт в Meetups, а
// привязка вопроса к черновику — в памяти процесса бота (ADR-030), поэтому
// рестарт здесь — новый процесс бота над той же базой и той же историей чата.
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

const organizer = () => organizerAtStart(wire, direct);

describe("висящие вопросы формы", () => {
  it("случай 7: ответ на вопрос первого из двух черновиков попадает в первый", async () => {
    const { adminId, person } = await organizer();
    await person.says("/manage");
    await person.presses("Сходки и объявления");
    await person.presses("Создать сходку");
    // Два вопроса висят разом только после рестарта: пока бот помнит вопрос,
    // следующее действие в чате его удаляет. Рестарт память стирает, а шаг
    // остаётся в кнопке «Отмена» под вопросом.
    wire.restart();
    // «Управление» правит своё сообщение, поэтому второй вход в него — новым
    // сообщением по команде `/manage`.
    await person.says("/manage");
    await person.presses("Сходки и объявления");
    await person.presses("Создать сходку");

    // Черновик рождается ответом на вопрос (прогон 14.10), поэтому первый
    // запоминается после первого ответа и до второго.
    await person.answers(1, "Первый черновик");
    const [first] = (await direct.journalOf(adminId)).meetupIds;
    await person.answers(2, "Второй черновик");

    const second = (await direct.journalOf(adminId)).meetupIds.find(
      (id) => id !== first,
    );
    if (first === undefined || second === undefined) {
      throw new Error("черновиков меньше двух");
    }
    expect((await direct.readAsAdmin(adminId, first)).title).toBe(
      "Первый черновик",
    );
    expect((await direct.readAsAdmin(adminId, second)).title).toBe(
      "Второй черновик",
    );
  });

  it("случай 8: ответ на вопрос формы создания после рестарта восстанавливает шаг из сообщения", async () => {
    const { adminId, person } = await organizer();
    await person.says("/manage");
    await person.presses("Сходки и объявления");
    await person.presses("Создать сходку");

    wire.restart();
    await person.says("Название после рестарта");

    // Шаг формы едет в кнопке «Отмена» под вопросом, а черновик уже лежит в
    // Meetups: рестарт не теряет ни того, ни другого, и форма идёт дальше.
    expect(person.sees()).not.toContain("устарел");
    const [draftId] = (await direct.journalOf(adminId)).meetupIds;
    if (draftId === undefined) throw new Error("черновик не заведён");
    expect((await direct.readAsAdmin(adminId, draftId)).title).toBe(
      "Название после рестарта",
    );
  });

  it("случай 8: ответ на вопрос точечной правки после рестарта восстанавливает шаг из сообщения", async () => {
    const { adminId, person } = await organizer();
    const meetupId = unusedMeetupId();
    await direct.createDraftAsAdmin(adminId, meetupId);
    await person.opensLink(meetupId);
    await person.presses("🛠 Управление");
    await person.presses("Редактировать");
    await person.presses("Место");

    wire.restart();
    await person.says("Новый зал");

    expect(person.sees()).not.toContain("устарел");
    expect((await direct.readAsAdmin(adminId, meetupId)).venue).toBe(
      "Новый зал",
    );
  });
});
