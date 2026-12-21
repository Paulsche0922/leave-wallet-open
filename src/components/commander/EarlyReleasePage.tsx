import { useState } from 'react';
import { Clock, Megaphone, Trash2 } from 'lucide-react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { approveEarlyRelease, removeEarlyRelease, saveEarlyRelease, useEarlyReleases } from '../../services/earlyReleaseService';
import { EARLY_RELEASE_TIMES } from '../../utils/earlyReleaseEngine';
import { dowLabel, todayTaipei } from '../../utils/taipeiTime';
import type { YMD } from '../../types/models';
import { Button, Card, Empty, Input, Notice } from '../ui';

const md = (d: YMD) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}（${dowLabel(d)}）`;

/**
 * 全連提早放假（連長核定、不扣假）：例如連續假期前一天，全連 12:00 放假。
 * 連長（或代理複審管理者）設定即生效並公告；假參、管理者、副管理者可先提議，送連長核定。
 */
export default function EarlyReleasePage({ session }: PageProps) {
  const uid = session.account!.uid;
  const role = session.account!.role;
  const canApprove = role === 'commander' || (role === 'manager' && session.config.commanderDelegating);
  const all = useEarlyReleases();
  const today = todayTaipei();
  const list = all.filter((r) => r.date >= today);
  const [date, setDate] = useState<YMD>('');
  const [time, setTime] = useState('12:00');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const run = async (f: () => Promise<unknown>, ok: string) => {
    try { await f(); setMsg({ tone: 'green', text: ok }); } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
  };
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= today;

  return (
    <div className="space-y-4">
      <Card title={<span className="flex items-center gap-1.5"><Megaphone size={18} />全連提早放假（不扣假）</span>}>
        <div className="space-y-3">
          <p className="text-sm text-stone-600">例如連續假期前一天，連長宣布全連提早放假。核定後：當天原本 16:00、15:00 放假的人一律改成設定的時間放，<b>不扣任何假</b>；值星看板與點名簿自動照新時間，首頁公告全連。</p>
          <label className="block text-sm font-black text-stone-800">① 哪一天提早放？
            <Input type="date" aria-label="提早放假日期" value={date} min={today} onChange={(e) => setDate(e.target.value)} className="mt-1" />
          </label>
          <div>
            <div className="mb-1 text-sm font-black text-stone-800">② 幾點放？</div>
            <div className="grid grid-cols-3 gap-2">
              {EARLY_RELEASE_TIMES.map((t) => (
                <button key={t} type="button" aria-pressed={time === t} onClick={() => setTime(t)}
                  className={`min-h-[48px] rounded-xl text-base font-black ring-2 ${time === t ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-800 ring-stone-200'}`}>{t}</button>
              ))}
            </div>
          </div>
          <label className="block text-sm font-black text-stone-800">③ 說明（選填，例：春節連假，連長鼓勵）
            <Input aria-label="提早放假說明" value={note} maxLength={60} onChange={(e) => setNote(e.target.value)} className="mt-1" />
          </label>
          <Button className="w-full" disabled={!valid}
            onClick={() => run(() => saveEarlyRelease(db, uid, { date, departTime: time, note, canApprove }),
              canApprove ? `已核定：${md(date)} 全連 ${time} 放假，已公告全連` : `已送連長核定：${md(date)} 全連 ${time} 放假`)}>
            {canApprove ? '核定並公告全連' : '送連長核定'}
          </Button>
          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        </div>
      </Card>

      <Card title="已設定的日子">
        {list.length === 0 ? <Empty>還沒有</Empty> : (
          <ul className="divide-y divide-stone-100">
            {list.map((r) => (
              <li key={r.date} className="flex flex-wrap items-center justify-between gap-2 py-2.5" data-testid={`early-${r.date}`}>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-base font-black text-stone-900"><Clock size={16} />{md(r.date)} {r.departTime} 放假</div>
                  <div className="text-xs font-bold text-stone-500">{r.status === 'APPROVED' ? '✅ 連長已核定・不扣假' : '⏳ 待連長核定'}{r.note ? `・${r.note}` : ''}</div>
                </div>
                <div className="flex gap-2">
                  {canApprove && r.status === 'PENDING' && <Button onClick={() => run(() => approveEarlyRelease(db, uid, r.date), `已核定 ${md(r.date)}`)}>核定</Button>}
                  {(canApprove || (r.status === 'PENDING' && r.proposedBy === uid)) && (
                    <button type="button" aria-label="取消這天" onClick={() => window.confirm(`取消 ${md(r.date)} 的提早放假？`) && run(() => removeEarlyRelease(db, r.date), `已取消 ${md(r.date)}`)}
                      className="tap flex h-11 items-center gap-1 rounded-xl bg-white px-3 text-sm font-bold text-rose-700 ring-1 ring-rose-200"><Trash2 size={16} />取消</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
