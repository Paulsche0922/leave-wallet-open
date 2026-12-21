import { collection, deleteDoc, doc, serverTimestamp, setDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { C } from './collections';
import type {
  AccountRole, LeaveRecord, ManningRulesConfig, Personnel, Punishment, UnitTask, WeeklyScheduleEntry, YMD,
} from '../types/models';
import { resolveEffectiveProfile } from '../utils/effectiveProfileResolver';
import { isRegularHolidayYmd } from '../utils/nationalHolidays';
import { summarizePunishments } from '../utils/punishmentEngine';
import { computeResidenceWindow, resolveDepartIdentity } from '../utils/residenceTimeEngine';
import { daysBetween, isValidYmd, nowIsoTaipei, startOfWeekMonday } from '../utils/taipeiTime';
import { expandDates } from '../utils/weeklyScheduleEngine';
import { assertScheduleNotRestOnly } from '../utils/leaveDateGuard';
import { commitGroupsInChunks, type BatchReport, type WriteGroup } from './firestoreBatchWriter';
import { finalApproveWeeklySchedule, scheduleSyncId } from './leaveApprovalService';
import { emitActivityNotice, fmtRangeMd } from './activityNoticeService';
import type { RollcallLeaveSyncDoc } from './rollcallSyncContract';
import { assertSyncDocSafe, decideSync } from './rollcallSyncContract';
import { weeklyScheduleDocData } from './weeklyScheduleService';

/** 假參將月表排表草稿整批送呈連長核定（DRAFT → PENDING_COMMANDER，一般使用者仍看不到） */
export async function submitCalendarDraftsToCommander(
  db: Firestore,
  drafts: readonly WeeklyScheduleEntry[],
  actorUid: string,
): Promise<BatchReport> {
  drafts.forEach(assertScheduleNotRestOnly);
  const groups: WriteGroup[] = drafts.map((d) => {
    const next: WeeklyScheduleEntry = {
      ...d,
      status: 'PENDING_COMMANDER',
      reviewedByHrUid: actorUid,
      rejectionReason: null,
      revision: d.revision + 1,
    };
    return {
      key: d.id,
      ops: [{ type: 'set', ref: doc(db, C.weeklySchedules, d.id), data: weeklyScheduleDocData(next, actorUid) }],
    };
  });
  return commitGroupsInChunks(db, groups);
}

/** 假參於呈報連長前移除未送審之草稿區塊項目（僅限 status === 'DRAFT'） */
export async function deleteCalendarDraftEntries(
  db: Firestore,
  drafts: readonly WeeklyScheduleEntry[],
): Promise<BatchReport> {
  if (drafts.some(d => d.rejectionReason || d.publishedAt)) {
    throw Error('這批含退回或曾公告的單據，請由連長在「簽核 → 已處理」逐張核對後清除。');
  }
  const groups: WriteGroup[] = drafts
    .filter((d) => d.status === 'DRAFT')
    .map((d) => ({
      key: d.id,
      ops: [{ type: 'delete', ref: doc(db, C.weeklySchedules, d.id) }],
    }));
  return commitGroupsInChunks(db, groups);
}

export interface MicroAdjustInput {
  entry: WeeklyScheduleEntry;
  person: Personnel | null;
  punishments: readonly Punishment[];
  leaveStartDate: YMD | null;
  leaveEndDate: YMD | null;
  plusHalfDay: boolean;
  batchLabel: string;
  staybehindReason: string;
  actor: { uid: string; role: AccountRole };
  commanderDelegating: boolean;
  approveAndPublish: boolean;
  existingRecords: readonly LeaveRecord[];
  existingSync: RollcallLeaveSyncDoc | null;
  today: YMD;
}

/** 連長於核定前（或核定同時）微調排假日期、+0.5 日、梯次或留守原因，並可一鍵「核定並公告」 */
export async function microAdjustSchedule(
  db: Firestore,
  input: MicroAdjustInput,
): Promise<WeeklyScheduleEntry> {
  const { entry } = input;
  let adjusted: WeeklyScheduleEntry;

  if (entry.mode === 'STAYBEHIND') {
    const reason = input.staybehindReason.trim();
    if (!reason) throw new Error('留守原因不可為空白');
    adjusted = {
      ...entry,
      batchLabel: input.batchLabel.trim() || entry.batchLabel || '假日留守',
      staybehindReason: reason,
      revision: entry.revision + 1,
    };
  } else {
    if (!input.leaveStartDate || !input.leaveEndDate || !isValidYmd(input.leaveStartDate) || !isValidYmd(input.leaveEndDate)) {
      throw new Error('微調之起訖日期格式錯誤');
    }
    if (daysBetween(input.leaveStartDate, input.leaveEndDate) < 0) throw new Error('迄日不可早於起日');
    const dates = expandDates(input.leaveStartDate, input.leaveEndDate);
    const scheduledDays = dates.length + (input.plusHalfDay ? 0.5 : 0) + (entry.headHalfDay ? 0.5 : 0);
    const regularHolidayDays = Math.min(scheduledDays, dates.filter((d) => isRegularHolidayYmd(d)).length);
    const nonRegularDays = Math.max(0, Math.round((scheduledDays - regularHolidayDays) * 2) / 2);

    const eff = input.person ? resolveEffectiveProfile(input.person) : null;
    const pun = summarizePunishments(input.punishments, input.today);
    const cancelEarly = input.person ? pun.remainingCancelEarlyLeaveCount > 0 : entry.cancelEarlyLeaveApplied;
    const win = computeResidenceWindow({
      leaveStartDate: input.leaveStartDate,
      leaveEndDate: input.leaveEndDate,
      scheduledDays, headHalfDay: entry.headHalfDay,
      residenceZone: eff?.residenceZone ?? 'LOCAL_COUNTY',
      departIdentity: eff ? resolveDepartIdentity(eff) : null,
      cancelEarlyLeaveApplied: cancelEarly,
      restoredEarlyLeave: entry.restoreEarlyLeave !== null,
    });

    adjusted = {
      ...entry,
      weekStart: startOfWeekMonday(input.leaveStartDate),
      year: Number(input.leaveStartDate.slice(0, 4)),
      batchLabel: input.batchLabel.trim() || entry.batchLabel || '第一梯',
      leaveStartDate: input.leaveStartDate,
      leaveEndDate: input.leaveEndDate,
      scheduledDays,
      regularHolidayDays,
      nonRegularDays,
      cancelEarlyLeaveApplied: cancelEarly,
      startAt: win.startAt,
      endAt: win.endAt,
      revision: entry.revision + 1,
    };
  }

  if (input.approveAndPublish) {
    await finalApproveWeeklySchedule(db, {
      entry: { ...adjusted, revision: entry.revision },
      actor: input.actor,
      commanderDelegating: input.commanderDelegating,
      directOverride: input.actor.role === 'commander',
      person: input.person,
      existingRecords: input.existingRecords,
      existingPunishments: input.punishments,
      existingSync: input.existingSync,
    });
    return { ...adjusted, status: 'APPROVED' };
  }

  assertScheduleNotRestOnly(adjusted);
  const b = writeBatch(db);
  b.set(doc(db, C.weeklySchedules, entry.id), weeklyScheduleDocData(adjusted, input.actor.uid));
  await b.commit();
  await emitActivityNotice(db, {
    personId: adjusted.personId, personDisplayName: adjusted.personDisplayName, category: 'CHANGE',
    title: `${adjusted.mode === 'STAYBEHIND' ? '留守單' : '排休單'}已由幹部微調 ${fmtRangeMd(adjusted.leaveStartDate, adjusted.leaveEndDate)}`,
    detail: adjusted.mode === 'STAYBEHIND' ? `留守原因：${adjusted.staybehindReason}` : `梯次：${adjusted.batchLabel || '未標梯'}`,
    actorUid: input.actor.uid,
  });
  return adjusted;
}

/** 新增或更新公開任務行事曆項目（全連月表／週表可見，嚴禁機敏番號與駐地） */
export async function upsertUnitTask(
  db: Firestore,
  task: Omit<UnitTask, 'id'> & { id?: string },
  actorUid: string,
): Promise<string> {
  if (!task.title.trim()) throw new Error('請填寫公開任務名稱');
  if (!isValidYmd(task.startDate) || !isValidYmd(task.endDate) || task.startDate > task.endDate) {
    throw new Error('公開任務起訖日期格式錯誤或迄日早於起日');
  }
  const ref = task.id ? doc(db, C.unitTasks, task.id) : doc(collection(db, C.unitTasks));
  await setDoc(ref, {
    title: task.title.trim(),
    category: task.category,
    startDate: task.startDate,
    endDate: task.endDate,
    note: task.note.trim(),
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  return ref.id;
}

export async function removeUnitTask(db: Firestore, taskId: string): Promise<void> {
  await deleteDoc(doc(db, C.unitTasks, taskId));
}

export async function saveManningRules(db: Firestore, rules: ManningRulesConfig, actorUid: string): Promise<void> {
  await setDoc(doc(db, C.system, 'manning_rules'), {
    minTotalRatioPercent: Math.max(0, Math.min(100, Math.round(rules.minTotalRatioPercent))),
    minOfficer: Math.max(0, Math.round(rules.minOfficer)),
    minNco: Math.max(0, Math.round(rules.minNco)),
    minEnlisted: Math.max(0, Math.round(rules.minEnlisted)),
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
}

/** 連長（或授權代理管理者）核給當晚外散／外宿（同步值星看板與點名簿） */
export async function approveNightOutSlot(
  db: Firestore,
  opts: {
    person: Personnel;
    kind: 'NIGHT_PASS' | 'NIGHT_STAY';
    date: YMD;
    actorUid: string;
    existingSync?: RollcallLeaveSyncDoc | null;
  },
): Promise<string> {
  const startAt = `${opts.date}T18:00:00+08:00`;
  const endAt = opts.kind === 'NIGHT_PASS'
    ? `${opts.date}T23:59:59+08:00`
    : `${expandDates(opts.date, opts.date)[0]}T23:59:59+08:00`;
  const id = `NO_${opts.date.replaceAll('-', '')}_${opts.person.personId}`;
  const rec: LeaveRecord = {
    id,
    personId: opts.person.personId,
    year: Number(opts.date.slice(0, 4)),
    leaveType: opts.kind,
    startAt,
    endAt,
    days: 0,
    status: 'APPROVED',
    revision: 1,
    sourceScheduleId: null,
    ritualNoticeYear: null,
    ritualRelation: null,
    ritualTribe: null,
    ritualName: null,
  };
  const b = writeBatch(db);
  b.set(doc(db, C.leaveRecords, id), {
    ...rec,
    updatedBy: opts.actorUid,
    updatedAt: serverTimestamp(),
  });
  if (opts.person.employmentStatus === 'ACTIVE' && opts.person.rollcallPersonId) {
    const syncId = scheduleSyncId(id);
    const dec = decideSync({ ...rec, id: syncId }, opts.person.rollcallPersonId, opts.existingSync ?? null, nowIsoTaipei());
    if (dec.action === 'UPSERT' && dec.doc) {
      assertSyncDocSafe(dec.doc as unknown as Record<string, unknown>);
      b.set(doc(db, C.rollcallSync, syncId), dec.doc);
    }
  }
  await b.commit();
  return id;
}
