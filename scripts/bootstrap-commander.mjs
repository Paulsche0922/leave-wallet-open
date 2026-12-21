#!/usr/bin/env node
/**
 * 連長首位開通碼產生工具（限時、一次性；前端無法自行產生此類開通碼，只寫入單一開通碼，絕不寫入任何測試帳號）：
 *
 * 1. 獨立正式 Firebase 專案首次啟用：
 *    npm run bootstrap:commander -- --project <FIREBASE_PROJECT_ID> --phone 09xxxxxxxx [--credentials <serviceAccountKey.json>] [--hours 24]
 *    （支援 --credentials 服務帳號金鑰、GOOGLE_APPLICATION_CREDENTIALS / gcloud ADC，或本機已執行 firebase login 之 CLI 憑證）
 *
 * 2. 本機模擬器測試（預設）：
 *    npm run bootstrap:commander -- --phone 09xxxxxxxx [--emulator]
 */
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { connectEmulator, FORBIDDEN_DEMO_PHONES, randomCode } from './emulator-admin.mjs';

export function parseBootstrapArgs(argv) {
  const out = { phone: '', project: '', credentials: '', hours: 24, emulator: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--emulator') out.emulator = true;
    else if (a === '--phone' && argv[i + 1]) out.phone = argv[++i].trim();
    else if (a === '--project' && argv[i + 1]) out.project = argv[++i].trim();
    else if (a === '--credentials' && argv[i + 1]) out.credentials = argv[++i].trim();
    else if (a === '--hours' && argv[i + 1]) out.hours = Number(argv[++i]);
  }
  out.hours = Math.min(Math.max(Number.isFinite(out.hours) ? out.hours : 24, 1), 72);
  return out;
}

export function validateBootstrapTarget({ phone, project, emulator }) {
  if (!/^09\d{8}$/.test(phone ?? '')) {
    return { ok: false, error: '請以 --phone 09xxxxxxxx 指定連長本人 10 碼手機號碼。' };
  }
  const targetProject = project || (emulator ? 'demo-leave-wallet' : (process.env.LW_PROJECT_ID ?? 'demo-leave-wallet'));
  const isDemo = emulator || targetProject.startsWith('demo-');
  if (!isDemo) {
    if (FORBIDDEN_DEMO_PHONES.has(phone) || phone.startsWith('0979')) {
      return {
        ok: false,
        error: `安全攔截：正式專案（${targetProject}）嚴禁使用測試種子或假資料手機號碼（${phone}）作為首位連長帳號！`,
      };
    }
  }
  return { ok: true, targetProject, isDemo };
}

function readFirebaseCliAccessToken() {
  const candidates = [
    path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json'),
    process.env.APPDATA ? path.join(process.env.APPDATA, 'configstore', 'firebase-tools.json') : '',
  ].filter(Boolean);
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const json = JSON.parse(readFileSync(p, 'utf8'));
      const tok = json?.tokens?.access_token;
      const exp = Number(json?.tokens?.expires_at ?? 0);
      if (tok && (!exp || exp > Date.now() + 30_000)) return tok;
    } catch {
      // ignore malformed local configstore
    }
  }
  return null;
}

async function bootstrapViaFirestoreRest({ projectId, accessToken, phone, hours }) {
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

  const lockRes = await fetch(`${base}/lw_system/bootstrap`, { headers });
  if (lockRes.status === 200) {
    throw new Error('此專案已完成首位連長啟用（lw_system/bootstrap 已存在）；首位開通碼僅限空白專案首次啟用。');
  }

  const qRes = await fetch(`${base}:runQuery`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'lw_accounts' }],
        where: { fieldFilter: { field: { fieldPath: 'role' }, op: 'EQUAL', value: { stringValue: 'commander' } } },
        limit: 1,
      },
    }),
  });
  if (!qRes.ok) {
    throw new Error(`查詢正式專案現有連長帳號失敗（HTTP ${qRes.status}）：請確認權限或先執行 npx firebase login --reauth`);
  }
  const rows = await qRes.json();
  if (Array.isArray(rows) && rows.some((r) => r.document)) {
    throw new Error('已有連長帳號；首位開通碼只能在無連長時產生。');
  }

  const code = randomCode();
  const nowIso = new Date().toISOString();
  const expIso = new Date(Date.now() + hours * 3_600_000).toISOString();
  const createRes = await fetch(`${base}/lw_activations?documentId=${code}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      fields: {
        type: { stringValue: 'BOOTSTRAP_COMMANDER' },
        personId: { nullValue: null },
        phone: { stringValue: phone },
        grantRole: { stringValue: 'commander' },
        expiresAt: { timestampValue: expIso },
        usedBy: { nullValue: null },
        usedAt: { nullValue: null },
        revoked: { booleanValue: false },
        revokedBy: { nullValue: null },
        createdBy: { stringValue: 'bootstrap-script' },
        createdAt: { timestampValue: nowIso },
      },
    }),
  });
  if (!createRes.ok) {
    throw new Error(`寫入首位連長開通碼失敗（HTTP ${createRes.status}）`);
  }
  return code;
}

export async function bootstrapFirstCommander(rawOpts) {
  const check = validateBootstrapTarget(rawOpts);
  if (!check.ok) throw new Error(check.error);
  const { targetProject, isDemo } = check;
  const { phone, credentials, hours } = rawOpts;

  let db;
  if (isDemo) {
    db = connectEmulator().db;
  } else {
    // 獨立正式專案：強制清除模擬器環境變數，避免誤寫入本機模擬器
    delete process.env.FIRESTORE_EMULATOR_HOST;
    delete process.env.FIREBASE_AUTH_EMULATOR_HOST;

    if (credentials) {
      const sa = JSON.parse(readFileSync(path.resolve(credentials), 'utf8'));
      const app = getApps().find((a) => a.name === 'prod-bootstrap')
        ?? initializeApp({ credential: cert(sa), projectId: targetProject }, 'prod-bootstrap');
      db = getFirestore(app);
    } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
      const app = getApps().find((a) => a.name === 'prod-bootstrap')
        ?? initializeApp({ credential: applicationDefault(), projectId: targetProject }, 'prod-bootstrap');
      db = getFirestore(app);
    } else {
      const cliToken = readFirebaseCliAccessToken();
      if (!cliToken) {
        throw new Error(
          `連線正式專案（${targetProject}）需要管理憑證：請傳入 --credentials <serviceAccountKey.json>、設定 GOOGLE_APPLICATION_CREDENTIALS，或先執行 npx firebase login --reauth。`,
        );
      }
      const code = await bootstrapViaFirestoreRest({ projectId: targetProject, accessToken: cliToken, phone, hours });
      return { code, targetProject, isDemo: false, hours, phone };
    }
  }

  const bootLock = await db.doc('lw_system/bootstrap').get();
  if (bootLock.exists) {
    throw new Error('此專案已完成首位連長啟用（lw_system/bootstrap 已存在）；首位開通碼僅限空白專案首次啟用。');
  }
  const existing = await db.collection('lw_accounts').where('role', '==', 'commander').limit(1).get();
  if (!existing.empty) {
    throw new Error('已有連長帳號；首位開通碼只能在無連長時產生。');
  }

  const code = randomCode();
  await db.collection('lw_activations').doc(code).set({
    type: 'BOOTSTRAP_COMMANDER',
    personId: null,
    phone,
    grantRole: 'commander',
    expiresAt: Timestamp.fromMillis(Date.now() + hours * 3_600_000),
    usedBy: null,
    usedAt: null,
    revoked: false,
    revokedBy: null,
    createdBy: 'bootstrap-script',
    createdAt: Timestamp.now(),
  });
  return { code, targetProject, isDemo, hours, phone };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  try {
    const parsed = parseBootstrapArgs(process.argv.slice(2));
    const res = await bootstrapFirstCommander(parsed);
    console.log(
      `[${res.isDemo ? '本機模擬器' : `正式專案 ${res.targetProject}`}] 連長首位開通碼：${res.code}（綁定手機 ${res.phone}，${res.hours} 小時內有效，一次性）`,
    );
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
