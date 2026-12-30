import { describe, expect, it } from 'vitest';
import { addDays, addMonths, weekdayOf, weeksOf } from './calendar';
import { hasHolidays, holidayName } from './holidays';

describe('달력', () => {
  it('달을 옮길 때 그 날짜가 없으면 마지막 날로 간다', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-03-31', -1)).toBe('2028-02-29');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2027-01-15', -12)).toBe('2026-01-15');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('한 달을 일요일부터 한 주씩 나누고 다른 달의 자리는 비운다', () => {
    const weeks = weeksOf('2027-05-20');
    expect(weeks).toHaveLength(6);
    expect(weeks[0]).toEqual([null, null, null, null, null, null, '2027-05-01']);
    expect(weeks.at(-1)).toEqual(['2027-05-30', '2027-05-31', null, null, null, null, null]);
    expect(weeksOf('2026-02-01')).toHaveLength(4);
  });
});

describe('공휴일', () => {
  const dates = (year: number) => Array.from({ length: 365 }, (_, i) => addDays(`${year}-01-01`, i)).filter((date) => holidayName(date));
  // 월력요항이 발표한 수와 맞춰 잘못 옮겨 적은 날짜를 잡는다. 2026년은 발표 뒤에 공휴일이 된 노동절과 제헌절 이틀을 더한다.
  it.each([[2027, 24, 4, 5], [2026, 22, 2, 4]])('%i년의 공휴일 수가 월력요항과 같다', (year, all, sundays, saturdays) => {
    expect(dates(year)).toHaveLength(all);
    expect(dates(year).filter((date) => weekdayOf(date) === 0)).toHaveLength(sundays);
    expect(dates(year).filter((date) => weekdayOf(date) === 6)).toHaveLength(saturdays);
  });
  it('대체공휴일은 평일이다', () => {
    const substitutes = [...dates(2026), ...dates(2027)].filter((date) => holidayName(date)!.startsWith('대체공휴일'));
    expect(substitutes).toHaveLength(11);
    expect(substitutes.every((date) => weekdayOf(date) > 0 && weekdayOf(date) < 6)).toBe(true);
  });
  it('임시공휴일을 더해 찾고, 발표되지 않은 해를 구별한다', () => {
    const added = [{ date: '2027-05-04', name: '임시공휴일' }, { date: '2027-05-05', name: '겹친 날' }];
    expect(holidayName('2027-05-04')).toBeUndefined();
    expect(holidayName('2027-05-04', added)).toBe('임시공휴일');
    expect(holidayName('2027-05-05', added)).toBe('어린이날');
    expect([hasHolidays('2027'), hasHolidays('2028')]).toEqual([true, false]);
  });
});
