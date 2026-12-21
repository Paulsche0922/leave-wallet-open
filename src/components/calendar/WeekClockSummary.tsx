import { LogIn, LogOut } from 'lucide-react';
import type { YMD } from '../../types/models';
import { groupDayClockBatches, type ClockBatchEntryLike, type ClockBatchGroup } from '../../utils/publicCalendarProjection';
import { dowLabel } from '../../utils/taipeiTime';
import { Card, Empty } from '../ui';

const short = (n: string) => n.split(' ').pop() ?? n;

function ClockBlock({ g, tone, testId }: { g: ClockBatchGroup; tone: 'out' | 'in'; testId: string }) {
  const cls = tone === 'out' ? 'bg-emerald-50 ring-emerald-300 text-emerald-950' : 'bg-sky-50 ring-sky-300 text-sky-950';
  return (
    <div className={`rounded-xl p-2.5 ring-1 ${cls}`} data-testid={testId}>
      <div className="flex items-baseline justify-between">
        <span className="text-2xl font-black leading-none">{g.clock}</span>
        <span className="text-xs font-black">{g.items.length} 人</span>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {g.items.map((it) => (
          <span key={it.personId} title={`${it.department}・${it.personDisplayName}`}
            className={`rounded-lg bg-white px-2 py-0.5 text-sm font-bold ring-1 ring-black/5 ${it.is0800Warning ? 'text-amber-700' : ''}`}>
            {short(it.personDisplayName)}{it.is0800Warning ? '（08:00）' : ''}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * 週表「重點」：一週 7 天，每天只列「幾點放假、誰」與「幾點收假、誰」大方塊。
 * 只算已核定公告（排表 APPROVED／公開行事曆 PUBLISHED）的休假，草稿與待審不列。
 */
export default function WeekClockSummary({ days, entries, today }: {
  days: readonly YMD[]; entries: readonly ClockBatchEntryLike[]; today: YMD;
}) {
  const rows = days.map((d) => ({ d, ...groupDayClockBatches(d, entries) }))
    .filter((r) => r.departBatches.length > 0 || r.returnBatches.length > 0);
  return (
    <Card title="本週重點：誰幾點放、幾點收" right={<span className="text-xs font-bold text-stone-500">只列已核定</span>}>
      {rows.length === 0 ? <Empty>這週沒有人放假或收假</Empty> : (
        <div className="space-y-3" data-testid="week-clock-summary">
          {rows.map((r) => (
            <div key={r.d} className={`rounded-2xl p-3 ring-1 ${r.d === today ? 'bg-amber-50/60 ring-amber-300' : 'bg-white ring-stone-200'}`}>
              <div className="mb-2 text-base font-black text-stone-900">
                週{dowLabel(r.d)} {r.d.slice(5).replace('-', '/')}{r.d === today && <span className="ml-1.5 text-xs font-bold text-amber-700">今天</span>}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1 text-xs font-black text-emerald-800"><LogOut size={14} />放假</div>
                  {r.departBatches.length === 0 ? <div className="text-xs text-stone-400">—</div>
                    : r.departBatches.map((g) => <ClockBlock key={g.clock} g={g} tone="out" testId={`out-${r.d}-${g.clock}`} />)}
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1 text-xs font-black text-sky-800"><LogIn size={14} />收假</div>
                  {r.returnBatches.length === 0 ? <div className="text-xs text-stone-400">—</div>
                    : r.returnBatches.map((g) => <ClockBlock key={g.clock} g={g} tone="in" testId={`in-${r.d}-${g.clock}`} />)}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
