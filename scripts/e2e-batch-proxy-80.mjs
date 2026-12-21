#!/usr/bin/env node
// iPhone WebKit 實測「假參批次代填（80 人模擬名冊）」：
// 個人複選 → 同批套補假、額度不足逐人指出 → 個別換假別 → 存常用名單 → 存第一批
// → 複製上一批（日期重選）＋加人＋個別調整 → 存第二批 → 「呈報」勾選兩批一次送 → 假參不能核定
// → 連長看批次彙總、整批核定、逐筆剔退。需先 npm run emulators、npm run seed、npm run dev（僅本機 demo 專案）。
import { webkit, devices } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { connectEmulator } from './emulator-admin.mjs';

const BASE = process.env.LW_BASE_URL ?? 'http://127.0.0.1:5173';
const PW = 'LeaveDemo#2027';
const OUT = 'test-results/mobile-batch-proxy';
mkdirSync(OUT, { recursive: true });
const { db } = connectEmulator();
const checks = [];
const record = (name, pass, detail = '') => {
  checks.push({ name, pass: !!pass, detail });
  console.log(`${pass ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`);
};
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');

// 重跑前清掉本腳本之前產生的 2027-01 排假與模擬人員假單
for (const d of (await db.collection('lw_weekly_schedules').get()).docs) {
  if (d.id.startsWith('CAL_') && String(d.data().leaveStartDate).startsWith('2027-01-')) await d.ref.delete();
}
for (const d of (await db.collection('lw_leave_records').get()).docs) if (/^p-s\d+$/.test(String(d.data().personId))) await d.ref.delete();

// ── 擴充至 80 人：在既有種子名冊外補 70 名模擬人員（模擬01～模擬70，分屬模擬一～四排）──
const existing = (await db.collection('lw_personnel').where('employmentStatus', '==', 'ACTIVE').get()).docs.filter((d) => !/^p-s\d+$/.test(d.id)).length;
const extra = 80 - existing;
for (const d of (await db.collection('lw_personnel').get()).docs) {
  const m = d.id.match(/^p-s(\d+)$/);
  if (m && Number(m[1]) > extra) { await d.ref.delete(); await db.doc(`lw_public_roster/${d.id}`).delete(); }
}
for (let i = 1; i <= extra; i += 1) {
  const pid = `p-s${pad(i)}`;
  const profile = {
    name: `模擬${pad(i)}`, rank: '二兵', rankTier: 'ENLISTED', serviceType: 'VOLUNTEER', department: `模擬${'一二三四'[(i - 1) % 4]}排`,
    gender: 'MALE', isIndigenous: false, indigenousTribe: null, residenceZone: 'LOCAL_COUNTY', expectedDischargeDate: '2029-06-30',
    commissionDate: '2025-01-01', nightOutTier: 'PASS_ONLY',
  };
  await db.doc(`lw_personnel/${pid}`).set({
    personId: pid, rollcallPersonId: null, phone: `0922${pad(i)}0000`.slice(0, 10), employmentStatus: 'ACTIVE',
    submittedProfile: profile, approvedProfile: profile, approvalStatus: 'APPROVED', createdByMode: 'SEED', createdBy: 'seed',
    accountUid: null, mustRefillBalancesOnReturn: false, createdAt: now, updatedAt: now, updatedBy: 'seed',
  });
  await db.doc(`lw_public_roster/${pid}`).set({
    personId: pid, personDisplayName: `二兵 ${profile.name}`, department: profile.department, rankTier: 'ENLISTED',
    employmentStatus: 'ACTIVE', isApproved: true, updatedBy: 'seed', updatedAt: now,
  });
  // 2027 期初：補假 5、榮譽假 4；模擬05 補假 0（測額度不足）
  await db.doc(`lw_opening_balances/${pid}_2027`).set({
    personId: pid, year: 2027, comfortQuota: 0, carryIn: { compensatory: i === 5 ? 0 : 5, honor: 4, advanceDebt: 0 },
    carryInSource: null, status: 'APPROVED', updatedBy: 'seed', updatedAt: now,
  });
}
const total = (await db.collection('lw_personnel').where('employmentStatus', '==', 'ACTIVE').get()).size;
record('模擬名冊：在職現員共 80 人', total === 80, `既有 ${existing}＋模擬 ${extra}`);

const browser = await webkit.launch({ headless: true });
const newPage = async () => {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
  const p = await ctx.newPage();
  p.setDefaultTimeout(25_000);
  return p;
};
const shot = (p, name) => p.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
const txt = async (loc) => (await loc.innerText()).replace(/\s+/g, ' ');
const login = async (p, phone, route) => {
  await p.goto(`${BASE}/#/${route}`);
  await p.getByLabel('手機號碼').fill(phone);
  await p.getByLabel('密碼', { exact: true }).fill(PW);
  await p.getByRole('button', { name: '登入', exact: true }).click();
};
const gotoMonth = async (pg, ty, tm) => {
  for (let g = 0; g < 36; g += 1) {
    const hdr = await pg.getByTestId('unit-month-calendar').locator('span.text-base').first().innerText();
    const m = hdr.match(/(\d{4})\s*年\s*(\d{1,2})\s*月/);
    if (!m || (Number(m[1]) === ty && Number(m[2]) === tm)) return;
    await pg.getByRole('button', { name: Number(m[1]) < ty || (Number(m[1]) === ty && Number(m[2]) < tm) ? '下個月' : '上個月' }).click();
  }
};
const sched = async () => (await db.collection('lw_weekly_schedules').get()).docs
  .map((d) => ({ id: d.id, ...d.data() })).filter((d) => d.id.startsWith('CAL_') && d.mode === 'LEAVE' && String(d.leaveStartDate).startsWith('2027-01-'));
const pidOf = (n) => `p-s${pad(n)}`;
const cb = (pg, n) => pg.getByLabel(`勾選 二兵 模擬${pad(n)}`);

try {
  const hr = await newPage();
  await login(hr, '0911000004', 'calendar');
  await hr.getByTestId('unit-month-calendar').waitFor();
  await gotoMonth(hr, 2027, 1);
  await hr.getByTestId('month-cell-2027-01-14').click();
  await hr.getByTestId('month-cell-2027-01-17').click();
  await hr.getByTestId('calendar-role-actions').getByRole('button', { name: /^排週表/ }).click();
  await hr.getByTestId('hr-tab-fill').waitFor();
  const navText = await txt(hr.getByLabel('假參排假入口'));
  record('假參頁三個入口：批次代填／待審／呈報', navText.includes('批次代填') && navText.includes('待審') && navText.includes('呈報'), navText);
  const rng = await txt(hr.getByTestId('hr-auto-range-summary'));
  record('框選 01/14～01/17：4 日，例假 2 日（週六日）、非例假 2 日', rng.includes('4 日') && rng.includes('例假 2 日') && rng.includes('非例假 2 日'), rng);

  // 個人複選（篩選模擬一排，勾 6 人）
  await hr.getByLabel('分梯排組篩選').selectOption('模擬一排');
  const shownCount = await hr.getByTestId('batch-person-checklist').locator('li').count();
  record('排組篩選：模擬一排列出 18 人（80 人名冊中）', shownCount === 18, `列出 ${shownCount}`);
  for (const n of [1, 5, 9, 13, 17, 21]) await cb(hr, n).check();
  record('預設不代填（本人回報），假參需主動選假別', (await hr.getByLabel('整批假別').inputValue()) === 'MEMBER_REPORT');
  await hr.getByLabel('整批假別').selectOption('COMPENSATORY');
  const issues1 = await txt(hr.getByTestId('batch-issues'));
  record('同批套補假：模擬05 補假不足被逐人指出（含日期、剩餘、需求），未默默略過', issues1.includes('模擬05') && issues1.includes('補假不足') && issues1.includes('01/14～01/17') && issues1.includes('需 2 日'), issues1);
  await hr.getByTestId('save-schedule-block-btn').click();
  const blockedMsg = await txt(hr.getByText(/尚有 1 項未修正，未存檔/));
  record('有問題時按存檔會被擋下並說明，不寫入任何草稿', blockedMsg.includes('模擬05') && (await sched()).length === 0, blockedMsg.slice(0, 80));
  await shot(hr, 'B1-hr-issue-per-person');

  await hr.getByTestId('batch-per-person-toggle').click();
  await hr.getByLabel('二兵 模擬05 假別').selectOption('HONOR');
  record('個別換假別：模擬05 改榮譽假後問題消失', (await hr.getByTestId('batch-issues').count()) === 0);
  await hr.getByLabel('常用名單名稱').fill('一排週末組');
  await hr.getByTestId('quick-save-fav').click();
  await hr.getByTestId('save-schedule-block-btn').click();
  const saved1 = await txt(hr.getByText(/已存成「/));
  const b1 = await sched();
  record('存第一批草稿：6 人，5 人補假 2 日、模擬05 榮譽假 2 日，標記假參代填', saved1.includes('6 人') && b1.length === 6
    && b1.filter((e) => e.allocations?.[0]?.leaveType === 'COMPENSATORY').length === 5
    && b1.find((e) => e.personId === pidOf(5))?.allocations?.[0]?.leaveType === 'HONOR'
    && b1.every((e) => e.status === 'DRAFT' && e.proxyFilledByUid), saved1);

  // 第二批：重選日期 → 複製上一批 → 加人 → 個別調整
  await hr.getByTestId('month-cell-2027-01-21').click();
  await hr.getByTestId('month-cell-2027-01-24').click();
  await hr.getByLabel('複製上一批').selectOption({ index: 1 });
  await hr.getByTestId('quick-copy-batch').click();
  const copyMsg = await txt(hr.getByText(/已從上一批/));
  record('複製上一批：帶出 6 人與補假，日期用這次重選的 01/21～01/24', copyMsg.includes('加入 6 人') && (await hr.getByLabel('整批假別').inputValue()) === 'COMPENSATORY', copyMsg);
  await hr.getByLabel('常用名單', { exact: true }).selectOption('一排週末組');
  await hr.getByTestId('quick-add-fav').click();
  const favMsg = await txt(hr.getByText(/常用名單「一排週末組」/));
  record('常用名單可再套用（同一批人不重複加）', favMsg.includes('加入 6 人'), favMsg);
  await hr.getByLabel('分梯排組篩選').selectOption('');
  await hr.getByLabel('分梯搜尋人員').fill('模擬02');
  await cb(hr, 2).check();
  const issues2 = await txt(hr.getByTestId('batch-issues'));
  record('第二批：模擬05 又缺補假被指出；其他人第一批佔用 2 日後仍夠用', issues2.includes('模擬05') && !issues2.includes('模擬01'), issues2);
  await hr.getByTestId('batch-per-person-toggle').click();
  await hr.getByLabel('二兵 模擬05 假別').selectOption('HONOR');
  await hr.getByLabel('二兵 模擬09 假別').selectOption('MEMBER_REPORT');
  record('個別調整後無問題（模擬05 榮譽假、模擬09 改本人回報）', (await hr.getByTestId('batch-issues').count()) === 0);
  await shot(hr, 'B2-hr-copy-batch-adjust');
  await hr.getByTestId('save-schedule-block-btn').click();
  await hr.getByText(/已存成「/).waitFor();
  const b2 = (await sched()).filter((e) => e.leaveStartDate === '2027-01-21');
  record('存第二批：7 人（含加入的模擬02）', b2.length === 7 && b2.some((e) => e.personId === pidOf(2)) && b2.find((e) => e.personId === pidOf(9))?.allocations?.length === 0, `共 ${b2.length}`);

  // 呈報：兩批一起送
  await hr.getByTestId('hr-tab-report').click();
  const sum0 = await txt(hr.getByTestId('hr-saved-blocks-card'));
  record('呈報頁：兩批各自列出期間、人數與假別彙總', sum0.includes('補假 5 人／10 日') && sum0.includes('榮譽假 1 人／2 日') && sum0.includes('待本人回報 1 人'), sum0.slice(0, 200));
  await shot(hr, 'B3-hr-report-two-batches');
  await hr.getByTestId('submit-all-schedule-blocks').click();
  const subMsg = await txt(hr.getByText(/一次呈報連長核定/));
  const pend = await sched();
  const recs0 = (await db.collection('lw_leave_records').where('personId', '==', pidOf(1)).get()).size;
  record('兩批一次呈報：13 筆待連長核定，尚未產生任何正式假單（不扣假）', subMsg.includes('2 個區塊') && pend.every((e) => e.status === 'PENDING_COMMANDER') && pend.length === 13 && recs0 === 0, subMsg);

  // 假參不能核定
  await hr.evaluate(() => { location.hash = '#/review'; });
  await hr.getByRole('tab', { name: /待複審/ }).click();
  await hr.getByTestId('final-batch-groups').waitFor();
  const hrApprove = await hr.getByRole('button', { name: /整批核定|核定並公告|代理複審核准/ }).count();
  record('假參在待複審只能看，沒有任何核定按鈕', hrApprove === 0, `核定按鈕 ${hrApprove}`);
  await hr.context().close();

  // 連長：批次彙總 → 整批核定第一批；第二批逐筆剔退模擬02、其餘整批核定
  const cmd = await newPage();
  await login(cmd, '0911000001', 'review');
  await cmd.getByRole('tab', { name: /待複審/ }).click();
  const g1 = cmd.locator('section[data-testid^="final-batch-"]').filter({ hasText: '01/14～01/17' });
  const g1t = await txt(g1);
  record('連長看到批次彙總：期間、6 人、假別人數日數、假參代填人數', g1t.includes('6 人') && g1t.includes('補假 5 人／10 日') && g1t.includes('假參代填 6 人'), g1t.slice(0, 160));
  await shot(cmd, 'B4-cmd-batch-summary');
  await g1.getByRole('button', { name: /整批核定/ }).click();
  await cmd.getByText(/整批核定並公告完成：共 6 筆/).waitFor();
  const g2 = cmd.locator('section[data-testid^="final-batch-"]').filter({ hasText: '01/21～01/24' });
  await g2.getByRole('button', { name: /逐筆核定／剔退/ }).click();
  const item02 = (await sched()).find((e) => e.personId === pidOf(2) && e.leaveStartDate === '2027-01-21');
  await cmd.getByTestId(`final-item-${item02.id}`).getByRole('button', { name: /剔退/ }).click();
  await cmd.getByLabel('退件理由').fill('本梯在營人數不足，請改下週');
  await cmd.getByRole('button', { name: '確認剔退' }).click();
  await cmd.getByText(/剔退|退回/).first().waitFor();
  await cmd.waitForTimeout(800);
  await g2.getByRole('button', { name: /整批核定（6 人）/ }).click();
  await cmd.getByText(/整批核定並公告完成：共 6 筆/).waitFor();
  await shot(cmd, 'B5-cmd-after-decisions');
  await cmd.context().close();

  const fin = await sched();
  const recs = (await db.collection('lw_leave_records').get()).docs.map((d) => d.data()).filter((r) => /^p-s\d+$/.test(String(r.personId)));
  const rej = fin.find((e) => e.id === item02.id);
  record('連長決定後：12 筆核定、模擬02 剔退（含理由）、核定者才產生正式假單',
    fin.filter((e) => e.status === 'APPROVED').length === 12 && rej.status === 'REJECTED_BY_HR' && rej.rejectionReason.includes('在營人數')
      && recs.filter((r) => r.leaveType === 'COMPENSATORY').length === 9 && recs.filter((r) => r.leaveType === 'HONOR').length === 2
      && !recs.some((r) => r.personId === pidOf(2)),
    `核定 ${fin.filter((e) => e.status === 'APPROVED').length}、補假單 ${recs.filter((r) => r.leaveType === 'COMPENSATORY').length}、榮譽假單 ${recs.filter((r) => r.leaveType === 'HONOR').length}`);
} catch (e) {
  record('流程未中斷', false, e.message.split('\n')[0]);
} finally {
  await browser.close();
  const failed = checks.filter((c) => !c.pass);
  console.log(`\n結果：${checks.length - failed.length}/${checks.length} 通過`);
  process.exit(failed.length ? 1 : 0);
}
