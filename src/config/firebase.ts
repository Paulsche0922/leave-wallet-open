import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';

/**
 * Firebase 連線初始化（純 Firestore + Auth，不依賴 Cloud Functions／免升級 Blaze）：
 * - 開發／測試預設連線本機模擬器（VITE_USE_EMULATOR !== 'false'，專案固定 demo-leave-wallet）。
 * - 正式環境（獨立 Firebase 專案）設定 VITE_USE_EMULATOR=false 並提供 VITE_FIREBASE_* 參數即可連線；
 *   嚴禁正式模式指向 demo-* 測試專案 ID，確保測試與正式環境徹底隔離。
 */
const env = import.meta.env ?? ({} as ImportMetaEnv);
export const USE_EMULATOR = env.VITE_USE_EMULATOR !== 'false';

if (!USE_EMULATOR) {
  const pid = (env.VITE_FIREBASE_PROJECT_ID ?? '').trim();
  const apiKey = (env.VITE_FIREBASE_API_KEY ?? '').trim();
  if (!pid || !apiKey) {
    throw new Error('正式環境缺少 VITE_FIREBASE_PROJECT_ID 或 VITE_FIREBASE_API_KEY 環境變數設定。');
  }
  if (pid.startsWith('demo-')) {
    throw new Error(`正式環境（VITE_USE_EMULATOR=false）禁止使用測試用專案代號（${pid}）。`);
  }
}

const config = USE_EMULATOR
  ? {
      apiKey: 'demo-key',
      authDomain: 'demo-leave-wallet.firebaseapp.com',
      projectId: 'demo-leave-wallet',
      appId: 'demo-leave-wallet',
    }
  : {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || `${env.VITE_FIREBASE_PROJECT_ID}.firebaseapp.com`,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      appId: env.VITE_FIREBASE_APP_ID,
    };

export const app = initializeApp(config);
export const auth = getAuth(app);
// 讀過的資料存在手機裡：30 分鐘內重開只算有變動的部分，省免費讀取額度（登出時清掉，見 logoutAndClear）
export const db = initializeFirestore(app, typeof indexedDB === 'undefined' ? {} : {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

if (USE_EMULATOR) {
  // 以目前網址的主機名稱連線，手機在同一 Wi-Fi 以區網 IP 開啟時也能用
  const host = typeof window !== 'undefined' ? window.location.hostname : '127.0.0.1';
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8080);
}
