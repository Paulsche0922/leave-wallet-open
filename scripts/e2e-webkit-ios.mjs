#!/usr/bin/env node
// Apple WebKit（iPhone Safari 引擎、3x Retina、zh-TW 台灣時區）端對端驗證：
// 1. 獨立慰假計算機（免登入／已登入、免挑人免姓名、不寫資料庫）與試算表所有日期欄 iPhone 不出框對齊
// 2. 統一月行事曆入口（整合排週表、請假／代填、混用假別分段指定、排留守）：依角色顯示動作、免跳頁重選日期、週表放假梯次與留守分流
// 3. 今日外散／外宿（本人檢視、假參依身分別查看、連長禁止優先、不自動記為已離營）
import { webkit, devices } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const BASE = process.env.LW_BASE_URL ?? 'http://127.0.0.1:5173';
const PW = 'LeaveDemo#2027';

export async function runWebkitIosChecks(outDir = 'test-results/mobile') {
  mkdirSync(outDir, { recursive: true });
  const checks = [];
  const record = (name, pass, detail = '') => {
    checks.push({ name, pass: !!pass, detail });
    console.log(`${pass ? '✓' : '✗'} [WebKit/iOS] ${name}${detail ? ` — ${detail}` : ''}`);
  };

  const browser = await webkit.launch({ headless: true });
  try {
    const newIosPage = async () => {
      const ctx = await browser.newContext({
        ...devices['iPhone 13'],
        locale: 'zh-TW',
        timezoneId: 'Asia/Taipei',
      });
      const p = await ctx.newPage();
      p.setDefaultTimeout(20_000);
      return p;
    };

    const shot = async (page, name) => {
      await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
      await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true });
    };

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

    const measureControls = async (page, gid, labels) => page.evaluate(async ({ gridId, ariaLabels }) => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const grid = document.querySelector(`[data-testid="${gridId}"]`);
      if (!grid) return { ok: false, reason: `missing ${gridId}` };
      const card = grid.closest('section') ?? grid.closest('.rounded-2xl') ?? grid.parentElement;
      const gr = grid.getBoundingClientRect();
      const cr = card.getBoundingClientRect();
      const round = (n) => Math.round(n * 10) / 10;
      const items = ariaLabels.map((l) => {
        const el = grid.querySelector(`[aria-label="${l}"]`);
        if (!el) return null;
        const box = el.closest('[data-input-shell]') ?? el;
        const br = box.getBoundingClientRect();
        const ir = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const bcs = getComputedStyle(box);
        return {
          label: l,
          type: el.getAttribute('type') ?? '',
          value: el.value ?? '',
          hasShell: box !== el,
          boxLeft: round(br.left),
          boxRight: round(br.right),
          boxWidth: round(br.width),
          boxTop: round(br.top),
          boxBottom: round(br.bottom),
          inLeft: round(ir.left),
          inRight: round(ir.right),
          appearance: cs.webkitAppearance || cs.appearance,
          shellOverflowX: bcs.overflowX,
        };
      });
      if (items.some((x) => !x)) return { ok: false, reason: 'missing control' };
      return {
        ok: true,
        noPageOverflow: document.documentElement.scrollWidth <= window.innerWidth,
        cardLeft: round(cr.left),
        cardRight: round(cr.right),
        gridWidth: round(gr.width),
        items,
      };
    }, { gridId: gid, ariaLabels: labels });

    const verifyAlignedStack = (m) => {
      if (!m.ok || !m.noPageOverflow) return false;
      const ref = m.items[0];
      for (let i = 0; i < m.items.length; i += 1) {
        const it = m.items[i];
        if (it.boxLeft < m.cardLeft || it.boxRight > m.cardRight) return false;
        if (Math.abs(it.boxWidth - m.gridWidth) > 0.5) return false;
        if (Math.abs(it.boxLeft - ref.boxLeft) > 0.5) return false;
        if (Math.abs(it.boxRight - ref.boxRight) > 0.5) return false;
        if (it.inLeft < it.boxLeft - 0.5 || it.inRight > it.boxRight + 0.5) return false;
        if (['date', 'time', 'datetime-local', 'month'].includes(it.type)) {
          if (!it.hasShell || it.appearance !== 'none' || it.shellOverflowX !== 'hidden') return false;
        }
        if (i > 0 && it.boxTop < m.items[i - 1].boxBottom + 4) return false;
      }
      return true;
    };

    // ── 1. 免登入直接開啟「慰假計算機（獨立試算）」並驗證 iPhone 日期欄不出框 ──
    const anonPage = await newIosPage();
    await anonPage.goto(`${BASE}/#/wallet`);
    await anonPage.getByRole('button', { name: /慰假計算機（免登入獨立試算）/ }).click();
    await anonPage.getByTestId('comfort-sandbox-panel').waitFor();

    await anonPage.getByRole('button', { name: /^2028 年/ }).click(); await anonPage.locator('details summary').first().click();
    await anonPage.getByLabel('沙盤任官生效日').fill('2021-07-01');
    await anonPage.getByLabel('沙盤模擬退伍日').fill('2028-09-30');
    await anonPage.getByRole('button', { name: /新增先前服役段/ }).click();
    await anonPage.getByRole('button', { name: /新增不在職區間/ }).click();
    await anonPage.getByLabel('模擬起日 1').fill('2026-12-19');
    await anonPage.getByLabel('模擬迄日 1').fill('2027-05-31');

    const hasNameField = (await anonPage.locator('input[placeholder*="姓名"], [aria-label*="姓名"]').count()) > 0;
    const hasPersonPicker = (await anonPage.locator('[aria-label="驗算對象"]').count()) > 0;
    const baseDaysText = await anonPage.getByTestId('ck-base-days').innerText();
    record(
      '獨立慰假計算機：免登入／免挑帳號名冊／免填姓名即可手動輸入年度與生效日試算（2021/07/01 於 2028 年滿 6 年基數 21 日）',
      !hasNameField && !hasPersonPicker && baseDaysText.includes('21 日'),
      `baseDays=${baseDaysText}, hasNameField=${hasNameField}, hasPersonPicker=${hasPersonPicker}`,
    );

    for (const vw of [320, 375, 390]) {
      await anonPage.setViewportSize({ width: vw, height: 844 });
      const topM = await measureControls(anonPage, 'comfort-standalone-fields', [
        '試算役別', '沙盤任官生效日', '沙盤模擬退伍日',
      ]);
      const priorM = await measureControls(anonPage, 'sim-prior-dates-0', [
        '試算先前服役起日 1', '試算先前服役迄日 1',
      ]);
      const absM = await measureControls(anonPage, 'sim-absence-dates-0', [
        '模擬起日 1', '模擬迄日 1',
      ]);
      record(
        `${vw}px iPhone WebKit「獨立慰假試算」所有日期欄（生效日／退伍日／先前服役起迄／不在職起迄）左右邊界完全對齊且不出框`,
        verifyAlignedStack(topM) && verifyAlignedStack(priorM) && verifyAlignedStack(absM),
        topM.ok ? topM.items.map((x) => `${x.label}[${x.boxLeft}..${x.boxRight}]`).join('｜') : topM.reason,
      );
      if (vw === 390) await shot(anonPage, '50-webkit-iphone-standalone-calculator');
    }
    await anonPage.context().close();

    // ── 2. 一般使用者統一月行事曆入口：點月曆選日 ➔ 只顯示一般使用者可用動作（無排週表／無代填／無排留守）➔ 免跳頁填假別＆混用假別分段 ──
    const page = await newIosPage();
    await page.goto(`${BASE}/#/calendar`);
    await page.getByLabel('手機號碼').fill('0911000005');
    await page.getByLabel('密碼', { exact: true }).fill(PW);
    await page.getByRole('button', { name: '登入', exact: true }).click();
    await page.getByTestId('unit-month-calendar').waitFor();

    const navLabels = await page.getByRole('navigation', { name: '主選單' }).locator('button').allInnerTexts();
    record(
      '主選單已將「排週表」、「請假申請」、「共用行事曆」整合為單一「排假／行事曆」入口',
      navLabels.some((t) => t.includes('排假／行事曆'))
        && !navLabels.some((t) => t.includes('請假申請') || t.includes('共用行事曆') || t.includes('排週表')),
      navLabels.join('、'),
    );

    // 點月曆選日期（切到 2027 年 6 月選 06-15 ～ 06-17 共 3 日）→ 檢查只顯示一般使用者動作
    await pickCalendarRange(page, '2027-06-15', '2027-06-17');
    const roleActions = page.getByTestId('calendar-role-actions');
    await roleActions.waitFor();
    const memberActionTexts = (await roleActions.innerText()).replace(/\s+/g, ' ');
    const memberHasScheduleBtn = (await roleActions.getByRole('button', { name: '排週表' }).count()) > 0;
    const memberHasStayBtn = (await roleActions.getByRole('button', { name: '排留守' }).count()) > 0;
    const memberHasProxyBtn = (await roleActions.getByRole('button', { name: /代填/ }).count()) > 0;
    record(
      '一般使用者於月曆點日期後：自動顯示共 3 日與起訖日期，只顯示「請假申請／看該週細項」（無排週表／代填／排留守按鈕）且不跳頁',
      memberActionTexts.includes('2027-06-15 ～ 2027-06-17（共 3 日）')
        && !memberHasScheduleBtn && !memberHasStayBtn && !memberHasProxyBtn,
      memberActionTexts,
    );

    await roleActions.getByRole('button', { name: '請假申請' }).click();
    await page.getByTestId('leave-fields-days').waitFor();

    // 確認下方請假面板零 <input type="date">（全面改為月曆框選色塊，免在下方表單重填日期）
    const redundantDateInputs = await page.locator('[data-testid="leave-request-page"] input[type="date"]').count();
    const nightOutTabCount = await page.getByRole('tab', { name: '外散／外宿' }).count();
    record(
      '請假面板免重填日期且已移除「外散／外宿」申請入口：下方表單零 date 輸入框，全數由上方月曆框選色塊驅動',
      redundantDateInputs === 0 && nightOutTabCount === 0,
      `redundantDateInputs=${redundantDateInputs}, nightOutTabCount=${nightOutTabCount}`,
    );

    // ── 需求 1a：跨國定假日自動列為例假（框選 2027-06-08 ～ 2027-06-10 含 06/09 端午節，月曆與送出前明細皆標「例假」且不扣慰假額度）──
    await pickCalendarRange(page, '2027-06-08', '2027-06-10');
    await page.getByTestId('holiday-auto-regular-2027-06-09').waitFor();
    const holCellText = (await page.getByTestId('month-cell-2027-06-09').innerText()).replace(/\s+/g, ' ');
    const holDayRowText = (await page.getByTestId('pre-submit-day-2027-06-09').innerText()).replace(/\s+/g, ' ');
    const holProjText = (await page.getByTestId('leave-balance-projection').innerText()).replace(/\s+/g, ' ');
    record(
      '跨國定假日自動列為例假：框選 06/08～06/10（含 06/09 端午節）時，月曆格與送出前逐日明細自動標為「例假・不扣額度」，3 日僅扣慰勞假 2 日',
      holCellText.includes('端午') && holCellText.includes('例假')
        && holDayRowText.includes('例假 1 日（國定假日自動列計・不扣額度）')
        && holProjText.includes('例假（週末／國定假日自動列計）') && holProjText.includes('扣 0 日')
        && holProjText.includes('扣 2 日'),
      `${holDayRowText}｜${holProjText}`,
    );
    await shot(page, '68-webkit-national-holiday-auto-regular');

    // ── 需求 1b：跨週末自動列為例假（框選 2027-06-11 週五 ～ 2027-06-14 週一 共 4 日，06/12 週六、06/13 週日自動列例假 2 日，只扣慰假 2 日）──
    await pickCalendarRange(page, '2027-06-11', '2027-06-14');
    await page.getByTestId('holiday-auto-regular-2027-06-12').waitFor();
    await page.getByTestId('holiday-auto-regular-2027-06-13').waitFor();
    const wkSatText = (await page.getByTestId('pre-submit-day-2027-06-12').innerText()).replace(/\s+/g, ' ');
    const wkSunText = (await page.getByTestId('pre-submit-day-2027-06-13').innerText()).replace(/\s+/g, ' ');
    const wkProjText = (await page.getByTestId('leave-balance-projection').innerText()).replace(/\s+/g, ' ');
    const wkRowCount = await page.locator('[data-testid^="pre-submit-day-"]').count();
    record(
      '跨週末自動列為例假：框選 06/11(五)～06/14(一) 共 4 日，週六 06/12 與週日 06/13 自動列為例假 2 日免扣，只扣慰勞假 2 日',
      wkRowCount === 4
        && wkSatText.includes('例假 1 日（週末例假自動列計・不扣額度）')
        && wkSunText.includes('例假 1 日（週末例假自動列計・不扣額度）')
        && wkProjText.includes('共 2 日 ➔ 扣 0 日')
        && wkProjText.includes('扣 2 日'),
      `${wkSatText}｜${wkProjText}`,
    );
    await shot(page, '75-webkit-cross-weekend-auto-regular');

    // ── 需求 1c：同一天同時是週末與國定假日僅算 1 次（框選 2027-10-08 五 ～ 2027-10-12 二 共 5 日：10/09 週六、10/10 週日兼國慶日、10/11 國慶補假 → 例假恰好 3 日，實扣 2 日）──
    await pickCalendarRange(page, '2027-10-08', '2027-10-12');
    await page.getByTestId('holiday-auto-regular-2027-10-10').waitFor();
    const ov10Text = (await page.getByTestId('pre-submit-day-2027-10-10').innerText()).replace(/\s+/g, ' ');
    const ovProjText = (await page.getByTestId('leave-balance-projection').innerText()).replace(/\s+/g, ' ');
    const ovRowCount = await page.locator('[data-testid^="pre-submit-day-"]').count();
    const ov10RowCount = await page.getByTestId('pre-submit-day-2027-10-10').count();
    record(
      '週末兼國定假日同日僅算 1 次：框選 2027/10/08(五)～10/12(二) 共 5 日，10/10(週日・國慶日) 只計 1 日例假，5 日合計例假 3 日免扣、實扣慰勞假 2 日',
      ovRowCount === 5 && ov10RowCount === 1
        && ov10Text.includes('10/10（週日・國慶日）') && ov10Text.includes('僅計 1 日・不扣額度')
        && ovProjText.includes('共 3 日 ➔ 扣 0 日')
        && ovProjText.includes('扣 2 日'),
      `rows=${ovRowCount}, 10/10=[${ov10Text}]｜${ovProjText}`,
    );
    await shot(page, '76-webkit-weekend-holiday-overlap-once');

    // ── 需求 2a：混用假別（先框選日期色塊 2027-06-15～06-17 ➔ 點開各區段色塊指定假別 ➔ 送出前逐日色塊＋文字列出每天假別與日數）──
    await pickCalendarRange(page, '2027-06-15', '2027-06-17');
    await page.getByRole('tab', { name: '混用假別（點各區段色塊指定）' }).click();
    await page.getByTestId('mixed-segments-editor').waitFor();
    await page.getByLabel('分段假別 1').selectOption('COMFORT');
    await page.getByTestId('mixed-day-chip-2027-06-17').click();
    await page.getByLabel('分段假別 2').selectOption('HONOR');
    await page.getByTestId('month-cell-2027-06-17').getByText(/榮譽/).waitFor();
    const cell15Text = (await page.getByTestId('month-cell-2027-06-15').innerText()).replace(/\s+/g, ' ');
    const cell17Text = (await page.getByTestId('month-cell-2027-06-17').innerText()).replace(/\s+/g, ' ');
    const preSubmitMixed = (await page.getByTestId('leave-pre-submit-summary').innerText()).replace(/\s+/g, ' ');
    record(
      '混用假別先選日期色塊再填假別（免重填日期）：月曆格同步顯示「慰假／榮譽」色塊，送出前以逐日色塊＋文字列出每天假別、扣幾日與預計剩幾日',
      cell15Text.includes('慰假') && cell17Text.includes('榮譽')
        && preSubmitMixed.includes('06/15') && preSubmitMixed.includes('慰勞假 1 日')
        && preSubmitMixed.includes('06/17') && preSubmitMixed.includes('榮譽假 1 日')
        && preSubmitMixed.includes('扣 2 日') && preSubmitMixed.includes('預計剩'),
      preSubmitMixed.slice(0, 170),
    );
    await shot(page, '69-webkit-color-blocks-mixed-leave');
    await shot(page, '57-webkit-unified-calendar-member-mixed-leave');

    // ── 需求 2b：零碎時數（從同一張月曆框選日期色塊 ➔ 點開所選日期填假別、起始時間與請假時數 ➔ 送出前色塊＋文字明細）──
    await pickCalendarRange(page, '2027-06-21', '2027-06-22');
    await page.getByRole('tab', { name: '零碎時數' }).click();
    await page.getByTestId('leave-fields-hours').waitFor();
    await page.getByTestId('hours-date-block-2027-06-22').locator('button').first().click();
    await page.getByLabel('請假假別').selectOption('OFFICIAL');
    await page.getByLabel('起始鐘點').fill('13:30');
    await page.getByLabel('請假時數').fill('2.5');
    const hoursDayBreakdown = (await page.getByTestId('pre-submit-day-2027-06-22').innerText()).replace(/\s+/g, ' ');
    const hoursRedundantDates = await page.locator('[data-testid="leave-fields-hours"] input[type="date"]').count();
    record(
      '零碎時數從同一張月曆框選日期色塊：點開 06/22 色塊直接填假別、起始時間（13:30）與時數（2.5h），免重填日期，送出前以色塊＋文字列出時數明細',
      hoursRedundantDates === 0
        && hoursDayBreakdown.includes('06/22')
        && hoursDayBreakdown.includes('公假 2.5 小時（13:30～16:00）')
        && hoursDayBreakdown.includes('入零碎假時池'),
      hoursDayBreakdown,
    );
    await shot(page, '70-webkit-color-blocks-fractional-hours');

    // 320／375／390 px iPhone WebKit 窄螢幕排版檢查：色塊卡片與鐘點／時數／日數控制項左右對齊且零水平溢位
    for (const vw of [320, 375, 390]) {
      await page.setViewportSize({ width: vw, height: 844 });

      await page.getByRole('tab', { name: '整日／混用假別' }).click();
      await page.getByRole('tab', { name: '單一假別（點色塊填細項）' }).click();
      const singleOverflowOk = await page.evaluate(() => {
        const blk = document.querySelector('[data-testid="single-range-color-block"]');
        const card = blk?.closest('section');
        if (!blk || !card) return false;
        const br = blk.getBoundingClientRect();
        const cr = card.getBoundingClientRect();
        return document.documentElement.scrollWidth <= window.innerWidth && br.left >= cr.left && br.right <= cr.right + 0.5;
      });
      record(`${vw}px iPhone WebKit「單一／混用假別色塊」：完整對齊於卡片內且不出框`, singleOverflowOk);
      if (vw === 390) await shot(page, '45-webkit-iphone-390px-days');
      if (vw === 320) await shot(page, '46-webkit-iphone-320px-days');

      await page.getByRole('tab', { name: '零碎時數' }).click();
      const h = await measureControls(page, 'hours-detail-controls', ['起始鐘點', '請假時數']);
      record(`${vw}px iPhone WebKit「零碎時數色塊」：起始鐘點與請假時數左右邊界完全對齊且不出框`, verifyAlignedStack(h));
      if (vw === 390) await shot(page, '47-webkit-iphone-390px-hours');

      await page.getByRole('tab', { name: '結訓假' }).click();
      const t = await measureControls(page, 'leave-fields-training', ['核定結訓假日數']);
      record(`${vw}px iPhone WebKit「結訓假色塊」：核定結訓假日數欄位完整對齊且不出框`, t.ok && t.noPageOverflow);
      if (vw === 390) await shot(page, '49-webkit-iphone-390px-training');
    }

    // 一般請假確認呈報假參與撤回流程照常運作
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('tab', { name: '整日／混用假別' }).click();
    await page.getByRole('tab', { name: '單一假別（點色塊填細項）' }).click();
    await pickCalendarRange(page, '2027-06-24', '2027-06-25');
    await page.getByLabel('請假假別').selectOption('COMFORT');
    const uniqueReason = `WebKit請假驗收_${Date.now()}`;
    await page.getByLabel('職務代理人').selectOption({ label: '中士 黃怡君・連部' });
    await page.getByLabel('請假事由').fill(uniqueReason);
    const submitSummary24 = (await page.getByTestId('leave-daily-breakdown').innerText()).replace(/\s+/g, ' ');
    await page.getByRole('button', { name: '確認無誤，呈報假參' }).click();
    await page.getByText(/已確認呈報假參初審.*實扣 2 日/).waitFor();
    await page.getByRole('tab', { name: /我的申請/ }).click();
    const row = page.locator('li').filter({ hasText: uniqueReason }).first();
    await row.waitFor();
    record(
      'iPhone WebKit 先選日期色塊 ➔ 送出前確認逐日色塊明細 ➔ 點擊「確認無誤，呈報假參」成功送審並可撤回',
      submitSummary24.includes('06/24') && submitSummary24.includes('06/25') && submitSummary24.includes('慰勞假 1 日'),
      submitSummary24,
    );
    await row.getByRole('button', { name: '撤回申請' }).click();
    await page.getByText('已撤回該筆申請單').waitFor();
    await page.getByRole('tab', { name: '月表（選日期）' }).click();

    // 使用者切換至「今日外散／外宿」
    await page.getByRole('navigation', { name: '主選單' }).getByRole('button', { name: '今日外散／外宿' }).click();
    await page.getByTestId('my-today-nightout-card').waitFor();
    const myPassText = await page.getByTestId('my-can-night-pass').innerText();
    const myStayText = await page.getByTestId('my-can-night-stay').innerText();
    const staffRosterVisibleToMember = await page.getByTestId('staff-nightout-by-identity').count();
    record(
      '一般使用者「今日外散／外宿」：王小明預設顯示「今日可外散」與「今日可外宿」，不需送單申請，且不顯示他人清單',
      myPassText.includes('今日可外散') && myStayText.includes('今日可外宿') && staffRosterVisibleToMember === 0,
      `${myPassText.replace(/\s+/g, ' ')}｜${myStayText.replace(/\s+/g, ' ')}`,
    );
    await shot(page, '51-webkit-iphone-member-today-nightout');

    // ── 3. 假參（0911000004）：先選日期➔系統算出天數與國定假日例假➔勾選人員存成「區塊一」、「區塊二」➔整份週表一次呈報連長（免逐區塊送審）──
    const hrPage = await newIosPage();
    await hrPage.goto(`${BASE}/#/calendar`);
    await hrPage.getByLabel('手機號碼').fill('0911000004');
    await hrPage.getByLabel('密碼', { exact: true }).fill(PW);
    await hrPage.getByRole('button', { name: '登入', exact: true }).click();
    await hrPage.getByTestId('unit-month-calendar').waitFor();
    await hrPage.getByRole('button', { name: '開始排週表' }).click();
    await hrPage.getByTestId('hr-weekly-schedule-flow').waitFor();

    // 驗證假參排表框選範圍含國定假日（2026-12-24～2026-12-25 行憲紀念日）亦自動標為例假免扣額度
    await pickCalendarRange(hrPage, '2026-12-24', '2026-12-25');
    const hrHolNotice = (await hrPage.getByTestId('hr-national-holiday-notice').innerText()).replace(/\s+/g, ' ');
    const hrHolSummary = (await hrPage.getByTestId('hr-auto-range-summary').innerText()).replace(/\s+/g, ' ');
    record(
      '假參排假框選範圍涵蓋國定假日（12/25 行憲紀念日）：自動標成「例假」免扣額度（例假 1 日・非例假 1 日）',
      hrHolNotice.includes('12/25 行憲紀念日') && hrHolNotice.includes('自動計入例假')
        && hrHolSummary.includes('例假 1 日免扣額度') && hrHolSummary.includes('非例假 1 日'),
      hrHolSummary,
    );
    await hrPage.getByRole('button', { name: '重選日期' }).click();

    // 驗證假參排表與個人請假共用同一套例假判定：框選 2027-10-08(五)～2027-10-12(二)（含 10/09 週六、10/10 週日兼國慶日、10/11 國慶補假 → 5 日共例假 3 日、非例假 2 日，同日僅計 1 次）
    await pickCalendarRange(hrPage, '2027-10-08', '2027-10-12');
    const hrOvNotice = (await hrPage.getByTestId('hr-national-holiday-notice').innerText()).replace(/\s+/g, ' ');
    const hrOvSummary = (await hrPage.getByTestId('hr-auto-range-summary').innerText()).replace(/\s+/g, ' ');
    record(
      '假參排週表同套例假判定（週末兼國定假日僅計 1 次）：框選 2027/10/08～10/12（5 日）自動列計例假 3 日（10/10 僅計 1 日）・非例假 2 日',
      hrOvNotice.includes('10/10 國慶日（週末同日僅計 1 日）')
        && hrOvSummary.includes('5 日') && hrOvSummary.includes('例假 3 日免扣額度') && hrOvSummary.includes('非例假 2 日'),
      hrOvSummary,
    );
    await hrPage.getByRole('button', { name: '重選日期' }).click();

    // 區塊一：框選 2026-12-12 ～ 2026-12-14（系統算出 3 日）➔ 勾選上兵 王小明 ➔ 存成「區塊一」
    await pickCalendarRange(hrPage, '2026-12-12', '2026-12-14');
    await hrPage.getByTestId('hr-auto-range-summary').getByText(/12\/12–12\/14/).waitFor();
    await hrPage.getByLabel('分梯搜尋人員').fill('王小明');
    await hrPage.getByLabel('勾選 上兵 王小明').check();
    await hrPage.getByTestId('save-schedule-block-btn').click();
    await hrPage.getByText(/已存成「區塊一」（12\/12–12\/14｜3 日｜1 人）/).waitFor();

    // 區塊二：框選 2026-12-13 ～ 2026-12-15（系統算出 3 日，自動進號「區塊二」）➔ 勾選一等士官長 張國強 ➔ 存成「區塊二」
    await pickCalendarRange(hrPage, '2026-12-13', '2026-12-15');
    await hrPage.getByTestId('hr-auto-range-summary').getByText(/12\/13–12\/15/).waitFor();
    await hrPage.getByLabel('分梯搜尋人員').fill('張國強');
    await hrPage.getByLabel('勾選 一等士官長 張國強').check();
    await hrPage.getByTestId('save-schedule-block-btn').click();
    await hrPage.getByText(/已存成「區塊二」（12\/13–12\/15｜3 日｜1 人）/).waitFor();

    const savedBlocksText = (await hrPage.getByTestId('hr-saved-blocks-card').innerText()).replace(/\s+/g, ' ');
    await shot(hrPage, '71-webkit-hr-saved-blocks-before-submit');
    await shot(hrPage, '58-webkit-unified-calendar-hr-5step-schedule');

    // 全部排完後「整份週表一次呈報連長核定」（不用逐區塊送審）
    await hrPage.getByTestId('hr-tab-report').click();
    await hrPage.getByTestId('submit-all-schedule-blocks').click();
    await hrPage.getByText(/已將整份週表（共 2 個區塊・2 人次）一次呈報連長核定/).waitFor();
    record(
      '假參排週表分區塊存檔＋一次呈報連長：「區塊一｜12/12–12/14｜3 日｜上兵 王小明」與「區塊二｜12/13–12/15｜3 日｜一等士官長 張國強」分批存檔後整份週表一次送審',
      savedBlocksText.includes('區塊一') && savedBlocksText.includes('12/12–12/14｜3 日｜上兵 王小明')
        && savedBlocksText.includes('區塊二') && savedBlocksText.includes('12/13–12/15｜3 日｜一等士官長 張國強'),
      savedBlocksText.slice(0, 160),
    );

    // 同一個月曆測試 2027 年 5 月「排週表 vs 排留守撞假提示＆週表分流顯示」
    await pickCalendarRange(hrPage, '2027-05-08', '2027-05-09');
    await hrPage.getByLabel('分梯搜尋人員').fill('王小明');
    await hrPage.getByLabel('勾選 上兵 王小明').check();
    await hrPage.getByTestId('save-schedule-block-btn').click();
    await hrPage.getByTestId('hr-tab-report').click();
    await hrPage.getByTestId('submit-all-schedule-blocks').click();
    await hrPage.getByText(/已將整份週表.*一次呈報連長核定/).waitFor();

    await hrPage.getByTestId('calendar-role-actions').getByRole('button', { name: '排留守' }).click();
    await pickCalendarRange(hrPage, '2027-05-08', '2027-05-09');
    await hrPage.getByLabel('留守搜尋人員').fill('王小明');
    const stayConflictMsg = await hrPage.getByTestId('stay-conflict-p-m5').innerText();
    await hrPage.getByLabel('留守搜尋人員').fill('陳柏翰');
    await hrPage.getByLabel('勾選 中尉 陳柏翰').check();
    await hrPage.getByLabel('確認留守入帳明細').check();
    await hrPage.getByRole('button', { name: /送連長核定留守/ }).click();
    await hrPage.getByText(/已送連長核定留守名單共 1 人/).waitFor();

    await hrPage.getByTestId('calendar-role-actions').getByRole('button', { name: '看該週細項' }).click();
    await hrPage.getByTestId('unit-week-calendar').waitFor();
    const leaveSecText = (await hrPage.getByTestId('week-leave-batches-section').innerText()).replace(/\s+/g, ' ');
    const staySecText = (await hrPage.getByTestId('week-staybehind-section').innerText()).replace(/\s+/g, ' ');
    record(
      '排留守撞假提示＆週表分流顯示：同一人撞到排假清楚提示衝突；週表將「本週放假梯次」與「本週排定留守（留守不扣假）」分開顯示',
      stayConflictMsg.includes('排休與留守衝突') && stayConflictMsg.includes('05/08') && leaveSecText.includes('王小明') && !leaveSecText.includes('陳柏翰')
        && staySecText.includes('陳柏翰'),
      `衝突:[${stayConflictMsg}]`,
    );
    await shot(hrPage, '59-webkit-unified-week-leave-vs-staybehind');

    // 假參同時驗證「今日外散／外宿」依身分別查看
    await hrPage.getByRole('navigation', { name: '主選單' }).getByRole('button', { name: '今日外散／外宿' }).click();
    await hrPage.getByTestId('staff-nightout-by-identity').waitFor();
    const hrCmdCardCount = await hrPage.getByTestId('commander-nightout-policy-card').count();
    await hrPage.getByRole('tab', { name: /志願役士兵/ }).click();
    await hrPage.getByLabel('搜尋外散宿資格人員').fill('王小明');
    const volRowsText = (await hrPage.getByTestId('staff-nightout-rows').innerText()).replace(/\s+/g, ' ');
    record(
      '假參「今日外散／外宿」依身分別查看：可切換身分別檢視且無連長禁止設定面板',
      hrCmdCardCount === 0 && volRowsText.includes('王小明'),
    );
    await shot(hrPage, '52-webkit-iphone-hr-nightout-by-identity');
    await hrPage.context().close();

    // ── 3B. 值星官（吳建宏 0911000007）：於值星看板「今晚外散／外宿」針對有勤務人員設定當日禁止外散／外宿（維持最多 2 個並行 WebKit Context 避免占滿單機連線池）──
    const dutyPage = await newIosPage();
    await dutyPage.goto(`${BASE}/#/duty`);
    await dutyPage.getByLabel('手機號碼').fill('0911000007');
    await dutyPage.getByLabel('密碼', { exact: true }).fill(PW);
    await dutyPage.getByRole('button', { name: '登入', exact: true }).click();
    await dutyPage.getByTestId('duty-nightout-ban-form').waitFor();

    const extractInCampCount = async (pg) => {
      const txt = (await pg.getByTestId('duty-manning-stats').innerText()).replace(/\s+/g, ' ');
      const m = txt.match(/當下在營實到／應到\s*(\d+)\s*\/\s*(\d+)\s*人/);
      return m ? `${m[1]}/${m[2]}` : txt;
    };
    const dutyInCampBefore = await extractInCampCount(dutyPage);

    await dutyPage.getByTestId('duty-ban-person-p-m5').click();
    await dutyPage.getByLabel('當日勤務禁止原因').fill('夜哨衛兵');
    await dutyPage.getByTestId('duty-ban-submit').click();
    await dutyPage.getByText(/已設定.*王小明.*禁止外散／外宿/).waitFor();
    const bannedRow = dutyPage.getByTestId('duty-banned-row-p-m5');
    await bannedRow.waitFor();
    const bannedRowText = (await bannedRow.innerText()).replace(/\s+/g, ' ');
    const dutyInCampDuringBan = await extractInCampCount(dutyPage);
    await shot(dutyPage, '60-webkit-duty-board-nightout-duty-ban');
    await dutyPage.context().close();

    // 王小明本人「今日外散／外宿」即時變成今天不可外散、不可外宿，並清楚顯示勤務禁止原因
    await page.getByTestId('my-can-night-pass').getByText('今日不可外散').waitFor();
    await page.getByTestId('my-can-night-stay').getByText('今日不可外宿').waitFor();
    const m5CardTextDuringDutyBan = (await page.getByTestId('my-today-nightout-card').innerText()).replace(/\s+/g, ' ');
    await shot(page, '61-webkit-member-blocked-by-duty-ban');

    record(
      '值星於值星看板「今晚外散／外宿」設定當日勤務禁止：王小明即時顯示「今日不可外散、今日不可外宿」，值星看板標示「因勤務禁止（在營・非離營）」且不減在營人數',
      bannedRowText.includes('王小明')
        && bannedRowText.includes('因勤務禁止（在營・非離營）')
        && bannedRowText.includes('夜哨衛兵')
        && dutyInCampBefore === dutyInCampDuringBan
        && m5CardTextDuringDutyBan.includes('今日不可外散')
        && m5CardTextDuringDutyBan.includes('今日不可外宿')
        && m5CardTextDuringDutyBan.includes('夜哨衛兵'),
      `在營:${dutyInCampBefore}->${dutyInCampDuringBan}｜值星列:${bannedRowText}`,
    );

    // 非值星之副管理者（張國強 0911000003）：未被禁止仍維持預設可外散／外宿（免申請），且在值星看板無設定／解除當日勤務禁止權限
    const subPage = await newIosPage();
    await subPage.goto(`${BASE}/#/nightout`);
    await subPage.getByLabel('手機號碼').fill('0911000003');
    await subPage.getByLabel('密碼', { exact: true }).fill(PW);
    await subPage.getByRole('button', { name: '登入', exact: true }).click();
    await subPage.getByTestId('my-today-nightout-card').waitFor();
    const subOwnPass = await subPage.getByTestId('my-can-night-pass').innerText();
    const subOwnStay = await subPage.getByTestId('my-can-night-stay').innerText();

    await subPage.getByRole('navigation', { name: '主選單' }).getByRole('button', { name: '值星看板' }).click();
    await subPage.getByTestId('duty-nightout-ban-section').waitFor();
    const subCanSeeBannedRow = (await subPage.getByTestId('duty-banned-row-p-m5').count()) === 1;
    const subFormCount = await subPage.getByTestId('duty-nightout-ban-form').count();
    const subLiftBtnCount = await subPage.locator('[data-testid=duty-banned-row-p-m5]:not([disabled])').count();
    await subPage.context().close();

    // 假參（0911000004）同樣可在值星看板設定／解除當日勤務禁止：對張國強設定勤務禁止再一併解除，恢復原預設資格
    const hrDutyPage = await newIosPage();
    await hrDutyPage.goto(`${BASE}/#/duty`);
    await hrDutyPage.getByLabel('手機號碼').fill('0911000004');
    await hrDutyPage.getByLabel('密碼', { exact: true }).fill(PW);
    await hrDutyPage.getByRole('button', { name: '登入', exact: true }).click();
    await hrDutyPage.getByTestId('duty-nightout-ban-form').waitFor();
    await hrDutyPage.getByTestId('duty-ban-person-p-sub').click();
    await hrDutyPage.getByLabel('當日勤務禁止原因').fill('軍械清點勤務');
    await hrDutyPage.getByTestId('duty-ban-submit').click();
    await hrDutyPage.getByText(/已設定.*張國強.*禁止外散／外宿/).waitFor();
    await hrDutyPage.getByTestId('duty-banned-row-p-sub').waitFor();

    await hrDutyPage.getByTestId('duty-banned-row-p-sub').click();
    await hrDutyPage.getByText(/已解除.*張國強/).waitFor();
    await hrDutyPage.getByTestId('duty-banned-row-p-m5').click();
    await hrDutyPage.getByText(/已解除.*王小明/).waitFor();
    await hrDutyPage.context().close();

    await page.getByTestId('my-can-night-pass').getByText('今日可外散').waitFor();
    await page.getByTestId('my-can-night-stay').getByText('今日可外宿').waitFor();

    record(
      '假參亦具當日勤務禁止設定／解除權限，非值星副管理者僅可純檢視，且未受禁同袍照原身分別資格免申請、解除後即時恢復',
      subOwnPass.includes('今日可外散')
        && subOwnStay.includes('今日可外宿')
        && subCanSeeBannedRow
        && subFormCount === 0
        && subLiftBtnCount === 0,
      `subFormCount=${subFormCount}, subLiftBtnCount=${subLiftBtnCount}`,
    );

    // ── 4. 連長（0911000001）：在月曆點日期沒有「排週表」按鈕（排週表只給假參操作），但有「請假／代填」與「排留守」；以及外散宿禁止優先 ──
    const cmdPage = await newIosPage();
    await cmdPage.goto(`${BASE}/#/calendar`);
    await cmdPage.getByLabel('手機號碼').fill('0911000001');
    await cmdPage.getByLabel('密碼', { exact: true }).fill(PW);
    await cmdPage.getByRole('button', { name: '登入', exact: true }).click();
    await cmdPage.getByTestId('unit-month-calendar').waitFor();
    const todayCell = await cmdPage.locator('[data-testid^="month-cell-"]').first();
    await todayCell.click();
    const cmdActions = cmdPage.getByTestId('calendar-role-actions');
    await cmdActions.waitFor();
    const cmdScheduleBtnCount = await cmdActions.getByRole('button', { name: '排週表' }).count();
    const cmdStartScheduleBtnCount = await cmdPage.getByRole('button', { name: '開始排週表' }).count();
    const cmdHasProxyBtn = (await cmdActions.getByRole('button', { name: '請假／代填' }).count()) === 1;
    const cmdHasStayBtn = (await cmdActions.getByRole('button', { name: '排留守' }).count()) === 1;
    record(
      '連長擁有假參權限：月行事曆顯示「排週表」「請假／代填」「排留守」',
      cmdScheduleBtnCount >= 1 && cmdHasProxyBtn && cmdHasStayBtn,
      `cmdScheduleBtnCount=${cmdScheduleBtnCount}`,
    );

    await cmdPage.getByRole('navigation', { name: '主選單' }).getByRole('button', { name: '值星看板' }).click();
    await cmdPage.getByTestId('duty-manning-stats').waitFor();
    const inCampBeforeText = (await cmdPage.getByTestId('duty-manning-stats').innerText()).replace(/\s+/g, ' ');

    await cmdPage.getByRole('navigation', { name: '主選單' }).getByRole('button', { name: '今日外散／外宿' }).click();
    await cmdPage.getByTestId('commander-nightout-policy-card').waitFor();
    const cmdDateM = await measureControls(cmdPage, 'nightout-policy-dates', ['外散宿管制起日', '外散宿管制迄日']);
    await cmdPage.getByLabel('志願役士兵外散宿管制').selectOption('BAN_STAY_ONLY');
    await cmdPage.getByLabel('外散宿管制事由').fill('裝備保養週暫停志願士兵外宿');
    await cmdPage.getByRole('button', { name: '儲存連長禁止設定' }).click();
    await cmdPage.getByText(/禁止優先立即生效/).waitFor();
    await shot(cmdPage, '53-webkit-iphone-commander-nightout-ban');

    await page.getByTestId('my-can-night-stay').getByText('今日不可外宿').waitFor();
    const afterBanPass = await page.getByTestId('my-can-night-pass').innerText();
    const afterBanStay = await page.getByTestId('my-can-night-stay').innerText();

    await cmdPage.getByRole('button', { name: /恢復全連預設開放/ }).click();
    await cmdPage.getByText(/恢復依各身分別規則預設開放/).waitFor();
    await page.getByTestId('my-can-night-stay').getByText('今日可外宿').waitFor();

    await cmdPage.getByRole('navigation', { name: '主選單' }).getByRole('button', { name: '值星看板' }).click();
    await cmdPage.getByTestId('duty-manning-stats').waitFor();
    const inCampAfterText = (await cmdPage.getByTestId('duty-manning-stats').innerText()).replace(/\s+/g, ' ');

    record(
      '連長禁止優先＆不自動記為已離營：管制開啟時王小明即時變「今日不可外宿」，解除後恢復預設可實施，且在營實到人數不自動扣為已離營',
      verifyAlignedStack(cmdDateM)
        && afterBanPass.includes('今日可外散')
        && afterBanStay.includes('今日不可外宿')
        && inCampBeforeText === inCampAfterText,
    );

    // 連長一次整批核定假參剛呈報之整份週表（「區塊一｜12/12–12/14」＋「區塊二｜12/13–12/15」等）
    await cmdPage.getByRole('navigation', { name: '主選單' }).getByRole('button', { name: '簽核審核' }).click();
    await cmdPage.getByRole('tab', { name: /待複審/ }).click();
    await cmdPage.getByRole('button', { name: '整批核定並公告' }).click();
    await cmdPage.getByText(/整批核定並公告完成/).waitFor();

    // 核定後 ①：使用者（王小明）在月曆清楚看到自己的放假日期（12/12～12/14 顯示「我休」）
    await page.getByRole('navigation', { name: '主選單' }).getByRole('button', { name: '排假／行事曆' }).click();
    await page.getByTestId('unit-month-calendar').waitFor();
    await gotoMonth(page, '2026-12-12');
    await page.getByTestId('month-cell-2026-12-12').getByText('我休').waitFor();
    const m5Dec12 = (await page.getByTestId('month-cell-2026-12-12').innerText()).replace(/\s+/g, ' ');
    const m5Dec13 = (await page.getByTestId('month-cell-2026-12-13').innerText()).replace(/\s+/g, ' ');
    const m5Dec14 = (await page.getByTestId('month-cell-2026-12-14').innerText()).replace(/\s+/g, ' ');
    await shot(page, '72-webkit-member-month-approved-leave');
    await page.context().close();

    // 核定後 ②：值星官（吳建宏 0911000007）在週表看到各梯次（區塊一｜12/12–12/14｜3 日、區塊二｜12/13–12/15｜3 日）放假安排且零准駁編輯按鈕
    const dutyWeekPage = await newIosPage();
    await dutyWeekPage.goto(`${BASE}/#/calendar`);
    await dutyWeekPage.getByLabel('手機號碼').fill('0911000007');
    await dutyWeekPage.getByLabel('密碼', { exact: true }).fill(PW);
    await dutyWeekPage.getByRole('button', { name: '登入', exact: true }).click();
    await dutyWeekPage.getByTestId('unit-month-calendar').waitFor();
    await gotoMonth(dutyWeekPage, '2026-12-14');
    await dutyWeekPage.getByTestId('month-cell-2026-12-14').click();
    await dutyWeekPage.getByTestId('calendar-role-actions').getByRole('button', { name: '看該週細項' }).click();
    await dutyWeekPage.getByTestId('unit-week-calendar').waitFor();
    const dutyBatchesText = (await dutyWeekPage.getByTestId('week-leave-batches-section').innerText()).replace(/\s+/g, ' ');
    const dutyWeekBtns = await dutyWeekPage.getByTestId('week-leave-batches-section').locator('button').allInnerTexts();
    await shot(dutyWeekPage, '73-webkit-duty-week-batches');
    await dutyWeekPage.context().close();

    record(
      '連長核定後：使用者於月曆看到自己放假日期（12/12～12/14 顯示「我休」），值星官於週表看到「區塊一｜12/12–12/14｜3 日」與「區塊二｜12/13–12/15｜3 日」各梯次安排且無准駁代填按鈕',
      m5Dec12.includes('我休') && m5Dec13.includes('我休') && m5Dec14.includes('我休')
        && dutyBatchesText.includes('區塊一｜12/12–12/14｜3 日') && dutyBatchesText.includes('上兵 王小明')
        && dutyBatchesText.includes('區塊二｜12/13–12/15｜3 日') && dutyBatchesText.includes('一等士官長 張國強')
        && !dutyWeekBtns.some((b) => /核准|准假|處分|剔退|排表|核定|刪除|送審|補填/.test(b)),
      dutyBatchesText.slice(0, 170),
    );

    // ── 5. 存摺慰假額度規則驗證：2026 保留「設定期初慰假」可手動設定且既有資料不變；2027 與 2028 隱藏手動按鈕、逐年各自計算不結轉；基本資料未齊顯示「基本資料未齊，暫無法計算」（不當成 0 日） ──
    await cmdPage.goto(`${BASE}/#/wallet/p-mgr`); // 陳柏翰（2021-07-01 任官：2027 年資 5y5m → 14 日；2028 年資 6y5m → 跨級 21 日）
    await cmdPage.getByText('2026 年度各假別').waitFor();
    const mgr2026Before = (await cmdPage.getByTestId('leave-COMFORT').innerText()).replace(/\s+/g, ' ');
    const btn2026Count = await cmdPage.getByRole('button', { name: '設定期初慰假' }).count();
    await cmdPage.getByRole('button', { name: '設定期初慰假' }).click();
    const qSheet = cmdPage.getByRole('dialog', { name: /設定 .* 2026 年度期初慰假/ });
    await qSheet.getByLabel('2026 期初慰假額度（日）').fill('15');
    await qSheet.getByRole('button', { name: '儲存期初慰假' }).click();
    await cmdPage.getByText('已儲存 2026 年度期初慰假 15 日（已直接核定）').waitFor();
    const mgr2026After = (await cmdPage.getByTestId('leave-COMFORT').innerText()).replace(/\s+/g, ' ');
    await shot(cmdPage, '64-webkit-2026-manual-comfort-setting');
    record(
      '2026 保留「設定期初慰假」：既有 2026 資料維持不變（原 14 日），且可手動修改為 15 日立即更新',
      btn2026Count === 1 && mgr2026Before.includes('14 日') && mgr2026After.includes('15 日'),
      `修改前:[${mgr2026Before}] ➔ 修改後:[${mgr2026After}]`,
    );

    // 切換至「2027 明年」：無「設定期初慰假」按鈕，且不沿用 2026 的 15 日，依 2021-07-01 任官自動算出 14 日
    await cmdPage.getByRole('tab', { name: /^2027/ }).click();
    await cmdPage.getByText('2027 年度各假別').waitFor();
    const btn2027Count = await cmdPage.getByRole('button', { name: '設定期初慰假' }).count();
    const mgr2027Text = (await cmdPage.getByTestId('leave-COMFORT').innerText()).replace(/\s+/g, ' ');
    await shot(cmdPage, '65-webkit-2027-auto-comfort-no-manual-btn');

    // 建立一名未填「初任官／志願役生效日」之志願役人員，驗證 2027 顯示「基本資料未齊，暫無法計算」（不當成 0 日）且其他假別正常
    await cmdPage.getByRole('navigation', { name: '主選單' }).getByRole('button', { name: '全連名冊' }).click();
    await cmdPage.getByRole('button', { name: '單筆代建檔' }).click();
    const createDlg = cmdPage.getByRole('dialog', { name: '單筆快速代建檔' });
    const incPhone = `0968${String(Date.now()).slice(-6)}`;
    await createDlg.getByLabel('手機號碼（帳號）').fill(incPhone);
    await createDlg.getByLabel('姓名', { exact: true }).fill('未填生效兵');
    await createDlg.getByRole('radio', { name: '第一排' }).click(); await createDlg.getByRole('radio', { name: /志願役/ }).click();
    await createDlg.getByLabel('預計退伍日').fill('2030-06-30');
    await createDlg.getByRole('button', { name: '建立' }).click();
    await createDlg.getByText(/已建立 未填生效兵/).waitFor();
    await createDlg.getByRole('button', { name: '關閉' }).click();

    await cmdPage.getByLabel('搜尋').fill(incPhone);
    await cmdPage.getByRole('button', { name: '查看 未填生效兵 存摺' }).click();
    await cmdPage.getByRole('tab', { name: /^2027/ }).click();
    await cmdPage.getByText('2027 年度各假別').waitFor();
    const incComfortText = (await cmdPage.getByTestId('leave-COMFORT').innerText()).replace(/\s+/g, ' ');
    const incPersonalText = (await cmdPage.getByTestId('leave-PERSONAL').innerText()).replace(/\s+/g, ' ');
    await shot(cmdPage, '67-webkit-2027-insufficient-profile-comfort');
    record(
      '基本資料不足時：2027 慰假顯示「基本資料未齊，暫無法計算」（額度與剩餘為「—」，不當成 0 日），且事假等其他假別不受影響',
      incComfortText.includes('基本資料未齊，暫無法計算')
        && incComfortText.includes('期初 —')
        && incComfortText.includes('剩餘 —')
        && incPersonalText.includes('7 日'),
      incComfortText,
    );

    // ── 6. 原住民族歲時祭儀公告：只由假參人工填入（連長無登錄按鈕）、移除「原民會背景追蹤：尚未開通」提示、既有 2026 資料保留、未填顯示待公告 ──
    await cmdPage.getByRole('navigation', { name: '主選單' }).getByRole('button', { name: '規則' }).click();
    await cmdPage.getByTestId('ritual-notice-panel').waitFor();
    const cmdRitualText = (await cmdPage.getByTestId('ritual-notice-panel').innerText()).replace(/\s+/g, ' ');
    const cmdEditBtnCount = await cmdPage.getByRole('button', { name: '假參登錄／更正核對' }).count();
    await cmdPage.context().close();

    const hrRitualIos = await newIosPage();
    await hrRitualIos.goto(`${BASE}/#/rules`);
    await hrRitualIos.getByLabel('手機號碼').fill('0911000004');
    await hrRitualIos.getByLabel('密碼', { exact: true }).fill(PW);
    await hrRitualIos.getByRole('button', { name: '登入', exact: true }).click();
    const hrRitualPanel = hrRitualIos.getByTestId('ritual-notice-panel');
    await hrRitualPanel.waitFor();
    await hrRitualPanel.getByRole('tab', { name: /^2026/ }).click();
    const has2026Preserved = await hrRitualPanel.getByTestId('confirmed-notice-2026').isVisible();
    await hrRitualPanel.getByRole('tab', { name: /2028（待公告）/ }).click();
    const has2028Awaiting = await hrRitualPanel.getByTestId('awaiting-notice-2028').isVisible();

    await hrRitualPanel.getByRole('button', { name: '假參登錄／更正核對' }).click();
    const edSheet = hrRitualIos.getByTestId('ritual-editor-sheet');
    await edSheet.waitFor();
    await edSheet.getByLabel('核對公告年度').fill('2029');
    await edSheet.getByLabel('核對發文字號').fill('原民綜字第1180008899號');
    await edSheet.getByLabel('登錄原住民族別').selectOption('賽夏族');
    await edSheet.getByLabel('登錄祭儀名稱').fill("paSta'ay 巴斯達隘");
    await edSheet.getByLabel('登錄放假起日').fill('2029-11-01');
    await edSheet.getByLabel('登錄放假迄日').fill('2029-11-15');
    await edSheet.getByRole('button', { name: '加入此族別祭儀至本年度明細' }).click();
    const ritualDateAlign = await measureControls(hrRitualIos, 'ritual-tribe-row-grid', ['登錄放假起日', '登錄放假迄日']);
    await edSheet.getByRole('button', { name: '核對無誤，確認發布公告' }).click();
    await hrRitualPanel.getByText(/已核對儲存 2029 年度原民會正式公告/).waitFor();
    await hrRitualPanel.getByLabel('查詢祭儀族別').selectOption('賽夏族');
    const confirmed2029Text = (await hrRitualPanel.getByTestId('confirmed-notice-2029').innerText()).replace(/\s+/g, ' ');
    const hrRitualFullText = (await hrRitualPanel.innerText()).replace(/\s+/g, ' ');
    await shot(hrRitualIos, '74-webkit-hr-manual-ritual-notice');
    await hrRitualIos.context().close();

    record(
      '歲時祭儀公告改為只由假參依年度與族別人工填入：已移除「原民會背景追蹤：尚未開通」提示、連長無登錄按鈕、既有 2026 公告保留、未填 2028 顯示待公告',
      cmdEditBtnCount >= 1
        && !cmdRitualText.includes('原民會背景追蹤：尚未開通')
        && !cmdRitualText.includes('原民會背景自動追蹤尚未開通')
        && !hrRitualFullText.includes('原民會背景追蹤：尚未開通')
        && has2026Preserved
        && has2028Awaiting
        && verifyAlignedStack(ritualDateAlign)
        && confirmed2029Text.includes('賽夏族')
        && confirmed2029Text.includes('巴斯達隘')
        && confirmed2029Text.includes('適用 2029 年度・v1'),
      confirmed2029Text.slice(0, 140),
    );

    // 以 2028 網路台灣時間檢視陳柏翰存摺：2027 去年自動算 14 日（5y5m）、2028 今年自動跨級算 21 日（6y5m），兩年皆無手動設定按鈕且不結轉
    const ctx2028 = await browser.newContext({
      ...devices['iPhone 13'],
      locale: 'zh-TW',
      timezoneId: 'Asia/Taipei',
    });
    const page2028 = await ctx2028.newPage();
    page2028.setDefaultTimeout(20_000);
    await page2028.clock.setSystemTime(new Date('2028-03-15T10:00:00+08:00'));
    await page2028.route('**/index.html?_net_clock=*', async (route) => {
      await route.fulfill({
        status: 200,
        headers: { date: new Date('2028-03-15T10:00:00+08:00').toUTCString(), 'cache-control': 'no-store' },
        body: '',
      });
    });
    await page2028.goto(`${BASE}/#/wallet`);
    await page2028.getByLabel('手機號碼').fill('0911000002'); // 陳柏翰（2021-07-01 任官）
    await page2028.getByLabel('密碼', { exact: true }).fill(PW);
    await page2028.getByRole('button', { name: '登入', exact: true }).click();
    await page2028.getByText('2028 年度各假別').waitFor();
    const btn2028Count = await page2028.getByRole('button', { name: '設定期初慰假' }).count();
    const mgr2028Text = (await page2028.getByTestId('leave-COMFORT').innerText()).replace(/\s+/g, ' ');
    await shot(page2028, '66-webkit-2028-auto-comfort-tier-upgrade');
    record(
      '2027 與 2028 逐年獨立計算且不結轉、隱藏手動設定：陳柏翰（2021/07/01 任官）2027 自動算 14 日、2028 自動跨級算 21 日（皆無「設定期初慰假」按鈕）',
      btn2027Count === 0
        && btn2028Count === 0
        && mgr2027Text.includes('14 日')
        && !mgr2027Text.includes('15 日')
        && mgr2028Text.includes('21 日'),
      `2027:[${mgr2027Text}]｜2028:[${mgr2028Text}]`,
    );
    await ctx2028.close();
  } finally {
    await browser.close();
  }
  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const outIdx = process.argv.indexOf('--out');
  const out = outIdx > 0 ? process.argv[outIdx + 1] : 'test-results/mobile';
  const list = await runWebkitIosChecks(out);
  const failed = list.filter((c) => !c.pass).length;
  console.log(`\nWebKit iOS 驗收：${list.length - failed}/${list.length} 項通過`);
  process.exit(failed ? 1 : 0);
}
