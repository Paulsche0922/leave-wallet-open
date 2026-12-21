import { describe, expect, it } from 'vitest';
import { computeComfortLeaveCKPage } from '../../src/utils/comfortLeaveEngine';
import { mergeReenlist, reenlistBreak, reenlistFromBreak, validateReenlist, type ReenlistAnswer } from '../../src/utils/reenlistEngine';
import { daysInParts, joinYmd, rocDateText, splitYmd } from '../../src/utils/rocDate';
import { validateSeniorityCorrectionInput } from '../../src/services/seniorityRequestService';

const re: ReenlistAnswer = { answer: 'YES', dischargeDate: '2019-06-30', reentryDate: '2021-09-01' };

describe('民國年月日選單', () => {
  it('民國與西元並列；沒選完或沒有這一天就是空白', () => {
    expect(rocDateText('2024-07-01')).toBe('民國 113 年 7 月 1 日（一）＝西元 2024/07/01');
    expect(joinYmd(splitYmd('2024-02-29'))).toBe('2024-02-29');
    expect(joinYmd({ y: '2024', m: '07', d: '' })).toBe('');
    expect(joinYmd({ y: '2023', m: '02', d: '29' })).toBe('');
    expect(daysInParts({ y: '2023', m: '02', d: '' })).toBe(28);
  });
});

describe('退伍後再入營：從第一次志願役起算，扣掉中間離開的期間', () => {
  it('中斷期間＝退伍隔天～再入營前一天，可還原回畫面', () => {
    const b = reenlistBreak(re)!;
    expect(b).toMatchObject({ kind: 'SUSPENSION_BREAK', startDate: '2019-07-01', endDate: '2021-08-31', returnDate: '2021-09-01' });
    expect(reenlistFromBreak(b)).toEqual(re);
    expect(reenlistBreak({ ...re, reentryDate: '2019-07-01' })).toBeNull();
  });
  it('年資扣掉離開的 26 個月；只填再入營日會少算年資', () => {
    const calc = computeComfortLeaveCKPage({ targetYear: 2027, commissionDate: '2015-03-01', absencePeriods: [reenlistBreak(re)!] });
    expect(calc.deductedBreakMonths).toBe(26);
    expect(calc.seniorityMonths).toBe(141 - 26); // 2015/3～2026/12 共 141 個月
    expect(calc.finalDays).toBe(28);
    expect(computeComfortLeaveCKPage({ targetYear: 2027, commissionDate: '2021-09-01' }).finalDays).toBe(14);
  });
  it('編輯時只換再入營那段，受訓留停不動；沒改就不變；選沒有就拿掉', () => {
    const training = { id: 'T', kind: 'TRAINING' as const, startDate: '2026-01-01', endDate: '2026-02-01', note: '' };
    const saved = [training, { ...reenlistBreak(re)!, id: 'A', note: '原註記' }];
    expect(mergeReenlist(saved, reenlistBreak(re))).toEqual(saved);
    const next = mergeReenlist(saved, reenlistBreak({ ...re, reentryDate: '2021-10-01' }));
    expect(next).toHaveLength(2);
    expect(next[0]).toMatchObject({ id: 'A', endDate: '2021-09-30' });
    expect(next[1]).toBe(training);
    expect(mergeReenlist(saved, null)).toEqual([training]);
  });
  it('志願役必答；生效日誤填再入營日會被擋；義務役不問', () => {
    expect(validateReenlist({ answer: null, dischargeDate: '', reentryDate: '' }, 'VOLUNTEER', '2015-03-01')).toHaveLength(1);
    expect(validateReenlist({ answer: null, dischargeDate: '', reentryDate: '' }, 'CONSCRIPT', '2015-03-01')).toEqual([]);
    expect(validateReenlist(re, 'VOLUNTEER', '2021-09-01').join()).toContain('第一次');
    expect(validateReenlist({ ...re, reentryDate: '2019-01-01' }, 'VOLUNTEER', '2015-03-01').join()).toContain('之後');
    expect(validateReenlist(re, 'VOLUNTEER', '2015-03-01')).toEqual([]);
  });
  it('生效日與先前服役段重疊會重複算年資 → 擋下', () => {
    const base = { personId: 'p', personDisplayName: 'x', department: 'd', absencePeriods: [], reason: '測試', actorUid: 'u',
      priorSegments: [{ id: '1', startDate: '2015-03-01', endDate: '2019-06-30', note: '' }] };
    expect(validateSeniorityCorrectionInput({ ...base, proposedCommissionDate: '2015-03-01' }).join()).toContain('重複');
    expect(validateSeniorityCorrectionInput({ ...base, proposedCommissionDate: '2021-09-01' })).toEqual([]);
  });
});
