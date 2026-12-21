import { deleteField, doc, serverTimestamp, writeBatch, type Firestore, type WriteBatch } from 'firebase/firestore';
import { C } from './collections';
import type { LeaveRecord, Personnel, WeeklyScheduleEntry, YMD } from '../types/models';
import { assertSyncDocSafe, decideSync, type RollcallLeaveSyncDoc } from './rollcallSyncContract';
import { allocateScheduleToDays } from '../utils/dailyLeaveAllocator';
import { nowIsoTaipei } from '../utils/taipeiTime';
import { toPublicCalendarEntry } from '../utils/unitCalendarEngine';
import { writeScheduleLeaveRecords } from './scheduleRecordWriter';

/** 依某張已決定之留守單，算出每張原排休「被改為留守」日期的新清單（只動屬於這張留守單的日期，可改判回復） */
export function plannedCancellations(
  stay: WeeklyScheduleEntry,
  sources: readonly WeeklyScheduleEntry[],
): { source: WeeklyScheduleEntry; next: Record<YMD, string> }[] {
  const conflicts = (stay.staybehindConflicts ?? []).filter((c) => c.sourceKind === 'SCHEDULE');
  const decisions = stay.staybehindConflictDecisions ?? {};
  const out: { source: WeeklyScheduleEntry; next: Record<YMD, string> }[] = [];
  for (const sid of new Set(conflicts.map((c) => c.sourceId))) {
    const source = sources.find((s) => s.id === sid && s.mode === 'LEAVE' && s.personId === stay.personId);
    if (!source) continue;
    const prev = source.staybehindCancelledDates ?? {};
    const next: Record<YMD, string> = {};
    for (const [d, by] of Object.entries(prev)) if (by !== stay.id) next[d] = by;
    for (const c of conflicts) if (c.sourceId === sid && decisions[c.date] === 'CONVERT_TO_STAY') next[c.date] = stay.id;
    const same = Object.keys(next).length === Object.keys(prev).length && Object.entries(next).every(([d, by]) => prev[d] === by);
    if (!same) out.push({ source, next });
  }
  return out;
}

/**
 * 連長核定留守、把排休日「改為留守」時（僅連長可決定）：
 * 1. 原排休記下被取消日期 → 這些日期不再算休假
 * 2. 已核定者重算正式假單：被取消日期原本扣的假退回存摺（整段都取消則假單作廢）
 * 3. 整段休假都被取消：公開行事曆標示取消、點名簿同步改為取消（已送出之點名回報不動）；改判保留時恢復
 */
export function applyStaybehindCancellations(
  b: WriteBatch,
  db: Firestore,
  opts: {
    stay: WeeklyScheduleEntry;
    sources: readonly WeeklyScheduleEntry[];
    existingRecords: readonly LeaveRecord[];
    person: Personnel | null;
    syncFor: (syncId: string) => RollcallLeaveSyncDoc | null;
    actorUid: string;
    nowIso: string;
  },
): number {
  const plans = plannedCancellations(opts.stay, opts.sources);
  for (const { source, next } of plans) {
    const empty = Object.keys(next).length === 0;
    const updated: WeeklyScheduleEntry = { ...source, staybehindCancelledDates: empty ? undefined : next, revision: source.revision + 1 };
    b.update(doc(db, C.weeklySchedules, source.id), {
      staybehindCancelledDates: empty ? deleteField() : next,
      revision: updated.revision,
      updatedBy: opts.actorUid,
      updatedAt: serverTimestamp(),
    });
    if (source.status !== 'APPROVED') continue;
    writeScheduleLeaveRecords(b, db, updated, opts.existingRecords, opts.actorUid);
    const allGone = allocateScheduleToDays(updated).length === 0; // 整段休假都被改為留守
    b.set(doc(db, C.publicCalendar, source.id), {
      ...toPublicCalendarEntry(updated, source.publishedAt ?? opts.nowIso, allGone ? 'CANCELLED' : 'PUBLISHED'),
      updatedBy: opts.actorUid,
      updatedAt: serverTimestamp(),
    });
    const syncId = `WS_${source.id}`;
    const existingSync = opts.syncFor(syncId);
    if (existingSync && opts.person?.rollcallPersonId && (allGone || existingSync.state === 'CANCELLED')) {
      const decision = decideSync(
        {
          id: syncId, personId: source.personId, year: source.year, leaveType: 'COMFORT',
          startAt: source.startAt ?? existingSync.startAt, endAt: source.endAt ?? existingSync.endAt,
          days: allGone ? 0 : source.scheduledDays, status: allGone ? 'CANCELLED' : 'APPROVED', revision: updated.revision,
        },
        opts.person.rollcallPersonId, existingSync, opts.nowIso,
      );
      if (decision.action === 'UPSERT' && decision.doc) {
        assertSyncDocSafe(decision.doc as unknown as Record<string, unknown>);
        b.set(doc(db, C.rollcallSync, syncId), decision.doc);
      }
    }
  }
  return plans.length;
}

/** 舊資料補做：連長先前已「改為留守」但當時尚未退回扣假者，由連長一鍵補退回 */
export async function resyncStaybehindCancellations(
  db: Firestore,
  opts: Omit<Parameters<typeof applyStaybehindCancellations>[2], 'nowIso'>,
): Promise<number> {
  const b = writeBatch(db);
  const n = applyStaybehindCancellations(b, db, { ...opts, nowIso: nowIsoTaipei() });
  if (n > 0) await b.commit();
  return n;
}
