/**
 * 排組／班組固定順序（對齊點名簿 App 的組別）：所有名冊、人員格子、統計與報告依此排列。
 * 名單外的組別排在最後，彼此依字典順序。
 */
export const DEPARTMENT_ORDER = [
  '連部組', '支援組', '後勤班', '通信班',
  '第一排', '第一班', '第二班', '第三班', '第四班',
  '第二排', '第五班', '第六班', '第七班', '第八班',
  '勤務組',
] as const;

/** 舊資料常見寫法對照（如「連部」→ 連部組、「一排」「1排」→ 第一排；名稱以點名簿為準） */
const ALIAS: Record<string, string> = {
  連部: '連部組', 本部: '連部組', 支援: '支援組', 後勤: '後勤班', 通信: '通信班', 勤務: '勤務組',
  一排: '第一排', 第一排: '第一排', '1排': '第一排', 二排: '第二排', 第二排: '第二排', '2排': '第二排',
};

const DIGITS: Record<string, string> = { 1: '一', 2: '二', 3: '三', 4: '四', 5: '五', 6: '六', 7: '七', 8: '八', 9: '九' };

/**
 * 打錯字、簡寫自動改回正式組別：「弟四班」「笫4班」「四班」→ 固定名單中的四班。
 * 只在「剛好只有一個」相近組別時才改；分不出來或名單外的組別照原樣保留。
 */
export function correctDepartment(raw: string): string {
  const trimmed = (raw ?? '').trim();
  const s = trimmed.normalize('NFKC').replace(/\s+/g, '').replace(/[1-9]/g, (d) => DIGITS[d]);
  const list = DEPARTMENT_ORDER as readonly string[];
  if (ALIAS[s]) return ALIAS[s];
  if (list.includes(s)) return s;
  if (s.length < 2) return trimmed;
  const only = (hits: string[]) => (hits.length === 1 ? hits[0] : null);
  return only(list.filter((d) => d.endsWith(s) || s.endsWith(d)))
    ?? (s.length >= 3 ? only(list.filter((d) => d.length === s.length && [...d].filter((c, i) => c !== s[i]).length === 1)) : null)
    ?? trimmed;
}

export function departmentRank(dept: string): number {
  const d = (dept ?? '').trim();
  const name = ALIAS[d] ?? d;
  const i = (DEPARTMENT_ORDER as readonly string[]).indexOf(name);
  return i < 0 ? DEPARTMENT_ORDER.length : i;
}

/** 排組比較：先依固定順序，名單外的依字典順序 */
export function compareDepartment(a: string, b: string): number {
  return departmentRank(a) - departmentRank(b) || (a ?? '').localeCompare(b ?? '', 'zh-Hant');
}
