import { doc, serverTimestamp, setDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { C } from './collections';
import type {
  AbsencePeriod, Personnel, PersonProfile, PriorServiceSegment, SeniorityCorrectionRequest, YMD,
} from '../types/models';
import { isValidYmd } from '../utils/taipeiTime';

export const seniorityRequestId = (personId: string): string => `SR_${personId}`;

export interface SubmitSeniorityCorrectionInput {
  personId: string;
  personDisplayName: string;
  department: string;
  proposedCommissionDate: YMD;
  priorSegments: readonly PriorServiceSegment[];
  absencePeriods: readonly AbsencePeriod[];
  reason: string;
  actorUid: string;
}

export function validateSeniorityCorrectionInput(input: SubmitSeniorityCorrectionInput): string[] {
  const errs: string[] = [];
  if (!isValidYmd(input.proposedCommissionDate)) errs.push('請填寫合法的任官／志願役生效日期（YYYY-MM-DD）');
  if (input.reason.trim().length < 2) errs.push('請說明年資或不計在職期間之修正理由（至少 2 字）');
  for (const s of input.priorSegments) {
    if (!isValidYmd(s.startDate) || !isValidYmd(s.endDate) || s.startDate > s.endDate) {
      errs.push('先前服役區間起訖日期格式錯誤或迄日早於起日');
      break;
    }
  }
  // 生效日已經是第一次志願役的日期時，再填先前服役段會重複算年資
  if (input.priorSegments.some((s) => s.endDate >= input.proposedCommissionDate)) {
    errs.push('先前服役段和生效日重疊，年資會重複計算；請刪除先前服役段，改填「退伍後再入營」');
  }
  for (const a of input.absencePeriods) {
    if (!isValidYmd(a.startDate) || !isValidYmd(a.endDate) || a.startDate > a.endDate) {
      errs.push('不在職／受訓／育嬰區間起訖日期格式錯誤或迄日早於起日');
      break;
    }
  }
  return errs;
}

/** 本人（或假參代送）提出年資／不在職資料修正申請 → 進入假參初審（PENDING_HR） */
export async function submitSeniorityCorrectionRequest(
  db: Firestore,
  input: SubmitSeniorityCorrectionInput,
): Promise<string> {
  const errs = validateSeniorityCorrectionInput(input);
  if (errs.length) throw new Error(errs.join('；'));
  const id = seniorityRequestId(input.personId);
  await setDoc(doc(db, C.seniorityRequests, id), {
    personId: input.personId,
    personDisplayName: input.personDisplayName,
    department: input.department,
    proposedCommissionDate: input.proposedCommissionDate,
    priorSegments: input.priorSegments.map((s) => ({
      id: s.id,
      startDate: s.startDate,
      endDate: s.endDate,
      note: s.note.trim(),
    })),
    absencePeriods: input.absencePeriods.map((a) => ({
      id: a.id,
      kind: a.kind,
      startDate: a.startDate,
      endDate: a.endDate,
      returnDate: a.returnDate && isValidYmd(a.returnDate) ? a.returnDate : null,
      note: a.note.trim(),
    })),
    reason: input.reason.trim(),
    status: 'PENDING_HR',
    rejectionReason: null,
    reviewedByHrUid: null,
    approvedByUid: null,
    updatedBy: input.actorUid,
    updatedAt: serverTimestamp(),
  });
  return id;
}

/** 假參初審通過 → 送呈連長複審（PENDING_COMMANDER） */
export async function passSeniorityInitialReview(
  db: Firestore,
  req: SeniorityCorrectionRequest,
  actorUid: string,
): Promise<void> {
  const b = writeBatch(db);
  b.set(doc(db, C.seniorityRequests, req.id), {
    personId: req.personId,
    personDisplayName: req.personDisplayName,
    department: req.department,
    proposedCommissionDate: req.proposedCommissionDate,
    priorSegments: req.priorSegments,
    absencePeriods: req.absencePeriods,
    reason: req.reason,
    status: 'PENDING_COMMANDER',
    rejectionReason: null,
    reviewedByHrUid: actorUid,
    approvedByUid: null,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  await b.commit();
}

/** 假參／副管理者／管理者／連長退回年資資料修正申請 */
export async function rejectSeniorityRequest(
  db: Firestore,
  req: SeniorityCorrectionRequest,
  rejectionReason: string,
  actorUid: string,
): Promise<void> {
  const r = rejectionReason.trim();
  if (r.length < 2) throw new Error('請填寫退回理由（至少 2 字）');
  const b = writeBatch(db);
  b.set(doc(db, C.seniorityRequests, req.id), {
    personId: req.personId,
    personDisplayName: req.personDisplayName,
    department: req.department,
    proposedCommissionDate: req.proposedCommissionDate,
    priorSegments: req.priorSegments,
    absencePeriods: req.absencePeriods,
    reason: req.reason,
    status: 'REJECTED_BY_HR',
    rejectionReason: r,
    reviewedByHrUid: req.reviewedByHrUid,
    approvedByUid: null,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  await b.commit();
}

/** 連長複審核定：原子更新申請單、人員已核定任官／志願役生效日及不在職紀錄集合 */
export async function approveSeniorityRequest(
  db: Firestore,
  req: SeniorityCorrectionRequest,
  person: Personnel,
  commanderUid: string,
): Promise<void> {
  const b = writeBatch(db);
  b.set(doc(db, C.seniorityRequests, req.id), {
    personId: req.personId,
    personDisplayName: req.personDisplayName,
    department: req.department,
    proposedCommissionDate: req.proposedCommissionDate,
    priorSegments: req.priorSegments,
    absencePeriods: req.absencePeriods,
    reason: req.reason,
    status: 'APPROVED',
    rejectionReason: null,
    reviewedByHrUid: req.reviewedByHrUid ?? commanderUid,
    approvedByUid: commanderUid,
    updatedBy: commanderUid,
    updatedAt: serverTimestamp(),
  });

  const baseProfile: PersonProfile = person.approvedProfile ?? person.submittedProfile;
  const updatedProfile: PersonProfile = {
    ...baseProfile,
    commissionDate: req.proposedCommissionDate,
  };
  b.update(doc(db, C.personnel, person.personId), {
    submittedProfile: updatedProfile,
    approvedProfile: updatedProfile,
    approvalStatus: 'APPROVED',
    updatedBy: commanderUid,
    updatedAt: serverTimestamp(),
  });

  b.set(doc(db, C.absenceRecords, person.personId), {
    personId: person.personId,
    priorSegments: req.priorSegments,
    absencePeriods: req.absencePeriods,
    updatedBy: commanderUid,
    updatedAt: serverTimestamp(),
  });

  await b.commit();
}
