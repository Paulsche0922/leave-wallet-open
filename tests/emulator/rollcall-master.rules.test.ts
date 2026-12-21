import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp, updateDoc, type Firestore } from 'firebase/firestore';
import { createRosterPerson, pushRosterIdentity, syncRosterFromWallet } from '../../src/services/rollcallRosterWriter';

/** 存摺寫回點名簿名冊，套用點名簿自己的規則。需指定點名簿規則檔：ROLLCALL_RULES=<點名簿>/firestore.rules */
const RULES = process.env.ROLLCALL_RULES;
describe.skipIf(!RULES)('存摺 → 點名簿名冊（點名簿規則）', () => {
  let env: RulesTestEnvironment;
  const rc = () => env.authenticatedContext('anon', { firebase: { sign_in_provider: 'anonymous' } } as never).firestore() as unknown as Firestore;
  const entry = (name: string, rank: string, category: string, o: object = {}) => ({ name, rank, category, squad: '第二班', female: true, active: true, order: 1, updatedAt: Timestamp.now(), ...o });
  beforeAll(async () => {
    const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
    env = await initializeTestEnvironment({ projectId: 'demo-rollcall-master', firestore: { rules: readFileSync(RULES!, 'utf8'), host, port: Number(port) } });
  });
  afterAll(async () => { await env.cleanup(); });
  beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (c) => {
      const db = c.firestore() as unknown as Firestore;
      await setDoc(doc(db, 'roster/p1'), entry('測試甲', '上兵', '士兵'));
      await setDoc(doc(db, 'roster/p2'), entry('測試乙', '一兵', '士兵'));
      await setDoc(doc(db, 'roster/p3'), entry('測試丙', '一兵', '士兵', { active: false }));
    });
  });
  const t = (id: string, name: string, rank: string, department = '第二班') => ({ rollcallPersonId: id, identity: { name, rank, department } });

  it('改名＋升階＋換班組：只動這幾欄並留歷史；再跑一次不重寫', async () => {
    expect((await pushRosterIdentity(rc(), t('p1', '測試甲改', '下士', '勤務組'))).problem).toBeNull();
    expect((await getDoc(doc(rc(), 'roster/p1'))).data()).toMatchObject({ name: '測試甲改', rank: '下士', category: '士官', squad: '勤務組', female: true, active: true, order: 1 });
    expect(await pushRosterIdentity(rc(), t('p1', '測試甲改', '下士', '勤務組'))).toEqual({ detail: null, problem: null });
    const h = await getDocs(collection(rc(), 'history'));
    expect(h.docs.map((d) => [d.data().type, d.data().device])).toEqual([['名單資料更新', '休假存摺']]);
  });
  it('點名簿頁面不能改名冊；存摺帶性別進去才會改性別', async () => {
    await assertFails(updateDoc(doc(rc(), 'roster/p1'), { squad: '勤務組', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(rc(), 'roster/p1'), { female: false, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(rc(), 'roster/p1'), { active: false, updatedAt: serverTimestamp() }));
    expect((await syncRosterFromWallet(rc(), [t('p1', '測試甲', '上兵')])).updated).toEqual([]);
    const male = t('p1', '測試甲', '上兵');
    expect((await syncRosterFromWallet(rc(), [{ ...male, identity: { ...male.identity, gender: 'MALE' } }])).updated).toEqual(['上兵 測試甲：性別 女 → 男（依休假存摺更新）']);
    expect((await getDoc(doc(rc(), 'roster/p1'))).data()).toMatchObject({ female: false, active: true });
  });
  it('離退移除、回鍋恢復、新人加入；重按不會變兩個人', async () => {
    const one = t('p1', '測試甲', '上兵');
    expect((await syncRosterFromWallet(rc(), [{ ...one, archived: true }])).updated).toHaveLength(1);
    expect((await syncRosterFromWallet(rc(), [{ ...one, archived: true }])).updated).toEqual([]);
    expect((await getDoc(doc(rc(), 'roster/p1'))).data()!.active).toBe(false);
    expect((await syncRosterFromWallet(rc(), [one])).updated).toEqual(['上兵 測試甲：回到名冊（依休假存摺更新）']);
    const n = { name: '測試新', rank: '二等兵', department: '勤務組', gender: 'FEMALE' as const };
    expect(await createRosterPerson(rc(), 'abc', n)).toBe('w_abc');
    await createRosterPerson(rc(), 'abc', n);
    expect((await getDoc(doc(rc(), 'roster/w_abc'))).data()).toMatchObject({ name: '測試新', rank: '二兵', category: '士兵', squad: '勤務組', female: true, active: true });
    await expect(createRosterPerson(rc(), 'xyz', n)).rejects.toThrow('點名簿已有另一位 二兵 測試新');
    const h = await getDocs(collection(rc(), 'history'));
    expect(h.docs.map((d) => d.data().type).sort()).toEqual(['名單刪除', '名單新增', '名單新增']);
  });
  it('整批只寫有差異的；同名同階、不存在、重複對應都不寫', async () => {
    expect((await pushRosterIdentity(rc(), t('p1', '測試乙', '一兵'))).problem).toBe('點名簿已有另一位 一兵 測試乙');
    expect((await pushRosterIdentity(rc(), t('p9', '測試丁', '上兵'))).problem).toBe('點名簿名冊找不到這個人');
    const r = await syncRosterFromWallet(rc(), [t('p1', '測試甲', '上兵'), t('p2', '測試乙', '上等兵')]);
    expect(r).toEqual({ updated: ['上兵 測試乙：級職 一兵 → 上兵（依休假存摺更新）'], problems: [] });
    expect((await syncRosterFromWallet(rc(), [t('p1', '甲一', '上兵'), t('p1', '甲二', '上兵')])).updated).toEqual([]);
  });
});
