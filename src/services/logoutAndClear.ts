import { clearIndexedDbPersistence, terminate } from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { clearRunMarks } from '../utils/recentRun';
import { disablePush } from './pushService';
import { logout } from './authAndOnboardingService';

/** 登出並清掉這支手機上存的資料，換人用或借手機才不會留下來 */
export async function logoutAndClear(): Promise<void> {
  // 要趁還登入時取消這支手機的通知；連不上最多等 3 秒，不擋登出
  await Promise.race([disablePush().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
  await logout(auth);
  clearRunMarks();
  try { await terminate(db); await clearIndexedDbPersistence(db); } catch (e) { console.warn('[logout] 快取未清除', e); }
  window.location.reload(); // terminate 後的連線不能再用
}
