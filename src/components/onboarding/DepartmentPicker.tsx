import { useState } from 'react';
import { DEPARTMENT_ORDER, correctDepartment } from '../../utils/departmentOrder';
import { Field, Input } from '../ui';

/** 班組：直接點格子選，不用打字；名單外的組別才自己打，打錯字會自動改正 */
export default function DepartmentPicker({ value, locked = false, listedOnly = false, onChange }: { value: string; locked?: boolean; listedOnly?: boolean; onChange: (v: string) => void }) {
  const listed = (DEPARTMENT_ORDER as readonly string[]).includes(value);
  const [typing, setTyping] = useState(value !== '' && !listed);
  const [fixed, setFixed] = useState<string | null>(null);
  if (locked) return <Field label="班組"><Input value={value} disabled readOnly /></Field>;
  const suggestion = correctDepartment(value);
  const pick = (d: string) => { setTyping(false); setFixed(null); onChange(d); };
  const tile = (on: boolean) => `min-h-[48px] rounded-xl px-1 text-sm font-black ring-2 ${on ? 'bg-brand-800 text-white ring-brand-900' : value || typing ? 'bg-white text-stone-800 ring-stone-200' : 'bg-white text-stone-800 ring-red-400'}`;
  const finishTyping = () => {
    if (suggestion !== value) { setFixed(value.trim() !== suggestion ? value.trim() : null); onChange(suggestion); }
  };
  return (
    <div className="sm:col-span-2" data-testid="department-picker">
      <div className="mb-1.5 text-sm font-bold text-stone-700">班組（點一下你的班組，不用打字）</div>
      <div role="radiogroup" aria-label="班組" className="grid grid-cols-3 gap-2">
        {DEPARTMENT_ORDER.map((d) => (
          <button key={d} type="button" role="radio" aria-checked={value === d} aria-label={d} onClick={() => pick(d)} className={tile(value === d)}>
            {value === d ? '✓ ' : ''}{d}
          </button>
        ))}
        {!listedOnly && <button type="button" role="radio" aria-checked={typing && !listed} onClick={() => { setTyping(true); setFixed(null); if (listed) onChange(''); }} className={tile(typing && !listed)}>都沒有</button>}
      </div>
      {typing && !listedOnly && (
        <div className="mt-2">
          <Field label="自己打班組" hint="上面真的沒有你的班組才打">
            <Input value={value} maxLength={20} onChange={(e) => { setFixed(null); onChange(e.target.value); }} onBlur={finishTyping} />
          </Field>
          {!listed && value.trim() !== '' && suggestion !== value.trim() && (
            <button type="button" onClick={() => pick(suggestion)} className="mt-2 min-h-[48px] w-full rounded-xl bg-amber-100 px-3 text-sm font-black text-amber-900 ring-2 ring-amber-400">你是不是「{suggestion}」？點這裡改</button>
          )}
        </div>
      )}
      {fixed && listed && <p className="mt-1.5 text-sm font-bold text-emerald-700">已把「{fixed}」改成「{value}」</p>}
    </div>
  );
}
