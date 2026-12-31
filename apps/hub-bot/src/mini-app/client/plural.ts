// Единый источник русских склонений для чипов, сторис и PNG-карточек
// Rewind 2026 (PER-983 #18).
export function pluralizeFact(
  value: number,
  one: string,
  few: string,
  many: string,
): string {
  const abs = Math.abs(Math.trunc(value));
  if (abs % 10 === 1 && abs % 100 !== 11) return one;
  if ([2, 3, 4].includes(abs % 10) && ![12, 13, 14].includes(abs % 100)) {
    return few;
  }
  return many;
}
