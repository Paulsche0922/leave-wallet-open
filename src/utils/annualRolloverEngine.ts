import type { CarryIn, CarryoverProposal, OpeningBalance } from '../types/models';

/**
 * 跨年結轉引擎（SPEC §5.2 三分類）：
 * - 🔴 歸零：慰勞假、事病假、歲時祭儀假 → 不可出現在結轉提案。
 * - 🟢 保留：補假、榮譽假、預假（欠假）→ 只有經連長「確認」的提案才寫入下一年度期初。
 * - 🟡 依事件期限：婚喪產假 → Phase 3 處理（本階段不結轉）。
 * 歷史補登（如 2026 次數合計）本身不會自動結轉；必須另提結轉提案並確認。
 */

export const CARRY_FIELDS: (keyof CarryIn)[] = ['compensatory', 'honor', 'advanceDebt'];

export function validateCarryIn(c: CarryIn): string[] {
  const errs: string[] = [];
  for (const k of CARRY_FIELDS) {
    const v = c[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) errs.push(`${k} 須為非負數`);
    else if ((v * 2) % 1 !== 0) errs.push(`${k} 須為 0.5 的倍數`);
  }
  const extra = Object.keys(c).filter((k) => !CARRY_FIELDS.includes(k as keyof CarryIn));
  if (extra.length) errs.push(`以下假別年底歸零，不可結轉：${extra.join(', ')}`);
  return errs;
}

export function validateProposal(p: Pick<CarryoverProposal, 'fromYear' | 'toYear' | 'proposed' | 'basis'>): string[] {
  const errs = validateCarryIn(p.proposed);
  if (p.toYear !== p.fromYear + 1) errs.push('結轉只能帶到下一年度');
  if (!p.basis.trim()) errs.push('須註明結轉依據（如：紙本假卡核對）');
  return errs;
}

export const carryoverId = (personId: string, fromYear: number) => `${personId}_${fromYear}`;
export const openingId = (personId: string, year: number) => `${personId}_${year}`;

/**
 * 連長確認結轉後，產生下一年度期初的 carryIn。
 * 未確認（PROPOSED / REJECTED）一律回傳 null —— 呼叫端不得寫入期初。
 */
export function carryInFromProposal(p: CarryoverProposal): CarryIn | null {
  if (p.status !== 'CONFIRMED') return null;
  return { compensatory: p.proposed.compensatory, honor: p.proposed.honor, advanceDebt: p.proposed.advanceDebt };
}

/** 將確認後的結轉合併入期初（保留期初的慰假額度與核定狀態） */
export function mergeConfirmedCarryover(opening: OpeningBalance | null, p: CarryoverProposal): OpeningBalance {
  const carry = carryInFromProposal(p);
  if (!carry) throw new Error('結轉提案尚未經連長確認，不可帶入期初');
  return {
    personId: p.personId,
    year: p.toYear,
    comfortQuota: opening?.comfortQuota ?? 0,
    carryIn: carry,
    carryInSource: 'CARRYOVER_CONFIRMED',
    status: opening?.status ?? 'PENDING',
  };
}
