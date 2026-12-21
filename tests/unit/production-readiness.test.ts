import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveRollcallConnectionMode } from '../../src/config/runtimeFeatures';
import { DEFAULT_MANNING_RULES } from '../../src/hooks/useCalendarAndCalculator';
import type { Personnel, PublicRosterEntry } from '../../src/types/models';
import { buildDutyDaySnapshot, formatDutyReportText } from '../../src/utils/dutyReportEngine';
import { can } from '../../src/utils/rbacGuard';
import { resolveRollcallMappingState } from '../../src/utils/rollcallMapping';

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkFiles(full));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

const samplePerson: Personnel = {
  personId: 'p-real-cmd',
  rollcallPersonId: null,
  phone: '0928666888',
  employmentStatus: 'ACTIVE',
  submittedProfile: {
    name: '陳建國', rank: '上尉', rankTier: 'OFFICER', serviceType: 'VOLUNTEER',
    department: '連部', gender: 'MALE', isIndigenous: false, indigenousTribe: null,
    residenceZone: 'LOCAL_COUNTY', expectedDischargeDate: '2030-06-30', commissionDate: '2020-07-01',
    nightOutTier: 'PASS_ONLY',
  },
  approvedProfile: {
    name: '陳建國', rank: '上尉', rankTier: 'OFFICER', serviceType: 'VOLUNTEER',
    department: '連部', gender: 'MALE', isIndigenous: false, indigenousTribe: null,
    residenceZone: 'LOCAL_COUNTY', expectedDischargeDate: '2030-06-30', commissionDate: '2020-07-01',
    nightOutTier: 'PASS_ONLY',
  },
  approvalStatus: 'APPROVED',
  createdByMode: 'COMMANDER_BOOTSTRAP',
  createdBy: 'u-real-cmd',
  accountUid: 'u-real-cmd',
  mustRefillBalancesOnReturn: false,
};

describe('正式版獨立環境防護：點名簿未連接狀態、歲時祭儀僅假參人工填入（移除背景追蹤未開通提示）與零測試帳號污染', () => {
  it('正式環境（useEmulator=false）未接上點名簿時顯示「尚未連接點名簿」，絕不載入假名冊或誤判人員', () => {
    expect(resolveRollcallConnectionMode({ useEmulator: false })).toBe('DISCONNECTED');
    const prodState = resolveRollcallMappingState({
      personnel: [samplePerson, { ...samplePerson, personId: 'p-real-2', rollcallPersonId: 'custom-id-99' }],
      useEmulator: false,
    });
    expect(prodState.mode).toBe('DISCONNECTED');
    expect(prodState.statusLabel).toBe('尚未連接點名簿');
    expect(prodState.usesTestFixture).toBe(false);
    expect(prodState.report).toBeNull();

    // 測試環境（useEmulator=true）才允許使用測試假名冊
    const testState = resolveRollcallMappingState({
      personnel: [samplePerson],
      useEmulator: true,
    });
    expect(testState.mode).toBe('TEST_FIXTURE');
    expect(testState.usesTestFixture).toBe(true);
    expect(testState.report).not.toBeNull();

    // 值星回報文字於未連接點名簿時明確標示「尚未連接點名簿」
    const roster: PublicRosterEntry[] = [{
      personId: 'p-real-cmd',
      personDisplayName: '上尉 陳建國',
      department: '連部',
      rankTier: 'OFFICER',
      employmentStatus: 'ACTIVE',
      isApproved: true,
    }];
    const snap = buildDutyDaySnapshot({
      focusDate: '2027-05-01',
      activeRoster: roster,
      mergedSlots: [],
      nightOutRecords: [],
      rollcallSyncDocs: [],
      checkoffs: new Map(),
      rules: DEFAULT_MANNING_RULES,
    });
    const text = formatDutyReportText({
      focusDate: '2027-05-01',
      dutyRoleLabel: '值星官',
      snapshot: snap,
      rosterByPid: new Map(roster.map((r) => [r.personId, r])),
      rollcallConnected: false,
    });
    expect(text).toContain('尚未連接點名簿');
  });

  it('原住民族歲時祭儀公告改為僅限假參人工填入：免升級 Firebase（無 functions 部署區塊），且前端程式碼移除所有「原民會背景追蹤：尚未開通」提示', () => {
    expect(can(['hr'], 'MANAGE_RITUAL_NOTICES')).toBe(true);
    expect(can(['commander'], 'MANAGE_RITUAL_NOTICES')).toBe(true);
    expect(can(['manager'], 'MANAGE_RITUAL_NOTICES')).toBe(false);
    expect(can(['sub_manager'], 'MANAGE_RITUAL_NOTICES')).toBe(false);
    expect(can(['duty_officer'], 'MANAGE_RITUAL_NOTICES')).toBe(false);
    expect(can(['duty_nco'], 'MANAGE_RITUAL_NOTICES')).toBe(false);
    expect(can(['member'], 'MANAGE_RITUAL_NOTICES')).toBe(false);

    const fbJson = JSON.parse(readFileSync('firebase.json', 'utf8')) as Record<string, unknown>;
    expect('functions' in fbJson).toBe(false);

    for (const file of walkFiles('src')) {
      const content = readFileSync(file, 'utf8');
      expect(content, `src 檔案不得殘留背景追蹤未開通提示：${file}`).not.toContain('原民會背景追蹤：尚未開通');
      expect(content, `src 檔案不得殘留背景自動追蹤未開通提示：${file}`).not.toContain('原民會背景自動追蹤尚未開通');
      expect(content, `src 檔案不得殘留 cip-bg-not-provisioned：${file}`).not.toContain('cip-bg-not-provisioned');
    }
  });

  it('測試種子與連長開通腳本硬鎖定：禁止種子寫入非 demo 專案、禁止正式專案使用測試手機，且 src/ 零測試帳號密碼殘留', async () => {
    const adminModUrl = '../../scripts/emulator-admin.mjs';
    const bootModUrl = '../../scripts/bootstrap-commander.mjs';
    const { assertEmulatorOnlyEnvironment } = (await import(/* @vite-ignore */ adminModUrl)) as {
      assertEmulatorOnlyEnvironment: (projectId?: string) => void;
    };
    const { validateBootstrapTarget } = (await import(/* @vite-ignore */ bootModUrl)) as {
      validateBootstrapTarget: (opts: { phone: string; project: string; emulator: boolean }) => {
        ok: boolean;
        error?: string;
        targetProject?: string;
        isDemo?: boolean;
      };
    };

    expect(() => assertEmulatorOnlyEnvironment('unit-leave-wallet-prod')).toThrow(/安全攔截/);

    const blockedTestPhone = validateBootstrapTarget({
      phone: '0911000001',
      project: 'unit-leave-wallet-prod',
      emulator: false,
    });
    expect(blockedTestPhone.ok).toBe(false);

    const blockedGenPrefix = validateBootstrapTarget({
      phone: '0979000123',
      project: 'unit-leave-wallet-prod',
      emulator: false,
    });
    expect(blockedGenPrefix.ok).toBe(false);

    const validRealCmd = validateBootstrapTarget({
      phone: '0928666888',
      project: 'unit-leave-wallet-prod',
      emulator: false,
    });
    expect(validRealCmd).toEqual({
      ok: true,
      targetProject: 'unit-leave-wallet-prod',
      isDemo: false,
    });

    for (const file of walkFiles('src')) {
      const content = readFileSync(file, 'utf8');
      expect(content, `src 檔案不得含測試密碼：${file}`).not.toContain('LeaveDemo#2027');
      expect(content, `src 檔案不得含測試手機 09110000xx：${file}`).not.toMatch(/091100000[0-9]|0911000010/);
      expect(content, `src 檔案不得含測試開通碼：${file}`).not.toMatch(/DEMQACT23456|NVTEQ2345678|EXPDQ2345678/);
    }
  });
});
