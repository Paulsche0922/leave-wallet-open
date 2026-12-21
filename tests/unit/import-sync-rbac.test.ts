import { describe, expect, it } from 'vitest';
import { previewPersonnelCsv } from '../../src/utils/csvImportEngine';
import { previewHistoryCsv } from '../../src/utils/historyImportEngine';
import { generateRosterCsv, ROSTER_CSV_HEADER } from '../../src/utils/testRosterGenerator';
import { chunkGroups } from '../../src/services/firestoreBatchWriter';
import { validateRollcallMapping, ROLLCALL_ROSTER_FIXTURE } from '../../src/utils/rollcallMapping';
import { assertSyncDocSafe, decideSync, type RollcallLeaveSyncDoc } from '../../src/services/rollcallSyncContract';
import { can, effectiveRoles, canAssignRole } from '../../src/utils/rbacGuard';
import { resolveEffectiveProfile } from '../../src/utils/effectiveProfileResolver';
import { isRuleConfirmed, LEAVE_RULES } from '../../src/constants/leaveRulesHelp';
import type { LeaveRecord, Personnel, PersonProfile } from '../../src/types/models';

const empty = { phones: new Set<string>(), rollcallIds: new Set<string>() };

describe('名冊 CSV 預覽：錯誤列、重複列、不限筆數', () => {
  it('1,200 筆一次預覽全部通過', () => {
    const pv = previewPersonnelCsv(generateRosterCsv(1200, { seed: 1 }), empty);
    expect(pv.rows.length).toBe(1200);
    expect(pv.okCount).toBe(1200);
  });
  it('指出錯誤列（列號含標題列）與重複列', () => {
    const csv = [ROSTER_CSV_HEADER,
      '0912000001,王大明,上兵,一排,男,否,,駐地縣市,志願役,2027-08-15,2024-07-01,外散,rc-1,,,,,',
      '0912000001,王小明,上兵,一排,男,否,,駐地縣市,志願役,2027-08-15,2024-07-01,外散,rc-2,,,,,',
      '12345,李錯誤,上兵,一排,男,否,,火星,志願役,2027-02-30,2024-07-01,外散,,,,,,',
      '0912000003,陳原民,上兵,二排,女,是,,鄰近縣市,義務役,2027-05-01,2024-07-01,外散,,,,,,',
      '0912000004,舊人員,上兵,二排,男,否,,其他縣市,志願役,2028-01-01,2024-07-01,外宿,,,,,,'].join('\n');
    const pv = previewPersonnelCsv(csv, { phones: new Set(['0912000004']), rollcallIds: new Set() });
    expect(pv.okCount).toBe(1);
    expect(pv.rows[1]).toMatchObject({ line: 3, status: 'DUPLICATE', duplicateOf: '與第 2 列手機重複' });
    expect(pv.rows[2].status).toBe('ERROR');
    expect(pv.rows[2].errors.join()).toMatch(/手機/);
    expect(pv.rows[2].errors.join()).toMatch(/居住地/);
    expect(pv.rows[2].errors.join()).toMatch(/退伍日/);
    expect(pv.rows[3].errors.join()).toMatch(/族別/);
    expect(pv.rows[4].duplicateOf).toBe('名冊中已有此手機');
  });
  it('缺必要欄位時整批標示', () => {
    const pv = previewPersonnelCsv('姓名,階級\n王,上兵', empty);
    expect(pv.missingHeaders).toContain('手機');
    expect(pv.errorCount).toBe(1);
  });
  it('期初年度與歷史匯入年度：可指定年度，未指定時自動用台灣時間當年（如 2028）', () => {
    const now2028 = new Date('2028-05-20T09:00:00+08:00');
    const csv = [ROSTER_CSV_HEADER,
      '0912000011,未填年度新兵,上兵,一排,男,否,,駐地縣市,志願役,2030-08-15,2024-07-01,外散,rc-11,,14,,,',
      '0912000012,指定年度新兵,上兵,一排,男,否,,駐地縣市,志願役,2030-08-15,2024-07-01,外散,rc-12,2027,7,,,'].join('\n');
    const pvDefault = previewPersonnelCsv(csv, empty, { now: now2028 });
    expect(pvDefault.okCount).toBe(2);
    expect(pvDefault.rows[0].value?.openingYear).toBe(2028);
    expect(pvDefault.rows[1].value?.openingYear).toBe(2027);

    const pvSpecified = previewPersonnelCsv(csv, empty, { defaultOpeningYear: '2029', now: now2028 });
    expect(pvSpecified.rows[0].value?.openingYear).toBe(2029);
    expect(pvSpecified.rows[1].value?.openingYear).toBe(2027);

    const people = { byPhone: new Map([['0912000011', 'p-11']]), byId: new Set(['p-11']) };
    const histNoYearCol = '手機,假別,天數,備註\n0912000011,事假,3,未填年度自動用當年（請3天記3日）';
    const hpv2028 = previewHistoryCsv(histNoYearCol, people, [], { now: now2028 });
    expect(hpv2028.okCount).toBe(1);
    expect(hpv2028.rows[0].value?.year).toBe(2028);
    expect(hpv2028.rows[0].value?.days).toBe(3);

    const hpv2026 = previewHistoryCsv(histNoYearCol, people, [], { now: now2028, defaultYear: 2026 });
    expect(hpv2026.okCount).toBe(1);
    expect(hpv2026.rows[0].value?.year).toBe(2026);
    expect(hpv2026.rows[0].value?.days).toBe(3);
  });
});

describe('Firestore 自動分批', () => {
  it('同一組寫入不拆開，每批 ≤ 400', () => {
    const groups = Array.from({ length: 650 }, (_, i) => ({ key: String(i), ops: Array.from({ length: i % 3 === 0 ? 3 : 1 }, () => ({ type: 'delete' as const, ref: {} as never })) }));
    const chunks = chunkGroups(groups);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.reduce((a, g) => a + g.ops.length, 0)).toBeLessThanOrEqual(400);
    expect(chunks.flat().length).toBe(650);
  });
  it('拒絕超過 500 的批次設定', () => {
    expect(() => chunkGroups([], 501)).toThrow();
  });
});

function person(id: string, rc: string | null, name: string): Pick<Personnel, 'personId' | 'rollcallPersonId' | 'employmentStatus' | 'submittedProfile' | 'approvedProfile'> {
  const p = { name } as PersonProfile;
  return { personId: id, rollcallPersonId: rc, employmentStatus: 'ACTIVE', submittedProfile: p, approvedProfile: p };
}

describe('點名簿對應（以不變的人員 ID，不以姓名）', () => {
  it('點名簿改名後仍對應成功，只提示姓名不同', () => {
    const r = validateRollcallMapping([person('p5', 'rc-mem-005', '王小明')], ROLLCALL_ROSTER_FIXTURE);
    expect(r.matched).toEqual([{ personId: 'p5', rollcallPersonId: 'rc-mem-005', nameDiffers: true }]);
  });
  it('找出未對應、對應不存在、重複對應、點名簿已停用、點名簿有人但存摺沒有', () => {
    const r = validateRollcallMapping([
      person('a', null, 'A'), person('b', 'rc-nope', 'B'), person('c', 'rc-mem-006', 'C'), person('d', 'rc-mem-006', 'D'), person('e', 'rc-old-009', 'E'),
    ], ROLLCALL_ROSTER_FIXTURE);
    expect(r.unmapped).toEqual(['a']);
    expect(r.missingInRoster[0].rollcallPersonId).toBe('rc-nope');
    expect(r.duplicateMappings[0]).toEqual({ rollcallPersonId: 'rc-mem-006', personIds: ['c', 'd'] });
    expect(r.inactiveInRoster[0].personId).toBe('e');
    expect(r.rosterWithoutWallet).toContain('rc-new-010');
  });
});

describe('rollcall_leave_sync 契約', () => {
  const rec: LeaveRecord = { id: 'L1', personId: 'p5', year: 2027, leaveType: 'SICK', startAt: '2027-01-08T16:00:00+08:00', endAt: '2027-01-11T07:30:00+08:00', days: 2, status: 'APPROVED', revision: 1 };
  const now = '2027-01-05T10:00:00+08:00';
  it('待審不推', () => {
    expect(decideSync({ ...rec, status: 'PENDING' }, 'rc-mem-005', null, now).action).toBe('NONE');
  });
  it('已核准推送：病假一律顯示為 LEAVE，不含電話／病因／處分／餘額', () => {
    const d = decideSync(rec, 'rc-mem-005', null, now);
    expect(d.action).toBe('UPSERT');
    expect(d.doc!.rollcallStatus).toBe('LEAVE');
    expect(d.doc!.advisoryOnly).toBe(true);
    expect(() => assertSyncDocSafe(d.doc! as unknown as Record<string, unknown>)).not.toThrow();
    expect(JSON.stringify(d.doc)).not.toMatch(/SICK|病/);
  });
  it('取消或更正 → 同一文件 revision+1 並附人工確認提示', () => {
    const first = decideSync(rec, 'rc-mem-005', null, now).doc as RollcallLeaveSyncDoc;
    const amended = decideSync({ ...rec, endAt: '2027-01-12T07:30:00+08:00' }, 'rc-mem-005', first, now);
    expect(amended.doc).toMatchObject({ state: 'AMENDED', revision: 2 });
    expect(amended.doc!.notice).toMatch(/人工確認/);
    const cancelled = decideSync({ ...rec, status: 'CANCELLED' }, 'rc-mem-005', amended.doc, now);
    expect(cancelled.doc).toMatchObject({ state: 'CANCELLED', revision: 3 });
  });
  it('已結束的舊假單不補推（不回改點名歷史）；未對應點名簿 ID 不推', () => {
    expect(decideSync(rec, 'rc-mem-005', null, '2027-03-01T00:00:00+08:00').action).toBe('NONE');
    expect(decideSync(rec, null, null, now).action).toBe('NONE');
  });
  it('敏感欄位防呆', () => {
    expect(() => assertSyncDocSafe({ syncId: 'x', phone: '0912345678' })).toThrow();
    expect(() => assertSyncDocSafe({ syncId: 'x', notice: '請聯絡 0912345678' })).toThrow();
  });
});

describe('六級角色與值星分離', () => {
  const duty = { dutyOfficerUids: ['u1'], dutyOfficerPersonIds: ['p1'], dutyNcoUids: ['u2'], dutyNcoPersonIds: ['p2'], validFromMs: 0, validUntilMs: 10_000 };
  it('值星期間額外取得值星檢視，期間外自動回到原角色（帳號不變）', () => {
    expect(effectiveRoles({ uid: 'u1', role: 'member', disabled: false }, duty, 5000)).toEqual(['member', 'duty_officer']);
    expect(effectiveRoles({ uid: 'u1', role: 'member', disabled: false }, duty, 20_000)).toEqual(['member']);
    expect(effectiveRoles({ uid: 'u2', role: 'hr', disabled: false }, duty, 5000)).toEqual(['hr', 'duty_nco']);
  });
  it('值星純檢視：沒有任何准駁／處分能力', () => {
    for (const r of ['duty_officer', 'duty_nco'] as const) {
      expect(can([r], 'ISSUE_PUNISHMENT')).toBe(false);
      expect(can([r], 'FINAL_APPROVE_LEAVE')).toBe(false);
      expect(can([r], 'VIEW_ALL_WALLETS')).toBe(false);
    }
  });
  it('連長、管理者、副管理者、假參能查看他人存摺與排假；值星與一般使用者只看自己也不能代填', () => {
    for (const r of ['commander', 'manager', 'sub_manager', 'hr'] as const) {
      expect(can([r], 'VIEW_OTHERS_LEAVE')).toBe(true);
    }
    for (const r of ['duty_officer', 'duty_nco', 'member'] as const) {
      expect(can([r], 'VIEW_OTHERS_LEAVE')).toBe(false);
    }
    for (const r of ['duty_officer', 'duty_nco', 'member'] as const) {
      expect(can([r], 'PROXY_CREATE')).toBe(false);
    }
  });
  it('權限矩陣重點', () => {
    expect(can(['manager'], 'FINAL_APPROVE_LEAVE')).toBe(true);
    expect(can(['manager'], 'ISSUE_PUNISHMENT')).toBe(false);
    expect(can(['sub_manager'], 'PROXY_CREATE')).toBe(false);
    expect(can(['hr'], 'FINAL_APPROVE_LEAVE')).toBe(false);
    expect(canAssignRole({ uid: 'c', role: 'commander' }, 'c').ok).toBe(false);
  });
});

describe('未核定保底與規則分類', () => {
  it('未核定：住駐地縣市、非原民、無外宿', () => {
    const s = { name: 'x', isIndigenous: true, indigenousTribe: '阿美族', residenceZone: 'FAR_COUNTY', nightOutTier: 'STAY_ELIGIBLE' } as PersonProfile;
    const e = resolveEffectiveProfile({ approvalStatus: 'PENDING', approvedProfile: null, submittedProfile: s });
    expect(e).toMatchObject({ isIndigenous: false, residenceZone: 'LOCAL_COUNTY', nightOutTier: 'PASS_ONLY', isApproved: false });
    expect(e.fallbackApplied.length).toBe(3);
  });
  it('待確認規則預設不套用正式扣假', () => {
    for (const r of LEAVE_RULES.filter((x) => x.category === 'PENDING')) expect(isRuleConfirmed(r.id)).toBe(false);
    expect(isRuleConfirmed('UNIT_RESIDENCE_TIMES')).toBe(true);
  });
});
