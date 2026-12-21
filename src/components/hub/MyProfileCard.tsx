import { useState } from 'react';
import { Check, Pencil, UserRound } from 'lucide-react';
import { db } from '../../config/firebase';
import { pushOwnToRollcall } from '../../services/rollcallRosterWriter';
import { updateOwnIdentity } from '../../services/selfProfileService';
import type { Personnel } from '../../types/models';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { rocDateText } from '../../utils/rocDate';
import { ROLLCALL_RANKS, selfIdentityIssue, toRollcallRank, type MasterIdentity } from '../../utils/rollcallMaster';
import DepartmentPicker from '../onboarding/DepartmentPicker';
import { Button, Field, Input, Notice, Sheet } from '../ui';
import DischargeDateUpdater from '../wallet/DischargeDateUpdater';

/** 首頁「我的基本資料」：本人可改姓名、級職、班組與延後退伍日；其他欄位仍找假參或連長 */
export default function MyProfileCard({ person, uid }: { person: Personnel; uid: string }) {
  const cur = person.approvedProfile ?? person.submittedProfile;
  const discharge = resolveEffectiveProfile(person).expectedDischargeDate;
  const [form, setForm] = useState<MasterIdentity | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ tone: 'green' | 'amber'; text: string } | null>(null);
  const issue = form && selfIdentityIssue(form);
  const same = form && form.name.trim() === cur.name && form.rank === cur.rank && form.department === cur.department;

  const open = () => { setDone(null); setError(null); setForm({ name: cur.name, rank: toRollcallRank(cur.rank) ?? '', department: cur.department }); };
  const save = async () => {
    if (!form) return;
    setBusy(true); setError(null);
    try {
      const identity = { ...form, name: form.name.trim() };
      const { rollcallPersonId } = await updateOwnIdentity(db, person.personId, identity, uid);
      setForm(null);
      if (!rollcallPersonId) { setDone({ tone: 'amber', text: '存摺已更新。你還沒對上點名簿，請值星幫你對上後，點名簿會跟著改。' }); return; }
      const r = await pushOwnToRollcall({ rollcallPersonId, identity: { ...identity, gender: cur.gender } }).catch(() => ({ problem: 'OFFLINE' }));
      setDone(r.problem === 'OFFLINE' ? { tone: 'amber', text: '存摺已更新。點名簿剛才沒連上，值星或連長開啟存摺時會自動補改。' }
        : r.problem ? { tone: 'amber', text: `存摺已更新，但點名簿沒改到：${r.problem}。請找值星處理。` }
          : { tone: 'green', text: '已更新，點名簿也一起改好了。' });
    } catch (e) {
      setError((e as { code?: string }).code === 'permission-denied' ? '沒有存成功，請重新整理後再試；還是不行請找假參。' : (e as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <section className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200" data-testid="my-profile-card">
      <div className="flex items-center gap-3">
        <UserRound size={24} className="shrink-0 text-brand-800" />
        <div className="min-w-0 flex-1">
          <div className="text-lg font-black text-stone-900">{cur.rank} {cur.name}</div>
          <div className="text-sm font-semibold text-stone-600">{cur.department}</div>
          {discharge && <div className="text-xs font-semibold text-stone-600">退伍日 {rocDateText(discharge)}</div>}
        </div>
      </div>
      {done && <Notice tone={done.tone}>{done.text}</Notice>}
      <button type="button" onClick={open} data-testid="my-profile-edit"
        className="tap flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-white px-3 text-base font-black text-brand-800 ring-2 ring-brand-300 active:bg-brand-50">
        <Pencil size={18} />改姓名、級職、班組
      </button>
      <DischargeDateUpdater person={person} uid={uid} />
      <Sheet open={form !== null} title="改我的基本資料" onClose={() => { if (!busy) setForm(null); }}>
        {form && (
          <div className="space-y-4">
            <Field label="姓名"><Input value={form.name} maxLength={20} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <div>
              <div className="mb-1.5 text-sm font-bold text-stone-700">級職（點一下你現在的級職）</div>
              <div role="radiogroup" aria-label="級職" className="grid grid-cols-3 gap-2">
                {ROLLCALL_RANKS.map((r) => (
                  <button key={r} type="button" role="radio" aria-checked={form.rank === r} onClick={() => setForm({ ...form, rank: r })}
                    className={`min-h-[48px] rounded-xl px-1 text-sm font-black ring-2 ${form.rank === r ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-800 ring-stone-200'}`}>
                    {form.rank === r && <Check size={14} className="mr-0.5 inline" />}{r}
                  </button>
                ))}
              </div>
            </div>
            <DepartmentPicker listedOnly value={form.department} onChange={(department) => setForm({ ...form, department })} />
            <p className="text-sm text-stone-600">存檔後立即生效，點名簿會一起改；連長和假參會收到通知。</p>
            {issue && <Notice tone="amber">{issue}</Notice>}
            {error && <Notice tone="red">{error}</Notice>}
            <Button className="w-full py-3 text-base" disabled={busy || Boolean(issue) || Boolean(same)} onClick={save} data-testid="my-profile-save">
              {busy ? '儲存中…' : same ? '還沒有修改' : '確定修改'}
            </Button>
          </div>
        )}
      </Sheet>
    </section>
  );
}
