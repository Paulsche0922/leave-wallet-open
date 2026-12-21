import { describe, expect, it } from 'vitest';
import type { PublicCalendarEntry, PublicRosterEntry } from '../../src/types/models';
import {
  buildCoverDraft, consecutiveStayWarningFromDates, consecutiveWeekendStayWarning, coverBusyEntry,
} from '../../src/utils/swapCoverEngine';
import type { ScheduleLikeSlot } from '../../src/utils/swapEngine';

const pub = (o: Partial<PublicCalendarEntry>): PublicCalendarEntry => ({
  entryId: 'E1', weekStart: '2027-04-05', personId: 'p2', personDisplayName: '上兵 李大華', department: '一排',
  rankTier: 'ENLISTED', mode: 'STAYBEHIND', batchLabel: '', leaveStartDate: null, leaveEndDate: null, scheduledDays: 0,
  startAt: null, endAt: null, staybehindDates: [], state: 'PUBLISHED', publishedAt: '2027-04-01T00:00:00+08:00', revision: 1, ...o,
} as PublicCalendarEntry);
const slot: ScheduleLikeSlot = {
  id: 'S1', weekStart: '2027-04-12', personId: 'p1', personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED',
  mode: 'STAYBEHIND', batchLabel: '留守', leaveStartDate: null, leaveEndDate: null, scheduledDays: 0,
  staybehindDates: ['2027-04-17', '2027-04-18'], startAt: null, endAt: null,
};
const target: PublicRosterEntry = { personId: 'p2', personDisplayName: '上兵 李大華', department: '一排', rankTier: 'ENLISTED', employmentStatus: 'ACTIVE', isApproved: true };

describe('連續 2 週假日留守警告', () => {
  it('上一週或下一週也留守就警告，隔一週不警告', () => {
    expect(consecutiveStayWarningFromDates('甲', ['2027-04-10'], ['2027-04-17'])).toMatch(/連續 2 週/);
    expect(consecutiveStayWarningFromDates('甲', ['2027-04-24'], ['2027-04-17'])).toMatch(/4\/12 那週、4\/19 那週/);
    expect(consecutiveStayWarningFromDates('甲', ['2027-04-03'], ['2027-04-17'])).toBeNull();
    expect(consecutiveStayWarningFromDates('甲', [], [])).toBeNull();
  });
  it('只看已公告的留守，排除這次要換掉的單', () => {
    const entries = [pub({ entryId: 'A', staybehindDates: ['2027-04-10'] })];
    expect(consecutiveWeekendStayWarning('乙', 'p2', ['2027-04-17'], entries)).toMatch(/乙/);
    expect(consecutiveWeekendStayWarning('乙', 'p2', ['2027-04-17'], entries, ['A'])).toBeNull();
  });
});

describe('單向代班草稿', () => {
  it('對方那幾天沒排：可代班，我改例假放假不扣假、對方留守同日期', () => {
    const d = buildCoverDraft({ requesterSlot: slot, target, requesterPerson: null, requesterPunishments: [], publishedEntries: [], reason: '家中有事' });
    expect(d.ok).toBe(true);
    expect(d.requesterAfterPatch).toMatchObject({ mode: 'LEAVE', leaveStartDate: '2027-04-17', leaveEndDate: '2027-04-18', scheduledDays: 2, regularHolidayDays: 2, nonRegularDays: 0 });
    expect(d.targetAfterPatch).toMatchObject({ mode: 'STAYBEHIND', staybehindDates: ['2027-04-17', '2027-04-18'], staybehindDays: 2 });
  });
  it('對方那幾天已排休或留守：擋下並提示改用互換', () => {
    const busy = [pub({ mode: 'LEAVE', leaveStartDate: '2027-04-16', leaveEndDate: '2027-04-18' })];
    expect(coverBusyEntry('p2', slot.staybehindDates, busy)).not.toBeNull();
    const d = buildCoverDraft({ requesterSlot: slot, target, requesterPerson: null, requesterPunishments: [], publishedEntries: busy, reason: '家中有事' });
    expect(d.ok).toBe(false);
    expect(d.errors.join()).toMatch(/互換/);
  });
  it('對方前一週已留守：可送出但帶連續留守警告', () => {
    const prev = [pub({ staybehindDates: ['2027-04-10', '2027-04-11'] })];
    const d = buildCoverDraft({ requesterSlot: slot, target, requesterPerson: null, requesterPunishments: [], publishedEntries: prev, reason: '家中有事' });
    expect(d.ok).toBe(true);
    expect(d.manningWarning).toMatch(/李大華 會連續 2 週假日留守/);
  });
  it('不是留守、日期不連續、事由太短都擋下', () => {
    const d = buildCoverDraft({ requesterSlot: { ...slot, staybehindDates: ['2027-04-17', '2027-04-24'] }, target, requesterPerson: null, requesterPunishments: [], publishedEntries: [], reason: 'x' });
    expect(d.errors.join()).toMatch(/不連續/);
    expect(d.errors.join()).toMatch(/事由/);
  });
});

describe('禁足者不能請人代班', () => {
  it('禁足期間涵蓋留守日就擋下', () => {
    const pun = [{ personId: 'p1', status: 'ACTIVE', type: 'CONFINEMENT', days: 7, executedDays: 0, startDate: '2027-04-15' }] as never;
    const d = buildCoverDraft({ requesterSlot: slot, target, requesterPerson: null, requesterPunishments: pun, publishedEntries: [], reason: '家中有事' });
    expect(d.errors.join()).toMatch(/禁足/);
  });
});
