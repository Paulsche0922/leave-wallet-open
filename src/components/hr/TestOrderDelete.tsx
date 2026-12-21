import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { auth, db } from '../../config/firebase';
import { inspectTestOrder, type CleanupTarget } from '../../services/testOrderCleanup';
import { Button, Field, Input } from '../ui';

export default function TestOrderDelete({ target, onCancel, onDone }: {
  target: CleanupTarget; onCancel?: () => void; onDone: (text: string) => void;
}) {
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof inspectTestOrder>>>();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const item = target.kind === 'S' ? target.s : target.r;
  const dates = target.kind === 'R' ? target.r.startAt + ' ～ ' + target.r.endAt
    : target.s.mode === 'STAYBEHIND' ? target.s.staybehindDates?.join('、') || target.s.weekStart + ' 週'
      : target.s.leaveStartDate + ' ～ ' + target.s.leaveEndDate;
  const check = async () => {
    if (busy || (preview && typed !== '永久刪除')) return;
    setBusy(true);
    setError('');
    try {
      const result = await inspectTestOrder(db, target, preview?.token, auth.currentUser?.uid);
      if (preview) onDone('已永久刪除此單及關聯資料');
      else setPreview(result);
    } catch (e) {
      setPreview(undefined);
      setTyped('');
      setError((e as Error).message);
    } finally { setBusy(false); }
  };
  return (
    <section className="space-y-3 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-950">
      <h3 className="flex items-center gap-2 font-black"><Trash2 size={18} />永久刪除測試單</h3>
      <div className="break-words">
        <strong>{item.personDisplayName} · {target.kind === 'R' ? '請假' : target.s.mode === 'STAYBEHIND' ? '留守' : '排休'}</strong>
        <div>{dates}</div>
        <div className="break-all text-xs">單號 {item.id}</div>
      </div>
      <p>只清除這一張。刪除後無法復原或重送，不會更動人工點名或其他單據；會跳通知告知本人單據已刪除。</p>
      {preview && <>
        <p className="font-bold">原單及憑證、扣假紀錄 {preview.records} 筆、公開行事曆 {Number(preview.calendar)} 筆、同步提示 {Number(preview.sync)} 筆將一併刪除。</p>
        <Field label="確認是測試單，請輸入「永久刪除」">
          <Input value={typed} autoComplete="off" onChange={e => setTyped(e.target.value)} disabled={busy} />
        </Field>
      </>}
      {error && <p role="alert" className="font-bold text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {onCancel && <Button variant="secondary" disabled={busy} onClick={onCancel}>取消</Button>}
        <Button variant="danger" disabled={busy || (!!preview && typed !== '永久刪除')} onClick={check}>
          {busy ? '處理中…' : preview ? '確定永久刪除這一張' : '檢查要清除的資料'}
        </Button>
      </div>
    </section>
  );
}
