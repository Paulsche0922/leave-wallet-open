import { assertLeaveDates } from '../utils/leaveDateGuard';
import { doc, runTransaction, type Firestore } from 'firebase/firestore';
import type { AccountRole, LeaveRecord, LeaveRequest, Personnel } from '../types/models';
import { fragmentKey, isReviewFragment } from '../utils/fragmentProjects';
import { assertWalletOk } from './walletVerifyService';
import { C } from './collections';
import { assertNoOverlapFromServer } from './leaveOverlapVerifyService';
import { leaveRequestDocData, leaveRequestSyncId, stageFinalApproval } from './leaveRequestService';
import type { RollcallLeaveSyncDoc } from './rollcallSyncContract';

export interface FragmentContext {
  actor: { uid: string; role: AccountRole };
  person: Personnel | undefined;
  commanderDelegating: boolean;
  records: readonly LeaveRecord[];
  syncFor: (id: string) => RollcallLeaveSyncDoc | null;
}

export async function reviewFragments(db: Firestore, rows: readonly LeaveRequest[], ctx: FragmentContext,
  action: 'pass' | 'approve' | 'reject', reason = '', override = false) {
  const first = rows[0];
  const { actor, person } = ctx;
  const ids = rows.map(r => r.id);
  if (!first || new Set(ids).size !== rows.length || rows.some(r => !isReviewFragment(r) || fragmentKey(r) !== fragmentKey(first)))
    throw new Error('請選擇同一人、同一組待審零碎假');
  if (!['hr','commander','manager','sub_manager'].includes(actor.role)) throw new Error('沒有審核權限');
  if (action === 'pass' && first.status !== 'PENDING_HR') throw new Error('此組已完成初審');
  if (action === 'reject') {
    if (reason.trim().length < 2 || reason.trim().length > 200) throw new Error('退回理由請填 2～200 字');
  } else {
    rows.forEach(assertLeaveDates);
    if (!person || person.personId !== first.personId || person.employmentStatus !== 'ACTIVE') throw new Error('請確認人員在職狀態');
    if (!first.reason.trim()) throw new Error('零碎假缺少事由，請退回補正');
    if (first.leaveType === 'HONOR') {
      await assertWalletOk(db, { person, year: first.year, allocations: rows, excludeRequestIds: ids });
    }
    await assertNoOverlapFromServer(db, first.personId, rows, ids);
  }
  // 每筆最多寫申請、假帳及點名同步三份文件。分段前先核對整組，再於交易內確認版本。
  const size = Math.floor(400 / 3);
  let done = 0;
  try {
    while (done < rows.length) {
      const chunk = rows.slice(done, done + size);
      await runTransaction(db, async tx => {
        const refs = chunk.map(r => doc(db, C.leaveRequests, r.id));
        const snaps = await Promise.all(refs.map(ref => tx.get(ref)));
        chunk.forEach((r, i) => {
          const current = snaps[i].data() as LeaveRequest | undefined;
          if (!current || !isReviewFragment(current) || current.revision !== r.revision || fragmentKey(current) !== fragmentKey(r)
              || current.startAt !== r.startAt || current.endAt !== r.endAt || current.startDate !== r.startDate || current.endDate !== r.endDate)
            throw new Error(r.startDate + ' 申請已異動，請重新確認');
          if (action === 'approve') {
            stageFinalApproval(db, tx, {
              req: r, actor, commanderDelegating: ctx.commanderDelegating, directOverride: r.status === 'PENDING_HR',
              person: person ?? null, existingRecords: ctx.records, existingPunishments: [],
              existingSync: ctx.syncFor(leaveRequestSyncId(r.id)), overrideToAdvance: override,
            });
          } else {
            const next: LeaveRequest = action === 'pass'
              ? { ...r, status: 'PENDING_COMMANDER', reviewedByHrUid: actor.uid, rejectionReason: null, revision: r.revision + 1 }
              : { ...r, status: 'REJECTED_BY_HR', rejectionReason: reason.trim(), revision: r.revision + 1 };
            tx.set(refs[i], leaveRequestDocData(next, actor.uid));
          }
        });
      });
      done += chunk.length;
    }
  } catch (e) {
    throw new Error('已完成 ' + done + '／' + rows.length + ' 筆。' + (e as Error).message);
  }
  return first.personDisplayName + '・' + rows.length + ' 筆零碎假' + (action === 'pass' ? '已送連長複審' : action === 'approve' ? '已核准' : '已退回補正');
}
