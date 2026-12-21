import { useDateNightOutDirectives } from '../../services/nightOutDirectiveService'; import { compareDepartment } from '../../utils/departmentOrder';
import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { usePublicCalendar } from '../../hooks/useCalendarAndCalculator';
import { personName, useAllPunishments, useAllSchedules, usePersonnelList } from '../../hooks/useLedger';
import { useDateDutyNightOutBans, useNightOutPolicy } from '../../services/nightOutPolicyService';
import type { DutyRoster } from '../../types/models';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import {
  evaluateTodayNightOutEligibility, NIGHTOUT_IDENTITY_GROUPS, NIGHTOUT_IDENTITY_META, type NightOutIdentityGroup,
} from '../../utils/nightOutEligibilityEngine';
import { Badge, Button, Card, Empty, Input, Segmented, Select } from '../ui';

type GroupFilter = 'ALL' | NightOutIdentityGroup;
type EligibilityFilter = 'ALL' | 'CAN_STAY' | 'CAN_PASS' | 'BLOCKED';

/** 全連今日外散／外宿資格（依身分別查看）：自「今日外散外宿」頁移至值星看板，全連名單只放一處 */
export default function UnitNightOutEligibilityCard({ today, duty }: { today: string; duty: DutyRoster | null }) {
  const { policy } = useNightOutPolicy(true);
  const dateDutyBans = useDateDutyNightOutBans(today, true);
  const directives = useDateNightOutDirectives(today, true);
  const publicCalendar = usePublicCalendar(true);
  const personnelList = usePersonnelList(true);
  const allPunishments = useAllPunishments(true);
  const allSchedules = useAllSchedules(true, true);
  const [groupTab, setGroupTab] = useState<GroupFilter>('ALL');
  const [eligFilter, setEligFilter] = useState<EligibilityFilter>('ALL');
  const [q, setQ] = useState('');
  const [visibleLimit, setVisibleLimit] = useState<number>(60);

  const allEvaluations = useMemo(() => personnelList.data
    .filter((p) => p.employmentStatus === 'ACTIVE')
    .map((person) => ({
      person,
      eff: resolveEffectiveProfile(person),
      ev: evaluateTodayNightOutEligibility({
        today, person, punishments: allPunishments.data, schedules: allSchedules.data,
        publicCalendar: publicCalendar.data, duty, policy,
        dutyBan: dateDutyBans.byPersonId.get(person.personId) ?? null,
        passOnlyDirective: directives.byPersonId.get(person.personId) ?? null,
      }),
    }))
    .sort((a, b) => compareDepartment(a.eff.department, b.eff.department) || personName(a.person).localeCompare(personName(b.person), 'zh-Hant')),
  [personnelList.data, today, allPunishments.data, allSchedules.data, publicCalendar.data, duty, policy, dateDutyBans.byPersonId, directives.byPersonId]);

  const groupScoped = useMemo(
    () => (groupTab === 'ALL' ? allEvaluations : allEvaluations.filter((x) => x.ev.identityGroup === groupTab)),
    [allEvaluations, groupTab],
  );
  const filteredRows = useMemo(() => {
    const kw = q.trim();
    return groupScoped.filter(({ person, eff, ev }) => {
      if (kw && !personName(person).includes(kw) && !eff.department.includes(kw)) return false;
      if (eligFilter === 'CAN_STAY') return ev.canNightStay;
      if (eligFilter === 'CAN_PASS') return ev.canNightPass;
      if (eligFilter === 'BLOCKED') return !ev.canNightPass && !ev.canNightStay;
      return true;
    });
  }, [groupScoped, q, eligFilter]);
  const countByGroup = (g: NightOutIdentityGroup) => allEvaluations.filter((x) => x.ev.identityGroup === g).length;
  const passEligibleCount = groupScoped.filter((x) => x.ev.canNightPass).length;
  const stayEligibleCount = groupScoped.filter((x) => x.ev.canNightStay).length;
  const blockedOrLeaveCount = groupScoped.filter((x) => !x.ev.canNightPass && !x.ev.canNightStay).length;

  return (
        <Card
          title={`全連今日外散／外宿資格（依身分別查看）`}
          right={<Badge tone="stone">資格顯示・不自動記為已離營</Badge>}
        >
          {personnelList.loading || allPunishments.loading || allSchedules.loading || dateDutyBans.loading ? (
            <Empty>正在載入全連各身分別資格與管制資料…</Empty>
          ) : (
          <div className="space-y-3" data-testid="staff-nightout-by-identity">
            <Segmented<GroupFilter>
              ariaLabel="身分別篩選"
              value={groupTab}
              onChange={setGroupTab}
              options={[
                { value: 'ALL', label: `全部（${allEvaluations.length}）` },
                ...NIGHTOUT_IDENTITY_GROUPS.map((g) => ({
                  value: g,
                  label: `${NIGHTOUT_IDENTITY_META[g].label}（${countByGroup(g)}）`,
                })),
              ]}
            />

            {groupTab !== 'ALL' && (
              <div className="rounded-xl bg-brand-50 px-3 py-2 text-xs text-brand-950 ring-1 ring-brand-200">
                <b>{NIGHTOUT_IDENTITY_META[groupTab].label}適用規則：</b>{NIGHTOUT_IDENTITY_META[groupTab].ruleSummary}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-4" data-testid="nightout-identity-stats">
              <div className="rounded-xl bg-stone-100 p-2.5">
                <div className="text-base font-black text-stone-900">{groupScoped.length} 人</div>
                <div className="text-stone-600">此身分別現員</div>
              </div>
              <div className="rounded-xl bg-emerald-50 p-2.5 ring-1 ring-emerald-200">
                <div className="text-base font-black text-emerald-800">{passEligibleCount} 人</div>
                <div className="text-emerald-900">今日可外散資格</div>
              </div>
              <div className="rounded-xl bg-sky-50 p-2.5 ring-1 ring-sky-200">
                <div className="text-base font-black text-sky-800">{stayEligibleCount} 人</div>
                <div className="text-sky-900">今日可外宿資格</div>
              </div>
              <div className="rounded-xl bg-amber-50 p-2.5 ring-1 ring-amber-200">
                <div className="text-base font-black text-amber-900">{blockedOrLeaveCount} 人</div>
                <div className="text-amber-900">禁止／留守／休假</div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="relative block min-w-0">
                <Search size={16} className="pointer-events-none absolute left-3 top-3.5 z-10 text-stone-400" />
                <Input
                  aria-label="搜尋外散宿資格人員"
                  className="pl-9"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="搜尋姓名或排組"
                />
              </label>
              <Select
                aria-label="外散宿可否狀態篩選"
                value={eligFilter}
                onChange={(e) => setEligFilter(e.target.value as EligibilityFilter)}
              >
                <option value="ALL">全部狀態（{groupScoped.length} 人）</option>
                <option value="CAN_STAY">今日可外宿（{stayEligibleCount} 人）</option>
                <option value="CAN_PASS">今日可外散（{passEligibleCount} 人）</option>
                <option value="BLOCKED">今日禁止或留守／休假（{blockedOrLeaveCount} 人）</option>
              </Select>
            </div>

            {filteredRows.length === 0 ? (
              <Empty>此篩選條件下無符合人員</Empty>
            ) : (
              <div className="space-y-2">
                <ul className="max-h-[460px] divide-y divide-stone-100 overflow-y-auto pr-1 text-xs" data-testid="staff-nightout-rows">
                  {filteredRows.slice(0, visibleLimit).map(({ person, eff, ev }) => (
                    <li key={person.personId} data-testid={`nightout-row-${person.personId}`} className="space-y-1 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="font-bold text-stone-900">
                          {personName(person)}・<span className="text-stone-600">{eff.department}</span>
                          <span className="ml-1.5"><Badge tone="stone">{ev.identityLabel}</Badge></span>
                        </div>
                        {ev.onLeaveToday ? <Badge tone="blue">休假中</Badge> : <div className="flex flex-wrap gap-1">
                          <Badge tone={ev.canNightPass ? 'green' : 'red'}>
                            {ev.canNightPass ? '外散：可' : '外散：不可'}
                          </Badge>
                          <Badge tone={ev.canNightStay ? 'blue' : 'stone'}>
                            {ev.canNightStay ? '外宿：可' : '外宿：不可'}
                          </Badge>
                        </div>}
                      </div>
                      <div className="text-stone-600">{ev.reasons[0]}</div>
                    </li>
                  ))}
                </ul>
                {filteredRows.length > visibleLimit && (
                  <Button
                    variant="secondary"
                    className="w-full !py-1.5 !text-xs"
                    onClick={() => setVisibleLimit((n) => n + 100)}
                  >
                    載入更多人員（目前顯示 {visibleLimit} / {filteredRows.length} 人）
                  </Button>
                )}
              </div>
            )}
          </div>
          )}
        </Card>
  );
}
