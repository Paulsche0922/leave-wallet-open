import { useState } from 'react';
import type { YMD } from '../../types/models';
import { looksLikeShortErrand } from '../../utils/hourlyAway';
import { dowLabel } from '../../utils/taipeiTime';

export const ALL_DAY_BLOCKER = '請在上面選：是不是整天不在營';

/** 只請單一天的「整日假」：送出前要本人再點一次確認，避免只出去幾小時卻填成整天 */
export function useAllDayConfirm({ needed, stateKey, date, reason, onSwitchHours }: {
  needed: boolean; stateKey: string; date: YMD; reason: string; onSwitchHours: () => void;
}) {
  const [okKey, setOkKey] = useState('');
  const confirmed = okKey === stateKey;
  const pending = needed && !confirmed;
  const node = needed ? (
    <div className="rounded-2xl bg-amber-50 p-3 ring-2 ring-amber-400" data-testid="all-day-confirm">
      <div className="text-base font-black text-stone-900">⚠️ {date.slice(5).replace('-', '/')}（{dowLabel(date)}）是整天都不在營嗎？</div>
      <p className="mt-0.5 text-sm font-bold text-stone-700">整日假送出後，值星會把這一整天算成「休假不在」。</p>
      {looksLikeShortErrand(reason) && (
        <p className="mt-1.5 rounded-xl bg-red-50 px-2.5 py-2 text-sm font-black text-red-800 ring-1 ring-red-200">事由像是出去辦事，通常幾小時就回來，請再看一次！</p>
      )}
      <div className="mt-2 grid gap-2">
        <button type="button" aria-pressed={confirmed} onClick={() => setOkKey(stateKey)} data-testid="all-day-yes"
          className={`tap min-h-[56px] rounded-2xl px-3 py-2 text-left text-base font-black ring-2 ${confirmed ? 'bg-emerald-600 text-white ring-emerald-700' : 'bg-white text-stone-900 ring-stone-300'}`}>
          {confirmed ? '✅' : '⬜'} 對，整天都不回營
        </button>
        <button type="button" onClick={onSwitchHours} data-testid="all-day-to-hours"
          className="tap min-h-[56px] rounded-2xl bg-sky-600 px-3 py-2 text-left text-base font-black text-white">
          ⏱ 不是，幾小時就回來
          <span className="block text-xs font-bold text-sky-100">改請「幾小時」（例：洽公、看診、辦事）</span>
        </button>
      </div>
    </div>
  ) : null;
  return { pending, blockers: pending ? [ALL_DAY_BLOCKER] : [], node };
}
