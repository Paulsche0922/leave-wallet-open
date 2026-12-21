import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getCountFromServer, getDocs, query, where } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, U } from './helpers';
import { previewPersonnelCsv } from '../../src/utils/csvImportEngine';
import { generateRosterCsv } from '../../src/utils/testRosterGenerator';
import { approvePersons, importPersonnel } from '../../src/services/personnelService';
import { importHistory } from '../../src/services/ledgerService';
import { approveHistoryProposal, submitHistoryProposals, type HistoryProposal } from '../../src/services/historyProposalService';
import { previewHistoryCsv } from '../../src/utils/historyImportEngine';
import { commitGroupsInChunks } from '../../src/services/firestoreBatchWriter';
import type { Personnel } from '../../src/types/models';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const N = 650;

describe('批次匯入超過 500 筆（自動分批＋成功／失敗筆數）', () => {
  it(`假參匯入 ${N} 筆 → 全數待核定；連長整批核定`, async () => {
    const hr = asUser(env, U.hr.uid, U.hr.phone);
    const preview = previewPersonnelCsv(generateRosterCsv(N, { seed: 7, withOpening: true }), { phones: new Set(), rollcallIds: new Set() });
    expect(preview.okCount).toBe(N);
    const report = await importPersonnel(hr, preview.rows.map((r) => r.value!), { uid: U.hr.uid, role: 'hr' });
    expect(report.failureCount).toBe(0);
    expect(report.successCount).toBe(N);
    expect(report.batchesCommitted).toBeGreaterThanOrEqual(2);

    const pending = await getDocs(query(collection(hr, 'lw_personnel'), where('approvalStatus', '==', 'PENDING')));
    expect(pending.size).toBe(N);

    const cmd = asUser(env, U.cmd.uid, U.cmd.phone);
    const persons = pending.docs.map((d) => d.data() as Personnel);
    const approve = await approvePersons(cmd, persons, U.cmd.uid);
    expect(approve.successCount).toBe(N);
    const approved = await getCountFromServer(query(collection(cmd, 'lw_personnel'), where('approvalStatus', '==', 'APPROVED')));
    expect(approved.data().count).toBe(N + Object.keys(U).length);
  });

  it('批內混入會被 Rules 拒絕的列 → 逐筆隔離，正確回報失敗筆數', async () => {
    const hr = asUser(env, U.cmd.uid, U.cmd.phone);
    const good = Array.from({ length: 30 }, (_, i) => ({ key: `ok-${i}`, ops: [{ type: 'set' as const, ref: doc(hr, 'lw_leave_history', `S_p-m1_${2000 + i}_SICK`), data: {
      personId: 'p-m1', year: 2000 + i, leaveType: 'SICK', kind: 'SUMMARY', days: 2, startDate: null, endDate: null, note: '', source: 'IMPORT', createdBy: U.cmd.uid, createdAt: new Date(),
    } }] }));
    // createdAt 不是 request.time → Rules 應拒絕；改為 serverTimestamp 才會通過
    const { serverTimestamp } = await import('firebase/firestore');
    good.forEach((g) => { g.ops[0].data.createdAt = serverTimestamp() as never; });
    const bad = [{ key: 'bad-1', ops: [{ type: 'set' as const, ref: doc(hr, 'lw_leave_history', 'S_p-m1_2026_NOPE'), data: { personId: 'p-m1', year: 2026, leaveType: 'NOPE' } }] }];
    const report = await commitGroupsInChunks(hr, [...good.slice(0, 15), ...bad, ...good.slice(15)], { maxOps: 10 });
    expect(report.successCount).toBe(30);
    expect(report.failureCount).toBe(1);
    expect(report.failures[0].key).toBe('bad-1');
  });

  it('2026 日數補登匯入：只計日數不填次數；請 3 天記 3 日，重複或合計／明細衝突列被擋下', async () => {
    const hr = asUser(env, U.hr.uid, U.hr.phone);
    const csv = ['手機,年度,假別,天數,起日,迄日,備註',
      `${U.m1.phone},2026,事假,3,,,紙本年度合計請3天記3日`,
      `${U.m1.phone},2026,事假,4,,,重複的合計`,
      `${U.m1.phone},2026,補假,,2026/03/02,2026/03/04,留白天數自動依起訖計3日`,
      `${U.m1.phone},2026,補假,1,,,與明細衝突的合計`,
      `${U.m2.phone},2026,病假,2.5,,,`].join('\n');
    const people = { byPhone: new Map(Object.values(U).map((u) => [u.phone, u.personId])), byId: new Set(Object.values(U).map((u) => u.personId)) };
    const pv = previewHistoryCsv(csv, people, [], 2026);
    expect(pv.okCount).toBe(3);
    expect(pv.duplicateCount).toBe(2);
    // 假參不能直接寫補登紀錄：送出補登送審單，連長核定後才寫入
    const okRows = pv.rows.filter((r) => r.status === 'OK').map((r) => r.value!);
    const direct = await importHistory(hr, okRows, U.hr.uid);
    expect(direct.successCount).toBe(0);
    const sub = await submitHistoryProposals(hr, { sets: okRows, note: '紙本假卡', nameOf: (id) => id }, U.hr.uid);
    expect(sub.successCount).toBe(2); // 依人員拆成 2 張（m1、m2）
    const cmd = asUser(env, U.cmd.uid, U.cmd.phone);
    const props = await getDocs(query(collection(cmd, 'lw_history_proposals'), where('status', '==', 'PENDING')));
    expect(props.size).toBe(2);
    await expect(approveHistoryProposal(hr, { id: props.docs[0].id, ...props.docs[0].data() } as HistoryProposal, U.hr.uid)).rejects.toThrow();
    for (const d of props.docs) await approveHistoryProposal(cmd, { id: d.id, ...d.data() } as HistoryProposal, U.cmd.uid);
    const after = await getDocs(query(collection(cmd, 'lw_history_proposals'), where('status', '==', 'APPROVED')));
    expect(after.size).toBe(2);
    const m1 = asUser(env, U.m1.uid, U.m1.phone);
    const mine = await getDocs(query(collection(m1, 'lw_leave_history'), where('personId', '==', 'p-m1')));
    const personal = mine.docs.find((d) => d.id === 'S_p-m1_2026_PERSONAL')!.data();
    expect('count' in personal).toBe(false);
    expect(personal.days).toBe(3);
    const compDetail = mine.docs.find((d) => d.id === 'D_p-m1_COMPENSATORY_2026-03-02_2026-03-04')!.data();
    expect(compDetail.days).toBe(3);
  });

  it('模擬 2028 年：不改程式即可用當年（2028）匯入名冊期初與休假資料並查閱', async () => {
    const now2028 = new Date('2028-03-15T10:00:00+08:00');
    const cmd = asUser(env, U.cmd.uid, U.cmd.phone);
    const rosterCsv = generateRosterCsv(3, { seed: 28, withOpening: true, baseYear: 2028, phonePrefix: '0988' });
    const pv = previewPersonnelCsv(rosterCsv, { phones: new Set(), rollcallIds: new Set() }, { now: now2028 });
    expect(pv.okCount).toBe(3);
    expect(pv.rows.every((r) => r.value?.openingYear === 2028)).toBe(true);
    const rep = await importPersonnel(cmd, pv.rows.map((r) => r.value!), { uid: U.cmd.uid, role: 'commander' });
    expect(rep.successCount).toBe(3);

    // 2027 起不再手動建立期初慰假（慰假由個人基本資料逐年自動計算），故 2028 匯入不寫入無結轉之手動期初文件
    const openings2028 = await getDocs(query(collection(cmd, 'lw_opening_balances'), where('year', '==', 2028)));
    expect(openings2028.size).toBe(0);

    const people = { byPhone: new Map(Object.values(U).map((u) => [u.phone, u.personId])), byId: new Set(Object.values(U).map((u) => u.personId)) };
    const hist2028 = `手機,假別,天數,起日,迄日,備註\n${U.m1.phone},慰勞假,2,2028-02-10,2028-02-11,2028休假`;
    const hpv = previewHistoryCsv(hist2028, people, [], { now: now2028 });
    expect(hpv.okCount).toBe(1);
    expect(hpv.rows[0].value?.year).toBe(2028);
    const hrep = await importHistory(cmd, [hpv.rows[0].value!], U.cmd.uid);
    expect(hrep.successCount).toBe(1);

    const m1 = asUser(env, U.m1.uid, U.m1.phone);
    const m1Hist2028 = await getDocs(query(collection(m1, 'lw_leave_history'), where('personId', '==', 'p-m1'), where('year', '==', 2028)));
    expect(m1Hist2028.size).toBe(1);
    expect(m1Hist2028.docs[0].data().days).toBe(2);
  });
});
