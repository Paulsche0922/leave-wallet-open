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
