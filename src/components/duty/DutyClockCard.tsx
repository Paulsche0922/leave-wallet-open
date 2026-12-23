import { AlertTriangle, Clock, Palmtree } from 'lucide-react';
import type { DutyDaySnapshot } from '../../utils/dutyReportEngine';
import { placeAndReason } from '../../utils/awayRoster';
import { PunishmentTag } from '../calendar/StatusTag';
import { Badge, Card, Notice } from '../ui';

type Toggle = (item: { personId: string; personDisplayName: string; department: string }, clock: string, checked: boolean) => void;

/** 洽公／外出（不是休假）：分開列，回營一樣打勾清點 */
function OutingSection({ items, canCheckoff, onToggle }: { items: DutyDaySnapshot['outings']; canCheckoff: boolean; onToggle: Toggle }) {
  if (items.length === 0) return null;
  return (
    <div className="rounded-2xl bg-sky-50 p-2.5 ring-2 ring-sky-300" data-testid="duty-outings">
      <div className="text-sm font-black text-sky-950">💼 洽公／外出 {items.length} 人（不是休假）</div>
      <div className="mt-1.5 space-y-1">
        {items.map((o) => (
          <label key={o.personId} className={`flex min-h-[56px] items-center gap-2.5 rounded-xl px-2.5 py-2 ring-1 ${o.checked ? 'bg-emerald-50 ring-emerald-300' : 'bg-white ring-sky-200'}`}>
            {o.returnsToday && (
              <input type="checkbox" className="h-6 w-6 shrink-0 accent-emerald-700" data-testid={`duty-outing-${o.personId}`} checked={o.checked} disabled={!canCheckoff}
                onChange={(e) => onToggle({ personId: o.personId, personDisplayName: o.name, department: o.department }, o.returnClock, e.target.checked)} />
            )}
            <span className="min-w-0 flex-1">
              <b className="block text-base font-black text-stone-900">{o.official ? '💼 洽公' : '⏱ 外出'}｜{o.name}<span className="ml-1 text-xs font-bold text-stone-500">{o.department}</span></b>
              <span className="block text-sm font-black text-sky-800">{o.clock}</span>
              {o.reason ? placeAndReason(o.reason).map((x) => <span key={x} className="block break-words text-sm font-bold text-stone-700">{x}</span>)
                : o.official && <span className="block text-sm font-bold text-stone-400">地點、事由：沒有資料</span>}
            </span>
            {o.returnsToday && <Badge tone={o.checked ? 'green' : 'stone'}>{o.checked ? '✓ 已返營' : '待回營'}</Badge>}
          </label>
        ))}
      </div>
    </div>
  );
}

/** 值星「放收假」分頁：洽公／外出、今日放假分梯、收假清點（純檢視，只能打勾返營） */
export default function DutyClockCard({ focusDate, snapshot, canCheckoff, checkErr, onToggle }: {
  focusDate: string; snapshot: DutyDaySnapshot; canCheckoff: boolean; checkErr: string | null; onToggle: Toggle;
}) {
  return (
    <Card title={<span className="flex items-center gap-1.5"><Clock size={17} />{focusDate} 放假／收假分梯名單與現場清點</span>}>
        {checkErr && <div className="mb-2"><Notice tone="red">{checkErr}</Notice></div>}
        <div className="space-y-3 text-xs" data-testid="duty-clock-batches">
          <OutingSection items={snapshot.outings} canCheckoff={canCheckoff} onToggle={onToggle} />
          <div>
            <div className="mb-1 flex items-center justify-between font-black text-emerald-900">
              <span><Palmtree size={13} className="mr-1 inline" />今日放假離營分梯（{snapshot.totalDepartingCount} 人）</span>
              {snapshot.cancelEarlyDepartCount > 0 && (
                <Badge tone="amber"><AlertTriangle size={11} className="mr-0.5 inline" />08:00 取消提早假 {snapshot.cancelEarlyDepartCount} 人</Badge>
              )}
            </div>
            {snapshot.departBatches.length === 0 ? (
              <p className="text-stone-500">當日無放假離營梯次。</p>
            ) : (
              <div className="space-y-1.5">
                {snapshot.departBatches.map((g) => {
                  const has0800 = g.clock === '08:00' || g.items.some((i) => i.is0800Warning);
                  return (
                    <div key={g.clock} className={`rounded-xl p-2 ring-1 ${has0800 ? 'bg-amber-50 ring-amber-300' : 'bg-emerald-50/70 ring-emerald-200'}`}>
                      <div className="flex items-center justify-between font-bold">
                        <span className={has0800 ? 'text-amber-950' : 'text-emerald-950'}>
                          {g.clock} 放假梯次 {has0800 ? '（取消提早假管制・前一晚／早點名在營）' : ''}
                        </span>
                        <Badge tone={has0800 ? 'amber' : 'green'}>{g.items.length} 人</Badge>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {g.items.map((it) => (
                          <span key={it.personId} className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 font-bold text-stone-800 ring-1 ring-stone-200">
                            {it.personDisplayName}（{it.department}）
                            {it.is0800Warning && <PunishmentTag type="CANCEL_EARLY_LEAVE" />}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {snapshot.allDayAway.length > 0 && (
              <div className="mt-2 rounded-xl bg-stone-50 p-2 text-[11px] text-stone-700 ring-1 ring-stone-200">
                <b>跨日休假離營中（{snapshot.allDayAway.length} 人）：</b>
                {snapshot.allDayAway.map((a) => `${a.personDisplayName}（${a.department}）`).join('、')}
              </div>
            )}
          </div>

          <div className="border-t border-stone-100 pt-2.5">
            <div className="mb-1 flex items-center justify-between font-black text-sky-900">
              <span>今日收假返營分梯與現場清點（{snapshot.totalReturningCount} 人）</span>
              <Badge tone={snapshot.checkedReturnCount === snapshot.totalReturningCount && snapshot.totalReturningCount > 0 ? 'green' : 'blue'}>
                已清點 {snapshot.checkedReturnCount}/{snapshot.totalReturningCount}
              </Badge>
            </div>
            {snapshot.returnBatches.length === 0 ? (
              <p className="text-stone-500">當日無收假返營梯次（可由上方日期切換至收假日預覽或清點）。</p>
            ) : (
              <div className="space-y-2">
                {snapshot.returnBatches.map((g) => (
                  <div key={g.clock} className="rounded-xl bg-sky-50/70 p-2 ring-1 ring-sky-200">
                    <div className="flex items-center justify-between font-bold text-sky-950">
                      <span>{g.clock} 收假梯次</span>
                      <Badge tone="blue">{g.items.filter((x) => x.checked).length}/{g.items.length} 已返營</Badge>
                    </div>
                    <div className="mt-1.5 space-y-1">
                      {g.items.map((it) => (
                        <label
                          key={it.personId}
                          className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 ring-1 transition ${
                            it.checked ? 'bg-emerald-50 text-emerald-950 ring-emerald-300' : 'bg-white text-stone-900 ring-sky-200'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              className="h-5 w-5 accent-emerald-700"
                              data-testid={`duty-checkoff-${it.personId}`}
                              checked={it.checked}
                              disabled={!canCheckoff}
                              onChange={(e) => onToggle(it, g.clock, e.target.checked)}
                            />
                            <span>
                              <b className="text-xs">{it.personDisplayName}</b>
                              <span className="ml-1 text-[11px] text-stone-500">・{it.department}（{it.spanText}）</span>
                            </span>
                          </span>
                          <Badge tone={it.checked ? 'green' : 'stone'}>{it.checked ? '✓ 已返營' : '待清點'}</Badge>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </Card>
  );
}
