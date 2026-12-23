import { useEffect, useMemo } from 'react';
import { useUnitTasks } from '../../hooks/useCalendarAndCalculator';
import { useEarlyReleases } from '../../services/earlyReleaseService';
import { buildNewsList, NEWS_DAYS } from '../../utils/newsList';
import { addDaysYmd, dowLabel, todayTaipei } from '../../utils/taipeiTime';
import type { UpdateItem } from '../../utils/updateFeedEngine';
import { Card, Empty } from '../ui';

const TONE: Record<UpdateItem['tone'], { box: string; icon: string }> = {
  green: { box: 'bg-emerald-50 ring-emerald-300', icon: '✅' },
  red: { box: 'bg-red-50 ring-red-300', icon: '⚠️' },
  amber: { box: 'bg-amber-50 ring-amber-300', icon: '📝' },
  blue: { box: 'bg-sky-50 ring-sky-300', icon: '📌' },
};
const ymdOf = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
const hm = (ms: number) => new Date(ms).toLocaleTimeString('zh-TW', { timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** 通知公告：最近 2 週的本人通知與全連公告，依日期分段 */
export default function NewsPage({ personal, markSeen }: { personal: readonly UpdateItem[]; markSeen: () => void }) {
  const early = useEarlyReleases();
  const tasks = useUnitTasks(true).data;
  useEffect(() => { markSeen(); }, [markSeen]);
  const items = useMemo(() => buildNewsList({ personal, early, tasks, nowMs: Date.now() }), [personal, early, tasks]);
  const days = [...new Set(items.map((u) => ymdOf(u.atMs)))];
  const today = todayTaipei();
  const dayTitle = (d: string) => {
    const label = `${Number(d.slice(5, 7))}/${Number(d.slice(8))}（${dowLabel(d)}）`;
    return d === today ? `今天 ${label}` : d === addDaysYmd(today, -1) ? `昨天 ${label}` : label;
  };

  return (
    <Card title={`通知公告（最近 ${NEWS_DAYS} 天・${items.length} 則）`}>
      {items.length === 0 ? <Empty>最近 2 週沒有通知</Empty> : (
        <div className="space-y-4" data-testid="news-list">
          {days.map((d) => (
            <section key={d} className="space-y-2">
              <h3 className="text-base font-black text-stone-800">{dayTitle(d)}</h3>
              {items.filter((u) => ymdOf(u.atMs) === d).map((u) => (
                <div key={u.id} className={`flex gap-2.5 rounded-2xl px-3 py-2.5 ring-1 ${TONE[u.tone].box}`}>
                  <span className="text-2xl leading-none">{TONE[u.tone].icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-base font-black leading-snug text-stone-900">{u.title}</div>
                    {u.detail && <div className="mt-0.5 text-sm font-semibold text-stone-700 break-words">{u.detail}</div>}
                    <div className="mt-0.5 text-xs text-stone-500">{hm(u.atMs)}</div>
                  </div>
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}
