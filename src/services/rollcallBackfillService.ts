import { collection, doc, getDocs, query, where, writeBatch, type Firestore } from 'firebase/firestore';
import type { LeaveRecord, Personnel, WeeklyScheduleEntry } from '../types/models';
import type { LeaveRequest } from '../types/phase3Models';
import { C } from './collections';
import { scheduleSyncId } from './leaveApprovalService';
import { leaveRequestSyncId } from './leaveRequestService';
import { applyEarlyRelease } from '../utils/earlyReleaseEngine';
import { assertSyncDocSafe, decideSync, type RollcallLeaveSyncDoc } from './rollcallSyncContract';

/**
 * 補推已核定休假至 rollcall_leave_sync（人員剛對上點名簿 ID 時使用）：
 * - 只看「已核定」且尚未結束的週表放假與請假單；待審、退件、已取消一律不推。
 * - 已結束超過 1 日者不補推（不回改點名歷史）；內容未變不重寫。
 * - 人員改對應到不同點名簿 ID 時，以同一文件更正（revision+1）。
 * - 只寫白名單欄位（點名簿人員 ID、狀態、起訖），不含假別、事由、電話；公假例外附去敏公差事由摘要。
 */
type SyncPerson = Pick<Personnel, 'personId' | 'rollcallPersonId' | 'employmentStatus'>;

export function planRollcallBackfill(opts: {
  schedules: readonly WeeklyScheduleEntry[];
  requests: readonly LeaveRequest[];
  personnel: readonly SyncPerson[];
  existing: ReadonlyMap<string, RollcallLeaveSyncDoc>;
  nowIso: string;
}): RollcallLeaveSyncDoc[] {
  const people = new Map(opts.personnel.map((p) => [p.personId, p]));
  const records: LeaveRecord[] = [];
  const notes = new Map<string, string>();
  for (const s of opts.schedules) {
    if (s.status !== 'APPROVED' || s.mode !== 'LEAVE' || !s.startAt || !s.endAt) continue;
    records.push({ id: scheduleSyncId(s.id), personId: s.personId, year: s.year, leaveType: 'COMFORT', startAt: s.startAt, endAt: s.endAt, days: s.scheduledDays, status: 'APPROVED', revision: s.revision });
  }
  for (const r of opts.requests) {
    if (r.status !== 'APPROVED') continue;
    if (r.leaveType === 'OFFICIAL' && !r.overrideToAdvance) notes.set(leaveRequestSyncId(r.id), r.reason);
    records.push({ id: leaveRequestSyncId(r.id), personId: r.personId, year: r.year, leaveType: r.overrideToAdvance ? 'ADVANCE' : r.leaveType, startAt: r.startAt, endAt: r.endAt, days: r.days, status: 'APPROVED', revision: r.revision });
  }
  const out: RollcallLeaveSyncDoc[] = [];
  for (const rec of records) {
    const p = people.get(rec.personId);
    if (!p || p.employmentStatus !== 'ACTIVE' || !p.rollcallPersonId) continue;
    if (Date.parse(rec.endAt) < Date.parse(opts.nowIso) - 86_400_000) continue;
    const prev = opts.existing.get(rec.id) ?? null;
    if (prev && prev.state !== 'CANCELLED' && prev.rollcallPersonId !== p.rollcallPersonId) {
      out.push({ ...prev, rollcallPersonId: p.rollcallPersonId, startAt: applyEarlyRelease(rec.startAt) as string, endAt: rec.endAt, state: 'AMENDED', revision: prev.revision + 1, notice: '點名簿人員對應已更正，請人工確認點名（已完成的點名不受影響）' });
      continue;
    }
    const dec = decideSync(rec, p.rollcallPersonId, prev, opts.nowIso, notes.get(rec.id));
    if (dec.action === 'UPSERT' && dec.doc) out.push(dec.doc);
  }
  return out;
}

const CHUNK = 400;

export async function backfillRollcallSync(db: Firestore, personnel: readonly SyncPerson[], nowIso: string): Promise<number> {
  const cutoff = new Date(Date.parse(nowIso) - 86_400_000).toISOString();
  const [ws, lr, ex] = await Promise.all([
    getDocs(query(collection(db, C.weeklySchedules), where('status', '==', 'APPROVED'))),
    getDocs(query(collection(db, C.leaveRequests), where('status', '==', 'APPROVED'))),
    getDocs(query(collection(db, C.rollcallSync), where('endAt', '>=', cutoff.slice(0, 10)))),
  ]);
  const existing = new Map(ex.docs.map((d) => [d.id, d.data() as RollcallLeaveSyncDoc]));
  const docs = planRollcallBackfill({
    schedules: ws.docs.map((d) => ({ ...(d.data() as WeeklyScheduleEntry), id: d.id })),
    requests: lr.docs.map((d) => ({ ...(d.data() as LeaveRequest), id: d.id })),
    personnel, existing, nowIso,
  });
  for (let i = 0; i < docs.length; i += CHUNK) {
    const b = writeBatch(db);
    for (const d of docs.slice(i, i + CHUNK)) {
      assertSyncDocSafe(d as unknown as Record<string, unknown>);
      b.set(doc(db, C.rollcallSync, d.syncId), d);
    }
    await b.commit();
  }
  return docs.length;
}
