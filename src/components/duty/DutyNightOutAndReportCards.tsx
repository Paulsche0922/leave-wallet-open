import { useState } from 'react';
import { Check, ClipboardCopy, Moon, Shield } from 'lucide-react';
import type { LeaveRecord, PublicRosterEntry, YMD } from '../../types/models';
import type { DutyDaySnapshot } from '../../utils/dutyReportEngine';
import type { DutyNightOutSetterLabel } from '../../utils/nightOutEligibilityEngine';
import { formatShortIso } from '../../utils/taipeiTime';
import { LeaveShortTag } from '../calendar/StatusTag';
import { Badge, Card, Empty, Notice } from '../ui';
import DutyNightOutBanSection from './DutyNightOutBanSection';
import NightOutDayApprovalCard from '../nightout/NightOutDayApprovalCard';
import NightOutControlPanel, { NightOutPendingPanel } from '../nightout/NightOutControlPanel';
import type { AccountRole } from '../../types/models';
import type { BanProposerLabel } from '../../services/nightOutBanProposalService';

interface Props {
  focusDate: YMD;
  snapshot: DutyDaySnapshot;
  rosterByPid: ReadonlyMap<string, PublicRosterEntry>;
  reportText: string;
  onRefreshCapture?: () => void;
  canManageNightOutBan?: boolean;
  setterLabel?: DutyNightOutSetterLabel | null;
  setterName?: string;
  actorUid?: string;
  canApproveNightOutDay?: boolean;
  role?: AccountRole;
  myPersonId?: string;
  banLabel?: BanProposerLabel | null;
}

function NightOutGroupBox({
  title, emptyText, tone, ringClass, items, rosterByPid,
}: {
  title: string;
  emptyText: string;
  tone: 'blue' | 'green';
  ringClass: string;
  items: readonly LeaveRecord[];
  rosterByPid: ReadonlyMap<string, PublicRosterEntry>;
}) {
  return (
    <div className={`rounded-xl p-2.5 ring-1 ${ringClass}`}>
      <div className="mb-1 flex items-center justify-between font-black text-stone-900">
        <span>{title}</span>
        <Badge tone={tone}>{items.length} 人</Badge>
      </div>
      {items.length === 0 ? (
        <p className="text-stone-500">{emptyText}</p>
      ) : (
        <ul className="divide-y divide-stone-200/60">
          {items.map((n) => {
            const info = rosterByPid.get(n.personId);
            return (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-1 py-1.5">
                <span className="font-bold text-stone-900">
                  {info?.personDisplayName ?? n.personId}・<span className="text-stone-500">{info?.department ?? ''}</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <LeaveShortTag type={n.leaveType} />
                  <span className="font-semibold text-stone-700">
                    {formatShortIso(n.startAt)} ～ {formatShortIso(n.endAt)}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * 值星看板：③ 今晚外散／外宿（含當日勤務禁止設定與在營標示） ＆ ④ 在營留守編組與去敏化一鍵回報文字卡
 */
export function DutyNightOutAndReportCards({
  focusDate, snapshot, rosterByPid, reportText, onRefreshCapture,
  canManageNightOutBan = false, setterLabel = null, setterName = '', actorUid = '', show = 'both', canApproveNightOutDay = false,
  role = 'member', myPersonId = '', banLabel = null,
}: Props & { show?: 'nightout' | 'report' | 'both' }) {
  const [copied, setCopied] = useState(false);
  const totalNightOutToday = snapshot.nightPasses.length + snapshot.nightStays.length;

  const handleCopyReport = async () => {
    try {
      await navigator.clipboard.writeText(reportText);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = reportText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <>
      {show !== 'report' && (role === 'commander' || role === 'hr') && <NightOutPendingPanel today={focusDate} actorUid={actorUid} isCmd={role === 'commander'} />}
      {show !== 'report' && canManageNightOutBan && setterLabel && (
        <NightOutControlPanel date={focusDate} actor={{ uid: actorUid, role }} myPersonId={myPersonId}
          setterLabel={setterLabel} setterName={setterName} banLabel={banLabel}
          bans={snapshot.dutyNightOutBans} inCampCandidates={snapshot.inCampList}
          top={<NightOutDayApprovalCard date={focusDate} banCount={snapshot.dutyNightOutBans.length} setterLabel={setterLabel}
            myName={setterName} actorUid={actorUid} canApprove={canApproveNightOutDay} canDecideBanRequests={setterLabel === '連長'} />} />
      )}
      {show !== 'report' && <Card
        title={<span className="flex items-center gap-1.5"><Moon size={17} />{focusDate} 今晚外散／外宿名單</span>}
        right={<Badge tone="stone">外散宿 {totalNightOutToday} 人・勤務禁止 {snapshot.dutyNightOutBans.length} 人</Badge>}
      >
        <div className="space-y-2.5 text-xs" data-testid="duty-nightout-list">
          {!(canManageNightOutBan && setterLabel) && <>
            <NightOutDayApprovalCard date={focusDate} banCount={snapshot.dutyNightOutBans.length} setterLabel={null}
              myName={setterName} actorUid={actorUid} canApprove={canApproveNightOutDay} canDecideBanRequests={false} />
            <DutyNightOutBanSection focusDate={focusDate} bans={snapshot.dutyNightOutBans} inCampCandidates={snapshot.inCampList}
              canManage={false} setterLabel={null} setterName={setterName} actorUid={actorUid} />
          </>}

          <NightOutGroupBox
            title="外散名單（當晚收假返營）"
            emptyText="無已登記外散離營紀錄（符合身分別資格且未被禁止者依規預設實施）"
            tone="blue"
            ringClass="bg-violet-50/60 ring-violet-200"
            items={snapshot.nightPasses}
            rosterByPid={rosterByPid}
          />
          <NightOutGroupBox
            title="外宿名單（隔日早點名前收假）"
            emptyText="無已登記外宿離營紀錄（符合身分別資格且未被禁止者依規預設實施）"
            tone="green"
            ringClass="bg-indigo-50/60 ring-indigo-200"
            items={snapshot.nightStays}
            rosterByPid={rosterByPid}
          />
        </div>
      </Card>}

      {show !== 'nightout' && <Card title={<span className="flex items-center gap-1.5"><Shield size={17} />{focusDate} 在營留守編組與一鍵回報文字（{snapshot.inCampList.length} 人）</span>}>
        <div className="space-y-3 text-xs">
          {snapshot.manning?.alerts.length ? (
            <Notice tone="amber">
              <b>留守底線提示：</b>{snapshot.manning.alerts.join('；')}
            </Notice>
          ) : null}

          {snapshot.inCampGroups.length === 0 ? (
            <Empty>無在營名單</Empty>
          ) : (
            <div className="max-h-52 space-y-2 overflow-y-auto pr-1" data-testid="duty-staybehind-list">
              {snapshot.inCampGroups.map((grp) => (
                <div key={grp.groupLabel} className="rounded-xl bg-stone-50 p-2.5 ring-1 ring-stone-200/80">
                  <div className="mb-1 flex items-center justify-between font-bold text-stone-900">
                    <span>{grp.isHolidayStaybehind ? `假日留守編組：${grp.groupLabel}` : grp.groupLabel}</span>
                    <Badge tone={grp.isHolidayStaybehind ? 'amber' : 'stone'}>{grp.members.length} 人</Badge>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {grp.members.map((mem) => (
                      <span key={mem.personId} className="rounded-lg bg-white px-2 py-0.5 font-semibold text-stone-800 ring-1 ring-stone-200">
                        {mem.personDisplayName}（{mem.department}）
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="border-t border-stone-100 pt-2.5">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <span className="font-black text-stone-900">回報簡訊（條列式）</span>
              <span className="flex items-center gap-1.5">
                {onRefreshCapture && (
                  <button type="button" onClick={onRefreshCapture} data-testid="refresh-duty-report-btn"
                    className="inline-flex min-h-[44px] items-center rounded-xl bg-white px-3 py-2 text-xs font-bold text-stone-800 ring-1 ring-stone-300">
                    更新時間
                  </button>
                )}
                <button
                  type="button"
                  data-testid="copy-duty-report-btn"
                  onClick={handleCopyReport}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-brand-700 px-3.5 py-2 text-xs font-bold text-white shadow-sm active:scale-[0.99] hover:bg-brand-800"
                >
                  {copied ? <Check size={15} /> : <ClipboardCopy size={15} />}
                  {copied ? '已複製簡訊' : '複製回報簡訊'}
                </button>
              </span>
            </div>
            <pre
              data-testid="duty-report-text"
              className="whitespace-pre-wrap rounded-xl bg-stone-900 p-3 font-sans text-xs leading-relaxed text-stone-100"
            >
              {reportText}
            </pre>
          </div>
        </div>
      </Card>}
    </>
  );
}
