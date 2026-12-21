import { useEffect, useMemo, useState } from 'react';
import { Search, UserCheck } from 'lucide-react';
import { loadRollcallRoster } from '../../services/rollcallRosterSource';
import type { RollcallRosterEntry } from '../../utils/rollcallMapping';
import { Button, Card, Field, Input, Notice } from '../ui';
import { matchFromRoster, type RollcallSelfMatch } from '../../utils/rollcallRosterMatcher';

export type { RollcallSelfMatch };

/**
 * 自助開通第 1 步：輸入自己的姓名，在點名簿在職名冊找到本人並確認。
 * - 至少輸入 2 個字才列出，只顯示階級、姓名、班組，不顯示任何其他資料。
 * - 找不到可改為直接填寫（連長核定後自動加進點名簿）。
 */
export default function RollcallSelfMatchStep({ onDone }: { onDone: (m: RollcallSelfMatch) => void }) {
  const [roster, setRoster] = useState<RollcallRosterEntry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<RollcallRosterEntry | null>(null);
  useEffect(() => { loadRollcallRoster().then(setRoster, (e: Error) => setErr(e.message)); }, []);
  const hits = useMemo(() => {
    const s = q.replace(/\s+/g, '');
    if (!roster || s.length < 2) return [];
    return roster.filter((r) => r.active && r.name.replace(/\s+/g, '').includes(s)).slice(0, 10);
  }, [roster, q]);
  const skip = () => onDone({ rollcallPersonId: null, profilePatch: {}, locked: [], label: null });

  return (
    <Card title={<span className="flex items-center gap-1.5"><UserCheck size={18} />先在點名簿找到你自己</span>}>
      <div className="space-y-3">
        <p className="text-sm text-stone-600">輸入你的姓名，從點名簿名冊選出本人。級職、姓名、班組、性別會直接帶入，你只要補完其餘資料。</p>
        {err && <Notice tone="red" title="讀不到點名簿名冊">{err}（可先直接填寫，連長核定後會自動加進點名簿）</Notice>}
        <Field label="你的姓名">
          <label className="relative block">
            <Search size={16} className="pointer-events-none absolute left-3 top-3.5 z-10 text-stone-400" />
            <Input aria-label="輸入姓名找點名簿" className="pl-9" value={q} onChange={(e) => { setQ(e.target.value); setPicked(null); }} placeholder={roster ? '至少輸入 2 個字' : '讀取點名簿名冊中…'} disabled={!roster && !err} />
          </label>
        </Field>
        {q.replace(/\s+/g, '').length >= 2 && roster && hits.length === 0 && <Notice tone="amber">點名簿找不到這個姓名。請確認字有沒有打對，或直接填寫。</Notice>}
        <ul className="space-y-2" data-testid="rollcall-self-hits">
          {hits.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setPicked(r)}
                className={`tap w-full rounded-xl px-3 py-2.5 text-left text-base font-bold ring-1 ${picked?.id === r.id ? 'bg-brand-50 ring-2 ring-brand-600' : 'bg-white ring-stone-300'}`}>
                {r.rank} {r.name}<span className="ml-2 text-sm font-normal text-stone-600">{r.squad || '未分組'}{r.female ? '・女' : ''}</span>
              </button>
            </li>
          ))}
        </ul>
        {picked && <Button className="w-full" onClick={() => onDone(matchFromRoster(picked))}>確認我是 {picked.rank} {picked.name}，下一步</Button>}
        <button type="button" className="tap w-full text-sm text-stone-500 underline" onClick={skip}>點名簿找不到我，直接填寫</button>
      </div>
    </Card>
  );
}
