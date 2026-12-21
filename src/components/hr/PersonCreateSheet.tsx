import { useState } from 'react';
import { db } from '../../config/firebase';
import { createPersonSingle, type Actor } from '../../services/personnelService';
import { isValidPhone } from '../../services/authAndOnboardingService';
import { ROLLCALL_ID_RE } from '../../utils/csvImportEngine';
import { MANUAL_OPENING_COMFORT_MAX_YEAR } from '../../utils/annualComfortQuotaResolver';
import { currentYearTaipei, resolveYearInput } from '../../utils/taipeiTime';
import type { PersonProfile } from '../../types/models';
import { Button, Field, Input, Notice, Sheet } from '../ui';
import { saveAbsencePeriods, describePeriod, submitAbsenceRequest } from '../../services/absencePeriodService';
import { submitSeniorityCorrectionRequest } from '../../services/seniorityRequestService';
import { emptyReenlist, reenlistBreak, validateReenlist } from '../../utils/reenlistEngine';
import ProfileForm, { emptyProfile, validateProfile } from '../onboarding/ProfileForm';

/** 單筆快速代建檔：期初年度可指定，未指定時自動採用台灣時間當年；連長建立直接核定，假參／管理者建立送連長核定 */
export default function PersonCreateSheet({ open, onClose, actor, existingPhones }: { open: boolean; onClose: () => void; actor: Actor; existingPhones: ReadonlySet<string> }) {
  const [phone, setPhone] = useState('');
  const [rollcallId, setRollcallId] = useState('');
  const [openingYear, setOpeningYear] = useState('');
  const [comfort, setComfort] = useState('');
  const [profile, setProfile] = useState<PersonProfile>(emptyProfile());
  const [indAnswered, setIndAnswered] = useState(false);
  const [svcAnswered, setSvcAnswered] = useState(false);
  const [reenlist, setReenlist] = useState(emptyReenlist());
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const curYear = currentYearTaipei();
  const yearRes = resolveYearInput(openingYear);
  const displayYear = Number.isInteger(yearRes.year) ? yearRes.year : curYear;
  const allowManualComfort = displayYear <= MANUAL_OPENING_COMFORT_MAX_YEAR;

  const submit = async () => {
    setErr(null); setOk(null);
    const p = phone.replace(/\D/g, '');
    const errs = [
      ...(svcAnswered ? [] : ['請點選「義務役」或「志願役」']), ...(indAnswered ? [] : ['請點選「是不是原住民」']), ...validateProfile(profile),
      ...validateReenlist(reenlist, profile.serviceType, profile.commissionDate),
    ];
    if (!isValidPhone(p)) errs.unshift('手機須為 09 開頭 10 碼');
    if (existingPhones.has(p)) errs.unshift('名冊中已有此手機（重複）');
    if (rollcallId && !ROLLCALL_ID_RE.test(rollcallId)) errs.push('點名簿ID 格式錯誤');
    const resolved = resolveYearInput(openingYear);
    if (resolved.error) errs.push(`期初${resolved.error}`);
    const isManualYear = resolved.year <= MANUAL_OPENING_COMFORT_MAX_YEAR;
    const c = !isManualYear || comfort.trim() === '' ? null : Number(comfort);
    if (c !== null && (!Number.isFinite(c) || c < 0 || (c * 2) % 1 !== 0)) errs.push('慰假額度須為 0.5 的倍數');
    if (errs.length) return setErr(errs.join('；'));
    setBusy(true);
    try {
      const personId = await createPersonSingle(db, { phone: p, rollcallPersonId: rollcallId || null, profile, openingYear: resolved.year, comfortQuota: c, carryIn: null }, actor);
      // 再入營中斷期間會影響慰假：連長直接設定；假參呈核給連長；管理者送年資修正給假參初審、連長複審
      const brk = profile.serviceType === 'VOLUNTEER' ? reenlistBreak(reenlist) : null;
      let breakNote = '';
      if (brk) {
        try {
          if (actor.role === 'commander') {
            await saveAbsencePeriods(db, { personId, record: null, absencePeriods: [brk], note: `建檔設定：${describePeriod(brk)}`, actorUid: actor.uid });
            breakNote = '，已設定再入營中斷期間';
          } else if (actor.role === 'hr') {
            await submitAbsenceRequest(db, actor.uid, { personId, personDisplayName: `${profile.rank} ${profile.name}`, action: 'ADD', period: brk, effect: '' });
            breakNote = '，再入營中斷期間已呈核給連長';
          } else {
            await submitSeniorityCorrectionRequest(db, {
              personId, personDisplayName: `${profile.rank} ${profile.name}`, department: profile.department,
              proposedCommissionDate: profile.commissionDate!, priorSegments: [], absencePeriods: [brk],
              reason: '代建檔填報：退伍後再入營，中間不在營期間不計年資', actorUid: actor.uid,
            });
            breakNote = '，再入營中斷期間已送審';
          }
        } catch { breakNote = '，但再入營中斷期間沒存到，請到「人事 → 留停／受訓等不在營期間」補設'; }
      }
      const openingNote = c !== null
        ? `，${resolved.year} 年度期初慰假 ${c} 日`
        : !isManualYear
          ? `（${resolved.year} 年度慰假依基本資料自動逐年計算）`
          : '';
      setOk(`已建立 ${profile.name}${openingNote}${breakNote}${actor.role === 'commander' ? '（已直接核定）' : '（已送連長核定）'}。請在名冊為其產生開通碼。`);
      setPhone(''); setRollcallId(''); setOpeningYear(''); setComfort(''); setProfile(emptyProfile()); setIndAnswered(false); setSvcAnswered(false); setReenlist(emptyReenlist());
    } catch (e) {
      setErr(`建立失敗：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} title="單筆快速代建檔" onClose={onClose}>
      <div className="space-y-3">
        <Notice tone="blue">{actor.role === 'commander' ? '連長代建：直接核定生效。' : '假參／管理者代建：送連長複審匣，核定前依保底規則計算。'}</Notice>
        <Field label="手機號碼（帳號）"><Input inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09xxxxxxxx" /></Field>
        <ProfileForm value={profile} onChange={setProfile} indigenousAnswered={indAnswered} onIndigenousAnswered={() => setIndAnswered(true)} serviceAnswered={svcAnswered} onServiceAnswered={() => setSvcAnswered(true)}
          reenlist={reenlist} onReenlist={setReenlist} />
        <Field label="點名簿人員ID（選填）" hint="對應點名簿 roster 的文件 ID；姓名變更不影響對應"><Input value={rollcallId} onChange={(e) => setRollcallId(e.target.value.trim())} /></Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="期初額度年度（選填）" hint={`未指定時預設使用台灣當年（${curYear}）`}>
            <Input inputMode="numeric" value={openingYear} onChange={(e) => setOpeningYear(e.target.value)} placeholder={`${curYear}（未填用當年）`} />
          </Field>
          {allowManualComfort ? (
            <Field label={`${displayYear} 期初慰假額度（選填）`} hint="僅 2026（含）以前可手動補登；攜入補假／榮譽假／欠假請到「跨年結轉」提案">
              <Input inputMode="decimal" value={comfort} onChange={(e) => setComfort(e.target.value)} />
            </Field>
          ) : (
            <div className="rounded-xl bg-stone-50 p-2.5 text-xs text-stone-600 ring-1 ring-stone-200/80">
              <b>{displayYear} 年度慰假自動計算：</b>2027 年起不再手動設定期初慰假，系統將依基本資料（役別與初任官／志願役生效日）逐年自動計算。
            </div>
          )}
        </div>
        {err && <Notice tone="red">{err}</Notice>}
        {ok && <Notice tone="green">{ok}</Notice>}
        <Button className="w-full" onClick={submit} disabled={busy}>{busy ? '建立中…' : '建立'}</Button>
      </div>
    </Sheet>
  );
}
