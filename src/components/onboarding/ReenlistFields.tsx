import type { YMD } from '../../types/models';
import { computeComfortLeaveCKPage } from '../../utils/comfortLeaveEngine';
import { reenlistBreak, validateReenlist, type ReenlistAnswer } from '../../utils/reenlistEngine';
import { rocDateText } from '../../utils/rocDate';
import { currentYearTaipei } from '../../utils/taipeiTime';
import RocDateInput from '../RocDateInput';
import { Notice } from '../ui';
import ChoiceTiles from './ChoiceTiles';

/** 志願役：有沒有退伍後再入營。有的話三個日期排在一起填（第一次生效 → 第一次退伍 → 再入營），中間不在營的期間不算年資 */
export default function ReenlistFields({ value: v, onChange, commissionDate, onCommissionDate, commissionLabel }: {
  value: ReenlistAnswer; onChange: (v: ReenlistAnswer) => void; commissionDate: YMD | null;
  onCommissionDate: (d: YMD) => void; commissionLabel: string;
}) {
  const complete = v.answer === 'YES' && Boolean(commissionDate && v.dischargeDate && v.reentryDate);
  const errs = complete ? validateReenlist(v, 'VOLUNTEER', commissionDate) : [];
  const brk = reenlistBreak(v);
  const year = currentYearTaipei() + 1;
  const calc = complete && !errs.length
    ? computeComfortLeaveCKPage({ targetYear: year, commissionDate, absencePeriods: brk ? [brk] : [] }) : null;
  return (
    <div className="space-y-2 rounded-2xl bg-sky-50 p-3 ring-1 ring-sky-200" data-testid="reenlist-fields">
      <div className="text-sm font-black text-stone-900">有沒有「退伍後再入營」？（必選）</div>
      <ChoiceTiles label="有沒有退伍後再入營" value={v.answer} onPick={(answer) => onChange({ ...v, answer })}
        options={[{ value: 'NO', icon: '➡️', title: '沒有', desc: '一直當到現在' }, { value: 'YES', icon: '🔁', title: '有', desc: '退伍過又回來' }]} />
      {v.answer === 'YES' && (
        <>
          <p className="text-xs font-semibold text-stone-700">照順序填 3 個日期，系統會從<b className="text-red-700">第一次</b>志願役算起，自動扣掉中間離開的時間，慰勞假才會對。</p>
          <div>
            <div className="mb-1 text-sm font-bold text-stone-700">① 第一次志願役（初任官）生效日</div>
            <RocDateInput label={commissionLabel} value={commissionDate ?? ''} onChange={onCommissionDate} yearsBack={40} yearsAhead={0} newestFirst invalid />
          </div>
          <div>
            <div className="mb-1 text-sm font-bold text-stone-700">② 第一次退伍日</div>
            <RocDateInput label="第一次退伍日" value={v.dischargeDate} onChange={(d) => onChange({ ...v, dischargeDate: d })} yearsBack={40} yearsAhead={0} newestFirst invalid />
          </div>
          <div>
            <div className="mb-1 text-sm font-bold text-stone-700">③ 再入營生效日</div>
            <RocDateInput label="再入營生效日" value={v.reentryDate} onChange={(d) => onChange({ ...v, reentryDate: d })} yearsBack={40} yearsAhead={1} newestFirst invalid />
          </div>
          {errs.length > 0 && <Notice tone="red">{errs.join('；')}</Notice>}
          {calc && commissionDate && (
            <Notice tone="green" title="系統幫你算好了">
              從 {rocDateText(commissionDate).split('＝')[0]} 起算{calc.deductedBreakMonths > 0 ? `，扣掉中間離開的 ${calc.deductedBreakMonths} 個月` : '，中間沒有空窗'}；
              算到 {year - 1 - 1911} 年底年資 <b>{calc.seniorityText}</b>，民國 {year - 1911} 年慰勞假約 <b>{calc.finalDays} 日</b>（以連長核定為準）。
            </Notice>
          )}
        </>
      )}
    </div>
  );
}
