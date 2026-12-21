import type { PreviewRow } from '../../utils/csvImportEngine';
import { Badge } from '../ui';

/** 預覽表：錯誤列與重複列排前面並標示列號與原因；正常列只顯示摘要與套用年度 */
export default function PreviewTable({ rows }: { rows: PreviewRow<unknown>[] }) {
  const problems = rows.filter((r) => r.status === 'ERROR' || r.status === 'DUPLICATE');
  const selfReg = rows.filter((r) => r.status === 'SELF_REGISTER');
  const okRows = rows.filter((r) => r.status === 'OK');
  const summary = (raw: Record<string, string>) => Object.values(raw).filter(Boolean).slice(0, 4).join('・');
  const resolvedYear = (val: unknown): number | null => {
    if (!val || typeof val !== 'object') return null;
    const v = val as { openingYear?: number; year?: number };
    return typeof v.openingYear === 'number' ? v.openingYear : typeof v.year === 'number' ? v.year : null;
  };
  return (
    <div className="space-y-2">
      {problems.length > 0 && (
        <ul className="max-h-80 space-y-1.5 overflow-y-auto" aria-label="問題列">
          {problems.slice(0, 200).map((r) => (
            <li key={r.line} className={`rounded-lg p-2 text-sm ${r.status === 'ERROR' ? 'bg-red-50' : 'bg-amber-50'}`}>
              <div className="flex items-center gap-2">
                <Badge tone={r.status === 'ERROR' ? 'red' : 'amber'}>第 {r.line} 列・{r.status === 'ERROR' ? '錯誤' : '重複'}</Badge>
                <span className="truncate text-xs text-stone-600">{summary(r.raw)}</span>
              </div>
              <div className="mt-0.5 text-xs text-stone-800">{r.errors.length ? r.errors.join('；') : r.duplicateOf}</div>
            </li>
          ))}
          {problems.length > 200 && <li className="text-xs text-stone-500">另有 {problems.length - 200} 列問題未顯示</li>}
        </ul>
      )}
      {selfReg.length > 0 && (
        <details className="rounded-lg bg-sky-50 p-2 text-sm" data-testid="self-register-rows">
          <summary className="tap flex cursor-pointer items-center">本人用邀請碼開通 {selfReg.length} 人（沒填手機，不匯入；點開檢視名單）</summary>
          <p className="mt-1 text-xs text-stone-600">把邀請碼發給這些弟兄：輸入姓名就會對到點名簿，姓名・階級・班組・性別自動帶入，其他資料本人自己補，送出後由連長核定。</p>
          <ul className="mt-1 space-y-0.5 text-xs text-stone-700">
            {selfReg.slice(0, 200).map((r) => <li key={r.line}>第 {r.line} 列：{summary(r.raw)}</li>)}
          </ul>
        </details>
      )}
      {okRows.length > 0 && (
        <details className="rounded-lg bg-stone-50 p-2 text-sm">
          <summary className="tap flex cursor-pointer items-center">可匯入 {okRows.length} 列（點開檢視前 50 列）</summary>
          <ul className="mt-1 space-y-0.5 text-xs text-stone-700">
            {okRows.slice(0, 50).map((r) => {
              const y = resolvedYear(r.value);
              return <li key={r.line}>第 {r.line} 列{y ? `（${y} 年）` : ''}：{summary(r.raw)}</li>;
            })}
          </ul>
        </details>
      )}
    </div>
  );
}
