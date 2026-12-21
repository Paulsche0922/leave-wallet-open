import { doc, writeBatch, type Firestore } from 'firebase/firestore';
import type { SwapRequest } from '../types/models';
import { nowIsoTaipei } from '../utils/taipeiTime';
import { C } from './collections';
import { swapDocData } from './swapService';
import { emitActivityNotice } from './activityNoticeService';

/**
 * 換班／代班「交易式」流程：
 * 甲方送出（甲已確認）→ 乙方確認 → 雙方都確認後，甲或乙「送連長核定」→ 連長核定即生效。
 * 核定前任一方可取消自己的確認（已送連長會退回交易中）或撤銷整筆交易；連長可隨時撤銷未核定的交易。
 */
export const OPEN_SWAP_STATUSES = ['AWAITING_COUNTERPARTY', 'PENDING_HR', 'PENDING_COMMANDER'] as const;
export const isOpenSwap = (sw: SwapRequest) => (OPEN_SWAP_STATUSES as readonly string[]).includes(sw.status);
export const requesterOk = (sw: SwapRequest) => sw.requesterConfirmed !== false;
export const targetOk = (sw: SwapRequest) => !!sw.counterpartyConfirmedByUid;

async function write(db: Firestore, next: SwapRequest, actorUid: string) {
  const b = writeBatch(db);
  b.set(doc(db, C.swapRequests, next.id), swapDocData(next, actorUid));
  await b.commit();
}

/** 甲或乙：確認／取消確認（已送連長時取消確認會退回交易中） */
export async function setMySwapConfirm(db: Firestore, sw: SwapRequest, opts: {
  confirm: boolean; actorUid: string; actorPersonId: string;
}): Promise<void> {
  const side = opts.actorPersonId === sw.requesterPersonId ? 'A' : opts.actorPersonId === sw.targetPersonId ? 'B' : null;
  if (!side) throw new Error('只有交易雙方本人可以確認或取消確認');
  if (sw.status === 'PENDING_COMMANDER' ? opts.confirm : sw.status !== 'AWAITING_COUNTERPARTY') {
    throw new Error('這筆交易目前不能改確認狀態');
  }
  const next: SwapRequest = { ...sw, status: 'AWAITING_COUNTERPARTY', rejectionReason: null, revision: sw.revision + 1 };
  if (side === 'A') next.requesterConfirmed = opts.confirm;
  else { next.counterpartyConfirmedByUid = opts.confirm ? opts.actorUid : null; next.counterpartyConfirmedAt = opts.confirm ? nowIsoTaipei() : null; }
  await write(db, next, opts.actorUid);
}

/** 雙方都確認後，甲或乙送連長核定 */
export async function submitSwapToCommander(db: Firestore, sw: SwapRequest, actorUid: string): Promise<void> {
  if (sw.status !== 'AWAITING_COUNTERPARTY' || !requesterOk(sw) || !targetOk(sw)) throw new Error('雙方都按「確認」後才能送連長');
  await write(db, { ...sw, status: 'PENDING_COMMANDER', revision: sw.revision + 1 }, actorUid);
  await emitActivityNotice(db, {
    personId: sw.requesterPersonId, personDisplayName: `${sw.requesterDisplayName}／${sw.targetDisplayName}`,
    category: 'CHANGE', title: '換班／代班已送連長核定',
    detail: `${sw.requesterDisplayName} ↔ ${sw.targetDisplayName}`, actorUid,
  });
}

/** 甲、乙或連長：撤銷整筆未核定交易 */
export async function cancelSwapTrade(db: Firestore, sw: SwapRequest, opts: { actorUid: string; byLabel: string }): Promise<void> {
  if (!isOpenSwap(sw)) throw new Error('這筆交易已結束，不能撤銷');
  await write(db, { ...sw, status: 'CANCELLED', rejectionReason: `${opts.byLabel} 撤銷交易`.slice(0, 200), revision: sw.revision + 1 }, opts.actorUid);
  await emitActivityNotice(db, {
    personId: sw.requesterPersonId, personDisplayName: `${sw.requesterDisplayName}／${sw.targetDisplayName}`,
    category: 'CHANGE', title: '換班／代班交易已撤銷',
    detail: `由 ${opts.byLabel} 撤銷`, actorUid: opts.actorUid,
  });
}
