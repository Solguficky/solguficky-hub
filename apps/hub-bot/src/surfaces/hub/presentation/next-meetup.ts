import { type CommunityDay, isBeforeDay } from "../community-time.js";
import type { MeetupSummary } from "../meetups/port.js";

/** Видимая сходка с календарной датой — значение правила `/next`. */
export type DatedMeetup = MeetupSummary & { schedule: CommunityDay };

/**
 * Ближайшая предстоящая сходка, видимая смотрящему: опубликованная, с датой
 * не раньше сегодняшнего дня сообщества, самая ранняя. Скрытые сходки, которые
 * видят автор и администратор, не в счёт: «ближайшая сходка» — та, что
 * объявлена сообществу. Одно правило у `/next` и сводки меню (PER-970).
 */
export function nextMeetupOf(
  meetups: readonly MeetupSummary[],
  today: CommunityDay,
): DatedMeetup | undefined {
  let nearest: DatedMeetup | undefined;
  for (const meetup of meetups) {
    const day = meetup.schedule;
    if (meetup.visibility !== "visible" || day === undefined) continue;
    if (isBeforeDay(day, today)) continue;
    if (nearest === undefined || isBeforeDay(day, nearest.schedule)) {
      nearest = { ...meetup, schedule: day };
    }
  }
  return nearest;
}
