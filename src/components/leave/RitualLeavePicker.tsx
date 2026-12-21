import { useEffect } from 'react';
import { CheckCircle2, ExternalLink } from 'lucide-react';
import {
  CIP_RITUAL_ANNOUNCEMENT_URL, CIP_RITUAL_PORTAL_URL, MND_LEAVE_REGULATION_URL, RITUAL_RELATION_LABELS,
} from '../../constants/indigenousTribes';
import type { LeaveAllocation, RitualRelation, RitualYearNotice, YMD } from '../../types/models';
import type { EffectiveProfile } from '../../utils/effectiveProfileResolver';
import {
  formatWindowRangeText, lookupTribeRitualsForRange, ritualLeaveBlockedText, resolveRelationTribeOptions,
} from '../../utils/indigenousRitualEngine';
import { daysBetween } from '../../utils/taipeiTime';
import type { WalletYear } from '../../utils/walletEngine';
import { Badge, Field, Notice, Segmented, Select } from '../ui';

export interface RitualLeavePickerProps {
  effProfile: EffectiveProfile;
  allocation: LeaveAllocation;
  allocatedDates: readonly YMD[];
  leaveStartDate: YMD;
  leaveEndDate: YMD;
  ritualNotices: readonly RitualYearNotice[];
  walletForYear?: (year: number) => WalletYear | null;
  onChange: (patch: Partial<LeaveAllocation>) => void;
  index: number;
}

/**
 * 排／回報「歲時祭儀假」互動選擇與原民會公告核對卡：
 * - 依《國軍軍官士官士兵休請假作業規定》第五點：可選本人、父母或配偶適用之族別。
 * - 即時顯示該族祭儀名稱、可申請實際日期（含前後一日工作日）、公告來源、適用公告年度與更新時間。
 * - 查無該年度公告時顯示「待公告」（不順延舊日期）；跨年祭儀標明「額度歸屬公告年度」。
 */
export default function RitualLeavePicker({
  effProfile, allocation, allocatedDates, leaveStartDate, leaveEndDate,
  ritualNotices, walletForYear, onChange, index,
}: RitualLeavePickerProps) {
  const relation: RitualRelation = allocation.ritualRelation ?? 'SELF';
  const relMeta = resolveRelationTribeOptions(effProfile, relation);
  const selectedTribe = allocation.ritualTribe && (relMeta.options as readonly string[]).includes(allocation.ritualTribe)
    ? allocation.ritualTribe
    : (relMeta.lockedTribe ?? relMeta.defaultTribe);

  const checkDates = allocatedDates.length > 0 ? [...allocatedDates].sort() : [leaveStartDate, leaveEndDate];
  const minDate = checkDates[0];
  const maxDate = checkDates[checkDates.length - 1];

  const lookup = selectedTribe
    ? lookupTribeRitualsForRange({
        tribe: selectedTribe,
        startDate: minDate,
        endDate: maxDate,
        storedNotices: ritualNotices,
      })
    : null;

  const autoMatched = lookup?.matchingWindows.find((w) =>
    checkDates.every((d) => daysBetween(w.applyStart, d) >= 0 && daysBetween(d, w.applyEnd) >= 0),
  ) ?? lookup?.matchingWindows[0] ?? null;

  useEffect(() => {
    if (!effProfile.isIndigenous) return;
    const desiredCeremony = (allocation.ritualCeremonyId
      ? lookup?.matchingWindows.find((w) => w.ceremony.id === allocation.ritualCeremonyId)
      : undefined) ?? autoMatched;
    const nextTribe = selectedTribe || undefined;
    const nextId = desiredCeremony?.ceremony.id;
    const nextName = desiredCeremony?.ceremony.name;
    const nextYear = desiredCeremony?.applicableYear;
    const nextWin = desiredCeremony ? formatWindowRangeText(desiredCeremony) : undefined;
    if (
      allocation.ritualRelation !== relation
      || allocation.ritualTribe !== nextTribe
      || allocation.ritualCeremonyId !== nextId
      || allocation.ritualNoticeYear !== nextYear
    ) {
      onChange({
        ritualRelation: relation,
        ritualTribe: nextTribe,
        ritualCeremonyId: nextId,
        ritualName: nextName,
        ritualNoticeYear: nextYear,
        ritualWindowText: nextWin,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relation, selectedTribe, autoMatched?.ceremony.id, effProfile.isIndigenous]);

  if (!effProfile.isIndigenous) {
    return (
      <Notice tone="red" title="不符合歲時祭儀假資格">
        依《國軍軍官士官士兵休請假作業規定》第五點，申請人本人須具已核定之法定原住民身分（未核定或非原住民身分者不適用）。
      </Notice>
    );
  }

  const blocked = ritualLeaveBlockedText(effProfile.indigenousTribe, ritualNotices);
  if (blocked) return <Notice tone="amber" title="歲時祭儀假還不能請">{blocked}。請先改選其他假別。</Notice>;

  const activeCeremony = (allocation.ritualCeremonyId
    ? lookup?.allRelevantWindows.find((w) => w.ceremony.id === allocation.ritualCeremonyId)
    : undefined) ?? autoMatched;

  const quotaRemaining = activeCeremony && walletForYear
    ? walletForYear(activeCeremony.applicableYear)?.rows.find((r) => r.leaveType === 'INDIGENOUS')?.remaining ?? 3
    : null;

  return (
    <div className="space-y-2.5 rounded-xl bg-violet-50/70 p-3 ring-1 ring-violet-200" data-testid={`ritual-picker-${index}`}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-xs font-black text-violet-950">原住民族歲時祭儀假（國軍休請假作業規定第五點）</span>
        <div className="flex flex-wrap gap-2 text-[11px] font-semibold text-violet-800">
          <a href={CIP_RITUAL_PORTAL_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">
            原民會專區<ExternalLink size={11} />
          </a>
          <a href={MND_LEAVE_REGULATION_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline">
            國軍規定<ExternalLink size={11} />
          </a>
        </div>
      </div>

      <div>
        <span className="mb-1 block text-xs font-bold text-stone-700">適用親屬別（擇一）</span>
        <Segmented<RitualRelation>
          ariaLabel={`祭儀適用對象 ${index + 1}`}
          value={relation}
          onChange={(nextRel) => {
            const nextMeta = resolveRelationTribeOptions(effProfile, nextRel);
            onChange({
              ritualRelation: nextRel,
              ritualTribe: nextMeta.lockedTribe ?? nextMeta.defaultTribe ?? undefined,
              ritualCeremonyId: undefined,
            });
          }}
          options={[
            { value: 'SELF', label: RITUAL_RELATION_LABELS.SELF },
            { value: 'PARENT', label: RITUAL_RELATION_LABELS.PARENT },
            { value: 'SPOUSE', label: RITUAL_RELATION_LABELS.SPOUSE },
          ]}
        />
      </div>

      {relMeta.errorIfSelected ? (
        <Notice tone="amber">{relMeta.errorIfSelected}</Notice>
      ) : (
        <Field label={`適用${RITUAL_RELATION_LABELS[relation]}`} hint={relMeta.hint}>
          <Select
            aria-label={`適用原住民族別 ${index + 1}`}
            value={selectedTribe}
            disabled={relMeta.lockedTribe !== null}
            onChange={(e) => onChange({ ritualTribe: e.target.value, ritualCeremonyId: undefined })}
          >
            {relMeta.options.map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
        </Field>
      )}

      {lookup && (
        <div className="space-y-2 rounded-xl bg-white p-2.5 text-xs ring-1 ring-violet-100" data-testid={`ritual-windows-${index}`}>
          {lookup.unannouncedYears.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-1 rounded-lg bg-amber-50 px-2.5 py-1.5 text-amber-900 ring-1 ring-amber-200">
              <span>
                <b>{lookup.unannouncedYears.join('、')} 年度：待公告</b>（原民會尚未發布該年度正式公告，系統不自行順延舊日期）
              </span>
              <Badge tone="amber">待公告</Badge>
            </div>
          )}

          {lookup.allRelevantWindows.length === 0 ? (
            <p className="text-stone-600">
              目前查無「{lookup.tribe}」涵蓋此期間之已確認公告（狀態：<b>待公告</b>）。
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-1 border-b border-stone-100 pb-1.5 text-[11px] text-stone-600">
                <span>
                  公告來源：<a href={lookup.allRelevantWindows[0].sourceUrl || CIP_RITUAL_ANNOUNCEMENT_URL} target="_blank" rel="noreferrer" className="font-semibold text-brand-800 underline">
                    {lookup.allRelevantWindows[0].noticeTitle}
                  </a>
                </span>
                <span>更新：{lookup.allRelevantWindows[0].sourceUpdatedAt.slice(0, 16).replace('T', ' ')}</span>
              </div>

              <div className="font-bold text-stone-800">
                「{lookup.tribe}」已公告祭儀名稱與可申請實際日期：
              </div>
              <ul className="space-y-1.5">
                {lookup.allRelevantWindows.map((w) => {
                  const coversAll = checkDates.every((d) => daysBetween(w.applyStart, d) >= 0 && daysBetween(d, w.applyEnd) >= 0);
                  const isPicked = activeCeremony?.ceremony.id === w.ceremony.id;
                  return (
                    <li key={w.ceremony.id}>
                      <button
                        type="button"
                        onClick={() => onChange({
                          ritualCeremonyId: w.ceremony.id,
                          ritualName: w.ceremony.name,
                          ritualNoticeYear: w.applicableYear,
                          ritualWindowText: formatWindowRangeText(w),
                        })}
                        className={`w-full rounded-lg p-2 text-left transition ring-1 ${
                          isPicked
                            ? 'bg-violet-50 ring-2 ring-violet-600'
                            : coversAll
                              ? 'bg-emerald-50/50 ring-emerald-300 hover:bg-emerald-50'
                              : 'bg-stone-50 ring-stone-200 opacity-80 hover:opacity-100'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-bold text-stone-900">
                            {isPicked && <CheckCircle2 size={13} className="mr-1 inline text-violet-700" />}
                            {w.ceremony.name}
                          </span>
                          <div className="flex flex-wrap gap-1">
                            <Badge tone="violet">適用 {w.applicableYear} 公告年度</Badge>
                            {w.isCrossYear && <Badge tone="blue">跨年祭儀（額度歸 {w.applicableYear} 年）</Badge>}
                            {w.isAmendment && <Badge tone="amber">更正版</Badge>}
                            {coversAll && <Badge tone="green">符合排休日期</Badge>}
                          </div>
                        </div>
                        <div className="mt-1 text-[11px] font-semibold text-stone-700">
                          可申請實際日期：{formatWindowRangeText(w)}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          {activeCeremony && (
            <div className="rounded-lg bg-violet-100/70 px-2.5 py-1.5 text-[11px] font-semibold text-violet-950">
              額度歸屬：依國軍規定計入 <b>{activeCeremony.applicableYear} 公告年度</b> 歲時祭儀假
              {quotaRemaining !== null && <span>（該公告年度目前可用餘額：<b>{quotaRemaining} 日</b>）</span>}
              ；週／月排假畫面仍按實際休假日期（{checkDates.join('、')}）顯示。
            </div>
          )}
        </div>
      )}
    </div>
  );
}
