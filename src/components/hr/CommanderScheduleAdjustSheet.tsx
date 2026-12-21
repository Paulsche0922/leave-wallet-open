import { useEffect, useState } from 'react';
import { CheckCheck, Save } from 'lucide-react';
import { db } from '../../config/firebase';
import { scheduleSyncId } from '../../services/leaveApprovalService';
import type { RollcallLeaveSyncDoc } from '../../services/rollcallSyncContract';
import { microAdjustSchedule } from '../../services/unitCalendarService';
import type {
  AccountRole, LeaveRecord, Personnel, Punishment, WeeklyScheduleEntry, YMD,
} from '../../types/models';
import { daysBetween } from '../../utils/taipeiTime';
import { Button, Field, Input, Notice, Sheet } from '../ui';

export interface CommanderScheduleAdjustSheetProps {
  target: WeeklyScheduleEntry | null;
  onClose: () => void;
  onDone: (message: string) => void;
  actor: { uid: string; role: AccountRole };
  commanderDelegating: boolean;
  person: Personnel | null;
  punishments: readonly Punishment[];
  existingRecords: readonly LeaveRecord[];
  existingSync: RollcallLeaveSyncDoc | null;
  today: YMD;
}

export default function CommanderScheduleAdjustSheet({
  target, onClose, onDone, actor, commanderDelegating, person,
  punishments, existingRecords, existingSync, today,
}: CommanderScheduleAdjustSheetProps) {
  const [startDate, setStartDate] = useState<YMD>('');
  const [endDate, setEndDate] = useState<YMD>('');
  const [plusHalf, setPlusHalf] = useState(false);
  const [batchLabel, setBatchLabel] = useState('');
  const [stayReason, setStayReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!target) return;
    setStartDate(target.leaveStartDate ?? target.weekStart);
    setEndDate(target.leaveEndDate ?? target.weekStart);
    const calSpan = target.leaveStartDate && target.leaveEndDate
      ? daysBetween(target.leaveStartDate, target.leaveEndDate) + 1
      : 0;
    setPlusHalf(calSpan > 0 && Math.abs(target.scheduledDays - (calSpan + 0.5)) < 1e-6);
    setBatchLabel(target.batchLabel ?? '');
    setStayReason(target.staybehindReason ?? '');
    setErr(null);
  }, [target]);

  if (!target) return null;

  const submit = async (approveAndPublish: boolean) => {
    setErr(null);
    setBusy(true);
    try {
      await microAdjustSchedule(db, {
        entry: target,
        person,
        punishments,
        leaveStartDate: target.mode === 'LEAVE' ? startDate : null,
        leaveEndDate: target.mode === 'LEAVE' ? endDate : null,
        plusHalfDay: plusHalf,
        batchLabel,
        staybehindReason: stayReason,
        actor,
        commanderDelegating,
        approveAndPublish,
        existingRecords,
        existingSync: existingSync ?? (target ? null : null),
        today,
      });
      onClose();
      onDone(
        approveAndPublish
          ? `連長已微調並核定公告：${target.personDisplayName}（已發送核定憑證卡並同步公開行事曆／點名簿${scheduleSyncId(target.id) ? '' : ''}）`
          : `已儲存微調內容：${target.personDisplayName}`,
      );
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={target !== null} title={`連長微調與核定公告：${target.personDisplayName}`} onClose={onClose}>
      <div className="space-y-3">
        <Field label="梯次／編組標籤">
          <Input aria-label="微調梯次標籤" value={batchLabel} onChange={(e) => setBatchLabel(e.target.value)} placeholder="例：第一梯、第二梯" />
        </Field>
        {target.mode === 'LEAVE' ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Field label="微調休假起日">
                <Input aria-label="微調休假起日" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
              </Field>
              <Field label="微調休假迄日">
                <Input aria-label="微調休假迄日" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
              </Field>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-bold text-stone-800">
              <input type="checkbox" aria-label="微調加 0.5 日" className="h-4 w-4" checked={plusHalf} onChange={(e) => setPlusHalf(e.target.checked)} />
              尾端加 0.5 日（系統自動依居住地與管制重算放收假鐘點）
            </label>
          </>
        ) : (
          <Field label="微調留守原因">
            <Input aria-label="微調留守原因" value={stayReason} onChange={(e) => setStayReason(e.target.value)} />
          </Field>
        )}

        {err && <Notice tone="red">{err}</Notice>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Button variant="secondary" disabled={busy} onClick={() => submit(false)}>
            <Save size={15} />僅儲存微調
          </Button>
          <Button disabled={busy} onClick={() => submit(true)}>
            <CheckCheck size={15} />微調並核定公告
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
