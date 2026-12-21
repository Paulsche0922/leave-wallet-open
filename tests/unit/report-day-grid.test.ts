import { describe, expect, it } from 'vitest';
import { reportCellsToRows, rowsToReportCells } from '../../src/utils/reportDayGridEngine';

const slots = [{ date: '2027-01-08', days: 1 }, { date: '2027-01-11', days: 1 }, { date: '2027-01-12', days: 0.5 }];

describe('週表回報格子', () => {
  it('依序把原本的回報明細填進格子，可拆半天', () => {
    const cells = rowsToReportCells(slots, [{ leaveType: 'COMFORT', days: 1.5, reason: '' }, { leaveType: 'ADVANCE', days: 1, reason: '返鄉' }]);
    expect(cells.map((c) => [c.am, c.pm])).toEqual([['COMFORT', 'COMFORT'], ['COMFORT', 'ADVANCE'], ['ADVANCE', 'ADVANCE']]);
  });

  it('格子組回明細：相鄰同假別合併、總天數守恆、沿用事由', () => {
    const prev = [{ leaveType: 'ADVANCE' as const, days: 2.5, reason: '返鄉' }];
    const cells = rowsToReportCells(slots, prev).map((c) => (c.date === '2027-01-08' ? { ...c, am: 'COMPENSATORY' as const, pm: 'COMPENSATORY' as const } : c));
    const rows = reportCellsToRows(cells, prev, '返鄉');
    expect(rows.map((r) => [r.leaveType, r.days, r.reason])).toEqual([['COMPENSATORY', 1, '返鄉'], ['ADVANCE', 1.5, '返鄉']]);
    expect(rows.reduce((a, r) => a + r.days, 0)).toBe(2.5);
  });

  it('明細不足時多出來的格子為待填', () => {
    const cells = rowsToReportCells(slots, [{ leaveType: 'HONOR', days: 1, reason: '' }]);
    expect(cells.map((c) => c.am)).toEqual(['HONOR', null, null]);
  });
});
