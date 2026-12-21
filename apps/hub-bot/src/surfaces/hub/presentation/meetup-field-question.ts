import { truncate } from "../../../core/format.js";
import { escapeHtml } from "./screens/kit.js";

// Вопросы точечной правки полей сходки (PER-911). Мастер создания не меняется:
// его строки живут в `formPrompts` оболочки, а здесь — только правка непустого
// и пустого поля. Дата и время правятся экраном заготовок и сюда не входят.

export type EditableMeetupField = "title" | "venue" | "description";

const filledPrompts: Record<EditableMeetupField, string> = {
  title: "Новое название сходки?",
  venue: "Новое место встречи?",
  description: "Новое описание сходки?",
};

const emptyPrompts: Record<EditableMeetupField, string> = {
  title: "Добавь название сходки?",
  venue: "Добавь место встречи?",
  description: "Добавь короткое описание сходки.",
};

// Клиент Telegram копирует содержимое `<code>` и `<pre>` одним нажатием; этот
// же приём уже несёт черновик объявления (auction-announcement.ts) и список
// билетов (auction-raffle-winner.ts).
const copyHint = "нажми, чтобы скопировать:";

// Лимит Telegram относится к видимому тексту. Оставляем место шапке,
// сокращаем само значение до экранирования, чтобы не рассечь &amp;.
export function meetupFieldEditQuestion(
  field: EditableMeetupField,
  value: string,
): string {
  if (value === "") return emptyPrompts[field];
  if (field === "description") return filledPrompts[field];
  return `${filledPrompts[field]}\n${copyHint}\n<code>${escapeHtml(truncate(value, 3000))}</code>`;
}
