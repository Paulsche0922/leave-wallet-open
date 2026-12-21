// 共用模擬器管理輔助：嚴格鎖定只允許連線本機迴路（127.0.0.1 / localhost）與 demo-* 專案，
// 確保測試帳號與種子假資料永遠不可能寫入任何正式 Firebase 專案！
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { randomInt } from 'node:crypto';

export const PROJECT_ID = process.env.LW_PROJECT_ID ?? 'demo-leave-wallet';

/** 測試種子專用手機清單（正式專案腳本嚴禁開通這些號碼） */
export const FORBIDDEN_DEMO_PHONES = new Set([
  '0900000000',
  '0911000001',
  '0911000002',
  '0911000003',
  '0911000004',
  '0911000005',
  '0911000006',
  '0911000007',
  '0911000008',
  '0911000009',
  '0911000010',
]);

export function isLoopbackEmulatorHost(hostPort) {
  return /^(127\.0\.0\.1|localhost):\d+$/.test(String(hostPort ?? '').trim());
}

export function assertEmulatorOnlyEnvironment(projectId = PROJECT_ID) {
  if (!String(projectId).startsWith('demo-')) {
    throw new Error(`安全攔截：測試種子／模擬器工具僅允許 demo-* 專案（目前：${projectId}），嚴禁寫入正式資料庫！`);
  }
  const envCloudProj = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || '';
  if (envCloudProj && !envCloudProj.startsWith('demo-')) {
    throw new Error(`安全攔截：偵測到非測試雲端專案環境變數（${envCloudProj}），拒絕執行測試種子寫入！`);
  }
  process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099';
  if (!isLoopbackEmulatorHost(process.env.FIRESTORE_EMULATOR_HOST) || !isLoopbackEmulatorHost(process.env.FIREBASE_AUTH_EMULATOR_HOST)) {
    throw new Error(
      `安全攔截：模擬器位址必須為本機迴路 127.0.0.1 或 localhost（目前 Firestore=${process.env.FIRESTORE_EMULATOR_HOST}, Auth=${process.env.FIREBASE_AUTH_EMULATOR_HOST}）！`,
    );
  }
}

export function connectEmulator() {
  assertEmulatorOnlyEnvironment(PROJECT_ID);
  const app = getApps()[0] ?? initializeApp({ projectId: PROJECT_ID });
  return { app, db: getFirestore(app), auth: getAuth(app) };
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function randomCode(len = 12) {
  return Array.from({ length: len }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
}

export async function emulatorFetch(path, method = 'DELETE') {
  assertEmulatorOnlyEnvironment(PROJECT_ID);
  const host = path.includes('/accounts') ? process.env.FIREBASE_AUTH_EMULATOR_HOST : process.env.FIRESTORE_EMULATOR_HOST;
  const res = await fetch(`http://${host}${path}`, { method, headers: { Authorization: 'Bearer owner' } });
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}`);
}
