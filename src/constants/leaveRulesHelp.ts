import type { LeaveType, RuleCategory } from '../types/models';

/**
 * 規則登錄表：把「適用法規」「單位規則」「待確認規則」分開。
 * - STATUTE：SPEC 引用之國軍請假母法條目（條文仍建議人事單位逐條核對原文）。
 * - UNIT_RULE：SPEC 明確定義的連隊內部規則。
 * - PENDING：SPEC 未給完整定義或需外部資料（年資表、假日清單、補助金額…）。
 * 引擎只會把 confirmed === true 的規則套用到「正式扣假／額度」；
 * 未確認規則只能產生標示「試算」的參考數字。
 */
export interface LeaveRule {
  id: string;
  category: RuleCategory;
  title: string;
  detail: string;
  source: string;
  /** 規則是否會影響正式扣假或額度 */
  affectsFormalDeduction: boolean;
  defaultConfirmed: boolean;
}

export const LEAVE_RULES: LeaveRule[] = [
  // ── 適用法規（SPEC §5.2 所引 F0030017）──
  { id: 'STATUTE_PERSONAL_QUOTA', category: 'STATUTE', title: '事假年度額度 7 日', detail: '含家庭照顧假 7 日併計；年底歸零。', source: 'SPEC §5.2（F0030017）', affectsFormalDeduction: true, defaultConfirmed: true },
  {
    id: 'STATUTE_INDIGENOUS_QUOTA',
    category: 'STATUTE',
    title: '原住民族歲時祭儀假每年 3 日（可擇本人、父母或配偶族別；跨年依公告年度）',
    detail: '本人具已核定原住民身分者，得於本人、父母或配偶所屬民族之原民會公告歲時祭儀放假日期（含前後一日之工作日）中擇 3 日放假，應備戶籍謄本或戶口名簿；歲時祭儀屬跨年度者，額度歸屬依公告年度為準，年底歸零。',
    source: '國軍軍官士官士兵休請假作業規定 第五點（law.mnd.gov.tw 1A003714035）＆原民會公告',
    affectsFormalDeduction: true,
    defaultConfirmed: true,
  },
  { id: 'STATUTE_EVENT_QUOTAS', category: 'STATUTE', title: '婚 14／喪 15・10・5／產 72／產檢 8／陪產 14 日', detail: '依事件期限跨年保留。', source: 'SPEC §5.2（F0030017）', affectsFormalDeduction: true, defaultConfirmed: true },
  { id: 'STATUTE_YEAR_END_CLASSES', category: 'STATUTE', title: '跨年三分類', detail: '慰假／事病假／祭儀假歸零；補假／榮譽假／預假保留；婚喪產依期限。', source: 'SPEC §5.2', affectsFormalDeduction: true, defaultConfirmed: true },
  // ── 單位規則（SPEC 明確定義）──
  { id: 'UNIT_UNAPPROVED_FALLBACK', category: 'UNIT_RULE', title: '未核定保底', detail: '連長核定前一律按住駐地縣市、非原住民、無外宿資格、慰假與攜入額度 0 日。', source: 'SPEC §3.2', affectsFormalDeduction: true, defaultConfirmed: true },
  { id: 'UNIT_DISCHARGE_WARNING', category: 'UNIT_RULE', title: '退伍欠假還假警告', detail: '欠預假或未執行禁足，且距退伍 ≤ 60 日或剩餘紅字假日 ≤ 欠假＋禁足＋2 日時亮紅燈並鎖預假。', source: 'SPEC §3.3', affectsFormalDeduction: false, defaultConfirmed: true },
  { id: 'UNIT_PUNISHMENT_THREE_TIER', category: 'UNIT_RULE', title: '連長三級處分', detail: '禁足（計日）、取消提早假（計次，首日 08:00 放）、禁止外散宿（區間）。僅連長下達／解除，必填事由。', source: 'SPEC §5.1', affectsFormalDeduction: false, defaultConfirmed: true },
  { id: 'UNIT_PUNISHMENT_HALF_DAY_OFFSET', category: 'UNIT_RULE', title: '扣 0.5 日恢復提早假／外散宿', detail: '補假、慰假、榮譽假免事由；預假或其他假必填事由（Phase 3 實作扣假）。', source: 'SPEC §5.1', affectsFormalDeduction: true, defaultConfirmed: true },
  { id: 'UNIT_RESIDENCE_TIMES', category: 'UNIT_RULE', title: '三級居住地離收假時段', detail: '駐地縣市 16:00～07:30；鄰近縣市 15:00～09:00；其他縣市 12:00～12:00。收假多請 0.5 日：07:30、09:00 收假改中午 12:00，其他縣市改 16:00；放假多請 0.5 日：前一日 16:00、15:00 放改前一日 12:00，其他縣市改前一日 08:00。起假時間依身分別（經連長核定後套用）：義務役一律前一日 16:00 放（不管住哪裡）；志願役僅外散身分別住駐地縣市 15:00 放；志願役外宿身分別住駐地縣市 16:00 放；收假照居住地；未核定者照駐地縣市保底 16:00。續假（選收假當天）直接接在上一筆收假時間。', source: 'SPEC §5.3', affectsFormalDeduction: true, defaultConfirmed: true },
  // ── 待確認（不得直接套用正式扣假）──
  { id: 'PENDING_COMFORT_SENIORITY_TABLE', category: 'PENDING', title: '慰勞假年資級距表與 365 天在職月折算', detail: 'SPEC 未附年資對照表與折算公式；期初慰假額度暫由人工填報、連長核定。', source: 'SPEC §5.2（CKPage）', affectsFormalDeduction: true, defaultConfirmed: false },
  { id: 'PENDING_TRAVEL_CARD_SUBSIDY', category: 'PENDING', title: '補助費金額', detail: '金額與計算基準待人事單位提供。', source: 'SPEC §1、§4.2', affectsFormalDeduction: false, defaultConfirmed: false },
  { id: 'PENDING_DISCHARGE_PRORATION', category: 'UNIT_RULE', title: '年中退伍慰假不折算', detail: '已確認：退伍當年慰假可休滿全年核定日數，不按在職月數比例折算，須於退伍生效前休完。', source: 'SPEC §3.3（使用者確認）', affectsFormalDeduction: true, defaultConfirmed: true },
  { id: 'PENDING_NATIONAL_HOLIDAYS', category: 'PENDING', title: '國定假日清單', detail: '各年度國定假日需依官方公告匯入；未確認前紅字假日只計週六日。', source: '官方行事曆（待匯入）', affectsFormalDeduction: true, defaultConfirmed: false },
  { id: 'PENDING_SICK_QUOTA', category: 'PENDING', title: '病假年度上限', detail: 'SPEC 範例資料為 180 日，條文依據待核對；未確認前不顯示剩餘額度。', source: 'SPEC §6.2 範例', affectsFormalDeduction: true, defaultConfirmed: false },
  { id: 'PENDING_MENTAL_HEALTH_QUOTA', category: 'PENDING', title: '身心調適假 3 日與事假併計方式', detail: '是否併入事假 7 日待核對 116 年修正條文。', source: 'SPEC §5.2', affectsFormalDeduction: true, defaultConfirmed: false },
];

/** 規則確認狀態；另含 QUOTA_<假別> 的後台額度日數（數字） */
export type RuleStatusMap = Record<string, boolean | number>;

/**
 * 依人事總處規定、要由連長在後台設定額度才出現在存摺的假別。
 * 沒設定前存摺只在「已經用過」時列出已用日數，不顯示剩餘。
 * mergeIntoPersonal：用了就一起扣事假 7 日。
 */
export interface QuotaConfigurableType { type: LeaveType; hint: string; suggested: number | null; mergeIntoPersonal?: boolean }
export const QUOTA_CONFIGURABLE_TYPES: QuotaConfigurableType[] = [
  { type: 'SICK', hint: '每年', suggested: 28 },
  { type: 'MENTAL_HEALTH', hint: '每年；用了一起扣事假 7 日', suggested: 3, mergeIntoPersonal: true },
  { type: 'MENSTRUAL', hint: '每年', suggested: null },
  { type: 'MARRIAGE', hint: '每次事件', suggested: 14 },
  { type: 'BEREAVEMENT', hint: '每次事件（依親等 15／10／5）', suggested: 15 },
  { type: 'MATERNITY', hint: '每次事件', suggested: null },
  { type: 'PRENATAL', hint: '每次事件', suggested: null },
  { type: 'PATERNITY', hint: '每次事件', suggested: null },
];
export const quotaKey = (t: LeaveType) => `QUOTA_${t}`;
/** 個別年度額度（QUOTA_<假別>_<年>）：0 表示該年度停用；沒有這筆就沿用預設 */
export const quotaYearKey = (t: LeaveType, year: number) => `QUOTA_${t}_${year}`;
const YEAR_QUOTA_RE = /^QUOTA_[A-Z_]+_\d{4}$/;

/** 後台設定的假別額度（日）；給年度時先看該年度個別設定，沒有才用預設；沒設定回 null */
export function quotaDaysOf(rules: RuleStatusMap | undefined, t: LeaveType, year?: number): number | null {
  if (year !== undefined) {
    const yv = rules?.[quotaYearKey(t, year)];
    if (typeof yv === 'number') return yv > 0 ? yv : null;
  }
  const v = rules?.[quotaKey(t)];
  return typeof v === 'number' && v > 0 ? v : null;
}

/** 該年度是否有個別設定（含停用） */
export const hasYearQuota = (rules: RuleStatusMap | undefined, t: LeaveType, year: number) => typeof rules?.[quotaYearKey(t, year)] === 'number';

/** 由 lw_rule_status 文件組出規則表：一般規則存 confirmed；QUOTA_* 存啟用時的日數 */
export function ruleMapFromDocs(docs: readonly { id: string; data: () => Record<string, unknown> }[]): RuleStatusMap {
  const out: RuleStatusMap = {};
  for (const d of docs) {
    const v = d.data();
    if (YEAR_QUOTA_RE.test(d.id)) out[d.id] = v.confirmed === true && typeof v.days === 'number' ? v.days : 0;
    else if (d.id.startsWith('QUOTA_')) { if (v.confirmed === true && typeof v.days === 'number') out[d.id] = v.days; }
    else out[d.id] = v.confirmed === true;
  }
  return out;
}

export function defaultRuleStatus(): RuleStatusMap {
  return Object.fromEntries(LEAVE_RULES.map((r) => [r.id, r.defaultConfirmed]));
}

/** 規則是否可套用於正式扣假／額度 */
export function isRuleConfirmed(id: string, overrides: RuleStatusMap = {}): boolean {
  const rule = LEAVE_RULES.find((r) => r.id === id);
  if (!rule) return false;
  const v = overrides[id];
  return typeof v === 'boolean' ? v : rule.defaultConfirmed;
}

export const RULE_CATEGORY_LABELS: Record<RuleCategory, string> = {
  STATUTE: '適用法規',
  UNIT_RULE: '單位規則',
  PENDING: '待確認規則（不套用正式扣假）',
};
