#!/usr/bin/env node
/**
 * 忘記密碼：系統管理員替指定手機帳號設一組臨時密碼（不改任何 Firestore 資料、不動角色與存摺）。
 *   npm run reset:password -- --project <FIREBASE_PROJECT_ID> --phone 09xxxxxxxx
 * 使用本機 firebase login 的 CLI 憑證呼叫 Identity Toolkit；印出臨時密碼後請當面或私訊交給本人，
 * 本人登入後到首頁「改密碼」換成自己的密碼。
 */
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomInt } from 'node:crypto';

const args = process.argv.slice(2);
const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : ''; };
const project = arg('--project'); const phone = arg('--phone');
if (!project || !/^09\d{8}$/.test(phone)) { console.error('用法：--project <專案ID> --phone 09xxxxxxxx'); process.exit(1); }

const cfgPath = [path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json'),
  process.env.APPDATA ? path.join(process.env.APPDATA, 'configstore', 'firebase-tools.json') : ''].find((p) => p && existsSync(p));
if (!cfgPath) { console.error('找不到 firebase CLI 登入資料，請先執行 npx firebase login'); process.exit(1); }
const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
// firebase-tools 公開的 OAuth client（與 CLI 相同）
const tokRes = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: cfg.tokens.refresh_token, client_id: '563584335869-fgrhgmd47bqnekij5i8b5pr03ho849e6.apps.googleusercontent.com', client_secret: 'j9iVZfS8kkCEFUPaAeJV0sAi' }) });
const token = (await tokRes.json()).access_token;
if (!token) { console.error('CLI 憑證過期，請執行 npx firebase login --reauth'); process.exit(1); }
const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-goog-user-project': project };
const api = `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(project)}/accounts`;

const email = `${phone}@leave-wallet.invalid`;
const look = await (await fetch(`${api}:lookup`, { method: 'POST', headers: H, body: JSON.stringify({ email: [email] }) })).json();
const user = look.users?.[0];
if (!user) { console.error(`查無此手機帳號（${phone.slice(0, 4)}***${phone.slice(-2)}），可能還沒開通。`); process.exit(1); }
if (user.disabled) { console.error('此帳號已被停用，請先由連長確認。'); process.exit(1); }

const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
let temp = '';
do { temp = Array.from({ length: 10 }, () => ALPHA[randomInt(ALPHA.length)]).join(''); } while (temp.includes(phone.slice(-4)) || new Set(temp).size < 3);
const upd = await fetch(`${api}:update`, { method: 'POST', headers: H, body: JSON.stringify({ localId: user.localId, password: temp }) });
if (!upd.ok) { console.error(`重設失敗（HTTP ${upd.status}）：${(await upd.text()).slice(0, 200)}`); process.exit(1); }
console.log(`已重設 ${phone.slice(0, 4)}***${phone.slice(-2)} 的密碼。臨時密碼：${temp}`);
console.log('請當面或私訊交給本人；登入後到首頁最下面「改密碼」換成自己的密碼。');
