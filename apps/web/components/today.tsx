'use client';

import { useToday } from '@/lib/use-today';

const long = new Intl.DateTimeFormat('ko-KR', { timeZone: 'UTC', month: 'long', day: 'numeric', weekday: 'long' });

export function Today() {
  const today = useToday();
  return <p className="text-muted md:text-[14px]">{long.format(new Date(today))}</p>;
}
