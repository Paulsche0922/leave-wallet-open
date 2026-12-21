import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, signInAnonymously } from 'firebase/auth';
import { collection, getDocs, getFirestore, query, where, type Firestore } from 'firebase/firestore';
import { USE_EMULATOR } from '../config/firebase';
import { ROLLCALL_ROSTER_FIXTURE, type RollcallRosterEntry } from '../utils/rollcallMapping';

/**
 * 點名簿名冊來源（讀取）：
 * - 以第二個 Firebase App 連到點名簿專案（連線設定由 VITE_ROLLCALL_* 環境變數提供，不寫進程式碼），匿名登入後讀 roster 在職名單，不讀點名回報。
 *   姓名、級職、班組以休假存摺為主，寫回點名簿只走 rollcallRosterWriter.ts。
 * - 本機模擬器測試時改回傳測試假名冊（嚴禁正式站載入）。
 */
const env = import.meta.env ?? ({} as ImportMetaEnv);
const ROLLCALL_WEB_CONFIG = {
  apiKey: env.VITE_ROLLCALL_API_KEY,
  authDomain: `${env.VITE_ROLLCALL_PROJECT_ID}.firebaseapp.com`,
  projectId: env.VITE_ROLLCALL_PROJECT_ID,
  appId: env.VITE_ROLLCALL_APP_ID,
};
const APP_NAME = 'rollcall-roster-readonly';

function rollcallApp(): FirebaseApp {
  return getApps().some((a) => a.name === APP_NAME) ? getApp(APP_NAME) : initializeApp(ROLLCALL_WEB_CONFIG, APP_NAME);
}

export function toRosterEntry(id: string, d: Record<string, unknown>): RollcallRosterEntry | null {
  if (typeof d.name !== 'string' || typeof d.rank !== 'string') return null;
  return {
    id,
    name: d.name,
    rank: d.rank,
    category: typeof d.category === 'string' ? d.category : '',
    squad: typeof d.squad === 'string' ? d.squad : '',
    active: d.active === true,
    female: d.female === true,
  };
}

/** 匿名登入點名簿專案並取得資料庫（與存摺本身的登入互不影響） */
export async function openRollcallDb(): Promise<Firestore> {
  if (!ROLLCALL_WEB_CONFIG.apiKey || !ROLLCALL_WEB_CONFIG.projectId) throw new Error('尚未設定點名簿連線（VITE_ROLLCALL_*）');
  const app = rollcallApp();
  const auth = getAuth(app);
  if (!auth.currentUser) await signInAnonymously(auth);
  return getFirestore(app);
}

export async function loadRollcallRoster(): Promise<RollcallRosterEntry[]> {
  if (USE_EMULATOR) return ROLLCALL_ROSTER_FIXTURE;
  const snap = await getDocs(query(collection(await openRollcallDb(), 'roster'), where('active', '==', true)));
  return snap.docs.map((s) => toRosterEntry(s.id, s.data())).filter((x): x is RollcallRosterEntry => x !== null);
}
