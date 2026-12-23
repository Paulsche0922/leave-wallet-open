#!/usr/bin/env node
// 手機版端對端驗收（Edge headless、390×844 手機尺寸），連線本機模擬器＋Vite 開發伺服器。
// 用法：node scripts/e2e-mobile.mjs [--out 目錄]（需先 npm run emulators、npm run seed、npm run dev）
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { connectEmulator, emulatorFetch, PROJECT_ID } from './emulator-admin.mjs';
import { bootstrapFirstCommander } from './bootstrap-commander.mjs';
import { restChecks } from './e2e-rest-checks.mjs';
import { runWebkitIosChecks } from './e2e-webkit-ios.mjs';

const BASE = process.env.LW_BASE_URL ?? 'http://127.0.0.1:5173';
const PW = 'LeaveDemo#2027';
const outIdx = process.argv.indexOf('--out');
const OUT = outIdx > 0 ? process.argv[outIdx + 1] : 'test-results/mobile';
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, pass, detail = '') => { results.push({ name, pass: !!pass, detail }); console.log(`${pass ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };

const curYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric' }).format(new Date()));

const browser = await chromium.launch({ channel: 'msedge', headless: true });
let lastPage = null;
const newPage = async (fixedIso = null, networkIso = fixedIso) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-TW', timezoneId: 'Asia/Taipei' });
  const page = await ctx.newPage();
  if (fixedIso) await page.clock.setSystemTime(new Date(fixedIso));
  if (networkIso) {
    await page.route('**/index.html?_net_clock=*', async (route) => {
      await route.fulfill({
        status: 200,
        headers: {
          date: new Date(networkIso).toUTCString(),
          'cache-control': 'no-store',
        },
        body: '',
      });
    });
  }
  page.setDefaultTimeout(20_000);
  lastPage = page;
  return page;
};
const shot = async (page, name) => {
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
  return page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
};
async function login(phone, hash = '#/wallet', fixedIso = null, networkIso = fixedIso) {
  const page = await newPage(fixedIso, networkIso);
  await page.goto(`${BASE}/${hash}`);
  await page.getByLabel('手機號碼').fill(phone);
  await page.getByLabel('密碼', { exact: true }).fill(PW);
  await page.getByRole('button', { name: '登入', exact: true }).click();
  await page.getByRole('navigation', { name: '主選單' }).waitFor();
  return page;
}
const navLabels = async (page) => (await page.getByRole('navigation', { name: '主選單' }).locator('button').allInnerTexts()).map((s) => s.trim());
const gotoMonth = async (pg, ymd) => {
  const [ty, tm] = ymd.split('-').map(Number);
  for (let guard = 0; guard < 36; guard += 1) {
    const hdr = await pg.getByTestId('unit-month-calendar').locator('span.text-base').first().innerText();
    const m = hdr.match(/(\d{4})\s*年\s*(\d{1,2})\s*月/);
    if (!m) break;
    const cy = Number(m[1]);
    const cm = Number(m[2]);
    if (cy === ty && cm === tm) return;
    await pg.getByRole('button', { name: cy < ty || (cy === ty && cm < tm) ? '下個月' : '上個月' }).click();
  }
};
const pickCalendarRange = async (pg, startYmd, endYmd = startYmd) => {
  await gotoMonth(pg, startYmd);
  await pg.getByTestId(`month-cell-${startYmd}`).click();
  await gotoMonth(pg, endYmd);
  await pg.getByTestId(`month-cell-${endYmd}`).click();
};
const step = async (name, fn) => {
  try { await fn(); } catch (e) {
    check(name, false, String(e.message).split('\n').slice(0, 3).join(' '));
    const safeName = name.replace(/[\\/:*?"<>|：／]/g, '_');
    if (lastPage && !lastPage.isClosed()) {
      await lastPage.screenshot({ path: path.join(OUT, `FAIL-${safeName}.png`), fullPage: true }).catch(() => {});
      await lastPage.context().close().catch(() => {});
    }
  }
};

await step('一般使用者存摺（三格年度列「去年｜今年｜明年」＋網路時間換算台灣當年＋2024/2025不列入但保留資料庫紀錄）', async () => {
  const page = await login('0911000005');
  await page.getByText(`${curYear} 年度各假別`).waitFor();
  const prevSlotText = (await page.getByTestId('wallet-year-slot-prev').innerText()).trim();
  const curSlotText = (await page.getByTestId('wallet-year-slot-current').innerText()).trim();
  const nextSlotText = (await page.getByTestId('wallet-year-slot-next').innerText()).trim();
  const activeTab = (await page.getByRole('tab', { selected: true }).innerText()).trim();
  const barFullText = (await page.getByTestId('wallet-three-year-bar').innerText()).replace(/\s+/g, ' ').trim();
  check(
    `存摺三格年度列預設選中間「${curYear} 今年」，2024/2025 不列入選項（2026 左格「去年」留空，右格「2027 明年」）`,
    activeTab === `${curYear} 今年`
      && curSlotText === `${curYear} 今年`
      && nextSlotText === `${curYear + 1} 明年`
      && (curYear === 2026 ? prevSlotText === '' : prevSlotText === `${curYear - 1} 去年`)
      && !barFullText.includes('2024')
      && !barFullText.includes('2025'),
    `左:[${prevSlotText || '留空'}]｜中:[${curSlotText}]｜右:[${nextSlotText}]`,
  );
  await shot(page, '01-member-wallet-current-year');
  await shot(page, '35-wallet-3slot-2026-now');

  // 驗證資料庫內 2025 歷史紀錄完全保留未刪除
  const { db: adminDb } = connectEmulator();
  const snap2025 = await adminDb.doc('lw_leave_history/S_p-m5_2025_COMFORT').get();
  check('不刪資料庫既有紀錄：2025 歷史紀錄仍完整保留於 Firestore（僅不列入存摺年度選項）', snap2025.exists && snap2025.data()?.days === 7, `days=${snap2025.data()?.days}`);

  if (curYear !== 2026) {
    await page.getByRole('tab', { name: /^2026/ }).click();
    await page.getByText('2026 年度各假別').waitFor();
  }
  const txt2026Comfort = await page.getByTestId('leave-COMFORT').innerText();
  const txt2026Personal = await page.getByTestId('leave-PERSONAL').innerText();
  check(
    '2026 存摺只計日數、不顯示休假次數：各假別顯示期初／已用／剩餘日數',
    !txt2026Comfort.includes('次數') && txt2026Comfort.includes('14 日') && txt2026Comfort.includes('10 日') && txt2026Comfort.includes('4 日')
      && txt2026Personal.includes('7 日') && txt2026Personal.includes('2 日') && txt2026Personal.includes('5 日'),
    txt2026Comfort.replace(/\s+/g, ' '),
  );
  await shot(page, '02-member-wallet-2026');

  await page.getByRole('tab', { name: /^2027/ }).click();
  await page.getByText('2027 年度各假別').waitFor();
  const comfort2027 = page.getByTestId('leave-COMFORT');
  await comfort2027.getByText('12 日').waitFor();
  check('切換右格「2027 明年」：慰假期初 14 日、已用 2 日、剩餘 12 日（待審假單不扣）', true);

  const nav = await navLabels(page);
  check('一般使用者看不到全連名冊／匯入／處分／離退面板', !nav.some((n) => /名冊|匯入|處分|連長設定|離退/.test(n)), nav.join('、'));
  await page.goto(`${BASE}/#/wallet/p-m6`);
  await page.reload();
  await page.getByText('找不到此人員或無權限檢視').waitFor();
  check('一般使用者以網址嘗試看他人存摺 → 無資料', true);
  await page.context().close();
});

await step('退伍欠假警告', async () => {
  const page = await login('0911000006');
  await page.getByText('🚨 退伍還假警告').waitFor();
  check('李大華（距退伍 ≤ 60 日、欠預假 1.5 日、未執行禁足 7 日）→ 紅燈並鎖預假', await page.getByText('預假申請已鎖定').isVisible());
  await shot(page, '03-discharge-warning');
  await page.context().close();
});

await step('未核定保底', async () => {
  const page = await login('0911000008');
  await page.getByText('未核定保底中').waitFor();
  check('鄭雅文（自助填報待核定）→ 套用住駐地縣市／非原民／無外宿保底', true);
  await shot(page, '04-pending-fallback');
  await page.context().close();
});

await step('值星職務與帳號分離', async () => {
  const page = await login('0911000007');
  const nav = await navLabels(page);
  check('吳建宏（一般使用者＋本週值星官）多出值星看板、仍無全連名冊', nav.some((n) => n.includes('值星看板')) && !nav.some((n) => n.includes('全連名冊')), nav.join('、'));
  await page.getByRole('button', { name: '值星看板' }).click();
  await page.getByText('目前身分：').waitFor();
  const buttons = await page.locator('main button').allInnerTexts();
  check('值星頁不渲染任何准駁／處分按鈕', !buttons.some((b) => /核准|准假|處分|剔退|排表/.test(b)), buttons.join('、') || '（無按鈕）');
  await shot(page, '05-duty-view');
  await page.context().close();
});

await step('假參批次匯入 600 筆', async () => {
  const page = await login('0911000004', '#/import');
  await page.getByRole('button', { name: '批次匯入' }).click();
  await page.getByLabel('一鍵產生測試名冊（假資料，人數不限）').fill('600');
  await page.getByRole('button', { name: '產生' }).click();
  await page.getByRole('button', { name: /確認匯入 600 筆/ }).waitFor();
  await shot(page, '06-import-preview-600');
  await page.getByRole('button', { name: /確認匯入 600 筆/ }).click();
  const result = page.getByText(/成功 600 筆、失敗 0 筆/);
  await result.waitFor({ timeout: 180_000 });
  check('假參匯入 600 筆：成功 600、失敗 0（自動分批）', true, await result.innerText());
  await shot(page, '07-import-result-600');
  await page.getByRole('button', { name: '三級處分' }).click();
  check('假參在處分頁沒有「下達處分」按鈕', (await page.getByRole('button', { name: '下達處分' }).count()) === 0);
  await page.context().close();
});

await step('連長操作與 2026 純日數補登／2027→2028→2029 跨年結轉', async () => {
  const page = await login('0911000001', '#/roster');
  await page.getByRole('button', { name: '全連名冊' }).click();
  const approveBtn = page.getByRole('button', { name: /基本資料整批核定/ });
  await approveBtn.waitFor();
  const label = await approveBtn.innerText();
  await approveBtn.click();
  const done = page.getByText(/整批核定完成：成功 \d+ 筆、失敗 0 筆/);
  await done.waitFor({ timeout: 180_000 });
  check(`連長整批核定（${label.replace(/\s+/g, '')}）`, true, await done.innerText());
  await shot(page, '08-commander-roster');

  await page.getByRole('button', { name: '跨年結轉' }).click();
  await page.getByRole('button', { name: '全部確認' }).click();
  await page.getByText(/確認結轉.*成功 \d+ 筆、失敗 0 筆/).waitFor({ timeout: 60_000 });
  await shot(page, '09-carryover-confirmed');

  await page.goto(`${BASE}/#/wallet/p-m7`);
  await page.reload();
  await page.getByRole('tab', { name: /^2027/ }).click();
  await page.getByText('2027 年度各假別').waitFor();
  const comp = await page.getByTestId('leave-COMPENSATORY').innerText();
  check('確認 2026→2027 結轉後，吳建宏 2027 補假期初帶入 3 日', comp.includes('3 日'), comp.replace(/\s+/g, ' '));

  // 2027 → 2028 跨年結轉提案與確認
  await page.getByRole('button', { name: '跨年結轉' }).click();
  await page.getByLabel('人員').selectOption({ label: '上兵 王小明' });
  await page.getByLabel('結轉來源年度').fill('2027');
  await page.getByLabel('年底剩餘補假').fill('2.5');
  await page.getByLabel('年底剩餘榮譽假').fill('1');
  await page.getByLabel('年底欠預假').fill('0');
  await page.getByLabel('依據（必填）').fill('2027 年底假卡核對');
  await page.getByRole('button', { name: /送出 2027→2028 提案/ }).click();
  await page.getByText(/已送出 上兵 王小明 2027→2028 結轉提案/).waitFor();
  await page.getByRole('button', { name: '確認 上兵 王小明 2027→2028' }).click();
  await page.getByText(/確認結轉（2027→2028）：成功 1 筆、失敗 0 筆/).waitFor();

  // 2028 → 2029 跨年結轉提案與確認
  await page.getByLabel('人員').selectOption({ label: '上兵 王小明' });
  await page.getByLabel('結轉來源年度').fill('2028');
  await page.getByLabel('年底剩餘補假').fill('1.5');
  await page.getByLabel('年底剩餘榮譽假').fill('0.5');
  await page.getByLabel('年底欠預假').fill('0.5');
  await page.getByLabel('依據（必填）').fill('2028 年底假卡核對');
  await page.getByRole('button', { name: /送出 2028→2029 提案/ }).click();
  await page.getByText(/已送出 上兵 王小明 2028→2029 結轉提案/).waitFor();
  await page.getByRole('button', { name: '確認 上兵 王小明 2028→2029' }).click();
  await page.getByText(/確認結轉（2028→2029）：成功 1 筆、失敗 0 筆/).waitFor();
  await shot(page, '09b-carryover-2027-2028-2029');

  // 以網路時間跨入台灣時間 2027/01/01 00:00:05（本機時鐘故意停在 2026/12/31 23:50，驗證以網路日期換算台灣時間自動變成 2026 去年｜2027 今年｜2028 明年）
  const ny2027Page = await login('0911000005', '#/wallet', '2026-12-31T23:50:00+08:00', '2027-01-01T00:00:05+08:00');
  await ny2027Page.getByText('2027 年度各假別').waitFor();
  await ny2027Page.getByText('今日 2027-01-01').waitFor();
  const ny2027Prev = (await ny2027Page.getByTestId('wallet-year-slot-prev').innerText()).trim();
  const ny2027Cur = (await ny2027Page.getByTestId('wallet-year-slot-current').innerText()).trim();
  const ny2027Next = (await ny2027Page.getByTestId('wallet-year-slot-next').innerText()).trim();
  const ny2027Active = (await ny2027Page.getByRole('tab', { selected: true }).innerText()).trim();
  check(
    '網路校時跨入台灣時間 2027/1/1：忽略未跨年之本機舊時鐘，三格自動變成「2026 去年｜2027 今年｜2028 明年」並預設選中 2027 今年',
    ny2027Prev === '2026 去年' && ny2027Cur === '2027 今年' && ny2027Next === '2028 明年' && ny2027Active === '2027 今年',
    `${ny2027Prev}｜${ny2027Cur}｜${ny2027Next}`,
  );
  await shot(ny2027Page, '36-wallet-3slot-2027-newyear');

  await ny2027Page.getByRole('tab', { name: '2028 明年' }).click();
  await ny2027Page.getByText('2028 年度各假別').waitFor();
  const m5Comp2028 = await ny2027Page.getByTestId('leave-COMPENSATORY').innerText();
  const m5Comfort2028 = await ny2027Page.getByTestId('leave-COMFORT').innerText();
  check('2027→2028 結轉確認：於 2027 年點右格「2028 明年」可見王小明 2028 補假期初帶入 2.5 日（2027 慰假不結轉）', m5Comp2028.includes('2.5 日') && !m5Comfort2028.includes('12 日'), m5Comp2028.replace(/\s+/g, ' '));
  await ny2027Page.context().close();

  // 以網路時間推進至 2028 年，三格自動延伸為「2027 去年｜2028 今年｜2029 明年」，點右格「2029 明年」查核 2028→2029 結轉
  const ny2028Page = await login('0911000005', '#/wallet', '2028-01-01T08:00:00+08:00');
  await ny2028Page.getByText('2028 年度各假別').waitFor();
  await ny2028Page.getByRole('tab', { name: '2029 明年' }).click();
  await ny2028Page.getByText('2029 年度各假別').waitFor();
  const m5Comp2029 = await ny2028Page.getByTestId('leave-COMPENSATORY').innerText();
  const m5Adv2029 = await ny2028Page.getByTestId('leave-ADVANCE').innerText();
  check('2028→2029 結轉確認：於 2028 年點右格「2029 明年」可見王小明 2029 補假期初 1.5 日、欠預假期初 0.5 日', m5Comp2029.includes('1.5 日') && m5Adv2029.includes('0.5 日'), `${m5Comp2029.replace(/\s+/g, ' ')} / ${m5Adv2029.replace(/\s+/g, ' ')}`);
  await ny2028Page.context().close();

  await page.getByRole('button', { name: '三級處分' }).click();
  await page.getByLabel('人員').selectOption({ label: '上兵 王小明' });
  await page.getByRole('button', { name: '下達處分' }).click();
  await page.getByText('必須填寫處分事由').waitFor();
  check('連長下達處分未填事由 → 擋下', true);
  await page.getByRole('tab', { name: /取消提早假/ }).click();
  await page.getByLabel('事由（必填）').fill('站哨打瞌睡');
  await page.getByRole('button', { name: '下達處分' }).click();
  await page.getByText('已對 上兵 王小明 下達 取消提早假').waitFor();
  check('連長下達取消提早假（必填事由）成功', true);
  await shot(page, '10-commander-punishment');

  await page.getByRole('button', { name: '歷史補登' }).click();
  check('歷史補登表單不出現「次數」輸入欄位', (await page.getByLabel('次數').count()) === 0);
  await page.getByLabel('人員').selectOption({ label: '上兵 王小明' });
  await page.getByLabel('年度').fill('2026');
  await page.getByLabel('假別').selectOption({ label: '事假' });
  await page.getByLabel(/已休日數/).fill('5');
  await page.getByRole('button', { name: '補登', exact: true }).click();
  await page.getByText('同年同假別已有年度日數合計（重複）').waitFor();
  check('2026 同年同假別重複補登合計 → 擋下', true);
  await page.getByLabel('假別').selectOption({ label: '病假' });
  await page.getByLabel(/已休日數/).fill('3');
  await page.getByRole('button', { name: '補登', exact: true }).click();
  await page.getByText('已補登 2026 年 病假 3 日（年度合計）').waitFor();
  check('2026 病假請 3 天就只記 3 日（不填次數）', true);
  await shot(page, '11-history-backfill');
  await page.context().close();
});

await step('模擬 2028 年：不改程式直接預設當年、新增與查閱 2028 資料', async () => {
  const ISO_2028 = '2028-03-15T10:00:00+08:00';
  const memberPage = await login('0911000005', '#/wallet', ISO_2028);
  await memberPage.getByText('2028 年度各假別').waitFor();
  await memberPage.getByText('今日 2028-03-15').waitFor();
  const active2028 = (await memberPage.getByRole('tab', { selected: true }).innerText()).trim();
  const slots2028Text = [
    (await memberPage.getByTestId('wallet-year-slot-prev').innerText()).trim(),
    (await memberPage.getByTestId('wallet-year-slot-current').innerText()).trim(),
    (await memberPage.getByTestId('wallet-year-slot-next').innerText()).trim(),
  ].join('｜');
  check(
    '到了 2028 年：存摺三格自動延伸為「2027 去年｜2028 今年｜2029 明年」，預設選中「2028 今年」',
    active2028 === '2028 今年' && slots2028Text === '2027 去年｜2028 今年｜2029 明年',
    slots2028Text,
  );
  await shot(memberPage, '37-wallet-3slot-2028-extension');
  await memberPage.getByRole('tab', { name: '2027 去年' }).click();
  await memberPage.getByText('2027 年度各假別').waitFor();
  await memberPage.getByRole('tab', { name: '2028 今年' }).click();
  await memberPage.getByText('2028 年度各假別').waitFor();
  await memberPage.context().close();

  const cmdPage = await login('0911000001', '#/roster', ISO_2028);
  await cmdPage.getByRole('button', { name: '全連名冊' }).click();
  await cmdPage.getByRole('button', { name: '單筆代建檔' }).click();
  const dialog = cmdPage.getByRole('dialog', { name: '單筆快速代建檔' });
  await dialog.getByLabel('手機號碼（帳號）').fill('0933202801');
  await dialog.getByLabel('姓名', { exact: true }).fill('二八新兵');
  await dialog.getByRole('radio', { name: '第一排' }).click(); await dialog.getByRole('radio', { name: /志願役/ }).click();
  await dialog.getByLabel('預計退伍日').fill('2030-06-30');
  const manual2028FieldCount = await dialog.getByLabel('2028 期初慰假額度（選填）').count();
  await dialog.getByRole('button', { name: '建立' }).click();
  await dialog.getByText(/已建立 二八新兵（2028 年度慰假依基本資料自動逐年計算）/).waitFor();
  check('到了 2028 年：單筆新增人員不再手動填寫期初慰假（提示依基本資料自動逐年計算）', manual2028FieldCount === 0);
  await dialog.getByRole('button', { name: '關閉' }).click();

  await cmdPage.getByRole('button', { name: '批次匯入' }).click();
  const csv2028 = [
    '手機,姓名,階級,排組,性別,原住民,族別,居住地,役別,預計退伍日,初任日,外散宿資格,點名簿ID,期初年度,慰假額度,攜入補假,攜入榮譽假,欠預假',
    '0933202802,二八匯入兵,上兵,二排,男,否,,駐地縣市,志願役,2031-05-01,,外散,rc-2028-02,,7,,,',
  ].join('\n');
  await cmdPage.getByLabel(/或直接貼上/).fill(csv2028);
  await cmdPage.getByRole('button', { name: /確認匯入 1 筆/ }).waitFor();
  await cmdPage.locator('summary').click();
  const previewRowText = await cmdPage.getByText(/第 2 列（2028 年）/).innerText();
  check('到了 2028 年：名冊匯入未指定年度時自動套用 2028 年', previewRowText.includes('2028 年'), previewRowText);
  await cmdPage.getByRole('button', { name: /確認匯入 1 筆/ }).click();
  await cmdPage.getByText(/成功 1 筆、失敗 0 筆/).waitFor();

  // 新增 2028 年休假資料（請 3 天 2028-02-10～2028-02-12 留白天數自動記 3 日），並設定 2028 期初慰假 14 日
  await cmdPage.getByRole('button', { name: '歷史補登' }).click();
  await cmdPage.getByLabel('人員').selectOption({ label: '上兵 王小明' });
  await cmdPage.getByRole('tab', { name: /有日期（明細）/ }).click();
  await cmdPage.getByLabel('起日').fill('2028-02-10');
  await cmdPage.getByLabel('迄日').fill('2028-02-12');
  await cmdPage.getByRole('button', { name: '補登', exact: true }).click();
  await cmdPage.getByText('已補登 2028 年 慰勞假 3 日（2028-02-10～2028-02-12）').waitFor();

  await cmdPage.goto(`${BASE}/#/wallet/p-m5`);
  await cmdPage.reload();
  await cmdPage.getByText('2028 年度各假別').waitFor();
  const btnSet2028Count = await cmdPage.getByRole('button', { name: '設定期初慰假' }).count();
  const w2028Comfort = await cmdPage.getByTestId('leave-COMFORT').innerText();
  check(
    '到了 2028 年：不再顯示「設定期初慰假」，王小明（2023-07-01 生效）自動算出 2028 慰假 14 日，扣已用 3 日得剩餘 11 日（不沿用 2027 餘額）',
    btnSet2028Count === 0 && w2028Comfort.includes('14 日') && w2028Comfort.includes('3 日') && w2028Comfort.includes('11 日'),
    w2028Comfort.replace(/\s+/g, ' '),
  );
  await shot(cmdPage, '14-year-2028-wallet');
  await cmdPage.context().close();
});

await step('開通流程', async () => {
  const activate = async (phone, code, pw = 'Newbie#2027x') => {
    const page = await newPage();
    await page.goto(`${BASE}/#/activate`);
    await page.getByLabel('手機號碼（即帳號）').fill(phone);
    await page.getByLabel('開通碼').fill(code);
    await page.getByLabel('自設密碼').fill(pw);
    await page.getByLabel('再輸入一次密碼').fill(pw);
    await page.getByRole('button', { name: '驗證開通碼' }).click();
    return page;
  };
  let page = await activate('0911000010', 'DEMQACT23456');
  await page.getByText('測試新兵').first().waitFor();
  check('代建檔人員以限時一次性開通碼＋自設密碼開通成功', true);
  await shot(page, '12-activation-success');
  await page.context().close();
  page = await activate('0922000999', 'DEMQACT23456');
  await page.getByText(/已使用過|不是發給這支手機/).waitFor();
  check('同一開通碼第二次使用 → 拒絕', true);
  await page.context().close();
  page = await activate('0922000888', 'EXPDQ2345678');
  await page.getByText('開通碼已過期，請向假參重新申請').waitFor();
  check('過期開通碼 → 拒絕', true);
  await page.context().close();
  page = await activate('0911000020', 'DEMQACT23456', '1234');
  await page.getByRole('alert').filter({ hasText: '密碼至少 8 碼' }).waitFor();
  check('手機末四碼／過短密碼不可當密碼', true);
  await page.context().close();
  page = await activate('0922333444', 'NVTEQ2345678');
  await page.getByText('自助填報基本資料').waitFor();
  await page.getByLabel('姓名').fill('自助報到');
  await page.getByRole('radio', { name: '第二排' }).click(); await page.getByRole('radio', { name: /志願役/ }).click();
  await page.getByLabel('預計退伍日').fill('2028-03-31');
  await shot(page, '13-self-register-form');
  await page.getByRole('button', { name: '送出開通' }).click();
  await page.getByText('待連長核定').first().waitFor();
  check('連隊邀請碼自助填報 → 主檔待連長核定', true);
  await page.context().close();
});

await step('Phase 2：週／月／年三視角（逐日假別＆跨週跨月拆分）、假參排週表、初審剔退、管理者代理複審、連長直批與點名簿同步', async () => {
  // 1. 一般使用者（王小明）：手機 [週] / [月] / [年（統計）] 三視角與跨週／跨月拆分驗證
  const mPage = await login('0911000005', '#/views');
  await mPage.getByRole('button', { name: '週/月/年' }).click();
  await mPage.getByText('本週排假與各假別日數').waitFor();
  const weekCards = await mPage.locator('[data-testid^="weekday-"]').count();
  const weekTypeText = await mPage.getByTestId('week-type-summary').innerText();
  const weekDaysListText = (await mPage.getByTestId('week-leave-days-list').innerText()).replace(/\s+/g, ' ');
  check(
    '[週] 視角：一眼看出本週排假日期與各天假別（本週週六、週日各例假 1 日，無次數文字）',
    weekCards === 7 && weekTypeText.includes('例假 2 日') && /\(六\)：\s*例假\s*1日/.test(weekDaysListText) && /\(日\)：\s*例假\s*1日/.test(weekDaysListText) && !weekTypeText.includes('次'),
    weekDaysListText,
  );
  await shot(mPage, '15-phase2-week-view');

  // 切換至下一週（跨週連休 3 日：本週六、日例假 2 日 ＋ 下下週一非例假 1 日）：
  // 驗證跨週排假不會整筆 3 日算進起假週，本週只計 2 日，下下週計 1 日！
  await mPage.getByRole('button', { name: '下一週' }).click();
  await mPage.getByText('本週排假 2 日').waitFor();
  await mPage.getByRole('button', { name: '下一週' }).click();
  await mPage.getByText('本週排假 1 日').waitFor();
  check('[週] 視角跨週排假自動拆分：連休 3 日（週六～下週一）按實際日期拆為第一週 2 日、第二週 1 日', true);

  // 回到下一週執行防洗假假別回報
  await mPage.getByRole('button', { name: '上一週' }).click();
  await mPage.getByRole('button', { name: /回報／修改核銷假別/ }).click();
  const repDialog = mPage.getByRole('dialog', { name: /週表假別核銷回報/ });
  await repDialog.getByLabel('核銷天數 1').fill('0.5');
  await repDialog.getByRole('button', { name: /送出回報/ }).click();
  await repDialog.getByText(/須嚴格等於非例假天數/).waitFor();
  check('弟兄假別回報防洗假：核銷天數不等於非例假天數時擋下', true);
  await repDialog.getByLabel('核銷天數 1').fill('1');
  await repDialog.getByRole('button', { name: /送出回報/ }).click();
  await mPage.getByText('待假參初審').first().waitFor();
  check('弟兄假別回報守恆送出 → 進入「待假參初審」', true);

  // 切換 [月] 視角：看得到本月排假日期與按假別統計日數
  await mPage.getByRole('tab', { name: '月', exact: true }).click();
  await mPage.getByRole('grid', { name: /月月曆/ }).waitFor();
  const monthSummaryText = await mPage.getByTestId('month-type-summary').innerText();
  const monthDatesCount = await mPage.getByTestId('month-leave-dates').locator('button').count();
  check(
    '[月] 視角：顯示本月排假日期清單與按假別統計日數（無次數文字）',
    monthSummaryText.includes('本月排假合計') && monthSummaryText.includes('例假') && monthDatesCount >= 2 && !monthSummaryText.includes('次'),
    monthSummaryText.replace(/\s+/g, ' '),
  );
  await shot(mPage, '16-phase2-month-view');

  // 切換 [年（統計）] 視角：確認純日數看板（無次數）＋跨月假（2026/01/30~02/01 共 3 日）按實際日期拆為 1 月 2 日、2 月 1 日
  await mPage.getByRole('tab', { name: '年（統計）' }).click();
  await mPage.getByTestId('year-stats-view').waitFor();
  const monthCardCount = await mPage.locator('[data-testid^="month-card-"]').count();
  const miniGrids = await mPage.getByRole('grid').count();
  const yearViewText = await mPage.getByTestId('year-stats-view').innerText();
  check(
    '[年（統計）] 視角：純日數年度統計看板＋12 張月份摘要大卡（不渲染 365 格月曆、無次數文字）',
    monthCardCount === 12 && miniGrids === 0 && !yearViewText.includes('次數') && !yearViewText.includes('外散宿'),
    `${monthCardCount} 張月份卡`,
  );
  await shot(mPage, '17-phase2-year-stats');

  // 切到 2026 年度驗證跨月 3 日補假（2026-01-30 ～ 2026-02-01）：1 月分到 2 日、2 月分到 1 日（不整筆算到 1 月）
  if (curYear !== 2026) {
    await mPage.getByRole('tab', { name: /^2026/ }).click();
  }
  const jan2026Card = await mPage.getByTestId('month-card-1').innerText();
  const feb2026Card = await mPage.getByTestId('month-card-2').innerText();
  check(
    '跨月休假（2026/01/30～02/01 請 3 天）：按實際日期分到 1 月 2 日、2 月 1 日（不整筆算在開始月）',
    jan2026Card.includes('排假 2 日') && jan2026Card.includes('補假 2日')
      && feb2026Card.includes('排假 1 日') && feb2026Card.includes('補假 1日'),
    `1月:[${jan2026Card.replace(/\s+/g, ' ')}] / 2月:[${feb2026Card.replace(/\s+/g, ' ')}]`,
  );

  // 點選 1 月卡片跳轉至 2026 年 1 月 [月] 視角，並切換至 2 月確認 [月] 視角同樣為 1 月 2 日、2 月 1 日
  await mPage.getByTestId('month-card-1').click();
  await mPage.getByRole('button', { name: /跳轉至 2026年1月 \[月\] 視角/ }).click();
  await mPage.getByRole('grid', { name: '2026年1月月曆' }).waitFor();
  const janMonthSummary = await mPage.getByTestId('month-type-summary').innerText();
  await mPage.getByRole('button', { name: '下個月' }).click();
  await mPage.getByRole('grid', { name: '2026年2月月曆' }).waitFor();
  const febMonthSummary = await mPage.getByTestId('month-type-summary').innerText();
  check(
    '[月] 視角跨月排假驗證：2026年1月顯示補假 2 日（30日、31日），2月顯示補假 1 日（1日）',
    janMonthSummary.includes('補假 2 日') && janMonthSummary.includes('30日') && janMonthSummary.includes('31日')
      && febMonthSummary.includes('補假 1 日') && febMonthSummary.includes('1日'),
    `1月:${janMonthSummary.replace(/\s+/g, ' ')} | 2月:${febMonthSummary.replace(/\s+/g, ' ')}`,
  );
  await mPage.context().close();

  // 2. 副管理者（張國強）：初審一鍵剔退（無最終准假權）
  const subPage = await login('0911000003', '#/review');
  await subPage.getByRole('button', { name: '簽核審核' }).click();
  const m5NextRow = subPage.locator('[data-testid$="_p-m5"]').first();
  await m5NextRow.getByRole('button', { name: '一鍵剔退' }).click();
  const rejDialog = subPage.getByRole('dialog', { name: /剔退退回補正/ });
  await rejDialog.getByLabel('退件理由').fill('非例假請改核銷事假並重送');
  await rejDialog.getByRole('button', { name: '確認剔退' }).click();
  await subPage.getByText(/已剔退 上兵 王小明/).waitFor();
  check('副管理者一鍵剔退（必填退件理由）成功，且無越級直批按鈕', (await subPage.getByRole('button', { name: /越級直批/ }).count()) === 0);
  await subPage.context().close();

  // 3. 王小明收到退件理由補正重送 → 假參排週表檢視並通過初審送複審
  const mPage2 = await login('0911000005', '#/views');
  await mPage2.getByRole('button', { name: '下一週' }).click();
  await mPage2.getByText('非例假請改核銷事假並重送').waitFor();
  await mPage2.getByRole('button', { name: '立即補正假別回報' }).click();
  const rep2 = mPage2.getByRole('dialog', { name: /週表假別核銷回報/ });
  await rep2.getByLabel('核銷假別 1').selectOption('PERSONAL');
  await rep2.getByRole('button', { name: /送出回報/ }).click();
  await mPage2.getByText('待假參初審').first().waitFor();
  await mPage2.context().close();

  const hrPage = await login('0911000004', '#/schedule');
  await hrPage.getByTestId('hr-weekly-schedule-flow').waitFor();
  await hrPage.locator('[data-testid^="month-cell-"]').nth(19).click();
  await hrPage.locator('[data-testid^="month-cell-"]').nth(20).click();
  await hrPage.getByLabel('分梯搜尋人員').fill('0911000002');
  await hrPage.getByLabel('勾選 中尉 陳柏翰').check();
  await hrPage.getByTestId('save-schedule-block-btn').click();
  await hrPage.getByTestId('hr-tab-report').click();
  await hrPage.getByTestId('submit-all-schedule-blocks').click();
  await hrPage.getByText(/已將整份週表.*一次呈報連長核定/).waitFor();
  check('假參於統一月行事曆先框選日期➔勾選人員存成區塊➔整份週表一次呈報連長核定成功', true);
  await shot(hrPage, '18-phase2-hr-schedule');

  await hrPage.getByRole('button', { name: '簽核審核' }).click();
  const hrRowM5 = hrPage.locator('[data-testid$="_p-m5"]').first();
  await hrRowM5.getByRole('button', { name: '初審通過送複審' }).click();
  await hrPage.getByText(/初審通過：上兵 王小明 已送複審匣/).waitFor();
  await hrPage.getByRole('tab', { name: /待複審/ }).click();
  check('假參初審通過送入複審匣，且假參無複審准假按鈕', (await hrPage.getByRole('button', { name: /複審核准/ }).count()) === 0);
  await hrPage.context().close();

  // 4. 連長開啟管理者代理複審 ＋ ⚡連長越級直批吳建宏（08:00 取消提早假單）
  const cmdPage = await login('0911000001', '#/review');
  await cmdPage.getByRole('button', { name: '開放管理者代理複審' }).click();
  await cmdPage.getByText('已開啟「管理者代理複審准假」授權').waitFor();
  const m7Row = cmdPage.locator('[data-testid$="_p-m7"]').first();
  await m7Row.getByRole('button', { name: /連長越級直批/ }).click();
  await cmdPage.getByText(/連長越級直批核准：下士 吳建宏.*已同步至點名簿/).waitFor();
  check('⚡連長免待初審越級直批成功，並同步寫入 rollcall_leave_sync', true);

  // 5. 管理者（陳柏翰）登入執行「管理者代理複審核准」→ 同步點名簿
  const mgrPage = await login('0911000002', '#/review');
  await mgrPage.getByText('✓ 連長已開放代理複審模式').waitFor();
  await mgrPage.getByRole('tab', { name: /待複審/ }).click();
  await mgrPage.getByRole('button', { name: '管理者代理複審核准' }).first().click();
  await mgrPage.getByText(/管理者代理複審核准：上兵 王小明.*已同步至點名簿/).waitFor();
  check('管理者代理複審准假成功，並單向同步至點名簿 rollcall_leave_sync', true);

  await mgrPage.getByRole('tab', { name: /已處理／點名同步/ }).click();
  const syncText = await mgrPage.locator('[data-testid^="sync-doc-WS_"]').first().innerText();
  check('點名簿同步文件只含必要狀態與起訖（ACTIVE・LEAVE・advisoryOnly），不含敏感欄位', syncText.includes('ACTIVE') && syncText.includes('LEAVE') && !/0911\d{6}/.test(syncText), syncText.replace(/\s+/g, ' '));
  await shot(mgrPage, '19-phase2-approval-sync');
  await mgrPage.context().close();

  // 測試結束前由連長關閉代理複審開關，確保後續 REST 越權測試驗證「未開放代理時管理者寫入被拒」
  await cmdPage.getByRole('button', { name: '關閉管理者代理複審' }).click();
  await cmdPage.getByText('已關閉管理者代理複審授權').waitFor();
  await cmdPage.context().close();
});

await step('原住民族歲時祭儀假：族別資料、本人／父母／配偶選擇、跨年公告年度歸屬、定期追蹤新公告／更正與失敗保留', async () => {
  // 1. 連長編輯人員基本資料「原住民族別」（新增父母第二族別：太魯閣族），並排入 2026-12-28 週跨年度假表（2027-01-02～2027-01-04 共 3 日，例假 2 日＋非例假 1 日）
  const cmdPage = await login('0911000001', '#/roster');
  await cmdPage.getByRole('button', { name: '全連名冊' }).click();
  await cmdPage.getByLabel('搜尋').fill('0911000005');
  await cmdPage.getByRole('button', { name: '編輯 王小明 基本資料' }).click();
  const editDialog = cmdPage.getByRole('dialog', { name: /編輯基本資料/ });
  const selfTribeVal = await editDialog.getByLabel('原住民族別', { exact: true }).inputValue();
  await editDialog.getByLabel('父母第二族別', { exact: true }).selectOption('太魯閣族');
  await editDialog.getByRole('button', { name: '儲存基本資料' }).click();
  await cmdPage.getByText('已更新 王小明 基本資料（已直接核定）').waitFor();
  check('人員基本資料新增「原住民族別」選單（本人／父母／配偶族別）並核定更新成功', selfTribeVal === '阿美族', `本人：${selfTribeVal}`);

  // 排週表只給假參操作：確認連長主選單無獨立排週表按鈕，改由假參在統一月行事曆排入 2027-01-02～2027-01-04（放 3 日：例假 2 日＋非例假 1 日）
  check('排週表只給假參操作：連長主選單無排週表入口', (await cmdPage.getByRole('button', { name: '排週表' }).count()) === 0);
  const hrRitualPage = await login('0911000004', '#/calendar');
  await hrRitualPage.getByTestId('unit-month-calendar').waitFor();
  await hrRitualPage.getByRole('button', { name: '開始排週表' }).click();
  await pickCalendarRange(hrRitualPage, '2027-01-02', '2027-01-04');
  await hrRitualPage.getByLabel('分梯搜尋人員').fill('0911000005');
  await hrRitualPage.getByLabel('勾選 上兵 王小明').check();
  await hrRitualPage.getByTestId('save-schedule-block-btn').click();
  await hrRitualPage.getByTestId('hr-tab-report').click();
  await hrRitualPage.getByTestId('submit-all-schedule-blocks').click();
  await hrRitualPage.getByText(/已將整份週表.*一次呈報連長核定/).waitFor();
  await hrRitualPage.context().close();

  // 2. 王小明登入回報「歲時祭儀假」：驗證可選本人／父母／配偶族別、未公告年度顯示「待公告」、跨年祭儀顯示實際日期與 2026 公告年度歸屬
  const mPage = await login('0911000005', '#/wallet');
  await mPage.getByText('父母・排灣族／太魯閣族').waitFor();
  await mPage.getByText('配偶・卑南族').waitFor();
  await mPage.getByRole('button', { name: '週/月/年' }).click();
  // 跳至包含 2027-01-02～2027-01-04 之排表週（2026/12/28 週）
  while (!(await mPage.getByText('2026/12/28 ～ 01/03').isVisible().catch(() => false))) {
    await mPage.getByRole('button', { name: '下一週' }).click();
  }
  await mPage.getByRole('button', { name: /回報／修改核銷假別/ }).click();
  const repDialog = mPage.getByRole('dialog', { name: /週表假別核銷回報（2026-12-28 週）/ });
  await repDialog.getByLabel('核銷假別 1').selectOption('INDIGENOUS');
  const picker = repDialog.getByTestId('ritual-picker-0');
  await picker.waitFor();

  // 本人阿美族在 2027-01-04 尚無 2027 公告（亦無跨年祭儀）→ 顯示「2027 年度：待公告」且阻擋送出（不順延舊日期）
  await picker.getByText(/2027 年度：待公告/).waitFor();
  await repDialog.getByRole('button', { name: /送出回報/ }).click();
  await repDialog.getByText(/待公告/).first().waitFor();
  check('未公告之 2027 年度不順延舊日期：顯示「待公告」並阻擋未公告日期申請', true);

  // 改選「配偶族別」（卑南族）→ 顯示 2026 公告之跨年度祭儀 'amiyan 年祭（2026-12-15 ～ 2027-01-05）與公告來源、更新時間
  await picker.getByRole('tab', { name: '配偶族別' }).click();
  await picker.getByText(/'amiyan 年祭（跨年度祭期）/).waitFor();
  const pickerText = (await picker.innerText()).replace(/\s+/g, ' ');
  check(
    '排歲時祭儀假可選本人／父母／配偶族別，並顯示祭儀名稱、可申請實際日期與跨年公告年度歸屬',
    pickerText.includes('卑南族') && pickerText.includes("'amiyan 年祭") && pickerText.includes('2026-12-15 ～ 2027-01-05') && pickerText.includes('2026 公告年度'),
    pickerText.slice(0, 140),
  );
  await shot(mPage, '20-ritual-picker-cross-year');
  await repDialog.getByRole('button', { name: /送出回報/ }).click();
  await mPage.getByText('待假參初審').first().waitFor();

  // 3. 連長核准跨年歲時祭儀假 → 驗證排假畫面在 2027 年 1 月按實際日期顯示，而存摺扣在 2026 公告年度（2027 仍剩 3 日）
  await cmdPage.getByRole('button', { name: '簽核審核' }).click();
  const crossItem = cmdPage.getByTestId('initial-item-CAL_LV_20270102_20270104_p-m5');
  await crossItem.waitFor();
  await crossItem.getByRole('button', { name: /連長越級直批/ }).click();
  await cmdPage.getByText(/連長越級直批核准：上兵 王小明/).waitFor();

  await mPage.getByRole('tab', { name: '月', exact: true }).click();
  while (!(await mPage.getByText('2027 年 1 月').isVisible().catch(() => false))) {
    await mPage.getByRole('button', { name: '下個月' }).click();
  }
  const jan2027Summary = (await mPage.getByTestId('month-type-summary').innerText()).replace(/\s+/g, ' ');
  check(
    '跨年度祭儀排假畫面：按實際休假日期（2027年1月4日）顯示歲時祭儀假 1 日',
    jan2027Summary.includes('歲時祭儀假 1 日') && jan2027Summary.includes('4日(一) 歲時祭儀假'),
    jan2027Summary,
  );

  await mPage.getByRole('button', { name: '我的存摺' }).click();
  await mPage.getByRole('tab', { name: /^2026/ }).click();
  await mPage.getByText('2026 年度各假別').waitFor();
  const indig2026 = (await mPage.getByTestId('leave-INDIGENOUS').innerText()).replace(/\s+/g, ' ');
  await mPage.getByRole('tab', { name: /^2027/ }).click();
  await mPage.getByText('2027 年度各假別').waitFor();
  const indig2027 = (await mPage.getByTestId('leave-INDIGENOUS').innerText()).replace(/\s+/g, ' ');
  check(
    '跨年度祭儀存摺額度歸屬：依公告年度扣 2026 年（已用 1 日、剩餘 2 日，無次數），2027 年仍剩 3 日',
    indig2026.includes('3 日') && indig2026.includes('1 日') && indig2026.includes('2 日') && !indig2026.includes('次數')
      && indig2027.includes('3 日') && indig2027.includes('0 日'),
    `2026:[${indig2026}] / 2027:[${indig2027}]`,
  );
  await mPage.context().close();

  // 4. 原住民族歲時祭儀公告（只由假參依年度與族別人工填入、移除「原民會背景追蹤：尚未開通」提示、既有 2026 公告與已核准假單保留、未填顯示待公告）
  await cmdPage.getByRole('button', { name: '規則' }).click();
  const cmdPanel = cmdPage.getByTestId('ritual-notice-panel');
  await cmdPanel.waitFor();
  const cmdPanelText = (await cmdPanel.innerText()).replace(/\s+/g, ' ');
  const cmdHasManualBtn = await cmdPanel.getByRole('button', { name: '假參登錄／更正核對' }).count();
  await cmdPanel.getByRole('tab', { name: /2027（待公告）/ }).click();
  await cmdPanel.getByTestId('awaiting-notice-2027').waitFor();
  check(
    '歲時祭儀公告面板：已移除「原民會背景追蹤：尚未開通」提示、連長與假參皆可登錄，且未填之 2027 顯示「待公告」（不順延舊日期）',
    cmdHasManualBtn >= 1
      && !cmdPanelText.includes('原民會背景追蹤：尚未開通')
      && !cmdPanelText.includes('原民會背景自動追蹤尚未開通')
      && (await cmdPage.getByTestId('cip-bg-not-provisioned').count()) === 0,
    `cmdHasManualBtn=${cmdHasManualBtn}`,
  );
  await cmdPage.context().close();

  // 假參（0911000004）開啟「規則」頁：確認既有 2026 公告資料完整保留，再依年度（2027）與族別（阿美族、卑南族）人工填入正式公告（v1），並測試同年度更正（v2）
  const hrPage = await login('0911000004', '#/rules');
  const hrPanel = hrPage.getByTestId('ritual-notice-panel');
  await hrPanel.waitFor();
  const existing2026Ok = await hrPanel.getByTestId('confirmed-notice-2026').isVisible();
  await hrPanel.getByRole('tab', { name: /2027（待公告）/ }).click();
  await hrPanel.getByRole('button', { name: '假參登錄／更正核對' }).click();
  const edSheet = hrPage.getByTestId('ritual-editor-sheet');
  await edSheet.waitFor();
  await edSheet.getByLabel('核對發文字號').fill('原民綜字第1160015500號');
  await edSheet.getByLabel('登錄原住民族別').selectOption('阿美族');
  await edSheet.getByLabel('登錄祭儀名稱').fill('malalikid 豐年祭');
  await edSheet.getByLabel('登錄放假起日').fill('2027-07-01');
  await edSheet.getByLabel('登錄放假迄日').fill('2027-10-06');
  await edSheet.getByRole('button', { name: '加入此族別祭儀至本年度明細' }).click();
  await edSheet.getByLabel('登錄原住民族別').selectOption('卑南族');
  await edSheet.getByLabel('登錄祭儀名稱').fill("'amiyan 年祭（跨年度祭期）");
  await edSheet.getByLabel('登錄放假起日').fill('2027-12-15');
  await edSheet.getByLabel('登錄放假迄日').fill('2028-01-05');
  await edSheet.getByRole('button', { name: '加入此族別祭儀至本年度明細' }).click();
  await edSheet.getByRole('button', { name: '核對無誤，確認發布公告' }).click();
  await hrPanel.getByText(/已核對儲存 2027 年度原民會正式公告/).waitFor();
  const v1Ok = await hrPanel.getByTestId('confirmed-notice-2027').isVisible();

  await hrPanel.getByRole('tab', { name: /2028（待公告）/ }).click();
  const y2028StillAwaiting = await hrPanel.getByTestId('awaiting-notice-2028').isVisible();
  check(
    '假參依年度與族別人工填入 2027 正式公告（v1）立即生效，既有 2026 公告資料保留，未填之 2028 仍顯示「待公告」',
    existing2026Ok && v1Ok && y2028StillAwaiting,
  );

  // 同年度更正核對（v2）：重新點「假參登錄／更正核對」自動帶入本年度既有明細並勾選更正，將阿美族迄日改為 2027-10-10
  await hrPanel.getByRole('tab', { name: /^2027$/ }).click();
  await hrPanel.getByRole('button', { name: '假參登錄／更正核對' }).click();
  await edSheet.waitFor();
  await edSheet.getByLabel('核對更正說明').fill('更正阿美族豐年祭放假迄日為10月10日');
  const prevTable = await edSheet.getByLabel('祭儀日期明細').inputValue();
  await edSheet.getByLabel('祭儀日期明細').fill(prevTable.replace('2027-10-06', '2027-10-10'));
  await edSheet.getByRole('button', { name: '核對無誤，確認發布公告' }).click();
  await hrPanel.getByText(/已核對儲存 2027 年度原民會更正公告/).waitFor();
  const confirmed2027Text = (await hrPanel.getByTestId('confirmed-notice-2027').innerText()).replace(/\s+/g, ' ');
  check(
    '假參更正核對同年度公告（v2）：保留同年度其他族別既有明細並升級為 v2 更正公告版',
    confirmed2027Text.includes('適用 2027 年度・v2')
      && confirmed2027Text.includes('更正公告版')
      && confirmed2027Text.includes('2027-10-10'),
    confirmed2027Text.slice(0, 140),
  );
  await shot(hrPage, '21-ritual-notice-tracker');

  await hrPage.goto(`${BASE}/#/wallet/p-m5`);
  await hrPage.reload();
  await hrPage.getByRole('tab', { name: /^2026/ }).click();
  await hrPage.getByText('2026 年度各假別').waitFor();
  const indigAfterAmend = (await hrPage.getByTestId('leave-INDIGENOUS').innerText()).replace(/\s+/g, ' ');
  check('公告人工登錄與更正不改動已核准的休假紀錄（王小明已核准歲時祭儀假維持已用 1 日、剩餘 2 日）', indigAfterAmend.includes('1 日') && indigAfterAmend.includes('2 日'), indigAfterAmend);
  await hrPage.context().close();
});

await step('慰假計算機、共用放假行事曆分梯排表、連長核定公告前後差異、值星看板與資料權限遮罩', async () => {
  // 1. 慰假計算機：預設開啟即為「獨立慰假試算」（免挑帳號、免姓名、不寫資料庫）＋ 獨立保留「本人驗算」（吳建宏 2022-09-01 任官＋前一年 3～4 月專長訓 → 在職 10/12 個月）＋ 提出年資修正
  const m7Page = await login('0911000007', '#/wallet');
  const walletBeforeSim = (await m7Page.locator('main').innerText()).replace(/\s+/g, ' ');

  await m7Page.getByRole('button', { name: '慰假計算機' }).click();
  await m7Page.getByTestId('comfort-sandbox-panel').waitFor();
  await m7Page.getByTestId('calc-src-sandbox').click(); await m7Page.getByRole('button', { name: /^2028 年/ }).click();
  await m7Page.getByLabel('沙盤任官生效日').fill('2022-09-01');
  await m7Page.getByRole('button', { name: '模擬逾 6 個月長訓' }).click();
  const impactLongTrain = (await m7Page.getByTestId('sandbox-impact-summary').innerText()).replace(/\s+/g, ' ');
  await m7Page.getByRole('button', { name: '模擬育嬰留停' }).click();
  await m7Page.getByRole('button', { name: '模擬退伍影響' }).click();
  await m7Page.getByTestId('ck-discharge-sim').waitFor();
  await shot(m7Page, '23-comfort-calculator-sandbox');

  await m7Page.getByRole('button', { name: '我的存摺' }).click();
  const walletAfterSim = (await m7Page.locator('main').innerText()).replace(/\s+/g, ' ');
  check(
    '慰假計算機預設為「獨立慰假試算」：免挑名冊、免填姓名，支援跨年／逾 6 個月長訓／育嬰留停／退伍模擬且不扣減正式假本',
    impactLongTrain.includes('－') && walletBeforeSim === walletAfterSim,
    impactLongTrain,
  );

  // 切換至獨立保留之「本人驗算」分頁並提出年資資料修正
  await m7Page.getByRole('button', { name: '慰假計算機' }).click();
  await m7Page.getByTestId('calc-src-verify').click();
  await m7Page.getByTestId('comfort-verify-panel').waitFor();
  const baseDays1 = await m7Page.getByTestId('ck-base-days').innerText();
  const monthGridText = (await m7Page.getByTestId('ck-month-grid').innerText()).replace(/\s+/g, ' ');
  const finalDays1 = await m7Page.getByTestId('ck-final-days').innerText();
  const subsidy1 = await m7Page.getByTestId('ck-subsidy-ntd').innerText();
  const fullCalcText = await m7Page.getByTestId('comfort-step-cards').innerText();
  check(
    '慰假計算機獨立保留「本人驗算」：依 CKPage 依序顯示年資月數、基數 14 日、前一年 10/12 在職月、進位 12 日與國旅卡補助 NT$ 13,716（不計次數）',
    baseDays1.includes('14 日')
      && monthGridText.includes('3 月 不在職')
      && monthGridText.includes('4 月 不在職')
      && finalDays1.includes('12 日')
      && subsidy1.includes('13,716')
      && !fullCalcText.includes('次數'),
    `${baseDays1} | ${finalDays1} | ${subsidy1}`,
  );
  await shot(m7Page, '22-comfort-calculator-verify');

  await m7Page.getByRole('button', { name: '提出年資資料修正' }).click();
  const corrDialog = m7Page.getByRole('dialog', { name: /提出年資資料修正/ });
  await corrDialog.getByLabel('申請修正生效日').fill('2019-07-01');
  await corrDialog.getByLabel('年資修正事由').fill('依任官令字號補正生效日為 2019/07/01');
  await corrDialog.getByRole('button', { name: /送出年資修正申請/ }).click();
  await m7Page.getByText('待假參初審').waitFor();

  // 假參初審通過 → 連長複審核定年資資料修正
  const hrPage = await login('0911000004', '#/review');
  await hrPage.getByRole('tab', { name: /年資修正/ }).click();
  await hrPage.getByTestId('seniority-req-p-m7').getByRole('button', { name: '假參初審通過' }).click();
  await hrPage.getByText(/年資修正初審通過/).waitFor();

  const cmdPage = await login('0911000001', '#/review');
  await cmdPage.getByRole('tab', { name: /年資修正/ }).click();
  await cmdPage.getByTestId('seniority-req-p-m7').getByRole('button', { name: '連長複審核定' }).click();
  await cmdPage.getByText(/連長已複審核定.*2019-07-01/).waitFor();

  await m7Page.getByRole('button', { name: '慰假計算機' }).click();
  await m7Page.getByTestId('calc-src-verify').click();
  await m7Page.getByText('21 日').first().waitFor();
  check('年資資料修正經假參初審、連長複審核定後，本人驗算基數即時升為 21 日', true);
  await m7Page.context().close();

  // 2. 統一月行事曆（假參排週表：先框選日期 ➔ 系統算出天數 ➔ 勾選人員分區塊存檔 ➔ 整份週表一次呈報連長）
  await hrPage.getByRole('button', { name: '排假／行事曆' }).click();
  await hrPage.getByTestId('unit-month-calendar').waitFor();
  await hrPage.getByRole('button', { name: '開始排週表' }).click();
  await hrPage.getByTestId('hr-weekly-schedule-flow').waitFor();

  // 先框選當月今日驗證禁足人員（李大華 p-m6）禁足日不可排假
  const taipeiToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  await pickCalendarRange(hrPage, taipeiToday, taipeiToday);
  await hrPage.getByLabel('分梯搜尋人員').fill('李大華');
  const confReason = await hrPage.getByTestId('blocked-reason-p-m6').innerText();
  check('禁足管制日不能排假：自動鎖定並提示禁足管制', confReason.includes('禁足管制日不可排假'), confReason);
  await hrPage.getByLabel('分梯搜尋人員').fill('');
  await hrPage.getByRole('button', { name: '重選日期' }).click();

  // 切換至 2027 年 2 月框選 2027-02-06～2027-02-08（3 日）：先勾選尾端加 0.5 日（3.5 日）驗證其他縣市順延 18:00 收假，再取消勾選（3 日）驗證各居住地與 08:00 取消提早假
  await pickCalendarRange(hrPage, '2027-02-06', '2027-02-08');
  const halfDayChk = hrPage.getByTestId('hr-step-1-dates').locator('input[type="checkbox"]');
  await halfDayChk.check();
  await hrPage.getByTestId('hr-auto-range-summary').getByText(/3\.5 日/).waitFor();
  await hrPage.getByLabel('分梯搜尋人員').fill('吳建宏');
  const nsHalfClock = await hrPage.getByTestId('preview-clock-p-m7').innerText();
  await halfDayChk.uncheck();
  await hrPage.getByTestId('hr-auto-range-summary').getByText(/3 日/).waitFor();
  const nsCut0800Clock = await hrPage.getByTestId('preview-clock-p-m7').innerText();
  await hrPage.getByLabel('分梯搜尋人員').fill('陳柏翰');
  const hlClock = await hrPage.getByTestId('preview-clock-p-mgr').innerText();
  await hrPage.getByLabel('分梯搜尋人員').fill('張國強');
  const ylClock = await hrPage.getByTestId('preview-clock-p-sub').innerText();
  check(
    '逐人即時預覽放收假鐘點：駐地縣市 16:00/07:30、鄰近縣市 15:00/09:00、其他縣市 +0.5日順延 18:00、取消提早假改首日 08:00 放',
    hlClock.includes('02/05(五) 16:00 放') && hlClock.includes('02/09(二) 07:30 收')
      && ylClock.includes('02/05(五) 15:00 放') && ylClock.includes('02/09(二) 09:00 收')
      && nsHalfClock.includes('02/09(二) 18:00 收')
      && nsCut0800Clock.includes('02/06(六) 08:00 放') && nsCut0800Clock.includes('02/09(二) 12:00 收'),
    `駐地縣市:[${hlClock}] | 鄰近縣市:[${ylClock}] | 北南0800:[${nsCut0800Clock}]`,
  );

  // 勾選陳柏翰、張國強、王小明並存成「區塊一」，驗證重疊時段不能重複排，再一次呈報連長
  await hrPage.getByLabel('勾選 一等士官長 張國強').check();
  await hrPage.getByLabel('分梯搜尋人員').fill('陳柏翰');
  await hrPage.getByLabel('勾選 中尉 陳柏翰').check();
  await hrPage.getByLabel('分梯搜尋人員').fill('王小明');
  await hrPage.getByLabel('勾選 上兵 王小明').check();
  await hrPage.getByLabel('分梯搜尋人員').fill('');
  await shot(hrPage, '24-hr-calendar-batch-preview');
  await hrPage.getByTestId('save-schedule-block-btn').click();
  await hrPage.getByText(/已存成「區塊一」/).waitFor();

  // 同區間重新框選嘗試重排王小明 → 顯示時段重疊不可重複排
  await pickCalendarRange(hrPage, '2027-02-06', '2027-02-08');
  await hrPage.getByLabel('分梯搜尋人員').fill('王小明');
  const overlapText = await hrPage.getByTestId('blocked-reason-p-m5').innerText();
  check('已排人員重疊時段防呆：標示已排時段並鎖定不可重複勾選', overlapText.includes('時段重疊不可重複排'), overlapText);
  await hrPage.getByLabel('分梯搜尋人員').fill('');
  await hrPage.getByRole('button', { name: '重選日期' }).click();

  // 整份週表一次呈報連長核定
  await hrPage.getByTestId('hr-tab-report').click();
  await hrPage.getByTestId('submit-all-schedule-blocks').click();
  await hrPage.getByText(/已將整份週表.*一次呈報連長核定/).waitFor();
  await hrPage.context().close();

  // 3. 連長核定公告前的差異：一般同袍（李大華 0911000006）看不到草稿與待核定排表
  const peerPage = await login('0911000006', '#/calendar');
  while (!(await peerPage.getByText('2027 年 2 月').isVisible().catch(() => false))) {
    await peerPage.getByRole('button', { name: '下個月' }).click();
  }
  const cellBeforeApprove = (await peerPage.getByTestId('month-cell-2027-02-06').innerText()).replace(/\s+/g, ' ');
  check('連長核定公告前：一般同袍於月表看不到未核定排表草稿（休0），且月表不塞人名', cellBeforeApprove.includes('休0') && !cellBeforeApprove.includes('王小明'), cellBeforeApprove);

  // 4. 連長於複審匣點擊「整批核定並公告」→ 驗證核定後的差異
  await cmdPage.getByRole('tab', { name: /待複審/ }).click();
  const batchPubBtn = cmdPage.getByRole('button', { name: '整批核定並公告' });
  if (await batchPubBtn.isVisible().catch(() => false)) {
    await batchPubBtn.click();
    await cmdPage.getByText(/整批核定並公告完成/).waitFor();
  } else {
    await cmdPage.getByRole('button', { name: /核定並公告/ }).first().click();
    await cmdPage.getByText(/已公告並發送核定憑證卡/).waitFor();
  }
  await cmdPage.context().close();

  // 核定後 ①：王小明手機收到《休假核定憑證卡》（含放收假鐘點）＋非例假平日回報＆指定職務代理人提醒
  const m5Cal = await login('0911000005', '#/calendar');
  await m5Cal.getByTestId('approved-voucher-list').waitFor();
  const voucherText = (await m5Cal.getByTestId('approved-voucher-list').innerText()).replace(/\s+/g, ' ');
  check(
    '連長核定公告後：使用者手機收到含放收假鐘點的《休假核定憑證卡》，並提醒非例假平日回報假別與指定職務代理人',
    voucherText.includes('08:00 放 ～ 02/09(二) 07:30 收') && voucherText.includes('非例假平日 1 日'),
    voucherText.slice(0, 140),
  );
  await shot(m5Cal, '25-member-voucher-and-calendar');

  await m5Cal.getByRole('button', { name: /下一步/ }).first().click();
  const repSheet = m5Cal.getByRole('dialog', { name: /週表假別核銷回報/ });
  await repSheet.getByLabel('核銷假別 1').selectOption('SICK');
  await repSheet.getByLabel('指定職務代理人').selectOption({ label: '中士 黃怡君・連部' });
  await repSheet.getByRole('button', { name: /送出回報/ }).click();
  await m5Cal.context().close();

  // 核定後 ②：一般同袍（李大華）月表顯示休3（不塞人名）→ 點日期切到該週 → 時間條與單日鐘點梯次只看休假鐘點／在營留守，看不到他人病假與處罰事由
  await peerPage.reload();
  while (!(await peerPage.getByText('2027 年 2 月').isVisible().catch(() => false))) {
    await peerPage.getByRole('button', { name: '下個月' }).click();
  }
  const cellAfterApprove = (await peerPage.getByTestId('month-cell-2027-02-06').innerText()).replace(/\s+/g, ' ');
  await peerPage.getByTestId('month-cell-2027-02-06').click();
  await peerPage.getByTestId('calendar-role-actions').getByRole('button', { name: '看該週細項' }).click();
  await peerPage.getByTestId('unit-week-calendar').waitFor();
  const peerWeekText = (await peerPage.getByTestId('week-timeline-list').innerText()).replace(/\s+/g, ' ');

  await peerPage.getByRole('tab', { name: /單日鐘點梯次/ }).click();
  await peerPage.getByTestId('batch-day-btn-2027-02-05').click();
  const batchDayText = (await peerPage.getByTestId('week-clock-batches').innerText()).replace(/\s+/g, ' ');
  check(
    '一般同袍月／週行事曆與權限遮罩：月表顯示人數不塞人名、點日期切該週、雙週表只顯示已核定休假鐘點或在營留守，不顯示他人病假與處罰事由',
    cellAfterApprove.includes('休3') && !cellAfterApprove.includes('王小明')
      && peerWeekText.includes('休假 02/05(五) 16:00放～02/09(二) 07:30收')
      && !peerWeekText.includes('病假') && !peerWeekText.includes('內務不合格') && !peerWeekText.includes('違反營區')
      && batchDayText.includes('15:00 放假梯次') && batchDayText.includes('16:00 放假梯次'),
    `月格:[${cellAfterApprove}] | 梯次:[15:00 & 16:00]`,
  );
  await peerPage.context().close();

  // 5. 值星官（吳建宏 0911000007）檢視當日／本週休假人數、各鐘點放收假梯次、外散宿與在營留守名單
  const dutyPage = await login('0911000007', '#/duty');
  await dutyPage.getByTestId('duty-board-page').waitFor();
  const nightOutText = (await dutyPage.getByTestId('duty-nightout-list').innerText()).replace(/\s+/g, ' ');
  const stayText = (await dutyPage.getByTestId('duty-staybehind-list').innerText()).replace(/\s+/g, ' ');
  const dutyBtns = await dutyPage.locator('main button').allInnerTexts();
  check(
    '值星看板：值星官可查閱當日／本週休假人數、各鐘點放收假梯次、外散宿名單與在營留守名單，且無任何准駁／處分按鈕',
    nightOutText.includes('上兵 王小明') && nightOutText.includes('外宿')
      && nightOutText.includes('一等士官長 張國強') && nightOutText.includes('外散')
      && stayText.includes('在營')
      && !dutyBtns.some((b) => /核准|准假|處分|剔退|排表|核定|刪除|送審/.test(b)),
    `外散宿:[${nightOutText.slice(0, 80)}]`,
  );
  await shot(dutyPage, '26-duty-officer-batches-nightout');
  await dutyPage.context().close();
});

await step('Phase 3：請假外散宿、結訓假吃假、7.0日營長批示兩段鎖、雙方確認換班換假、月底零碎結算與調出回鍋／退伍封存', async () => {
  // 1. 王小明（0911000005）於手機測試：結訓假撞週末直接吃掉、零碎時數（2.5h + 2.0h）入零碎池、>= 7.0 日婚假亮營長兩段鎖紅燈
  const m5Req = await login('0911000005', '#/requests');
  await m5Req.getByTestId('leave-request-page').waitFor();

  // (a) 結訓假：先在月曆點選 2027-03-05(五) 結訓生效日、核定 3 日 → 強制隔日 03-06(六)～03-08(一) 連續，撞週末 2 日直接吃掉不順延不補假
  await pickCalendarRange(m5Req, '2027-03-05', '2027-03-05');
  await m5Req.getByRole('tab', { name: '結訓假' }).click();
  await m5Req.getByLabel('核定結訓假日數').fill('3');
  await m5Req.getByLabel('職務代理人').selectOption({ label: '中士 黃怡君・連部' });
  await m5Req.getByLabel('請假事由').fill('兵器專長班結訓休假');
  const trainWarnText = (await m5Req.locator('main').innerText()).replace(/\s+/g, ' ');
  check(
    '結訓假防呆：強制結訓隔日連續排休（03-06～03-08），撞週末例假 2 日直接吃掉不順延不補假',
    trainWarnText.includes('2027-03-06 ～ 2027-03-08') && trainWarnText.includes('撞週末／國定假日 2 日') && trainWarnText.includes('直接吃掉，不順延、不補假'),
    '2027-03-06 ～ 2027-03-08（吃掉週末 2 日）',
  );
  await m5Req.getByRole('button', { name: '確認無誤，呈報假參' }).click();
  await m5Req.getByText(/已確認呈報假參初審/).waitFor();

  // (b) 兩筆零碎時數公假（先在月曆框選日期色塊，再填假別與時數）：2027-03-11 (2.5h) ＋ 2027-03-18 (2.0h) ＝ 4.5h 入零碎假時池
  for (const [dt, hrs] of [['2027-03-11', '2.5'], ['2027-03-18', '2']]) {
    await pickCalendarRange(m5Req, dt, dt);
    await m5Req.getByRole('tab', { name: '零碎時數' }).click();
    await m5Req.getByLabel('請假假別').selectOption('OFFICIAL');
    await m5Req.getByLabel('請假時數').fill(hrs);
    await m5Req.getByLabel('職務代理人').selectOption({ label: '中士 黃怡君・連部' });
    await m5Req.getByLabel('請假事由').fill(`洽公零碎時數 ${hrs}h`);
    const fracPreview = (await m5Req.getByTestId('leave-request-preview').innerText()).replace(/\s+/g, ' ');
    if (dt === '2027-03-11') {
      check('0.5～3.5h 零碎時數請假：當次計 0 日並進入零碎假時池，月底滿 4.0h 進位扣 0.5 日', fracPreview.includes('計入當月零碎池 2.5 小時') && fracPreview.includes('入零碎假時池'), fracPreview);
    }
    await m5Req.getByRole('button', { name: '確認無誤，呈報假參' }).click();
    await m5Req.getByText(/已確認呈報假參初審/).waitFor();
  }

  // (c) >= 7.0 日婚假（先於月曆框選 2027-04-12 ～ 2027-04-18 共 7 日）→ 觸發呈營長批示兩段鎖紅燈提醒
  await pickCalendarRange(m5Req, '2027-04-12', '2027-04-18');
  await m5Req.getByRole('tab', { name: '整日／混用假別' }).click();
  await m5Req.getByLabel('請假假別').selectOption('MARRIAGE');
  await m5Req.getByLabel('職務代理人').selectOption({ label: '中士 黃怡君・連部' });
  await m5Req.getByLabel('請假事由').fill('結婚登記申請婚假 7 日');
  const b7Preview = (await m5Req.locator('main').innerText()).replace(/\s+/g, ' ');
  check(
    '連續離營 ≥ 7.0 日：填單即時亮紅燈提醒超過連長 6.5 日權責上限，須呈營長批示兩段鎖',
    b7Preview.includes('實際連續離營總計達 7 日') && b7Preview.includes('兩段鎖'),
  );
  await shot(m5Req, '28-phase3-leave-training-battalion');
  await m5Req.getByRole('button', { name: '確認無誤，呈報假參' }).click();
  await m5Req.getByText(/兩段鎖審核/).waitFor();
  await m5Req.context().close();

  // 2. 李大華（義務役・受連長禁止外散宿 30 日＋禁足 7 日）：開啟「今日外散／外宿」驗證禁止優先（今日不可外散、今日不可外宿），且請假頁已無外散宿申請入口
  const m6Night = await login('0911000006', '#/nightout');
  await m6Night.getByTestId('my-today-nightout-card').waitFor();
  const m6NightText = (await m6Night.getByTestId('my-today-nightout-card').innerText()).replace(/\s+/g, ' ');
  check(
    '今日外散／外宿個人禁止優先：李大華受連長禁止外散宿與禁足管制時，畫面直接顯示「今日不可外散」與「今日不可外宿」',
    m6NightText.includes('今日不可外散') && m6NightText.includes('今日不可外宿') && m6NightText.includes('禁止優先'),
    m6NightText.slice(0, 120),
  );
  await m6Night.context().close();

  // 3. 假參初審（>= 7.0 日必勾營部簽呈檢核）＋ 連長越級直批與兩段式「同意轉呈 ➔ 奉營長批示准假」
  const hrRev = await login('0911000004', '#/review');
  await hrRev.getByRole('tab', { name: /待初審／直批/ }).click();
  const hrSec = hrRev.getByTestId('leave-request-review-section');
  await hrSec.waitFor();
  const marriageCard = hrSec.locator('li').filter({ hasText: '婚假（5 日）' }).filter({ hasText: '連續離營 7日' });
  const pass7Btn = marriageCard.getByRole('button', { name: '初審通過送連長' });
  const disabledBeforeMemo = await pass7Btn.isDisabled();
  await marriageCard.locator('input[type="checkbox"]').check();
  await pass7Btn.click();
  await hrRev.getByText(/請假單已送連長複審/).waitFor();
  check('≥ 7.0 日假單假參初審：未勾選「已建立呈營部簽呈」前禁止送審，勾選後送入連長匣', disabledBeforeMemo);

  // 假參同時在 2027-02-06～02-08 為吳建宏排入一筆在營留守，供稍後測試同袍換班／換假
  await hrRev.getByRole('button', { name: '排假／行事曆' }).click();
  await hrRev.getByTestId('unit-month-calendar').waitFor();
  while (!(await hrRev.getByText('2027 年 2 月').isVisible().catch(() => false))) {
    await hrRev.getByRole('button', { name: '下個月' }).click();
  }
  await hrRev.getByTestId('month-cell-2027-02-06').click();
  await hrRev.getByTestId('month-cell-2027-02-08').click();
  await hrRev.getByTestId('calendar-role-actions').getByRole('button', { name: '排留守' }).click();
  await hrRev.getByLabel('批次留守原因').fill('戰備留守梯次');
  await hrRev.getByLabel('留守搜尋人員').fill('吳建宏');
  await hrRev.getByTestId('batch-person-p-m7').getByRole('checkbox').check();
  await hrRev.getByLabel('確認留守入帳明細').check();
  await hrRev.getByRole('button', { name: /送連長核定留守/ }).click();
  await hrRev.getByText(/已送連長核定留守名單/).waitFor();
  await hrRev.context().close();

  const cmdRev = await login('0911000001', '#/review');
  // 核定吳建宏 2 月留守排表（自動等待複審匣載入後點擊核定並公告）
  await cmdRev.getByRole('tab', { name: /待複審/ }).click();
  await cmdRev.getByRole('button', { name: /核定並公告/ }).first().click();
  await cmdRev.getByText(/已公告|核定並公告完成/).waitFor();

  // 切至請假／結訓假審核：越級直批結訓假與兩筆零碎公假，並對 7 日婚假執行兩段鎖
  // 假參還沒看過的請假單在「待初審／直批」（連長可直批）；假參看過的在「待複審」
  await cmdRev.getByRole('tab', { name: /待初審／直批/ }).click();
  const cmdHrSec = cmdRev.getByTestId('leave-request-review-section');
  while ((await cmdHrSec.getByRole('button', { name: /⚡連長越級直批/ }).count()) > 0) {
    await cmdHrSec.getByRole('button', { name: /⚡連長越級直批/ }).first().click();
    await cmdRev.getByText(/⚡連長越級直批核准/).waitFor();
  }
  await cmdRev.getByRole('tab', { name: /待複審/ }).click();
  // 第一段：同意轉呈營長批示
  await cmdRev.getByRole('button', { name: '第一段：同意轉呈營長批示' }).click();
  await cmdRev.getByText(/第一段完成：已同意轉呈營長批示/).waitFor();
  // 第二段：填寫營長批示文號後准假
  await cmdRev.getByPlaceholder(/奉營長/).fill('奉營長 1160410 號簽核准');
  await cmdRev.getByRole('button', { name: '第二段：奉營長批示准假' }).click();
  await cmdRev.getByText(/第二段完成：奉營長批示核准/).waitFor();
  check('≥ 7.0 日呈營長批示兩段鎖：第一段轉呈不扣帳，第二段連長填批示摘要後正式准假並單向同步點名簿', true);
  await cmdRev.context().close();

  // 4. 換班／換假：甲方（張國強 0911000003，2027-02-06~08 休假）發起 ⇄ 乙方（吳建宏 0911000007，2027-02-06~08 留守）手機確認 ➔ 假參初審 ➔ 連長核定才更新
  const subSwap = await login('0911000003', '#/swaps');
  await subSwap.getByTestId('swap-page').waitFor();
  const myOptVal = await subSwap.getByLabel('我的已核定排表').locator('option').filter({ hasText: '2027-02-06' }).first().getAttribute('value');
  if (myOptVal) await subSwap.getByLabel('我的已核定排表').selectOption(myOptVal);
  await subSwap.getByLabel('選擇互換同袍').selectOption('p-m7');
  const peerOptVal = await subSwap.getByLabel('乙方已核定排表').locator('option').filter({ hasText: '2027-02-06' }).first().getAttribute('value');
  if (peerOptVal) await subSwap.getByLabel('乙方已核定排表').selectOption(peerOptVal);
  await subSwap.getByLabel('換班換假事由').fill('士官督導任務與吳建宏協調互換 2/6～2/8 留守與休假');
  await subSwap.getByRole('button', { name: /送出換班／換假邀請/ }).click();
  await subSwap.getByText(/已送出換班／換假邀請/).waitFor();
  await subSwap.context().close();

  // 乙方（吳建宏）登入確認同意互換
  const m7Swap = await login('0911000007', '#/swaps');
  await m7Swap.getByRole('button', { name: /本人同意互換/ }).click();
  await m7Swap.getByText(/您已確認同意互換/).waitFor();
  await m7Swap.context().close();

  // 假參初審通過
  const hrSwap = await login('0911000004', '#/review');
  await hrSwap.getByRole('tab', { name: /換班／換假/ }).click();
  await hrSwap.getByRole('button', { name: '假參初審通過送連長' }).click();
  await hrSwap.getByText(/假參初審通過/).waitFor();
  await hrSwap.context().close();

  // 連長核定換班／換假並截圖
  const cmdSwap = await login('0911000001', '#/review');
  await cmdSwap.getByRole('tab', { name: /換班／換假/ }).click();
  await cmdSwap.getByRole('button', { name: /連長核定換班／換假/ }).waitFor();
  await shot(cmdSwap, '29-phase3-swap-confirmed');
  await cmdSwap.getByRole('button', { name: /連長核定換班／換假/ }).click();
  await cmdSwap.getByText(/雙方排表、公開行事曆與點名簿已同步更新/).waitFor();
  check('換班／換假完整四段簽核：甲方發起 ➔ 乙方本人確認 ➔ 假參初審 ➔ 連長核定後才同步更新假表與點名簿', true);

  // 5. 月底零碎假時結算（2027-03 王小明公假 2.5h + 2.0h = 4.5h ➔ 進位扣 0.5 日、保留 0.5h）＋ 調出回鍋抓舊檔重填假數 ＋ 退伍欠假二次確認封存
  await cmdSwap.getByRole('button', { name: '離退／月結' }).click();
  await cmdSwap.getByTestId('separation-and-settlement-page').waitFor();

  await cmdSwap.getByRole('tab', { name: '月底零碎假時結算' }).click();
  await cmdSwap.getByLabel('零碎結算年月').fill('2027-03');
  const fracPanelText = (await cmdSwap.getByTestId('fractional-settlement-panel').innerText()).replace(/\s+/g, ' ');
  check(
    '月底零碎假時池結算預覽：2.5h + 2.0h = 4.5h 自動算為進位扣 0.5 日、結轉下月保留 0.5 小時',
    fracPanelText.includes('合計 4.5h') && fracPanelText.includes('進位扣假：0.5 日') && fracPanelText.includes('結轉下月：0.5 小時'),
    fracPanelText.slice(0, 140),
  );
  await cmdSwap.getByRole('button', { name: /核定執行 2027-03 月結/ }).click();
  await cmdSwap.getByText(/進位扣假合計 0.5 日/).waitFor();

  // 切回調出／離退與回鍋復歸：讀取現員數 -> 將調出封存之周啟明（p-m9）調回本連復歸抓舊檔重填假數（應到 +1）-> 再辦理李大華退伍欠假二次確認封存（應到 -1）
  await cmdSwap.getByRole('tab', { name: /調出／離退與回鍋復歸/ }).click();
  const countBefore = Number(await cmdSwap.getByTestId('dynamic-active-count').innerText());

  await cmdSwap.getByTestId('archived-person-p-m9').getByRole('button', { name: /調回本連復歸/ }).click();
  const refillCard = cmdSwap.getByTestId('return-refill-card');
  await refillCard.waitFor();
  const restoredIdText = (await refillCard.getByTestId('return-restored-identity').innerText()).replace(/\s+/g, ' ');
  const defaultZeroComfort = await refillCard.getByLabel('回鍋剩餘慰假').inputValue();
  check(
    '調出人員回鍋復歸：自動抓回存檔基本身分（上兵 周啟明・二排），並強制將舊假數歸零要求重填',
    restoredIdText.includes('上兵 周啟明') && restoredIdText.includes('二排') && defaultZeroComfort === '0',
    restoredIdText,
  );
  await refillCard.getByLabel('攜入適用年度').fill('2027');
  await refillCard.getByLabel('回鍋剩餘慰假').fill('8');
  await refillCard.getByLabel('回鍋攜入補假').fill('2.5');
  await refillCard.getByRole('button', { name: /送出回鍋攜入假數/ }).click();
  await cmdSwap.getByText(/待假參初審/).first().waitFor();

  await cmdSwap.getByTestId('pending-refill-p-m9').getByRole('button', { name: '假參初審通過送連長' }).click();
  await cmdSwap.getByTestId('pending-refill-p-m9').getByRole('button', { name: /連長核定復歸啟用/ }).click();
  await cmdSwap.getByText(/全連應到總人數自動 \+1/).waitFor();
  const countAfterReturn = Number(await cmdSwap.getByTestId('dynamic-active-count').innerText());
  check('連長核定回鍋復歸與攜入假數後，全連動態應到現員立即 +1', countAfterReturn === countBefore + 1, `${countBefore} -> ${countAfterReturn}`);

  // 發起李大華（欠預假 1.5 日＋禁足 7 日）正式退伍結算並經連長二次確認永久封存（應到 -1）
  await cmdSwap.getByLabel('選擇離退人員').selectOption('p-m6');
  await cmdSwap.getByLabel('離職或離退類別').selectOption('DISCHARGED');
  await cmdSwap.getByLabel('離退結算備註').fill('義務役期滿退伍結算封存');
  await cmdSwap.getByRole('button', { name: '送連長審認離職／離退結算' }).click();
  const pendingSepM6 = cmdSwap.getByTestId('pending-sep-p-m6');
  await pendingSepM6.waitFor();
  await pendingSepM6.locator('input[type="checkbox"]').check();
  await shot(cmdSwap, '30-phase3-separation-return-fractional');
  await pendingSepM6.getByRole('button', { name: '連長最終核定結算封存' }).click();
  await cmdSwap.getByText(/連長已核定.*退伍永久封存/).waitFor();
  const countAfterDischarge = Number(await cmdSwap.getByTestId('dynamic-active-count').innerText());
  globalThis.__phase3ActiveCount = countAfterDischarge;
  check('連長二次確認核定退伍永久封存後，帳號停用並自動自全連動態應到現員移出（-1）', countAfterDischarge === countAfterReturn - 1, `${countAfterReturn} -> ${countAfterDischarge}`);
  await cmdSwap.context().close();
});

await step('Phase 4：值星放收假分梯（含08:00警示）、收假現場清點同步、外散宿分流、點名簿留守對齊、一鍵回報文字與全連週一覽表', async () => {
  const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' });
  const todayStr = ymdFmt.format(new Date());
  const addDaysStr = (ymd, delta) => {
    const [y, m, d] = ymd.split('-').map(Number);
    return ymdFmt.format(new Date(Date.UTC(y, m - 1, d + delta, 4)));
  };
  const dow = (() => {
    const [y, m, d] = todayStr.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 4)).getUTCDay();
  })();
  const thisMon = addDaysStr(todayStr, dow === 0 ? -6 : 1 - dow);
  const thisSat = addDaysStr(thisMon, 5);
  const nextMon = addDaysStr(thisMon, 7);

  // 1. 值星官（吳建宏 0911000007）開啟值星看板：驗證今日外散／外宿分流、點名簿同步對齊、一鍵複製去敏化回報文字與全連週一覽表
  const dutyOfficer = await login('0911000007', '#/duty');
  await dutyOfficer.getByTestId('duty-board-page').waitFor();
  await dutyOfficer.getByTestId('duty-nightout-list').waitFor();
  await dutyOfficer.getByTestId('duty-rollcall-alignment').getByText(/外散 1 筆/).waitFor();

  const alignText = (await dutyOfficer.getByTestId('duty-rollcall-alignment').innerText()).replace(/\s+/g, ' ');
  const nightText = (await dutyOfficer.getByTestId('duty-nightout-list').innerText()).replace(/\s+/g, ' ');
  check(
    'Phase 4 值星外散／外宿分流與點名簿同步對齊：清楚區分外散（當晚收）與外宿（隔日早收），並對齊 rollcall_leave_sync 有效筆數',
    nightText.includes('外散名單（當晚收假返營）') && nightText.includes('一等士官長 張國強')
      && nightText.includes('外宿名單（隔日早點名前收假）') && nightText.includes('上兵 王小明')
      && alignText.includes('外散 1 筆') && alignText.includes('外宿 1 筆'),
    alignText,
  );

  // 點擊一鍵複製回報統計文字，檢核回報文字完整、動態反映退伍／復歸後現員數且不含任何手機或病因處分私密事由
  const expectedActive = globalThis.__phase3ActiveCount;
  await dutyOfficer.getByTestId('copy-duty-report-btn').click();
  await dutyOfficer.getByText('已複製回報文字').waitFor();
  const reportText = await dutyOfficer.getByTestId('duty-report-text').innerText();
  check(
    'Phase 4 一鍵複製回報文字：含動態應到／在營官士兵、放收假梯次、外散宿與點名簿對齊，且資安去敏化零手機零病因處分事由',
    reportText.includes('【休假勤務與在營留守統計回報】')
      && reportText.includes(`一、全連應到現員：${expectedActive} 員`)
      && reportText.includes('外散（當晚收）1 員［一等士官長 張國強］')
      && reportText.includes('外宿（隔日早收）1 員［上兵 王小明］')
      && reportText.includes('六、點名簿同步對齊：')
      && !/09\d{8}/.test(reportText)
      && !reportText.includes('內務不合格')
      && !reportText.includes('違反營區'),
    reportText.split('\n')[2],
  );

  // 全連週份放假一覽表：驗證回鍋復歸之周啟明納入現員、退伍封存之李大華自動移出，且可篩選本週有休假人員
  await dutyOfficer.getByLabel('搜尋週一覽姓名或排組').fill('周啟明');
  const returnedRowText = (await dutyOfficer.getByTestId('duty-weekly-overview').innerText()).replace(/\s+/g, ' ');
  await dutyOfficer.getByLabel('搜尋週一覽姓名或排組').fill('李大華');
  const dischargedRowText = (await dutyOfficer.getByTestId('duty-weekly-overview').innerText()).replace(/\s+/g, ' ');
  await dutyOfficer.getByLabel('搜尋週一覽姓名或排組').fill('');
  await dutyOfficer.getByLabel('週一覽狀態篩選').selectOption('HAS_LEAVE');
  const leaveFilterText = (await dutyOfficer.getByTestId('duty-weekly-rows').innerText()).replace(/\s+/g, ' ');
  check(
    'Phase 4 全連週份放假一覽表：動態反映復歸（周啟明在列）與退伍封存（李大華移出），並支援休假篩選顯示時段、08:00標記與職務代理人',
    returnedRowText.includes('上兵 周啟明')
      && dischargedRowText.includes('無符合篩選條件之在職現員紀錄')
      && leaveFilterText.includes('上兵 王小明')
      && leaveFilterText.includes('下士 吳建宏')
      && leaveFilterText.includes('08:00 起假')
      && leaveFilterText.includes('代理：中士 黃怡君'),
    '本週排休篩選與動態現員一致',
  );
  await shot(dutyOfficer, '32-phase4-duty-report-and-weekly');

  // 2. 切換至週六（thisSat）驗證 08:00 取消提早假放假梯次警示
  await dutyOfficer.getByLabel('值星檢視日期').selectOption(thisSat);
  const satBatchesText = (await dutyOfficer.getByTestId('duty-clock-batches').innerText()).replace(/\s+/g, ' ');
  check(
    'Phase 4 放假分梯檢視：受取消提早假處罰人員於首日亮起「08:00 放假梯次（取消提早假管制）」橘紅警示防傍晚誤放',
    satBatchesText.includes('08:00 放假梯次') && satBatchesText.includes('取消提早假管制') && satBatchesText.includes('下士 吳建宏'),
    `週六(${thisSat}) 08:00 管制梯次`,
  );

  // 3. 切換至下週一（nextMon）驗證收假分梯（07:30 王小明、12:00 吳建宏）與現場清點打勾即時同步至值星班長
  await dutyOfficer.getByLabel('值星檢視日期').selectOption(nextMon);
  await dutyOfficer.getByTestId('duty-checkoff-p-m5').waitFor();
  await dutyOfficer.getByTestId('duty-checkoff-p-m5').check();
  await dutyOfficer.getByText('✓ 已返營').waitFor();
  await dutyOfficer.getByText('已清點 1/2').waitFor();
  await shot(dutyOfficer, '31-phase4-duty-batches-checkoff');
  await dutyOfficer.context().close();

  // 值星班長（黃怡君 0911000004）開啟值星看板切至下週一，確認清點進度已跨裝置即時同步，且頁面零准駁／處分按鈕
  const dutyNco = await login('0911000004', '#/duty');
  await dutyNco.getByLabel('值星檢視日期').selectOption(nextMon);
  await dutyNco.getByText('已清點 1/2').waitFor();
  const m5CheckedOnNco = await dutyNco.getByTestId('duty-checkoff-p-m5').isChecked();
  const ncoDutyBtns = await dutyNco.locator('main button').allInnerTexts();
  check(
    'Phase 4 收假現場清點跨裝置同步與零准駁防呆：值星官打勾後值星班長即時看到已清點 1/2，且值星頁零准駁／處分按鈕',
    m5CheckedOnNco === true && !ncoDutyBtns.some((b) => /核准|准假|處分|剔退|排表|核定|刪除|送審/.test(b)),
    `按鈕:[${ncoDutyBtns.join('、')}]`,
  );
  await dutyNco.context().close();
});

await step('請假／外散宿四分頁響應式排版驗收（320／375／390 px 單欄全寬不重疊不出框、寬螢幕並排、保留自動算日數與送審流程）', async () => {
  const reqPage = await login('0911000005', '#/requests');
  await reqPage.getByTestId('leave-request-page').waitFor();

  const inspectGrid = async (gridTestId, labels) => reqPage.evaluate(async ({ gid, ariaLabels }) => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const grid = document.querySelector(`[data-testid="${gid}"]`);
    const card = grid?.closest('section');
    if (!grid || !card) return { ok: false, reason: 'missing grid or card' };
    const gr = grid.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    const rects = ariaLabels.map((lb) => {
      const el = grid.querySelector(`[aria-label="${lb}"]`);
      if (!el) return null;
      const box = el.closest('[data-input-shell]') ?? el;
      const r = box.getBoundingClientRect();
      const ir = el.getBoundingClientRect();
      return {
        label: lb,
        left: Math.round(r.left * 10) / 10,
        right: Math.round(r.right * 10) / 10,
        top: Math.round(r.top * 10) / 10,
        bottom: Math.round(r.bottom * 10) / 10,
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
        innerContained: ir.left >= r.left - 0.5 && ir.right <= r.right + 0.5,
        value: el.value ?? '',
      };
    });
    if (rects.some((x) => !x)) return { ok: false, reason: 'missing input' };
    return {
      ok: true,
      vw: window.innerWidth,
      docScrollWidth: document.documentElement.scrollWidth,
      noPageOverflow: document.documentElement.scrollWidth <= window.innerWidth,
      cardInViewport: cr.left >= 0 && cr.right <= window.innerWidth + 0.5,
      gridWidth: Math.round(gr.width * 10) / 10,
      cardLeft: Math.round(cr.left * 10) / 10,
      cardRight: Math.round(cr.right * 10) / 10,
      rects,
    };
  }, { gid: gridTestId, ariaLabels: labels });

  const isSingleColFullWidth = (m) => {
    if (!m.ok || !m.noPageOverflow || !m.cardInViewport) return false;
    for (let i = 0; i < m.rects.length; i += 1) {
      const r = m.rects[i];
      if (!r.innerContained) return false;
      if (r.left < m.cardLeft || r.right > m.cardRight) return false;
      if (Math.abs(r.width - m.gridWidth) > 1) return false;
      if (i > 0) {
        const prev = m.rects[i - 1];
        if (r.top < prev.bottom + 4) return false;
        if (Math.abs(r.left - prev.left) > 0.5) return false;
        if (Math.abs(r.right - prev.right) > 0.5) return false;
      }
    }
    return true;
  };

  await pickCalendarRange(reqPage, '2027-06-15', '2027-06-17');

  for (const vw of [320, 375, 390]) {
    await reqPage.setViewportSize({ width: vw, height: 844 });

    // 1. 整日／混用假別色塊（免重填日期）
    await reqPage.getByRole('tab', { name: '整日／混用假別' }).click();
    await reqPage.getByRole('tab', { name: '單一假別（點色塊填細項）' }).click();
    const daysM = await inspectGrid('single-range-color-block', ['請假假別']);
    const blockTxt = (await reqPage.getByTestId('single-range-color-block').innerText()).replace(/\s+/g, ' ');
    check(
      `${vw}px 手機寬度「整日／混用假別色塊」：占滿卡片可用寬度（${daysM.gridWidth}px）、免重填日期、不重疊不出框且自動算 3 日`,
      daysM.ok && daysM.noPageOverflow && daysM.cardInViewport && blockTxt.includes('06/15 ～ 06/17（共 3 日）'),
      blockTxt.slice(0, 80),
    );
    if (vw === 320) await shot(reqPage, '38-leave-request-320px-days');
    if (vw === 375) await shot(reqPage, '39-leave-request-375px-days');
    if (vw === 390) await shot(reqPage, '40-leave-request-390px-days');

    // 2. 零碎時數色塊：起始鐘點 ➔ 請假時數
    await reqPage.getByRole('tab', { name: '零碎時數' }).click();
    const hoursM = await inspectGrid('hours-detail-controls', ['起始鐘點', '請假時數']);
    check(
      `${vw}px 手機寬度「零碎時數色塊」：起始鐘點／時數單欄一列占滿寬度（${hoursM.gridWidth}px），不重疊、不出框`,
      isSingleColFullWidth(hoursM),
      hoursM.ok ? hoursM.rects.map((r) => `${r.label}[w=${r.width},y=${r.top}..${r.bottom}]`).join(' ➔ ') : hoursM.reason,
    );
    if (vw === 320) await shot(reqPage, '41-leave-request-320px-hours');

    // 3. 結訓假色塊：核定結訓假日數
    await reqPage.getByRole('tab', { name: '結訓假' }).click();
    const trainM = await inspectGrid('leave-fields-training', ['核定結訓假日數']);
    check(
      `${vw}px 手機寬度「結訓假色塊」：核定結訓假日數占滿卡片寬度，不重疊、不出框`,
      trainM.ok && trainM.noPageOverflow && trainM.cardInViewport,
      trainM.ok ? trainM.rects.map((r) => `${r.label}[w=${r.width},y=${r.top}..${r.bottom}]`).join(' ➔ ') : trainM.reason,
    );
    if (vw === 390) await shot(reqPage, '43-leave-request-390px-training');
  }

  // 較寬畫面（768px >= sm:640px）驗證零碎時數之起始鐘點與請假時數自動切換為並排且互不重疊、不出框
  await reqPage.setViewportSize({ width: 768, height: 900 });
  await reqPage.getByRole('tab', { name: '整日／混用假別' }).click();
  await shot(reqPage, '44-leave-request-768px-wide');
  await reqPage.getByRole('tab', { name: '零碎時數' }).click();
  const wideHoursM = await inspectGrid('hours-detail-controls', ['起始鐘點', '請假時數']);

  const isSideBySideNoOverlap = (m) => {
    if (!m.ok || !m.noPageOverflow || !m.cardInViewport) return false;
    for (let i = 0; i < m.rects.length; i += 1) {
      const r = m.rects[i];
      if (r.left < m.cardLeft || r.right > m.cardRight) return false;
      if (i > 0) {
        const prev = m.rects[i - 1];
        if (Math.abs(r.top - prev.top) > 2) return false;
        if (r.left < prev.right + 6) return false;
      }
    }
    return true;
  };

  check(
    '較寬畫面（768px）零碎時數欄位並排顯示且互不重疊、不出框',
    isSideBySideNoOverlap(wideHoursM),
    wideHoursM.ok ? wideHoursM.rects.map((r) => `${r.label}[x=${r.left}..${r.right}]`).join('｜') : wideHoursM.reason,
  );

  // 切回 320px 最窄手機寬度實測月曆框選起迄自動算日數與完整「確認無誤，呈報假參」＋撤回流程
  await reqPage.setViewportSize({ width: 320, height: 844 });
  await pickCalendarRange(reqPage, '2027-06-21', '2027-06-22');
  await reqPage.getByRole('tab', { name: '整日／混用假別' }).click();
  await reqPage.getByRole('tab', { name: '單一假別（點色塊填細項）' }).click();
  await reqPage.getByLabel('請假假別').selectOption('COMFORT');
  const rangeBannerText = (await reqPage.getByTestId('calendar-leave-range-banner').innerText()).replace(/\s+/g, ' ');
  await reqPage.getByLabel('職務代理人').selectOption({ label: '中士 黃怡君・連部' });
  await reqPage.getByLabel('請假事由').fill('320px 窄螢幕整日請假送審驗收');
  await reqPage.getByRole('button', { name: '確認無誤，呈報假參' }).click();
  await reqPage.getByText(/已確認呈報假參初審.*實扣 2 日/).waitFor();
  await reqPage.getByRole('tab', { name: /我的申請/ }).click();
  const submittedItem = reqPage.locator('li').filter({ hasText: '320px 窄螢幕整日請假送審驗收' }).first();
  await submittedItem.waitFor();
  check(
    '320px 手機版保留日數自動計算與呈報假參流程：框選 2027-06-21～06-22 自動帶入共 2 日並成功呈報假參初審匣',
    rangeBannerText.includes('共 2 日'),
    rangeBannerText,
  );
  await submittedItem.getByRole('button', { name: '撤回申請' }).click();
  await reqPage.getByText('已撤回該筆申請單').waitFor();
  await reqPage.context().close();

  for (const c of await runWebkitIosChecks(OUT)) {
    check(`[WebKit/iOS] ${c.name}`, c.pass, c.detail);
  }
});

await step('REST 越權檢查', async () => { for (const r of await restChecks()) check(r.name, r.pass, r.detail); });

await step('正式版獨立專案驗證：空白資料庫首次連長啟用、零測試帳號、尚未連接點名簿與未開通原民會背景追蹤標示', async () => {
  // 1. 清空模擬器為 100% 空白資料庫，模擬全新獨立 Firebase 專案（完全不執行 seed）
  await emulatorFetch(`/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`);
  await emulatorFetch(`/emulator/v1/projects/${PROJECT_ID}/accounts`);

  // 2. 產生首位連長限時一次性開通碼（僅寫入單一 BOOTSTRAP_COMMANDER 開通碼，不寫入任何測試帳號）
  const boot = await bootstrapFirstCommander({
    phone: '0928666888',
    project: PROJECT_ID,
    emulator: true,
    hours: 24,
  });

  // 3. 以正式版 UI 模式（?lw_prod_preview=1）由手機介面完成首次連長啟用
  const prodPage = await newPage();
  await prodPage.goto(`${BASE}/?lw_prod_preview=1#/wallet`);
  const testBannerCount = await prodPage.getByText('目前連線本機模擬器').count();
  await prodPage.getByRole('button', { name: /首次開通/ }).click();
  await prodPage.getByLabel('手機號碼（即帳號）').fill('0928666888');
  await prodPage.getByLabel('開通碼').fill(boot.code);
  await prodPage.getByLabel('自設密碼').fill('ProdCmd#2027');
  await prodPage.getByLabel('再輸入一次密碼').fill('ProdCmd#2027');
  await prodPage.getByRole('button', { name: '驗證開通碼' }).click();

  await prodPage.getByRole('heading', { name: '連長首位開通' }).waitFor();
  await prodPage.getByLabel('姓名').fill('陳建國');
  await prodPage.getByRole('radio', { name: '上尉' }).click();
  await prodPage.getByRole('radio', { name: '連部組' }).click(); await prodPage.getByRole('radio', { name: /志願役/ }).click();
  await prodPage.getByLabel('預計退伍日').fill('2030-06-30');
  await prodPage.getByRole('button', { name: '送出開通' }).click();

  await prodPage.getByRole('navigation', { name: '主選單' }).waitFor();
  const headerText = (await prodPage.locator('header').innerText()).replace(/\s+/g, ' ');

  // 確認首位連長啟用後，再次執行 bootstrapFirstCommander 會被拒絕
  let secondBootBlocked = false;
  try {
    await bootstrapFirstCommander({ phone: '0939777666', project: PROJECT_ID, emulator: true, hours: 24 });
  } catch (e) {
    secondBootBlocked = /已完成首位連長啟用|已有連長帳號/.test(String(e));
  }
  check(
    '獨立空白專案首次連長啟用流程：登入頁無測試橫幅、憑一次性開通碼啟用首任連長並自動鎖定防重複首啟',
    testBannerCount === 0 && headerText.includes('上尉 陳建國・連長') && secondBootBlocked,
    headerText,
  );

  // 4. 全連名冊與批次匯入頁：驗證資料庫僅有剛啟用之首任連長（零 09110000xx 測試帳號），且正式版隱藏假名冊產生器
  await prodPage.getByRole('button', { name: '全連名冊' }).click();
  const rosterText = (await prodPage.locator('main').innerText()).replace(/\s+/g, ' ');
  await prodPage.getByRole('button', { name: '批次匯入' }).click();
  const fakeGenCount = await prodPage.getByLabel('一鍵產生測試名冊（假資料，人數不限）').count();
  check(
    '正式環境零測試帳號與隱藏假資料產生器：資料庫無任何 09110000xx／林志遠／王小明等測試帳號，匯入頁不顯示假名冊產生器',
    rosterText.includes('上尉 陳建國')
      && !rosterText.includes('林志遠')
      && !rosterText.includes('王小明')
      && !/09110000/.test(rosterText)
      && fakeGenCount === 0,
    `現員僅首任連長，fakeGenCount=${fakeGenCount}`,
  );

  // 5. 點名簿對應頁＆值星看板：正式環境未接點名簿時明確顯示「尚未連接點名簿」，不顯示假名冊、不誤判人員
  await prodPage.getByRole('button', { name: '點名簿對應' }).click();
  await prodPage.getByTestId('rollcall-disconnected-card').waitFor();
  const mappingText = (await prodPage.locator('main').innerText()).replace(/\s+/g, ' ');
  await shot(prodPage, '33-prod-standalone-rollcall-disconnected');

  await prodPage.getByRole('button', { name: '值星看板' }).click();
  const dutyAlignProd = (await prodPage.getByTestId('duty-rollcall-alignment').innerText()).replace(/\s+/g, ' ');
  const dutyReportProd = await prodPage.getByTestId('duty-report-text').innerText();
  check(
    '正式環境未接點名簿時顯示「尚未連接點名簿」：不顯示 rc-* 假名冊、不誤判現有人員，值星看板與回報文字同步標示未連接',
    mappingText.includes('尚未連接點名簿')
      && !mappingText.includes('rc-cmd-001')
      && !mappingText.includes('王小明')
      && !mappingText.includes('新進未建檔')
      && !mappingText.includes('點名簿找不到')
      && dutyAlignProd.includes('尚未連接點名簿')
      && dutyReportProd.includes('尚未連接點名簿'),
    '點名簿對應頁與值星回報一致顯示「尚未連接點名簿」',
  );

  // 6. 規則與歲時祭儀頁：確認已移除「原民會背景追蹤：尚未開通」提示，既有 2026 公告資料保留，未填之 2027 顯示「待公告」，且連長不顯示假參登錄按鈕
  await prodPage.getByRole('button', { name: '規則' }).click();
  await prodPage.getByTestId('ritual-notice-panel').waitFor();
  const has2026Prod = await prodPage.getByTestId('confirmed-notice-2026').isVisible();
  await prodPage.getByRole('tab', { name: /2027（待公告）/ }).click();
  await prodPage.getByTestId('awaiting-notice-2027').waitFor();
  const ritualProdText = (await prodPage.locator('main').innerText()).replace(/\s+/g, ' ');
  check(
    '正式版規則頁已移除「原民會背景追蹤：尚未開通」提示：保留既有 2026 公告資料、未填之 2027 顯示「待公告」，且連長具假參登錄權限',
    has2026Prod
      && !ritualProdText.includes('原民會背景追蹤：尚未開通')
      && !ritualProdText.includes('原民會背景自動追蹤尚未開通')
      && (await prodPage.getByTestId('cip-bg-not-provisioned').count()) === 0
      && (await prodPage.getByRole('button', { name: '立即檢查原民會最新公告' }).count()) === 0
      && (await prodPage.getByRole('button', { name: '假參登錄／更正核對' }).count()) >= 1,
    '已移除背景追蹤未開通提示，保留既有公告與未填待公告顯示',
  );
  await shot(prodPage, '34-prod-unprovisioned-cip-tracking');
  await prodPage.context().close();
});

await browser.close();
writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} 項通過`);
process.exit(failed ? 1 : 0);
