import { doc, serverTimestamp, setDoc, type Firestore } from 'firebase/firestore';
import {
  CIP_RITUAL_ANNOUNCEMENT_URL, CIP_RITUAL_PORTAL_URL,
} from '../constants/indigenousTribes';
import type { RitualCeremonySpec, RitualYearNotice, YMD } from '../types/models';
import { nowIsoTaipei } from '../utils/taipeiTime';
import { emitActivityNotice } from './activityNoticeService';
import { C } from './collections';

function noticeToDocData(n: RitualYearNotice, actorUid: string) {
  return {
    applicableYear: n.applicableYear,
    status: n.status,
    title: n.title,
    docNumber: n.docNumber,
    sourceName: n.sourceName,
    sourceUrl: n.sourceUrl,
    portalUrl: n.portalUrl,
    publishedDate: n.publishedDate,
    sourceUpdatedAt: n.sourceUpdatedAt,
    syncedAt: n.syncedAt,
    confirmedAt: n.confirmedAt,
    confirmedBy: n.confirmedBy,
    includeAdjacentWorkday: n.includeAdjacentWorkday,
    isAmendment: n.isAmendment,
    amendmentNote: n.amendmentNote,
    version: n.version,
    ceremonies: n.ceremonies,
    pendingCandidate: n.pendingCandidate ?? null,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  };
}

/**
 * 假參核對確認既有待審公告（相容保留既有資料庫中之待確認紀錄）：
 * - 僅更新 lw_ritual_notices/{year}，絕不改動任何已核准之 lw_weekly_schedules 或 lw_leave_records。
 */
export async function confirmPendingRitualNotice(
  db: Firestore,
  notice: RitualYearNotice,
  actorUid: string,
  overrideCeremonies?: readonly RitualCeremonySpec[],
  nowIso?: string,
): Promise<void> {
  const target = notice.pendingCandidate ?? notice;
  const ceremonies = overrideCeremonies ? [...overrideCeremonies] : target.ceremonies;
  if (ceremonies.length === 0) {
    throw new Error('請先依年度與族別填入各族祭儀放假日期明細，再確認發布');
  }
  const ts = nowIso ?? nowIsoTaipei();
  const confirmed: RitualYearNotice = {
    ...target,
    status: 'CONFIRMED',
    ceremonies,
    confirmedAt: ts,
    confirmedBy: actorUid,
    version: Math.max(notice.version + (notice.pendingCandidate ? 1 : 0), target.version, 1),
    pendingCandidate: null,
  };
  await setDoc(doc(db, C.ritualNotices, String(confirmed.applicableYear)), noticeToDocData(confirmed, actorUid));
}

/** 按錯時取消確認：改回待確認（日期內容保留），該年度暫停申請祭儀假；已核准的假單不動 */
export async function unconfirmRitualYearNotice(db: Firestore, notice: RitualYearNotice, actorUid: string): Promise<void> {
  await setDoc(doc(db, C.ritualNotices, String(notice.applicableYear)), noticeToDocData({ ...notice, status: 'PENDING_REVIEW', confirmedAt: null, confirmedBy: null }, actorUid));
  await emitActivityNotice(db, {
    personId: 'UNIT', personDisplayName: '全連', category: 'CHANGE', actorUid,
    title: `取消確認 ${notice.applicableYear} 年祭儀日期`, detail: '重新確認前，暫時不能請這一年的祭儀假；已核准的不受影響',
  });
}

/**
 * 假參依原民會正式公告或重行更正函，按年度與族別人工填入並核對確認某年度祭儀放假日期：
 * - 既有公告資料保留（不刪除其他年度、更正更新亦不改動既有已核准休假紀錄）。
 */
export async function saveVerifiedRitualYearNotice(
  db: Firestore,
  input: {
    applicableYear: number;
    title: string;
    docNumber: string;
    sourceUrl?: string;
    publishedDate: YMD;
    sourceUpdatedAt?: string;
    isAmendment: boolean;
    amendmentNote: string;
    includeAdjacentWorkday?: boolean;
    ceremonies: RitualCeremonySpec[];
    existingVersion?: number;
  },
  actorUid: string,
  nowIso?: string,
): Promise<void> {
  if (input.ceremonies.length === 0) throw new Error('至少須填入一筆族別歲時祭儀日期明細');
  const ts = nowIso ?? nowIsoTaipei();
  const docObj: RitualYearNotice = {
    applicableYear: input.applicableYear,
    status: 'CONFIRMED',
    title: input.title.trim(),
    docNumber: input.docNumber.trim(),
    sourceName: '原住民族委員會－歲時祭儀專區',
    sourceUrl: (input.sourceUrl ?? '').trim() || CIP_RITUAL_ANNOUNCEMENT_URL,
    portalUrl: CIP_RITUAL_PORTAL_URL,
    publishedDate: input.publishedDate,
    sourceUpdatedAt: input.sourceUpdatedAt?.trim() || ts,
    syncedAt: ts,
    confirmedAt: ts,
    confirmedBy: actorUid,
    includeAdjacentWorkday: input.includeAdjacentWorkday ?? true,
    isAmendment: input.isAmendment,
    amendmentNote: input.amendmentNote.trim(),
    version: (input.existingVersion ?? 0) + 1,
    ceremonies: input.ceremonies,
    pendingCandidate: null,
  };
  await setDoc(doc(db, C.ritualNotices, String(input.applicableYear)), noticeToDocData(docObj, actorUid));
}
