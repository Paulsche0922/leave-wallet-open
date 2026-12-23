import { genderLeaveIssue } from '../utils/genderLeaveRules';
import { collection, doc, getDocFromServer, getDocsFromServer, query, where, type Firestore } from 'firebase/firestore';
import type {
  HistoryEntry, LeaveRecord, LeaveRequest, OpeningBalance, Personnel,
  PersonSeniorityRecord, WeeklyScheduleEntry,
} from '../types/models';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../utils/effectiveProfileResolver';
import { walletIssue } from '../utils/savingsOrderEngine';
import type { AdvanceOffset } from '../utils/advanceOffsetEngine';
import { buildWalletYear } from '../utils/walletEngine';
import { C } from './collections';
import { ruleMapFromDocs } from '../constants/leaveRulesHelp';
import { fetchHonorGrantsFromServer } from './honorGrantService';

import { pendingDemand, requestDemand, scheduleDemand, type WalletDemand } from '../utils/walletDemand';
import { usesFragmentPool } from '../constants/leaveTypes';
const NON_DRAFT = ['AWAITING_REPORT', 'PENDING_HR', 'REJECTED_BY_HR', 'PENDING_COMMANDER', 'APPROVED'];

export interface WalletVerifyTarget {
  person: Personnel;
  year: number;
  allocations: readonly WalletDemand[];
  /** 正在送出／審核的單（排表 id 或請假單 id），從「其他待審單」中排除 */
  excludeScheduleId?: string;
  excludeRequestIds?: readonly string[];
}

/**
 * 存摺最後核對（送出回報、初審、核准前一律呼叫）：
 * 不用畫面上的快取，直接向伺服器重抓此人的期初、歷史、正式假單、排表、請假單、留停受訓與規則，
 * 重算存摺後，把本張與此人其他待審單合計，檢查「額度超用」與「先用完慰假、補假、榮譽假」。
 * 資料庫規則算不了存摺餘額，所以由每一關在寫入前用伺服器最新資料把關。
 */
export async function verifyWalletFromServer(db: Firestore, t: WalletVerifyTarget): Promise<string | null> {
  if (t.allocations.length === 0) return null;
  const gender = resolveEffectiveProfile(t.person).gender;
  for (const a of t.allocations) {
    const g = genderLeaveIssue(gender, a.leaveType);
    if (g) return g;
  }
  const pid = t.person.personId;
  const byPerson = (c: string) => getDocsFromServer(query(collection(db, c), where('personId', '==', pid)));
  const [hist, recs, opens, scheds, reqs, absence, rulesSnap] = await Promise.all([
    byPerson(C.history), byPerson(C.leaveRecords), byPerson(C.opening),
    getDocsFromServer(query(collection(db, C.weeklySchedules), where('personId', '==', pid), where('status', 'in', NON_DRAFT))),
    byPerson(C.leaveRequests),
    getDocFromServer(doc(db, C.absenceRecords, pid)),
    getDocsFromServer(collection(db, C.ruleStatus)),
  ]);
  const honorGrants = await fetchHonorGrantsFromServer(db, pid).catch(() => []);
  const advanceOffsets = (await byPerson(C.advanceOffsets).catch(() => null))?.docs.map((d) => d.data() as AdvanceOffset) ?? [];
  const history = hist.docs.map((d) => ({ id: d.id, ...d.data() }) as HistoryEntry);
  const records = recs.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRecord);
  const schedules = scheds.docs.map((d) => ({ id: d.id, ...d.data() }) as WeeklyScheduleEntry);
  const requests = reqs.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest);
  const op = opens.docs.map((d) => d.data() as OpeningBalance).find((o) => o.year === t.year) ?? null;
  const rules = ruleMapFromDocs(rulesSnap.docs);
  const seniorityRecord = absence.exists() ? ({ personId: pid, ...absence.data() } as unknown as PersonSeniorityRecord) : null;

  const w = buildWalletYear({
    honorGrants, advanceOffsets, personId: pid, year: t.year, history, records, schedules,
    opening: op ? resolveEffectiveOpening(op) : null, isIndigenous: resolveEffectiveProfile(t.person).isIndigenous, rules,
    returnResetDate: t.person.returnResetDate ?? null, person: t.person, seniorityRecord,
  });
  const others = pendingDemand(pid, t.year, schedules, requests, t.excludeScheduleId, t.excludeRequestIds);
  const all = [...t.allocations, ...others];
  const types = [...new Set(all.map(a => a.leaveType))].filter(lt => lt !== 'ADVANCE' && usesFragmentPool(lt));
  if (types.length) {
    // 已核准、尚未月結的零碎時數也要預留額度（已入帳的半日已反映在存摺餘額）
    const settlements = (await byPerson(C.fractionalSettlements)).docs.map(d => d.data());
    for (const lt of types) {
      const settled = settlements.filter(d => d.year === t.year && d.leaveType === lt).sort((a,b) => a.yearMonth.localeCompare(b.yearMonth));
      const hours = records.filter(r => r.status === 'APPROVED' && r.year === t.year && r.leaveType === lt && (r.fractionalHours ?? 0) > 0
        && (!t.person.returnResetDate || r.startAt.slice(0,10) >= t.person.returnResetDate))
        .reduce((n,r) => n + (r.fractionalHours ?? 0), 0);
      const held = Math.max(0, hours + (settled[0]?.carryInHours ?? 0) - settled.reduce((n,d) => n + d.settledDays * 8, 0));
      if (held) all.push({ leaveType: lt, days: 0, fractionalHours: held });
    }
  }
  return walletIssue(all, (lt) => w.rows.find((r) => r.leaveType === lt)?.remaining ?? null);
}

/** 核對不過就丟出錯誤（畫面顯示紅字），不寫入 */
export async function assertWalletOk(db: Firestore, t: WalletVerifyTarget, who = ''): Promise<void> {
  const issue = await verifyWalletFromServer(db, t);
  if (issue) throw new Error(`存摺最後核對沒通過${who ? `（${who}）` : ''}：${issue}`);
}

/** 排表送出／審核前核對（含扣 0.5 日恢復提早假，比照先用完慰假、補假、榮譽假） */
export function verifySchedule(db: Firestore, s: WeeklyScheduleEntry, person: Personnel | null | undefined): Promise<void> {
  if (!person) throw new Error('尚未取得人員資料，無法核對存摺');
  return assertWalletOk(db, { person, year: s.year, allocations: scheduleDemand(s), excludeScheduleId: s.id }, s.personDisplayName);
}

/** 請假單審核前核對（同人同年度其他待審單一起算） */
export function verifyRequest(db: Firestore, r: LeaveRequest, person: Personnel | null | undefined, overrideToAdvance = false): Promise<void> {
  if (!person) throw new Error('尚未取得人員資料，無法核對存摺');
  return assertWalletOk(db, { person, year: r.year, allocations: requestDemand(r, overrideToAdvance), excludeRequestIds: [r.id] }, r.personDisplayName);
}
