import { useMemo, useState } from 'react'; import { useHonorGrants } from '../../services/honorGrantService';
import { useAdvanceOffsets } from '../../services/advanceOffsetService';
import { Archive, Check, CheckCheck, RotateCcw, ShieldAlert, UserMinus, XCircle } from 'lucide-react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { useAllAbsenceRecords } from '../../hooks/useCalendarAndCalculator';
import { personName, useAllHistory, useAllLeaveRecords, useAllOpenings, useAllPunishments, useAllSchedules, usePersonnelList, useRollcallSyncList } from '../../hooks/useLedger';
import {
  useAllFractionalSettlements, useAllLeaveRequests, useAllReturnRefills, useAllSeparations,
} from '../../hooks/usePhase3Data';
import {
  approveReturnBalanceRefillCommander, approveSeparationByCommander, initiateSeparation,
  rejectSeparationByCommander, reviewReturnBalanceRefillHr,
} from '../../services/separationService';
import type { Personnel, SeparationDoc, SeparationType } from '../../types/models';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { currentYearTaipei, todayTaipei } from '../../utils/taipeiTime';
import { buildWalletYear } from '../../utils/walletEngine';
import ReturnBalanceRefillCard from '../onboarding/ReturnBalanceRefillCard';
import { Badge, Button, Card, Empty, Field, Input, Notice, Segmented, Select, Sheet } from '../ui';
import FractionalSettlementPanel from './FractionalSettlementPanel';

export default function SeparationAndSettlementPage({ session }: PageProps) {
  const role = session.account!.role;
  const uid = session.account!.uid;
  const isCmd = role === 'commander';
  const canInitiate = role === 'commander' || role === 'manager' || role === 'hr';
  const curYear = currentYearTaipei();

  const persons = usePersonnelList(true);
  const openings = useAllOpenings(true); const honorGrants = useHonorGrants(); const advanceOffsets = useAdvanceOffsets();
  const history = useAllHistory(true);
  const records = useAllLeaveRecords(true);
  const allSchedules = useAllSchedules(true, false);
  const punishments = useAllPunishments(true);
  const requests = useAllLeaveRequests(true);
  const syncDocs = useRollcallSyncList(true);
  const settlements = useAllFractionalSettlements(true);
  const separations = useAllSeparations(true);
  const returnRefills = useAllReturnRefills(true);
  const absenceRecords = useAllAbsenceRecords(true);

  const [tab, setTab] = useState<'separation' | 'fractional'>('separation');
  const [targetPid, setTargetPid] = useState('');
  const [sepType, setSepType] = useState<SeparationType>('TRANSFERRED_OUT');
  const [effectiveDate, setEffectiveDate] = useState(todayTaipei);
  const [note, setNote] = useState('');
  const [debtConfirmMap, setDebtConfirmMap] = useState<Record<string, boolean>>({});
  const [returningPerson, setReturningPerson] = useState<Personnel | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const activePersons = useMemo(
    () => persons.data.filter((p) => p.employmentStatus === 'ACTIVE'),
    [persons.data],
  );
  const archivedPersons = useMemo(
    () => persons.data.filter((p) => p.employmentStatus !== 'ACTIVE'),
    [persons.data],
  );
  const personMap = useMemo(() => new Map(persons.data.map((p) => [p.personId, p])), [persons.data]);
  const refillMap = useMemo(() => new Map(returnRefills.data.map((r) => [r.personId, r])), [returnRefills.data]);
  const absenceMap = useMemo(() => new Map(absenceRecords.data.map((a) => [a.personId, a])), [absenceRecords.data]);

  const walletOf = (p: Personnel, y: number) => {
    const eff = resolveEffectiveProfile(p);
    const op = openings.data.find((o) => o.personId === p.personId && o.year === y);
    return buildWalletYear({ honorGrants, advanceOffsets,
      personId: p.personId,
      year: y,
      history: history.data,
      records: records.data,
      schedules: allSchedules.data,
      opening: op ? resolveEffectiveOpening(op) : null,
      isIndigenous: eff.isIndigenous,
      rules: session.rules,
      returnResetDate: p.returnResetDate ?? null,
      person: p,
      seniorityRecord: absenceMap.get(p.personId) ?? null,
    });
  };

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'green', text: await fn() }); }
    catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
    finally { setBusy(false); }
  };

  const pendingSeps = separations.data.filter((s) => s.status === 'PENDING_COMMANDER');
  const pendingRefills = returnRefills.data.filter((r) => r.status === 'PENDING_HR' || r.status === 'PENDING_COMMANDER');

  return (
    <div className="space-y-3" data-testid="separation-and-settlement-page">
      {/* 在職人數大卡已與名冊重複，改為一行摘要 */}
      <p className="px-1 text-xs text-stone-600">
        目前應到現員 <b data-testid="dynamic-active-count">{activePersons.length}</b> 人・調出封存（可回鍋）{archivedPersons.filter((p) => p.employmentStatus === 'ARCHIVED_TRANSFERRED').length} 人・退伍封存 {archivedPersons.filter((p) => p.employmentStatus === 'ARCHIVED_DISCHARGED').length} 人
      </p>

      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      <Segmented
        ariaLabel="離退結算與零碎月結切換"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'separation', label: `調出／離退與回鍋復歸（待審 ${pendingSeps.length + pendingRefills.length}）` },
          { value: 'fractional', label: '月底零碎假時結算' },
        ]}
      />

      {tab === 'fractional' ? (
        <FractionalSettlementPanel
          persons={persons.data}
          records={records.data}
          settlements={settlements.data}
          actor={{ uid, role }}
          commanderDelegating={session.config.commanderDelegating}
        />
      ) : (
        <>
          {canInitiate && (
            <Card title="發起人員調出（離職）／離退（退伍）結算預審">
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <Field label="選擇在職人員">
                    <Select aria-label="選擇離退人員" value={targetPid} onChange={(e) => setTargetPid(e.target.value)}>
                      <option value="">— 請選擇在職人員 —</option>
                      {activePersons.map((p) => (
                        <option key={p.personId} value={p.personId}>{personName(p)}・{(p.approvedProfile ?? p.submittedProfile).department}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="結算類別">
                    <Select aria-label="離職或離退類別" value={sepType} onChange={(e) => setSepType(e.target.value as SeparationType)}>
                      <option value="TRANSFERRED_OUT">離職調出（日後調回可抓舊檔重填假）</option>
                      <option value="DISCHARGED">正式退伍／離退（永久封存停用帳號）</option>
                    </Select>
                  </Field>
                  <Field label="調離／退伍生效日">
                    <Input aria-label="離退生效日" type="date" value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)} />
                  </Field>
                </div>
                <Field label="人令字號／結算備註">
                  <Input aria-label="離退結算備註" value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：調任旅部連生效／義務役期滿退伍" />
                </Field>
                <Button
                  disabled={busy || !targetPid}
                  onClick={() => run(async () => {
                    const p = personMap.get(targetPid);
                    if (!p) throw new Error('找不到該員資料');
                    const w = walletOf(p, Number(effectiveDate.slice(0, 4)) || curYear);
                    const punList = punishments.data.filter((x) => x.personId === p.personId);
                    await initiateSeparation(db, {
                      person: p, separationType: sepType, effectiveDate, note, wallet: w,
                      punishments: punList, records: records.data, settlements: settlements.data,
                      actor: { uid, role },
                    });
                    setTargetPid(''); setNote('');
                    return `已建立 ${personName(p)} 之${sepType === 'TRANSFERRED_OUT' ? '調出結算單' : '退伍離退結算單'}，送連長最終審認`;
                  })}
                >
                  <UserMinus size={16} />送連長審認離職／離退結算
                </Button>
              </div>
            </Card>
          )}

          {pendingSeps.length > 0 && (
            <Card title={`待連長審認離職／離退結算匣（${pendingSeps.length} 筆・僅連長可最終核定）`}>
              <ul className="divide-y divide-stone-100 text-xs">
                {pendingSeps.map((s: SeparationDoc) => (
                  <li key={s.settlementId} data-testid={`pending-sep-${s.personId}`} className="space-y-2 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-sm font-black text-stone-900">{s.personDisplayName}・{s.department}（生效日 {s.effectiveDate}）</span>
                      <Badge tone={s.separationType === 'DISCHARGED' ? 'red' : 'amber'}>
                        {s.separationType === 'DISCHARGED' ? '正式退伍永久封存' : '調出他單位封存'}
                      </Badge>
                    </div>
                    <div className="rounded-xl bg-stone-50 p-2.5 text-stone-700 ring-1 ring-stone-200">
                      結算快照（{s.finalBalancesSnapshot.balanceYear} 年）：剩餘慰假 {s.finalBalancesSnapshot.comfortRemaining} 日、補假 {s.finalBalancesSnapshot.compensatoryRemaining} 日、榮譽假 {s.finalBalancesSnapshot.honorRemaining} 日、<b>尚欠預假 {s.finalBalancesSnapshot.advanceDebtRemaining} 日</b>、未執行禁足 {s.finalBalancesSnapshot.unexecutedConfinementDays} 日（零碎池結清 {s.fractionalClearedHours}h → 進位 {s.fractionalSettledDays} 日）
                    </div>
                    {s.hasDebtWarning && (
                      <div className="rounded-xl bg-red-50 p-2.5 text-red-900 ring-1 ring-red-300">
                        <div className="flex items-center gap-1 font-bold">
                          <ShieldAlert size={14} />🚨 該員帳上尚欠預假 {s.finalBalancesSnapshot.advanceDebtRemaining} 日／未執行禁足 {s.finalBalancesSnapshot.unexecutedConfinementDays} 日！
                        </div>
                        {isCmd && s.separationType === 'DISCHARGED' && (
                          <label className="mt-1.5 flex items-center gap-2 font-semibold">
                            <input
                              type="checkbox"
                              checked={Boolean(debtConfirmMap[s.settlementId])}
                              onChange={(e) => setDebtConfirmMap((m) => ({ ...m, [s.settlementId]: e.target.checked }))}
                            />
                            連長二次確認：已知悉該員尚有未還清欠假／管制，仍核定退伍結算永久封存
                          </label>
                        )}
                      </div>
                    )}
                    {isCmd ? (
                      <div className="flex flex-wrap gap-2">
                        <Button
                          disabled={busy}
                          onClick={() => run(async () => {
                            const p = personMap.get(s.personId);
                            if (!p) throw new Error('找不到人員主檔');
                            await approveSeparationByCommander(db, {
                              separation: s, person: p, actor: { uid, role },
                              confirmDebtOverride: Boolean(debtConfirmMap[s.settlementId]),
                              pendingRequests: requests.data, syncDocs: syncDocs.data,
                            });
                            return `連長已核定 ${s.personDisplayName} ${s.separationType === 'DISCHARGED' ? '退伍永久封存' : '調出結算封存'}（全連動態應到人數已自動更新）`;
                          })}
                        >
                          <CheckCheck size={16} />連長最終核定結算封存
                        </Button>
                        <Button
                          variant="danger"
                          disabled={busy}
                          onClick={() => run(async () => {
                            await rejectSeparationByCommander(db, s, '請先排入留守結清帳目後再呈', uid);
                            return `已退回 ${s.personDisplayName} 之離職／離退結算單`;
                          })}
                        >
                          <XCircle size={16} />退回預審
                        </Button>
                      </div>
                    ) : (
                      <div className="font-semibold text-stone-500">待連長本人最終審認（管理者不可代理核定離職／離退）。</div>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {pendingRefills.length > 0 && (
            <Card title={`回鍋復歸攜入假數審核匣（${pendingRefills.length} 筆）`}>
              <ul className="divide-y divide-stone-100 text-xs">
                {pendingRefills.map((rf) => (
                  <li key={rf.personId} data-testid={`pending-refill-${rf.personId}`} className="space-y-2 py-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-sm font-black text-stone-900">{rf.personDisplayName}・{rf.department}（報到日 {rf.returnDate}）</span>
                      <Badge tone={rf.status === 'PENDING_HR' ? 'amber' : 'blue'}>
                        {rf.status === 'PENDING_HR' ? '待假參初審' : '待連長複審核定'}
                      </Badge>
                    </div>
                    <div className="text-stone-700">
                      重填 {rf.year} 年度攜入額度：剩餘慰假 <b>{rf.comfortQuota} 日</b>、攜入補假 <b>{rf.carryIn.compensatory} 日</b>、榮譽假 <b>{rf.carryIn.honor} 日</b>、尚欠預假 <b>{rf.carryIn.advanceDebt} 日</b>（備註：{rf.note || '無'}）
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {rf.status === 'PENDING_HR' && (
                        <Button variant="secondary" disabled={busy} onClick={() => run(async () => {
                          await reviewReturnBalanceRefillHr(db, rf, { pass: true, actorUid: uid });
                          return `初審通過：${rf.personDisplayName} 回鍋攜入假數已送連長複審`;
                        })}>
                          <Check size={15} />假參初審通過送連長
                        </Button>
                      )}
                      {isCmd && (
                        <Button disabled={busy} onClick={() => run(async () => {
                          const p = personMap.get(rf.personId);
                          if (!p) throw new Error('找不到人員主檔');
                          await approveReturnBalanceRefillCommander(db, { req: rf, person: p, actor: { uid, role } });
                          return `連長已核定 ${rf.personDisplayName} 調回本連復歸！新攜入假數已生效並恢復在職（全連應到總人數自動 +1）`;
                        })}>
                          <CheckCheck size={15} />連長核定復歸啟用（應到 +1）
                        </Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card title={`歷史離職／離退封存名冊（${archivedPersons.length} 人）`}>
            {archivedPersons.length === 0 ? <Empty>目前無封存人員</Empty> : (
              <ul className="divide-y divide-stone-100 text-xs">
                {archivedPersons.map((p) => {
                  const pr = p.approvedProfile ?? p.submittedProfile;
                  const isTransferred = p.employmentStatus === 'ARCHIVED_TRANSFERRED';
                  const sepDoc = separations.data.find((s) => s.personId === p.personId && s.status === 'APPROVED');
                  return (
                    <li key={p.personId} data-testid={`archived-person-${p.personId}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-stone-900">
                          <Archive size={14} />{pr.rank} {pr.name}（{pr.department}）
                          <Badge tone={isTransferred ? 'amber' : 'stone'}>
                            {isTransferred ? '離職調出封存' : '退伍永久封存'}
                          </Badge>
                        </div>
                        {sepDoc && (
                          <div className="mt-0.5 text-stone-600">
                            結算生效：{sepDoc.effectiveDate}｜剩餘慰假 {sepDoc.finalBalancesSnapshot.comfortRemaining} 日・補假 {sepDoc.finalBalancesSnapshot.compensatoryRemaining} 日・欠預假 {sepDoc.finalBalancesSnapshot.advanceDebtRemaining} 日
                          </div>
                        )}
                      </div>
                      {canInitiate && isTransferred && (
                        <Button variant="secondary" className="!px-3 !py-1.5 !text-xs" disabled={busy} onClick={() => setReturningPerson(p)}>
                          <RotateCcw size={14} />調回本連復歸（抓舊檔重填假數）
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          <Sheet
            open={returningPerson !== null}
            title={returningPerson ? `調回本連復歸：${personName(returningPerson)}` : ''}
            onClose={() => setReturningPerson(null)}
          >
            {returningPerson && (
              <ReturnBalanceRefillCard
                person={returningPerson}
                existingReq={refillMap.get(returningPerson.personId) ?? null}
                actorUid={uid}
                onSubmitted={(m) => { setReturningPerson(null); setMsg({ tone: 'green', text: m }); }}
              />
            )}
          </Sheet>
        </>
      )}
    </div>
  );
}
