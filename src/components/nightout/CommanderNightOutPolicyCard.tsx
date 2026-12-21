import { useEffect, useState } from 'react';
import { RotateCcw, ShieldBan } from 'lucide-react';
import { db } from '../../config/firebase';
import { saveCommanderNightOutPolicy } from '../../services/nightOutPolicyService';
import type { AccountRole, YMD } from '../../types/models';
import {
  defaultNightOutPolicy, NIGHTOUT_BAN_LEVEL_LABELS, NIGHTOUT_IDENTITY_GROUPS, NIGHTOUT_IDENTITY_META,
  type CommanderNightOutPolicy, type NightOutBanLevel, type NightOutIdentityGroup,
} from '../../utils/nightOutEligibilityEngine';
import { Badge, Button, Card, Field, Input, Notice, Select } from '../ui';

const BAN_LEVEL_OPTIONS: NightOutBanLevel[] = ['NONE', 'BAN_STAY_ONLY', 'BAN_ALL'];

export interface CommanderNightOutPolicyCardProps {
  today: YMD;
  actor: { uid: string; role: AccountRole };
  policy: CommanderNightOutPolicy;
}

/**
 * 連長唯一權限：設定全連／依身分別外散宿禁止管制（禁止優先）。個別人員管制在「個人外散／外宿管制」卡。
 */
export default function CommanderNightOutPolicyCard({
  today, actor, policy,
}: CommanderNightOutPolicyCardProps) {
  const [unitLevel, setUnitLevel] = useState<NightOutBanLevel>(policy.unitBanLevel);
  const [groupLevels, setGroupLevels] = useState<Record<NightOutIdentityGroup, NightOutBanLevel>>(policy.groupBanLevels);
  const [startDate, setStartDate] = useState<YMD>(policy.startDate || today);
  const [endDate, setEndDate] = useState<YMD>(policy.endDate || today);
  const [reason, setReason] = useState<string>(policy.reason);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  useEffect(() => {
    setUnitLevel(policy.unitBanLevel);
    setGroupLevels(policy.groupBanLevels);
    setStartDate(policy.startDate || today);
    setEndDate(policy.endDate || today);
    setReason(policy.reason);
  }, [policy, today]);

  const handleSavePolicy = async () => {
    setMsg(null);
    setBusy(true);
    try {
      await saveCommanderNightOutPolicy(db, actor, {
        unitBanLevel: unitLevel,
        groupBanLevels: groupLevels,
        startDate,
        endDate,
        reason,
      });
      setMsg({ tone: 'green', text: '已儲存連長外散／外宿管制設定（禁止優先立即生效）' });
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleResetPolicy = async () => {
    setMsg(null);
    setBusy(true);
    try {
      const clean = defaultNightOutPolicy(today);
      await saveCommanderNightOutPolicy(db, actor, clean);
      setMsg({ tone: 'green', text: '已解除全連與各身分別管制，恢復依各身分別規則預設開放' });
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={<span className="flex items-center gap-1.5"><ShieldBan size={18} className="text-red-700" />全連／身分別外散外宿管制（禁止優先）</span>}
      right={<Badge tone="red">連長專屬權限</Badge>}
    >
      <div className="space-y-3" data-testid="commander-nightout-policy-card">
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

        <Field label="全連統一管制等級">
          <Select aria-label="全連外散宿管制等級" value={unitLevel} onChange={(e) => setUnitLevel(e.target.value as NightOutBanLevel)}>
            {BAN_LEVEL_OPTIONS.map((lv) => (
              <option key={lv} value={lv}>{NIGHTOUT_BAN_LEVEL_LABELS[lv]}</option>
            ))}
          </Select>
        </Field>

        <div className="grid grid-cols-1 gap-2.5 rounded-xl bg-stone-50 p-3 ring-1 ring-stone-200/80 sm:grid-cols-2">
          {NIGHTOUT_IDENTITY_GROUPS.map((g) => (
            <Field key={g} label={`「${NIGHTOUT_IDENTITY_META[g].label}」身分別管制`}>
              <Select
                aria-label={`${NIGHTOUT_IDENTITY_META[g].label}外散宿管制`}
                value={groupLevels[g]}
                onChange={(e) => setGroupLevels((prev) => ({ ...prev, [g]: e.target.value as NightOutBanLevel }))}
              >
                {BAN_LEVEL_OPTIONS.map((lv) => (
                  <option key={lv} value={lv}>{NIGHTOUT_BAN_LEVEL_LABELS[lv]}</option>
                ))}
              </Select>
            </Field>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="nightout-policy-dates">
          <Field label="管制生效起日">
            <Input aria-label="外散宿管制起日" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </Field>
          <Field label="管制生效迄日">
            <Input aria-label="外散宿管制迄日" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </Field>
        </div>

        <Field label="管制說明／事由（設定禁止時必填）">
          <Input
            aria-label="外散宿管制事由"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例：戰備整備週夜間留營、裝備督導前夕暫停外宿"
          />
        </Field>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Button disabled={busy} onClick={handleSavePolicy}>
            儲存連長禁止設定
          </Button>
          <Button variant="secondary" disabled={busy} onClick={handleResetPolicy}>
            <RotateCcw size={15} />恢復全連預設開放
          </Button>
        </div>

      </div>
    </Card>
  );
}
