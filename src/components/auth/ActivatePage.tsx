import { useState } from 'react';
import { ArrowLeft, CheckCircle2 } from 'lucide-react';
import { auth, db } from '../../config/firebase';
import {
  abandonActivation, completePersonBound, friendlyAuthError, completeWithProfile, isValidPhone, startActivation, validatePassword,
  type ActivationInfo,
} from '../../services/authAndOnboardingService';
import { go } from '../../hooks/useHashRoute';
import { cleanInviteCode } from '../../utils/inviteLink';
import { Button, Card, Field, Input, Notice } from '../ui';
import ProfileForm, { emptyProfile, validateProfile } from '../onboarding/ProfileForm';
import { emptyReenlist, reenlistBreak, validateReenlist } from '../../utils/reenlistEngine';
import { submitSeniorityCorrectionRequest } from '../../services/seniorityRequestService';
import RollcallSelfMatchStep, { type RollcallSelfMatch } from '../onboarding/RollcallSelfMatchStep';
import type { PersonProfile } from '../../types/models';
import { MIN_PASSWORD_LENGTH } from '../../constants/leaveTypes';

/**
 * 首次開通：手機＋限時一次性開通碼＋自設密碼。
 * - 管理端已代建檔 → 直接綁定，免填資料。
 * - 連隊邀請碼（自助）或連長首位開通 → 需填基本資料。
 * resume：已建立 Auth 帳號但尚未完成綁定時（例如中途關閉頁面）接續。
 */
export default function ActivatePage({ resume = false, presetCode = null }: { resume?: boolean; presetCode?: string | null }) {
  const [phone, setPhone] = useState(resume ? (auth.currentUser?.email?.split(/[.@]/)[0] ?? '') : '');
  const [code, setCode] = useState(() => cleanInviteCode(presetCode));
  const fromLink = !resume && cleanInviteCode(presetCode).length > 0;
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<{ info: ActivationInfo; created: boolean } | null>(null);
  const [profile, setProfile] = useState<PersonProfile>(emptyProfile());
  const [indAnswered, setIndAnswered] = useState(false);
  const [svcAnswered, setSvcAnswered] = useState(false);
  const [reenlist, setReenlist] = useState(emptyReenlist());
  // 邀請碼自助開通：先在點名簿找到本人（undefined = 尚未完成這一步）
  const [rcMatch, setRcMatch] = useState<RollcallSelfMatch | undefined>(undefined);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const p = phone.replace(/\D/g, '');
    if (!isValidPhone(p)) return setErr('手機須為 09 開頭 10 碼');
    const pwErr = resume ? null : validatePassword(pw, pw2, p);
    if (pwErr) return setErr(pwErr);
    setBusy(true);
    try {
      const r = await startActivation(auth, db, p, code, resume ? '' : pw);
      if (!r.ok) return setErr(r.error);
      if (r.info.type === 'PERSON_BOUND') {
        await completePersonBound(auth, db, r.info, p);
        go('wallet');
      } else {
        setStep({ info: r.info, created: r.createdNewUser });
      }
    } catch (e2) {
      setErr(`開通失敗：${friendlyAuthError(e2, 'verify')}`);
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    if (!step) return;
    const errs = [
      ...(svcAnswered ? [] : ['請點選「義務役」或「志願役」']), ...(indAnswered ? [] : ['請點選「是不是原住民」']), ...validateProfile(profile),
      ...validateReenlist(reenlist, profile.serviceType, profile.commissionDate),
    ];
    if (errs.length) return setErr(errs.join('；'));
    setBusy(true);
    setErr(null);
    try {
      const personId = await completeWithProfile(auth, db, step.info, phone.replace(/\D/g, ''), profile, rcMatch?.rollcallPersonId ?? null);
      // 再入營：中間離開的期間另送「年資修正」（假參初審 → 連長複審），核定後慰勞假才會扣掉這段
      const brk = profile.serviceType === 'VOLUNTEER' ? reenlistBreak(reenlist) : null;
      if (brk && profile.commissionDate && auth.currentUser) {
        await submitSeniorityCorrectionRequest(db, {
          personId, personDisplayName: `${profile.rank} ${profile.name}`, department: profile.department,
          proposedCommissionDate: profile.commissionDate, priorSegments: [], absencePeriods: [brk],
          reason: '首次開通填報：退伍後再入營，中間不在營期間不計年資', actorUid: auth.currentUser.uid,
        }).catch(() => window.alert('帳號已開通，但「退伍後再入營」的期間沒有送出。請到「慰假計算機 → 我的年資資料有錯」再送一次。'));
      }
      go('wallet');
    } catch (e2) {
      setErr(friendlyAuthError(e2, 'submit'));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    await abandonActivation(auth, step?.created ?? false);
    setStep(null);
    go('wallet');
  };

  if (step) {
    const isBoot = step.info.type === 'BOOTSTRAP_COMMANDER';
    if (!isBoot && rcMatch === undefined) {
      return (
        <div className="mx-auto max-w-md space-y-4 p-4">
          <h1 className="text-xl font-black text-brand-800">自助填報基本資料</h1>
          <RollcallSelfMatchStep onDone={(m) => { setRcMatch(m); setProfile((p) => ({ ...p, ...m.profilePatch })); }} />
          <Button variant="secondary" className="w-full" onClick={cancel} disabled={busy}>取消</Button>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-md space-y-4 p-4">
        <h1 className="text-xl font-black text-brand-800">{isBoot ? '連長首位開通' : '自助填報基本資料'}</h1>
        <Notice tone={isBoot ? 'green' : 'amber'}>
          {isBoot ? '送出後即成為連長（最高管理者），資料直接核定生效。' : '送出後需經連長核定。核定前依規定一律按「住駐地縣市、非原住民、無外宿資格、慰假 0 日」計算。'}
        </Notice>
        {rcMatch?.label && (
          <Notice tone="green" title={`已對到點名簿：${rcMatch.label}`}>
            級職、姓名、班組、性別依點名簿帶入（如有錯請洽假參改點名簿）。請補完下面其餘欄位。
            <button type="button" className="ml-1 underline" onClick={() => { setRcMatch(undefined); setProfile(emptyProfile()); setIndAnswered(false); setSvcAnswered(false); setReenlist(emptyReenlist()); }}>選錯了，重找</button>
          </Notice>
        )}
        <Card><ProfileForm value={profile} onChange={setProfile} locked={rcMatch?.locked ?? []}
          indigenousAnswered={indAnswered} onIndigenousAnswered={() => setIndAnswered(true)} serviceAnswered={svcAnswered} onServiceAnswered={() => setSvcAnswered(true)} reenlist={reenlist} onReenlist={setReenlist} /></Card>
        {err && <Notice tone="red">{err}</Notice>}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={cancel} disabled={busy}>取消</Button>
          <Button className="flex-1" onClick={finish} disabled={busy}><CheckCircle2 size={18} />{busy ? '送出中…' : '送出開通'}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-4">
      <button className="tap flex items-center gap-1 self-start text-sm text-brand-700" onClick={() => (resume ? cancel() : go('wallet'))}>
        <ArrowLeft size={18} />{resume ? '登出' : '回登入'}
      </button>
      <h1 className="text-2xl font-black text-brand-800">{resume ? '完成開通' : '首次開通'}</h1>
      {resume && <Notice tone="amber">此帳號尚未完成開通，請再次輸入開通碼。</Notice>}
      {fromLink && (
        <Notice tone="green" title="開通碼已自動帶入">
          只要填 <b>① 手機號碼</b>、<b>② 自設密碼（兩次）</b>，再按「驗證開通碼」就好。
        </Notice>
      )}
      <Card>
        <form className="space-y-3" onSubmit={start}>
          <Field label="手機號碼（即帳號）">
            <Input inputMode="numeric" value={phone} disabled={resume} onChange={(e) => setPhone(e.target.value)} placeholder="09xxxxxxxx" />
          </Field>
          <Field label="開通碼" hint="12 碼英數，由假參或連長發給；時間到會失效">
            <Input autoCapitalize="characters" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          {!resume && (
            <>
              <Field label="自設密碼" hint={`至少 ${MIN_PASSWORD_LENGTH} 碼，不可含手機號碼或末四碼`}>
                <Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
              </Field>
              <Field label="再輸入一次密碼">
                <Input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
              </Field>
            </>
          )}
          {err && <Notice tone="red">{err}</Notice>}
          <Button type="submit" className="w-full" disabled={busy}>{busy ? '驗證中…' : '驗證開通碼'}</Button>
        </form>
      </Card>
    </div>
  );
}
