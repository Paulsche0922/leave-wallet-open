#!/usr/bin/env node
// 本機模擬器種子資料（全部為假資料，受 assertEmulatorOnlyEnvironment 保護，絕不可寫入正式資料庫）。
// 用法：npm run seed（需先 npm run emulators）
import { Timestamp } from 'firebase-admin/firestore';
import { assertEmulatorOnlyEnvironment, connectEmulator, emulatorFetch, PROJECT_ID } from './emulator-admin.mjs';

assertEmulatorOnlyEnvironment(PROJECT_ID);

export const DEMO_PASSWORD = 'LeaveDemo#2027';
const { db, auth } = connectEmulator();
const now = Timestamp.now();

await emulatorFetch(`/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`);
await emulatorFetch(`/emulator/v1/projects/${PROJECT_ID}/accounts`);

const taipeiToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const taipeiTomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 86_400_000));
const curYear = Number(taipeiToday.slice(0, 4));
const soonDischarge = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + 45 * 86_400_000));

const P = (name, rank, tier, dept, extra = {}) => ({
  name, rank, rankTier: tier, serviceType: 'VOLUNTEER', department: dept, gender: 'MALE', isIndigenous: false,
  indigenousTribe: null, residenceZone: 'LOCAL_COUNTY', expectedDischargeDate: `${curYear + 3}-06-30`, commissionDate: null, nightOutTier: 'PASS_ONLY', ...extra,
});

const people = [
  { key: 'cmd', pid: 'p-cmd', phone: '0911000001', role: 'commander', rc: 'rc-cmd-001', profile: P('林志遠', '上尉', 'OFFICER', '連部', { commissionDate: '2019-07-01' }) },
  { key: 'mgr', pid: 'p-mgr', phone: '0911000002', role: 'manager', rc: 'rc-mgr-002', profile: P('陳柏翰', '中尉', 'OFFICER', '連部', { commissionDate: '2021-07-01' }) },
  { key: 'sub', pid: 'p-sub', phone: '0911000003', role: 'sub_manager', rc: 'rc-sub-003', profile: P('張國強', '一等士官長', 'NCO', '連部', { residenceZone: 'NEARBY_COUNTY', commissionDate: '2011-07-01', nightOutTier: 'STAY_ELIGIBLE' }) },
  { key: 'hr', pid: 'p-hr', phone: '0911000004', role: 'hr', rc: 'rc-hr-004', profile: P('黃怡君', '中士', 'NCO', '連部', { gender: 'FEMALE', commissionDate: '2020-05-01' }) },
  { key: 'm5', pid: 'p-m5', phone: '0911000005', role: 'member', rc: 'rc-mem-005', profile: P('王小明', '上兵', 'ENLISTED', '一排', { isIndigenous: true, indigenousTribe: '阿美族', parentTribe: '排灣族', spouseTribe: '卑南族', nightOutTier: 'STAY_ELIGIBLE', commissionDate: '2023-07-01' }) },
  { key: 'm6', pid: 'p-m6', phone: '0911000006', role: 'member', rc: 'rc-mem-006', profile: P('李大華', '一兵', 'ENLISTED', '二排', { expectedDischargeDate: soonDischarge, serviceType: 'CONSCRIPT' }) },
  { key: 'm7', pid: 'p-m7', phone: '0911000007', role: 'member', rc: 'rc-mem-007', profile: P('吳建宏', '下士', 'NCO', '三排', { residenceZone: 'FAR_COUNTY', commissionDate: '2022-09-01' }) },
  { key: 'm8', pid: 'p-m8', phone: '0911000008', role: 'member', rc: null, approval: 'PENDING', mode: 'INVITE_SELF',
    profile: P('鄭雅文', '上兵', 'ENLISTED', '一排', { gender: 'FEMALE', isIndigenous: true, indigenousTribe: '太魯閣族', residenceZone: 'FAR_COUNTY', nightOutTier: 'STAY_ELIGIBLE', commissionDate: '2024-03-01' }) },
  { key: 'm9', pid: 'p-m9', phone: '0911000009', role: 'member', rc: 'rc-old-009', status: 'ARCHIVED_TRANSFERRED', disabled: true, profile: P('周啟明', '上兵', 'ENLISTED', '二排') },
  { key: 'new', pid: 'p-new', phone: '0911000010', role: null, rc: null, approval: 'PENDING', mode: 'HR_PROXY', profile: P('測試新兵', '二兵', 'ENLISTED', '三排', { serviceType: 'CONSCRIPT', expectedDischargeDate: `${curYear + 1}-10-31` }) },
];

const uids = {};
for (const p of people) {
  const approved = (p.approval ?? 'APPROVED') === 'APPROVED';
  let uid = null;
  if (p.role) {
    const u = await auth.createUser({ email: `${p.phone}@leave-wallet.invalid`, password: DEMO_PASSWORD, disabled: false });
    uid = u.uid;
    uids[p.key] = uid;
    await db.doc(`lw_accounts/${uid}`).set({ personId: p.pid, role: p.role, phone: p.phone, activationCode: 'SEEDED', disabled: p.disabled ?? false, createdAt: now });
  }
  await db.doc(`lw_personnel/${p.pid}`).set({
    personId: p.pid, rollcallPersonId: p.rc, phone: p.phone, employmentStatus: p.status ?? 'ACTIVE',
    submittedProfile: p.profile, approvedProfile: approved ? p.profile : null, approvalStatus: approved ? 'APPROVED' : 'PENDING',
    createdByMode: p.mode ?? 'SEED', createdBy: 'seed', accountUid: uid, mustRefillBalancesOnReturn: false,
    createdAt: now, updatedAt: now, updatedBy: 'seed',
  });
  await db.doc(`lw_public_roster/${p.pid}`).set({
    personId: p.pid,
    personDisplayName: `${p.profile.rank} ${p.profile.name}`,
    department: p.profile.department,
    rankTier: p.profile.rankTier,
    employmentStatus: p.status ?? 'ACTIVE',
    isApproved: approved,
    updatedBy: 'seed',
    updatedAt: now,
  });
}

// ── 慰假計算機：前一年不在職受訓種子紀錄（吳建宏前一年 3～4 月受專長訓 2 個完整月 → 在職 10/12 個月）──
await db.doc('lw_absence_records/p-m7').set({
  personId: 'p-m7',
  priorSegments: [],
  absencePeriods: [{
    id: 'seed-train-m7',
    kind: 'TRAINING',
    startDate: `${curYear - 1}-03-01`,
    endDate: `${curYear - 1}-04-30`,
    returnDate: null,
    note: '專長進階班受訓',
  }],
  updatedBy: uids.cmd,
  updatedAt: now,
});

// ── 2025／2026 歷史補登（休假只計日數、不計次數：年度日數合計 ＋ 有起訖日期的明細）──
const hist = (pid, year, type, kind, days, start = null, end = null, note = '') => {
  const id = kind === 'SUMMARY' ? `S_${pid}_${year}_${type}` : `D_${pid}_${type}_${start}_${end}`;
  return db.doc(`lw_leave_history/${id}`).set({ personId: pid, year, leaveType: type, kind, days, startDate: start, endDate: end, note, source: 'IMPORT', createdBy: 'seed', createdAt: now });
};
await hist('p-m5', 2025, 'COMFORT', 'SUMMARY', 7, null, null, '2025 紙本年度日數合計');
await hist('p-m5', 2026, 'COMFORT', 'SUMMARY', 10, null, null, '2026 紙本年度日數合計');
await hist('p-m5', 2026, 'PERSONAL', 'SUMMARY', 2, null, null, '2026 事假年度合計');
await hist('p-m5', 2026, 'COMPENSATORY', 'DETAIL', 3, '2026-01-30', '2026-02-01', '跨月請 3 天記 3 日（1月2日＋2月1日）');
await hist('p-m5', 2026, 'COMPENSATORY', 'DETAIL', 1.5, '2026-08-14', '2026-08-15', '8月補假明細');
await hist('p-m6', 2026, 'COMFORT', 'SUMMARY', 14, null, null, '紙本年度日數合計');
await hist('p-m7', 2025, 'COMFORT', 'SUMMARY', 7, null, null, '2025 年也可補登');

// ── 跨年結轉與各年度期初額度（分開存放；提案確認後才寫入下一年期初）──
const carry = (pid, fromYear, proposed, status) => db.doc(`lw_carryovers/${pid}_${fromYear}`).set({
  personId: pid, fromYear, toYear: fromYear + 1, proposed, basis: '紙本假卡核對', status, proposedBy: uids.hr, confirmedBy: status === 'CONFIRMED' ? uids.cmd : null, updatedAt: now,
});
const opening = (pid, year, comfortQuota, status, carryIn = { compensatory: 0, honor: 0, advanceDebt: 0 }, src = null) =>
  db.doc(`lw_opening_balances/${pid}_${year}`).set({ personId: pid, year, comfortQuota, carryIn, carryInSource: src, status, updatedBy: 'seed', updatedAt: now });

// 王小明 2026 期初已核定（慰假 14 日、攜入補假 6 日、榮譽假 1 日），呈現各假別「期初／已用／剩餘日數」
await opening('p-m5', 2026, 14, 'APPROVED', { compensatory: 6, honor: 1, advanceDebt: 0 }, 'TRANSFER_IN');
// 李大華於台灣當年已有欠預假 1.5 日，確保當年檢視即觸發退伍欠假紅燈警告
await opening('p-m6', curYear, 14, 'APPROVED', { compensatory: 0, honor: 0, advanceDebt: 1.5 }, 'TRANSFER_IN');

await carry('p-m5', 2026, { compensatory: 2, honor: 1, advanceDebt: 0 }, 'CONFIRMED');
await opening('p-m5', 2027, 14, 'APPROVED', { compensatory: 2, honor: 1, advanceDebt: 0 }, 'CARRYOVER_CONFIRMED');
await carry('p-m6', 2026, { compensatory: 0, honor: 0, advanceDebt: 1.5 }, 'CONFIRMED');
await opening('p-m6', 2027, 7, 'APPROVED', { compensatory: 0, honor: 0, advanceDebt: 1.5 }, 'CARRYOVER_CONFIRMED');
await carry('p-m7', 2026, { compensatory: 3, honor: 0, advanceDebt: 0 }, 'PROPOSED');
await opening('p-m7', 2027, 21, 'PENDING');
for (const pid of ['p-cmd', 'p-mgr', 'p-sub', 'p-hr']) await opening(pid, curYear, 14, 'APPROVED');
await opening('p-m8', curYear, 7, 'PENDING');

// ── 正式假單（測試資料；送審流程 Phase 2/3）──
const rec = (id, pid, year, type, startAt, endAt, days, status) =>
  db.doc(`lw_leave_records/${id}`).set({ personId: pid, year, leaveType: type, startAt, endAt, days, status, revision: 1 });
await rec('L-m5-1', 'p-m5', 2027, 'COMFORT', '2027-01-08T16:00:00+08:00', '2027-01-11T07:30:00+08:00', 2, 'APPROVED');
await rec('L-m5-2', 'p-m5', 2027, 'COMFORT', '2027-01-22T16:00:00+08:00', '2027-01-25T07:30:00+08:00', 1, 'PENDING');
await rec('L-m5-3', 'p-m5', 2027, 'NIGHT_STAY', '2027-01-13T17:30:00+08:00', '2027-01-14T07:30:00+08:00', 0, 'APPROVED');
await rec('NO-today-m5', 'p-m5', curYear, 'NIGHT_STAY', `${taipeiToday}T18:00:00+08:00`, `${taipeiTomorrow}T07:30:00+08:00`, 0, 'APPROVED');
await rec('NO-today-sub', 'p-sub', curYear, 'NIGHT_PASS', `${taipeiToday}T18:00:00+08:00`, `${taipeiToday}T23:59:59+08:00`, 0, 'APPROVED');
await db.doc('rollcall_leave_sync/NO-today-m5').set({
  schemaVersion: 1, syncId: 'NO-today-m5', rollcallPersonId: 'rc-mem-005', walletPersonId: 'p-m5',
  rollcallStatus: 'NIGHT_STAY', startAt: `${taipeiToday}T18:00:00+08:00`, endAt: `${taipeiTomorrow}T07:30:00+08:00`,
  state: 'ACTIVE', revision: 1, notice: null, advisoryOnly: true,
});
await db.doc('rollcall_leave_sync/NO-today-sub').set({
  schemaVersion: 1, syncId: 'NO-today-sub', rollcallPersonId: 'rc-sub-003', walletPersonId: 'p-sub',
  rollcallStatus: 'NIGHT_PASS', startAt: `${taipeiToday}T18:00:00+08:00`, endAt: `${taipeiToday}T23:59:59+08:00`,
  state: 'ACTIVE', revision: 1, notice: null, advisoryOnly: true,
});

// ── 三級處分 ──
const pun = (id, data) => db.doc(`lw_punishments/${id}`).set({
  endDate: null, count: null, remainingCount: null, days: null, executedDays: 0, liftReason: null, issuedBy: uids.cmd, issuedAt: now, liftedBy: null, liftedAt: null, ...data,
});
await pun('pun-m6-ban', { personId: 'p-m6', type: 'BAN_NIGHTOUT', status: 'ACTIVE', reason: '晚點名遲到', startDate: taipeiToday, days: 30, endDate: soonDischarge });
await pun('pun-m6-conf', { personId: 'p-m6', type: 'CONFINEMENT', status: 'ACTIVE', reason: '違反營區管理規定', startDate: taipeiToday, days: 7 });
await pun('pun-m7-cel', { personId: 'p-m7', type: 'CANCEL_EARLY_LEAVE', status: 'ACTIVE', reason: '內務不合格', startDate: taipeiToday, count: 2, remainingCount: 2 });
await pun('pun-m5-old', { personId: 'p-m5', type: 'BAN_NIGHTOUT', status: 'LIFTED', reason: '服儀不整', startDate: '2026-10-01', days: 7, endDate: '2026-10-07', liftReason: '已改善', liftedBy: uids.cmd, liftedAt: now });

// ── 值星（與帳號分離）：吳建宏（一般使用者）＝值星官、黃怡君（假參）＝值星班長 ──
await db.doc('lw_duty/current').set({
  dutyOfficerUids: [uids.m7], dutyOfficerPersonIds: ['p-m7'], dutyNcoUids: [uids.hr], dutyNcoPersonIds: ['p-hr'],
  validFrom: Timestamp.fromMillis(Date.now() - 86_400_000), validUntil: Timestamp.fromMillis(Date.now() + 6 * 86_400_000), updatedBy: uids.cmd, updatedAt: now,
});
await db.doc('lw_system/config').set({ activationTtlHours: 72, inviteRegistrationOpen: true, commanderDelegating: false, updatedBy: uids.cmd, updatedAt: now });
await db.doc('lw_system/manning_rules').set({ minTotalRatioPercent: 33, minOfficer: 1, minNco: 2, minEnlisted: 2, updatedBy: uids.cmd, updatedAt: now });

// ── Phase 2 本週與下週排表＆點名簿同步種子資料（動態對齊台灣當週）──
const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' });
const addDaysStr = (ymd, delta) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return ymdFmt.format(new Date(Date.UTC(y, m - 1, d + delta, 4)));
};
const dowOf = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 4)).getUTCDay();
};
const curDow = dowOf(taipeiToday);
const thisMon = addDaysStr(taipeiToday, curDow === 0 ? -6 : 1 - curDow);
const thisFri = addDaysStr(thisMon, 4);
const thisSat = addDaysStr(thisMon, 5);
const thisSun = addDaysStr(thisMon, 6);
const nextMon = addDaysStr(thisMon, 7);
const nextFri = addDaysStr(nextMon, 4);
const nextSat = addDaysStr(nextMon, 5);
const nextMonEnd = addDaysStr(nextMon, 7);
const nextTueEnd = addDaysStr(nextMon, 8);

// 1. 王小明：本週例假 2 日已核准並同步至點名簿；下週連休 3 日（含 1 日非例假待本人回報核銷）
const m5ThisId = `${thisMon}_p-m5`;
await db.doc(`lw_weekly_schedules/${m5ThisId}`).set({
  weekStart: thisMon, year: Number(thisSat.slice(0, 4)), personId: 'p-m5', personDisplayName: '上兵 王小明',
  department: '一排', rankTier: 'ENLISTED', mode: 'LEAVE', leaveStartDate: thisSat, leaveEndDate: thisSun,
  scheduledDays: 2, regularHolidayDays: 2, nonRegularDays: 0, staybehindDays: 0, staybehindReason: '',
  confinementApplied: false, cancelEarlyLeaveApplied: false, restoreEarlyLeave: null, allocations: [],
  startAt: `${thisFri}T16:00:00+08:00`, endAt: `${nextMon}T07:30:00+08:00`, dutyDeputyId: 'p-m6',
  taskNote: '裝備保養週', status: 'APPROVED', rejectionReason: null, reviewedByHrUid: uids.hr,
  approvedByUid: uids.cmd, approvalMode: 'COMMANDER', isCommanderDirectOverride: false, revision: 1,
  updatedBy: uids.cmd, updatedAt: now,
});
await db.doc(`rollcall_leave_sync/WS_${m5ThisId}`).set({
  schemaVersion: 1, syncId: `WS_${m5ThisId}`, rollcallPersonId: 'rc-mem-005', walletPersonId: 'p-m5',
  rollcallStatus: 'LEAVE', startAt: `${thisFri}T16:00:00+08:00`, endAt: `${nextMon}T07:30:00+08:00`,
  state: 'ACTIVE', revision: 1, notice: null, advisoryOnly: true,
});
await db.doc(`lw_public_calendar/${m5ThisId}`).set({
  entryId: m5ThisId, weekStart: thisMon, personId: 'p-m5', personDisplayName: '上兵 王小明',
  department: '一排', rankTier: 'ENLISTED', mode: 'LEAVE', batchLabel: '第一梯',
  leaveStartDate: thisSat, leaveEndDate: thisSun, scheduledDays: 2,
  startAt: `${thisFri}T16:00:00+08:00`, endAt: `${nextMon}T07:30:00+08:00`,
  staybehindDates: [], state: 'PUBLISHED', publishedAt: `${thisMon}T09:00:00+08:00`, revision: 1,
  updatedBy: uids.cmd, updatedAt: now,
});
await db.doc('lw_unit_tasks/task-maint-1').set({
  title: '裝備保養週', category: 'MAINTENANCE', startDate: thisMon, endDate: thisFri,
  note: '各排組按表實施三級保養', updatedBy: uids.hr, updatedAt: now,
});
await db.doc(`lw_weekly_schedules/${nextMon}_p-m5`).set({
  weekStart: nextMon, year: Number(nextSat.slice(0, 4)), personId: 'p-m5', personDisplayName: '上兵 王小明',
  department: '一排', rankTier: 'ENLISTED', mode: 'LEAVE', leaveStartDate: nextSat, leaveEndDate: nextMonEnd,
  scheduledDays: 3, regularHolidayDays: 2, nonRegularDays: 1, staybehindDays: 0, staybehindReason: '',
  confinementApplied: false, cancelEarlyLeaveApplied: false, restoreEarlyLeave: null, allocations: [],
  startAt: `${nextFri}T16:00:00+08:00`, endAt: `${nextTueEnd}T07:30:00+08:00`, dutyDeputyId: 'p-m7',
  taskNote: '年終戰備整備', status: 'AWAITING_REPORT', rejectionReason: null, reviewedByHrUid: null,
  approvedByUid: null, approvalMode: null, isCommanderDirectOverride: false, revision: 1,
  updatedBy: uids.hr, updatedAt: now,
});

// 2. 吳建宏（其他縣市＋受取消提早假處罰 2 次）：本週排休 2 日，自動砍為週六 08:00 起假，待初審／越級直批
await db.doc(`lw_weekly_schedules/${thisMon}_p-m7`).set({
  weekStart: thisMon, year: Number(thisSat.slice(0, 4)), personId: 'p-m7', personDisplayName: '下士 吳建宏',
  department: '三排', rankTier: 'NCO', mode: 'LEAVE', leaveStartDate: thisSat, leaveEndDate: thisSun,
  scheduledDays: 2, regularHolidayDays: 2, nonRegularDays: 0, staybehindDays: 0, staybehindReason: '',
  confinementApplied: false, cancelEarlyLeaveApplied: true, restoreEarlyLeave: null, allocations: [],
  startAt: `${thisSat}T08:00:00+08:00`, endAt: `${nextMon}T12:00:00+08:00`, dutyDeputyId: 'p-hr',
  taskNote: '', status: 'PENDING_HR', rejectionReason: null, reviewedByHrUid: null,
  approvedByUid: null, approvalMode: null, isCommanderDirectOverride: false, revision: 1,
  updatedBy: uids.hr, updatedAt: now,
});

// 3. 李大華（未執行禁足 7 日）：本週強制在營留守
await db.doc(`lw_weekly_schedules/${thisMon}_p-m6`).set({
  weekStart: thisMon, year: Number(thisMon.slice(0, 4)), personId: 'p-m6', personDisplayName: '一兵 李大華',
  department: '二排', rankTier: 'ENLISTED', mode: 'STAYBEHIND', leaveStartDate: null, leaveEndDate: null,
  scheduledDays: 0, regularHolidayDays: 0, nonRegularDays: 0, staybehindDays: 2,
  staybehindReason: '禁足管制（戰備留守）', confinementApplied: true, cancelEarlyLeaveApplied: false,
  restoreEarlyLeave: null, allocations: [], startAt: null, endAt: null, dutyDeputyId: null,
  taskNote: '', status: 'APPROVED', rejectionReason: null, reviewedByHrUid: uids.hr,
  approvedByUid: uids.cmd, approvalMode: 'COMMANDER', isCommanderDirectOverride: false, revision: 1,
  updatedBy: uids.cmd, updatedAt: now,
});
await db.doc(`lw_public_calendar/${thisMon}_p-m6`).set({
  entryId: `${thisMon}_p-m6`, weekStart: thisMon, personId: 'p-m6', personDisplayName: '一兵 李大華',
  department: '二排', rankTier: 'ENLISTED', mode: 'STAYBEHIND', batchLabel: '在營留守',
  leaveStartDate: null, leaveEndDate: null, scheduledDays: 0,
  startAt: null, endAt: null, staybehindDates: [thisSat, thisSun],
  state: 'PUBLISHED', publishedAt: `${thisMon}T09:00:00+08:00`, revision: 1,
  updatedBy: uids.cmd, updatedAt: now,
});

// ── 測試用開通碼（限時一次性）──
const act = (code, data) => db.doc(`lw_activations/${code}`).set({
  personId: null, phone: null, grantRole: 'member', expiresAt: Timestamp.fromMillis(Date.now() + 72 * 3_600_000),
  usedBy: null, usedAt: null, revoked: false, revokedBy: null, createdBy: uids.hr, createdAt: now, ...data,
});
await act('DEMQACT23456', { type: 'PERSON_BOUND', personId: 'p-new', phone: '0911000010' });
await act('NVTEQ2345678', { type: 'SELF_REGISTER', createdBy: uids.cmd });
await act('EXPDQ2345678', { type: 'PERSON_BOUND', personId: 'p-new', phone: '0911000010', expiresAt: Timestamp.fromMillis(Date.now() - 1000) });

console.log(`種子資料完成（${PROJECT_ID}）。所有測試帳號密碼：${DEMO_PASSWORD}`);
for (const p of people.filter((x) => x.role)) console.log(`  ${p.phone}  ${p.profile.name}  ${p.role}${p.disabled ? '（已停用）' : ''}`);
console.log('  開通碼：DEMQACT23456（測試新兵 0911000010）、NVTEQ2345678（自助邀請）、EXPDQ2345678（已過期）');
process.exit(0);
