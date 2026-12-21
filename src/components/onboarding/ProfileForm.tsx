import DepartmentPicker from './DepartmentPicker';
import {
  INDIGENOUS_TRIBES, PROFILE_TRIBE_OPTIONS, RITUAL_PENDING_TRIBES, normalizeTribeName, ritualPendingText,
} from '../../constants/indigenousTribes';
import { RANKS, RESIDENCE_LABELS, rankTierOf } from '../../constants/leaveTypes';
import type { PersonProfile } from '../../types/models';
import { isValidYmd } from '../../utils/taipeiTime';
import type { ReenlistAnswer } from '../../utils/reenlistEngine';
import RocDateInput from '../RocDateInput';
import { Field, Input, Select } from '../ui';
import ChoiceTiles from './ChoiceTiles';
import ReenlistFields from './ReenlistFields';
import type { LockableProfileKey } from '../../utils/rollcallRosterMatcher';

/** 基本參數表單（自助填報、連長首位開通、管理端單筆代建檔與基本資料編輯共用） */
export function emptyProfile(): PersonProfile {
  return {
    name: '', rank: '上兵', rankTier: 'ENLISTED', serviceType: 'VOLUNTEER', department: '', gender: 'MALE',
    isIndigenous: false, indigenousTribe: null, parentTribe: null, parentTribe2: null, spouseTribe: null,
    residenceZone: 'LOCAL_COUNTY', expectedDischargeDate: '', commissionDate: null, nightOutTier: 'PASS_ONLY',
  };
}

export function validateProfile(p: PersonProfile): string[] {
  const e: string[] = [];
  if (!p.name.trim() || p.name.length > 20) e.push('姓名須 1～20 字');
  if (!rankTierOf(p.rank)) e.push('階級無法辨識');
  if (!p.department.trim() || p.department.length > 20) e.push(p.department.trim() ? '排組須 1～20 字' : '請點選你的班組');
  if (p.isIndigenous) {
    if (!p.indigenousTribe?.trim()) {
      e.push('原住民須選擇「原住民族別」');
    } else if (!normalizeTribeName(p.indigenousTribe, true)) {
      e.push(`原住民族別「${p.indigenousTribe}」不在原民會法定 17 族清單內`);
    }
    if (p.parentTribe && !normalizeTribeName(p.parentTribe, false)) e.push('父母原住民族別不合法');
    if (p.parentTribe2 && !normalizeTribeName(p.parentTribe2, false)) e.push('父母第二族別不合法');
    if (p.spouseTribe && !normalizeTribeName(p.spouseTribe, false)) e.push('配偶原住民族別不合法');
  }
  if (!isValidYmd(p.expectedDischargeDate)) e.push('預計退伍日必填');
  if (!p.commissionDate) {
    e.push('請填「初任官／入伍生效日」（志願役沒有這個日期算不出慰勞假）');
  } else if (p.commissionDate && !isValidYmd(p.commissionDate)) {
    e.push('初任日格式錯誤');
  } else if (p.commissionDate && isValidYmd(p.expectedDischargeDate) && p.commissionDate > p.expectedDischargeDate) {
    e.push('初任日不可晚於預計退伍日');
  }
  return e;
}

/**
 * locked：依點名簿帶入、不可自改的欄位（姓名／階級／排組／性別）
 * indigenousAnswered／serviceAnswered：首次填寫時傳入，沒點過就保持未選，不替人預選（編輯既有資料不必傳）
 * reenlist：首次填寫時傳入，志願役要回答有沒有退伍後再入營
 */
export default function ProfileForm({ value: p, onChange, locked = [], indigenousAnswered = true, onIndigenousAnswered, serviceAnswered = true, onServiceAnswered, reenlist, onReenlist }: {
  value: PersonProfile; onChange: (p: PersonProfile) => void; locked?: readonly LockableProfileKey[];
  indigenousAnswered?: boolean; onIndigenousAnswered?: () => void; serviceAnswered?: boolean; onServiceAnswered?: () => void; reenlist?: ReenlistAnswer; onReenlist?: (v: ReenlistAnswer) => void;
}) {
  const volunteer = p.serviceType === 'VOLUNTEER';
  const lk = (k: LockableProfileKey) => locked.includes(k);
  const set = <K extends keyof PersonProfile>(k: K, v: PersonProfile[K]) => onChange({ ...p, [k]: v });
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label="姓名"><Input value={p.name} maxLength={20} disabled={lk('name')} onChange={(e) => set('name', e.target.value)} /></Field>
      <Field label="階級">
        <Select value={p.rank} disabled={lk('rank')} onChange={(e) => onChange({ ...p, rank: e.target.value, rankTier: rankTierOf(e.target.value) ?? p.rankTier })}>
          {RANKS.map((r) => <option key={r}>{r}</option>)}
        </Select>
      </Field>
      <DepartmentPicker value={p.department} locked={lk('department')} onChange={(v) => set('department', v)} />
      <div className={`space-y-2 rounded-2xl p-3 ring-2 sm:col-span-2 ${serviceAnswered ? 'bg-stone-50 ring-stone-200' : 'bg-red-50 ring-red-400'}`} data-testid="service-choice">
        <div className="text-base font-black text-stone-900">你是義務役還是志願役？（必選）</div>
        <ChoiceTiles big label="役別" value={serviceAnswered ? p.serviceType : null}
          options={[{ value: 'CONSCRIPT', icon: '🪖', title: '義務役', desc: '當兵、時間到就退' }, { value: 'VOLUNTEER', icon: '🎖️', title: '志願役', desc: '有簽約、領志願役薪水' }]}
          onPick={(v) => { onServiceAnswered?.(); set('serviceType', v); }} />
      </div>
      <Field label="性別">
        <Select value={p.gender} disabled={lk('gender')} onChange={(e) => set('gender', e.target.value as PersonProfile['gender'])}>
          <option value="MALE">男</option><option value="FEMALE">女</option>
        </Select>
      </Field>
      <Field label="居住地分區">
        <Select value={p.residenceZone} onChange={(e) => set('residenceZone', e.target.value as PersonProfile['residenceZone'])}>
          {Object.entries(RESIDENCE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
      </Field>
      <div className={`space-y-2 rounded-2xl p-3 ring-2 sm:col-span-2 ${indigenousAnswered ? 'bg-amber-50 ring-amber-300' : 'bg-red-50 ring-red-400'}`} data-testid="indigenous-choice">
        <div className="text-base font-black text-stone-900">你是不是原住民？（必選，不要略過）</div>
        <p className="text-xs font-semibold text-stone-700">以戶籍登記為準。選「是」才能請<b>歲時祭儀假</b>。</p>
        <ChoiceTiles
          label="是否為原住民" value={indigenousAnswered ? (p.isIndigenous ? 'Y' : 'N') : null}
          options={[{ value: 'Y', icon: '🌾', title: '是原住民', desc: '接著選族別' }, { value: 'N', icon: '👤', title: '不是', desc: '非原住民' }]}
          onPick={(v) => {
            const yes = v === 'Y';
            onIndigenousAnswered?.();
            onChange({
              ...p,
              isIndigenous: yes,
              indigenousTribe: yes ? p.indigenousTribe : null,
              parentTribe: yes ? (p.parentTribe ?? null) : null,
              parentTribe2: yes ? (p.parentTribe2 ?? null) : null,
              spouseTribe: yes ? (p.spouseTribe ?? null) : null,
            });
          }}
        />
      </div>
      {p.isIndigenous && (
        <>
          <Field label="原住民族別" hint={p.indigenousTribe && RITUAL_PENDING_TRIBES.includes(p.indigenousTribe) ? ritualPendingText(p.indigenousTribe) : '依戶籍登記之本人原住民族別（法定 17 族）'}>
            <Select
              aria-label="原住民族別"
              value={p.indigenousTribe ?? ''}
              onChange={(e) => set('indigenousTribe', e.target.value || null)}
            >
              <option value="">請選擇族別</option>
              {PROFILE_TRIBE_OPTIONS.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          </Field>
          <Field label="父母原住民族別（選填）" hint="依國軍規定可擇父母所屬族別申請歲時祭儀假">
            <Select
              aria-label="父母原住民族別"
              value={p.parentTribe ?? ''}
              onChange={(e) => set('parentTribe', e.target.value || null)}
            >
              <option value="">（未填／同本人）</option>
              {INDIGENOUS_TRIBES.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          </Field>
          <Field label="父母第二族別（選填）" hint="父母為不同原住民族別時可並記">
            <Select
              aria-label="父母第二族別"
              value={p.parentTribe2 ?? ''}
              onChange={(e) => set('parentTribe2', e.target.value || null)}
            >
              <option value="">（無）</option>
              {INDIGENOUS_TRIBES.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          </Field>
          <Field label="配偶原住民族別（選填）" hint="依國軍規定可擇配偶所屬族別申請歲時祭儀假">
            <Select
              aria-label="配偶原住民族別"
              value={p.spouseTribe ?? ''}
              onChange={(e) => set('spouseTribe', e.target.value || null)}
            >
              <option value="">（無／未填）</option>
              {INDIGENOUS_TRIBES.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          </Field>
        </>
      )}
      <div className="sm:col-span-2">
        <div className="mb-1 text-sm font-bold text-stone-700">預計退伍日（必填）</div>
        <RocDateInput label="預計退伍日" value={p.expectedDischargeDate} onChange={(v) => set('expectedDischargeDate', v)} yearsBack={1} yearsAhead={35} invalid />
      </div>
      {serviceAnswered && <div className="space-y-3 sm:col-span-2" data-testid="commission-date">
        {volunteer && reenlist && onReenlist && (
          <ReenlistFields value={reenlist} onChange={onReenlist} commissionDate={p.commissionDate}
            onCommissionDate={(v) => set('commissionDate', v || null)} commissionLabel="初任官／入伍生效日" />
        )}
        {/* 有再入營的人，生效日已和退伍日、再入營日排在上面一起填 */}
        {!(volunteer && reenlist?.answer === 'YES') && (
          <div className="space-y-2">
            <div className="text-sm font-bold text-stone-700">{volunteer ? '志願役／初任官生效日（必填）' : '入伍日（必填）'}</div>
            <RocDateInput label="初任官／入伍生效日" value={p.commissionDate ?? ''} onChange={(v) => set('commissionDate', v || null)} yearsBack={40} yearsAhead={1} newestFirst invalid />
            {volunteer ? (
              <ul className="space-y-1 rounded-xl bg-stone-50 p-2.5 text-xs font-semibold text-stone-700 ring-1 ring-stone-200">
                <li>🪖 <b>直接當志願役</b>：填志願役（初任官）生效那天。</li>
                <li>🔄 <b>義務役轉志願役</b>：填轉志願役生效那天，不是義務役入伍日。</li>
                <li>🔁 <b>退伍後再入營</b>：{reenlist ? '上面那題請選「有」，會請你填 3 個日期。'
                  : <>填<b className="text-red-700">第一次</b>志願役生效那天，不要填再入營那天。</>}</li>
              </ul>
            ) : <p className="text-xs text-stone-500">照人事資料填寫。</p>}
          </div>
        )}
      </div>}
      <Field label="外散宿資格申報">
        <Select value={p.nightOutTier} onChange={(e) => set('nightOutTier', e.target.value as PersonProfile['nightOutTier'])}>
          <option value="PASS_ONLY">僅外散</option><option value="STAY_ELIGIBLE">具外宿資格（待假參審核）</option>
        </Select>
      </Field>
    </div>
  );
}
