import { useMemo, useState } from 'react';
import { Award, Megaphone, Undo2 } from 'lucide-react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { personName, usePersonnelList } from '../../hooks/useLedger';
import {
  grantHonorLeave, HONOR_DAY_PRESETS, HONOR_REASON_PRESETS, honorPreset, revokeHonorGrant, useHonorGrants,
  type HonorGrant, type HonorReasonKey,
} from '../../services/honorGrantService';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { currentYearTaipei, formatTaipeiDateTime } from '../../utils/taipeiTime';
import PersonTileGrid from '../people/PersonTileGrid';
import { Badge, Button, Card, Empty, Input, Notice, Segmented } from '../ui';

/**
 * 連長專屬「榮譽假核給」：額度池增加一律公開透明。
 * ① 選獎勵事由（快選）→ ② 補充說明（必填）→ ③ 給幾日 → ④ 依排組點人 → ⑤ 核給並公告全連。
 * 核給後通知本人、假參、值星，全連開 App 會跳出鼓勵畫面。
 */
export default function HonorGrantPage({ session }: PageProps) {
  const me = session.account!;
  const people = usePersonnelList(true);
  const grants = useHonorGrants();
  const thisYear = currentYearTaipei();
  const [year, setYear] = useState<number>(thisYear);
  const [cat, setCat] = useState<HonorReasonKey | null>(null);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState<number>(1);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const [revokeWhy, setRevokeWhy] = useState('');

  const active = useMemo(() => people.data.filter((p) => p.employmentStatus === 'ACTIVE'), [people.data]);
  const myName = personName(active.find((p) => p.personId === me.personId)) || '連長';
  const tiles = active.map((p) => {
    const pr = p.approvedProfile ?? p.submittedProfile;
    return { id: p.personId, dept: resolveEffectiveProfile(p).department, rank: pr.rank, name: pr.name };
  });
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const pickCat = (k: HonorReasonKey) => {
    const prev = cat ? honorPreset(cat).label : '';
    setCat(k);
    if (!reason.trim() || reason.trim() === prev) setReason(honorPreset(k).label);
  };
  const ready = cat !== null && reason.trim().length >= 2 && picked.size > 0;
  const pickedNames = active.filter((p) => picked.has(p.personId)).map((p) => personName(p));
  const yearGrants = grants.filter((g) => g.year === year);
  const totalDays = yearGrants.filter((g) => g.status === 'ACTIVE').reduce((n, g) => n + g.days, 0);

  const submit = async () => {
    if (!cat) return;
    setBusy(true); setMsg(null);
    try {
      const n = await grantHonorLeave(db, {
        people: active.filter((p) => picked.has(p.personId)).map((p) => ({ personId: p.personId, personDisplayName: personName(p), department: resolveEffectiveProfile(p).department })),
        year, days, category: cat, reason, actor: { uid: me.uid, name: myName },
      });
      setMsg({ tone: 'green', text: `🎉 已核給 ${n} 人榮譽假各 ${days} 日，並公告全連（本人、假參、值星都已通知）` });
      setPicked(new Set()); setCat(null); setReason('');
    } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const revoke = async (g: HonorGrant) => {
    setBusy(true); setMsg(null);
    try { await revokeHonorGrant(db, g, revokeWhy, me.uid); setMsg({ tone: 'green', text: `已撤銷 ${g.personDisplayName} 的榮譽假 ${g.days} 日` }); setRevokeId(null); setRevokeWhy(''); }
    catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-3" data-testid="honor-grant-page">
      <Card title={<span className="flex items-center gap-1.5"><Award size={18} className="text-amber-600" />核給榮譽假（公告全連）</span>}
        right={<Segmented ariaLabel="年度" value={year} onChange={setYear} options={[{ value: thisYear, label: `${thisYear}` }, { value: thisYear + 1, label: `${thisYear + 1}` }]} />}>
        <div className="space-y-3">
          <Notice tone="amber">榮譽假會增加額度池，為了公開透明：<b>一定要寫事由</b>，送出後全連都看得到「誰、幾日、為什麼」，並跳出鼓勵畫面。</Notice>

          <div className="text-sm font-black text-stone-800">① 為什麼獎勵？（點一個）</div>
          <div className="grid grid-cols-4 gap-1.5">
            {HONOR_REASON_PRESETS.map((p) => (
              <button key={p.key} type="button" aria-pressed={cat === p.key} onClick={() => pickCat(p.key)} data-testid={`honor-cat-${p.key}`}
                className={`flex min-h-[80px] flex-col items-center justify-center gap-1 rounded-2xl px-1 ring-2 ${cat === p.key ? 'bg-amber-500 text-white ring-amber-700 shadow' : 'bg-amber-50 text-amber-950 ring-amber-200'}`}>
                <span className="text-2xl leading-none">{p.icon}</span>
                <span className="text-xs font-black leading-tight">{p.label}</span>
              </button>
            ))}
          </div>

          <div className="text-sm font-black text-stone-800">② 事由說明（必填，全連看得到）</div>
          <Input aria-label="榮譽假事由" value={reason} maxLength={60} onChange={(e) => setReason(e.target.value)} placeholder="例：招募 3 員入營、營測驗第一名、督導零缺失" />

          <div className="text-sm font-black text-stone-800">③ 給幾日</div>
          <div className="grid grid-cols-4 gap-1.5">
            {HONOR_DAY_PRESETS.map((d) => (
              <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}
                className={`min-h-[52px] rounded-2xl text-lg font-black ring-2 ${days === d ? 'bg-brand-700 text-white ring-brand-800' : 'bg-white text-stone-800 ring-stone-200'}`}>{d} 日</button>
            ))}
          </div>

          <div className="text-sm font-black text-stone-800">④ 點要獎勵的人（已選 {picked.size} 人）</div>
          {tiles.length === 0 ? <Empty>沒有在職人員</Empty> : (
            <PersonTileGrid tiles={tiles} checkedIds={picked} onToggle={toggle} ariaPrefix="核給榮譽假" testIdPrefix="honor-person-" />
          )}

          {ready && (
            <div className="rounded-2xl bg-amber-50 p-3 text-sm ring-2 ring-amber-300" data-testid="honor-preview">
              <div className="flex items-center gap-1 font-black text-amber-950"><Megaphone size={16} />即將公告全連</div>
              <div className="mt-1 text-amber-950">🏅 {pickedNames.slice(0, 5).join('、')}{pickedNames.length > 5 ? ` 等 ${pickedNames.length} 人` : ''} 榮獲榮譽假 <b>{days} 日</b>（{honorPreset(cat!).icon} {reason.trim()}）</div>
            </div>
          )}
          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
          <Button className="w-full py-3 text-base" disabled={!ready || busy} onClick={submit} data-testid="honor-submit">
            <Award size={18} />{busy ? '處理中…' : `⑤ 核給 ${picked.size} 人各 ${days} 日並公告全連`}
          </Button>
        </div>
      </Card>

      <Card title={`${year} 年度核給紀錄`} right={<Badge tone="amber">共 {totalDays} 日</Badge>}>
        {yearGrants.length === 0 ? <Empty>這一年還沒有核給榮譽假</Empty> : (
          <ul className="space-y-1.5" data-testid="honor-grant-list">
            {yearGrants.map((g) => (
              <li key={g.id} className={`rounded-xl p-2.5 text-sm ring-1 ${g.status === 'ACTIVE' ? 'bg-amber-50/60 ring-amber-200' : 'bg-stone-50 text-stone-500 line-through ring-stone-200'}`}>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-black">{honorPreset(g.category).icon} {g.department}・{g.personDisplayName}　+{g.days} 日</span>
                  <span className="text-xs">{formatTaipeiDateTime(g.createdAtMs)}</span>
                </div>
                <div className="text-xs">{honorPreset(g.category).label}：{g.reason}{g.status === 'REVOKED' ? `（已撤銷：${g.revokeReason ?? ''}）` : ''}</div>
                {g.status === 'ACTIVE' && (revokeId === g.id ? (
                  <div className="mt-1.5 flex gap-1.5">
                    <Input aria-label="撤銷原因" value={revokeWhy} onChange={(e) => setRevokeWhy(e.target.value)} placeholder="撤銷原因（必填）" />
                    <Button variant="secondary" disabled={busy || revokeWhy.trim().length < 2} onClick={() => revoke(g)}>確定撤銷</Button>
                  </div>
                ) : (
                  <button type="button" className="mt-1 inline-flex min-h-[36px] items-center gap-1 text-xs font-bold text-red-700 underline" onClick={() => { setRevokeId(g.id); setRevokeWhy(''); }}>
                    <Undo2 size={13} />撤銷（打錯才用）
                  </button>
                ))}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
