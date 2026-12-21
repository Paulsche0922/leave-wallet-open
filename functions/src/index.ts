import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { executeBackendRitualSync, fetchUpstreamCipFeed } from './cipBackendSync';

if (getApps().length === 0) {
  initializeApp();
}

const REGION = 'asia-east1';
const ALLOWED_ROLES = new Set(['commander', 'manager', 'hr']);

/**
 * 1. 後端定時排程 Cloud Function（Cloud Scheduler）：
 *    即使所有使用者與假參都關閉 App，後端仍每 24 小時（台灣時區）自動查核原民會歲時祭儀專區新公告與更正，
 *    寫入待核對更新；遇到連線或解析失敗時完整保留上次已確認資料。
 */
export const scheduledSyncCipRitualNotices = onSchedule(
  {
    schedule: 'every 24 hours',
    timeZone: 'Asia/Taipei',
    region: REGION,
    timeoutSeconds: 60,
  },
  async () => {
    const db = getFirestore();
    await executeBackendRitualSync({
      db,
      actorUid: 'system:cip-scheduler',
      triggerSource: 'BACKEND_SCHEDULE',
    });
  },
);

/**
 * 2. 管理端手動立即檢查 Callable Cloud Function：
 *    於後端驗證呼叫者具備假參／管理者／連長權限後，由伺服器直接抓取原民會並更新待核對紀錄。
 */
export const triggerCipRitualSync = onCall(
  {
    region: REGION,
    cors: true,
    timeoutSeconds: 60,
  },
  async (request) => {
    const uid = request.auth?.uid;
    if (!uid) {
      throw new HttpsError('unauthenticated', '請先登入帳號');
    }
    const db = getFirestore();
    const acctSnap = await db.doc(`lw_accounts/${uid}`).get();
    const acct = acctSnap.data();
    if (!acctSnap.exists || acct?.disabled === true || !ALLOWED_ROLES.has(String(acct?.role ?? ''))) {
      throw new HttpsError('permission-denied', '僅假參、管理者或連長可觸發原民會公告追蹤');
    }
    return executeBackendRitualSync({
      db,
      actorUid: uid,
      triggerSource: 'BACKEND_MANUAL',
    });
  },
);

/**
 * 3. 正式 Hosting Rewrite 後端公告來源路由（/api/cip-ritual-feed）：
 *    透過 firebase.json hosting.rewrites 對應至本函式，不再僅限本機 Vite 預覽可用。
 */
export const cipRitualFeedHttp = onRequest(
  {
    region: REGION,
    cors: true,
    timeoutSeconds: 60,
  },
  async (req, res) => {
    if (req.method !== 'GET') {
      res.status(405).json({ error: 'Method Not Allowed' });
      return;
    }
    try {
      const db = getFirestore();
      const payload = await fetchUpstreamCipFeed(db);
      res.status(200).json(payload);
    } catch (e) {
      res.status(502).json({ error: (e as Error).message || 'Upstream CIP fetch failed' });
    }
  },
);
