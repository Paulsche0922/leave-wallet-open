import { doc, serverTimestamp, writeBatch, type Firestore } from 'firebase/firestore';
import { personName } from '../hooks/useLedger';
import type {
  AccountRole, CarryIn, Personnel, ReturnBalanceRefillRequest, YMD,
} from '../types/models';
import { openingId } from '../utils/annualRolloverEngine';
import { isValidYmd, nowIsoTaipei } from '../utils/taipeiTime';
import { C } from './collections';
import { publicRosterDoc } from './docBuilders';
import { emitActivityNotice } from './activityNoticeService';

/**
 * 調出人員（ARCHIVED_TRANSFERRED）回鍋復歸步驟 1：
 * - 自動抓回存檔之基本身分資料（免重打），但強制要求重新填寫當年度最新攜入假數（舊假數不沿用）。
 * - 退伍永久封存（ARCHIVED_DISCHARGED）人員嚴禁透過此流程復歸。
 */
export async function submitReturnBalanceRefill(
  db: Firestore,
  opts: {
    person: Personnel;
    returnDate: YMD;
    year: number;
    comfortQuota: number;
    carryIn: CarryIn;
    note: string;
    actorUid: string;
  },
): Promise<void> {
  if (opts.person.employmentStatus === 'ARCHIVED_DISCHARGED') {
    throw new Error('已正式退伍封存（ARCHIVED_DISCHARGED）人員為永久封存備查，不可辦理調回本連復歸');
  }
  if (opts.person.employmentStatus !== 'ARCHIVED_TRANSFERRED' && !opts.person.mustRefillBalancesOnReturn) {
    throw new Error('僅「調出封存（ARCHIVED_TRANSFERRED）」或待重填攜入假數之回鍋人員可辦理復歸假數申報');
  }
  if (!isValidYmd(opts.returnDate)) throw new Error('請填寫有效的調回報到生效日');
  const halfOk = (n: number) => Number.isFinite(n) && n >= 0 && Math.abs((n * 2) % 1) < 1e-6;
  if (!halfOk(opts.comfortQuota) || !halfOk(opts.carryIn.compensatory) || !halfOk(opts.carryIn.honor) || !halfOk(opts.carryIn.advanceDebt)) {
    throw new Error('攜入假數均須為 0 或 0.5 的正倍數');
  }

  const pr = opts.person.approvedProfile ?? opts.person.submittedProfile;
  const req: ReturnBalanceRefillRequest & { updatedBy: string; updatedAt: unknown } = {
    personId: opts.person.personId,
    personDisplayName: personName(opts.person),
    department: pr.department,
    returnDate: opts.returnDate,
    year: opts.year,
    comfortQuota: opts.comfortQuota,
    carryIn: {
      compensatory: opts.carryIn.compensatory,
      honor: opts.carryIn.honor,
      advanceDebt: opts.carryIn.advanceDebt,
    },
    note: opts.note.trim(),
    status: 'PENDING_HR',
    rejectionReason: null,
    submittedByUid: opts.actorUid,
    reviewedByHrUid: null,
    approvedByCommanderUid: null,
    approvedAt: null,
    updatedBy: opts.actorUid,
    updatedAt: serverTimestamp(),
  };

  const b = writeBatch(db);
  b.set(doc(db, C.returnRefills, opts.person.personId), req);
  await b.commit();
}

/** 連長先行解鎖回鍋人員帳號（設為 ACTIVE + mustRefillBalancesOnReturn = true，讓弟兄本人可登入重填攜入假數，但核定前鎖死請假） */
export async function unlockReturningPersonForSelfRefill(
  db: Firestore,
  person: Personnel,
  returnDate: YMD,
  commanderUid: string,
): Promise<void> {
  if (person.employmentStatus !== 'ARCHIVED_TRANSFERRED') {
    throw new Error('僅調出封存（ARCHIVED_TRANSFERRED）人員可解鎖辦理回鍋重填假數');
  }
  const b = writeBatch(db);
  b.update(doc(db, C.personnel, person.personId), {
    employmentStatus: 'ACTIVE',
    mustRefillBalancesOnReturn: true,
    returnResetDate: returnDate,
    updatedBy: commanderUid,
    updatedAt: serverTimestamp(),
  });
  const pr = person.approvedProfile ?? person.submittedProfile;
  b.set(
    doc(db, C.publicRoster, person.personId),
    publicRosterDoc({
      personId: person.personId,
      profile: pr,
      employmentStatus: 'ACTIVE',
      isApproved: person.approvalStatus === 'APPROVED',
      actorUid: commanderUid,
    }),
  );
  if (person.accountUid && person.accountUid !== commanderUid) {
    b.update(doc(db, C.accounts, person.accountUid), {
      disabled: false,
      updatedBy: commanderUid,
      updatedAt: serverTimestamp(),
    });
  }
  await b.commit();
  await emitActivityNotice(db, {
    personId: person.personId, personDisplayName: personName(person), category: 'PERSONNEL',
    title: '解鎖調回本連復歸',
    detail: `報到日 ${returnDate}；待重填攜入假數`, actorUid: commanderUid,
  });
}

/** 假參／副管理者／管理者初審回鍋攜入假數重填單 */
export async function reviewReturnBalanceRefillHr(
  db: Firestore,
  req: ReturnBalanceRefillRequest,
  opts: { pass: boolean; reason?: string; actorUid: string },
): Promise<void> {
  if (!opts.pass && (opts.reason ?? '').trim().length < 2) {
    throw new Error('退回補正須填寫理由（至少 2 字）');
  }
  const b = writeBatch(db);
  b.set(doc(db, C.returnRefills, req.personId), {
    ...req,
    status: opts.pass ? 'PENDING_COMMANDER' : 'REJECTED_BY_HR',
    reviewedByHrUid: opts.actorUid,
    rejectionReason: opts.pass ? null : opts.reason!.trim(),
    updatedBy: opts.actorUid,
    updatedAt: serverTimestamp(),
  });
  await b.commit();
}

/**
 * 連長複審核定回鍋復歸攜入假數：
 * - 寫入新年度 TRANSFER_IN 期初額度、設 returnResetDate 使舊假不重複扣減、解除 mustRefillBalancesOnReturn 並恢復 ACTIVE 在職與帳號啟用（全連應到總人數自動 +1）。
 */
export async function approveReturnBalanceRefillCommander(
  db: Firestore,
  opts: {
    req: ReturnBalanceRefillRequest;
    person: Personnel;
    actor: { uid: string; role: AccountRole };
    nowIso?: string;
  },
): Promise<void> {
  if (opts.actor.role !== 'commander') {
    throw new Error('回鍋復歸與攜入假數最終核定僅限連長權限');
  }
  const nowIso = opts.nowIso ?? nowIsoTaipei();
  const pr = opts.person.approvedProfile ?? opts.person.submittedProfile;

  const b = writeBatch(db);
  b.set(doc(db, C.returnRefills, opts.req.personId), {
    ...opts.req,
    status: 'APPROVED',
    approvedByCommanderUid: opts.actor.uid,
    approvedAt: nowIso,
    rejectionReason: null,
    updatedBy: opts.actor.uid,
    updatedAt: serverTimestamp(),
  });

  b.set(doc(db, C.opening, openingId(opts.person.personId, opts.req.year)), {
    personId: opts.person.personId,
    year: opts.req.year,
    comfortQuota: opts.req.comfortQuota,
    carryIn: opts.req.carryIn,
    carryInSource: 'TRANSFER_IN',
    status: 'APPROVED',
    updatedBy: opts.actor.uid,
    updatedAt: serverTimestamp(),
  });

  b.update(doc(db, C.personnel, opts.person.personId), {
    employmentStatus: 'ACTIVE',
    mustRefillBalancesOnReturn: false,
    returnResetDate: opts.req.returnDate,
    submittedProfile: pr,
    approvedProfile: pr,
    approvalStatus: 'APPROVED',
    updatedBy: opts.actor.uid,
    updatedAt: serverTimestamp(),
  });

  b.set(
    doc(db, C.publicRoster, opts.person.personId),
    publicRosterDoc({
      personId: opts.person.personId,
      profile: pr,
      employmentStatus: 'ACTIVE',
      isApproved: true,
      actorUid: opts.actor.uid,
    }),
  );

  if (opts.person.accountUid && opts.person.accountUid !== opts.actor.uid) {
    b.update(doc(db, C.accounts, opts.person.accountUid), {
      disabled: false,
      updatedBy: opts.actor.uid,
      updatedAt: serverTimestamp(),
    });
  }

  await b.commit();
  await emitActivityNotice(db, {
    personId: opts.person.personId, personDisplayName: personName(opts.person), category: 'PERSONNEL',
    title: `核定調回本連復歸（${opts.req.returnDate} 生效）`,
    detail: '已恢復在職現員並納入應到總數', actorUid: opts.actor.uid,
  });
}
