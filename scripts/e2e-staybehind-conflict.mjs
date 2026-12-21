#!/usr/bin/env node
// iPhone WebKit 實測「排留守 × 排休衝突」：
// 假參框選 12/24～12/29 → 只排假日、衝突逐人逐日標示（不改原排休、不略過）→ 照常送審
// → 待審存摺不變 → 管理者（即使已開放代理複審）不能決定 → 連長逐筆「保留休假／改為留守」→ 依決定入帳且重複核定不重複入帳。
// 需先 npm run emulators、npm run seed、npm run dev（僅限本機 demo 專案）。
import { webkit, devices } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { connectEmulator } from './emulator-admin.mjs';

const BASE = process.env.LW_BASE_URL ?? 'http://127.0.0.1:5173';
const PW = 'LeaveDemo#2027';
const OUT = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : 'test-results/mobile-staybehind';
mkdirSync(OUT, { recursive: true });

const { db } = connectEmulator();
const checks = [];
const record = (name, pass, detail = '') => {
  checks.push({ name, pass: !!pass, detail });
  console.log(`${pass ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const ts = new Date();

// 測試資料：吳建宏 12/26（六）已排休且 11/03 預支預假 1 日；李大華（禁足中）12/26～12/27 已排休
await db.doc('lw_leave_records/E2E-lv-m7').set({
  personId: 'p-m7', year: 2026, leaveType: 'COMFORT', startAt: '2026-12-26T00:00:00+08:00', endAt: '2026-12-26T23:59:59+08:00',
  days: 1, status: 'APPROVED', revision: 1, updatedBy: 'seed', updatedAt: ts,
});
await db.doc('lw_leave_records/E2E-adv-m7').set({
  personId: 'p-m7', year: 2026, leaveType: 'ADVANCE', startAt: '2026-11-03T00:00:00+08:00', endAt: '2026-11-03T23:59:59+08:00',
  days: 1, status: 'APPROVED', revision: 1, updatedBy: 'seed', updatedAt: ts,
});
await db.doc('lw_leave_records/E2E-lv-m6').set({
  personId: 'p-m6', year: 2026, leaveType: 'COMFORT', startAt: '2026-12-26T00:00:00+08:00', endAt: '2026-12-27T23:59:59+08:00',
  days: 1, status: 'APPROVED', revision: 1, updatedBy: 'seed', updatedAt: ts,
});
await db.doc('lw_system/config').set({ commanderDelegating: true }, { merge: true });

const browser = await webkit.launch({ headless: true });
const newPage = async () => {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(20_000);
  return p;
};
const shot = async (p, name) => {
  await p.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
};
const login = async (p, phone, route) => {
  await p.goto(`${BASE}/#/${route}`);
  await p.getByLabel('手機號碼').fill(phone);
  await p.getByLabel('密碼', { exact: true }).fill(PW);
  await p.getByRole('button', { name: '登入', exact: true }).click();
};
const gotoMonth = async (pg, ymd) => {
  const [ty, tm] = ymd.split('-').map(Number);
  for (let g = 0; g < 36; g += 1) {
    const hdr = await pg.getByTestId('unit-month-calendar').locator('span.text-base').first().innerText();
    const m = hdr.match(/(\d{4})\s*年\s*(\d{1,2})\s*月/);
    if (!m || (Number(m[1]) === ty && Number(m[2]) === tm)) return;
    await pg.getByRole('button', { name: Number(m[1]) < ty || (Number(m[1]) === ty && Number(m[2]) < tm) ? '下個月' : '上個月' }).click();
  }
};
const compBefore6 = (c) => (c.value === null || c.value === '—' || c.value === '0' ? c.value : '__changed__');
const walletRemaining = async (p, type) => {
  const t = (await p.getByTestId(`leave-${type}`).innerText()).replace(/\s+/g, ' ');
  const m = t.match(/(?:剩餘|目前欠)\s*([0-9.]+|—)/);
  return { text: t, value: m ? m[1] : null };
};
const schedOf = async (pid) => (await db.collection('lw_weekly_schedules').where('personId', '==', pid).where('mode', '==', 'STAYBEHIND').get())
  .docs.filter((d) => d.id.startsWith('CAL_SB_20261224_20261229_')).map((d) => ({ id: d.id, ...d.data() }));

try {
  // ── 1. 假參排留守 ──
  const hr = await newPage();
  await login(hr, '0911000004', 'calendar');
  await hr.getByTestId('unit-month-calendar').waitFor();
  await gotoMonth(hr, '2026-12-24');
  await hr.getByTestId('month-cell-2026-12-24').click();
  await hr.getByTestId('month-cell-2026-12-29').click();
  await hr.getByTestId('calendar-role-actions').getByRole('button', { name: '排留守' }).click();
  const rangeText = (await hr.getByTestId('staybehind-range-summary').innerText()).replace(/\s+/g, ' ');
  record('假參框選 12/24～12/29：只把週末／國定假日 3 日改排留守，平日不改', rangeText.includes('週末／國定假日 3 日') && rangeText.includes('平日不改'), rangeText);

  await hr.getByLabel('留守搜尋人員').fill('吳建宏');
  const c7 = (await hr.getByTestId('stay-conflict-p-m7').innerText()).replace(/\s+/g, ' ');
  const s7 = (await hr.getByTestId('stay-preview-p-m7').innerText()).replace(/\s+/g, ' ');
  record('吳建宏：12/26 標示「排休與留守衝突」（不略過），12/25、12/27 直接排留守；先抵預假 1、補假 1', c7.includes('排休與留守衝突') && c7.includes('12/26') && s7.includes('12/25、12/27') && s7.includes('抵預假 1 日') && s7.includes('新增補假 1 日'), `${s7} | ${c7}`);
  const cb7 = hr.getByLabel('勾選 下士 吳建宏');
  record('有衝突者仍可勾選、照常送審', await cb7.isEnabled());
  await cb7.check();
  await hr.getByLabel('留守搜尋人員').fill('李大華');
  const c6 = (await hr.getByTestId('stay-conflict-p-m6').innerText()).replace(/\s+/g, ' ');
  const s6 = (await hr.getByTestId('stay-preview-p-m6').innerText()).replace(/\s+/g, ' ');
  record('李大華（禁足中）：12/26、12/27 皆標示衝突並列出原排休；12/25 留守標「禁足留守不補假」', c6.includes('12/26') && c6.includes('12/27') && c6.includes('排休') && s6.includes('禁足留守不補假'), `${s6} | ${c6}`);
  await hr.getByLabel('勾選 一兵 李大華').check();
  const summary = (await hr.getByTestId('staybehind-settlement-summary').innerText()).replace(/\s+/g, ' ');
  record('送出前明細：逐人列出衝突人員與日期，註明待連長決定、核定前原排休與存摺不變',
    summary.includes('排休衝突 3 筆待連長決定') && summary.includes('吳建宏') && summary.includes('李大華') && summary.includes('核定前原排休與存摺都不變'),
    summary.slice(0, 180));
  await hr.getByTestId('staybehind-settlement-summary').scrollIntoViewIfNeeded();
  await shot(hr, 'S1-hr-conflicts-before-submit');
  await hr.getByLabel('確認留守入帳明細').check();
  await hr.getByRole('button', { name: /送連長核定留守/ }).click();
  const okMsg = await hr.getByText(/已送連長核定留守名單共 2 人/).innerText();
  record('假參照常送審：提示另有 3 筆衝突待連長逐筆決定', okMsg.includes('衝突 3 筆'), okMsg);

  const [e7] = await schedOf('p-m7');
  if (!e7) throw new Error('找不到吳建宏留守紀錄');
  const [e6] = await schedOf('p-m6');
  const lv6 = (await db.doc('lw_leave_records/E2E-lv-m6').get()).data();
  record('待審：留守只含非衝突日、衝突另列；原排休紀錄未被改動',
    JSON.stringify(e7.staybehindDates) === '["2026-12-25","2026-12-27"]' && e7.staybehindConflicts.length === 1 && e7.status === 'PENDING_COMMANDER'
      && JSON.stringify(e6.staybehindDates) === '["2026-12-25"]' && e6.staybehindConflicts.length === 2
      && lv6.status === 'APPROVED' && lv6.endAt.startsWith('2026-12-27'),
    `m7=${e7.staybehindDates} m6=${e6.staybehindDates}`);
  await hr.context().close();

  // ── 2. 待審期間：吳建宏存摺不變 ──
  const m7w = await newPage();
  await login(m7w, '0911000007', 'wallet');
  await m7w.getByTestId('leave-ADVANCE').waitFor();
  const advBefore = await walletRemaining(m7w, 'ADVANCE');
  const compBefore = await walletRemaining(m7w, 'COMPENSATORY');
  record('待審期間存摺不變：吳建宏欠預假 1、補假無入帳', advBefore.value === '1' && (compBefore.value === null || compBefore.value === '—' || compBefore.value === '0'), `${advBefore.text} | ${compBefore.text}`);

  // ── 3. 管理者（已開放代理複審）不能決定衝突 ──
  const mgr = await newPage();
  await login(mgr, '0911000002', 'review');
  await mgr.getByRole('tab', { name: /待複審/ }).click();
  const mgrBox = mgr.getByTestId(`conflict-box-${e7.id}`);
  await mgrBox.waitFor();
  const mgrText = (await mgrBox.innerText()).replace(/\s+/g, ' ');
  const mgrBtnDisabled = await mgr.getByTestId('conflict-convert-p-m7-2026-12-26').isDisabled();
  const mgrApproveBtns = await mgr.getByTestId(`final-item-${e7.id}`).getByRole('button', { name: /核准|核定/ }).count();
  record('管理者即使已開放代理複審：衝突只能檢視（僅連長可決定），沒有決定或核准按鈕',
    mgrText.includes('僅連長可決定') && mgrBtnDisabled && mgrApproveBtns === 0, `approveBtns=${mgrApproveBtns}`);
  await mgrBox.scrollIntoViewIfNeeded();
  await shot(mgr, 'S2-manager-cannot-decide');
  await mgr.context().close();

  // ── 4. 連長逐筆決定：吳建宏 12/26 改為留守；李大華 12/26、12/27 保留休假 ──
  const cmd = await newPage();
  await login(cmd, '0911000001', 'review');
  await cmd.getByRole('tab', { name: /待複審/ }).click();
  const box7 = cmd.getByTestId(`conflict-box-${e7.id}`);
  await box7.waitFor();
  const approve7 = box7.getByRole('button', { name: /依決定核定並公告/ });
  record('連長未逐筆決定前不能核定', await approve7.isDisabled());
  await cmd.getByTestId('conflict-convert-p-m7-2026-12-26').click();
  await box7.scrollIntoViewIfNeeded();
  await shot(cmd, 'S3-commander-decides-convert');
  await approve7.click();
  await cmd.getByText(/連長複審核准：.*吳建宏/).waitFor();
  const box6 = cmd.getByTestId(`conflict-box-${e6.id}`);
  await cmd.getByTestId('conflict-keep-p-m6-2026-12-26').click();
  await cmd.getByTestId('conflict-keep-p-m6-2026-12-27').click();
  await box6.scrollIntoViewIfNeeded();
  await shot(cmd, 'S4-commander-decides-keep');
  await box6.getByRole('button', { name: /依決定核定並公告/ }).click();
  await cmd.getByText(/連長複審核准：.*李大華/).waitFor();

  const [a6] = await schedOf('p-m6');
  const [a7] = await schedOf('p-m7');
  const lv6After = (await db.doc('lw_leave_records/E2E-lv-m6').get()).data();
  record('決定一「改為留守」：吳建宏留守 12/25、12/26、12/27',
    a7.status === 'APPROVED' && JSON.stringify(a7.staybehindDates) === '["2026-12-25","2026-12-26","2026-12-27"]'
      && a7.staybehindConflictDecisions['2026-12-26'] === 'CONVERT_TO_STAY', `${a7.staybehindDates}`);
  record('決定二「保留休假」：李大華只留守 12/25，原排休 12/26～12/27 不變',
    a6.status === 'APPROVED' && JSON.stringify(a6.staybehindDates) === '["2026-12-25"]'
      && a6.staybehindConflictDecisions['2026-12-27'] === 'KEEP_LEAVE' && lv6After.status === 'APPROVED' && lv6After.endAt.startsWith('2026-12-27'),
    `${a6.staybehindDates}`);
  await cmd.context().close();

  // ── 5. 核定後存摺：吳建宏留守 3 日 → 抵預假 1、補假 2 ──
  await m7w.reload();
  await m7w.getByTestId('leave-ADVANCE').waitFor();
  const advAfter = await walletRemaining(m7w, 'ADVANCE');
  const compAfter = await walletRemaining(m7w, 'COMPENSATORY');
  record('連長核定改為留守後才入帳：留守 3 日先抵預假 1（欠 1→0），剩 2 日入補假',
    advAfter.value === '0' && compAfter.value === '2', `${advAfter.text} | ${compAfter.text}`);
  await m7w.getByTestId('leave-COMPENSATORY').scrollIntoViewIfNeeded();
  await shot(m7w, 'S5-member-wallet-after-convert');

  // 李大華（禁足）留守不給補假
  const m6w = await newPage();
  await login(m6w, '0911000006', 'wallet');
  await m6w.getByTestId('leave-ADVANCE').waitFor();
  const adv6 = await walletRemaining(m6w, 'ADVANCE');
  const comp6 = await walletRemaining(m6w, 'COMPENSATORY');
  record('禁足留守不給補假：李大華欠預假仍 1.5、補假不增加', adv6.value === '1.5' && comp6.value === compBefore6(comp6), `${adv6.text} | ${comp6.text}`);
  await m6w.context().close();

  // ── 6. 重複操作：連長再對同一區間排吳建宏留守 → 擋下；存摺不重複入帳 ──
  const cmd2 = await newPage();
  await login(cmd2, '0911000001', 'calendar');
  await cmd2.getByTestId('unit-month-calendar').waitFor();
  await gotoMonth(cmd2, '2026-12-24');
  await cmd2.getByTestId('month-cell-2026-12-24').click();
  await cmd2.getByTestId('month-cell-2026-12-29').click();
  await cmd2.getByTestId('calendar-role-actions').getByRole('button', { name: '排留守' }).click();
  await cmd2.getByLabel('留守搜尋人員').fill('吳建宏');
  const dupReason = await cmd2.getByTestId('blocked-reason-p-m7').innerText();
  record('重複操作：再排同一區間被擋下（不重複入帳）', dupReason.includes('不重複入帳'), dupReason);
  await shot(cmd2, 'S6-commander-duplicate-blocked');
  await cmd2.context().close();
  await m7w.reload();
  await m7w.getByTestId('leave-ADVANCE').waitFor();
  const advAgain = await walletRemaining(m7w, 'ADVANCE');
  const compAgain = await walletRemaining(m7w, 'COMPENSATORY');
  record('重複操作後存摺仍為欠預假 0、補假 2', advAgain.value === '0' && compAgain.value === '2');
  await m7w.context().close();

  // ── 7. 一般使用者看不到排留守 ──
  const m7 = await newPage();
  await login(m7, '0911000007', 'calendar');
  await m7.getByTestId('unit-month-calendar').waitFor();
  await m7.getByTestId(/^month-cell-/).first().click();
  const memberStay = await m7.getByTestId('calendar-role-actions').getByRole('button', { name: '排留守' }).count();
  record('一般使用者（含值星）月曆不顯示「排留守」', memberStay === 0);
  await m7.context().close();
} catch (e) {
  record('執行中斷', false, String(e).slice(0, 400));
} finally {
  await browser.close();
  await db.doc('lw_system/config').set({ commanderDelegating: false }, { merge: true });
}

const failed = checks.filter((c) => !c.pass);
console.log(`\n結果：${checks.length - failed.length}/${checks.length} 通過；截圖：${OUT}`);
process.exit(failed.length ? 1 : 0);
