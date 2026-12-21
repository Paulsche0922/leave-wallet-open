import type { RitualCeremonySpec, RitualYearNotice } from '../types/models';

/**
 * 原住民族委員會法定 17 族與官方公告來源常數
 * 依據：
 * 1. 原住民族委員會公告：https://www.cip.gov.tw/zh-tw/news/data-list/0991B05985DBFF77/C782A9E0C4FE437EDAFFA5ED88C834AE-info.html
 * 2. 原住民族委員會歲時祭儀專區：https://www.cip.gov.tw/zh-tw/news/data-list/0991B05985DBFF77/index.html
 * 3. 國軍軍官士官士兵休請假作業規定（第五點）：https://law.mnd.gov.tw/scp/Query4B.aspx?no=1A003714035
 */
export const CIP_RITUAL_ANNOUNCEMENT_URL =
  'https://www.cip.gov.tw/zh-tw/news/data-list/0991B05985DBFF77/C782A9E0C4FE437EDAFFA5ED88C834AE-info.html';
export const CIP_RITUAL_PORTAL_URL =
  'https://www.cip.gov.tw/zh-tw/news/data-list/0991B05985DBFF77/index.html';
export const MND_LEAVE_REGULATION_URL =
  'https://law.mnd.gov.tw/scp/Query4B.aspx?no=1A003714035';

export const INDIGENOUS_TRIBES = [
  '阿美族', '泰雅族', '排灣族', '布農族',
  '卑南族', '魯凱族', '鄒族', '賽夏族',
  '雅美族', '邵族', '噶瑪蘭族', '太魯閣族',
  '撒奇萊雅族', '賽德克族', '拉阿魯哇族', '卡那卡那富族',
  // 第 17 族：行政院 2026 年 7 月底核定（依《平埔原住民族群身分法》），8/13 起開放身分登記
  '西拉雅族',
] as const;

/**
 * 依《平埔原住民族群身分法》核定之族別：身分已核定，但歲時祭儀假依現行法規尚不能直接適用（原民會 2026/10 說明）。
 * 假參登錄含該族祭儀日期的正式公告後即自動開放，不必改程式。
 */
export const RITUAL_PENDING_TRIBES: readonly string[] = ['西拉雅族'];
export const ritualPendingText = (tribe: string) => `「${tribe}」身分已核定，但歲時祭儀假還沒開放：要等原民會正式公告${tribe}的祭儀日期，假參登錄後才能請`;

export type IndigenousTribe = (typeof INDIGENOUS_TRIBES)[number];
export const UNREGISTERED_TRIBE = '未註記族別' as const;
export type ProfileTribeValue = IndigenousTribe | typeof UNREGISTERED_TRIBE;

export const PROFILE_TRIBE_OPTIONS: readonly ProfileTribeValue[] = [
  ...INDIGENOUS_TRIBES,
  UNREGISTERED_TRIBE,
];

const TRIBE_ALIASES: Record<string, ProfileTribeValue> = {
  達悟族: '雅美族',
  達悟: '雅美族',
  '雅美族(達悟族)': '雅美族',
  '雅美(達悟)族': '雅美族',
  未申報族別: UNREGISTERED_TRIBE,
  無註記族別: UNREGISTERED_TRIBE,
  未註記: UNREGISTERED_TRIBE,
};

/** 正規化族別輸入（支援省去「族」字、「達悟族→雅美族」、原民會中英並列如「Pinuyumayan (卑南族)」「Cou 鄒 族」；無法唯一辨識時回傳 null） */
export function normalizeTribeName(raw: string | null | undefined, allowUnregistered = true): ProfileTribeValue | null {
  const s = (raw ?? '').trim().replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2');
  if (!s) return null;
  if ((INDIGENOUS_TRIBES as readonly string[]).includes(s)) return s as IndigenousTribe;
  if (s === UNREGISTERED_TRIBE) return allowUnregistered ? UNREGISTERED_TRIBE : null;
  if (TRIBE_ALIASES[s]) {
    const mapped = TRIBE_ALIASES[s];
    return mapped === UNREGISTERED_TRIBE && !allowUnregistered ? null : mapped;
  }
  const withSuffix = `${s}族`;
  if ((INDIGENOUS_TRIBES as readonly string[]).includes(withSuffix)) return withSuffix as IndigenousTribe;
  if (TRIBE_ALIASES[withSuffix]) return TRIBE_ALIASES[withSuffix];

  const matched = new Set<IndigenousTribe>();
  for (const t of INDIGENOUS_TRIBES) {
    if (s.includes(t)) matched.add(t);
  }
  if (s.includes('達悟族')) matched.add('雅美族');
  return matched.size === 1 ? [...matched][0] : null;
}

export function isOfficialTribe(raw: string | null | undefined): raw is IndigenousTribe {
  const n = normalizeTribeName(raw, false);
  return n !== null && n !== UNREGISTERED_TRIBE;
}

export const RITUAL_RELATION_LABELS = {
  SELF: '本人族別',
  PARENT: '父母族別',
  SPOUSE: '配偶族別',
} as const;

/**
 * 2026（民國 115）年度原民會已正式公告之 16 族歲時祭儀放假日期基準資料
 * 來源：115年7月9日 原民綜字第1150028707號公告（官網更新時間：2026/07/29 10:13:56）
 * ⚠️ 注意：絕不將本表自動順延至 2027、2028 或往後年度；未經公告確認之年度一律顯示「待公告」。
 * 跨年度祭儀（如卑南族年祭 2026-12-15～2027-01-05、鄒族播種祭 2026-12-28～2027-01-04、
 * 泰雅族播種祭 2026-12-20～2027-02-28、賽德克族年祭 2026-11-01～2027-03-31 等）依公告年度（2026）列計額度。
 */
const C2026: RitualCeremonySpec[] = [
  // 1. 阿美族 (amis)
  { id: '2026-amis-1', tribe: '阿美族', name: "mia'adis / misacepo' 捕魚祭（海祭）", startDate: '2026-03-01', endDate: '2026-06-30' },
  { id: '2026-amis-2', tribe: '阿美族', name: "malalikid / ilisin / kiluma'an 豐年祭（收穫祭）", startDate: '2026-07-01', endDate: '2026-10-06' },
  { id: '2026-amis-3', tribe: '阿美族', name: 'misaliliw 狩獵祭（捕鳥祭）', startDate: '2026-12-01', endDate: '2026-12-30' },
  { id: '2026-amis-4', tribe: '阿美族', name: "misarao' 平安祭（馬蘭阿美部落）", startDate: '2026-12-18', endDate: '2026-12-24' },
  // 2. 泰雅族 (atayal)
  { id: '2026-atayal-1', tribe: '泰雅族', name: 'smyatu 播種祭（年初區間）', startDate: '2026-01-01', endDate: '2026-02-28' },
  { id: '2026-atayal-2', tribe: '泰雅族', name: 'ryax smqas hnuway utux kayal / pslkawtas 感恩祭（祖靈祭）', startDate: '2026-07-01', endDate: '2026-08-31' },
  { id: '2026-atayal-3', tribe: '泰雅族', name: 'smyatu 播種祭（跨年度祭期）', startDate: '2026-12-20', endDate: '2027-02-28', isCrossYear: true },
  // 3. 排灣族 (paiwan)
  { id: '2026-paiwan-1', tribe: '排灣族', name: 'masalut / masuvaqu 收穫祭（年祭）', startDate: '2026-07-01', endDate: '2026-10-31' },
  { id: '2026-paiwan-2', tribe: '排灣族', name: 'Maljeveq 祖靈祭（人神盟約祭／五年祭）', startDate: '2026-09-01', endDate: '2026-10-31' },
  // 4. 布農族 (Bunun)
  { id: '2026-bunun-1', tribe: '布農族', name: 'Malahtangia / malahodaigian 射耳祭', startDate: '2026-03-01', endDate: '2026-05-31' },
  { id: '2026-bunun-2', tribe: '布農族', name: 'Mintuhtuh / Masihaulus 嬰兒祭', startDate: '2026-06-01', endDate: '2026-06-30' },
  { id: '2026-bunun-3', tribe: '布農族', name: 'Cinsan / Kamaduh 收穫祭', startDate: '2026-07-01', endDate: '2026-07-31' },
  { id: '2026-bunun-4', tribe: '布農族', name: 'Andaza / Mulading 進倉祭', startDate: '2026-08-01', endDate: '2026-08-31' },
  { id: '2026-bunun-5', tribe: '布農族', name: 'Kahuma 開墾祭／Minhamisan 新年祭', startDate: '2026-10-01', endDate: '2026-11-30' },
  { id: '2026-bunun-6', tribe: '布農族', name: 'Minpinang 播種祭', startDate: '2026-12-01', endDate: '2026-12-31' },
  // 5. 卑南族 (Pinuyumayan)
  { id: '2026-puyuma-1', tribe: '卑南族', name: "'amiyan 年祭（年初區間）", startDate: '2026-01-01', endDate: '2026-01-05' },
  { id: '2026-puyuma-2', tribe: '卑南族', name: 'Mugamut 婦女除草完工祭（慶）', startDate: '2026-03-05', endDate: '2026-03-15' },
  { id: '2026-puyuma-3', tribe: '卑南族', name: "kavarasa'an / Kemaderunan / Katupaydiyan 小米收穫祭", startDate: '2026-07-01', endDate: '2026-07-30' },
  { id: '2026-puyuma-4', tribe: '卑南族', name: 'mulaliyaban 海祭（小米感恩祭・南王部落）', startDate: '2026-07-10', endDate: '2026-07-20' },
  { id: '2026-puyuma-5', tribe: '卑南族', name: "'amiyan 年祭（跨年度祭期）", startDate: '2026-12-15', endDate: '2027-01-05', isCrossYear: true },
  // 6. 魯凱族 (Rukai)
  { id: '2026-rukai-1', tribe: '魯凱族', name: 'Titiudale 祈雨祭／Maisahoro 小米除草祭', startDate: '2026-04-01', endDate: '2026-04-30' },
  { id: '2026-rukai-2', tribe: '魯凱族', name: 'kalabecengane 小米歲時祭儀／tabesengane 黑米祭', startDate: '2026-07-01', endDate: '2026-08-31' },
  { id: '2026-rukai-3', tribe: '魯凱族', name: "ta'avalra 勇士祭（茂林區萬山部落）", startDate: '2026-10-01', endDate: '2026-10-31' },
  { id: '2026-rukai-4', tribe: '魯凱族', name: 'Tapakabrawane 豐年祭典（茂林區多納部落）', startDate: '2026-11-01', endDate: '2026-11-30' },
  // 7. 鄒族 (Cou)
  { id: '2026-cou-1', tribe: '鄒族', name: 'miapo 播種祭（年初區間）', startDate: '2026-01-01', endDate: '2026-01-04' },
  { id: '2026-cou-2', tribe: '鄒族', name: 'mayasvi 戰祭', startDate: '2026-02-01', endDate: '2026-08-31' },
  { id: '2026-cou-3', tribe: '鄒族', name: 'homeyaya 小米收穫祭', startDate: '2026-07-01', endDate: '2026-08-31' },
  { id: '2026-cou-4', tribe: '鄒族', name: 'miapo 播種祭（跨年度祭期）', startDate: '2026-12-28', endDate: '2027-01-04', isCrossYear: true },
  // 8. 賽夏族 (SaiSiyat)
  { id: '2026-saisiyat-1', tribe: '賽夏族', name: "a'owaz 祈天祭", startDate: '2026-04-01', endDate: '2026-04-30' },
  { id: '2026-saisiyat-2', tribe: '賽夏族', name: "paSta'ay 巴斯達隘（矮靈祭）", startDate: '2026-11-01', endDate: '2026-12-15' },
  // 9. 雅美族 (Yami)
  { id: '2026-yami-1', tribe: '雅美族', name: 'Meyvanwa / Mamoka / Panoyotoyon 飛魚季', startDate: '2026-02-01', endDate: '2026-06-30' },
  { id: '2026-yami-2', tribe: '雅美族', name: 'Meypyapyavehan / Meypiyavean 收穫祭', startDate: '2026-05-01', endDate: '2026-06-30' },
  { id: '2026-yami-3', tribe: '雅美族', name: 'Meypazos 祖靈祭', startDate: '2026-10-01', endDate: '2026-12-31' },
  // 10. 邵族 (Thau — 原民會公告為農曆，此處同時記載農曆依據與 2026 對應國曆實際日期)
  { id: '2026-thau-1', tribe: '邵族', name: 'Pudaqu 播種祭（含播種後祭、鞦韆祭｜農曆3/1～3/15）', startDate: '2026-04-17', endDate: '2026-05-01', lunarSpec: { startMonth: 3, startDay: 1, endMonth: 3, endDay: 15 } },
  { id: '2026-thau-2', tribe: '邵族', name: 'Matansuun 狩獵前祭（農曆7/1）', startDate: '2026-08-13', endDate: '2026-08-13', lunarSpec: { startMonth: 7, startDay: 1, endMonth: 7, endDay: 1 } },
  { id: '2026-thau-3', tribe: '邵族', name: 'Matansuun pintuza 狩獵後祭（含白鰻祭｜農曆7/3）', startDate: '2026-08-15', endDate: '2026-08-15', lunarSpec: { startMonth: 7, startDay: 3, endMonth: 7, endDay: 3 } },
  { id: '2026-thau-4', tribe: '邵族', name: "Tungkariri Lus'an 祖靈祭（農曆8/1～8/30）", startDate: '2026-09-11', endDate: '2026-10-09', lunarSpec: { startMonth: 8, startDay: 1, endMonth: 8, endDay: 30 } },
  // 11. 噶瑪蘭族 (kevalan)
  { id: '2026-kavalan-1', tribe: '噶瑪蘭族', name: 'Laligi / sepaw tu lazing 海祭（新社、立德部落）', startDate: '2026-03-01', endDate: '2026-04-30' },
  { id: '2026-kavalan-2', tribe: '噶瑪蘭族', name: 'Laligi / sepaw tu lazing 海祭（樟原、大峰峰部落）', startDate: '2026-07-01', endDate: '2026-08-31' },
  { id: '2026-kavalan-3', tribe: '噶瑪蘭族', name: 'qataban / gataban 豐年祭', startDate: '2026-07-10', endDate: '2026-08-31' },
  // 12. 太魯閣族 (Truku)
  { id: '2026-truku-1', tribe: '太魯閣族', name: 'Mgay Bari 感恩祭', startDate: '2026-09-01', endDate: '2026-10-31' },
  // 13. 撒奇萊雅族 (sakizaya)
  { id: '2026-sakizaya-1', tribe: '撒奇萊雅族', name: 'mitiway a lisin 播種祭（農曆2/1～3/30）', startDate: '2026-03-19', endDate: '2026-05-16', lunarSpec: { startMonth: 2, startDay: 1, endMonth: 3, endDay: 30 } },
  { id: '2026-sakizaya-2', tribe: '撒奇萊雅族', name: "mila'dis 海神祭（農曆2/1～6/30）", startDate: '2026-03-19', endDate: '2026-08-12', lunarSpec: { startMonth: 2, startDay: 1, endMonth: 6, endDay: 30 } },
  { id: '2026-sakizaya-3', tribe: '撒奇萊雅族', name: 'malalikid / ilisin / kailisinan 豐年祭', startDate: '2026-08-01', endDate: '2026-09-30' },
  { id: '2026-sakizaya-4', tribe: '撒奇萊雅族', name: 'Palamal / palamalan a lisin 火神祭（火神祭典）', startDate: '2026-10-01', endDate: '2026-10-15' },
  // 14. 賽德克族 (Sediq)
  { id: '2026-sediq-1', tribe: '賽德克族', name: 'Smratuc 年祭（年初區間）', startDate: '2026-01-01', endDate: '2026-03-31' },
  { id: '2026-sediq-2', tribe: '賽德克族', name: 'Mqaras ktiyan / Smesung Kmetuy 收穫節（年初區間）', startDate: '2026-01-01', endDate: '2026-01-05' },
  { id: '2026-sediq-3', tribe: '賽德克族', name: 'Smratuc 年祭（跨年度祭期）', startDate: '2026-11-01', endDate: '2027-03-31', isCrossYear: true },
  { id: '2026-sediq-4', tribe: '賽德克族', name: 'Mqaras ktiyan / Smesung Kmetuy 收穫節（跨年度祭期）', startDate: '2026-12-20', endDate: '2027-01-05', isCrossYear: true },
  // 15. 拉阿魯哇族 (Hla'alua)
  { id: '2026-hlaalua-1', tribe: '拉阿魯哇族', name: 'Miatungusu 聖貝祭', startDate: '2026-02-20', endDate: '2026-03-31' },
  { id: '2026-hlaalua-2', tribe: '拉阿魯哇族', name: 'Apikaunga 進倉祭', startDate: '2026-11-01', endDate: '2026-11-30' },
  // 16. 卡那卡那富族 (kanakanavu)
  { id: '2026-kanakanavu-1', tribe: '卡那卡那富族', name: 'pasiakarai 河祭', startDate: '2026-03-01', endDate: '2026-03-31' },
  { id: '2026-kanakanavu-2', tribe: '卡那卡那富族', name: 'mikongu 米貢祭', startDate: '2026-10-01', endDate: '2026-10-31' },
];

export const BUILTIN_CONFIRMED_2026_NOTICE: RitualYearNotice = {
  applicableYear: 2026,
  status: 'CONFIRMED',
  title: '公告原住民族歲時祭儀放假日期（民國115年度）',
  docNumber: '原民綜字第1150028707號',
  sourceName: '原住民族委員會－歲時祭儀專區',
  sourceUrl: CIP_RITUAL_ANNOUNCEMENT_URL,
  portalUrl: CIP_RITUAL_PORTAL_URL,
  publishedDate: '2026-07-09',
  sourceUpdatedAt: '2026-07-29T10:13:56+08:00',
  syncedAt: '2026-07-29T10:13:56+08:00',
  confirmedAt: '2026-07-29T10:13:56+08:00',
  confirmedBy: 'system-verified',
  includeAdjacentWorkday: true,
  isAmendment: false,
  amendmentNote: '',
  version: 1,
  ceremonies: C2026,
};
