import { useMemo, useState } from 'react';
import { ChevronDown, Coins, Plus, RotateCcw, Trash2, Umbrella } from 'lucide-react';
import type { AbsenceKind, AbsencePeriod, PriorServiceSegment, ServiceType, YMD } from '../../types/models';
import { ABSENCE_KIND_LABELS, computeComfortLeaveCKPage } from '../../utils/comfortLeaveEngine';
import { Button, Card, Field, Input, Select } from '../ui';
import ComfortStepCards from './ComfortStepCards';

export interface ComfortInputs {
  serviceType: ServiceType;
  commissionDate: YMD;
  dischargeDate: YMD;
  priors: PriorServiceSegment[];
  absences: AbsencePeriod[];
}

export interface ComfortSandboxPanelProps {
  defaultYear: number;
  /** 帶入的初始條件（例：本人已核定資料）；不帶則用預設值 */
  initial?: ComfortInputs;
}

const blank = (y: number): ComfortInputs => ({ serviceType: 'VOLUNTEER', commissionDate: `${y - 3}-07-01`, dischargeDate: '', priors: [], absences: [] });

/**
 * 慰假計算機（單一頁面）：上方大字結果，下方輸入條件；退伍日、先前服役、不在職收在「進階」。
 * 100% 記憶體運算，不寫資料庫、不影響正式假本。
 */
export default function ComfortSandboxPanel({ defaultYear, initial }: ComfortSandboxPanelProps) {
  const [year, setYear] = useState(defaultYear);
  const [v, setV] = useState<ComfortInputs>(() => initial ?? blank(defaultYear));
  const set = <K extends keyof ComfortInputs>(k: K, val: ComfortInputs[K]) => setV((p) => ({ ...p, [k]: val }));
  const years = [defaultYear - 1, defaultYear, defaultYear + 1, defaultYear + 2];
  const advancedCount = v.priors.length + v.absences.length + (v.dischargeDate ? 1 : 0);

  const calc = (absences: AbsencePeriod[], discharge: YMD | null) => computeComfortLeaveCKPage({
    targetYear: year, serviceType: v.serviceType, commissionDate: v.commissionDate || null,
    priorSegments: v.priors, absencePeriods: absences, simulatedDischargeDate: discharge,
  });
  const baseline = useMemo(() => calc([], null), [year, v.serviceType, v.commissionDate, v.priors]); // eslint-disable-line react-hooks/exhaustive-deps
  const result = useMemo(() => calc(v.absences, v.dischargeDate || null), [year, v]); // eslint-disable-line react-hooks/exhaustive-deps

  const days = result.dischargeSimulation ? result.dischargeSimulation.recommendedProratedDays : result.finalDays;
  const subsidy = result.dischargeSimulation ? result.dischargeSimulation.recommendedProratedSubsidyNtd : result.estimatedSubsidyNtd;
  const ds = result.dischargeSimulation;
  const diff = Math.round((days - baseline.finalDays) * 2) / 2;
  const compare = v.absences.length > 0 || Boolean(v.dischargeDate);

  const editList = <T extends { id: string }>(k: 'priors' | 'absences', idx: number, patch: Partial<T>) =>
    setV((p) => ({ ...p, [k]: (p[k] as unknown as T[]).map((x, i) => (i === idx ? { ...x, ...patch } : x)) }));
  const removeAt = (k: 'priors' | 'absences', idx: number) => setV((p) => ({ ...p, [k]: (p[k] as unknown[]).filter((_, i) => i !== idx) }));

  return (
    <div className="space-y-3" data-testid="comfort-sandbox-panel">
      <div className="grid grid-cols-4 gap-1.5" aria-label="試算年度">
        {years.map((y) => (
          <button key={y} type="button" onClick={() => setYear(y)} aria-pressed={year === y}
            className={`flex min-h-[48px] flex-col items-center justify-center rounded-xl text-sm font-black leading-tight ring-1 ${year === y ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white text-stone-700 ring-stone-300'}`}>
            {y} 年{y === defaultYear && <span className="text-[10px] font-bold opacity-80">今年</span>}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2" data-testid="sandbox-impact-summary">
        <div className="rounded-2xl bg-brand-700 p-4 text-white shadow-sm">
          <div className="flex items-center gap-1.5 text-xs font-bold text-white/80"><Umbrella size={15} />{year} 年慰勞假</div>
          <div className="mt-1 text-4xl font-black leading-none">{days}<span className="ml-1 text-base">日</span></div>
          <div className="mt-1.5 text-[11px] font-bold text-white/85">
            {ds && !ds.dischargedBeforeTargetYear ? `${ds.inServiceMonthsInTargetYear} 月退伍：當年可休滿，退伍前休完`
              : ds ? `${year} 年前已退伍，不在營` : compare ? (diff < 0 ? `全勤 ${baseline.finalDays} 日，少 ${Math.abs(diff)} 日` : `全勤也是 ${baseline.finalDays} 日`) : result.seniorityText}
          </div>
        </div>
        <div className="rounded-2xl bg-emerald-50 p-4 text-emerald-950 ring-1 ring-emerald-200">
          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800"><Coins size={15} />補助費</div>
          <div className="mt-1 text-2xl font-black leading-tight">NT$ {subsidy.toLocaleString()}</div>
          <div className="mt-1.5 text-[11px] font-bold text-emerald-800">
            {compare && baseline.estimatedSubsidyNtd !== subsidy ? `全勤 NT$ ${baseline.estimatedSubsidyNtd.toLocaleString()}` : '預估金額'}
          </div>
        </div>
      </div>
      {!result.eligible && result.ineligibleReason && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 ring-1 ring-amber-200">{result.ineligibleReason}</p>
      )}

      <Card>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="comfort-standalone-fields">
          <Field label="役別">
            <Select aria-label="試算役別" value={v.serviceType} onChange={(e) => set('serviceType', e.target.value as ServiceType)}>
              <option value="VOLUNTEER">志願役（軍官／士官／志願士兵）</option>
              <option value="CONSCRIPT">義務役</option>
            </Select>
          </Field>
          <Field label="任官／志願役生效日">
            <Input aria-label="沙盤任官生效日" type="date" value={v.commissionDate} onChange={(e) => set('commissionDate', e.target.value)} />
          </Field>
        </div>

        <details className="group mt-3 rounded-xl bg-stone-50 ring-1 ring-stone-200" open={advancedCount > 0}>
          <summary className="tap flex cursor-pointer list-none items-center justify-between px-3 text-sm font-bold text-stone-700">
            <span>進階（選填）：退伍日、先前服役、長訓／留停{advancedCount > 0 ? `・已填 ${advancedCount} 項` : ''}</span>
            <ChevronDown size={18} className="transition group-open:rotate-180" />
          </summary>
          <div className="space-y-3 px-3 pb-3">
            <Field label="預計退伍日" hint="今年會退伍才填，會依在營月數折算">
              <Input aria-label="沙盤模擬退伍日" type="date" value={v.dischargeDate} onChange={(e) => set('dischargeDate', e.target.value)} />
            </Field>

            <div className="space-y-2">
              <div className="text-xs font-bold text-stone-700">再入營：先前服役期間（可併計年資；用這格時，上面生效日填再入營那天）</div>
              {v.priors.map((pr, idx) => (
                <div key={pr.id} className="flex items-end gap-2" data-testid={`sim-prior-dates-${idx}`}>
                  <Field label="起"><Input aria-label={`試算先前服役起日 ${idx + 1}`} type="date" value={pr.startDate} onChange={(e) => editList<PriorServiceSegment>('priors', idx, { startDate: e.target.value })} /></Field>
                  <Field label="迄"><Input aria-label={`試算先前服役迄日 ${idx + 1}`} type="date" value={pr.endDate} onChange={(e) => editList<PriorServiceSegment>('priors', idx, { endDate: e.target.value })} /></Field>
                  <button type="button" aria-label={`移除試算先前服役段 ${idx + 1}`} onClick={() => removeAt('priors', idx)} className="tap grid w-11 shrink-0 place-items-center rounded-xl text-stone-500 ring-1 ring-stone-300"><Trash2 size={16} /></button>
                </div>
              ))}
              <Button variant="secondary" className="!text-xs" onClick={() => set('priors', [...v.priors, { id: `spr-${Date.now()}`, startDate: `${year - 6}-01-01`, endDate: `${year - 4}-06-30`, note: '' }])}>
                <Plus size={14} />加一段先前服役
              </Button>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold text-stone-700">去年不在職：長訓／育嬰留停／住院</div>
              {v.absences.map((ab, idx) => (
                <div key={ab.id} className="space-y-2 rounded-xl bg-white p-2 ring-1 ring-stone-200" data-testid={`sim-absence-dates-${idx}`}>
                  <div className="flex gap-2">
                    <Select aria-label={`模擬類別 ${idx + 1}`} value={ab.kind} onChange={(e) => editList<AbsencePeriod>('absences', idx, { kind: e.target.value as AbsenceKind })}>
                      {Object.entries(ABSENCE_KIND_LABELS).map(([k, lab]) => <option key={k} value={k}>{lab}</option>)}
                    </Select>
                    <button type="button" aria-label={`移除模擬區間 ${idx + 1}`} onClick={() => removeAt('absences', idx)} className="tap grid w-11 shrink-0 place-items-center rounded-xl text-stone-500 ring-1 ring-stone-300"><Trash2 size={16} /></button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="起"><Input aria-label={`模擬起日 ${idx + 1}`} type="date" value={ab.startDate} onChange={(e) => editList<AbsencePeriod>('absences', idx, { startDate: e.target.value })} /></Field>
                    <Field label="迄"><Input aria-label={`模擬迄日 ${idx + 1}`} type="date" value={ab.endDate} onChange={(e) => editList<AbsencePeriod>('absences', idx, { endDate: e.target.value })} /></Field>
                  </div>
                </div>
              ))}
              <Button variant="secondary" className="!text-xs" onClick={() => set('absences', [...v.absences, { id: `sim-${Date.now()}`, kind: 'TRAINING', startDate: `${year - 1}-04-01`, endDate: `${year - 1}-10-31`, note: '' }])}>
                <Plus size={14} />加一段不在職
              </Button>
            </div>
          </div>
        </details>

        <button type="button" onClick={() => { setV(initial ?? blank(defaultYear)); setYear(defaultYear); }}
          className="tap mt-2 inline-flex items-center gap-1 px-1 text-xs font-bold text-stone-500">
          <RotateCcw size={14} />{initial ? '還原成我的資料' : '清除重填'}
        </button>
      </Card>

      <details className="group rounded-2xl bg-white shadow-sm ring-1 ring-stone-200">
        <summary className="tap flex cursor-pointer list-none items-center justify-between px-4 text-sm font-black text-stone-800">
          看計算過程（5 個步驟）
          <ChevronDown size={18} className="transition group-open:rotate-180" />
        </summary>
        <div className="px-2 pb-2"><ComfortStepCards result={result} commissionDate={v.commissionDate || null} /></div>
      </details>
    </div>
  );
}
