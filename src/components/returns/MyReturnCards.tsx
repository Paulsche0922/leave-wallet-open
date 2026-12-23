import { useState } from 'react';
import { AlarmClock, CheckCircle2 } from 'lucide-react';
import { useMyReturns, useMyRosterEntry, useNow, writeReturn } from '../../services/returnReportService';
import { dueMs, RETURN_KIND_LABEL, returnState, type ReturnItem } from '../../utils/returnReport';

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const leftText = (ms: number) => {
  const m = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)} 小時 ${m % 60} 分` : `${m} 分鐘`;
};

/**
 * 本人返營回報大按鈕。urgentOnly＝置頂提醒：只在快遲到、已逾時還沒回報時出現。
 */
export default function MyReturnCards({ uid, personId, urgentOnly = false }: { uid: string; personId: string; urgentOnly?: boolean }) {
  const { items, checkoffs } = useMyReturns(personId);
  const me = useMyRosterEntry(personId);
  const now = useNow();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const list = items.map((i) => ({ item: i, state: returnState(i, Boolean(checkoffs.get(i.id)?.checked), now) }))
    .filter(({ state }) => (urgentOnly ? state === 'soon' || state === 'late' : state !== 'gone' && state !== 'later'));

  const report = async (item: ReturnItem) => {
    if (!me) return;
    setBusy(item.id); setErr(null);
    try {
      await writeReturn(item, { name: me.personDisplayName, department: me.department }, { checked: true, bySelf: true, uid });
    } catch {
      setErr('沒有送出成功，請再按一次；一直失敗請直接向值星回報。');
    } finally { setBusy(null); }
  };

  if (list.length === 0) {
    return urgentOnly ? null : <p className="rounded-2xl bg-white p-4 text-base font-bold text-stone-600 ring-1 ring-stone-200" data-testid="my-return-none">目前沒有要回報的返營。</p>;
  }
  return (
    <div className="space-y-3" data-testid={urgentOnly ? 'return-reminder' : 'my-returns'}>
      {err && <p role="alert" className="rounded-xl bg-red-100 p-3 text-base font-black text-red-800">{err}</p>}
      {list.map(({ item, state }) => {
        const label = RETURN_KIND_LABEL[item.kind];
        if (state === 'done') {
          return (
            <div key={item.id} className="flex items-center gap-3 rounded-2xl bg-emerald-50 p-4 ring-2 ring-emerald-300" data-testid={`return-done-${item.id}`}>
              <CheckCircle2 size={30} className="shrink-0 text-emerald-700" />
              <div>
                <div className="text-lg font-black text-emerald-950">已回報在營（{label}返營）</div>
                <div className="text-sm font-bold text-emerald-900">{md(item.date)} 回報時間 {checkoffs.get(item.id)?.checkedAt?.slice(11, 16) ?? ''}</div>
              </div>
            </div>
          );
        }
        const urgent = state === 'soon' || state === 'late';
        return (
          <div key={item.id} role={urgent ? 'alert' : undefined} className={`space-y-2 rounded-2xl p-4 shadow ${urgent ? 'bg-red-700 text-white ring-4 ring-red-300' : 'bg-white text-stone-900 ring-2 ring-sky-300'}`}>
            <div className="flex items-center gap-3">
              <AlarmClock size={32} className={`shrink-0 ${urgent ? 'animate-pulse' : 'text-sky-700'}`} />
              <div>
                <div className="text-xl font-black leading-tight">
                  {state === 'late' ? `⚠️ 已超過${label}返營時間！` : state === 'soon' ? `${label}返營快遲到！剩 ${leftText(dueMs(item) - now)}` : `${label}返營`}
                </div>
                <div className={`text-base font-black ${urgent ? 'text-yellow-200' : 'text-sky-800'}`}>{md(item.date)} {item.clock === '23:59' ? '24:00' : item.clock} 前要回營</div>
              </div>
            </div>
            <button type="button" disabled={busy === item.id || !me} onClick={() => report(item)} data-testid={`return-btn-${item.id}`}
              className={`min-h-[64px] w-full rounded-2xl text-xl font-black active:scale-[0.99] disabled:opacity-60 ${urgent ? 'bg-white text-red-800' : 'bg-emerald-700 text-white'}`}>
              {busy === item.id ? '送出中…' : '✅ 我已經回到營區'}
            </button>
          </div>
        );
      })}
    </div>
  );
}
