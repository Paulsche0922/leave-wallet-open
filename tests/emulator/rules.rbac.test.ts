import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { anon, asUser, makeEnv, profile, seedBase, seedDoc, U } from './helpers';
import { oneClickCarryover } from '../../src/services/ledgerService';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const db = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);

function newPerson(id: string, approved: boolean, actor: string) {
  const p = profile('新進人員');
  return {
    personId: id, rollcallPersonId: null, phone: '0922000111', employmentStatus: 'ACTIVE', submittedProfile: p,
    approvedProfile: approved ? p : null, approvalStatus: approved ? 'APPROVED' : 'PENDING',
    createdByMode: approved ? 'COMMANDER_DIRECT' : 'HR_PROXY', createdBy: actor, accountUid: null,
    mustRefillBalancesOnReturn: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: actor,
  };
}

describe('未登入／未開通帳號一律拒絕', () => {
  it('未登入不可讀人員、帳號、歷史', async () => {
    await assertFails(getDoc(doc(anon(env), 'lw_personnel/p-m1')));
    await assertFails(getDoc(doc(anon(env), 'lw_accounts/u-m1')));
    await assertFails(getDocs(collection(anon(env), 'lw_personnel')));
  });
  it('只有 Auth 帳號、沒有完成開通者不可讀任何人員資料', async () => {
    const stranger = asUser(env, 'u-x', '0999999999');
    await assertFails(getDoc(doc(stranger, 'lw_personnel/p-m1')));
    await assertFails(getDocs(collection(stranger, 'lw_leave_history')));
  });
});

describe('一般使用者只看得到自己', () => {
  it('可讀自己的主檔、不可讀他人、不可列出全連', async () => {
    await assertSucceeds(getDoc(doc(db('m1'), 'lw_personnel/p-m1')));
    await assertFails(getDoc(doc(db('m1'), 'lw_personnel/p-m2')));
    await assertFails(getDocs(collection(db('m1'), 'lw_personnel')));
  });
  it('只能查自己的歷史與處分', async () => {
    await assertSucceeds(getDocs(query(collection(db('m1'), 'lw_leave_history'), where('personId', '==', 'p-m1'))));
    await assertFails(getDocs(query(collection(db('m1'), 'lw_leave_history'), where('personId', '==', 'p-m2'))));
    await assertFails(getDocs(collection(db('m1'), 'lw_leave_history')));
    await assertFails(getDoc(doc(db('m1'), 'lw_punishments/pun-m2')));
    await assertSucceeds(getDoc(doc(db('m2'), 'lw_punishments/pun-m2')));
  });
  it('不可自行改角色、不可寫補登、不可下達處分', async () => {
    await assertFails(updateDoc(doc(db('m1'), 'lw_accounts/u-m1'), { role: 'commander' }));
    await assertFails(setDoc(doc(db('m1'), 'lw_leave_history/S_p-m1_2026_PERSONAL'), {
      personId: 'p-m1', year: 2026, leaveType: 'PERSONAL', kind: 'SUMMARY', days: 2, startDate: null, endDate: null,
      note: '', source: 'MANUAL', createdBy: 'u-m1', createdAt: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(db('m1'), 'lw_punishments/x'), { personId: 'p-m2' }));
  });
});

describe('值星職務與帳號分離：值星不額外取得全連讀取權', () => {
  it('被指派值星的一般帳號仍不可讀他人主檔', async () => {
    await seedDoc(env, 'lw_duty/current', {
      dutyOfficerUids: ['u-m1'], dutyOfficerPersonIds: ['p-m1'], dutyNcoUids: [], dutyNcoPersonIds: [],
      validFrom: new Date(Date.now() - 3_600_000), validUntil: new Date(Date.now() + 3_600_000), updatedBy: 'u-cmd', updatedAt: new Date(),
    });
    await assertSucceeds(getDoc(doc(db('m1'), 'lw_duty/current')));
    await assertFails(getDoc(doc(db('m1'), 'lw_personnel/p-m2')));
  });
  it('只有連長可以指派值星', async () => {
    const data = { dutyOfficerUids: ['u-m1'], dutyOfficerPersonIds: ['p-m1'], dutyNcoUids: [], dutyNcoPersonIds: [], validFrom: new Date(), validUntil: new Date(Date.now() + 86_400_000), updatedAt: serverTimestamp() };
    await assertFails(setDoc(doc(db('hr'), 'lw_duty/current'), { ...data, updatedBy: 'u-hr' }));
    await assertSucceeds(setDoc(doc(db('cmd'), 'lw_duty/current'), { ...data, updatedBy: 'u-cmd' }));
  });
});

describe('假參／管理者／副管理者邊界', () => {
  it('副管理者可讀全連但不可代建檔', async () => {
    await assertSucceeds(getDocs(collection(db('sub'), 'lw_personnel')));
    await assertFails(setDoc(doc(db('sub'), 'lw_personnel/p-new'), newPerson('p-new', false, 'u-sub')));
  });
  it('假參代建檔只能是待核定，不能直接核定', async () => {
    await assertFails(setDoc(doc(db('hr'), 'lw_personnel/p-new'), { ...newPerson('p-new', true, 'u-hr'), createdByMode: 'HR_PROXY' }));
    await assertSucceeds(setDoc(doc(db('hr'), 'lw_personnel/p-new'), newPerson('p-new', false, 'u-hr')));
  });
  it('假參不可寫 approvedProfile（核定權只屬連長）', async () => {
    await seedDoc(env, 'lw_personnel/p-pend', { ...newPerson('p-pend', false, 'u-hr'), createdAt: new Date(), updatedAt: new Date() });
    let snap: Record<string, unknown> | undefined;
    await env.withSecurityRulesDisabled(async (c) => { snap = (await getDoc(doc(c.firestore() as never, 'lw_personnel/p-pend'))).data(); });
    await assertFails(updateDoc(doc(db('hr'), 'lw_personnel/p-pend'), { approvedProfile: snap!.submittedProfile, approvalStatus: 'APPROVED', updatedAt: serverTimestamp(), updatedBy: 'u-hr' }));
    await assertFails(updateDoc(doc(db('mgr'), 'lw_personnel/p-pend'), { approvedProfile: snap!.submittedProfile, approvalStatus: 'APPROVED', updatedAt: serverTimestamp(), updatedBy: 'u-mgr' }));
    await assertSucceeds(updateDoc(doc(db('cmd'), 'lw_personnel/p-pend'), { approvedProfile: snap!.submittedProfile, approvalStatus: 'APPROVED', updatedAt: serverTimestamp(), updatedBy: 'u-cmd' }));
  });
  it('管理者不可下達處分、不可改角色', async () => {
    await assertFails(setDoc(doc(db('mgr'), 'lw_punishments/x'), {
      personId: 'p-m1', type: 'CONFINEMENT', status: 'ACTIVE', reason: '測試', startDate: '2027-01-01', days: 7, endDate: null,
      count: null, remainingCount: null, executedDays: 0, liftReason: null, issuedBy: 'u-mgr', issuedAt: serverTimestamp(), liftedBy: null, liftedAt: null,
    }));
    await assertFails(updateDoc(doc(db('mgr'), 'lw_accounts/u-m1'), { role: 'hr', updatedBy: 'u-mgr', updatedAt: serverTimestamp() }));
  });
  it('期初慰假手動設定僅限 2026（含）以前且假參只能待核定；2027 起連長與假參均禁止手動設定期初慰假', async () => {
    const base2026 = { personId: 'p-m1', year: 2026, comfortQuota: 14, updatedBy: 'u-hr', updatedAt: serverTimestamp() };
    await assertFails(setDoc(doc(db('hr'), 'lw_opening_balances/p-m1_2026'), { ...base2026, carryIn: { compensatory: 0, honor: 0, advanceDebt: 0 }, carryInSource: null, status: 'APPROVED' }));
    await assertFails(setDoc(doc(db('hr'), 'lw_opening_balances/p-m1_2026'), { ...base2026, carryIn: { compensatory: 3, honor: 0, advanceDebt: 0 }, carryInSource: 'CARRYOVER_CONFIRMED', status: 'PENDING' }));
    await assertSucceeds(setDoc(doc(db('hr'), 'lw_opening_balances/p-m1_2026'), { ...base2026, carryIn: { compensatory: 0, honor: 0, advanceDebt: 0 }, carryInSource: null, status: 'PENDING' }));
    await assertSucceeds(setDoc(doc(db('cmd'), 'lw_opening_balances/p-m1_2026'), { ...base2026, comfortQuota: 15, carryIn: { compensatory: 0, honor: 0, advanceDebt: 0 }, carryInSource: null, status: 'APPROVED', updatedBy: 'u-cmd' }));

    // 2027、2028 起不再提供手動設定期初慰假（carryInSource == null 一律拒絕）
    await assertFails(setDoc(doc(db('hr'), 'lw_opening_balances/p-m1_2027'), { personId: 'p-m1', year: 2027, comfortQuota: 14, carryIn: { compensatory: 0, honor: 0, advanceDebt: 0 }, carryInSource: null, status: 'PENDING', updatedBy: 'u-hr', updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(db('cmd'), 'lw_opening_balances/p-m1_2027'), { personId: 'p-m1', year: 2027, comfortQuota: 14, carryIn: { compensatory: 0, honor: 0, advanceDebt: 0 }, carryInSource: null, status: 'APPROVED', updatedBy: 'u-cmd', updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(db('cmd'), 'lw_opening_balances/p-m1_2028'), { personId: 'p-m1', year: 2028, comfortQuota: 21, carryIn: { compensatory: 0, honor: 0, advanceDebt: 0 }, carryInSource: null, status: 'APPROVED', updatedBy: 'u-cmd', updatedAt: serverTimestamp() }));
  });
});

describe('連長權限', () => {
  const pun = (reason: string) => ({
    personId: 'p-m1', type: 'BAN_NIGHTOUT', status: 'ACTIVE', reason, startDate: '2027-01-04', days: 30, endDate: '2027-02-02',
    count: null, remainingCount: null, executedDays: 0, liftReason: null, issuedBy: 'u-cmd', issuedAt: serverTimestamp(), liftedBy: null, liftedAt: null,
  });
  it('下達處分必填事由', async () => {
    await assertFails(setDoc(doc(db('cmd'), 'lw_punishments/p1'), pun('')));
    await assertSucceeds(setDoc(doc(db('cmd'), 'lw_punishments/p2'), pun('違反營規')));
  });
  it('解除處分必填解除事由', async () => {
    await assertFails(updateDoc(doc(db('cmd'), 'lw_punishments/pun-m2'), { status: 'LIFTED', liftReason: '', liftedBy: 'u-cmd', liftedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(db('cmd'), 'lw_punishments/pun-m2'), { status: 'LIFTED', liftReason: '表現良好提前解除', liftedBy: 'u-cmd', liftedAt: serverTimestamp() }));
  });
  it('可改他人角色、不可改自己的角色', async () => {
    await assertSucceeds(updateDoc(doc(db('cmd'), 'lw_accounts/u-m1'), { role: 'hr', updatedBy: 'u-cmd', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db('cmd'), 'lw_accounts/u-cmd'), { role: 'member', updatedBy: 'u-cmd', updatedAt: serverTimestamp() }));
  });
  it('點名簿同步集合：非准假權責角色與非白名單／含敏感欄位一律拒絕', async () => {
    await assertFails(setDoc(doc(db('cmd'), 'rollcall_leave_sync/x'), { a: 1 }));
    await assertFails(setDoc(doc(db('hr'), 'rollcall_leave_sync/WS_1'), {
      schemaVersion: 1, syncId: 'WS_1', rollcallPersonId: 'rc-1', walletPersonId: 'p-m1',
      rollcallStatus: 'LEAVE', startAt: '2026-12-18T16:00:00+08:00', endAt: '2026-12-21T07:30:00+08:00',
      state: 'ACTIVE', revision: 1, notice: null, advisoryOnly: true,
    }));
    await assertFails(setDoc(doc(db('cmd'), 'rollcall_leave_sync/WS_2'), {
      schemaVersion: 1, syncId: 'WS_2', rollcallPersonId: '0911000005', walletPersonId: 'p-m1',
      rollcallStatus: 'LEAVE', startAt: '2026-12-18T16:00:00+08:00', endAt: '2026-12-21T07:30:00+08:00',
      state: 'ACTIVE', revision: 1, notice: null, advisoryOnly: true,
    }));
    await assertSucceeds(setDoc(doc(db('cmd'), 'rollcall_leave_sync/WS_OK'), {
      schemaVersion: 1, syncId: 'WS_OK', rollcallPersonId: 'rc-mem-005', walletPersonId: 'p-m1',
      rollcallStatus: 'LEAVE', startAt: '2026-12-18T16:00:00+08:00', endAt: '2026-12-21T07:30:00+08:00',
      state: 'ACTIVE', revision: 1, notice: null, advisoryOnly: true,
    }));
  });
});

describe('跨年結轉：只有確認後才進入期初', () => {
  beforeEach(async () => {
    await seedDoc(env, 'lw_carryovers/p-m1_2026', {
      personId: 'p-m1', fromYear: 2026, toYear: 2027, proposed: { compensatory: 2, honor: 1, advanceDebt: 0 },
      basis: '紙本假卡', status: 'PROPOSED', proposedBy: 'u-hr', confirmedBy: null, updatedAt: new Date(),
    });
  });
  const opening = (uid: string, carry: { compensatory: number; honor: number; advanceDebt: number }) => ({
    personId: 'p-m1', year: 2027, comfortQuota: 14, carryIn: carry, carryInSource: 'CARRYOVER_CONFIRMED', status: 'APPROVED', updatedBy: uid, updatedAt: serverTimestamp(),
  });
  it('提案未確認時，連長也不能把結轉寫進期初', async () => {
    await assertFails(setDoc(doc(db('cmd'), 'lw_opening_balances/p-m1_2027'), opening('u-cmd', { compensatory: 2, honor: 1, advanceDebt: 0 })));
  });
  it('假參不可確認結轉', async () => {
    await assertFails(updateDoc(doc(db('hr'), 'lw_carryovers/p-m1_2026'), { status: 'CONFIRMED', confirmedBy: 'u-hr', updatedAt: serverTimestamp() }));
  });
  it('連長確認＋同批寫入期初成功；數字不一致則拒絕', async () => {
    const c = db('cmd');
    const bad = writeBatch(c);
    bad.update(doc(c, 'lw_carryovers/p-m1_2026'), { status: 'CONFIRMED', confirmedBy: 'u-cmd', updatedAt: serverTimestamp() });
    bad.set(doc(c, 'lw_opening_balances/p-m1_2027'), opening('u-cmd', { compensatory: 5, honor: 1, advanceDebt: 0 }));
    await assertFails(bad.commit());
    const ok = writeBatch(c);
    ok.update(doc(c, 'lw_carryovers/p-m1_2026'), { status: 'CONFIRMED', confirmedBy: 'u-cmd', updatedAt: serverTimestamp() });
    ok.set(doc(c, 'lw_opening_balances/p-m1_2027'), opening('u-cmd', { compensatory: 2, honor: 1, advanceDebt: 0 }));
    await assertSucceeds(ok.commit());
  });
  it('2027→2028 與 2028→2029 跨年連續結轉均由 Rules 驗證通過', async () => {
    const hr = db('hr');
    const cmd = db('cmd');
    await assertSucceeds(setDoc(doc(hr, 'lw_carryovers/p-m1_2027'), {
      personId: 'p-m1', fromYear: 2027, toYear: 2028, proposed: { compensatory: 3.5, honor: 1, advanceDebt: 0 },
      basis: '2027 年底假卡結算', status: 'PROPOSED', proposedBy: 'u-hr', confirmedBy: null, updatedAt: serverTimestamp(),
    }));
    const b2028 = writeBatch(cmd);
    b2028.update(doc(cmd, 'lw_carryovers/p-m1_2027'), { status: 'CONFIRMED', confirmedBy: 'u-cmd', updatedAt: serverTimestamp() });
    b2028.set(doc(cmd, 'lw_opening_balances/p-m1_2028'), {
      personId: 'p-m1', year: 2028, comfortQuota: 14, carryIn: { compensatory: 3.5, honor: 1, advanceDebt: 0 },
      carryInSource: 'CARRYOVER_CONFIRMED', status: 'APPROVED', updatedBy: 'u-cmd', updatedAt: serverTimestamp(),
    });
    await assertSucceeds(b2028.commit());

    await assertSucceeds(setDoc(doc(hr, 'lw_carryovers/p-m1_2028'), {
      personId: 'p-m1', fromYear: 2028, toYear: 2029, proposed: { compensatory: 1.5, honor: 0.5, advanceDebt: 0.5 },
      basis: '2028 年底假卡結算', status: 'PROPOSED', proposedBy: 'u-hr', confirmedBy: null, updatedAt: serverTimestamp(),
    }));
    const b2029 = writeBatch(cmd);
    b2029.update(doc(cmd, 'lw_carryovers/p-m1_2028'), { status: 'CONFIRMED', confirmedBy: 'u-cmd', updatedAt: serverTimestamp() });
    b2029.set(doc(cmd, 'lw_opening_balances/p-m1_2029'), {
      personId: 'p-m1', year: 2029, comfortQuota: 14, carryIn: { compensatory: 1.5, honor: 0.5, advanceDebt: 0.5 },
      carryInSource: 'CARRYOVER_CONFIRMED', status: 'APPROVED', updatedBy: 'u-cmd', updatedAt: serverTimestamp(),
    });
    await assertSucceeds(b2029.commit());
  });
  it('一鍵結轉：連長一次送出＋確認寫入期初（含更新假參原提案）；假參只送提案', async () => {
    const cmd = db('cmd');
    const r = await oneClickCarryover(cmd, [
      { personId: 'p-m1', fromYear: 2026, proposed: { compensatory: 2.5, honor: 1, advanceDebt: 0 }, exists: true },
      { personId: 'p-m2', fromYear: 2026, proposed: { compensatory: 0, honor: 0, advanceDebt: 1.5 }, exists: false },
    ], '系統依 2026 年底存摺自動試算', 'u-cmd', true, new Map());
    expect(r.proposed.failureCount).toBe(0);
    expect(r.confirmed?.successCount).toBe(2);
    expect((await getDoc(doc(cmd, 'lw_carryovers/p-m1_2026'))).data()?.status).toBe('CONFIRMED');
    expect((await getDoc(doc(cmd, 'lw_opening_balances/p-m1_2027'))).data()?.carryIn).toEqual({ compensatory: 2.5, honor: 1, advanceDebt: 0 });
    expect((await getDoc(doc(cmd, 'lw_opening_balances/p-m2_2027'))).data()?.carryIn.advanceDebt).toBe(1.5);

    const hr = db('hr');
    const h = await oneClickCarryover(hr, [{ personId: 'p-m1', fromYear: 2027, proposed: { compensatory: 1, honor: 0, advanceDebt: 0 }, exists: false }],
      '系統依 2027 年底存摺自動試算', 'u-hr', false, new Map());
    expect(h.confirmed).toBeNull();
    expect((await getDoc(doc(hr, 'lw_carryovers/p-m1_2027'))).data()?.status).toBe('PROPOSED');
    expect((await getDoc(doc(hr, 'lw_opening_balances/p-m1_2028'))).exists()).toBe(false);
  });
});

describe('後台假別額度（lw_rule_status/QUOTA_*）', () => {
  const quota = (days: number) => ({ confirmed: true, days, updatedBy: 'x', updatedAt: serverTimestamp() });
  it('連長可設定病假 28 日；假參不可；一般規則不可帶日數；日數須在 0.5～400', async () => {
    await assertSucceeds(setDoc(doc(db('cmd'), 'lw_rule_status/QUOTA_SICK'), { ...quota(28), updatedBy: U.cmd.uid }));
    await assertFails(setDoc(doc(db('hr'), 'lw_rule_status/QUOTA_SICK'), { ...quota(28), updatedBy: U.hr.uid }));
    await assertFails(setDoc(doc(db('cmd'), 'lw_rule_status/PENDING_SICK_QUOTA'), { ...quota(28), updatedBy: U.cmd.uid }));
    await assertFails(setDoc(doc(db('cmd'), 'lw_rule_status/QUOTA_SICK'), { ...quota(999), updatedBy: U.cmd.uid }));
    await assertSucceeds(setDoc(doc(db('cmd'), 'lw_rule_status/QUOTA_SICK'), { confirmed: false, updatedBy: U.cmd.uid, updatedAt: serverTimestamp() }));
  });
  it('個別年度額度 QUOTA_<假別>_<年>：連長可設、可刪（恢復預設）；假參不可', async () => {
    await assertSucceeds(setDoc(doc(db('cmd'), 'lw_rule_status/QUOTA_SICK_2027'), { ...quota(30), updatedBy: U.cmd.uid }));
    await assertFails(setDoc(doc(db('hr'), 'lw_rule_status/QUOTA_SICK_2028'), { ...quota(30), updatedBy: U.hr.uid }));
    await assertFails(deleteDoc(doc(db('hr'), 'lw_rule_status/QUOTA_SICK_2027')));
    await assertSucceeds(deleteDoc(doc(db('cmd'), 'lw_rule_status/QUOTA_SICK_2027')));
    await assertFails(deleteDoc(doc(db('cmd'), 'lw_rule_status/QUOTA_SICK')));
  });
});

describe('點名簿同步 rollcall_leave_sync 公假欄位', () => {
  const base = {
    schemaVersion: 1, syncId: 'LR_off1', rollcallPersonId: 'rc-1', walletPersonId: 'p-m1', rollcallStatus: 'OFFICIAL',
    startAt: '2027-01-05T08:00:00+08:00', endAt: '2027-01-05T17:00:00+08:00', state: 'ACTIVE', revision: 1, notice: null, advisoryOnly: true,
  };
  it('公假可帶去敏事由（12 欄）；含手機、超過 40 字、或非公假帶事由皆拒絕', async () => {
    const ref = (id: string) => doc(db('cmd'), 'rollcall_leave_sync/' + id);
    await assertSucceeds(setDoc(ref('LR_off1'), { ...base, officialNote: '赴營部支援演習' }));
    await assertSucceeds(setDoc(ref('LR_off2'), { ...base, syncId: 'LR_off2', officialNote: null }));
    await assertSucceeds(setDoc(ref('LR_off3'), { ...base, syncId: 'LR_off3' }));
    await assertFails(setDoc(ref('LR_off4'), { ...base, syncId: 'LR_off4', officialNote: '聯絡0912345678' }));
    await assertFails(setDoc(ref('LR_off5'), { ...base, syncId: 'LR_off5', officialNote: '甲'.repeat(41) }));
    await assertFails(setDoc(ref('LR_off6'), { ...base, syncId: 'LR_off6', rollcallStatus: 'LEAVE', officialNote: '病假' }));
    await assertFails(setDoc(doc(db('hr'), 'rollcall_leave_sync/LR_off7'), { ...base, syncId: 'LR_off7', officialNote: '赴營部' }));
  });
});

describe('全連提早放假 lw_early_release', () => {
  const d = (over: Record<string, unknown>) => ({ date: '2027-02-05', departTime: '12:00', note: '春節連假', status: 'PENDING', proposedBy: 'u-hr', approvedBy: null, updatedBy: 'u-hr', updatedAt: serverTimestamp(), ...over });
  it('假參只能提議；連長可直接核定或核定提議；一般人只能讀', async () => {
    await assertFails(setDoc(doc(db('hr'), 'lw_early_release/2027-02-05'), d({ status: 'APPROVED', approvedBy: 'u-hr' })));
    await assertSucceeds(setDoc(doc(db('hr'), 'lw_early_release/2027-02-05'), d({})));
    await assertFails(updateDoc(doc(db('hr'), 'lw_early_release/2027-02-05'), { status: 'APPROVED', approvedBy: 'u-hr', updatedBy: 'u-hr', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(db('cmd'), 'lw_early_release/2027-02-05'), { status: 'APPROVED', approvedBy: 'u-cmd', updatedBy: 'u-cmd', updatedAt: serverTimestamp() }));
    await assertSucceeds(getDoc(doc(db('m1'), 'lw_early_release/2027-02-05')));
    await assertFails(setDoc(doc(db('m1'), 'lw_early_release/2027-02-06'), d({ date: '2027-02-06', proposedBy: 'u-m1', updatedBy: 'u-m1' })));
    await assertSucceeds(setDoc(doc(db('cmd'), 'lw_early_release/2027-02-12'), d({ date: '2027-02-12', status: 'APPROVED', proposedBy: 'u-cmd', approvedBy: 'u-cmd', updatedBy: 'u-cmd' })));
    await assertFails(setDoc(doc(db('cmd'), 'lw_early_release/2027-02-13'), d({ date: '2027-02-13', departTime: '20:00', status: 'APPROVED', proposedBy: 'u-cmd', approvedBy: 'u-cmd', updatedBy: 'u-cmd' })));
    await assertFails(deleteDoc(doc(db('hr'), 'lw_early_release/2027-02-12')));
    // 核定後連長可改時間、可刪除；假參不行；不能趁改時間動說明或填怪時間
    const edit = (k: 'cmd' | 'hr', o: object) => updateDoc(doc(db(k), 'lw_early_release/2027-02-12'), { status: 'APPROVED', approvedBy: `u-${k}`, updatedBy: `u-${k}`, updatedAt: serverTimestamp(), ...o });
    await assertFails(edit('hr', { departTime: '10:00' }));
    await assertFails(edit('cmd', { departTime: '20:00' }));
    await assertFails(edit('cmd', { note: '改說明' }));
    await assertSucceeds(edit('cmd', { departTime: '10:00' }));
    await assertSucceeds(deleteDoc(doc(db('cmd'), 'lw_early_release/2027-02-12')));
  });
});

describe('預假折抵 lw_advance_offsets', () => {
  const o = (over: Record<string, unknown>) => ({
    personId: 'p-m1', personDisplayName: '人員甲', year: 2027, comfort: 1, compensatory: 0.5, honor: 0, status: 'PENDING',
    createdBy: 'u-m1', decidedBy: null, rejectReason: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp(), ...over,
  });
  it('本人可送、別人不能代別人送（假參可代填）；只有連長能核定；本人只看得到自己的', async () => {
    await assertSucceeds(setDoc(doc(db('m1'), 'lw_advance_offsets/a1'), o({})));
    await assertFails(setDoc(doc(db('m2'), 'lw_advance_offsets/a2'), o({ createdBy: 'u-m2' })));
    await assertFails(setDoc(doc(db('m1'), 'lw_advance_offsets/a3'), o({ status: 'APPROVED' })));
    await assertFails(setDoc(doc(db('m1'), 'lw_advance_offsets/a4'), o({ comfort: 0.3 })));
    await assertFails(setDoc(doc(db('m1'), 'lw_advance_offsets/a5'), o({ comfort: 0, compensatory: 0 })));
    await assertSucceeds(setDoc(doc(db('hr'), 'lw_advance_offsets/a6'), o({ createdBy: 'u-hr' })));
    await assertFails(getDoc(doc(db('m2'), 'lw_advance_offsets/a1')));
    await assertSucceeds(getDoc(doc(db('m1'), 'lw_advance_offsets/a1')));
    await assertSucceeds(getDocs(query(collection(db('m1'), 'lw_advance_offsets'), where('personId', '==', 'p-m1'))));
    await assertFails(updateDoc(doc(db('m1'), 'lw_advance_offsets/a1'), { status: 'APPROVED', decidedBy: 'u-m1', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db('hr'), 'lw_advance_offsets/a1'), { status: 'APPROVED', decidedBy: 'u-hr', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(db('cmd'), 'lw_advance_offsets/a1'), { status: 'APPROVED', decidedBy: 'u-cmd', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db('m1'), 'lw_advance_offsets/a1'), { status: 'CANCELLED', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db('cmd'), 'lw_advance_offsets/a6'), { status: 'REJECTED', decidedBy: 'u-cmd', rejectReason: '', updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(db('m1'), 'lw_advance_offsets/a6'), { status: 'CANCELLED', updatedAt: serverTimestamp() }));
  });
});
