import { useMemo, useState } from 'react';
import { Search, Users } from 'lucide-react';
import type { Personnel } from '../../types/models';
import { personName } from '../../hooks/useLedger';
import PersonTileGrid from '../people/PersonTileGrid';
import { Button, Card, Input } from '../ui';

/** 幹部查看他人假況：先出現依排組排列的姓名格子，點一下看那個人；看完可按「換人」再選 */
export default function PersonTilePicker({ list, value, onChange, selfId, open, setOpen }: {
  list: readonly Personnel[]; value: string; onChange: (id: string) => void; selfId: string; open: boolean; setOpen: (v: boolean) => void;
}) {
  const [q, setQ] = useState('');
  const tiles = useMemo(() => {
    const s = q.trim();
    return list
      .filter((p) => !s || personName(p).includes(s) || (p.approvedProfile ?? p.submittedProfile).department.includes(s))
      .map((p) => {
        const pr = p.approvedProfile ?? p.submittedProfile;
        return { id: p.personId, dept: pr.department, rank: pr.rank, name: pr.name, tag: p.personId === selfId ? '我' : p.employmentStatus !== 'ACTIVE' ? '封存' : undefined };
      });
  }, [list, q, selfId]);
  const cur = list.find((p) => p.personId === value);

  if (!open) {
    return (
      <Card>
        <div className="flex items-center justify-between gap-2">
          <div className="text-sm text-stone-600">正在查看：<b className="text-base text-stone-900">{cur ? personName(cur) : '我自己'}</b></div>
          <Button variant="secondary" onClick={() => setOpen(true)} data-testid="person-picker-open"><Users size={16} />換人</Button>
        </div>
      </Card>
    );
  }
  return (
    <Card title={<span className="flex items-center gap-1.5"><Users size={18} />選擇要查看的人（全連 {list.length} 人）</span>}>
      <label className="relative mb-3 block">
        <Search size={16} className="absolute left-3 top-3.5 text-stone-400" />
        <Input aria-label="搜尋人員" className="pl-9" placeholder="搜尋姓名或排組" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>
      <PersonTileGrid single tiles={tiles} checkedIds={new Set([value])} ariaPrefix="查看" testIdPrefix="wallet-person-" testId="wallet-person-grid"
        onToggle={(id) => { onChange(id); setOpen(false); window.scrollTo({ top: 0 }); }} />
    </Card>
  );
}
