import { resolveRollcallConnectionMode, type RollcallConnectionMode } from '../config/runtimeFeatures';
import type { Personnel } from '../types/models';

/**
 * 點名簿名冊對應檢查：
 * - 正式環境尚未接上點名簿時（mode === 'DISCONNECTED'），一律回傳 report: null 與 statusLabel: '尚未連接點名簿'，
 *   嚴禁載入測試假名冊（ROLLCALL_ROSTER_FIXTURE），亦絕不把現有人員誤判為未對應或異常。
 * - 測試假名冊僅限本機模擬器／單元測試（mode === 'TEST_FIXTURE'）驗證對應邏輯時使用。
 */
export interface RollcallRosterEntry {
  /** 點名簿 roster 文件 ID */
  id: string;
  name: string;
  rank: string;
  category: string;
  squad: string;
  active: boolean;
  female?: boolean;
}

export interface MappingReport {
  matched: { personId: string; rollcallPersonId: string; nameDiffers: boolean }[];
  unmapped: string[];
  missingInRoster: { personId: string; rollcallPersonId: string }[];
  duplicateMappings: { rollcallPersonId: string; personIds: string[] }[];
  inactiveInRoster: { personId: string; rollcallPersonId: string }[];
  rosterWithoutWallet: string[];
}

export function validateRollcallMapping(
  personnel: readonly Pick<Personnel, 'personId' | 'rollcallPersonId' | 'employmentStatus' | 'submittedProfile' | 'approvedProfile'>[],
  roster: readonly RollcallRosterEntry[],
): MappingReport {
  const rosterById = new Map(roster.map((r) => [r.id, r]));
  const report: MappingReport = {
    matched: [], unmapped: [], missingInRoster: [], duplicateMappings: [], inactiveInRoster: [], rosterWithoutWallet: [],
  };
  const byRollcall = new Map<string, string[]>();
  for (const p of personnel) {
    if (p.employmentStatus !== 'ACTIVE') continue;
    if (!p.rollcallPersonId) {
      report.unmapped.push(p.personId);
      continue;
    }
    byRollcall.set(p.rollcallPersonId, [...(byRollcall.get(p.rollcallPersonId) ?? []), p.personId]);
    const r = rosterById.get(p.rollcallPersonId);
    if (!r) {
      report.missingInRoster.push({ personId: p.personId, rollcallPersonId: p.rollcallPersonId });
      continue;
    }
    if (!r.active) report.inactiveInRoster.push({ personId: p.personId, rollcallPersonId: r.id });
    const name = (p.approvedProfile ?? p.submittedProfile).name;
    report.matched.push({ personId: p.personId, rollcallPersonId: r.id, nameDiffers: name !== r.name });
  }
  for (const [rid, ids] of byRollcall) {
    if (ids.length > 1) report.duplicateMappings.push({ rollcallPersonId: rid, personIds: ids });
  }
  const mapped = new Set(byRollcall.keys());
  report.rosterWithoutWallet = roster.filter((r) => r.active && !mapped.has(r.id)).map((r) => r.id);
  return report;
}

/** 測試環境專用假名冊（嚴禁於正式環境載入或顯示） */
export const ROLLCALL_ROSTER_FIXTURE: RollcallRosterEntry[] = [
  { id: 'rc-cmd-001', name: '林志遠', rank: '上尉', category: '軍官', squad: '連部', active: true },
  { id: 'rc-mgr-002', name: '陳柏翰', rank: '中尉', category: '軍官', squad: '連部', active: true },
  { id: 'rc-sub-003', name: '張國強', rank: '一等士官長', category: '士官', squad: '連部', active: true },
  { id: 'rc-hr-004', name: '黃怡君', rank: '中士', category: '士官', squad: '連部', active: true },
  { id: 'rc-mem-005', name: '王小明（改名後）', rank: '上兵', category: '士兵', squad: '一排', active: true },
  { id: 'rc-mem-006', name: '李大華', rank: '一兵', category: '士兵', squad: '二排', active: true },
  { id: 'rc-mem-007', name: '吳建宏', rank: '下士', category: '士官', squad: '三排', active: true },
  { id: 'rc-mem-008', name: '鄭雅文', rank: '上兵', category: '士兵', squad: '一排', active: true },
  { id: 'rc-old-009', name: '周啟明', rank: '上兵', category: '士兵', squad: '二排', active: false },
  { id: 'rc-new-010', name: '新進未建檔', rank: '二兵', category: '士兵', squad: '三排', active: true },
];

export interface RollcallMappingViewState {
  mode: RollcallConnectionMode;
  statusLabel: '尚未連接點名簿' | '測試環境假名冊' | '已連接點名簿';
  usesTestFixture: boolean;
  report: MappingReport | null;
}

/**
 * 依當下環境解析點名簿名冊比對狀態：
 * - 正式環境未接點名簿（mode === 'DISCONNECTED'，或 CONNECTED 但尚無實際名冊來源）→ 一律回傳「尚未連接點名簿」，report = null，絕不引用假名冊。
 * - 僅在測試環境（mode === 'TEST_FIXTURE'）才以 ROLLCALL_ROSTER_FIXTURE 產生測試對應報告。
 */
export function resolveRollcallMappingState(opts: {
  personnel: readonly Pick<Personnel, 'personId' | 'rollcallPersonId' | 'employmentStatus' | 'submittedProfile' | 'approvedProfile'>[];
  useEmulator: boolean;
  rollcallConnectedEnv?: string;
  liveRoster?: readonly RollcallRosterEntry[] | null;
}): RollcallMappingViewState {
  const mode = resolveRollcallConnectionMode({
    useEmulator: opts.useEmulator,
    rollcallConnectedEnv: opts.rollcallConnectedEnv,
  });

  if (mode === 'TEST_FIXTURE') {
    return {
      mode: 'TEST_FIXTURE',
      statusLabel: '測試環境假名冊',
      usesTestFixture: true,
      report: validateRollcallMapping(opts.personnel, ROLLCALL_ROSTER_FIXTURE),
    };
  }

  if (mode === 'CONNECTED' && opts.liveRoster) {
    return {
      mode: 'CONNECTED',
      statusLabel: '已連接點名簿',
      usesTestFixture: false,
      report: validateRollcallMapping(opts.personnel, opts.liveRoster),
    };
  }

  return {
    mode: 'DISCONNECTED',
    statusLabel: '尚未連接點名簿',
    usesTestFixture: false,
    report: null,
  };
}
