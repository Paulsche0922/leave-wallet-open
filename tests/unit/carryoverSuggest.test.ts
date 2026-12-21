import { describe, expect, it } from 'vitest';
import { carryTileState, isZeroCarry, suggestCarryIn, yearClosed } from '../../src/utils/carryoverSuggest';
import type { WalletYear } from '../../src/utils/walletEngine';

const wallet = (rows: Record<string, number | null>) => ({
  rows: Object.entries(rows).map(([leaveType, remaining]) => ({ leaveType, remaining })),
}) as unknown as WalletYear;

describe('跨年結轉自動試算', () => {
  it('只帶補假、榮譽假剩餘與欠預假；慰假、事假不帶；負數與空值算 0', () => {
    const c = suggestCarryIn(wallet({ COMFORT: 5, PERSONAL: 7, COMPENSATORY: 2.5, HONOR: 1, ADVANCE: 1.5 }));
    expect(c).toEqual({ compensatory: 2.5, honor: 1, advanceDebt: 1.5 });
    expect(suggestCarryIn(wallet({ COMPENSATORY: -1, HONOR: null }))).toEqual({ compensatory: 0, honor: 0, advanceDebt: 0 });
    expect(isZeroCarry({ compensatory: 0, honor: 0, advanceDebt: 0 })).toBe(true);
  });
  it('年度過完才可結轉；提案狀態對應圖示狀態', () => {
    expect(yearClosed(2026, 2026)).toBe(false);
    expect(yearClosed(2026, 2027)).toBe(true);
    expect(carryTileState(undefined)).toBe('READY');
    expect(carryTileState({ status: 'CONFIRMED' } as never)).toBe('CONFIRMED');
    expect(carryTileState({ status: 'PROPOSED' } as never)).toBe('PROPOSED');
  });
});
