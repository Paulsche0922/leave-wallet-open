import type { Firestore } from 'firebase/firestore';
import type { Personnel, RankTier } from '../types/models';
import { fragmentBatchToDrafts, fragmentSubmittedText, type FragmentBatchEval } from '../utils/fragmentBatchEngine';
import { assertNoOverlapFromServer } from './leaveOverlapVerifyService';
import { submitLeaveRequestsBatch } from './leaveRequestService';
import { assertWalletOk } from './walletVerifyService';

/** 零碎假多天批次送出：存摺最後核對 → 伺服器重疊最後核對 → 同批原子寫入；回傳成功訊息 */
export async function submitFragmentBatch(db: Firestore, batch: FragmentBatchEval, ctx: {
  person: Personnel; displayName: string; department: string; rankTier: RankTier;
  reason: string; deputyId: string | null; deputyName: string | null;
}, actorUid: string): Promise<string> {
  if (!batch.ok) throw new Error(batch.errors.join('；'));
  const drafts = fragmentBatchToDrafts(batch, ctx);
  for (const yr of new Set(drafts.map((d) => d.year))) {
    const al = drafts.filter((d) => d.year === yr && (d.days > 0 || d.leaveType === 'HONOR'));
    if (al.length) await assertWalletOk(db, { person: ctx.person, year: yr, allocations: al });
  }
  await assertNoOverlapFromServer(db, ctx.person.personId, drafts);
  await submitLeaveRequestsBatch(db, drafts, actorUid);
  return fragmentSubmittedText(drafts);
}
