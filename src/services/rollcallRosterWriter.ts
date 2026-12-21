import { collection, doc, getDocs, query, runTransaction, serverTimestamp, where, type Firestore } from 'firebase/firestore';
import { USE_EMULATOR } from '../config/firebase';
import { rollcallPatch, type MasterIdentity } from '../utils/rollcallMaster';
import { openRollcallDb, toRosterEntry } from './rollcallRosterSource';

/**
 * 點名簿名冊以休假存摺為主：姓名、級職、班組、性別、新增、移除都從這裡寫進點名簿 roster。
 * - 每次寫入都蓋上當下的 walletAt；點名簿規則只收有蓋章的寫入，點名簿頁面本身不能改名冊。
 * - 移除＝active:false（資料保留）；每次異動寫一筆點名簿修改歷史；不碰點名回報。
 * - 已送出的點名回報保留送出當時的姓名級職，不回改。
 */
export interface MasterTarget {
  rollcallPersonId: string;
  identity: MasterIdentity;
  /** 已離退／調出：從點名簿移除 */
  archived?: boolean;
}
export interface RosterPushResult { updated: string[]; problems: string[] }
type PushOne = { detail: string | null; problem: string | null };

const stamp = () => ({ walletAt: serverTimestamp(), updatedAt: serverTimestamp() });
const historyDoc = (type: '名單新增' | '名單刪除' | '名單資料更新', detail: string) => ({ type, detail, time: serverTimestamp(), device: '休假存摺', source: 'app' });

/** 同級職同姓名的另一人已在名冊時不寫：點名簿會把後面那位當成重複而不顯示 */
async function hasTwin(rc: Firestore, name: string, rank: string, exceptId: string): Promise<boolean> {
  const same = await getDocs(query(collection(rc, 'roster'), where('name', '==', name)));
  return same.docs.some((d) => d.id !== exceptId && d.data().active === true && d.data().rank === rank);
}

export async function pushRosterIdentity(rc: Firestore, t: MasterTarget): Promise<PushOne> {
  if (t.archived) return { detail: await deactivateRosterPerson(rc, t.rollcallPersonId), problem: null };
  // patch 對空白資料算一次，取得要寫的完整欄位
  const want = rollcallPatch(t.identity, { name: '', rank: '', squad: '' });
  if (!want.patch) return { detail: null, problem: want.problem };
  const { name, rank } = want.patch.fields;
  const twin = await hasTwin(rc, name, rank, t.rollcallPersonId);
  return runTransaction(rc, async (tx): Promise<PushOne> => {
    const ref = doc(rc, 'roster', t.rollcallPersonId);
    const snap = await tx.get(ref);
    const cur = snap.exists() ? toRosterEntry(snap.id, snap.data()) : null;
    if (!cur) return { detail: null, problem: '點名簿名冊找不到這個人' };
    const { patch } = rollcallPatch(t.identity, cur);
    if (!patch && cur.active) return { detail: null, problem: null };
    if (twin) return { detail: null, problem: `點名簿已有另一位 ${rank} ${name}` };
    const detail = [!cur.active && `${rank} ${name}：回到名冊（依休假存摺更新）`, patch?.detail].filter(Boolean).join('；');
    tx.update(ref, { ...patch?.fields, active: true, ...stamp() });
    tx.set(doc(collection(rc, 'history')), historyDoc(cur.active ? '名單資料更新' : '名單新增', detail));
    return { detail, problem: null };
  });
}

/** 新增到點名簿名冊；文件 ID 由存摺人員 ID 推出，重按不會變成兩個人 */
export async function createRosterPerson(rc: Firestore, personId: string, identity: MasterIdentity & { gender: 'MALE' | 'FEMALE' }): Promise<string> {
  const id = `w_${personId}`;
  const { patch, problem } = rollcallPatch(identity, { name: '', rank: '', squad: '' });
  if (!patch) throw new Error(problem ?? '資料不完整');
  const { name, rank, category, squad } = patch.fields;
  if (await hasTwin(rc, name, rank, id)) throw new Error(`點名簿已有另一位 ${rank} ${name}`);
  await runTransaction(rc, async (tx) => {
    const ref = doc(rc, 'roster', id);
    const snap = await tx.get(ref);
    if (snap.exists() && snap.data().active === true) return;
    tx.set(ref, { name, rank, category, squad, female: identity.gender === 'FEMALE', active: true, order: Date.now(), ...stamp() });
    tx.set(doc(collection(rc, 'history')), historyDoc('名單新增', `${squad} 新增 ${rank} ${name}（依休假存摺）`));
  });
  return id;
}

/** 從點名簿名冊移除；已不在名冊回傳 null */
export async function deactivateRosterPerson(rc: Firestore, rosterId: string): Promise<string | null> {
  return runTransaction(rc, async (tx) => {
    const ref = doc(rc, 'roster', rosterId);
    const snap = await tx.get(ref);
    const cur = snap.exists() ? toRosterEntry(snap.id, snap.data()) : null;
    if (!cur?.active) return null;
    const detail = `移除 ${cur.rank} ${cur.name}（原在 ${cur.squad}，依休假存摺）`;
    tx.update(ref, { active: false, ...stamp() });
    tx.set(doc(collection(rc, 'history')), historyDoc('名單刪除', detail));
    return detail;
  });
}

function noRollcallInEmulator() { if (USE_EMULATOR) throw new Error('本機模擬器沒有點名簿'); }
export async function addToRollcall(personId: string, identity: MasterIdentity & { gender: 'MALE' | 'FEMALE' }): Promise<string> {
  noRollcallInEmulator();
  return createRosterPerson(await openRollcallDb(), personId, identity);
}
export async function removeFromRollcall(rosterId: string): Promise<void> {
  noRollcallInEmulator();
  await deactivateRosterPerson(await openRollcallDb(), rosterId);
}

/** 本人改完資料後立刻更新自己那一筆；本機模擬器沒有點名簿，直接略過 */
export async function pushOwnToRollcall(t: MasterTarget): Promise<PushOne> {
  if (USE_EMULATOR) return { detail: null, problem: null };
  return pushRosterIdentity(await openRollcallDb(), t);
}

/** 整批核對：只對有差異的人寫入 */
export async function syncRosterFromWallet(rc: Firestore, targets: readonly MasterTarget[]): Promise<RosterPushResult> {
  const out: RosterPushResult = { updated: [], problems: [] };
  const seen = new Map<string, number>();
  for (const t of targets) seen.set(t.rollcallPersonId, (seen.get(t.rollcallPersonId) ?? 0) + 1);
  const snap = await getDocs(collection(rc, 'roster'));
  const roster = new Map(snap.docs.map((d) => [d.id, toRosterEntry(d.id, d.data())]));
  for (const t of targets) {
    const cur = roster.get(t.rollcallPersonId);
    if (!cur || seen.get(t.rollcallPersonId)! > 1) continue; // 重複對應要先人工解除，不猜哪一位才對
    const { patch, problem } = rollcallPatch(t.identity, cur);
    if (t.archived ? !cur.active : cur.active && !patch && !problem) continue;
    const r = await pushRosterIdentity(rc, t);
    if (r.detail) out.updated.push(r.detail);
    if (r.problem) out.problems.push(`${t.identity.rank} ${t.identity.name}：${r.problem}`);
  }
  return out;
}
