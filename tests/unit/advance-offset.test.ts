import { describe, expect, it } from 'vitest';
import { autoFillOffset, approvedOffsetDays, validateOffset, type AdvanceOffset } from '../../src/utils/advanceOffsetEngine';
import { buildWalletYear } from '../../src/utils/walletEngine';
import type { HistoryEntry } from '../../src/types/models';

const off = (o: Partial<AdvanceOffset>): AdvanceOffset => ({
  id: 'a', personId: 'p1', personDisplayName: '甲', year: 2026, comfort: 0, compensatory: 0, honor: 0,
  status: 'APPROVED', createdBy: 'u', decidedBy: 'c', rejectReason: null, createdAtMs: 0, ...o,
});
const hist = (leaveType: HistoryEntry['leaveType'], days: number): HistoryEntry => ({
  id: `S_p1_2026_${leaveType}`, personId: 'p1', year: 2026, leaveType, kind: 'SUMMARY', days, startDate: null, endDate: null, note: '', source: 'MANUAL',
});
const wallet = (offsets: AdvanceOffset[]) => buildWalletYear({
  personId: 'p1', year: 2026, history: [hist('ADVANCE', 3)], records: [], isIndigenous: false,
  opening: { comfortQuota: 5, compensatory: 4, honor: 0, advanceDebt: 0, isApproved: true, pending: null }, advanceOffsets: offsets,
});
const rem = (w: ReturnType<typeof wallet>, t: string) => w.rows.find((r) => r.leaveType === t)?.remaining;

describe('預假折抵：只能用慰／補／榮，連長核定才生效', () => {
  it('核定後：慰假已用增加、欠預假同額減少；待核定或退回不影響存摺', () => {
    expect(rem(wallet([]), 'ADVANCE')).toBe(3);
    const w = wallet([off({ comfort: 1, compensatory: 1 })]);
    expect(rem(w, 'ADVANCE')).toBe(1);
    expect(rem(w, 'COMFORT')).toBe(4);
    expect(rem(w, 'COMPENSATORY')).toBe(3);
    expect(w.rows.find((r) => r.leaveType === 'COMFORT')?.sources).toContain('預假折抵');
    for (const status of ['PENDING', 'REJECTED', 'CANCELLED'] as const) expect(rem(wallet([off({ comfort: 2, status })]), 'ADVANCE')).toBe(3);
    expect(approvedOffsetDays([off({ honor: 1 }), off({ honor: 0.5, personId: 'p2' })], 'p1', 2026)).toEqual({ COMFORT: 0, COMPENSATORY: 0, HONOR: 1 });
  });
  it('檢查：0.5 日為單位、不超過各假別剩餘、合計不超過欠預假', () => {
    const r = (t: string) => ({ COMFORT: 2, COMPENSATORY: 1, HONOR: 0 } as Record<string, number>)[t];
    expect(validateOffset({ COMFORT: 1, COMPENSATORY: 1, HONOR: 0 }, r, 3)).toEqual([]);
    expect(validateOffset({ COMFORT: 0.3, COMPENSATORY: 0, HONOR: 0 }, r, 3).join()).toContain('0.5 日為單位');
    expect(validateOffset({ COMFORT: 0, COMPENSATORY: 0, HONOR: 1 }, r, 3).join()).toContain('榮譽假只剩 0 日');
    expect(validateOffset({ COMFORT: 2, COMPENSATORY: 1, HONOR: 0 }, r, 2).join()).toContain('最多折抵 2 日');
    expect(validateOffset({ COMFORT: 1, COMPENSATORY: 0, HONOR: 0 }, r, 0).join()).toContain('沒有欠預假');
  });
  it('一鍵配好：先慰、再補、再榮，配到還清為止', () => {
    const r = (t: string) => ({ COMFORT: 1.5, COMPENSATORY: 4, HONOR: 2 } as Record<string, number>)[t];
    expect(autoFillOffset(r, 3)).toEqual({ COMFORT: 1.5, COMPENSATORY: 1.5, HONOR: 0 });
    expect(autoFillOffset(r, 10)).toEqual({ COMFORT: 1.5, COMPENSATORY: 4, HONOR: 2 });
  });
});
