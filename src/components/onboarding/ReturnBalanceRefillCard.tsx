import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { db } from '../../config/firebase';
import { RESIDENCE_LABELS } from '../../constants/leaveTypes';
import { personName } from '../../hooks/useLedger';
import { submitReturnBalanceRefill } from '../../services/separationService';
import type { Personnel, ReturnBalanceRefillRequest } from '../../types/models';
import { currentYearTaipei, todayTaipei } from '../../utils/taipeiTime';
import { Badge, Button, Card, Field, Input, Notice } from '../ui';

export interface ReturnBalanceRefillCardProps {
  person: Personnel;
  existingReq: ReturnBalanceRefillRequest | null;
  actorUid: string;
  onSubmitted?: (msg: string) => void;
}

/**
 * 調出人員（ARCHIVED_TRANSFERRED）回鍋復歸攜入假數重填表單：
 * - 自動帶入存檔之歷史基本身分資料（姓名、階級、排組、性別、原住民族別、初任官日、居住地免重打）。
 * - 強制將所有舊假別餘額歸零重填，送假參初審與連長複審核定後恢復 ACTIVE 在職與新攜入額度。
 */
export default function ReturnBalanceRefillCard({
  person, existingReq, actorUid, onSubmitted,
}: ReturnBalanceRefillCardProps) {
  const pr = person.approvedProfile ?? person.submittedProfile;
  const [returnDate, setReturnDate] = useState(existingReq?.returnDate ?? todayTaipei());
  const [year, setYear] = useState(String(existingReq?.year ?? currentYearTaipei()));
  // 預設全部強制歸零（0），要求依最新攜入假卡重填
  const [comfort, setComfort] = useState(existingReq ? String(existingReq.comfortQuota) : '0');
  const [comp, setComp] = useState(existingReq ? String(existingReq.carryIn.compensatory) : '0');
  const [honor, setHonor] = useState(existingReq ? String(existingReq.carryIn.honor) : '0');
  const [debt, setDebt] = useState(existingReq ? String(existingReq.carryIn.advanceDebt) : '0');
  const [note, setNote] = useState(existingReq?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const submit = async () => {
    setMsg(null);
    const yr = Number(year.trim());
    const c1 = Number(comfort.trim());
    const c2 = Number(comp.trim());
    const c3 = Number(honor.trim());
    const c4 = Number(debt.trim());
    if (!Number.isInteger(yr) || yr < 2000 || yr > 2100) {
      setMsg({ tone: 'red', text: '請填寫有效適用年度' });
      return;
    }
    setBusy(true);
    try {
      await submitReturnBalanceRefill(db, {
        person,
        returnDate,
        year: yr,
        comfortQuota: c1,
        carryIn: { compensatory: c2, honor: c3, advanceDebt: c4 },
        note: note || `${returnDate} 調回本連復歸攜入假卡重填`,
        actorUid,
      });
      const okText = `已送出 ${personName(person)} 調回本連復歸攜入假數重填單（待假參初審 → 連長複審核定）`;
      setMsg({ tone: 'green', text: okText });
      onSubmitted?.(okText);
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={`🔄 調回本連復歸：重填攜入假數（${personName(person)}）`}
      right={existingReq && (
        <Badge tone={existingReq.status === 'APPROVED' ? 'green' : existingReq.status === 'REJECTED_BY_HR' ? 'red' : 'amber'}>
          {existingReq.status === 'PENDING_HR' ? '待假參初審'
            : existingReq.status === 'PENDING_COMMANDER' ? '待連長複審'
              : existingReq.status === 'REJECTED_BY_HR' ? '退回補正' : '已核定復歸'}
        </Badge>
      )}
    >
      <div className="space-y-3" data-testid="return-refill-card">
        <Notice tone="amber" title="已自動帶入歷史基本身分｜舊假別餘額已強制歸零">
          人員於外單位服役期間假數已變動，系統自動保留存檔基本身分免重打，並<b>強制歸零舊假數</b>。請依調職攜入假卡重新填寫當年度最新假數，經假參初審與連長複審核定後即啟用。
        </Notice>

        <div className="rounded-xl bg-stone-50 p-3 text-xs text-stone-700 ring-1 ring-stone-200" data-testid="return-restored-identity">
          <div className="font-bold text-stone-900">自動抓回之存檔基本身分：</div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
            <span>姓名階級：<b>{pr.rank} {pr.name}</b></span>
            <span>原排組：<b>{pr.department}</b></span>
            <span>性別：<b>{pr.gender === 'MALE' ? '男' : '女'}</b></span>
            <span>居住地：<b>{RESIDENCE_LABELS[pr.residenceZone]}</b></span>
            <span>原住民：<b>{pr.isIndigenous ? `是（${pr.indigenousTribe ?? '未註記'}）` : '否'}</b></span>
            {pr.commissionDate && <span>任官／生效日：<b>{pr.commissionDate}</b></span>}
          </div>
        </div>

        {existingReq?.rejectionReason && (
          <Notice tone="red" title="退回補正理由">{existingReq.rejectionReason}</Notice>
        )}

        <div className="grid grid-cols-2 gap-2">
          <Field label="調回報到生效日">
            <Input aria-label="調回報到生效日" type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
          </Field>
          <Field label="攜入額度適用年度">
            <Input aria-label="攜入適用年度" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} />
          </Field>
          <Field label="當年度剩餘慰勞假（日）">
            <Input aria-label="回鍋剩餘慰假" inputMode="decimal" value={comfort} onChange={(e) => setComfort(e.target.value)} />
          </Field>
          <Field label="攜入補假（日）">
            <Input aria-label="回鍋攜入補假" inputMode="decimal" value={comp} onChange={(e) => setComp(e.target.value)} />
          </Field>
          <Field label="攜入榮譽假（日）">
            <Input aria-label="回鍋攜入榮譽假" inputMode="decimal" value={honor} onChange={(e) => setHonor(e.target.value)} />
          </Field>
          <Field label="攜入尚欠預假（日）">
            <Input aria-label="回鍋尚欠預假" inputMode="decimal" value={debt} onChange={(e) => setDebt(e.target.value)} />
          </Field>
        </div>

        <Field label="攜入假卡依據／備註">
          <Input aria-label="回鍋攜入備註" value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：依原單位離職假卡銜接函重填" />
        </Field>

        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        <Button className="w-full" disabled={busy} onClick={submit}>
          <RotateCcw size={16} />{busy ? '送出中…' : '送出回鍋攜入假數（送假參初審 → 連長複審）'}
        </Button>
      </div>
    </Card>
  );
}
