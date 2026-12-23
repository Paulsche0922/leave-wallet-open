import { useMemo, useState } from 'react';
import { db } from '../../config/firebase';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import { ritualLeaveBlockedText } from '../../utils/indigenousRitualEngine';
import { useRitualNotices } from '../../hooks/useRitualNotices';
import { usePublicRoster } from '../../hooks/useCalendarAndCalculator';
import type { EarlyLeaveRestore, LeaveAllocation, LeaveType, Personnel, WeeklyScheduleEntry } from '../../types/models';
import { computeResidenceWindow, resolveDepartIdentity } from '../../utils/residenceTimeEngine';
import { allocateScheduleToDays } from '../../utils/dailyLeaveAllocator';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { dowLabel, formatShortIso } from '../../utils/taipeiTime';
import type { WalletYear } from '../../utils/walletEngine';
import {
  ALLOCATABLE_LEAVE_TYPES, RESTORE_EARLY_TYPES, validateAndApplyLeaveReport,
} from '../../utils/weeklyScheduleEngine';
import { verifySchedule } from '../../services/walletVerifyService';
import { submitWeeklyLeaveReport } from '../../services/weeklyScheduleService';
import { AUTO_FALLBACK_LABEL, needsLeaveTypeReport, planAutoFallback } from '../../utils/autoLeaveFallbackEngine';
import { Badge, Button, Field, Input, Notice, Select, Sheet } from '../ui';
import ReportDayGrid from './ReportDayGrid';
import OfficialPlacePicker from './OfficialPlacePicker';
import { officialBlockers, splitPlace, withPlace } from '../../utils/officialPlace';
import { otherLeaveRemainText } from '../../utils/savingsOrderEngine';
import RitualLeavePicker from './RitualLeavePicker';

const SAVINGS: LeaveType[] = ['COMFORT', 'COMPENSATORY', 'HONOR'];
const GATED: LeaveType[] = ['ADVANCE', 'PERSONAL'];

export interface ScheduleReportSheetProps {
  open: boolean;
  onClose: () => void;
  entry: WeeklyScheduleEntry | null;
  person: Personnel;
  wallet: WalletYear | null;
  walletForYear?: (year: number) => WalletYear | null;
  lockAdvanceLeave: boolean;
  actorUid: string;
  isSelfOnly: boolean;
}

export default function ScheduleReportSheet({
  open, onClose, entry, person, wallet, walletForYear, lockAdvanceLeave, actorUid, isSelfOnly,
}: ScheduleReportSheetProps) {
  const { notices: ritualNotices } = useRitualNotices();
  const publicRoster = usePublicRoster(open);
  const [rows, setRows] = useState<LeaveAllocation[]>(() =>
    entry?.allocations.length
      ? entry.allocations
      : entry && entry.nonRegularDays > 0
        ? [{ leaveType: 'COMFORT', days: entry.nonRegularDays, reason: '' }]
        : [],
  );
  const [deputyId, setDeputyId] = useState<string>(() => entry?.dutyDeputyId ?? '');
  const [useRestore, setUseRestore] = useState<boolean>(() => entry?.restoreEarlyLeave !== null);
  const [restoreType, setRestoreType] = useState<EarlyLeaveRestore['leaveType']>(() => entry?.restoreEarlyLeave?.leaveType ?? 'COMPENSATORY');
  const [restoreReason, setRestoreReason] = useState<string>(() => entry?.restoreEarlyLeave?.reason ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const eff = useMemo(() => resolveEffectiveProfile(person), [person]);

  if (!entry) return null;

  const selfLocked = Boolean(entry.voidedByCommander) || (isSelfOnly && !(entry.status === 'REJECTED_BY_HR' || entry.status === 'AWAITING_REPORT' || needsLeaveTypeReport(entry)));
  // 已核定且已有假別：只有連長能退（用存摺假況明細的「退回上一動／踢退」），幹部代填也鎖住
  const approvedLocked = !isSelfOnly && entry.status === 'APPROVED' && entry.allocations.length > 0;
  const allocatedSum = rows.reduce((a, r) => a + (Number.isFinite(r.days) ? r.days : 0), 0);
  const previewWin = entry.mode === 'LEAVE' && entry.leaveStartDate && entry.leaveEndDate
    ? computeResidenceWindow({
        leaveStartDate: entry.leaveStartDate,
        leaveEndDate: entry.leaveEndDate,
        scheduledDays: entry.scheduledDays, headHalfDay: entry.headHalfDay,
        residenceZone: eff.residenceZone, departIdentity: resolveDepartIdentity(eff),
        cancelEarlyLeaveApplied: entry.cancelEarlyLeaveApplied,
        restoredEarlyLeave: useRestore,
      })
    : null;

  const previewDaily = useMemo(() => {
    if (!entry) return [];
    const draftRestore: EarlyLeaveRestore | null = useRestore ? { leaveType: restoreType, days: 0.5, reason: restoreReason } : null;
    return allocateScheduleToDays({
      ...entry,
      allocations: entry.nonRegularDays > 0 ? rows : [],
      restoreEarlyLeave: draftRestore,
      startAt: previewWin?.startAt ?? entry.startAt,
      endAt: previewWin?.endAt ?? entry.endAt,
    });
  }, [entry, rows, useRestore, restoreType, restoreReason, previewWin]);

  const slots = useMemo(() => {
    if (!entry) return [];
    const m = new Map<string, number>();
    for (const it of allocateScheduleToDays({ ...entry, status: 'AWAITING_REPORT', allocations: [], restoreEarlyLeave: null })) {
      if (it.tag === 'UNREPORTED') m.set(it.date, (m.get(it.date) ?? 0) + it.days);
    }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, days]) => ({ date, days }));
  }, [entry]);
  // 回報順序：先用慰假、補假、榮譽假（顯示扣掉本次已填後還剩多少），三種都用完才出現預假與事假（年度 7 日）
  const usedNow = (lt: LeaveType) => rows.filter((r) => r.leaveType === lt).reduce((a, r) => a + r.days, 0);
  const walletLeft = (lt: LeaveType) => {
    const r = wallet?.rows.find((x) => x.leaveType === lt);
    return r && r.remaining !== null ? Math.round((r.remaining - usedNow(lt)) * 2) / 2 : null;
  };
  const savingsGone = SAVINGS.every((lt) => (walletLeft(lt) ?? 0) <= 0);
  const reportTypes = ALLOCATABLE_LEAVE_TYPES.filter((lt) => !GATED.includes(lt) || savingsGone || usedNow(lt) > 0);
  const remainText = (lt: LeaveType) => {
    const r = wallet?.rows.find((x) => x.leaveType === lt);
    if (lt === 'ADVANCE') return r && r.remaining !== null ? `已欠 ${r.remaining}` : '';
    const left = walletLeft(lt);
    if (lt === 'PERSONAL') return left === null ? '年度 7 日' : `剩 ${Math.max(0, left)}／7`;
    if (!SAVINGS.includes(lt)) return otherLeaveRemainText(wallet?.rows ?? [], lt);
    return left === null ? '剩 0' : `剩 ${Math.max(0, left)}`;
  };
  const reportDisabled = (lt: LeaveType) => {
    if (lt === 'ADVANCE' && lockAdvanceLeave) return '已鎖定';
    if (lt === 'INDIGENOUS' && !eff.isIndigenous) return '限已核定原住民';
    if (lt === 'INDIGENOUS' && ritualLeaveBlockedText(eff.indigenousTribe, ritualNotices)) return '待原民會公告';
    return '';
  };

  const quotaHint = (lt: LeaveType) => {
    const r = wallet?.rows.find((x) => x.leaveType === lt);
    if (!r || r.remaining === null) return '';
    return lt === 'ADVANCE' ? `（目前欠 ${r.remaining} 日）` : `（可用 ${r.remaining} 日）`;
  };

  /** 一鍵依序自動填：慰假 ➔ 補假 ➔ 榮譽假，存款用完才轉預假 */
  const autoFill = () => {
    const plan = planAutoFallback({
      nonRegularDays: entry.nonRegularDays,
      remainingOf: (t) => wallet?.rows.find((r) => r.leaveType === t)?.remaining ?? 0,
      advanceLocked: lockAdvanceLeave, confinementApplied: entry.confinementApplied, profileApproved: eff.isApproved,
      reason: '依序自動填（存款用完轉預假）',
    });
    if (plan.issues.length) return setErr(plan.issues.join('；'));
    setErr(null);
    setRows(plan.allocations);
  };

  // 洽公地點寫在事由前面；只有洽公那幾列帶地點
  const rawReason = rows.find((r) => r.reason)?.reason ?? '';
  const needPlace = rows.some((r) => r.leaveType === 'OFFICIAL');
  const place = splitPlace(rows.find((r) => r.leaveType === 'OFFICIAL' && r.reason)?.reason ?? rawReason).place;
  const reasonText = splitPlace(rawReason).text;
  const setReasonAll = (p: string, t: string) => setRows(rows.map((x) => ({ ...x, reason: x.leaveType === 'OFFICIAL' ? withPlace(p, t) : t })));

  const submit = async () => {
    setErr(null);
    const officialRow = rows.find((r) => r.leaveType === 'OFFICIAL');
    const placeIssues = officialBlockers(needPlace, officialRow?.reason ?? '');
    if (placeIssues.length) return setErr(placeIssues.join('；'));
    const restore: EarlyLeaveRestore | null = useRestore
      ? { leaveType: restoreType, days: 0.5, reason: restoreReason }
      : null;
    const { updated, errors } = validateAndApplyLeaveReport({
      entry,
      person,
      allocations: entry.nonRegularDays > 0 ? rows : [],
      restoreEarlyLeave: restore,
      wallet,
      walletForYear,
      ritualNotices,
      lockAdvanceLeave,
    });
    if (errors.length || !updated) return setErr(errors.join('；'));
    const withDeputy: WeeklyScheduleEntry = {
      ...updated,
      dutyDeputyId: deputyId || null,
    };
    setBusy(true);
    try {
      await verifySchedule(db, withDeputy, person);
      await submitWeeklyLeaveReport(db, withDeputy, actorUid, isSelfOnly);
      onClose();
    } catch (e) {
      setErr(`送出失敗：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} title={`週表假別核銷回報（${entry.weekStart} 週）`} onClose={onClose}>
      <div className="space-y-3">
        {entry.status === 'REJECTED_BY_HR' && entry.rejectionReason && (
          <Notice tone="red" title="遭剔退退回補正">退件理由：{entry.rejectionReason}</Notice>
        )}
        <div className="rounded-xl bg-white p-3 text-sm ring-1 ring-stone-200">
          <div className="font-bold text-stone-800">{entry.personDisplayName}｜{entry.leaveStartDate} ～ {entry.leaveEndDate}</div>
          <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
            <Badge tone="blue">排休總計 {entry.scheduledDays} 日</Badge>
            <Badge tone="stone">紅字例假 {entry.regularHolidayDays} 日</Badge>
            <Badge tone={Math.abs(allocatedSum - entry.nonRegularDays) < 1e-6 ? 'green' : 'amber'}>
              非例假應核銷 {entry.nonRegularDays} 日（已填 {allocatedSum} 日）
            </Badge>
          </div>
          {previewWin && (
            <div className="mt-2 text-xs font-semibold text-brand-800">
              實際離收假：{formatShortIso(previewWin.startAt)} 放 ～ {formatShortIso(previewWin.endAt)} 收
              {previewWin.earlyLeaveCutTo0800 && <span className="ml-1 text-amber-700">（取消提早假 08:00 起假）</span>}
            </div>
          )}
          {previewDaily.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1 border-t border-stone-100 pt-2 text-xs">
              {previewDaily.map((it, i) => (
                <Badge key={`${it.date}-${it.tag}-${i}`} tone={it.tag === 'REGULAR' ? 'red' : it.tag === 'UNREPORTED' ? 'amber' : 'green'}>
                  {it.date.slice(5).replace('-', '/')}({dowLabel(it.date)}) {it.label} {it.days}日
                </Badge>
              ))}
            </div>
          )}
        </div>

        {entry.nonRegularDays > 0 ? (
          <div className="space-y-2">
            <button type="button" onClick={autoFill} aria-label="自動依序填假別" data-testid="report-autofill"
              className="tap flex w-full items-center gap-3 rounded-2xl bg-amber-400 px-4 py-3 text-left text-stone-950 shadow-md ring-2 ring-amber-600 active:scale-[0.99]">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white text-2xl">⚡</span>
              <span className="flex-1">
                <span className="block text-base font-black">不會選？點這裡一鍵自動填</span>
                <span className="block text-xs font-bold">系統依序幫你選：{AUTO_FALLBACK_LABEL}</span>
              </span>
            </button>
            <div className="text-sm font-bold text-stone-800">或自己點格子選每一天的假別（圖示下面＝扣掉這次後還剩幾日）：</div>
            <ReportDayGrid
              startDate={entry.leaveStartDate ?? ''} endDate={entry.leaveEndDate ?? ''} slots={slots} rows={rows} onChangeRows={setRows}
              types={reportTypes} remainText={remainText} disabledReason={reportDisabled}
              capacityOf={(lt) => (lt === 'ADVANCE' ? null : SAVINGS.includes(lt) ? Math.max(0, wallet?.rows.find((r) => r.leaveType === lt)?.remaining ?? 0) : wallet?.rows.find((r) => r.leaveType === lt)?.remaining ?? null)}
            />
            <div className="text-xs font-semibold text-stone-600" data-testid="report-gate-hint">
              {savingsGone ? '慰假、補假、榮譽假都已用完，可以選預假或事假（年度 7 日）。' : '請先用完慰假、補假、榮譽假；三種都用完才會出現預假與事假。'}
            </div>
            {needPlace && <OfficialPlacePicker place={place} onPick={(v) => setReasonAll(v, reasonText)} />}
            {(rows.some((r) => !SAVINGS.includes(r.leaveType)) || entry.confinementApplied) && (
              <Field label="事由（必填）" hint="慰假、補假、榮譽假免填；其他假別都要寫原因">
                <Input aria-label="核銷事由" value={reasonText} placeholder="例：家中有事、看病、參加婚禮"
                  data-testid="report-reason" onChange={(e) => setReasonAll(place, e.target.value)} />
              </Field>
            )}
            {rows.some((r) => r.leaveType === 'INDIGENOUS') && entry.leaveStartDate && entry.leaveEndDate && (
              <RitualLeavePicker
                index={0}
                effProfile={eff}
                allocation={{ ...rows.find((r) => r.leaveType === 'INDIGENOUS')!, days: rows.filter((r) => r.leaveType === 'INDIGENOUS').reduce((a, r) => a + r.days, 0) }}
                allocatedDates={previewDaily.filter((d) => d.tag === 'INDIGENOUS').map((d) => d.date)}
                leaveStartDate={entry.leaveStartDate}
                leaveEndDate={entry.leaveEndDate}
                ritualNotices={ritualNotices}
                walletForYear={walletForYear}
                onChange={(patch) => setRows((prev) => prev.map((x) => (x.leaveType === 'INDIGENOUS' ? { ...x, ...patch } : x)))}
              />
            )}
          </div>
        ) : (
          <Notice tone="green">本週排休全數為紅字例假（{entry.regularHolidayDays} 日），無須額外扣抵非例假天數。</Notice>
        )}

        {entry.cancelEarlyLeaveApplied && entry.scheduledDays >= 1 && (
          <div className="space-y-2 rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200">
            <label className="flex cursor-pointer items-center gap-2 text-sm font-bold text-amber-900">
              <input type="checkbox" className="h-4 w-4" checked={useRestore} onChange={(e) => setUseRestore(e.target.checked)} />
              🟠 固定扣 0.5 日恢復原居住地提早假（核准後同步折抵 1 次處罰）
            </label>
            {useRestore && (
              <div className="space-y-2 pt-1">
                <Field label="扣抵 0.5 日之假別" hint="補假、慰勞假、榮譽假免填事由；動用預假必填事由">
                  <Select aria-label="恢復提早假假別" value={restoreType} onChange={(e) => setRestoreType(e.target.value as EarlyLeaveRestore['leaveType'])}>
                    {RESTORE_EARLY_TYPES.map((lt) => (
                      <option key={lt} value={lt} disabled={lt === 'ADVANCE' && (lockAdvanceLeave || !savingsGone)}>
                        {LEAVE_TYPES[lt].label}{quotaHint(lt)}{lt !== 'ADVANCE' ? '（免事由）' : lockAdvanceLeave ? '（退伍欠假已鎖定）' : !savingsGone ? '（先用完慰假、補假、榮譽假）' : '（必填事由）'}
                      </option>
                    ))}
                  </Select>
                </Field>
                {restoreType === 'ADVANCE' && (
                  <Field label="動用預假事由（必填）">
                    <Input aria-label="恢復提早假事由" value={restoreReason} onChange={(e) => setRestoreReason(e.target.value)} placeholder="請說明急迫返鄉事由" />
                  </Field>
                )}
              </div>
            )}
          </div>
        )}

        {entry.nonRegularDays > 0 && (
          <Field label="指定職務代理人（非例假平日建議必填）" hint="請選擇休假期間在營之職務代理人">
            <Select aria-label="指定職務代理人" value={deputyId} onChange={(e) => setDeputyId(e.target.value)}>
              <option value="">（尚未指定職務代理人）</option>
              {publicRoster.data
                .filter((p) => p.employmentStatus === 'ACTIVE' && p.personId !== person.personId)
                .sort((a, b) => a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant'))
                .map((p) => (
                  <option key={p.personId} value={p.personId}>
                    {p.personDisplayName}・{p.department}
                  </option>
                ))}
            </Select>
          </Field>
        )}

        {err && <Notice tone="red">{err}</Notice>}
        {approvedLocked && <Notice tone="stone" title="🔒 已核定">已核定的單只有連長能退回或踢退（在存摺假況明細操作）。</Notice>}
        {selfLocked && <Notice tone="stone" title="🔒 已送審鎖定">這筆已回報送審或已核定，不能再修改；被剔退後才會開放修改重送。</Notice>}
        <Button className="w-full" disabled={busy || selfLocked || approvedLocked} onClick={submit}>{busy ? '送出中…' : '送出回報（進入初審）'}</Button>
      </div>
    </Sheet>
  );
}
