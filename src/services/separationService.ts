import { doc, serverTimestamp, writeBatch, type Firestore } from 'firebase/firestore';
import { personName } from '../hooks/useLedger';
import type {
  AccountRole, FinalBalancesSnapshot, FractionalSettlement, LeaveRecord,
  LeaveRequest, Personnel, Punishment, SeparationDoc, SeparationType, YMD,
} from '../types/models';
import { isValidYmd, nowIsoTaipei } from '../utils/taipeiTime';
import type { WalletYear } from '../utils/walletEngine';
import { C } from './collections';
import { publicRosterDoc } from './docBuilders';
import { leaveRequestDocData } from './leaveRequestService';
import { assertSyncDocSafe, type RollcallLeaveSyncDoc } from './rollcallSyncContract';
import { emitActivityNotice } from './activityNoticeService';
import { usesFragmentPool } from '../constants/leaveTypes';

export * from './returnRefillService';

export function buildSeparationId(effectiveDate: YMD, personId: string): string {
  return `sep_${effectiveDate.replaceAll('-', '')}_${personId}`;
}

export function buildFinalBalancesSnapshot(
  wallet: WalletYear,
  punishments: readonly Punishment[],
): FinalBalancesSnapshot {
  const rem = (lt: string) => wallet.rows.find((r) => r.leaveType === lt)?.remaining ?? 0;
  let unexecConf = 0;
  let remCancel = 0;
  for (const p of punishments) {
    if (p.status !== 'ACTIVE') continue;
    if (p.type === 'CONFINEMENT') unexecConf += Math.max(0, (p.days ?? 0) - p.executedDays);
    if (p.type === 'CANCEL_EARLY_LEAVE') remCancel += Math.max(0, p.remainingCount ?? 0);
  }
  return {
    balanceYear: wallet.year,
    comfortRemaining: Math.max(0, rem('COMFORT')),
    compensatoryRemaining: Math.max(0, rem('COMPENSATORY')),
    advanceDebtRemaining: Math.max(0, rem('ADVANCE')),
    honorRemaining: Math.max(0, rem('HONOR')),
    unexecutedConfinementDays: unexecConf,
    remainingCancelEarlyLeaveCount: remCancel,
  };
}

export function computeUnsettledFractionalAtSeparation(
  person: Personnel,
  records: readonly LeaveRecord[],
  settlements: readonly FractionalSettlement[],
): { totalHours: number; settledDays: number } {
  const settledYmTypes = new Set(
    settlements.filter((s) => s.personId === person.personId).map((s) => `${s.yearMonth}_${s.leaveType}`),
  );
  let hours = 0;
  for (const r of records) {
    if (r.personId !== person.personId || r.status !== 'APPROVED' || !usesFragmentPool(r.leaveType) || (r.fractionalHours ?? 0) <= 0) continue;
    if (person.returnResetDate && r.startAt.slice(0, 10) < person.returnResetDate) continue;
    const ymKey = `${r.startAt.slice(0, 7)}_${r.leaveType}`;
    if (settledYmTypes.has(ymKey)) continue;
    hours = Math.round((hours + (r.fractionalHours ?? 0)) * 2) / 2;
  }
  const blocks = Math.floor((hours + 1e-9) / 4.0);
  return { totalHours: hours, settledDays: Math.round(blocks * 0.5 * 2) / 2 };
}

/** 假參／管理者／連長發起人員調出（TRANSFERRED_OUT）或離退（DISCHARGED）預審結算單 */
export async function initiateSeparation(
  db: Firestore,
  opts: {
    person: Personnel;
    separationType: SeparationType;
    effectiveDate: YMD;
    note: string;
    wallet: WalletYear;
    punishments: readonly Punishment[];
    records: readonly LeaveRecord[];
    settlements: readonly FractionalSettlement[];
    actor: { uid: string; role: AccountRole };
    nowIso?: string;
  },
): Promise<string> {
  if (!['commander', 'manager', 'hr'].includes(opts.actor.role)) {
    throw new Error('僅假參、管理者或連長可發起調出／離退結算單');
  }
  if (opts.person.employmentStatus !== 'ACTIVE') {
    throw new Error('此人員已處於封存狀態，無須重複發起結算');
  }
  if (!isValidYmd(opts.effectiveDate)) {
    throw new Error('請填寫有效的調離／退伍生效日期');
  }

  const snap = buildFinalBalancesSnapshot(opts.wallet, opts.punishments);
  const frac = computeUnsettledFractionalAtSeparation(opts.person, opts.records, opts.settlements);
  const hasDebtWarning = snap.advanceDebtRemaining > 0 || snap.unexecutedConfinementDays > 0;
  const settlementId = buildSeparationId(opts.effectiveDate, opts.person.personId);
  const pr = opts.person.approvedProfile ?? opts.person.submittedProfile;
  const nowIso = opts.nowIso ?? nowIsoTaipei();

  const b = writeBatch(db);
  b.set(doc(db, C.separations, settlementId), {
    settlementId,
    personId: opts.person.personId,
    personDisplayName: personName(opts.person),
    department: pr.department,
    separationType: opts.separationType,
    effectiveDate: opts.effectiveDate,
    note: opts.note.trim(),
    finalBalancesSnapshot: snap,
    fractionalClearedHours: frac.totalHours,
    fractionalSettledDays: frac.settledDays,
    hasDebtWarning,
    debtConfirmedByCommander: false,
    status: 'PENDING_COMMANDER',
    rejectionReason: null,
    initiatedByUid: opts.actor.uid,
    initiatedAt: nowIso,
    approvedByCommanderUid: null,
    approvedAt: null,
    updatedBy: opts.actor.uid,
    updatedAt: serverTimestamp(),
  });
  await b.commit();
  await emitActivityNotice(db, {
    personId: opts.person.personId, personDisplayName: personName(opts.person), category: 'PERSONNEL',
    title: `發起${opts.separationType === 'DISCHARGED' ? '退伍離退' : '調出離職'}結算（${opts.effectiveDate}）`,
    detail: '待連長審認封存', actorUid: opts.actor.uid,
  });
  return settlementId;
}

/** 連長唯一最終審認調出／離退結算並封存帳號（嚴禁管理者代理核定；退伍欠假須二次確認） */
export async function approveSeparationByCommander(
  db: Firestore,
  opts: {
    separation: SeparationDoc;
    person: Personnel;
    actor: { uid: string; role: AccountRole };
    confirmDebtOverride?: boolean;
    pendingRequests?: readonly LeaveRequest[];
    syncDocs?: readonly RollcallLeaveSyncDoc[];
    nowIso?: string;
  },
): Promise<void> {
  if (opts.actor.role !== 'commander') {
    throw new Error('人員調出／離退最終結算審認屬連長唯一最高權限（管理者不可代理核定）');
  }
  if (opts.separation.status !== 'PENDING_COMMANDER') throw new Error('此結算單已處理完畢');
  if (opts.separation.separationType === 'DISCHARGED' && opts.separation.hasDebtWarning && !opts.confirmDebtOverride) {
    throw new Error('🚨 該員帳上仍有未還清之預假或未執行禁足，退伍封存前請連長勾選二次確認警示');
  }

  const nowIso = opts.nowIso ?? nowIsoTaipei();
  const nextStatus = opts.separation.separationType === 'TRANSFERRED_OUT' ? 'ARCHIVED_TRANSFERRED' : 'ARCHIVED_DISCHARGED';
  const pr = opts.person.approvedProfile ?? opts.person.submittedProfile;

  const b = writeBatch(db);
  b.set(doc(db, C.separations, opts.separation.settlementId), {
    ...opts.separation,
    debtConfirmedByCommander: Boolean(opts.confirmDebtOverride),
    status: 'APPROVED',
    approvedByCommanderUid: opts.actor.uid,
    approvedAt: nowIso,
    rejectionReason: null,
    updatedBy: opts.actor.uid,
    updatedAt: serverTimestamp(),
  });

  b.update(doc(db, C.personnel, opts.person.personId), {
    employmentStatus: nextStatus,
    mustRefillBalancesOnReturn: false,
    updatedBy: opts.actor.uid,
    updatedAt: serverTimestamp(),
  });

  b.set(
    doc(db, C.publicRoster, opts.person.personId),
    publicRosterDoc({
      personId: opts.person.personId,
      profile: pr,
      employmentStatus: nextStatus,
      isApproved: opts.person.approvalStatus === 'APPROVED',
      actorUid: opts.actor.uid,
    }),
  );

  if (opts.person.accountUid && opts.person.accountUid !== opts.actor.uid) {
    b.update(doc(db, C.accounts, opts.person.accountUid), {
      disabled: true,
      updatedBy: opts.actor.uid,
      updatedAt: serverTimestamp(),
    });
  }

  for (const rq of opts.pendingRequests ?? []) {
    if (rq.personId !== opts.person.personId) continue;
    if (rq.status === 'APPROVED' || rq.status === 'CANCELLED' || rq.status === 'REJECTED_BY_HR') continue;
    b.set(doc(db, C.leaveRequests, rq.id), leaveRequestDocData({ ...rq, status: 'CANCELLED', revision: rq.revision + 1 }, opts.actor.uid));
  }

  for (const s of opts.syncDocs ?? []) {
    if (s.walletPersonId !== opts.person.personId || s.state === 'CANCELLED') continue;
    if (s.endAt.slice(0, 10) < opts.separation.effectiveDate) continue;
    const cancelled: RollcallLeaveSyncDoc = {
      ...s,
      state: 'CANCELLED',
      revision: s.revision + 1,
      notice: `人員已於 ${opts.separation.effectiveDate} 核定${opts.separation.separationType === 'DISCHARGED' ? '退伍離退' : '調職離隊'}封存，後續假單已凍結，請人工確認點名`,
    };
    assertSyncDocSafe(cancelled as unknown as Record<string, unknown>);
    b.set(doc(db, C.rollcallSync, s.syncId), cancelled);
  }

  await b.commit();
  await emitActivityNotice(db, {
    personId: opts.person.personId, personDisplayName: personName(opts.person), category: 'PERSONNEL',
    title: `核定${opts.separation.separationType === 'DISCHARGED' ? '退伍離退' : '調出離職'}封存（${opts.separation.effectiveDate}）`,
    detail: '已自現員動態總數移出並凍結後續假單', actorUid: opts.actor.uid,
  });
}

export async function rejectSeparationByCommander(
  db: Firestore,
  separation: SeparationDoc,
  reason: string,
  commanderUid: string,
): Promise<void> {
  if (reason.trim().length < 2) throw new Error('請填寫退回理由（至少 2 字）');
  const b = writeBatch(db);
  b.set(doc(db, C.separations, separation.settlementId), {
    ...separation,
    status: 'REJECTED',
    rejectionReason: reason.trim(),
    updatedBy: commanderUid,
    updatedAt: serverTimestamp(),
  });
  await b.commit();
  await emitActivityNotice(db, {
    personId: separation.personId, personDisplayName: separation.personDisplayName, category: 'PERSONNEL',
    title: `退回${separation.separationType === 'DISCHARGED' ? '退伍離退' : '調出離職'}結算`,
    detail: `理由：${reason.trim()}`, actorUid: commanderUid,
  });
}
