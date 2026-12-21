import { useState } from 'react';
import { db } from '../../config/firebase';
import { usePersonSeniorityData } from '../../hooks/useCalendarAndCalculator';
import { personName } from '../../hooks/useLedger';
import { comfortEffect, describePeriod, saveAbsencePeriods, submitAbsenceRequest } from '../../services/absencePeriodService';
import { updatePersonProfile, type Actor } from '../../services/personnelService';
import { approveSeniorityRequest, submitSeniorityCorrectionRequest } from '../../services/seniorityRequestService';
import type { Personnel, PersonProfile, PersonSeniorityRecord, SeniorityCorrectionRequest } from '../../types/models';
import { mergeReenlist, reenlistBreak, reenlistFromBreak, validateReenlist } from '../../utils/reenlistEngine';
import ProfileForm, { validateProfile } from '../onboarding/ProfileForm';
import { Button, Notice, Sheet } from '../ui';

interface Props { person: Personnel | null; actor: Actor; onClose: () => void; onSaved: (text: string) => void }

/** 編輯基本資料（含再入營三個日期）：連長儲存直接生效；假參／管理者改的基本資料送連長複審 */
export default function PersonEditSheet({ person, actor, onClose, onSaved }: Props) {
  const s = usePersonSeniorityData(person?.personId ?? null);
  return (
    <Sheet open={person !== null} title={person ? `編輯基本資料（${personName(person)}）` : ''} onClose={onClose}>
      {person && (s.loading ? <p className="py-6 text-center text-sm">載入中…</p>
        : <EditBody key={person.personId} person={person} record={s.record} request={s.request} actor={actor} onSaved={onSaved} />)}
    </Sheet>
  );
}

function EditBody({ person, record, request, actor, onSaved }: {
  person: Personnel; record: PersonSeniorityRecord | null; request: SeniorityCorrectionRequest | null; actor: Actor; onSaved: (text: string) => void;
}) {
  const isCmd = actor.role === 'commander';
  // 開啟當下的資料當基準：編輯到一半別人送出新資料，不會把畫面蓋掉
  const [pending] = useState(() => (request && (request.status === 'PENDING_HR' || request.status === 'PENDING_COMMANDER') ? request : null));
  const [baseRecord] = useState(record);
  const base = pending ?? baseRecord;
  const [profile, setProfile] = useState<PersonProfile>(() => {
    const p = { ...(person.submittedProfile ?? person.approvedProfile) };
    return pending && isCmd ? { ...p, commissionDate: pending.proposedCommissionDate } : p;
  });
  const [reenlist, setReenlist] = useState(() => reenlistFromBreak(base?.absencePeriods.find((a) => a.kind === 'SUSPENSION_BREAK')));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 舊填法（生效日＝再入營日＋先前服役段）不混用；別人的待審單只有連長能在這裡一併核定
  const oldStyle = (base?.priorSegments.length ?? 0) > 0;
  const canEditReenlist = !oldStyle && (!pending || isCmd);

  const save = async () => {
    const errs = [...validateProfile(profile), ...(canEditReenlist ? validateReenlist(reenlist, profile.serviceType, profile.commissionDate) : [])];
    if (errs.length) return setErr(errs.join('；'));
    setBusy(true); setErr(null);
    try {
      await updatePersonProfile(db, person.personId, profile, actor);
      const before = base?.absencePeriods ?? [];
      const brk = profile.serviceType === 'VOLUNTEER' ? reenlistBreak(reenlist) : null;
      const next = mergeReenlist(before, brk);
      const changed = JSON.stringify(next) !== JSON.stringify(before);
      let extra = '';
      if (canEditReenlist && profile.serviceType === 'VOLUNTEER' && (changed || (pending && isCmd))) {
        if (pending && isCmd) {
          await approveSeniorityRequest(db, { ...pending, proposedCommissionDate: profile.commissionDate!, absencePeriods: next }, { ...person, submittedProfile: profile, approvedProfile: profile }, actor.uid);
          extra = '，他送的年資修正也一併核定';
        } else if (isCmd) {
          await saveAbsencePeriods(db, { personId: person.personId, record: baseRecord, absencePeriods: next, actorUid: actor.uid,
            note: `連長${brk ? `設定：${describePeriod(brk)}` : '刪除退伍再入營中斷期間'}` });
          extra = '，再入營日期已更新';
        } else if (actor.role === 'hr') {
          const added = next.find((a) => a.kind === 'SUSPENSION_BREAK');
          const change = brk && added ? { action: 'ADD' as const, period: added } : { action: 'DELETE' as const, period: before.find((a) => a.kind === 'SUSPENSION_BREAK')! };
          await submitAbsenceRequest(db, actor.uid, { ...change, personId: person.personId, personDisplayName: `${profile.rank} ${profile.name}`,
            effect: comfortEffect({ ...person, approvedProfile: profile }, baseRecord, change) });
          extra = '，再入營日期已呈核給連長';
        } else {
          await submitSeniorityCorrectionRequest(db, {
            personId: person.personId, personDisplayName: `${profile.rank} ${profile.name}`, department: profile.department,
            proposedCommissionDate: profile.commissionDate!, priorSegments: [], absencePeriods: next, reason: '幹部編輯：修正退伍後再入營日期', actorUid: actor.uid,
          });
          extra = '，再入營日期已送審';
        }
      }
      onSaved(`已更新 ${profile.name} 基本資料${isCmd ? '（已直接核定）' : '（已送連長核定）'}${extra}`);
    } catch (e) {
      setErr(`儲存失敗：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <Notice tone="blue">{isCmd ? '連長修改後直接核定生效。' : '假參／管理者修改後送連長複審核定（核定前仍沿用原已核定資料或保底設定）。'}</Notice>
      {pending && (
        <Notice tone="amber" title="他有一張年資修正還沒核定">
          {isCmd ? '下面已帶入他填的日期。對過文件後按儲存，就等於一起核定。' : '請先到「簽核 → 年資修正」處理，這裡暫時不能改再入營日期。'}
        </Notice>
      )}
      {oldStyle && <Notice tone="stone">他的再入營用舊填法登錄（先前服役段：{base!.priorSegments.map((s) => `${s.startDate}～${s.endDate}`).join('、')}），生效日就是再入營日，請勿改成第一次志願役日期。</Notice>}
      <ProfileForm value={profile} onChange={setProfile} reenlist={canEditReenlist ? reenlist : undefined} onReenlist={canEditReenlist ? setReenlist : undefined} />
      {err && <Notice tone="red">{err}</Notice>}
      <Button className="w-full" disabled={busy} onClick={save}>{busy ? '儲存中…' : '儲存基本資料'}</Button>
    </div>
  );
}
