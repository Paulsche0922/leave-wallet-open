import { useEffect, useState } from 'react';
import { CheckCheck, ExternalLink, Undo2 } from 'lucide-react';
import { db } from '../../config/firebase';
import { BUILTIN_CONFIRMED_2026_NOTICE, CIP_RITUAL_ANNOUNCEMENT_URL, CIP_RITUAL_PORTAL_URL } from '../../constants/indigenousTribes';
import { useNetworkTaipeiClock } from '../../hooks/useNetworkTaipeiClock';
import { saveVerifiedRitualYearNotice, unconfirmRitualYearNotice } from '../../services/ritualNoticeService';
import type { RitualYearNotice } from '../../types/models';
import { checkStandingBulletin, ritualYearsToConfirm, standingCeremoniesForYear, type CipCheck } from '../../utils/ritualStanding';
import { Button, Card, Notice, Sheet } from '../ui';

/** 假參一鍵確認下一年度祭儀日期：系統先算好、並直接到原民會網站看有沒有新公告（免費，瀏覽器直接讀） */
export default function RitualStandingCard({ notices, actorUid }: { notices: readonly RitualYearNotice[]; actorUid: string }) {
  const { today } = useNetworkTaipeiClock();
  const years = ritualYearsToConfirm(today, notices);
  // 按錯可以取消；2026 是系統內建的公告，不提供取消
  const confirmed = notices.filter((n) => n.status === 'CONFIRMED' && n.applicableYear > 2026 && n.applicableYear >= Number(today.slice(0, 4)));
  const [undo, setUndo] = useState<RitualYearNotice | null>(null);
  const [check, setCheck] = useState<CipCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(CIP_RITUAL_PORTAL_URL, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout?.(15_000) })
      .then(async (r) => (r.ok ? checkStandingBulletin(await r.text()) : { state: 'UNKNOWN' as const }))
      .catch(() => ({ state: 'UNKNOWN' as const }))
      .then((c) => { if (alive) setCheck(c); });
    return () => { alive = false; };
  }, []);

  const confirm = async (year: number) => {
    setBusy(true); setMsg(null);
    try {
      const base = BUILTIN_CONFIRMED_2026_NOTICE;
      await saveVerifiedRitualYearNotice(db, {
        applicableYear: year, title: `${base.title.replace(/（.*）$/, '')}（民國${year - 1911}年度適用）`, docNumber: base.docNumber,
        sourceUrl: CIP_RITUAL_ANNOUNCEMENT_URL, publishedDate: base.publishedDate, sourceUpdatedAt: base.sourceUpdatedAt,
        isAmendment: false, amendmentNote: '', ceremonies: standingCeremoniesForYear(year),
      }, actorUid);
      setMsg({ tone: 'green', text: `${year} 年祭儀日期已生效，可以請祭儀假了` });
    } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };

  const cancel = async (n: RitualYearNotice) => {
    setUndo(null); setBusy(true); setMsg(null);
    try {
      await unconfirmRitualYearNotice(db, n, actorUid);
      setMsg({ tone: 'green', text: `已取消確認 ${n.applicableYear} 年祭儀日期，改回待確認` });
    } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };

  if (!years.length && !confirmed.length && check?.state !== 'NEW' && !msg) return null;
  return (
    <Card title={years.length ? '祭儀日期：系統已算好，按一下確認' : '祭儀日期'}>
      <div className="space-y-3" data-testid="ritual-standing-card">
        {check === null && <p className="text-sm text-stone-600">正在到原民會網站查有沒有新公告…</p>}
        {check?.state === 'SAME' && <Notice tone="green">✓ 剛查過原民會網站，沒有新公告，現行的還是民國 115 年 7 月 9 日那一份。</Notice>}
        {check?.state === 'UNKNOWN' && <Notice tone="amber">連不到原民會網站，請自己點下面連結看有沒有新公告，再按確認。</Notice>}
        {check?.state === 'NEW' && <Notice tone="red" title="原民會有新公告，請先看內容">
          <a href={check.url} target="_blank" rel="noreferrer" className="font-bold underline">{check.title}（{check.date.replace(/-/g, '/')}）</a>
          <div className="mt-1">日期可能改了，不能直接按確認；請照新公告在下方「假參登錄／更正核對」填寫。</div>
        </Notice>}
        {years.length > 0 && check?.state !== 'NEW' && <>
          <p className="text-sm text-stone-700">現行公告只寫幾月幾日、沒有寫是哪一年。系統已照它算出各族日期（農曆也換算好了）。人事單位確認可以沿用，再按下面按鈕。</p>
          {years.map((y) => (
            <div key={y} className="space-y-2 rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
              <Button className="w-full !min-h-[52px] !text-base" disabled={busy || check === null} onClick={() => confirm(y)} data-testid={`ritual-confirm-${y}`}>
                <CheckCheck size={18} />確認 {y} 年祭儀日期
              </Button>
              <details>
                <summary className="tap flex min-h-[44px] cursor-pointer items-center text-sm font-bold text-brand-800">先看算好的日期</summary>
                <ul className="space-y-1 text-xs text-stone-700">
                  {standingCeremoniesForYear(y).map((c) => <li key={c.id}><b>{c.tribe}</b> {c.name}：{c.startDate}～{c.endDate}</li>)}
                </ul>
              </details>
            </div>
          ))}
        </>}
        {confirmed.map((n) => (
          <div key={n.applicableYear} className="space-y-2 rounded-2xl bg-emerald-50 p-3 ring-1 ring-emerald-200">
            <div className="text-base font-black text-emerald-950">{n.applicableYear} 年：已確認，可以請祭儀假</div>
            <Button variant="secondary" className="w-full !min-h-[48px] text-red-800" disabled={busy} onClick={() => setUndo(n)} data-testid={`ritual-undo-${n.applicableYear}`}>
              <Undo2 size={18} />按錯了，取消確認
            </Button>
          </div>
        ))}
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        <a href={CIP_RITUAL_PORTAL_URL} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center gap-1 text-sm font-bold text-brand-800 underline">原民會歲時祭儀專區<ExternalLink size={14} /></a>
      </div>
      <Sheet open={undo !== null} title={`取消確認 ${undo?.applicableYear ?? ''} 年祭儀日期`} onClose={() => setUndo(null)}>
        {undo && (
          <div className="space-y-3">
            <p className="text-sm font-bold text-stone-800">取消後改回「待確認」，重新確認前大家不能請 {undo.applicableYear} 年的祭儀假。已核准的祭儀假不受影響。</p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => setUndo(null)}>先不要</Button>
              <Button variant="danger" disabled={busy} onClick={() => cancel(undo)} data-testid="ritual-undo-confirm">確定取消</Button>
            </div>
          </div>
        )}
      </Sheet>
    </Card>
  );
}
