import { describe, expect, it } from 'vitest';
import { checkEventLeave, eventDeadline } from '../../src/utils/eventLeaveEngine';

describe('婚喪產假事件日期與期限', () => {
  it('沒填事件日期 → 擋下並說明要填什麼', () => {
    expect(checkEventLeave({ leaveType: 'MARRIAGE', startDate: '2027-01-05', endDate: '2027-01-06', days: 2 }).errors[0]).toContain('結婚日');
  });
  it('婚假：結婚日前 10 天起、3 個月內；超過 3 個月警告、超過 1 年擋下', () => {
    const ev = '2027-01-10';
    expect(checkEventLeave({ leaveType: 'MARRIAGE', startDate: '2026-12-30', endDate: '2026-12-31', days: 2, eventDate: ev }).errors.length).toBe(1);
    expect(checkEventLeave({ leaveType: 'MARRIAGE', startDate: '2027-03-01', endDate: '2027-03-05', days: 5, eventDate: ev })).toEqual({ errors: [], warnings: [] });
    expect(checkEventLeave({ leaveType: 'MARRIAGE', startDate: '2027-05-01', endDate: '2027-05-02', days: 2, eventDate: ev }).warnings.length).toBe(1);
    expect(checkEventLeave({ leaveType: 'MARRIAGE', startDate: '2028-02-01', endDate: '2028-02-02', days: 2, eventDate: ev }).errors.length).toBe(1);
    expect(eventDeadline('MARRIAGE', ev)).toBe('2027-04-09');
  });
  it('喪假：要選親屬、天數不超過該親屬額度、亡故日起 100 天內', () => {
    const base = { leaveType: 'BEREAVEMENT' as const, startDate: '2027-02-01', endDate: '2027-02-05', days: 5, eventDate: '2027-01-30' };
    expect(checkEventLeave(base).errors[0]).toContain('親屬');
    expect(checkEventLeave({ ...base, eventRelation: 'PARENT_SPOUSE' }).errors).toEqual([]);
    expect(checkEventLeave({ ...base, days: 6, eventRelation: 'GRAND_SIBLING' }).errors[0]).toContain('5 日');
    expect(checkEventLeave({ ...base, startDate: '2027-06-01', endDate: '2027-06-01', days: 1, eventRelation: 'PARENT_SPOUSE' }).errors[0]).toContain('100 天');
    expect(eventDeadline('BEREAVEMENT', '2027-01-30')).toBe('2027-05-09');
  });
  it('產檢假要在預產期前', () => {
    expect(checkEventLeave({ leaveType: 'PRENATAL', startDate: '2027-08-01', endDate: '2027-08-01', days: 1, eventDate: '2027-07-20' }).errors.length).toBe(1);
  });
});

describe('國軍婚產陪產補充規定', () => {
  it('義務役婚假原則 1 個月內，超過警告', () => {
    const r = checkEventLeave({ leaveType: 'MARRIAGE', startDate: '2027-02-20', endDate: '2027-02-21', days: 2, eventDate: '2027-01-10', serviceType: 'CONSCRIPT' });
    expect(r.errors).toEqual([]);
    expect(r.warnings[0]).toContain('1 個月');
    expect(eventDeadline('MARRIAGE', '2027-01-10', 'CONSCRIPT')).toBe('2027-02-09');
  });
  it('產假最多分娩前 21 天開始；陪產假分娩前後合計 15 日內', () => {
    expect(checkEventLeave({ leaveType: 'MATERNITY', startDate: '2027-06-01', endDate: '2027-06-30', days: 30, eventDate: '2027-07-01' }).errors.length).toBe(1);
    expect(checkEventLeave({ leaveType: 'PATERNITY', startDate: '2027-07-10', endDate: '2027-07-20', days: 7, eventDate: '2027-07-01' }).errors.length).toBe(1);
    expect(checkEventLeave({ leaveType: 'PATERNITY', startDate: '2027-07-01', endDate: '2027-07-07', days: 5, eventDate: '2027-07-01' }).errors).toEqual([]);
  });
});
