import { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { OpeningEntryRow } from '../../hooks/useOpeningEntryRows';
import { comfortEditable, type RemainingInput } from '../../utils/openingEntryEngine';
import type { LeaveType } from '../../types/models';
import OtherLeaveUsedList from './OtherLeaveUsedList';

export type EntryDraft = RemainingInput & { used: Partial<Record<LeaveType, number>> };
import { Button, Sheet } from '../ui';

type Key = keyof RemainingInput;
export const ENTRY_FIELDS: { key: Key; label: string; icon: string; tone: string; bg: string; hint: string }[] = [
  { key: 'comfort', label: '慰勞假', icon: '慰', tone: 'text-emerald-800', bg: 'bg-emerald-600', hint: '今年還剩幾天慰勞假' },
  { key: 'compensatory', label: '補假', icon: '補', tone: 'text-sky-800', bg: 'bg-sky-600', hint: '目前還剩幾天補假' },
  { key: 'honor', label: '榮譽假', icon: '榮', tone: 'text-amber-800', bg: 'bg-amber-600', hint: '目前還剩幾天榮譽假' },
  { key: 'advanceDebt', label: '欠預假', icon: '預', tone: 'text-orange-800', bg: 'bg-orange-600', hint: '目前欠部隊幾天預假（沒欠填 0）' },
];

const half = (n: number) => Math.max(0, Math.min(999, Math.round(n * 2) / 2));

/** ③ 照紙本假卡輸入「目前剩餘」：大字加減鈕＋可直接打數字（0.5 日為單位） */
export default function OpeningEntrySheet({ row, year, initial, onClose, onSave }: {
  row: OpeningEntryRow | null; year: number; initial: EntryDraft | null;
  onClose: () => void; onSave: (personId: string, v: EntryDraft) => void;
}) {
  const [draft, setDraft] = useState<EntryDraft | null>(null);
  const [text, setText] = useState<Record<Key, string>>({ comfort: '', compensatory: '', honor: '', advanceDebt: '' });
  useEffect(() => {
    if (!row) return;
    const v = initial ?? { ...row.now, used: {} };
    setDraft(v);
    setText({ comfort: String(v.comfort ?? 0), compensatory: String(v.compensatory), honor: String(v.honor), advanceDebt: String(v.advanceDebt) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row?.person.personId, initial]);
  const comfortOk = comfortEditable(year);
  const set = (k: Key, n: number) => {
    if (!draft) return;
    const v = half(n);
    setDraft({ ...draft, [k]: v });
    setText((t) => ({ ...t, [k]: String(v) }));
  };

  return (
    <Sheet open={row !== null && draft !== null} title={`③ 填 ${row?.name ?? ''} 的假數`} onClose={onClose}>
      {row && draft && (
        <div className="space-y-2.5" data-testid="opening-entry-sheet">
          <p className="rounded-xl bg-amber-50 p-2.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-200">
            照<b>紙本假卡上「目前還剩幾天」</b>填就好，系統會自動扣掉 App 裡已經請過的假，換算成 {year} 年期初。灰字是 App 現在顯示的數字。
          </p>
          {ENTRY_FIELDS.map((f) => {
            const readOnly = f.key === 'comfort' && !comfortOk;
            const cur = row.now[f.key] ?? 0;
            return (
              <div key={f.key} className="rounded-2xl bg-white p-2.5 ring-1 ring-stone-200">
                <div className="flex items-center gap-2.5">
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl text-xl font-black text-white ${f.bg}`}>{f.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className={`text-base font-black ${f.tone}`}>{f.label}</div>
                    <div className="text-[11px] text-stone-500">{readOnly ? `${year} 年起系統依年資自動計算（目前 ${cur} 日）` : `${f.hint}・App 目前 ${cur}`}</div>
                  </div>
                </div>
                {!readOnly && (
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <button type="button" aria-label={`${f.label}減 0.5`} onClick={() => set(f.key, (draft[f.key] ?? 0) - 0.5)} className="tap grid h-12 w-14 place-items-center rounded-xl bg-stone-100"><Minus size={22} /></button>
                    <input aria-label={`${f.label}剩餘天數`} inputMode="decimal" value={text[f.key]}
                      onChange={(e) => setText((t) => ({ ...t, [f.key]: e.target.value }))}
                      onBlur={() => { const n = Number(text[f.key]); set(f.key, Number.isFinite(n) ? n : 0); }}
                      className="h-12 w-24 rounded-xl text-center text-2xl font-black ring-2 ring-stone-300 focus:ring-brand-600" />
                    <span className="text-sm font-bold text-stone-500">日</span>
                    <button type="button" aria-label={`${f.label}加 0.5`} onClick={() => set(f.key, (draft[f.key] ?? 0) + 0.5)} className="tap grid h-12 w-14 place-items-center rounded-xl bg-brand-100 text-brand-800"><Plus size={22} /></button>
                  </div>
                )}
              </div>
            );
          })}
          <OtherLeaveUsedList row={row} value={draft.used} onChange={(t, n) => setDraft((d) => (d ? { ...d, used: { ...d.used, [t]: n } } : d))} />
          <Button className="w-full !min-h-[52px] !text-base" onClick={() => {
            const fin = { ...draft };
            (Object.keys(text) as Key[]).forEach((k) => { const n = Number(text[k]); if (Number.isFinite(n)) fin[k] = half(n); });
            onSave(row.person.personId, { ...fin, comfort: comfortOk ? fin.comfort : null });
          }}>填好了，放進送出清單</Button>
        </div>
      )}
    </Sheet>
  );
}
