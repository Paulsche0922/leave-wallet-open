import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { auth, db } from '../../config/firebase';
import { deleteTestOrders, type BulkDeleteResult, type CleanupTarget } from '../../services/testOrderCleanup';
import { Button, Input } from '../ui';

/** 勾選後一次永久刪除：只要輸入一次「永久刪除」 */
export default function BulkDeleteBar({ targets, onDone }: { targets: readonly CleanupTarget[]; onDone: (r: BulkDeleteResult) => void }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  if (targets.length === 0) return null;
  const go = async () => {
    setBusy(true); setProgress(0);
    try { onDone(await deleteTestOrders(db, targets, setProgress, auth.currentUser?.uid)); setTyped(''); } finally { setBusy(false); }
  };
  return (
    <div className="sticky bottom-2 z-10 space-y-2 rounded-2xl bg-red-50 p-3 text-sm text-red-950 shadow-lg ring-2 ring-red-300" data-testid="bulk-delete-bar">
      <div className="flex items-center gap-2 font-black"><Trash2 size={18} />已勾選 {targets.length} 筆：永久刪除（原單、扣假、行事曆、點名同步全部清掉，無法復原；會通知本人）</div>
      <div className="flex gap-2">
        <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="輸入「永久刪除」" autoComplete="off" disabled={busy} />
        <Button variant="danger" className="shrink-0" disabled={busy || typed !== '永久刪除'} onClick={go}>
          {busy ? `刪除中 ${progress}/${targets.length}` : `刪除 ${targets.length} 筆`}
        </Button>
      </div>
    </div>
  );
}
