import { describe, expect, it } from 'vitest';
import type { LeaveRecord, PublicRosterEntry, RankTier } from '../../src/types/models';
import type { MergedDutySlot } from '../../src/utils/dutyReportEngine';
import { formatDutySmsReport, tierCounts } from '../../src/utils/dutySmsReport';

const T: Record<string, RankTier> = { 官: 'OFFICER', 士: 'NCO', 兵: 'ENLISTED' };
const people: [string, string, string][] = [
  ['p-lin', '上尉 林志遠', '官'], ['p-zhang', '中士 張志遠', '士'], ['p-huang', '下士 黃建宏', '士'], ['p-zhou', '上士 周文傑', '士'],
  ['p-wang', '中士 王志豪', '士'], ['p-xu', '下士 許建國', '士'], ['p-chen', '上兵 陳小華', '兵'], ['p-wu', '一兵 吳承恩', '兵'],
  ['p-cai', '一兵 蔡明峰', '兵'], ['p-liu', '二兵 劉宇航', '兵'], ['p-li', '一兵 李大明', '兵'], ['p-yang', '上兵 楊宇翔', '兵'],
  ['p-zhao', '一兵 趙子翔', '兵'], ['p-guo', '二兵 郭彥均', '兵'], ['p-zheng', '上兵 鄭安泰', '兵'], ['p-xie', '一兵 謝宏達', '兵'],
];
const roster: PublicRosterEntry[] = people.map(([personId, personDisplayName, t]) => ({
  personId, personDisplayName, department: '一排', rankTier: T[t], employmentStatus: 'ACTIVE', isApproved: true,
}));
const name = (pid: string) => roster.find((r) => r.personId === pid)!;

const slot = (id: string, pid: string, start: string, end: string, days: number, startAt: string, endAt: string): MergedDutySlot => ({
  id, weekStart: '2026-12-14', personId: pid, personDisplayName: name(pid).personDisplayName, department: '一排',
  rankTier: name(pid).rankTier, mode: 'LEAVE', batchLabel: '請假', leaveStartDate: start, leaveEndDate: end, scheduledDays: days,
  startAt: `${startAt}+08:00`, endAt: `${endAt}+08:00`, staybehindDates: [], staybehindReason: '', confinementApplied: false,
  cancelEarlyLeaveApplied: false, restoreEarlyLeave: null, dutyDeputyId: null, status: 'APPROVED',
});

const slots: MergedDutySlot[] = [
  slot('LR_chen', 'p-chen', '2026-12-20', '2026-12-20', 1, '2026-12-20T08:00:00', '2026-12-20T10:00:00'),
  slot('LR_zhang', 'p-zhang', '2026-12-20', '2026-12-20', 0.5, '2026-12-20T08:00:00', '2026-12-20T12:00:00'),
  slot('LR_huang', 'p-huang', '2026-12-20', '2026-12-20', 1, '2026-12-20T08:00:00', '2026-12-21T07:30:00'),
  slot('s-wu', 'p-wu', '2026-12-20', '2026-12-20', 1, '2026-12-19T16:00:00', '2026-12-21T07:30:00'),
  slot('s-zhou', 'p-zhou', '2026-12-19', '2026-12-20', 2, '2026-12-18T16:00:00', '2026-12-21T07:30:00'),
  slot('s-cai', 'p-cai', '2026-12-19', '2026-12-21', 3, '2026-12-18T16:00:00', '2026-12-22T07:30:00'),
  slot('LR_liu', 'p-liu', '2026-12-19', '2026-12-21', 3, '2026-12-18T16:00:00', '2026-12-22T07:30:00'),
  slot('LR_li', 'p-li', '2026-12-20', '2026-12-20', 1, '2026-12-20T13:00:00', '2026-12-20T13:30:00'),
  slot('s-wang', 'p-wang', '2026-12-21', '2026-12-21', 1, '2026-12-20T15:00:00', '2026-12-22T07:30:00'),
  slot('s-yang', 'p-yang', '2026-12-21', '2026-12-21', 1, '2026-12-20T16:00:00', '2026-12-22T07:30:00'),
  slot('s-zhao', 'p-zhao', '2026-12-21', '2026-12-21', 1, '2026-12-20T16:00:00', '2026-12-22T07:30:00'),
  slot('s-zheng', 'p-zheng', '2026-12-19', '2026-12-19', 1, '2026-12-18T16:00:00', '2026-12-20T07:30:00'),
  slot('s-xie', 'p-xie', '2026-12-19', '2026-12-19', 1, '2026-12-18T16:00:00', '2026-12-20T07:30:00'),
];
const night = (pid: string, leaveType: 'NIGHT_PASS' | 'NIGHT_STAY') => ({
  id: `n-${pid}`, personId: pid, year: 2026, leaveType, startAt: '2026-12-20T18:00:00+08:00', endAt: '2026-12-20T23:59:00+08:00',
  days: 0, status: 'APPROVED', revision: 1,
}) as LeaveRecord;
const ban = (pid: string) => ({
  banId: `b-${pid}`, date: '2026-12-20', personId: pid, personDisplayName: name(pid).personDisplayName,
  department: '一排', active: true, dutyReason: '警衛班', setByRoleLabel: '連長' as const,
});

const build = (clock: string) => formatDutySmsReport({
  focusDate: '2026-12-20', capturedAtIso: `2026-12-20T${clock}:00+08:00`, activeRoster: roster, mergedSlots: slots,
  nightPasses: [night('p-lin', 'NIGHT_PASS')], nightStays: [night('p-xu', 'NIGHT_STAY')],
  dutyNightOutBans: [ban('p-guo'), ban('p-zheng'), ban('p-xie')],
  smsNotes: new Map([['LR_chen', '陪同就醫'], ['LR_huang', '家中有事'], ['LR_liu', '車輛拋錨待修']]),
});

describe('值星回報簡訊', () => {
  it('09:00 抓取：完全符合本連簡訊格式', () => {
    expect(build('09:00')).toBe([
      '本連（115/12/20）', '',
      '應到：16員（1官5士10兵）', '實到：9員（1官2士6兵）', '休假：6員（3士3兵）', '時休假：1員（1兵）', '',
      '1️⃣ 2時休假（115/12/20 0800-115/12/20 1000）', '上兵 陳小華（臨時請假：陪同就醫）', '',
      '2️⃣ 0.5日休假（115/12/20 0800-115/12/20 1200）', '中士 張志遠', '',
      '3️⃣ 1日休假（115/12/20-115/12/20）', '下士 黃建宏（臨時請假：家中有事）', '一兵 吳承恩', '',
      '4️⃣ 2日休假（115/12/19-115/12/20）', '上士 周文傑', '',
      '5️⃣ 3日休假（115/12/19-115/12/21）', '一兵 蔡明峰', '二兵 劉宇航（臨時請假：車輛拋錨待修）', '',
      '外散：1員（1官）', '上尉 林志遠', '',
      '外宿：1員（1士）', '下士 許建國', '',
      '禁止外散宿：', '警衛班：3員（3兵）', '上兵 鄭安泰', '一兵 謝宏達', '二兵 郭彥均', '',
      '當日1300休：1員（1兵）', '一兵 李大明', '',
      '當日1500休：1員（1士）', '中士 王志豪', '',
      '當日1600休：2員（2兵）', '上兵 楊宇翔', '一兵 趙子翔', '',
      '當日1000收：1員（1兵）', '上兵 陳小華', '',
      '當日1200收：1員（1士）', '中士 張志遠', '',
      '當日1330收：1員（1兵）', '一兵 李大明', '',
      '抓取時間：115/12/20 09:00',
    ].join('\n'));
  });

  it('13:10 再抓：已收假者消失、剛離營者出現、已過的起收假時間拿掉；人數＝名字數', () => {
    const sms = build('13:10');
    expect(sms).toContain('實到：10員（1官3士6兵）\n休假：5員（2士3兵）');
    expect(sms).toMatch(/時休假：1員（1兵）/);
    expect(sms).toContain('1️⃣ 0.5時休假（115/12/20 1300-115/12/20 1330）\n一兵 李大明');
    expect(sms).not.toContain('陳小華');
    expect(sms).not.toContain('張志遠');
    expect(sms).not.toContain('當日1300休');
    expect(sms).toContain('當日1330收：1員（1兵）\n一兵 李大明');
    expect(sms).not.toContain('無');
  });

  it('官士兵為 0 者省略；沒有人就只寫 0員', () => {
    expect(tierCounts([{ rankTier: 'NCO' }, { rankTier: 'NCO' }, { rankTier: 'ENLISTED' }])).toBe('3員（2士1兵）');
    expect(tierCounts([])).toBe('0員');
  });
});
