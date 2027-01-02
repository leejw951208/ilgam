import type { Task } from '@ilgam/contract';
import { describe, expect, it } from 'vitest';
import { daysLeft, formatDate, formatWhen, groupByDue, quickDues, seoulDate } from './dates';
import { isComposingEnter } from './ime';
import { ro } from './korean';

describe('seoulDate', () => {
  it('한국 시간 자정을 기준으로 날짜가 바뀐다', () => {
    expect(seoulDate(new Date('2026-12-31T14:59:59Z'))).toBe('2026-12-31');
    expect(seoulDate(new Date('2026-12-31T15:00:00Z'))).toBe('2027-01-01');
  });
});

describe('formatDate', () => {
  it('올해면 연도를 뺀다', () => {
    expect(formatDate('2027-01-05', '2027-03-01')).toBe('1월 5일 (화)');
    expect(formatDate('2027-01-05', '2026-12-29')).toBe('2027년 1월 5일 (화)');
  });
});

describe('daysLeft', () => {
  it('지난 날, 오늘, 내일, 남은 날을 구분하고 해를 넘겨도 맞게 센다', () => {
    const show = (date: string) => daysLeft(date, '2026-12-29');
    expect(['2026-12-24', '2026-12-29', '2026-12-30', '2027-01-05'].map(show)).toEqual(['5일 지남', '오늘', '내일', '7일 남음']);
  });
});

describe('formatWhen', () => {
  it('오늘과 어제는 말로, 그 밖에는 날짜로 쓰고 해가 다르면 연도를 붙인다', () => {
    expect(formatWhen('2026-12-29T11:42:00Z', '2026-12-29')).toBe('오늘 20:42');
    expect(formatWhen('2026-12-28T01:05:00Z', '2026-12-29')).toBe('어제 10:05');
    expect(formatWhen('2026-12-24T08:32:00Z', '2026-12-29')).toBe('12월 24일 17:32');
    expect(formatWhen('2026-12-24T08:32:00Z', '2027-01-02')).toBe('2026년 12월 24일 17:32');
  });
});

describe('groupByDue', () => {
  it('이번 주는 일요일까지로 나누고 빈 무리는 뺀다', () => {
    const task = (dueDate: string | null) => ({ dueDate }) as Task;
    // 2026-12-29는 화요일이다.
    const groups = groupByDue(['2026-12-28', '2026-12-29', '2026-12-30', '2027-01-03', '2027-01-04', null].map(task), '2026-12-29');
    expect(groups.map((g) => [g.label, g.tasks.length])).toEqual([['지난 마감', 1], ['오늘', 1], ['이번 주', 2], ['다음 주부터', 1], ['마감일 없음', 1]]);
    expect(groupByDue([task(null)], '2026-12-29').map((g) => g.label)).toEqual(['마감일 없음']);
    expect(groupByDue([task('2027-01-04')], '2027-01-03').map((g) => g.label)).toEqual(['다음 주부터']);
  });
});

describe('quickDues', () => {
  it('지난 날과 겹치는 날을 뺀다', () => {
    const show = (today: string) => quickDues(today).map((day) => `${day.label} ${day.date.slice(5)}`);
    expect(show('2026-12-29')).toEqual(['오늘 12-29', '내일 12-30', '이번 주 금요일 01-01', '다음 주 월요일 01-04']);
    expect(show('2026-12-31')).toEqual(['오늘 12-31', '내일 01-01', '다음 주 월요일 01-04']);
    expect(show('2027-01-02')).toEqual(['오늘 01-02', '내일 01-03', '다음 주 월요일 01-04']);
    expect(show('2027-01-03')).toEqual(['오늘 01-03', '내일 01-04']);
  });
});

describe('ro', () => {
  it('받침이 없거나 ㄹ이면 로, 그 밖에는 으로를 붙인다', () => {
    expect(['완료', '할 일', '진행 중', '담당자 없음'].map(ro)).toEqual(['완료로', '할 일로', '진행 중으로', '담당자 없음으로']);
  });
});

describe('isComposingEnter', () => {
  it('한글 조합 중 Enter만 걸러낸다', () => {
    expect(isComposingEnter({ key: 'Enter', keyCode: 13, isComposing: true })).toBe(true);
    expect(isComposingEnter({ key: 'Enter', keyCode: 229, isComposing: false })).toBe(true);
    expect(isComposingEnter({ key: 'Enter', keyCode: 13, isComposing: false })).toBe(false);
    expect(isComposingEnter({ key: 'ㄱ', keyCode: 229, isComposing: true })).toBe(false);
  });
});
