import { useEffect } from 'react';
import { splitPlace, withPlace } from '../../utils/officialPlace';
import OfficialPlacePicker from '../leave/OfficialPlacePicker';
import { Field, Select, TextArea } from '../ui';

interface DeputyOption { personId: string; personDisplayName: string; department: string }

/** 請假精靈第 2 步：事由（必填）＋職務代理人（選填） */
export function LeaveReasonStep({ reason, onReason, deputyId, onDeputy, deputies, needPlace }: {
  reason: string; onReason: (v: string) => void; deputyId: string; onDeputy: (v: string) => void; deputies: readonly DeputyOption[];
  /** 這次請假含洽公：要選地點 */
  needPlace: boolean;
}) {
  const { place, text } = splitPlace(reason);
  // 改成不是洽公就把地點拿掉
  useEffect(() => { if (!needPlace && place) onReason(text); }, [needPlace, place, text, onReason]);
  return (
    <>
      {needPlace && <OfficialPlacePicker place={place} onPick={(v) => onReason(withPlace(v, text))} />}
      <Field label="請假事由（必填）" hint="所有假別都要填寫原因">
        <TextArea aria-label="請假事由" rows={3} value={text} onChange={(e) => onReason(needPlace ? withPlace(place, e.target.value) : e.target.value)} placeholder="例：返鄉處理家務、校班結訓休假、公出洽公" />
      </Field>
      <Field label="在營職務代理人（選填；有指定會自動雙向防撞期）">
        <Select aria-label="職務代理人" value={deputyId} onChange={(e) => onDeputy(e.target.value)}>
          <option value="">（不指定代理人）</option>
          {deputies.map((d) => <option key={d.personId} value={d.personId}>{d.personDisplayName}・{d.department}</option>)}
        </Select>
      </Field>
    </>
  );
}

/** 請假精靈確認頁上方：事由與代理人回顧 */
export function LeaveRecap({ reason, deputyName }: { reason: string; deputyName: string | null }) {
  return (
    <div className="rounded-xl bg-white p-3 text-sm ring-1 ring-stone-200" data-testid="leave-wizard-recap">
      <div><span className="font-black text-stone-500">事由：</span>{splitPlace(reason).text.trim() ? reason.trim() : <span className="font-black text-red-600">還沒填</span>}</div>
      <div className="mt-1"><span className="font-black text-stone-500">代理人：</span>{deputyName ?? '不指定'}</div>
    </div>
  );
}
