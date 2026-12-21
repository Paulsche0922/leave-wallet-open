import { doc, serverTimestamp, type Firestore, type WriteBatch } from 'firebase/firestore';
import { C } from './collections';
import type { LeaveRecord, WeeklyScheduleEntry } from '../types/models';
import { allocateScheduleToDays } from '../utils/dailyLeaveAllocator';

/**
 * 依排休逐日歸屬按 (年度, 假別) 產生或更新正式假單 lw_leave_records；
 * 不再需要之舊假單（例如被連長改為留守而整筆退回）改為 CANCELLED，扣假即退回存摺。
 */
export function writeScheduleLeaveRecords(
  b: WriteBatch,
  db: Firestore,
  entry: WeeklyScheduleEntry,
  existingRecords: readonly LeaveRecord[],
  actorUid: string,
): void {
  // 依逐日歸屬按 (年度, 假別) 產生或更新正式假單 lw_leave_records（跨年排假自動拆分至各該年度，不整筆算在首日）
  const desiredIds = new Set<string>();
  const prevById = new Map(existingRecords.filter((r) => r.sourceScheduleId === entry.id).map((r) => [r.id, r]));

  if (entry.mode === 'LEAVE' && entry.startAt && entry.endAt) {
    const daily = allocateScheduleToDays(entry).filter(
      (it): it is typeof it & { tag: Exclude<typeof it.tag, 'REGULAR' | 'UNREPORTED'> } =>
        it.tag !== 'REGULAR' && it.tag !== 'UNREPORTED',
    );
    const grouped = new Map<string, {
      year: number;
      leaveType: LeaveRecord['leaveType'];
      days: number;
      minDate: string;
      maxDate: string;
      ritualNoticeYear: number | null;
      ritualRelation: LeaveRecord['ritualRelation'];
      ritualTribe: string | null;
      ritualName: string | null;
    }>();
    for (const it of daily) {
      // 跨年度歲時祭儀假：依《國軍軍官士官士兵休請假作業規定》第五點（四），額度歸屬依「公告年度」為準；startAt/endAt 仍保留實際休假日期
      const y = it.tag === 'INDIGENOUS' && it.ritualMeta?.noticeYear
        ? it.ritualMeta.noticeYear
        : Number(it.date.slice(0, 4));
      const key = `${y}_${it.tag}`;
      const cur = grouped.get(key);
      if (cur) {
        cur.days = Math.round((cur.days + it.days) * 2) / 2;
        if (it.date < cur.minDate) cur.minDate = it.date;
        if (it.date > cur.maxDate) cur.maxDate = it.date;
      } else {
        grouped.set(key, {
          year: y,
          leaveType: it.tag,
          days: it.days,
          minDate: it.date,
          maxDate: it.date,
          ritualNoticeYear: it.tag === 'INDIGENOUS' ? y : null,
          ritualRelation: it.ritualMeta?.relation ?? null,
          ritualTribe: it.ritualMeta?.tribe ?? null,
          ritualName: it.ritualMeta?.name ?? null,
        });
      }
    }

    for (const [key, g] of grouped.entries()) {
      const rid = `WSR_${entry.id}_${key}`;
      desiredIds.add(rid);
      const prev = prevById.get(rid);
      b.set(doc(db, C.leaveRecords, rid), {
        personId: entry.personId,
        year: g.year,
        leaveType: g.leaveType,
        startAt: `${g.minDate}T00:00:00+08:00`,
        endAt: `${g.maxDate}T23:59:59+08:00`,
        days: g.days,
        status: 'APPROVED',
        revision: (prev?.revision ?? 0) + 1,
        sourceScheduleId: entry.id,
        ritualNoticeYear: g.ritualNoticeYear,
        ritualRelation: g.ritualRelation,
        ritualTribe: g.ritualTribe,
        ritualName: g.ritualName,
        updatedBy: actorUid,
        updatedAt: serverTimestamp(),
      });
    }
  }

  for (const [oldId, oldRec] of prevById.entries()) {
    if (!desiredIds.has(oldId) && oldRec.status === 'APPROVED') {
      b.update(doc(db, C.leaveRecords, oldId), {
        status: 'CANCELLED',
        revision: oldRec.revision + 1,
        updatedBy: actorUid,
        updatedAt: serverTimestamp(),
      });
    }
  }
}
