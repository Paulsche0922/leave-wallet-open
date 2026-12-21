import { useState } from 'react';
import { Copy, History, Trash2, UsersRound } from 'lucide-react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import type { PeopleGroup } from '../../services/peopleGroupService';
import type { ScheduleBatchGroup } from '../../utils/batchProxyFillEngine';
import { Button, Input, Select } from '../ui';

export interface BatchQuickListsBarProps {
  recentBatches: readonly ScheduleBatchGroup[];
  groups: readonly PeopleGroup[];
  checkedIds: ReadonlySet<string>;
  busy: boolean;
  /** 把名單加入目前勾選（聯集，加入後仍可再手動增減） */
  onAddPeople: (personIds: readonly string[], sourceLabel: string) => void;
  /** 複製上一批：帶出名單與假別，日期須重新框選 */
  onCopyBatch: (group: ScheduleBatchGroup) => void;
  onSaveGroup: (name: string, existingId: string | null) => void;
  onDeleteGroup: (g: PeopleGroup) => void;
  onClearChecked: () => void;
}

const md = (d: string) => d.slice(5).replace('-', '/');

/**
 * 快速選人：群組（存資料庫，手機與電腦共用）、上次名單、複製上一批（名單＋假別，日期重選）。
 * 所有方式都是「加入」目前勾選，加入後仍可再逐人勾選或取消。
 */
export default function BatchQuickListsBar({
  recentBatches, groups, checkedIds, busy, onAddPeople, onCopyBatch, onSaveGroup, onDeleteGroup, onClearChecked,
}: BatchQuickListsBarProps) {
  const [groupName, setGroupName] = useState('');
  const [copyKey, setCopyKey] = useState('');
  const last = recentBatches[0];
  const sameName = groups.find((g) => g.name === groupName.trim()) ?? null;

  return (
    <div className="space-y-2.5 rounded-xl bg-stone-50 p-2.5 text-xs ring-1 ring-stone-200" data-testid="batch-quick-lists">
      <div className="flex items-center justify-between gap-2">
        <span className="font-black text-stone-800">快速選人（已選 {checkedIds.size} 人；加入後仍可逐人勾選或取消）</span>
        {checkedIds.size > 0 && <button type="button" className="min-h-[36px] font-bold text-brand-700 underline" onClick={onClearChecked}>全部取消</button>}
      </div>

      {/* 群組 */}
      <div className="space-y-1.5" data-testid="people-groups">
        <div className="flex items-center gap-1 font-bold text-stone-700"><UsersRound size={14} />群組（{groups.length} 組，點一下加入）</div>
        {groups.length === 0 ? (
          <div className="text-stone-500">尚無群組。先勾選人員，再於下方輸入名稱存成群組。</div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {groups.map((g) => (
              <span key={g.id} className="inline-flex items-center overflow-hidden rounded-lg bg-white ring-1 ring-brand-300">
                <button type="button" data-testid={`group-add-${g.name}`} className="min-h-[40px] px-2.5 font-bold text-brand-800 hover:bg-brand-50" onClick={() => onAddPeople(g.personIds, `群組「${g.name}」`)}>
                  ＋{g.name}（{g.personIds.length}）
                </button>
                <button type="button" aria-label={`刪除群組 ${g.name}`} disabled={busy} className="min-h-[40px] border-l border-brand-100 px-2 text-stone-400 hover:text-red-600" onClick={() => onDeleteGroup(g)}>
                  <Trash2 size={13} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex gap-1.5">
          <Input aria-label="群組名稱" className="flex-1" value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="群組名稱，如：一排週末組、駕駛班" />
          <Button
            variant="secondary" data-testid="group-save" disabled={busy || !groupName.trim() || checkedIds.size === 0}
            onClick={() => { onSaveGroup(groupName, sameName?.id ?? null); setGroupName(''); }}
          >
            {sameName ? `更新（${checkedIds.size} 人）` : `存成群組（${checkedIds.size} 人）`}
          </Button>
        </div>
      </div>

      {/* 上次名單／複製上一批 */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Button
          variant="secondary" data-testid="quick-last-list" className="!whitespace-normal text-left leading-snug" disabled={!last}
          onClick={() => last && onAddPeople(last.entries.map((e) => e.personId), `上次名單（${last.batchLabel}）`)}
        >
          <History size={15} className="shrink-0" />
          {last ? `加入上次名單：${last.batchLabel} ${md(last.startDate)}～${md(last.endDate)}（${last.entries.length} 人）` : '尚無上次名單'}
        </Button>
        <div className="flex gap-1.5">
          <Select aria-label="複製上一批" className="flex-1" value={copyKey} onChange={(e) => setCopyKey(e.target.value)}>
            <option value="">複製上一批（名單＋假別）…</option>
            {recentBatches.map((g) => (
              <option key={g.key} value={g.key}>
                {g.batchLabel} {md(g.startDate)}～{md(g.endDate)}・{g.entries.length} 人・{g.dominantChoice === 'MEMBER_REPORT' ? '本人回報' : LEAVE_TYPES[g.dominantChoice].label}
              </option>
            ))}
          </Select>
          <Button
            variant="secondary" data-testid="quick-copy-batch" disabled={!copyKey}
            onClick={() => { const g = recentBatches.find((x) => x.key === copyKey); if (g) onCopyBatch(g); setCopyKey(''); }}
          >
            <Copy size={15} />帶入
          </Button>
        </div>
      </div>
    </div>
  );
}
