import { useState } from 'react';
import { ArrowLeft, Calculator, FileEdit, Plus, Trash2, UserRound, Users } from 'lucide-react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { usePersonSeniorityData } from '../../hooks/useCalendarAndCalculator';
import { go } from '../../hooks/useHashRoute';
import { personName } from '../../hooks/useLedger';
import { submitSeniorityCorrectionRequest } from '../../services/seniorityRequestService';
import type {
  AbsenceKind, AbsencePeriod, PriorServiceSegment, SeniorityRequestStatus, YMD,
} from '../../types/models';
import { ABSENCE_KIND_LABELS } from '../../utils/comfortLeaveEngine';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { currentYearTaipei } from '../../utils/taipeiTime';
import { Badge, Button, Card, Field, Input, Notice, Select, Sheet, TextArea } from '../ui';
import { emptyReenlist, reenlistBreak, reenlistFromBreak, validateReenlist, type ReenlistAnswer } from '../../utils/reenlistEngine';
import ReenlistFields from '../onboarding/ReenlistFields';
import RocDateInput from '../RocDateInput';
import ComfortSandboxPanel from './ComfortSandboxPanel';

type CalcMode = 'sandbox' | 'verify';

const REQ_STATUS_META: Record<SeniorityRequestStatus, { label: string; tone: 'blue' | 'violet' | 'red' | 'green' }> = {
  PENDING_HR: { label: '待假參初審', tone: 'blue' },
  PENDING_COMMANDER: { label: '待連長複審', tone: 'violet' },
  REJECTED_BY_HR: { label: '退回補正', tone: 'red' },
  APPROVED: { label: '已核定更新', tone: 'green' },
};

/**
 * 慰假計算機（單頁整合）：
 * - 已登入：預設「我的慰假」（帶入本人已核定年資，可再改條件試算、可提出年資修正）；另可切「幫別人試算」。
 * - 未登入：直接手動試算。全程記憶體運算，不寫資料庫。
 */
export default function ComfortCalculatorPage({ session }: { session?: PageProps['session'] | null }) {
  const curYear = currentYearTaipei();
  const selfPerson = session?.person ?? null;
  const selfAccount = session?.account ?? null;

  const [mode, setMode] = useState<CalcMode>(session?.person ? 'verify' : 'sandbox');
  // 僅在切換到「本人驗算」時才訂閱本人年資紀錄，獨立試算零資料庫查詢
  const seniority = usePersonSeniorityData(mode === 'verify' && selfPerson ? selfPerson.personId : null);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [propCommDate, setPropCommDate] = useState<YMD>('');
  const [propPriors, setPropPriors] = useState<PriorServiceSegment[]>([]);
  const [propAbsences, setPropAbsences] = useState<AbsencePeriod[]>([]);
  const [propReenlist, setPropReenlist] = useState<ReenlistAnswer>(emptyReenlist());
  const [propReason, setPropReason] = useState<string>('');
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const eff = selfPerson ? resolveEffectiveProfile(selfPerson) : null;
  const approvedCommDate = eff?.isApproved ? eff.commissionDate : null;
  const priorSegments = seniority.record?.priorSegments ?? [];
  const absencePeriods = seniority.record?.absencePeriods ?? [];

  const openCorrectionSheet = () => {
    if (!selfPerson) return;
    setPropCommDate(approvedCommDate ?? selfPerson.submittedProfile.commissionDate ?? `${curYear - 2}-07-01`);
    setPropPriors(priorSegments.map((s) => ({ ...s })));
    // 第一段「退伍再入營中斷」用簡單問答呈現，其餘期間照列
    const brk = absencePeriods.find((a) => a.kind === 'SUSPENSION_BREAK');
    setPropReenlist(reenlistFromBreak(brk));
    setPropAbsences(absencePeriods.filter((a) => a !== brk).map((a) => ({ ...a })));
    setPropReason('');
    setMsg(null);
    setSheetOpen(true);
  };

  const handleSubmitCorrection = async () => {
    if (!selfPerson || !selfAccount || !eff) return;
    setMsg(null);
    const reErrs = validateReenlist(propReenlist, eff.serviceType, propCommDate);
    if (reErrs.length) return setMsg({ tone: 'red', text: reErrs.join('；') });
    const brk = reenlistBreak(propReenlist);
    setBusy(true);
    try {
      await submitSeniorityCorrectionRequest(db, {
        personId: selfPerson.personId,
        personDisplayName: personName(selfPerson),
        department: eff.department,
        proposedCommissionDate: propCommDate,
        priorSegments: propPriors,
        absencePeriods: brk ? [brk, ...propAbsences] : propAbsences,
        reason: propReason,
        actorUid: selfAccount.uid,
      });
      setSheetOpen(false);
      setMsg({ tone: 'green', text: '已送出年資資料修正申請，待假參初審、連長複審核定後即自動更新。' });
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const myInitial = eff ? {
    serviceType: eff.serviceType, commissionDate: approvedCommDate ?? '', dischargeDate: '',
    priors: priorSegments.map((x) => ({ ...x })), absences: absencePeriods.map((x) => ({ ...x })),
  } : undefined;
  const srcTile = (m: CalcMode, icon: React.ReactNode, title: string, desc: string) => (
    <button type="button" onClick={() => setMode(m)} aria-pressed={mode === m} data-testid={`calc-src-${m}`}
      className={`flex min-h-[72px] items-center gap-2.5 rounded-2xl p-3 text-left ring-2 ${mode === m ? 'bg-brand-700 text-white ring-brand-800' : 'bg-white text-stone-900 ring-stone-200'}`}>
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${mode === m ? 'bg-white/20' : 'bg-brand-50 text-brand-700'}`}>{icon}</span>
      <span><span className="block text-sm font-black">{title}</span><span className={`block text-[11px] ${mode === m ? 'text-white/85' : 'text-stone-500'}`}>{desc}</span></span>
    </button>
  );

  const body = (
    <div className="space-y-3" data-testid="comfort-calculator-page">
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 className="flex items-center gap-1.5 text-lg font-black text-stone-900"><Calculator size={20} />慰假計算機</h2>
        <span className="text-[11px] font-bold text-stone-500">只是試算，不會改到存摺</span>
      </div>

      {selfPerson && (
        <div className="grid grid-cols-2 gap-2">
          {srcTile('verify', <UserRound size={20} />, '我的慰假', '帶入我已核定的年資')}
          {srcTile('sandbox', <Users size={20} />, '幫別人試算', '自己輸入生效日')}
        </div>
      )}

      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      {mode === 'sandbox' || !selfPerson || !eff ? (
        <ComfortSandboxPanel key="sandbox" defaultYear={curYear} />
      ) : seniority.loading ? (
        <Card>載入我的年資資料中…</Card>
      ) : (
        <div className="space-y-3" data-testid="comfort-verify-panel">
          {!eff.isApproved && (
            <Notice tone="amber" title="身分資料待連長核定">核定前正式慰假暫計 0 日；下面先用你填的資料試算。</Notice>
          )}
          {seniority.request && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-xs ring-1 ring-stone-200" data-testid="seniority-request-status">
              <span>年資修正申請：生效日 <b>{seniority.request.proposedCommissionDate}</b>{seniority.request.rejectionReason ? `・退回：${seniority.request.rejectionReason}` : ''}</span>
              <Badge tone={REQ_STATUS_META[seniority.request.status].tone}>{REQ_STATUS_META[seniority.request.status].label}</Badge>
            </div>
          )}
          <ComfortSandboxPanel key={`mine-${approvedCommDate}-${priorSegments.length}-${absencePeriods.length}`} defaultYear={curYear} initial={myInitial} />
          <Button variant="secondary" className="w-full" onClick={openCorrectionSheet}>
            <FileEdit size={16} />我的年資資料有錯？提出修正
          </Button>
        </div>
      )}

      {selfPerson && (
        <Sheet open={sheetOpen} title={`提出年資資料修正（${personName(selfPerson)}）`} onClose={() => setSheetOpen(false)}>
          <div className="space-y-3">
            <Notice tone="blue">送出後將由<b>假參初審 → 連長複審</b>；連長核定後即正式更新任官／志願役生效日與不在職紀錄。</Notice>
            {/* 舊資料若已有「先前服役段」（生效日＝再入營日），保留原填法，避免兩種填法重複算 */}
            {propPriors.length === 0 && (
              <ReenlistFields value={propReenlist} onChange={setPropReenlist} commissionDate={propCommDate || null}
                onCommissionDate={setPropCommDate} commissionLabel="申請修正生效日" />
            )}
            {(propPriors.length > 0 || propReenlist.answer !== 'YES') && (
              <div>
                <div className="mb-1 text-sm font-bold text-stone-700">正確任官／志願役生效日期（必填）</div>
                <RocDateInput label="申請修正生效日" value={propCommDate} onChange={setPropCommDate} yearsBack={40} yearsAhead={1} newestFirst invalid />
              </div>
            )}

            <div className="space-y-1.5">
              {propPriors.length > 0 && <span className="text-xs font-bold text-stone-700">再入營先前服役年資區間（生效日＝再入營日）</span>}
              {propPriors.map((pr, idx) => (
                <div key={pr.id} className="space-y-2 rounded-xl bg-stone-50 p-2.5 text-xs ring-1 ring-stone-200/70">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-stone-700">先前服役段 #{idx + 1}</span>
                    <Button variant="ghost" className="!min-h-0 !px-2 !py-1" aria-label="刪除先前服役段" onClick={() => setPropPriors(propPriors.filter((_, i) => i !== idx))}><Trash2 size={15} /></Button>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <Field label="先前服役起日">
                      <Input aria-label={`先前服役起日 ${idx + 1}`} type="date" value={pr.startDate}
                        onChange={(e) => setPropPriors(propPriors.map((x, i) => (i === idx ? { ...x, startDate: e.target.value } : x)))} />
                    </Field>
                    <Field label="先前服役迄日">
                      <Input aria-label={`先前服役迄日 ${idx + 1}`} type="date" value={pr.endDate}
                        onChange={(e) => setPropPriors(propPriors.map((x, i) => (i === idx ? { ...x, endDate: e.target.value } : x)))} />
                    </Field>
                  </div>
                </div>
              ))}
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-stone-700">前一年度／歷年不在職區間（長訓／住院／育嬰留停）</span>
                <Button variant="secondary" className="!px-2.5 !py-1 !text-xs"
                  onClick={() => setPropAbsences([...propAbsences, { id: `ab-${Date.now()}`, kind: 'TRAINING', startDate: `${curYear - 1}-03-01`, endDate: `${curYear - 1}-05-31`, note: '' }])}>
                  <Plus size={13} />新增不在職區間
                </Button>
              </div>
              {propAbsences.map((ab, idx) => (
                <div key={ab.id} className="space-y-2 rounded-xl bg-stone-50 p-2.5 text-xs ring-1 ring-stone-200/70">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <Select aria-label={`不在職類別 ${idx + 1}`} value={ab.kind}
                        onChange={(e) => setPropAbsences(propAbsences.map((x, i) => (i === idx ? { ...x, kind: e.target.value as AbsenceKind } : x)))}>
                        {Object.entries(ABSENCE_KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </Select>
                    </div>
                    <Button variant="ghost" className="!min-h-0 shrink-0 !px-2 !py-1" aria-label="刪除不在職區間" onClick={() => setPropAbsences(propAbsences.filter((_, i) => i !== idx))}><Trash2 size={15} /></Button>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <Field label="不在職起日">
                      <Input aria-label={`不在職起日 ${idx + 1}`} type="date" value={ab.startDate}
                        onChange={(e) => setPropAbsences(propAbsences.map((x, i) => (i === idx ? { ...x, startDate: e.target.value } : x)))} />
                    </Field>
                    <Field label="不在職迄日">
                      <Input aria-label={`不在職迄日 ${idx + 1}`} type="date" value={ab.endDate}
                        onChange={(e) => setPropAbsences(propAbsences.map((x, i) => (i === idx ? { ...x, endDate: e.target.value } : x)))} />
                    </Field>
                  </div>
                </div>
              ))}
            </div>

            <Field label="修正說明與佐證依據（必填）" hint="例：依任官令字號核對生效日為 2023/07/01，或補登去年受訓結訓令區間">
              <TextArea aria-label="年資修正事由" rows={2} value={propReason} onChange={(e) => setPropReason(e.target.value)} placeholder="請填寫修正理由或人令依據" />
            </Field>

            {msg && msg.tone === 'red' && <Notice tone="red">{msg.text}</Notice>}
            <Button className="w-full !whitespace-normal py-2.5 text-center leading-snug" disabled={busy} onClick={handleSubmitCorrection}>
              {busy ? '送出中…' : '送出年資修正申請（假參初審 → 連長複審）'}
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  );

  if (!selfPerson) {
    return (
      <div className="mx-auto min-h-screen max-w-3xl pb-10">
        <header className="sticky top-0 z-30 flex items-center justify-between bg-brand-800 px-4 py-3 text-white shadow">
          <div className="flex items-center gap-1.5 text-lg font-black"><Calculator size={20} />休假存摺・獨立慰假試算</div>
          <button type="button" className="tap flex items-center gap-1 rounded-xl px-2 text-sm text-brand-100" onClick={() => go('wallet')}>
            <ArrowLeft size={18} />返回登入
          </button>
        </header>
        <main className="space-y-4 p-3 sm:p-4">{body}</main>
      </div>
    );
  }

  return body;
}
