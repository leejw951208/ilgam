const DAY = 86_400_000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

export const addDays = (date: string, days: number) => iso(Date.parse(date) + days * DAY);

/** 일요일은 0 */
export const weekdayOf = (date: string) => new Date(date).getUTCDay();

/** 같은 날짜로 달을 옮긴다. 그 날짜가 없는 달이면 마지막 날로 간다. */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return iso(Date.UTC(year, month - 1 + months, Math.min(day, last)));
}

/** 그 날짜가 든 달을 일요일부터 한 주씩 나눈다. 다른 달의 자리는 null이다. */
export function weeksOf(date: string): (string | null)[][] {
  const first = `${date.slice(0, 7)}-01`;
  const days = Math.round((Date.parse(addMonths(first, 1)) - Date.parse(first)) / DAY);
  const cells = [...Array<null>(weekdayOf(first)).fill(null), ...Array.from({ length: days }, (_, i) => addDays(first, i))];
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
}
