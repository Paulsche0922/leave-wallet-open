import { useMemo, useState } from 'react';
import { Ban, KeyRound, KeySquare, Search } from 'lucide-react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { ROLE_LABELS } from '../../constants/leaveTypes';
import { go } from '../../hooks/useHashRoute';
import { personName, useAccounts, usePasswordResets, usePersonnelList } from '../../hooks/useLedger';
import {
  maskResetCode, resetRecordStatus, revokePasswordResetCode, type PasswordResetRecord, type ResetCodeStatus,
} from '../../services/passwordResetService';
import type { Account, Personnel } from '../../types/models';
import { activeDutyRole, dutyForAccount } from '../../utils/rbacGuard';
import { formatTaipeiDateTime } from '../../utils/taipeiTime';
import PersonTileGrid from '../people/PersonTileGrid';
import { Badge, Button, Card, Empty, Input, Notice, Segmented, Sheet } from '../ui';
import ResetCodeButton from './ResetCodeButton';

const STATUS_META: Record<ResetCodeStatus, { label: string; tone: 'amber' | 'green' | 'stone' | 'red' }> = {
  ACTIVE: { label: '有效中', tone: 'amber' },
  USED: { label: '已使用', tone: 'green' },
  REVOKED: { label: '已撤銷', tone: 'stone' },
  EXPIRED: { label: '已過期', tone: 'red' },
};

/**
 * 協助重設密碼與重設紀錄查詢（連長與假參共用）：
 * - 系統不儲存密碼明文，無法查原密碼；改以 12 碼一次性「重設碼」協助本人自設新密碼。
 * - 連長可替全連任何人（含管理職）產生重設碼；假參只能替一般使用者產生。
 */
export default function PasswordResetPage({ session }: PageProps) {
  const me = session.account!;
  const isCmd = me.role === 'commander';
  const list = usePersonnelList(true);
  const accounts = useAccounts(true);
  const resets = usePasswordResets(true);
  const [q, setQ] = useState('');
  const [personFilter, setPersonFilter] = useState<'BOUND' | 'UNBOUND' | 'ALL'>('BOUND');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ResetCodeStatus>('ALL');
  const [openPersonId, setOpenPersonId] = useState<string | null>(null);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const now = Date.now();
  const acctByPerson = useMemo(() => new Map<string, Account>(accounts.data.map((a) => [a.personId, a])), [accounts.data]);
  const personById = useMemo(() => new Map<string, Personnel>(list.data.map((p) => [p.personId, p])), [list.data]);
  const nameByUid = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of accounts.data) m.set(a.uid, personName(personById.get(a.personId)));
    return m;
  }, [accounts.data, personById]);

  const sortedResets = useMemo(
    () => [...resets.data].sort((a, b) => (b.createdAtMs ?? b.expiresAtMs) - (a.createdAtMs ?? a.expiresAtMs)),
    [resets.data],
  );
  const statusOf = (r: PasswordResetRecord) => resetRecordStatus(r, now);
  const activeResetPersonIds = useMemo(
    () => new Set(sortedResets.filter((r) => statusOf(r) === 'ACTIVE').map((r) => r.personId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sortedResets, now],
  );

  const counts = useMemo(() => {
    const c: Record<ResetCodeStatus, number> = { ACTIVE: 0, USED: 0, REVOKED: 0, EXPIRED: 0 };
    for (const r of sortedResets) c[statusOf(r)] += 1;
    return c;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortedResets, now]);

  const needle = q.trim();
  const activePeople = useMemo(
    () => list.data
      .filter((p) => p.employmentStatus === 'ACTIVE')
      .filter((p) => {
        const isBound = acctByPerson.has(p.personId);
        if (personFilter === 'BOUND' && !isBound) return false;
        if (personFilter === 'UNBOUND' && isBound) return false;
        const pr = p.approvedProfile ?? p.submittedProfile;
        return !needle || pr.name.includes(needle) || pr.rank.includes(needle) || p.phone.includes(needle);
      })
      .sort((a, b) => personName(a).localeCompare(personName(b), 'zh-Hant')),
    [list.data, acctByPerson, personFilter, needle],
  );

  const shownResets = useMemo(
    () => sortedResets.filter((r) => {
      if (statusFilter !== 'ALL' && statusOf(r) !== statusFilter) return false;
      return !needle || r.personDisplayName.includes(needle) || r.phone.includes(needle);
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sortedResets, statusFilter, needle, now],
  );

  const openPerson = openPersonId ? personById.get(openPersonId) ?? null : null;
  const openAcct = openPerson ? acctByPerson.get(openPerson.personId) ?? null : null;
  const openDuty = openAcct ? activeDutyRole(openAcct.uid, dutyForAccount(session.duty, openAcct.uid, openAcct.personId)) : null;
  const openResets = openPerson ? sortedResets.filter((r) => r.personId === openPerson.personId) : [];

  const revoke = async (r: PasswordResetRecord) => {
    setBusyCode(r.code); setMsg(null);
    try {
      await revokePasswordResetCode(db, r.code);
      setMsg({ tone: 'green', text: `已撤銷 ${r.personDisplayName} 的重設碼（${maskResetCode(r.code)}）` });
    } catch (e) {
      setMsg({ tone: 'red', text: `撤銷失敗：${(e as Error).message}` });
    } finally {
      setBusyCode(null);
    }
  };

  return (
    <div className="space-y-4" data-testid="password-reset-page">
      <Notice tone="blue" title="忘記密碼怎麼協助重設">
        系統不會保存任何人的密碼明文，<b>無法查詢原密碼</b>。請點下方姓名格子「產生密碼重設碼」（12 碼、24 小時有效、一次性）當面交給本人；本人在登入頁按「忘記密碼？」輸入手機、重設碼與新密碼即可直接登入，<b>原身分權限不變、舊密碼失效</b>。
        <div className="mt-1 text-xs">
          {isCmd
            ? '連長可替全連任何人（含假參、副連長、輔導長、士官長）產生重設碼；若對方目前有值星身分，重設後請到「權限與值星」重新勾選。'
            : '假參只能替一般使用者產生重設碼；管理職忘記密碼請找連長協助。'}
        </div>
      </Notice>

      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {(list.error || resets.error) && <Notice tone="red">{list.error || resets.error}</Notice>}

      <Card title={<span className="flex items-center gap-1.5"><KeySquare size={18} />協助重設密碼（點姓名產生重設碼）</span>}>
        <div className="mb-3 space-y-2">
          <label className="relative block">
            <Search size={16} className="absolute left-3 top-3.5 text-stone-400" />
            <Input aria-label="搜尋人員或紀錄" className="pl-9" placeholder="搜尋姓名、階級、手機" value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
          <Segmented<typeof personFilter>
            ariaLabel="帳號開通狀態"
            value={personFilter}
            onChange={setPersonFilter}
            options={[{ value: 'BOUND', label: '已開通' }, { value: 'UNBOUND', label: '未開通' }, { value: 'ALL', label: '全部' }]}
          />
        </div>
        {activePeople.length === 0 ? <Empty>{list.loading ? '載入中…' : '沒有符合的人員'}</Empty> : (
          <PersonTileGrid
            single
            testId="password-reset-grid"
            testIdPrefix="reset-person-"
            ariaPrefix="協助重設密碼"
            checkedIds={new Set<string>()}
            onToggle={(id) => setOpenPersonId(id)}
            tiles={activePeople.map((p) => {
              const pr = p.approvedProfile ?? p.submittedProfile;
              const acct = acctByPerson.get(p.personId);
              const tag = !acct ? '未開通'
                : acct.uid === me.uid ? '你自己'
                  : activeResetPersonIds.has(p.personId) ? '重設碼有效中'
                    : acct.role !== 'member' ? (isCmd ? ROLE_LABELS[acct.role] : '找連長')
                      : undefined;
              return { id: p.personId, dept: pr.department, rank: pr.rank, name: pr.name, tag };
            })}
          />
        )}
      </Card>

      <Card
        title={<span className="flex items-center gap-1.5">重設碼紀錄查詢（{shownResets.length} 筆）</span>}
        right={<Badge tone={counts.ACTIVE > 0 ? 'amber' : 'stone'}>有效中 {counts.ACTIVE}・已用 {counts.USED}</Badge>}
      >
        <div className="mb-3">
          <Segmented<typeof statusFilter>
            ariaLabel="重設碼狀態篩選"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { value: 'ALL', label: `全部(${sortedResets.length})` },
              { value: 'ACTIVE', label: `有效中(${counts.ACTIVE})` },
              { value: 'USED', label: `已使用(${counts.USED})` },
              { value: 'REVOKED', label: `已撤銷(${counts.REVOKED})` },
              { value: 'EXPIRED', label: `已過期(${counts.EXPIRED})` },
            ]}
          />
        </div>
        {shownResets.length === 0 ? <Empty>{resets.loading ? '載入中…' : '目前沒有符合的重設碼紀錄'}</Empty> : (
          <ul className="divide-y divide-stone-100 text-sm" data-testid="reset-history-list">
            {shownResets.slice(0, 80).map((r) => {
              const st = statusOf(r);
              const meta = STATUS_META[st];
              return (
                <li key={r.code} className="flex flex-wrap items-start justify-between gap-2 py-2.5" data-testid={`reset-record-${r.code}`}>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold text-stone-900">{r.personDisplayName}</span>
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      <code className="font-mono text-xs text-stone-600">{maskResetCode(r.code)}</code>
                    </div>
                    <div className="text-xs text-stone-600">
                      {r.phone}・發碼：{nameByUid.get(r.createdBy) ?? '幹部'}
                      {r.createdAtMs ? `・${formatTaipeiDateTime(r.createdAtMs)}` : ''}
                    </div>
                    <div className="text-xs text-stone-500">
                      {st === 'USED' && r.usedAtMs
                        ? `已於 ${formatTaipeiDateTime(r.usedAtMs)} 完成重設`
                        : `有效至 ${formatTaipeiDateTime(r.expiresAtMs)}`}
                    </div>
                  </div>
                  {st === 'ACTIVE' && (
                    <Button variant="ghost" disabled={busyCode === r.code} onClick={() => revoke(r)} aria-label={`撤銷 ${r.personDisplayName} 重設碼`}>
                      <Ban size={15} />{busyCode === r.code ? '撤銷中…' : '撤銷'}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-2 text-xs text-stone-500">基於安全，完整 12 碼重設碼僅於產生當下顯示；若本人沒記下或遺失，請按「撤銷」並重新產生。</p>
      </Card>

      <Sheet open={openPerson !== null} title={openPerson ? `協助重設密碼：${personName(openPerson)}` : ''} onClose={() => setOpenPersonId(null)}>
        {openPerson && (
          <div className="space-y-3" data-testid="password-reset-sheet">
            <div className="rounded-xl bg-white p-3 text-sm ring-1 ring-stone-200">
              <div className="text-lg font-black">{personName(openPerson)}</div>
              <div className="mt-0.5 text-stone-600">{(openPerson.approvedProfile ?? openPerson.submittedProfile).department}・手機 {openPerson.phone}</div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {openAcct ? <Badge tone="blue">{ROLE_LABELS[openAcct.role]}</Badge> : <Badge>未開通</Badge>}
                {openDuty && <Badge tone="violet">{ROLE_LABELS[openDuty]}</Badge>}
                {openResets.some((r) => statusOf(r) === 'ACTIVE') && <Badge tone="amber">已有有效重設碼</Badge>}
              </div>
            </div>

            {!openAcct ? (
              <div className="space-y-2">
                <Notice tone="amber">此人員尚未開通帳號，沒有密碼可重設；請改到「人事 → 名冊」替他產生專屬開通碼。</Notice>
                <Button variant="secondary" className="w-full" onClick={() => { setOpenPersonId(null); go('people', 'roster'); }}>
                  <KeyRound size={16} />前往名冊產生開通碼
                </Button>
              </div>
            ) : openAcct.uid === me.uid ? (
              <Notice tone="stone">這是你自己的帳號，不能替自己產生重設碼。若要修改密碼請回首頁最下方按「改密碼」；若忘記密碼請於電腦執行管理員工具 <code>npm run reset:password</code>。</Notice>
            ) : !isCmd && openAcct.role !== 'member' ? (
              <Notice tone="amber">此帳號為管理職（{ROLE_LABELS[openAcct.role]}），假參無法替管理職產生重設碼，請找連長協助。</Notice>
            ) : !openPerson.accountUid || openPerson.accountUid !== openAcct.uid ? (
              <Notice tone="red">此人帳號綁定資料不一致（personnel.accountUid 與帳號不符），請重新整理或請管理員檢查後再試。</Notice>
            ) : (
              <div className="space-y-2">
                {openDuty && (
                  <Notice tone="amber">提醒：此員目前為「{ROLE_LABELS[openDuty]}」。完成重設後系統會建立新登入，請連長到「權限與值星」重新勾選值星身分。</Notice>
                )}
                <ResetCodeButton
                  key={openPerson.personId}
                  person={openPerson}
                  name={personName(openPerson)}
                  actorUid={me.uid}
                  canAll={isCmd}
                  variant="primary"
                  dutyRoleLabel={openDuty ? ROLE_LABELS[openDuty] : null}
                />
              </div>
            )}

            {openResets.length > 0 && (
              <div className="rounded-xl bg-white p-3 ring-1 ring-stone-200">
                <div className="mb-1.5 text-xs font-black text-stone-700">此人的重設碼紀錄（最近 5 筆）</div>
                <ul className="divide-y divide-stone-100 text-xs">
                  {openResets.slice(0, 5).map((r) => {
                    const st = statusOf(r);
                    return (
                      <li key={r.code} className="flex items-center justify-between gap-2 py-1.5">
                        <div>
                          <Badge tone={STATUS_META[st].tone}>{STATUS_META[st].label}</Badge>
                          <code className="ml-1.5 font-mono text-stone-600">{maskResetCode(r.code)}</code>
                          <div className="mt-0.5 text-stone-500">
                            {st === 'USED' && r.usedAtMs ? `已用：${formatTaipeiDateTime(r.usedAtMs)}` : `有效至：${formatTaipeiDateTime(r.expiresAtMs)}`}
                          </div>
                        </div>
                        {st === 'ACTIVE' && (
                          <Button variant="ghost" disabled={busyCode === r.code} onClick={() => revoke(r)}>
                            <Ban size={14} />撤銷
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}
