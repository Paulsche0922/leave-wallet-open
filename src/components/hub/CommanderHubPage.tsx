import { Award, FileText, Gavel, KeySquare, Link2, Megaphone, ShieldCheck } from 'lucide-react';
import EarlyReleasePage from '../commander/EarlyReleasePage';
import type { PageProps } from '../../App';
import AdminPage from '../commander/AdminPage';
import HonorGrantPage from '../commander/HonorGrantPage';
import ComfortReportPage from '../hr/ComfortReportPage';
import MappingPage from '../commander/MappingPage';
import PunishmentPage from '../commander/PunishmentPage';
import PasswordResetPage from '../hr/PasswordResetPage';
import HubTabs from './HubTabs';

/** 連長設定：權限與值星、榮譽假核給、密碼重設、三級處分、統計報告、點名簿對應 */
export default function CommanderHubPage({ session, param }: PageProps) {
  const ctx = { session, param: null };
  return (
    <HubTabs route="admin" current={param} ariaLabel="連長設定分頁" tabs={[
      { key: 'settings', label: '權限與值星', desc: '角色、邀請碼、值星', icon: <ShieldCheck size={22} />, show: true, render: () => <AdminPage {...ctx} /> },
      { key: 'honor', label: '榮譽假核給', desc: '事由必填・公告全連', icon: <Award size={22} />, show: true, render: () => <HonorGrantPage {...ctx} /> },
      { key: 'early', label: '全連提早放假', desc: '連長核定・不扣假', icon: <Megaphone size={22} />, show: true, render: () => <EarlyReleasePage {...ctx} /> },
      { key: 'password', label: '密碼重設', desc: '協助重設、查紀錄', icon: <KeySquare size={22} />, show: true, render: () => <PasswordResetPage {...ctx} /> },
      { key: 'punish', label: '三級處分', desc: '禁足、取消提早假、禁外散', icon: <Gavel size={22} />, show: true, render: () => <PunishmentPage {...ctx} /> },
      { key: 'report', label: '統計報告', desc: '一鍵輸出全連慰假', icon: <FileText size={22} />, show: true, render: () => <ComfortReportPage {...ctx} /> },
      { key: 'mapping', label: '點名簿對應', desc: '名冊與點名簿配對', icon: <Link2 size={22} />, show: true, render: () => <MappingPage {...ctx} /> },
    ]} />
  );
}
