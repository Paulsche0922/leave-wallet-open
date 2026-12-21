import { writeBatch, type DocumentReference, type Firestore, type WriteBatch } from 'firebase/firestore';

/**
 * 不限筆數的 Firestore 批次寫入：自動分塊（預設每批 ≤ 400 筆寫入，低於官方 500 上限），
 * 某一批失敗時改為逐組重試，精確回報成功／失敗筆數與失敗原因。
 * 一「組」代表同一列資料需要一起成功的多個寫入（如人員主檔＋期初額度）。
 */
export type WriteOp =
  | { type: 'set'; ref: DocumentReference; data: Record<string, unknown>; merge?: boolean }
  | { type: 'update'; ref: DocumentReference; data: Record<string, unknown> }
  | { type: 'delete'; ref: DocumentReference };

export interface WriteGroup {
  key: string;
  ops: WriteOp[];
}

export interface BatchFailure {
  key: string;
  error: string;
}

export interface BatchReport {
  total: number;
  successCount: number;
  failureCount: number;
  failures: BatchFailure[];
  batchesCommitted: number;
}

export const DEFAULT_MAX_OPS_PER_BATCH = 400;

/** 依每批最大寫入數切分（同一組不會被拆到兩批） */
export function chunkGroups(groups: readonly WriteGroup[], maxOps = DEFAULT_MAX_OPS_PER_BATCH): WriteGroup[][] {
  if (maxOps < 1 || maxOps > 500) throw new Error('maxOps must be within 1..500');
  const chunks: WriteGroup[][] = [];
  let cur: WriteGroup[] = [];
  let ops = 0;
  for (const g of groups) {
    if (g.ops.length > maxOps) throw new Error(`group ${g.key} has ${g.ops.length} ops (> ${maxOps})`);
    if (ops + g.ops.length > maxOps && cur.length) {
      chunks.push(cur);
      cur = [];
      ops = 0;
    }
    cur.push(g);
    ops += g.ops.length;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

function apply(batch: WriteBatch, op: WriteOp) {
  if (op.type === 'set') batch.set(op.ref, op.data, { merge: op.merge ?? false });
  else if (op.type === 'update') batch.update(op.ref, op.data);
  else batch.delete(op.ref);
}

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

export async function commitGroupsInChunks(
  db: Firestore,
  groups: readonly WriteGroup[],
  opts: { maxOps?: number; onProgress?: (done: number, total: number) => void } = {},
): Promise<BatchReport> {
  const chunks = chunkGroups(groups, opts.maxOps);
  const report: BatchReport = { total: groups.length, successCount: 0, failureCount: 0, failures: [], batchesCommitted: 0 };
  let done = 0;
  for (const chunk of chunks) {
    const batch = writeBatch(db);
    chunk.forEach((g) => g.ops.forEach((op) => apply(batch, op)));
    try {
      await batch.commit();
      report.batchesCommitted++;
      report.successCount += chunk.length;
    } catch {
      // 整批失敗 → 逐組重試，找出真正有問題的列
      for (const g of chunk) {
        const single = writeBatch(db);
        g.ops.forEach((op) => apply(single, op));
        try {
          await single.commit();
          report.batchesCommitted++;
          report.successCount++;
        } catch (e) {
          report.failureCount++;
          report.failures.push({ key: g.key, error: errMsg(e) });
        }
      }
    }
    done += chunk.length;
    opts.onProgress?.(done, groups.length);
  }
  return report;
}
