import { CalendarClock, ClipboardList, FileText, GraduationCap, KeySquare, Link2, Megaphone, RefreshCcw, Upload, UserMinus, Users } from 'lucide-react';
import EarlyReleasePage from '../commander/EarlyReleasePage';
import type { PageProps } from '../../App';
import { can } from '../../utils/rbacGuard';
import MappingPage from '../commander/MappingPage';
import AbsencePeriodsPage from '../hr/AbsencePeriodsPage';
import CarryoverPage from '../hr/CarryoverPage';
import ComfortReportPage from '../hr/ComfortReportPage';
import DischargeBoardPage from '../hr/DischargeBoardPage';
import HistoryBackfillPage from '../hr/HistoryBackfillPage';
import ImportPage from '../hr/ImportPage';
import OpeningEntryPage from '../hr/OpeningEntryPage';
import { useAllCarryovers, useAllHistoryProposals, useAllOpenings } from '../../hooks/useLedger';
import { OPENING_ENTRY_BASIS } from '../../utils/openingEntryEngine';
import { currentYearTaipei } from '../../utils/taipeiTime';
import { MANUAL_OPENING_COMFORT_MAX_YEAR } from '../../utils/annualComfortQuotaResolver';
import PasswordResetPage from '../hr/PasswordResetPage';
import RosterPage from '../hr/RosterPage';
import SeparationAndSettlementPage from '../hr/SeparationAndSettlementPage';
import HubTabs from './HubTabs';

/** 人事：名冊、密碼重設、離退月結、匯入／補登、留停受訓、跨年結轉 */
export default function HrHubPage({ session, param }: PageProps) {
  const r = session.roles;
  const ctx = { session, param: null };
  const isCmd = r.includes('commander');
  const carry = useAllCarryovers(isCmd);
  const openings = useAllOpenings(isCmd);
  const histProps = useAllHistoryProposals(isCmd);
  const y = currentYearTaipei();
  // 連長待核定的期初假數（人次）：結轉提案＋慰假期初
  const pendingOpening = new Set([
    ...carry.data.filter((c) => c.status === 'PROPOSED' && c.toYear >= y && c.toYear <= y + 1).map((c) => `${c.personId}_${c.toYear}`),
    ...openings.data.filter((o) => o.status === 'PENDING' && o.year >= y && o.year <= MANUAL_OPENING_COMFORT_MAX_YEAR).map((o) => `${o.personId}_${o.year}`),
    ...histProps.data.filter((h) => h.status === 'PENDING' && h.note === OPENING_ENTRY_BASIS && h.year >= y).map((h) => `${h.personId}_${h.year}`),
  ]).size;
  return (
    <HubTabs route="people" current={param} ariaLabel="人事分頁" tabs={[
      { key: 'roster', label: '名冊', desc: '點人看資料、建檔', icon: <Users size={22} />, show: can(r, 'VIEW_ALL_WALLETS'), render: () => <RosterPage {...ctx} /> },
      { key: 'discharge', label: '退伍名單', desc: '誰要退伍・剩幾天・簡訊', icon: <CalendarClock size={22} />, show: can(r, 'VIEW_ALL_WALLETS'), render: () => <DischargeBoardPage {...ctx} /> },
      { key: 'opening', label: '期初假數', desc: '補登假數・照紙本假卡填', icon: <ClipboardList size={22} />, show: can(r, 'PROPOSE_CARRYOVER'), badge: isCmd ? pendingOpening : 0, render: () => <OpeningEntryPage {...ctx} /> },
      { key: 'password', label: '密碼重設', desc: '協助重設、查紀錄', icon: <KeySquare size={22} />, show: r.includes('hr') || r.includes('commander'), render: () => <PasswordResetPage {...ctx} /> },
      { key: 'early', label: '全連提早放假', desc: '提議・連長核定・不扣假', icon: <Megaphone size={22} />, show: !isCmd && (r.includes('hr') || r.includes('manager') || r.includes('sub_manager')), render: () => <EarlyReleasePage {...ctx} /> },
      { key: 'separation', label: '離退／月結', desc: '調出、退伍、零碎月結', icon: <UserMinus size={22} />, show: can(r, 'VIEW_ALL_WALLETS'), render: () => <SeparationAndSettlementPage {...ctx} /> },
      {
        key: 'import', label: '匯入／補登', desc: 'CSV 匯入、補登明細', icon: <Upload size={22} />, show: can(r, 'PROXY_CREATE') || can(r, 'HISTORY_BACKFILL'),
        render: () => <>{can(r, 'PROXY_CREATE') && <ImportPage {...ctx} />}{can(r, 'HISTORY_BACKFILL') && <HistoryBackfillPage {...ctx} />}</>,
      },
      { key: 'absence', label: '留停／受訓', desc: '影響慰假在營天數', icon: <GraduationCap size={22} />, show: r.includes('hr') || r.includes('commander'), render: () => <AbsencePeriodsPage {...ctx} /> },
      { key: 'mapping', label: '點名簿對應', desc: '直接對上、改配對', icon: <Link2 size={22} />, show: r.includes('hr') || r.includes('commander'), render: () => <MappingPage {...ctx} /> },
      { key: 'report', label: '統計報告', desc: '一鍵輸出全連慰假', icon: <FileText size={22} />, show: r.includes('hr') || r.includes('commander'), render: () => <ComfortReportPage {...ctx} /> },
      { key: 'carryover', label: '跨年結轉', desc: '系統試算・一鍵帶到明年', icon: <RefreshCcw size={22} />, show: can(r, 'VIEW_ALL_WALLETS'), render: () => <CarryoverPage {...ctx} /> },
    ]} />
  );
}
