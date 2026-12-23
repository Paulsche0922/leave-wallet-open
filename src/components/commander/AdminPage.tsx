import { DEFAULT_UNIT_NAME } from '../../utils/dutySmsReport';
import { useMemo, useState } from 'react';
import { Check, Copy, KeyRound, KeySquare, ShieldCheck, UserCog } from 'lucide-react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { go } from '../../hooks/useHashRoute';
import { useAccounts, useActivations, usePersonnelList, personName } from '../../hooks/useLedger';
import { assignRole, createInviteCodes, revokeActivation, setDutyMembers, setUnitDisplayName } from '../../services/adminService';
import { ASSIGNABLE_ROLES, ROLE_LABELS } from '../../constants/leaveTypes';
import { activeDutyRole, dutyForAccount } from '../../utils/rbacGuard';
import { formatTaipeiDateTime } from '../../utils/taipeiTime';
import { inviteLink } from '../../utils/inviteLink';
import SharedInviteCard from './SharedInviteCard';
import ResetCodeButton from '../hr/ResetCodeButton';
import { Button, Card, Empty, Field, Input, Notice, Select, Sheet } from '../ui';
import PersonTileGrid from '../people/PersonTileGrid';


/** 連長設定：角色權限、值星輪替（與帳號分離）、連隊邀請碼（共用碼／單人碼） */
export default function AdminPage({ session }: PageProps) {
  const me = session.account!;
  const accounts = useAccounts(true);
  const list = usePersonnelList(true);
  const acts = useActivations(true);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [q, setQ] = useState('');
  const duty = session.duty;
  const [inviteN, setInviteN] = useState('5');
  const [ttl, setTtl] = useState('72');
  const [newCodes, setNewCodes] = useState<string[]>([]);
  const [openUid, setOpenUid] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [unitName, setUnitName] = useState<string>(() => session.config.unitDisplayName ?? '');

  const personOf = (pid: string) => list.data.find((p) => p.personId === pid);
  const rows = useMemo(() => accounts.data
    .map((a) => ({ a, name: personName(personOf(a.personId)) }))
    .filter((r) => !q.trim() || r.name.includes(q.trim()))
    .sort((x, y) => ASSIGNABLE_ROLES.indexOf(x.a.role) - ASSIGNABLE_ROLES.indexOf(y.a.role) || x.name.localeCompare(y.name, 'zh-Hant')),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [accounts.data, list.data, q]);
  const openRow = rows.find((r) => r.a.uid === openUid) ?? accounts.data.filter((a) => a.uid === openUid).map((a) => ({ a, name: personName(personOf(a.personId)) }))[0] ?? null;
  const invites = acts.data.filter((a) => a.type === 'SELF_REGISTER' && !a.usedBy && !a.revoked && a.expiresAtMs > Date.now());
  // 已被拿去開通的碼：誰用的、什麼時候用的（每組碼只能用一次，用過就不會出現在「有效中」）
  const used = acts.data.filter((a) => a.usedBy).sort((x, y) => (y.usedAtMs ?? 0) - (x.usedAtMs ?? 0));
  const usedName = (uid: string | null) => { const a = accounts.data.find((x) => x.uid === uid); return a ? personName(personOf(a.personId)) : '（帳號已不存在）'; };
  const inviteText = (codes: { code: string; expiresAtMs?: number }[]) => [
    '休假存摺開通邀請碼（每組限一人使用）',
    ...codes.map((c) => `${c.code}${c.expiresAtMs ? `（${formatTaipeiDateTime(c.expiresAtMs)} 前有效）` : ''}\n👉 點這裡直接開通（邀請碼已自動帶入）：${inviteLink(window.location.origin, c.code)}`),
    '開通方式：點上面自己那一組的連結，填手機號碼、自設密碼即可（不用再複製邀請碼）。',
  ].join('\n');
  const copy = async (key: string, text: string) => {
    try { await navigator.clipboard.writeText(text); } catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    setCopied(key); window.setTimeout(() => setCopied((k) => (k === key ? null : k)), 2000);
  };
  const run = async (fn: () => Promise<string>) => {
    setMsg(null);
    try { setMsg({ tone: 'green', text: await fn() }); } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
  };
  const acctOpt = (uid: string) => accounts.data.find((a) => a.uid === uid);
  type DutyPick = '' | 'duty_officer' | 'duty_nco';
  const dutyFor = (uid: string) => dutyForAccount(duty, uid, acctOpt(uid)?.personId ?? '');
  const dutyOf = (uid: string): DutyPick => { const d = dutyFor(uid); return d?.dutyOfficerUids.includes(uid) ? 'duty_officer' : d?.dutyNcoUids.includes(uid) ? 'duty_nco' : ''; };
  const officerCount = duty?.dutyOfficerUids.length ?? 0;
  const ncoCount = duty?.dutyNcoUids.length ?? 0;
  /** 單人切換值星身分：有就開值星看板，沒有就收回（可多位值星官、多位值星班長） */
  const setDutyFor = (uid: string, name: string, pick: DutyPick) => run(async () => {
    const member = (u: string) => { const a = acctOpt(u); return a ? [{ uid: u, personId: a.personId }] : []; };
    // 同一人的舊帳號（重設密碼前）一併拿掉
    const pid = acctOpt(uid)?.personId;
    const keep = (u: string) => u !== uid && acctOpt(u)?.personId !== pid;
    const officers = (duty?.dutyOfficerUids ?? []).filter(keep).flatMap(member);
    const ncos = (duty?.dutyNcoUids ?? []).filter(keep).flatMap(member);
    if (pick === 'duty_officer') officers.push(...member(uid));
    if (pick === 'duty_nco') ncos.push(...member(uid));
    await setDutyMembers(db, me.uid, { officers, ncos });
    return pick ? `${name} 已開啟${ROLE_LABELS[pick]}身分（多出值星看板）` : `${name} 已收回值星身分`;
  });

  return (
    <>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Card title="回報簡訊連隊抬頭">
        {/* 說明放在整列下面，按鈕才會跟輸入框對齊 */}
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field label={`顯示名稱（未填預設「${DEFAULT_UNIT_NAME}」）`}>
              <Input value={unitName} onChange={(e) => setUnitName(e.target.value)} maxLength={20} placeholder={DEFAULT_UNIT_NAME} />
            </Field>
          </div>
          <Button className="shrink-0 self-end" onClick={() => run(async () => { await setUnitDisplayName(db, me.uid, unitName, session.config); return `已儲存連隊抬頭：${unitName.trim() || DEFAULT_UNIT_NAME}`; })}>儲存</Button>
        </div>
        <p className="mt-1.5 text-xs text-stone-500">顯示於值星一鍵複製回報簡訊第一行</p>
      </Card>
      <Card
        title={<span className="flex items-center gap-1.5"><UserCog size={18} />角色權限與值星身分（{accounts.data.length} 個已開通帳號）</span>}
        right={<Button variant="secondary" onClick={() => go('admin', 'password')}><KeySquare size={16} />密碼重設與紀錄</Button>}
      >
        <p className="mb-2 flex items-start gap-1.5 text-xs text-stone-600"><ShieldCheck size={14} className="mt-0.5 shrink-0" /><span>值星身分：目前值星官 {officerCount} 人、值星班長 {ncoCount} 人。點姓名格子選「值星官」或「值星班長」即開啟值星看板，選「無」即收回；固定有效，不用每週改，沿用原帳號密碼。</span></p>
        <Input aria-label="搜尋帳號" placeholder="搜尋姓名" value={q} onChange={(e) => setQ(e.target.value)} />
        <p className="mt-2 text-xs font-bold text-stone-500">點姓名格子設定角色與值星（格子下方小字＝目前身分）</p>
        <div className="mt-1.5">
          <PersonTileGrid single testId="role-grid" testIdPrefix="role-person-" ariaPrefix="設定身分" checkedIds={new Set<string>()}
            onToggle={(uid) => setOpenUid(uid)}
            tiles={rows.map(({ a, name }) => {
              const pr = personOf(a.personId)?.approvedProfile ?? personOf(a.personId)?.submittedProfile;
              const d = activeDutyRole(a.uid, dutyFor(a.uid));
              const tag = [a.role !== 'member' ? ROLE_LABELS[a.role] : '', d ? ROLE_LABELS[d] : ''].filter(Boolean).join('＋');
              return { id: a.uid, dept: pr?.department ?? '未分組', rank: pr?.rank ?? '', name: pr?.name ?? name, tag: tag || undefined };
            })} />
        </div>
        <p className="mt-2 text-xs text-stone-500">連長不可變更自己的角色。管理者、副管理者、假參僅能檢視本頁以外的功能。</p>
      </Card>

      <SharedInviteCard actorUid={me.uid} acts={acts.data} accounts={accounts.data} nameOf={usedName} />

      <Card title={<span className="flex items-center gap-1.5"><KeyRound size={18} />單人邀請碼（一組限一人）</span>}>
        <Notice tone="blue">只想給特定某個人時才用這裡；給全連用上面的「全連共用邀請碼」就好。已代建檔的人員請改在「全連名冊」產生專屬開通碼。</Notice>
        <div className="mt-3 flex items-end gap-2">
          <Field label="組數"><Input inputMode="numeric" value={inviteN} onChange={(e) => setInviteN(e.target.value)} /></Field>
          <Field label="有效時間">
            <Select value={ttl} onChange={(e) => setTtl(e.target.value)}><option value="24">24 小時</option><option value="72">72 小時</option><option value="168">7 天</option></Select>
          </Field>
          <Button onClick={() => run(async () => { const c = await createInviteCodes(db, me.uid, Number(inviteN), Number(ttl)); setNewCodes(c); return `已產生 ${c.length} 組邀請碼`; })}>產生</Button>
        </div>
        {newCodes.length > 0 && <div className="mt-2 rounded-xl bg-amber-50 p-3 font-mono text-sm">{newCodes.join('　')}</div>}
        <div className="mt-4 flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold">有效中的邀請碼（{invites.length}）</h3>
          {invites.length > 0 && (
            <Button aria-label="一鍵複製全部邀請碼" onClick={() => copy('ALL', inviteText(invites))}>
              {copied === 'ALL' ? <><Check size={16} />已複製</> : <><Copy size={16} />一鍵複製全部</>}
            </Button>
          )}
        </div>
        {invites.length === 0 ? <Empty>無</Empty> : (
          <ul className="divide-y divide-stone-100 text-sm">
            {invites.map((a) => (
              <li key={a.code} className="flex flex-wrap items-center justify-between gap-1 py-2">
                <span><code className="font-mono font-bold">{a.code}</code> <span className="text-xs text-stone-500">至 {formatTaipeiDateTime(a.expiresAtMs)}</span></span>
                <span className="flex shrink-0 gap-1">
                  <Button variant="secondary" aria-label={`複製 ${a.code}`} onClick={() => copy(a.code, inviteText([a]))}>
                    {copied === a.code ? <><Check size={15} />已複製</> : <><Copy size={15} />複製</>}
                  </Button>
                  <Button variant="ghost" onClick={() => run(async () => { await revokeActivation(db, me.uid, a.code); return '已撤銷'; })}>撤銷</Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <details className="group mt-4 rounded-xl ring-1 ring-stone-200" data-testid="used-invites">
          <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between px-3 text-sm font-bold">
            已使用的開通碼／邀請碼（{used.length}）<span className="text-xs text-stone-500 group-open:hidden">點開看誰用了</span>
          </summary>
          {used.length === 0 ? <div className="px-3 pb-3"><Empty>還沒有人用過</Empty></div> : (
            <ul className="divide-y divide-stone-100 px-3 pb-2 text-sm">
              {used.slice(0, 50).map((a) => (
                <li key={a.code} className="flex flex-wrap items-center justify-between gap-1 py-2" data-testid={`used-${a.code}`}>
                  <span><code className="font-mono font-bold text-stone-500 line-through">{a.code}</code> <span className="text-xs text-stone-500">{a.type === 'SELF_REGISTER' ? '邀請碼' : '個人開通碼'}</span></span>
                  <span className="text-xs"><b className="text-stone-900">{usedName(a.usedBy)}</b>{a.usedAtMs ? `・${formatTaipeiDateTime(a.usedAtMs)} 開通` : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </details>
      </Card>

      <Sheet open={openRow !== null} title={openRow ? `設定身分：${openRow.name}` : ''} onClose={() => setOpenUid(null)}>
        {openRow && (
          <div className="space-y-4" data-testid="role-sheet">
            <div>
              <div className="mb-1.5 text-sm font-black">角色權限{openRow.a.uid === me.uid && <span className="ml-1 text-xs font-bold text-stone-500">（連長不可變更自己的角色）</span>}</div>
              <div className="grid grid-cols-2 gap-2">
                {ASSIGNABLE_ROLES.map((r) => (
                  <button key={r} type="button" disabled={openRow.a.uid === me.uid} aria-pressed={openRow.a.role === r}
                    onClick={() => (r !== 'commander' || window.confirm(`確定把 ${openRow.name} 設為連長？`)) && run(async () => { await assignRole(db, me, openRow.a.uid, r); return `${openRow.name} 已設為 ${ROLE_LABELS[r]}`; })}
                    className={`min-h-[52px] rounded-xl text-sm font-black ring-2 disabled:opacity-50 ${openRow.a.role === r ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-800 ring-stone-200'}`}>
                    {openRow.a.role === r ? '✓ ' : ''}{ROLE_LABELS[r]}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-sm font-black">值星身分（固定有效，沿用原密碼）</div>
              <div className="grid grid-cols-3 gap-2">
                {([['', '無'], ['duty_officer', '值星官'], ['duty_nco', '值星班長']] as [DutyPick, string][]).map(([v, label]) => (
                  <button key={label} type="button" aria-pressed={dutyOf(openRow.a.uid) === v} onClick={() => setDutyFor(openRow.a.uid, openRow.name, v)}
                    className={`min-h-[52px] rounded-xl text-sm font-black ring-2 ${dutyOf(openRow.a.uid) === v ? 'bg-violet-700 text-white ring-violet-800' : 'bg-white text-stone-800 ring-stone-200'}`}>
                    {dutyOf(openRow.a.uid) === v ? '✓ ' : ''}{label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-sm font-black">協助重設密碼（忘記密碼）</div>
              {(() => {
                const targetPerson = personOf(openRow.a.personId);
                const targetDuty = activeDutyRole(openRow.a.uid, dutyFor(openRow.a.uid));
                if (openRow.a.uid === me.uid) {
                  return <Notice tone="stone">自己的密碼請回首頁最下方按「改密碼」；若忘記密碼請於電腦執行 <code>npm run reset:password</code>。</Notice>;
                }
                if (!targetPerson || targetPerson.employmentStatus !== 'ACTIVE') {
                  return <Notice tone="stone">此人員非在職狀態，無法產生重設碼。</Notice>;
                }
                if (targetPerson.accountUid !== openRow.a.uid) {
                  return <Notice tone="red">此人帳號綁定資料不一致，請重新整理後再試。</Notice>;
                }
                return (
                  <ResetCodeButton
                    key={targetPerson.personId}
                    person={targetPerson}
                    name={openRow.name}
                    actorUid={me.uid}
                    canAll
                    variant="primary"
                    dutyRoleLabel={targetDuty ? ROLE_LABELS[targetDuty] : null}
                  />
                );
              })()}
            </div>
            {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
            <Button className="w-full" onClick={() => setOpenUid(null)}>完成</Button>
          </div>
        )}
      </Sheet>
    </>
  );
}
