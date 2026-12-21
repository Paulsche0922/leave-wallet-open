import { useEffect, useState } from 'react';
import { Ban, Check, Copy, Timer, Users } from 'lucide-react';
import { db } from '../../config/firebase';
import { createSharedInviteCode, revokeActivation } from '../../services/adminService';
import type { Account, Activation } from '../../types/models';
import { activeSharedInvites, hoursUntil, remainingText, sharedInviteText } from '../../utils/sharedInvite';
import { formatTaipeiDateTime } from '../../utils/taipeiTime';
import { Button, Card, Field, Input, Notice } from '../ui';

const CHOICES = [{ v: '1', label: '1 小時' }, { v: '24', label: '1 天' }, { v: '72', label: '3 天' }, { v: '168', label: '7 天' }, { v: 'PICK', label: '自己選時間' }];

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); } catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
}

/** 全連共用邀請碼：一組碼大家都能用，時間到自動失效，也可隨時註銷 */
export default function SharedInviteCard({ actorUid, acts, accounts, nameOf }: {
  actorUid: string; acts: Activation[]; accounts: Account[]; nameOf: (uid: string) => string;
}) {
  const [now, setNow] = useState(() => Date.now());
  const [pick, setPick] = useState('72');
  const [until, setUntil] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 20_000); return () => window.clearInterval(t); }, []);

  const active = activeSharedInvites(acts, now);
  const past = acts.filter((a) => a.type === 'SHARED_REGISTER' && !active.includes(a)).sort((x, y) => y.expiresAtMs - x.expiresAtMs);
  const joined = (code: string) => accounts.filter((a) => a.activationCode === code);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'green', text: await fn() }); } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); setNow(Date.now()); }
  };
  const create = () => run(async () => {
    const r = pick === 'PICK' ? hoursUntil(until, Date.now()) : { hours: Number(pick), error: null };
    if (r.hours === null) throw new Error(r.error ?? '請選時間');
    await createSharedInviteCode(db, actorUid, r.hours);
    return '已產生，按「複製」貼到群組就好';
  });
  const revoke = (code: string) => {
    if (!window.confirm('確定註銷這組共用邀請碼？註銷後沒開通的人就不能再用；已經開通的人不受影響。')) return;
    void run(async () => { await revokeActivation(db, actorUid, code); return '已註銷，這組碼不能再用了'; });
  };
  const copy = async (a: Activation) => {
    await copyText(sharedInviteText(window.location.origin, a));
    setCopied(a.code); window.setTimeout(() => setCopied(null), 2000);
  };
  const nameList = (code: string) => joined(code).map((a) => nameOf(a.uid)).join('、');

  return (
    <Card title={<span className="flex items-center gap-1.5"><Users size={18} />全連共用邀請碼</span>}>
      <div data-testid="shared-invite" className="space-y-3">
        {active.length === 0 && (
          <>
            <p className="text-sm text-stone-600">一組碼大家都能用，不限人數；時間到自動失效。</p>
            <div>
              <div className="mb-1.5 text-sm font-black">① 選可以用多久</div>
              <div className="grid grid-cols-2 gap-2">
                {CHOICES.map((c) => (
                  <button key={c.v} type="button" aria-pressed={pick === c.v} onClick={() => setPick(c.v)}
                    className={`min-h-[52px] rounded-xl text-sm font-black ring-2 last:col-span-2 ${pick === c.v ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-800 ring-stone-200'}`}>
                    {pick === c.v ? '✓ ' : ''}{c.label}
                  </button>
                ))}
              </div>
              {pick === 'PICK' && (
                <div className="mt-2">
                  <Field label="什麼時候失效" hint="最長 7 天"><Input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} /></Field>
                </div>
              )}
            </div>
            <Button className="w-full" disabled={busy} onClick={create}>{busy ? '產生中…' : '② 產生共用邀請碼'}</Button>
          </>
        )}
        {active.map((a) => (
          <div key={a.code} className="space-y-3 rounded-2xl bg-emerald-50 p-3 ring-1 ring-emerald-200">
            <div className="text-center">
              <code className="block break-all font-mono text-2xl font-black tracking-wider text-emerald-900">{a.code}</code>
              <div className="mt-1 flex items-center justify-center gap-1 text-sm font-bold text-emerald-800"><Timer size={16} />還剩 {remainingText(a.expiresAtMs, now)}</div>
              <div className="text-xs text-stone-600">{formatTaipeiDateTime(a.expiresAtMs)} 自動失效</div>
            </div>
            <Button className="w-full" onClick={() => copy(a)}>{copied === a.code ? <><Check size={18} />已複製，去群組貼上</> : <><Copy size={18} />複製邀請碼和連結</>}</Button>
            <details className="rounded-xl bg-white ring-1 ring-stone-200">
              <summary className="flex min-h-[44px] cursor-pointer items-center px-3 text-sm font-bold">已有 {joined(a.code).length} 人用這組開通</summary>
              <p className="px-3 pb-3 text-sm">{nameList(a.code) || '還沒有人開通'}</p>
            </details>
            <Button variant="secondary" className="w-full" disabled={busy} onClick={() => revoke(a.code)}><Ban size={16} />立即註銷</Button>
          </div>
        ))}
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        <Notice tone="blue">用這組碼開通的人，資料一樣要你核定才生效。假參已建檔的人，請用「全連名冊」的個人開通碼，才不會多一筆。</Notice>
        {past.length > 0 && (
          <details className="rounded-xl ring-1 ring-stone-200">
            <summary className="flex min-h-[44px] cursor-pointer items-center px-3 text-sm font-bold">以前的共用碼（{past.length}）</summary>
            <ul className="divide-y divide-stone-100 px-3 pb-2 text-sm">
              {past.slice(0, 20).map((a) => (
                <li key={a.code} className="py-2">
                  <code className="font-mono font-bold text-stone-500 line-through">{a.code}</code> <span className="text-xs text-stone-500">{a.revoked ? '已註銷' : `${formatTaipeiDateTime(a.expiresAtMs)} 到期`}・{joined(a.code).length} 人開通</span>
                  {joined(a.code).length > 0 && <div className="text-xs">{nameList(a.code)}</div>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </Card>
  );
}
