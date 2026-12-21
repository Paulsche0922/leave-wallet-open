import type { CarryIn, CarryoverProposal } from '../types/models';
import type { WalletYear } from './walletEngine';

/**
 * 依年底存摺自動試算結轉數字（SPEC §5.2 三分類）：
 * - 保留：補假剩餘、榮譽假剩餘、欠預假（已含補假多用改記欠假、留守抵欠假）
 * - 歸零：慰勞假、事病假、祭儀假等 —— 不帶入
 */
export function suggestCarryIn(w: WalletYear): CarryIn {
  const rem = (t: string) => w.rows.find((r) => r.leaveType === t)?.remaining ?? 0;
  const half = (n: number) => Math.max(0, Math.round(n * 2) / 2);
  return { compensatory: half(rem('COMPENSATORY')), honor: half(rem('HONOR')), advanceDebt: half(rem('ADVANCE')) };
}

export type CarryTileState = 'CONFIRMED' | 'PROPOSED' | 'REJECTED' | 'READY';

export function carryTileState(existing: CarryoverProposal | undefined): CarryTileState {
  return existing ? existing.status === 'PROPOSED' ? 'PROPOSED' : existing.status : 'READY';
}

export const isZeroCarry = (c: CarryIn) => c.compensatory === 0 && c.honor === 0 && c.advanceDebt === 0;

/** 年度要過完（台灣時間進入下一年）才可結轉，避免 12 月還有假單變動 */
export const yearClosed = (fromYear: number, currentYear: number) => fromYear < currentYear;
