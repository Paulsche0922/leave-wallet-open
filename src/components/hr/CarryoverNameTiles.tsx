import { useMemo, useState } from 'react';
import { CheckCircle2, Clock3, Minus, Pencil, Plus, UserCheck, XCircle } from 'lucide-react';
import type { CarryIn } from '../../types/models';
import type { CarrySuggestion } from '../../hooks/useCarryoverSuggestions';
import { isZeroCarry } from '../../utils/carryoverSuggest';
import { Button, Sheet } from '../ui';

const FIELDS: { key: keyof CarryIn; label: string; tone: string }[] = [
  { key: 'compensatory', label: '補假', tone: 'text-emerald-700' },
  { key: 'honor', label: '榮譽', tone: 'text-violet-700' },
  { key: 'advanceDebt', label: '欠預假', tone: 'text-rose-700' },
];

const STATE_META = {
  CONFIRMED: { label: '已結轉', cls: 'bg-emerald-50 ring-emerald-300 text-emerald-900', icon: <CheckCircle2 size={14} /> },
  PROPOSED: { label: '待連長確認', cls: 'bg-amber-50 ring-amber-300 text-amber-900', icon: <Clock3 size={14} /> },
  REJECTED: { label: '已退回', cls: 'bg-stone-100 ring-stone-300 text-stone-600', icon: <XCircle size={14} /> },
  READY: { label: '可結轉', cls: 'bg-white ring-stone-300 text-stone-900', icon: <UserCheck size={14} /> },
} as const;

export interface CarryoverNameTilesProps {
  items: readonly CarrySuggestion[];
  selected: ReadonlySet<string>;
  overrides: ReadonlyMap<string, CarryIn>;
  onToggle: (personId: string) => void;
  onSetMany: (ids: readonly string[], on: boolean) => void;
  onOverride: (personId: string, value: CarryIn | null) => void;
}

/** 依排組排列的人名圖示：點一下勾選／取消；鉛筆可調整試算數字 */
export default function CarryoverNameTiles({ items, selected, overrides, onToggle, onSetMany, onOverride }: CarryoverNameTilesProps) {
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState<CarryIn | null>(null);
  const groups = useMemo(() => {
    const m = new Map<string, CarrySuggestion[]>();
    for (const it of items) m.set(it.department, [...(m.get(it.department) ?? []), it]);
    return [...m.entries()];
  }, [items]);
  const editing = items.find((i) => i.person.personId === editId) ?? null;
  const valueOf = (it: CarrySuggestion) => overrides.get(it.person.personId) ?? it.suggested;
  const step = (k: keyof CarryIn, d: number) => draft && setDraft({ ...draft, [k]: Math.max(0, Math.round((draft[k] + d) * 2) / 2) });

  return (
    <div className="space-y-3" data-testid="carry-name-tiles">
      {(() => {
        const all = items.filter((i) => i.state === 'READY' || i.state === 'PROPOSED').map((i) => i.person.personId);
        if (all.length === 0) return null;
        const allOn = all.every((id) => selected.has(id));
        return (
          <button type="button" onClick={() => onSetMany(all, !allOn)} data-testid="carry-select-all"
            className={`tap flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl text-base font-black ring-2 ${allOn ? 'bg-white text-stone-800 ring-stone-300' : 'bg-brand-700 text-white ring-brand-800'}`}>
            {allOn ? `☐ 全部取消（已選 ${selected.size} 人）` : `☑ 一鍵全部選取（可結轉 ${all.length} 人）`}
          </button>
        );
      })()}
      {groups.map(([dept, list]) => {
        const selectable = list.filter((i) => i.state === 'READY' || i.state === 'PROPOSED').map((i) => i.person.personId);
        const allOn = selectable.length > 0 && selectable.every((id) => selected.has(id));
        return (
          <section key={dept} className="space-y-1.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-stone-800">{dept}（{list.length} 人）</h3>
              {selectable.length > 0 && (
                <button type="button" onClick={() => onSetMany(selectable, !allOn)} className="tap rounded-xl px-2 text-xs font-bold text-brand-700">
                  {allOn ? '本組全不選' : '本組全選'}
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {list.map((it) => {
                const id = it.person.personId;
                const locked = it.state === 'CONFIRMED' || it.state === 'REJECTED';
                const on = selected.has(id);
                const meta = STATE_META[it.state];
                const v = locked && it.existing ? it.existing.proposed : valueOf(it);
                return (
                  <div key={id} data-testid={`carry-tile-${id}`}
                    className={`relative rounded-2xl p-2.5 ring-2 ${on ? 'bg-brand-700 text-white ring-brand-800' : meta.cls}`}>
                    <button type="button" disabled={locked} onClick={() => onToggle(id)} aria-pressed={on}
                      className="block min-h-[64px] w-full pr-8 text-left disabled:cursor-default">
                      <span className="block truncate text-sm font-black">{it.name}</span>
                      <span className={`mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold ${on ? 'text-white/90' : ''}`}>
                        {meta.icon}{on ? '已勾選' : meta.label}{overrides.has(id) && !locked ? '・已調整' : ''}
                      </span>
                      <span className="mt-1 flex flex-wrap gap-x-2 text-[11px] font-bold">
                        {isZeroCarry(v) ? <span className={on ? 'text-white/80' : 'text-stone-500'}>都 0（不用帶）</span>
                          : FIELDS.filter((f) => v[f.key] > 0).map((f) => (
                            <span key={f.key} className={on ? 'text-white' : f.tone}>{f.label} {v[f.key]}</span>
                          ))}
                      </span>
                    </button>
                    {!locked && (
                      <button type="button" aria-label={`調整 ${it.name}`} onClick={() => { setEditId(id); setDraft(valueOf(it)); }}
                        className={`absolute right-1.5 top-1.5 grid h-9 w-9 place-items-center rounded-xl ${on ? 'bg-white/20 text-white' : 'bg-stone-100 text-stone-700'}`}>
                        <Pencil size={15} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      <Sheet open={editing !== null && draft !== null} title={`調整結轉：${editing?.name ?? ''}`} onClose={() => setEditId(null)}>
        {editing && draft && (
          <div className="space-y-3">
            <p className="text-xs text-stone-600">系統試算：補假 {editing.suggested.compensatory}・榮譽假 {editing.suggested.honor}・欠預假 {editing.suggested.advanceDebt}。紙本假卡不同時再調整。</p>
            {FIELDS.map((f) => (
              <div key={f.key} className="flex items-center justify-between rounded-xl bg-white p-2.5 ring-1 ring-stone-200">
                <span className={`font-black ${f.tone}`}>{f.label}</span>
                <span className="flex items-center gap-2">
                  <button type="button" aria-label={`${f.label}減 0.5`} onClick={() => step(f.key, -0.5)} className="tap grid w-11 place-items-center rounded-xl bg-stone-100"><Minus size={18} /></button>
                  <span className="w-12 text-center text-lg font-black">{draft[f.key]}</span>
                  <button type="button" aria-label={`${f.label}加 0.5`} onClick={() => step(f.key, 0.5)} className="tap grid w-11 place-items-center rounded-xl bg-brand-100 text-brand-800"><Plus size={18} /></button>
                </span>
              </div>
            ))}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => { onOverride(editing.person.personId, null); setEditId(null); }}>恢復系統試算</Button>
              <Button onClick={() => { onOverride(editing.person.personId, draft); if (!selected.has(editing.person.personId)) onToggle(editing.person.personId); setEditId(null); }}>套用並勾選</Button>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}
