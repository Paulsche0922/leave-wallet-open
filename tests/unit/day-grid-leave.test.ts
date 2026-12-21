import { describe, expect, it } from 'vitest';
import { cellsToSegments, countUnsetDays, segmentsToCells, summarizeCells } from '../../src/utils/dayGridLeaveEngine';
import { buildInitialSegmentsForRange } from '../../src/utils/segmentedLeaveEngine';

// 2027-01-08（五）～ 01-12（二）：01-09、01-10 為週末例假
const S = '2027-01-08';
const E = '2027-01-12';
const strip = (segs: ReturnType<typeof cellsToSegments>) => segs.map(({ startDate, endDate, days, leaveType }) => ({ startDate, endDate, days, leaveType }));

describe('一天一格的請假假別格子', () => {
  it('新框選從空白開始：格子全是未選、小計為空；只選一天時其餘仍標未選，選完才沒有空白段', () => {
    const blank = buildInitialSegmentsForRange(S, E, 'COMFORT', false).map((x) => ({ ...x, unset: true }));
    const { cells } = segmentsToCells(S, E, blank, null);
    expect(cells.filter((c) => !c.regular).every((c) => c.am === null && c.pm === null)).toBe(true);
    expect(countUnsetDays(cells)).toBe(3);
    expect(summarizeCells(cells, 0)).toEqual([]);
    const one = cells.map((c) => (c.date === S ? { ...c, am: 'PERSONAL' as const, pm: 'PERSONAL' as const } : c));
    const segs = cellsToSegments(one, 0);
    expect(segs.map((x) => [x.startDate, x.endDate, x.days, x.unset ? 'UNSET' : x.leaveType])).toEqual([
      [S, '2027-01-10', 3, 'PERSONAL'], ['2027-01-11', E, 2, 'UNSET'],
    ]);
    const back = segmentsToCells(S, E, segs, null).cells;
    expect(countUnsetDays(back)).toBe(2);
    const all = back.map((c) => (c.regular ? c : { ...c, am: 'COMFORT' as const, pm: 'COMFORT' as const }));
    expect(cellsToSegments(all, 0).some((x) => x.unset)).toBe(false);
  });

  it('預設整段同一種假：一段、天數含例假', () => {
    const { cells, adjust } = segmentsToCells(S, E, buildInitialSegmentsForRange(S, E, 'COMFORT', false), 'COMFORT');
    expect(cells).toHaveLength(5);
    expect(cells.filter((c) => c.regular).map((c) => c.date)).toEqual(['2027-01-09', '2027-01-10']);
    expect(adjust).toBe(0);
    expect(strip(cellsToSegments(cells, 0))).toEqual([{ startDate: S, endDate: E, days: 5, leaveType: 'COMFORT' }]);
  });

  it('改其中一格：前後拆段、例假併入前一段', () => {
    const { cells } = segmentsToCells(S, E, buildInitialSegmentsForRange(S, E, 'COMFORT', false), 'COMFORT');
    const next = cells.map((c) => (c.date === '2027-01-11' ? { ...c, am: 'COMPENSATORY' as const, pm: 'COMPENSATORY' as const } : c));
    expect(strip(cellsToSegments(next, 0))).toEqual([
      { startDate: S, endDate: '2027-01-10', days: 3, leaveType: 'COMFORT' },
      { startDate: '2027-01-11', endDate: '2027-01-11', days: 1, leaveType: 'COMPENSATORY' },
      { startDate: E, endDate: E, days: 1, leaveType: 'COMFORT' },
    ]);
    expect(summarizeCells(next, 0)).toEqual([{ leaveType: 'COMFORT', days: 2 }, { leaveType: 'COMPENSATORY', days: 1 }]);
  });

  it('上午／下午分開、收假日加半天，可來回還原', () => {
    const { cells } = segmentsToCells(S, E, buildInitialSegmentsForRange(S, E, 'HONOR', false), 'HONOR');
    const next = cells.map((c) => (c.date === S ? { ...c, am: 'COMFORT' as const } : c));
    const segs = cellsToSegments(next, 0.5);
    expect(strip(segs)).toEqual([
      { startDate: S, endDate: S, days: 0.5, leaveType: 'COMFORT' },
      { startDate: S, endDate: E, days: 5, leaveType: 'HONOR' },
    ]);
    const back = segmentsToCells(S, E, segs, 'HONOR');
    expect(back.adjust).toBe(0.5);
    expect(back.cells).toEqual(next);
  });

  it('開頭是例假時併入第一段', () => {
    const s = '2027-01-09';
    const { cells } = segmentsToCells(s, '2027-01-11', [], 'COMFORT');
    expect(strip(cellsToSegments(cells, 0))).toEqual([{ startDate: s, endDate: '2027-01-11', days: 3, leaveType: 'COMFORT' }]);
  });

  it('放假那天多請半天：第 1 段 +0.5 並標記，可還原；與收假多請半天並存', () => {
    const { cells } = segmentsToCells(S, E, buildInitialSegmentsForRange(S, E, 'COMFORT', false), 'COMFORT');
    const segs = cellsToSegments(cells, 0.5, [], 'COMFORT', true);
    expect(segs[0]).toMatchObject({ days: 6, headHalf: true });
    const back = segmentsToCells(S, E, segs, null);
    expect(back).toMatchObject({ head: true, adjust: 0.5 });
    expect(summarizeCells(back.cells, back.adjust, back.head)).toEqual([{ leaveType: 'COMFORT', days: 4 }]);
    expect(segmentsToCells(S, E, cellsToSegments(cells, 0, [], 'COMFORT', true), null)).toMatchObject({ head: true, adjust: 0 });
  });
});
