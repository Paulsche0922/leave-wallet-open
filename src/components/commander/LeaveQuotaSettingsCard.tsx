import { useState } from 'react';
import { Check, Power, RotateCcw } from 'lucide-react';
import { db } from '../../config/firebase';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import { hasYearQuota, isRuleConfirmed, QUOTA_CONFIGURABLE_TYPES, quotaDaysOf, type RuleStatusMap } from '../../constants/leaveRulesHelp';
import { setLeaveQuota } from '../../services/adminService';
import type { LeaveType } from '../../types/models';
import { currentYearTaipei } from '../../utils/taipeiTime';
import { Badge, Button, Card, Input, Notice } from '../ui';

/** 法定固定額度（預設不在這裡改，但個別年度可覆寫） */
const STATUTE_ROWS: { type: LeaveType; hint: string; base: (r: RuleStatusMap) => number | null }[] = [
  { type: 'PERSONAL', hint: '每年；家庭照顧、身心調適也扣這裡', base: (r) => (isRuleConfirmed('STATUTE_PERSONAL_QUOTA', r) ? 7 : null) },
  { type: 'INDIGENOUS', hint: '每年（原住民）', base: (r) => (isRuleConfirmed('STATUTE_INDIGENOUS_QUOTA', r) ? 3 : null) },
];

/**
 * 後台假別額度設定：
 * - 「預設」：各年度沿用的額度（病假、婚喪、產假…），設定後才出現在存摺。
 * - 選某一年（2026、2027…）：只改那一年的額度（規定變更時用），沒改的就沿用預設；可「恢復預設」。
 */
export default function LeaveQuotaSettingsCard({ rules, actorUid, isCommander }: { rules: RuleStatusMap; actorUid: string; isCommander: boolean }) {
  const cur = currentYearTaipei();
  const years = Array.from({ length: 6 }, (_, i) => cur - 1 + i);
  const [year, setYear] = useState<number | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const scope = year === null ? '預設（各年度沿用）' : `${year} 年度`;
  const save = async (t: LeaveType, days: number | null | 'inherit') => {
    setMsg(null);
    try {
      await setLeaveQuota(db, actorUid, t, days, year ?? undefined);
      const lb = LEAVE_TYPES[t].label;
      setMsg({ tone: 'green', text: days === 'inherit' ? `${year} 年度${lb}已恢復沿用預設` : days === null ? `${scope}已停用${lb}額度` : `${scope}${lb}額度設為 ${days} 日` });
      setDraft((d) => { const n = { ...d }; delete n[`${year}|${t}`]; return n; });
    } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
  };
  const rows = year === null
    ? QUOTA_CONFIGURABLE_TYPES.map((c) => ({ type: c.type, hint: c.hint, base: null as number | null, suggested: c.suggested }))
    : [...STATUTE_ROWS.map((s) => ({ type: s.type, hint: s.hint, base: s.base(rules), suggested: s.base(rules) })),
       ...QUOTA_CONFIGURABLE_TYPES.map((c) => ({ type: c.type, hint: c.hint, base: quotaDaysOf(rules, c.type), suggested: c.suggested }))];

  return (
    <Card title="假別額度設定（人事總處假別）">
      <p className="mb-2 text-xs text-stone-600">
        先選「預設」或某一年度：<b>預設</b>是每一年都沿用的額度；規定某年度有變（例如 2027 年病假改天數），選那一年單獨改，其他年度不受影響。慰假、補假、榮譽假由系統自動計算，不用在這裡設定。
      </p>
      <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="選擇年度">
        {[null, ...years].map((y) => (
          <button key={String(y)} type="button" role="tab" aria-selected={year === y} onClick={() => setYear(y)}
            className={`tap min-h-[44px] rounded-xl px-3 text-sm font-black ring-2 ${year === y ? 'bg-brand-800 text-white ring-brand-800' : 'bg-white text-stone-800 ring-stone-200'}`}>
            {y === null ? '預設' : `${y}${y === cur ? '（今年）' : ''}`}
          </button>
        ))}
      </div>
      {msg && <div className="mb-2"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
      <ul className="divide-y divide-stone-100" data-testid="leave-quota-settings">
        {rows.map((c) => {
          const own = year !== null && hasYearQuota(rules, c.type, year);
          const eff = year === null ? quotaDaysOf(rules, c.type) : own ? quotaDaysOf(rules, c.type, year) : c.base;
          const key = `${year}|${c.type}`;
          const val = draft[key] ?? (eff !== null ? String(eff) : c.suggested !== null ? String(c.suggested) : '');
          const badge = year === null
            ? (eff !== null ? <Badge tone="green">{eff} 日・已啟用</Badge> : <Badge tone="stone">未設定</Badge>)
            : own
              ? (eff !== null ? <Badge tone="amber">{year} 年 {eff} 日</Badge> : <Badge tone="red">{year} 年停用</Badge>)
              : <Badge tone="stone">沿用預設{c.base !== null ? ` ${c.base} 日` : '（未設定）'}</Badge>;
          return (
            <li key={c.type} className="flex flex-wrap items-center justify-between gap-2 py-2.5" data-testid={`quota-row-${c.type}`}>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 text-sm font-black">{LEAVE_TYPES[c.type].label}{badge}</div>
                <div className="text-[11px] text-stone-500">{c.hint}</div>
              </div>
              {isCommander && (
                <div className="flex items-center gap-1.5">
                  <Input aria-label={`${scope}${LEAVE_TYPES[c.type].label}額度`} inputMode="decimal" className="!w-20 text-center" value={val}
                    onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} />
                  <span className="text-xs">日</span>
                  <Button className="!px-3" onClick={() => save(c.type, Number(val))}><Check size={15} />{year === null ? (eff !== null ? '更新' : '啟用') : '設定'}</Button>
                  {(year === null ? eff !== null : !own || eff !== null) && (
                    <Button variant="secondary" className="!px-3" aria-label={`${scope}停用${LEAVE_TYPES[c.type].label}`} onClick={() => save(c.type, null)}><Power size={15} /></Button>
                  )}
                  {own && <Button variant="secondary" className="!px-3" aria-label={`${year} 年度${LEAVE_TYPES[c.type].label}恢復預設`} onClick={() => save(c.type, 'inherit')}><RotateCcw size={15} /></Button>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
