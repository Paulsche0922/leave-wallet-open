import { useState } from 'react';
import { CalendarPlus, Check } from 'lucide-react';
import { db } from '../../config/firebase';
import { extendOwnDischargeDate, selfDischargeDateIssue } from '../../services/dischargeDateService';
import type { Personnel } from '../../types/models';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { rocDateText } from '../../utils/rocDate';
import RocDateInput from '../RocDateInput';
import { Button, Notice, Sheet } from '../ui';

/** 本人延後退伍日（留營／續留營）：自己填、免核定、立即生效 */
export default function DischargeDateUpdater({ person, uid }: { person: Personnel; uid: string }) {
  const current = resolveEffectiveProfile(person).expectedDischargeDate || '';
  const [open, setOpen] = useState(false);
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const issue = next ? selfDischargeDateIssue(current, next) : null;

  const save = async () => {
    setBusy(true); setError(null);
    try {
      await extendOwnDischargeDate(db, person.personId, next, uid);
      setSaved(true); setOpen(false); setNext('');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <>
      {saved && <p className="mb-2 flex items-center gap-1 text-sm font-bold text-emerald-700"><Check size={16} />退伍日已更新，立即生效</p>}
      <button type="button" data-testid="discharge-extend-open" onClick={() => { setSaved(false); setError(null); setOpen(true); }}
        className="tap flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-white px-3 text-base font-black text-brand-800 ring-2 ring-brand-300 active:bg-brand-50">
        <CalendarPlus size={20} />我有續留營，更新退伍日
      </button>
      <Sheet open={open} title="更新退伍日（留營／續留營）" onClose={() => setOpen(false)}>
        <div className="space-y-3">
          <div className="rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200">
            <div className="text-xs font-bold text-stone-500">目前的退伍日</div>
            <div className="text-sm font-black text-stone-900">{current ? rocDateText(current) : '未填'}</div>
          </div>
          <div>
            <div className="mb-1 text-sm font-black text-stone-800">新的退伍日（看留營人令上的日期）</div>
            <RocDateInput label="新的退伍日" value={next} onChange={setNext} yearsBack={0} yearsAhead={30} invalid={Boolean(issue)} />
          </div>
          {issue && <Notice tone="amber">{issue}</Notice>}
          {error && <Notice tone="red">{error}</Notice>}
          <p className="text-xs text-stone-600">自己填就生效，不用等核定；連長和假參會收到通知。自己只能往後延，填錯要改早請找假參。</p>
          <Button className="w-full py-3 text-base" disabled={busy || !next || Boolean(issue)} onClick={save} data-testid="discharge-extend-save">
            {busy ? '儲存中…' : '確定更新退伍日'}
          </Button>
        </div>
      </Sheet>
    </>
  );
}
