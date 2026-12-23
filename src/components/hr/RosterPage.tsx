import { useMemo, useState } from 'react';
 import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver'; import { compareDepartment } from '../../utils/departmentOrder';
import { CheckCheck, ClipboardPen, KeyRound, KeySquare, Pencil, Plus, Search, Wallet } from 'lucide-react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { useAccounts, useAllOpenings, usePersonnelList, personName } from '../../hooks/useLedger';
import { go } from '../../hooks/useHashRoute';
import { activeDutyRole, can, dutyForAccount } from '../../utils/rbacGuard';
import ResetCodeButton from './ResetCodeButton';
import { approvePersons, issuePersonActivationCodes, type IssuedCode } from '../../services/personnelService';
import { approveOpenings } from '../../services/ledgerService';
import { RANK_TIER_LABELS, ROLE_LABELS } from '../../constants/leaveTypes';
import type { Personnel, RankTier } from '../../types/models';
import { Badge, Button, Card, Empty, Input, Notice, Segmented, Sheet } from '../ui';
import PersonTileGrid from '../people/PersonTileGrid';
import PersonCreateSheet from './PersonCreateSheet';
import { openOpeningEntryFor } from './openingEntryLink';
import PersonEditSheet from './PersonEditSheet';
import ReenlistStatusCard from './ReenlistStatusCard';
import { rocDateText } from '../../utils/rocDate';
import { formatTaipeiDateTime } from '../../utils/taipeiTime';
import { MANUAL_OPENING_COMFORT_MAX_YEAR } from '../../utils/annualComfortQuotaResolver';

/** 全連動態名冊：人數一律由目前 ACTIVE 現員即時計算，不設上限 */
export default function RosterPage({ session }: PageProps) {
  const isCmd = session.account!.role === 'commander';
  const canProxy = can(session.roles, 'PROXY_CREATE');
  const canViewOthers = can(session.roles, 'VIEW_OTHERS_LEAVE');
  const list = usePersonnelList(true);
  const accounts = useAccounts(true);
  const openings = useAllOpenings(true);
  const [q, setQ] = useState('');
  const [tier, setTier] = useState<RankTier | ''>('');
  const [status, setStatus] = useState<'ACTIVE' | 'PENDING' | 'ARCHIVED' | 'ALL'>('ACTIVE');
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [codes, setCodes] = useState<IssuedCode[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [editingPerson, setEditingPerson] = useState<Personnel | null>(null);
  const [busy, setBusy] = useState(false);
  const [openPerson, setOpenPerson] = useState<Personnel | null>(null);

  const active = list.data.filter((p) => p.employmentStatus === 'ACTIVE');
  const byTier = (t: RankTier) => active.filter((p) => (p.approvedProfile ?? p.submittedProfile).rankTier === t).length;
  const bound = new Set(accounts.data.map((a) => a.personId));
  const pendingPersons = active.filter((p) => p.approvalStatus === 'PENDING');
  const pendingOpenings = openings.data.filter((o) => o.status === 'PENDING' && o.year <= MANUAL_OPENING_COMFORT_MAX_YEAR);

  const shown = useMemo(() => list.data.filter((p) => {
    const pr = p.approvedProfile ?? p.submittedProfile;
    if (status === 'ACTIVE' && p.employmentStatus !== 'ACTIVE') return false;
    if (status === 'PENDING' && p.approvalStatus !== 'PENDING') return false;
    if (status === 'ARCHIVED' && p.employmentStatus === 'ACTIVE') return false;
    if (tier && pr.rankTier !== tier) return false;
    const s = q.trim();
    return !s || pr.name.includes(s) || pr.rank.includes(s) || p.phone.includes(s);
  }).sort((a, b) => compareDepartment(resolveEffectiveProfile(a).department, resolveEffectiveProfile(b).department) || personName(a).localeCompare(personName(b), 'zh-Hant')), [list.data, status, tier, q]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'green', text: await fn() }); } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const approveAll = () => run(async () => {
    const r = await approvePersons(db, pendingPersons, session.account!.uid);
    return `整批核定完成：成功 ${r.successCount} 筆、失敗 ${r.failureCount} 筆（${r.batchesCommitted} 批寫入）`;
  });
  const approveOpeningAll = () => run(async () => {
    const r = await approveOpenings(db, pendingOpenings, session.account!.uid);
    return `期初額度核定：成功 ${r.successCount} 筆、失敗 ${r.failureCount} 筆`;
  });
  const issue = (persons: Personnel[]) => run(async () => {
    const { issued, report } = await issuePersonActivationCodes(db, persons, session.account!.uid);
    setCodes(issued);
    return `已產生 ${report.successCount} 組開通碼（72 小時內有效、一次性），失敗 ${report.failureCount} 組`;
  });
  const unboundShown = shown.filter((p) => !bound.has(p.personId) && p.employmentStatus === 'ACTIVE');

  return (
    <>
      <Card title="全連現員（動態）">
        <div className="grid grid-cols-4 gap-2 text-center">
          {[['應到總數', active.length], ['軍官', byTier('OFFICER')], ['士官', byTier('NCO')], ['士兵', byTier('ENLISTED')]].map(([l, v]) => (
            <div key={l} className="rounded-xl bg-brand-50 p-2"><div className="text-xl font-black text-brand-800">{v}</div><div className="text-xs text-stone-600">{l}</div></div>
          ))}
        </div>
        <p className="mt-2 text-xs text-stone-500">依目前 ACTIVE 在職現員即時統計；離職／離退封存自動移出。</p>
      </Card>

      {canProxy && (
        <button type="button" onClick={() => go('people', 'opening')} data-testid="roster-opening-shortcut"
          className="tap flex min-h-[60px] w-full items-center justify-between gap-2 rounded-2xl bg-amber-50 p-3 text-left ring-2 ring-amber-300">
          <span><span className="block text-base font-black text-amber-900">📝 第一次使用？幫弟兄填期初假數</span>
            <span className="block text-xs font-semibold text-amber-800">點人名、照紙本假卡填慰勞假／補假／榮譽假剩餘，不用重匯名冊 ➔</span></span>
        </button>
      )}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {isCmd && (pendingPersons.length > 0 || pendingOpenings.length > 0) && (
        <Card title="連長複審匣">
          <div className="flex flex-col gap-2 sm:flex-row">
            {pendingPersons.length > 0 && <Button onClick={approveAll} disabled={busy}><CheckCheck size={18} />基本資料整批核定（{pendingPersons.length} 人）</Button>}
            {pendingOpenings.length > 0 && <Button variant="secondary" onClick={approveOpeningAll} disabled={busy}>期初額度整批核定（{pendingOpenings.length} 筆）</Button>}
          </div>
        </Card>
      )}

      <Card title={`名冊（${shown.length} 人）`} right={canProxy && <Button onClick={() => setCreating(true)}><Plus size={18} />單筆代建檔</Button>}>
        <div className="mb-3 space-y-2">
          <label className="relative block">
            <Search size={16} className="absolute left-3 top-3.5 text-stone-400" />
            <Input aria-label="搜尋" className="pl-9" placeholder="姓名、階級、手機" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <Segmented<RankTier | ''> ariaLabel="官士兵" value={tier} onChange={setTier}
            options={[{ value: '', label: '全部' }, ...Object.entries(RANK_TIER_LABELS).map(([k, v]) => ({ value: k as RankTier, label: v }))]} />
          <Segmented<typeof status> ariaLabel="狀態" value={status} onChange={setStatus}
            options={[{ value: 'ACTIVE', label: '在職' }, { value: 'PENDING', label: '待核定' }, { value: 'ARCHIVED', label: '封存' }, { value: 'ALL', label: '全部' }]} />
          {canProxy && unboundShown.length > 0 && (
            <Button variant="secondary" className="w-full" disabled={busy} onClick={() => issue(unboundShown)}><KeyRound size={16} />為未開通者產生開通碼（{unboundShown.length}）</Button>
          )}
          {(isCmd || session.account!.role === 'hr') && (
            <Button variant="secondary" className="w-full" onClick={() => go(isCmd ? 'admin' : 'people', 'password')} data-testid="roster-goto-password-reset">
              <KeySquare size={16} />協助重設密碼／查重設紀錄
            </Button>
          )}
        </div>
        {list.error && <Notice tone="red">{list.error}</Notice>}
        {shown.length === 0 ? <Empty>{list.loading ? '載入中…' : '沒有符合的人員'}</Empty> : (
          <>
            <p className="mb-2 text-xs font-bold text-stone-500">點姓名格子看資料、編輯、開通碼或存摺</p>
            <PersonTileGrid single testId="roster-grid" testIdPrefix="roster-person-" ariaPrefix="打開" checkedIds={new Set<string>()}
              onToggle={(id) => setOpenPerson(list.data.find((p) => p.personId === id) ?? null)}
              tiles={shown.map((p) => {
                const pr = p.approvedProfile ?? p.submittedProfile;
                const tag = p.employmentStatus !== 'ACTIVE' ? '封存' : p.approvalStatus !== 'APPROVED' ? '待核定' : !bound.has(p.personId) ? '未開通' : undefined;
                return { id: p.personId, dept: pr.department, rank: pr.rank, name: pr.name, tag };
              })} />
          </>
        )}
      </Card>

      <PersonCreateSheet open={creating} onClose={() => setCreating(false)} actor={{ uid: session.account!.uid, role: session.account!.role }} existingPhones={new Set(list.data.map((p) => p.phone))} />
      <PersonEditSheet person={editingPerson} actor={{ uid: session.account!.uid, role: session.account!.role }} onClose={() => setEditingPerson(null)}
        onSaved={(text) => { setMsg({ tone: 'green', text }); setEditingPerson(null); }} />
      <Sheet open={openPerson !== null} title={openPerson ? personName(openPerson) : ''} onClose={() => setOpenPerson(null)}>
        {openPerson && (() => {
          const p = openPerson;
          const pr = p.approvedProfile ?? p.submittedProfile;
          return (
            <div className="space-y-3" data-testid="roster-person-sheet">
              <div className="rounded-xl bg-white p-3 text-sm ring-1 ring-stone-200">
                <div className="text-lg font-black">{pr.rank} {pr.name}</div>
                <div className="mt-1 text-stone-600">{pr.department}・{RANK_TIER_LABELS[pr.rankTier]}・退伍 {pr.expectedDischargeDate || '未填'}</div>
                <div className="text-stone-600">志願役／初任官生效日：{pr.commissionDate ? rocDateText(pr.commissionDate) : '未填'}</div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  <Badge tone="blue">{pr.serviceType === 'VOLUNTEER' ? '志願役' : '義務役'}</Badge>
                  {pr.isIndigenous && pr.indigenousTribe && <Badge tone="violet">{pr.indigenousTribe}</Badge>}
                  {p.approvalStatus !== 'APPROVED' && <Badge tone="amber">待核定</Badge>}
                  {!bound.has(p.personId) && <Badge>未開通</Badge>}
                  {p.employmentStatus !== 'ACTIVE' && <Badge tone="red">封存</Badge>}
                </div>
              </div>
              <ReenlistStatusCard key={p.personId} personId={p.personId} profile={pr} />
              <div className="grid grid-cols-1 gap-2">
                {canProxy && p.employmentStatus === 'ACTIVE' && (
                  <Button aria-label={`填 ${pr.name} 的假數`} data-testid="roster-backfill" onClick={() => { setOpenPerson(null); openOpeningEntryFor(p.personId); }}>
                    <ClipboardPen size={18} />填假數（剩餘／已請）{isCmd ? '' : '・送連長核定'}
                  </Button>
                )}
                {canProxy && p.employmentStatus === 'ACTIVE' && (
                  <Button variant="secondary" aria-label={`編輯 ${pr.name} 基本資料`} disabled={busy} onClick={() => {
                    setOpenPerson(null); setEditingPerson(p);
                  }}><Pencil size={17} />編輯基本資料</Button>
                )}
                {canProxy && !bound.has(p.personId) && p.employmentStatus === 'ACTIVE' && (
                  <Button variant="secondary" aria-label={`產生 ${pr.name} 開通碼`} disabled={busy} onClick={() => { setOpenPerson(null); issue([p]); }}><KeyRound size={18} />產生開通碼</Button>
                )}
                {(isCmd || session.account!.role === 'hr') && p.employmentStatus === 'ACTIVE' && bound.has(p.personId) && (() => {
                  const acct = accounts.data.find((a) => a.personId === p.personId);
                  if (!acct) return null;
                  if (acct.uid === session.account!.uid) {
                    return <Notice tone="stone">自己的密碼請回首頁最下方按「改密碼」。</Notice>;
                  }
                  if (!isCmd && acct.role !== 'member') {
                    return <Notice tone="amber">此帳號為管理職（{ROLE_LABELS[acct.role]}），假參無法產生重設碼，請找連長協助。</Notice>;
                  }
                  if (!p.accountUid || p.accountUid !== acct.uid) {
                    return <Notice tone="red">此人帳號綁定資料不一致，請重新整理後再試。</Notice>;
                  }
                  const d = activeDutyRole(acct.uid, dutyForAccount(session.duty, acct.uid, p.personId));
                  return (
                    <ResetCodeButton key={p.personId} person={p} name={`${pr.rank} ${pr.name}`} actorUid={session.account!.uid} canAll={isCmd} variant="primary" dutyRoleLabel={d ? ROLE_LABELS[d] : null} />
                  );
                })()}
                {canViewOthers && <Button variant="secondary" aria-label={`查看 ${pr.name} 存摺`} onClick={() => go('wallet', p.personId)}><Wallet size={18} />查看存摺</Button>}
              </div>
            </div>
          );
        })()}
      </Sheet>
      <Sheet open={codes !== null} title="開通碼（請當面交付本人）" onClose={() => setCodes(null)}>
        <Notice tone="amber">有效期限至 {formatTaipeiDateTime(Date.now() + 72 * 3_600_000)}，每組只能使用一次。關閉後無法再次顯示。</Notice>
        <ul className="mt-3 divide-y divide-stone-200 rounded-xl bg-white">
          {codes?.map((c) => {
            const p = list.data.find((x) => x.personId === c.personId);
            return <li key={c.code} className="flex justify-between gap-2 p-3"><span>{personName(p)}</span><code className="font-mono text-base font-bold tracking-wider">{c.code}</code></li>;
          })}
        </ul>
      </Sheet>
    </>
  );
}
