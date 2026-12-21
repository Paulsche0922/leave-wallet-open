import { afterEach, describe, expect, it } from 'vitest';
import { BUILTIN_CONFIRMED_2026_NOTICE } from '../../src/constants/indigenousTribes';
import { buildOfficialPatch } from '../../src/services/officialHolidaySync';
import type { WeeklyScheduleEntry } from '../../src/types/models';
import { autoCarryFromYear, hasUnsettledYear } from '../../src/utils/carryoverAuto';
import { getNationalHolidaysForYear, isRegularHolidayYmd, setOfficialHolidayPatch } from '../../src/utils/nationalHolidays';
import { checkStandingBulletin, ritualYearsToConfirm, STANDING_BULLETIN_ID, standingCeremoniesForYear } from '../../src/utils/ritualStanding';
import { addDaysYmd } from '../../src/utils/taipeiTime';

const calendar = (year: number, flip: Record<string, string | null> = {}) => {
  const out = [];
  for (let d = `${year}-01-01`; d.startsWith(String(year)); d = addDaysYmd(d, 1)) {
    const army = getNationalHolidaysForYear(year).get(d)?.name.startsWith('軍人節');
    out.push({ date: d.replace(/-/g, ''), isHoliday: d in flip ? flip[d] !== null : isRegularHolidayYmd(d) && !army, description: flip[d] ?? '' });
  }
  return out;
};

describe('國定假日', () => {
  afterEach(() => setOfficialHolidayPatch(2028, null));
  it('2027 春節與兒童節補假和政府公布的一樣；2030 春節初一是 2/3', () => {
    const m = getNationalHolidaysForYear(2027);
    const feb = [...m.keys()].filter((d) => d.startsWith('2027-02') && d !== '2027-02-28').sort();
    expect(feb).toEqual(['2027-02-04', '2027-02-05', '2027-02-06', '2027-02-07', '2027-02-08', '2027-02-09', '2027-02-10']);
    expect([m.has('2027-04-02'), m.get('2027-04-05')?.name, m.get('2027-04-06')?.name]).toEqual([false, '清明節', '兒童節補假']);
    expect(getNationalHolidaysForYear(2030).get('2030-02-03')?.name).toBe('春節（初一）');
  });
  it('政府多放或少放一天會自動跟上；軍人節保留', () => {
    const patch = buildOfficialPatch(2028, calendar(2028, { '2028-03-15': '臨時放假', '2028-05-01': null }))!;
    expect(patch).toEqual({ add: [{ date: '2028-03-15', name: '臨時放假' }], remove: ['2028-05-01'] });
    setOfficialHolidayPatch(2028, patch);
    expect([isRegularHolidayYmd('2028-03-15'), isRegularHolidayYmd('2028-05-01'), isRegularHolidayYmd('2028-09-04')]).toEqual([true, false, true]);
  });
  it('資料缺天、格式不對、差太多都不採用', () => {
    expect(buildOfficialPatch(2028, calendar(2028).slice(1))).toBeNull();
    expect(buildOfficialPatch(2028, [{ foo: 1 }])).toBeNull();
    expect(buildOfficialPatch(2028, calendar(2028).map((d) => ({ ...d, isHoliday: true })))).toBeNull();
    expect(buildOfficialPatch(2028, calendar(2028).map((d) => ({ ...d, isHoliday: false })))).toBeNull();
  });
});

describe('祭儀日期換算', () => {
  it('2026 換回自己完全相同；其他年只換年份，農曆重算', () => {
    expect(standingCeremoniesForYear(2026)).toEqual(BUILTIN_CONFIRMED_2026_NOTICE.ceremonies);
    const c = standingCeremoniesForYear(2028);
    expect(c.find((x) => x.id === '2028-puyuma-5')).toMatchObject({ startDate: '2028-12-15', endDate: '2029-01-05' });
    expect(c.find((x) => x.id === '2028-thau-2')).toMatchObject({ startDate: '2028-08-20', endDate: '2028-08-20' });
  });
  it('只提醒還沒確認的年度，11 月起含明年', () => {
    expect(ritualYearsToConfirm('2026-12-21', [])).toEqual([2027]);
    expect(ritualYearsToConfirm('2027-05-01', [{ applicableYear: 2027, status: 'CONFIRMED' }])).toEqual([]);
    expect(ritualYearsToConfirm('2028-11-01', [])).toEqual([2028, 2029]);
  });
  it('官網有新的放假日期公告會認出來；看不懂就說不知道', () => {
    const li = (id: string, title: string, date: string) => `<div class="l_items4"><a href="${id}-info.html"><div class="cate">公告日期</div><div class="h3title">${title}<time>${date}</time></div><p></p></a></div>`;
    const cur = li(STANDING_BULLETIN_ID, '公告原住民族歲時祭儀放假日期', '2026/07/29');
    expect(checkStandingBulletin(li('AAAABBBBCCCCDDDDEEEE', '117年原住民族歲時祭儀放假日期年曆表', '2028/01/05') + cur)).toEqual({ state: 'SAME' });
    expect(checkStandingBulletin(li('AAAABBBBCCCCDDDDEEEE', '修正原住民族歲時祭儀放假日期', '2027/06/01') + cur)).toMatchObject({ state: 'NEW', date: '2027-06-01' });
    expect(checkStandingBulletin('<html></html>')).toEqual({ state: 'UNKNOWN' });
  });
});

describe('自動跨年結轉的條件', () => {
  it('2027→2028 起每年 1～3 月才跑', () => {
    expect(['2027-01-01', '2028-01-01', '2028-04-01', '2029-02-01'].map(autoCarryFromYear)).toEqual([null, 2027, null, 2028]);
  });
  it('去年還有待核、待回報或零碎假沒結就先不帶', () => {
    const s = (over: object) => ({ personId: 'a', weekStart: '2027-12-27', leaveStartDate: '2027-12-30', status: 'APPROVED', mode: 'LEAVE', nonRegularDays: 1, allocations: [{}], ...over }) as unknown as WeeklyScheduleEntry;
    const t = (o: object) => hasUnsettledYear({ personId: 'a', year: 2027, schedules: [], requests: [], unsettledFragmentDays: 0, ...o });
    expect(t({ schedules: [s({})] })).toBe(false);
    expect(t({ schedules: [s({ status: 'PENDING_COMMANDER' })] })).toBe(true);
    expect(t({ schedules: [s({ allocations: [] })] })).toBe(true);
    expect(t({ schedules: [s({ personId: 'b', allocations: [] })] })).toBe(false);
    expect(t({ requests: [{ personId: 'a', startDate: '2027-12-31', status: 'PENDING_HR' }] })).toBe(true);
    expect(t({ unsettledFragmentDays: 0.5 })).toBe(true);
  });
});
