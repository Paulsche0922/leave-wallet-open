import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { addDoc, collection, doc, getDoc, getDocs, query, serverTimestamp, Timestamp, updateDoc, where } from 'firebase/firestore';
import {
  approveNightOutBans, proposeNightOutBans, rejectNightOutBans, withdrawNightOutBan, type NightOutBanProposal,
} from '../../src/services/nightOutBanProposalService';
import { asUser, makeEnv, seedBase, seedDoc, U } from './helpers';

/** 禁止外散宿：假參／當期值星提出（留名）→ 連長核准才寫入處分；其他人不能提出、不能冒名、不能自己核准 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });

const NAMES: Record<string, string> = { 'p-hr': '中士 陳假參', 'p-m1': '上兵 王小明', 'p-m2': '上兵 李大華', 'p-cmd': '上尉 林連長', 'p-mgr': '中尉 管理者' };
beforeEach(async () => {
  await env.clearFirestore(); await seedBase(env);
  for (const [pid, name] of Object.entries(NAMES)) {
    await seedDoc(env, `lw_public_roster/${pid}`, { personId: pid, personDisplayName: name, department: '一排', rankTier: 'ENLISTED', employmentStatus: 'ACTIVE', isApproved: true });
  }
  // m1 為當期值星官
  await seedDoc(env, 'lw_duty/current', {
    dutyOfficerUids: [U.m1.uid], dutyOfficerPersonIds: [U.m1.personId], dutyNcoUids: [], dutyNcoPersonIds: [],
    validFrom: Timestamp.fromMillis(Date.now() - 3_600_000), validUntil: Timestamp.fromMillis(Date.now() + 86_400_000),
    updatedBy: U.cmd.uid, updatedAt: Timestamp.now(),
  });
});
const as = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const target = [{ personId: 'p-m2', personDisplayName: NAMES['p-m2'], department: '一排' }];
const propose = (k: keyof typeof U, label: '假參' | '值星官' | '值星班長', name = NAMES[U[k].personId], people = target) =>
  proposeNightOutBans(as(k), { people, days: 7, startDate: '2027-01-08', reason: '內務複檢未過', proposer: { uid: U[k].uid, personId: U[k].personId, name, label } });
async function pendingAsCmd(): Promise<NightOutBanProposal[]> {
  const snap = await getDocs(query(collection(as('cmd'), 'lw_nightout_ban_proposals'), where('status', '==', 'PENDING')));
  return snap.docs.map((d) => ({ id: d.id, ...d.data(), createdAtMs: null } as unknown as NightOutBanProposal));
}

describe('lw_nightout_ban_proposals', () => {
  it('假參、當期值星官可提出；連長、管理者、一般人不可', async () => {
    await assertSucceeds(propose('hr', '假參'));
    await assertSucceeds(propose('m1', '值星官'));
    await assertFails(propose('cmd', '假參'));
    await assertFails(propose('mgr', '假參'));
    await assertFails(propose('m2', '值星官', NAMES['p-m2'], [{ personId: 'p-m1', personDisplayName: NAMES['p-m1'], department: '一排' }]));
    await assertFails(propose('m1', '值星班長')); // 身分標籤須與值星名單一致
  });
  it('不能冒名（姓名須與公開名冊一致）', async () => {
    await assertFails(propose('hr', '假參', '上尉 林連長'));
  });
  it('連長核准：同批寫入正式處分，事由附提出人', async () => {
    await propose('hr', '假參');
    const [p] = await pendingAsCmd();
    await assertSucceeds(approveNightOutBans(as('cmd'), U.cmd.uid, [p], '2027-01-08'));
    const after = (await getDoc(doc(as('cmd'), `lw_nightout_ban_proposals/${p.id}`))).data()!;
    expect(after.status).toBe('APPROVED');
    const pun = (await getDoc(doc(as('cmd'), `lw_punishments/${after.punishmentId}`))).data()!;
    expect(pun.type).toBe('BAN_NIGHTOUT');
    expect(pun.reason).toContain('假參 中士 陳假參 提出');
  });
  it('假參不能自己核准；連長退回須寫原因；提出人可撤回', async () => {
    await propose('hr', '假參');
    const [p] = await pendingAsCmd();
    await assertFails(updateDoc(doc(as('hr'), `lw_nightout_ban_proposals/${p.id}`), { status: 'APPROVED', decidedBy: U.hr.uid, decidedAt: serverTimestamp() }));
    await assertFails(approveNightOutBans(as('hr'), U.hr.uid, [p], '2027-01-08'));
    await expect(rejectNightOutBans(as('cmd'), U.cmd.uid, [p], '')).rejects.toThrow();
    await assertSucceeds(rejectNightOutBans(as('cmd'), U.cmd.uid, [p], '情節輕微'));
    await propose('m1', '值星官');
    const [q] = await pendingAsCmd();
    await assertFails(withdrawNightOutBan(as('hr'), q));
    await assertSucceeds(withdrawNightOutBan(as('m1'), q));
  });
  it('值星只讀得到自己提出的，假參可讀全部待核准（唯讀通知），一般人讀不到', async () => {
    await propose('m1', '值星官');
    await assertSucceeds(getDocs(query(collection(as('m1'), 'lw_nightout_ban_proposals'), where('proposerUid', '==', U.m1.uid))));
    const hrSnap = await assertSucceeds(getDocs(query(collection(as('hr'), 'lw_nightout_ban_proposals'), where('status', '==', 'PENDING'))));
    expect(hrSnap.docs).toHaveLength(1);
    await assertFails(getDocs(query(collection(as('m2'), 'lw_nightout_ban_proposals'), where('status', '==', 'PENDING'))));
  });
  it('不能直接寫入已核准或偽造欄位', async () => {
    await assertFails(addDoc(collection(as('hr'), 'lw_nightout_ban_proposals'), {
      personId: 'p-m2', personDisplayName: NAMES['p-m2'], department: '一排', days: 7, startDate: '2027-01-08', reason: '內務複檢未過',
      status: 'APPROVED', proposerUid: U.hr.uid, proposerPersonId: U.hr.personId, proposerName: NAMES['p-hr'], proposerRoleLabel: '假參',
      createdAt: serverTimestamp(), decidedBy: null, decidedAt: null, decisionNote: '', punishmentId: null,
    }));
  });
});
