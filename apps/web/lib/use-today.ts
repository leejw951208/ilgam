import { useEffect, useState } from 'react';
import { seoulDate } from './dates';

/** 화면을 켜 둔 채 자정이 지나도 바뀌는 오늘 날짜 */
export function useToday(): string {
  const [today, setToday] = useState(() => seoulDate());
  useEffect(() => {
    const update = () => setToday(seoulDate());
    const timer = setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return today;
}
