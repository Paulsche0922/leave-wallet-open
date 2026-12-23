import { describe, expect, it } from 'vitest';
import { buildReturnItems, buildReturnRows, formatReturnSms, returnState } from '../../src/utils/returnReport';
import type { DutyReturnCheckoff, PublicCalendarEntry, PublicRosterEntry } from '../../src/types/models';

const cal = (personId: string, startAt: string, endAt: string) => ({ entryId: startAt + personId, personId, state: 'PUBLISHED', mode: 'LEAVE', startAt, endAt }) as PublicCalendarEntry;
const at = (s: string) => Date.parse(`${s}:00+08:00`);
const ck = (id: string, personId: string, date: string, returnClock: string, checked: boolean) =>
  [id, { id, personId, date, returnClock, checked, checkedAt: checked ? `${date}T17:00:00+08:00` : null } as DutyReturnCheckoff] as const;

describe('返營回報', () => {
  const items = buildReturnItems(
    [cal('a', '2026-12-20T16:00:00+08:00', '2026-12-23T18:00:00+08:00'), cal('b', '2026-12-20T16:00:00+08:00', '2026-12-23T12:00:00+08:00'), cal('b', '2026-12-23T12:00:00+08:00', '2026-12-25T07:30:00+08:00')],
    [], new Map([ck('2026-12-24_c_N', 'c', '2026-12-24', '07:30', false)]),
  );
  it('續假中間不用回營；我要外宿的紀錄算一筆', () => {
    expect(items.map((i) => i.id)).toEqual(['2026-12-23_a', '2026-12-24_c_N', '2026-12-25_b']);
    expect(items[1].kind).toBe('NIGHT_STAY');
  });
  it('公開名冊標洽公的那天算洽公返營', () => {
    const e = cal('d', '2026-12-23T08:00:00+08:00', '2026-12-23T12:00:00+08:00');
    const [item] = buildReturnItems([e], [], new Map(), [{ id: `WS_${e.entryId}`, officialDates: ['2026-12-23'] }]);
    expect([item.kind, item.id]).toEqual(['OFFICIAL', '2026-12-23_d']);
  });
  it('兩小時內提醒、超過時間算逾時', () => {
    expect(returnState(items[0], false, at('2026-12-23T12:00'))).toBe('open');
    expect(returnState(items[0], false, at('2026-12-23T16:30'))).toBe('soon');
    expect(returnState(items[0], false, at('2026-12-23T18:01'))).toBe('late');
    expect(returnState(items[0], true, at('2026-12-23T18:01'))).toBe('done');
  });
  it('統計含今天與今晚外宿，簡訊分已在營與未回報', () => {
    const roster = ['a', 'b', 'c'].map((id) => ({ personId: id, personDisplayName: `上兵 測${id}`, department: '第一班', rankTier: 'ENLISTED', employmentStatus: 'ACTIVE' }) as PublicRosterEntry);
    const rows = buildReturnRows(items, roster, new Map([ck('2026-12-23_a', 'a', '2026-12-23', '18:00', true)]), '2026-12-23', at('2026-12-23T19:00'));
    expect(rows.map((r) => r.personId)).toEqual(['a', 'c']);
    const sms = formatReturnSms('本連', '2026-12-23T19:00:00+08:00', rows);
    expect(sms).toContain('未回報：1員（1兵）');
    expect(sms).toContain('上兵 測a 17:00');
    expect(sms).toContain('【休假返營】1員（1兵）');
    expect(sms).toContain('【外散宿返營】1員（1兵）');
  });
});
