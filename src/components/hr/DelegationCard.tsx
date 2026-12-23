import { db } from '../../config/firebase';
import { setCommanderDelegating } from '../../services/adminService';
import { Button, Card, Notice } from '../ui';

/** 簽核頁底部：連長開關「管理者代理複審」，其他角色看到自己的權限說明 */
export default function DelegationCard({ isCmd, isMgr, delegating, uid, config, busy, run }: {
  isCmd: boolean; isMgr: boolean; delegating: boolean; uid: string; config: Parameters<typeof setCommanderDelegating>[3];
  busy: boolean; run: (fn: () => Promise<string>) => void;
}) {
  return (
    <Card title="權責與代理複審管制">
      {isCmd ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm text-stone-700">
            連長公出／休假不在營時，可開放<b>管理者（副連長／輔導長）</b>代理複審准假（仍鎖死處罰權、角色權限與離退核定權）。
          </div>
          <Button variant={delegating ? 'danger' : 'secondary'} disabled={busy}
            onClick={() => run(async () => {
              await setCommanderDelegating(db, uid, !delegating, config);
              return !delegating ? '已開啟「管理者代理複審准假」授權' : '已關閉管理者代理複審授權';
            })}>
            {delegating ? '關閉管理者代理複審' : '開放管理者代理複審'}
          </Button>
        </div>
      ) : isMgr ? (
        <Notice tone={delegating ? 'green' : 'stone'} title={delegating ? '✓ 連長已開放代理複審模式' : '代理複審未開啟'}>
          {delegating
            ? '您目前可代為最終複審核准「已通過初審」且 ≤ 6.5 日之週表、假單與換假（≥ 7.0 日第二段准假、越級直批、處罰與離退核定仍屬連長唯一權限）。'
            : '目前僅連長可最終複審准假；您可執行初審檢視與一鍵剔退。'}
        </Notice>
      ) : (
        <Notice tone="blue">您具備初審檢視與<b>一鍵剔退（退回補正）</b>權限；最終複審准假由連長（或授權代理之管理者）決行。</Notice>
      )}
    </Card>
  );
}
