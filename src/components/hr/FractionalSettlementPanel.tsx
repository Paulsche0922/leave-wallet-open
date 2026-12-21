import { useMemo, useState } from 'react';
import { Calculator, CheckCheck } from 'lucide-react';
import { db } from '../../config/firebase';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import { commitMonthlyFractionalSettlements } from '../../services/fractionalSettlementService';
import type { AccountRole, FractionalSettlement, LeaveRecord, Personnel } from '../../types/models';
import { previewMonthlyFractionalSettlements } from '../../utils/leaveQuotaEngine';
import { todayTaipei } from '../../utils/taipeiTime';
import { Badge, Button, Card, Empty, Field, Input, Notice } from '../ui';

export interface FractionalSettlementPanelProps {
  persons: readonly Personnel[];
  records: readonly LeaveRecord[];
  settlements: readonly FractionalSettlement[];
  actor: { uid: string; role: AccountRole };
  commanderDelegating: boolean;
}

/**
 * 月底零碎假時池結算面板（SPEC §5.2、§5.3）：
 * - 檢視指定年月（YYYY-MM）各員各假別之「上月保留零頭 + 本月新增零碎時數 = 合計時數」。
 * - 每滿 4.0 小時進位扣 0.5 日（寫入正式假單扣入存摺），未滿 4.0 小時之零頭跨月保留；
 *   若為 12 月底跨年，RESET 類假別（慰／事／病／祭儀等）未滿 4h 之零頭依跨年三分類自動歸零。
 */
export default function FractionalSettlementPanel({
  persons, records, settlements, actor, commanderDelegating,
}: FractionalSettlementPanelProps) {
  const [yearMonth, setYearMonth] = useState(() => todayTaipei().slice(0, 7));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const canCommit = actor.role === 'commander' || (actor.role === 'manager' && commanderDelegating);
  const preview = useMemo(
    () => previewMonthlyFractionalSettlements({
      yearMonth,
      persons,
      records,
      existingSettlements: settlements,
    }),
    [yearMonth, persons, records, settlements],
  );
  const pendingCount = preview.filter((p) => !p.alreadySettled).length;

  const executeSettle = async () => {
    setBusy(true); setMsg(null);
    try {
      const res = await commitMonthlyFractionalSettlements(db, {
        yearMonth,
        items: preview,
        actor,
        commanderDelegating,
      });
      setMsg({
        tone: 'green',
        text: `已完成 ${yearMonth} 月底零碎假時池結算：共結算 ${res.settledItemsCount} 筆項目、進位扣假合計 ${res.totalSettledDays} 日（零頭已自動結轉或依年底三分類歸零）`,
      });
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="月底零碎假時池結算（每滿 4h 進位扣 0.5 日）"
      right={canCommit && pendingCount > 0 && (
        <Button disabled={busy} onClick={executeSettle}>
          <CheckCheck size={16} />{busy ? '結算寫入中…' : `核定執行 ${yearMonth} 月結（${pendingCount} 筆）`}
        </Button>
      )}
    >
      <div className="space-y-3" data-testid="fractional-settlement-panel">
        <Notice tone="blue">
          單次 0.5～3.5 小時請假累積於各假別零碎池：月底每滿 <b>4.0 小時</b> 進位扣 <b>0.5 日</b>，未滿 4h 零頭跨月保留；12 月底跨年時，歸零類假別（慰勞假／事病假／祭儀假）未滿 4h 零頭強制歸零，保留類（補假／榮譽假／預假）跨年保留。
        </Notice>

        <div className="max-w-xs">
          <Field label="選擇結算年月（YYYY-MM）">
            <Input aria-label="零碎結算年月" type="month" value={yearMonth} onChange={(e) => { setYearMonth(e.target.value); setMsg(null); }} />
          </Field>
        </div>

        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

        {preview.length === 0 ? (
          <Empty>
            <Calculator className="mx-auto mb-1 text-stone-400" size={20} />
            {yearMonth} 尚無零碎假時池紀錄或上月保留零頭。
          </Empty>
        ) : (
          <ul className="divide-y divide-stone-100 text-xs">
            {preview.map((it) => (
              <li key={it.id} data-testid={`frac-item-${it.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-stone-900">
                    <span>{it.personDisplayName}｜{LEAVE_TYPES[it.leaveType].label}</span>
                    <Badge tone={it.alreadySettled ? 'green' : 'amber'}>
                      {it.alreadySettled ? '已完成月結' : '待月結'}
                    </Badge>
                    {it.yearEndResetApplied && <Badge tone="red">12月底零頭歸零</Badge>}
                  </div>
                  <div className="mt-0.5 text-stone-600">
                    上月保留 {it.carryInHours}h ＋ 本月新增 {it.addedHours}h ＝ 合計 <b>{it.totalHours}h</b>
                  </div>
                </div>
                <div className="text-right font-bold text-brand-900">
                  <div>進位扣假：{it.settledDays} 日</div>
                  <div className="text-stone-600">結轉下月：{it.carryOutHours} 小時</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
