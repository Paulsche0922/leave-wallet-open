import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MANNING_RULES } from '../../src/hooks/useCalendarAndCalculator';
import type { RollcallLeaveSyncDoc } from '../../src/services/rollcallSyncContract';
import type {
  DutyReturnCheckoff, LeaveRecord, PublicCalendarEntry, PublicRosterEntry, WeeklyScheduleEntry,
} from '../../src/types/models';
import {
  buildDutyDaySnapshot, buildDutyWeeklyMatrix, formatDutyReportText, mergeApprovedDutySlots,
} from '../../src/utils/dutyReportEngine';

const mkRoster = (
  personId: string,
  personDisplayName: string,
  department: string,
  rankTier: 'OFFICER' | 'NCO' | 'ENLISTED',
  employmentStatus: 'ACTIVE' | 'ARCHIVED_TRANSFERRED' | 'ARCHIVED_DISCHARGED' = 'ACTIVE',
): PublicRosterEntry => ({
  personId,
  personDisplayName,
  department,
  rankTier,
  employmentStatus,
  isApproved: true,
});

const mkSched = (over: Partial<WeeklyScheduleEntry> & { id: string; personId: string; personDisplayName: string }): WeeklyScheduleEntry => ({
  weekStart: '2027-04-05',
  year: 2027,
  department: '一排',
  rankTier: 'ENLISTED',
  mode: 'LEAVE',
  batchLabel: '第一梯',
  leaveStartDate: '2027-04-10',
  leaveEndDate: '2027-04-11',
  scheduledDays: 2,
  regularHolidayDays: 2,
  nonRegularDays: 0,
  staybehindDays: 0,
  staybehindDates: [],
  staybehindReason: '',
  confinementApplied: false,
  cancelEarlyLeaveApplied: false,
  restoreEarlyLeave: null,
  allocations: [],
  startAt: '2027-04-09T16:00:00+08:00',
  endAt: '2027-04-12T07:30:00+08:00',
  dutyDeputyId: null,
  taskNote: '',
  status: 'APPROVED',
  rejectionReason: null,
  reviewedByHrUid: 'u-hr',
  approvedByUid: 'u-cmd',
  approvalMode: 'COMMANDER',
  isCommanderDirectOverride: false,
  publishedAt: '2027-04-05T10:00:00+08:00',
  revision: 1,
  ...over,
});

describe('Phase 4：值星動態統計、點名簿對齊與去敏化回報文字引擎', () => {
  it('整合週排表與第三階段平日核定假單（LR_*），並自動排除已調出／已退伍封存人員', () => {
    const roster: PublicRosterEntry[] = [
      mkRoster('p-cmd', '上尉 林志遠', '連部', 'OFFICER'),
      mkRoster('p-nco', '下士 吳建宏', '三排', 'NCO'),
      mkRoster('p-m1', '上兵 王小明', '一排', 'ENLISTED'),
      mkRoster('p-m2', '一兵 李大華', '二排', 'ENLISTED'),
      mkRoster('p-out', '上兵 周啟明', '二排', 'ENLISTED', 'ARCHIVED_TRANSFERRED'),
      mkRoster('p-dis', '二兵 趙退伍', '三排', 'ENLISTED', 'ARCHIVED_DISCHARGED'),
    ];

    const schedules: WeeklyScheduleEntry[] = [
      mkSched({
        id: '2027-04-05_p-nco',
        personId: 'p-nco',
        personDisplayName: '下士 吳建宏',
        department: '三排',
        rankTier: 'NCO',
        cancelEarlyLeaveApplied: true,
        startAt: '2027-04-10T08:00:00+08:00',
        endAt: '2027-04-12T12:00:00+08:00',
        dutyDeputyId: 'p-cmd',
      }),
      mkSched({
        id: '2027-04-05_p-m2',
        personId: 'p-m2',
        personDisplayName: '一兵 李大華',
        department: '二排',
        mode: 'STAYBEHIND',
        leaveStartDate: null,
        leaveEndDate: null,
        scheduledDays: 0,
        staybehindDays: 2,
        staybehindDates: ['2027-04-10', '2027-04-11'],
        staybehindReason: '戰備留守',
        startAt: null,
        endAt: null,
      }),
      // 已調出人員殘留舊核准排表 → 不得計入當下應到或休假
      mkSched({
        id: '2027-04-05_p-out',
        personId: 'p-out',
        personDisplayName: '上兵 周啟明',
        department: '二排',
      }),
    ];

    const pubCal: PublicCalendarEntry[] = [
      {
        entryId: 'LR_req-m1-train',
        weekStart: '2027-04-05',
        personId: 'p-m1',
        personDisplayName: '上兵 王小明',
        department: '一排',
        rankTier: 'ENLISTED',
        mode: 'LEAVE',
        batchLabel: '請假核定',
        leaveStartDate: '2027-04-10',
        leaveEndDate: '2027-04-12',
        scheduledDays: 3,
        startAt: '2027-04-10T16:00:00+08:00',
        endAt: '2027-04-13T07:30:00+08:00',
        staybehindDates: [],
        state: 'PUBLISHED',
        publishedAt: '2027-04-08T10:00:00+08:00',
        revision: 1,
      },
    ];

    const merged = mergeApprovedDutySlots(schedules, pubCal, roster);
    expect(merged.map((m) => m.personId).sort()).toEqual(['p-m1', 'p-m2', 'p-nco']);

    const nightOuts: LeaveRecord[] = [
      {
        id: 'NO-pass',
        personId: 'p-cmd',
        year: 2027,
        leaveType: 'NIGHT_PASS',
        startAt: '2027-04-10T18:00:00+08:00',
        endAt: '2027-04-10T21:30:00+08:00',
        days: 0,
        status: 'APPROVED',
        revision: 1,
      },
      {
        id: 'NO-stay',
        personId: 'p-m2',
        year: 2027,
        leaveType: 'NIGHT_STAY',
        startAt: '2027-04-10T18:00:00+08:00',
        endAt: '2027-04-11T07:30:00+08:00',
        days: 0,
        status: 'APPROVED',
        revision: 1,
      },
    ];

    const syncDocs: RollcallLeaveSyncDoc[] = [
      {
        schemaVersion: 1, syncId: 'WS_2027-04-05_p-nco', rollcallPersonId: 'rc-nco', walletPersonId: 'p-nco',
        rollcallStatus: 'LEAVE', startAt: '2027-04-10T08:00:00+08:00', endAt: '2027-04-12T12:00:00+08:00',
        state: 'ACTIVE', revision: 1, notice: null, advisoryOnly: true,
      },
      {
        schemaVersion: 1, syncId: 'LR_req-m1-train', rollcallPersonId: 'rc-m1', walletPersonId: 'p-m1',
        rollcallStatus: 'LEAVE', startAt: '2027-04-10T16:00:00+08:00', endAt: '2027-04-13T07:30:00+08:00',
        state: 'AMENDED', revision: 2, notice: '假單時段已更正，請人工確認點名', advisoryOnly: true,
      },
      {
        schemaVersion: 1, syncId: 'NO-pass', rollcallPersonId: 'rc-cmd', walletPersonId: 'p-cmd',
        rollcallStatus: 'NIGHT_PASS', startAt: '2027-04-10T18:00:00+08:00', endAt: '2027-04-10T21:30:00+08:00',
        state: 'ACTIVE', revision: 1, notice: null, advisoryOnly: true,
      },
      {
        schemaVersion: 1, syncId: 'NO-stay', rollcallPersonId: 'rc-m2', walletPersonId: 'p-m2',
        rollcallStatus: 'NIGHT_STAY', startAt: '2027-04-10T18:00:00+08:00', endAt: '2027-04-11T07:30:00+08:00',
        state: 'ACTIVE', revision: 1, notice: null, advisoryOnly: true,
      },
    ];

    const snap = buildDutyDaySnapshot({
      focusDate: '2027-04-10',
      activeRoster: roster,
      mergedSlots: merged,
      nightOutRecords: nightOuts,
      rollcallSyncDocs: syncDocs,
      checkoffs: new Map(),
      rules: DEFAULT_MANNING_RULES,
    });

    // 在職現員僅 4 人（軍官 1、士官 1、士兵 2）；當日休假 2 人（吳建宏、王小明），在營 2 人（林志遠、李大華）
    expect(snap.manning.totalActive).toBe(4);
    expect(snap.manning.onLeaveTotal).toBe(2);
    expect(snap.manning.inCampTotal).toBe(2);
    expect(snap.cancelEarlyDepartCount).toBe(1);
    expect(snap.departBatches.map((b) => b.clock)).toEqual(['08:00', '16:00']);
    expect(snap.nightPasses).toHaveLength(1);
    expect(snap.nightStays).toHaveLength(1);
    expect(snap.rollcallAlignment.activeLeaveSyncCount).toBe(2);
    expect(snap.rollcallAlignment.activeNightPassSyncCount).toBe(1);
    expect(snap.rollcallAlignment.activeNightStaySyncCount).toBe(1);
    expect(snap.rollcallAlignment.amendedOrCancelledNoticeCount).toBe(1);
    expect(snap.rollcallAlignment.overnightInCampCount).toBe(1); // 在營 2 人 - 外宿 1 人 = 夜點名留宿 1 人

    // 收假日（2027-04-12）吳建宏 12:00 收假清點打勾與回報文字去敏化驗證
    const checkoffs = new Map<string, DutyReturnCheckoff>([
      ['2027-04-12_p-nco', {
        id: '2027-04-12_p-nco',
        date: '2027-04-12',
        personId: 'p-nco',
        personDisplayName: '下士 吳建宏',
        department: '三排',
        returnClock: '12:00',
        checked: true,
        checkedAt: '2027-04-12T11:52:00+08:00',
      }],
    ]);
    const retSnap = buildDutyDaySnapshot({
      focusDate: '2027-04-12',
      activeRoster: roster,
      mergedSlots: merged,
      nightOutRecords: [],
      rollcallSyncDocs: syncDocs,
      checkoffs,
      rules: DEFAULT_MANNING_RULES,
    });
    expect(retSnap.totalReturningCount).toBe(1);
    expect(retSnap.checkedReturnCount).toBe(1);

    const rosterByPid = new Map(roster.map((r) => [r.personId, r]));
    const report = formatDutyReportText({
      focusDate: '2027-04-10',
      dutyRoleLabel: '值星官',
      snapshot: snap,
      rosterByPid,
    });
    expect(report).toContain('【休假勤務與在營留守統計回報】');
    expect(report).toContain('全連應到現員：4 員（軍官 1、士官 1、士兵 2）');
    expect(report).toContain('08:00梯 1員（含08:00管制1員）');
    expect(report).toContain('外散（當晚收）1 員［上尉 林志遠］');
    expect(report).toContain('外宿（隔日早收）1 員［一兵 李大華］');
    expect(report).toContain('戰備留守 1員');
    expect(report).not.toMatch(/09\d{8}/);
  });

  it('全連週份放假一覽表支援超過百人動態編制、排組／階級／休假狀態篩選（不寫死人數上限）', () => {
    const largeRoster: PublicRosterEntry[] = Array.from({ length: 135 }, (_, i) =>
      mkRoster(
        `p-dyn-${i}`,
        `上兵 測試員${i}`,
        i % 3 === 0 ? '一排' : i % 3 === 1 ? '二排' : '三排',
        i === 0 ? 'OFFICER' : i < 15 ? 'NCO' : 'ENLISTED',
      ),
    );
    const schedules = [
      mkSched({
        id: '2027-04-05_p-dyn-3',
        personId: 'p-dyn-3',
        personDisplayName: '上兵 測試員3',
        department: '一排',
        rankTier: 'NCO',
        cancelEarlyLeaveApplied: true,
        startAt: '2027-04-10T08:00:00+08:00',
        dutyDeputyId: 'p-dyn-0',
      }),
    ];
    const merged = mergeApprovedDutySlots(schedules, [], largeRoster);
    const allRows = buildDutyWeeklyMatrix({ weekMon: '2027-04-05', activeRoster: largeRoster, mergedSlots: merged });
    expect(allRows).toHaveLength(135);

    const leaveOnly = buildDutyWeeklyMatrix({
      weekMon: '2027-04-05',
      activeRoster: largeRoster,
      mergedSlots: merged,
      departmentFilter: '一排',
      tierFilter: 'NCO',
      statusFilter: 'HAS_LEAVE',
    });
    expect(leaveOnly).toHaveLength(1);
    expect(leaveOnly[0].leaveSpans[0].is0800Warning).toBe(true);
    expect(leaveOnly[0].leaveSpans[0].deputyName).toBe('上兵 測試員0');
    expect(leaveOnly[0].dayCells[5].shortTag).toBe('08放');
  });
});

describe('Phase 4：Multi-site Hosting、複合索引與共用 Firestore Rules 部署設定檢核', () => {
  it('firebase.json 與 .firebaserc 設定 Multi-site target=leave-wallet 且預設鎖定本機模擬器 demo-leave-wallet', () => {
    const fbJson = JSON.parse(readFileSync('firebase.json', 'utf8'));
    const fbRc = JSON.parse(readFileSync('.firebaserc', 'utf8'));
    const indexes = JSON.parse(readFileSync('firestore.indexes.json', 'utf8'));
    const rules = readFileSync('firestore.rules', 'utf8');

    expect(Array.isArray(fbJson.hosting)).toBe(true);
    const hostSite = fbJson.hosting[0];
    expect(hostSite.target).toBe('leave-wallet');
    expect(hostSite.public).toBe('dist');
    expect(hostSite.rewrites).toEqual([
      { source: '**', destination: '/index.html' },
    ]);

    // 確保預設只連 demo-leave-wallet，不會誤部署或誤寫入正式站
    expect(fbRc.projects.default).toBe('demo-leave-wallet');
    expect(fbRc.targets['demo-leave-wallet'].hosting['leave-wallet']).toEqual(['demo-leave-wallet-site']);

    // 確保複合索引已定義 lw_weekly_schedules、lw_leave_records 與 lw_duty_checkoffs
    const indexedGroups = indexes.indexes.map((x: { collectionGroup: string }) => x.collectionGroup);
    expect(indexedGroups).toContain('lw_weekly_schedules');
    expect(indexedGroups).toContain('lw_leave_records');
    expect(indexedGroups).toContain('lw_duty_checkoffs');

    // 確保 Rules 涵蓋 Phase 1~4 集合且絕無裸開 allow read, write: if true，且不覆蓋開啟點名簿集合
    expect(rules).toContain('match /lw_duty_checkoffs/{cid}');
    expect(rules).toContain('match /rollcall_leave_sync/{syncId}');
    expect(rules).not.toMatch(/allow\s+read\s*,\s*write\s*:\s*if\s+true/);
    expect(rules).not.toContain('match /roster/');
    expect(rules).not.toContain('match /reports/');
  });
});
