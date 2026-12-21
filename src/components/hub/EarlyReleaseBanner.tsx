import { useState } from 'react';
import { CheckCheck, Megaphone, Pencil, Trash2, Undo2 } from 'lucide-react';
import { db } from '../../config/firebase';
import { decideEarlyRelease, dropEarlyRelease, useEarlyReleases } from '../../services/earlyReleaseService';
import { EARLY_RELEASE_TIMES, upcomingEarlyReleases, type EarlyRelease } from '../../utils/earlyReleaseEngine';
import { dowLabel, todayTaipei } from '../../utils/taipeiTime';
import { Button, Notice, Sheet } from '../ui';

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}（${dowLabel(d)}）`;

/**
 * 全連提早放假（不扣假）：
 * - 所有人：7 天內已核定的公告。
 * - 核定人（連長／代理複審管理者）：待核定用大按鈕直接核定或退回；已核定的可改時間、可刪除。
 *   reviewOnly＝放在簽核頁，列出今天起全部，不只 7 天內。
 */
export default function EarlyReleaseBanner({ canApprove, uid, reviewOnly = false }: { canApprove: boolean; uid: string; reviewOnly?: boolean }) {
  const all = useEarlyReleases();
  const today = todayTaipei();
  const approved = reviewOnly ? all.filter((r) => r.status === 'APPROVED' && r.date >= today) : upcomingEarlyReleases(all, today);
  const pending = canApprove ? all.filter((r) => r.status === 'PENDING' && r.date >= today) : [];
  const [times, setTimes] = useState<Record<string, string>>({});
  const [edit, setEdit] = useState<EarlyRelease | null>(null);
  const [drop, setDrop] = useState<EarlyRelease | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  if (reviewOnly && !canApprove) return null;
  if (!approved.length && !pending.length && !msg) return null;

  const run = async (f: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null); setEdit(null); setDrop(null);
    try { await f(); setMsg({ tone: 'green', text: ok }); } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const timeOf = (r: EarlyRelease) => times[r.date] ?? r.departTime;
  const picker = (r: EarlyRelease) => (
    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={`${md(r.date)} 放假時間`}>
      {[...new Set<string>([...EARLY_RELEASE_TIMES, r.departTime])].sort().map((t) => (
        <button key={t} type="button" role="radio" aria-checked={timeOf(r) === t} onClick={() => setTimes({ ...times, [r.date]: t })}
          className={`min-h-[48px] rounded-xl text-base font-black ring-2 ${timeOf(r) === t ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-800 ring-stone-200'}`}>{t}</button>
      ))}
    </div>
  );

  return (
    <div className="space-y-2.5" data-testid="early-release-banner">
      {pending.map((r) => (
        <div key={r.date} className="space-y-3 rounded-2xl bg-amber-50 p-4 ring-2 ring-amber-400" data-testid={`early-pending-${r.date}`}>
          <div className="flex items-start gap-2 text-lg font-black text-stone-900">
            <Megaphone size={24} className="mt-0.5 shrink-0 text-amber-700" />
            <span>{md(r.date)} 全連提早放假，等你核定</span>
          </div>
          <p className="text-sm font-semibold text-stone-700">提議 {r.departTime} 放，不扣假{r.note ? `・${r.note}` : ''}。要改時間直接點：</p>
          {picker(r)}
          <button type="button" disabled={busy} data-testid={`early-approve-${r.date}`}
            onClick={() => run(() => decideEarlyRelease(db, uid, r, timeOf(r)), `已核定：${md(r.date)} 全連 ${timeOf(r)} 放假，已公告全連`)}
            className="flex min-h-[64px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-3 text-xl font-black text-white shadow disabled:opacity-50">
            <CheckCheck size={24} />核定 {timeOf(r)} 放假
          </button>
          <button type="button" disabled={busy} onClick={() => setDrop(r)} data-testid={`early-return-${r.date}`}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-white px-3 text-base font-black text-red-800 ring-2 ring-red-300 disabled:opacity-50">
            <Undo2 size={20} />不同意，退回
          </button>
        </div>
      ))}
      {approved.map((r) => (
        <div key={r.date} className="space-y-2 rounded-2xl bg-emerald-50 p-3 ring-2 ring-emerald-300" data-testid={`early-approved-${r.date}`}>
          <div className="flex items-start gap-2 text-sm font-black text-emerald-950">
            <Megaphone size={18} className="mt-0.5 shrink-0" />
            <span>{md(r.date)}全連 {r.departTime} 提早放假（連長核定，不扣假）{r.note ? `・${r.note}` : ''}</span>
          </div>
          {canApprove && (
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" disabled={busy} onClick={() => { setTimes({}); setEdit(r); }} data-testid={`early-edit-${r.date}`}><Pencil size={16} />改時間</Button>
              <Button variant="secondary" disabled={busy} className="text-red-800" onClick={() => setDrop(r)} data-testid={`early-delete-${r.date}`}><Trash2 size={16} />刪除</Button>
            </div>
          )}
        </div>
      ))}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      <Sheet open={edit !== null} title="改提早放假時間" onClose={() => setEdit(null)}>
        {edit && (
          <div className="space-y-3">
            <p className="text-sm font-bold text-stone-800">{md(edit.date)} 目前 {edit.departTime} 放假。改完立即生效，值星看板與點名簿跟著改。</p>
            {picker(edit)}
            <Button className="w-full py-3 text-base" disabled={busy || timeOf(edit) === edit.departTime} data-testid="early-edit-save"
              onClick={() => run(() => decideEarlyRelease(db, uid, edit, timeOf(edit)), `已改成 ${md(edit.date)} 全連 ${timeOf(edit)} 放假`)}>確定改成 {timeOf(edit)}</Button>
          </div>
        )}
      </Sheet>
      <Sheet open={drop !== null} title={drop?.status === 'APPROVED' ? '刪除提早放假' : '退回提議'} onClose={() => setDrop(null)}>
        {drop && (
          <div className="space-y-3">
            <p className="text-sm font-bold text-stone-800">
              {drop.status === 'APPROVED'
                ? `刪除後，${md(drop.date)} 大家改回原本的放假時間，首頁公告也會拿掉。已經看到公告的人，請另外通知。`
                : `退回後，${md(drop.date)} 維持原本的放假時間；假參可以重新提議。`}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => setDrop(null)}>先不要</Button>
              <Button variant="danger" disabled={busy} data-testid="early-drop-confirm"
                onClick={() => run(() => dropEarlyRelease(db, uid, drop), drop.status === 'APPROVED' ? `已刪除 ${md(drop.date)} 的提早放假` : `已退回 ${md(drop.date)} 的提議`)}>
                {drop.status === 'APPROVED' ? '確定刪除' : '確定退回'}
              </Button>
            </div>
          </div>
        )}
      </Sheet>
    </div>
  );
}
