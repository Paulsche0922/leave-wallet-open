import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { collection } from 'firebase/firestore';
import { onSnapshot } from '../services/syncedSnapshot';
import { auth, db } from '../config/firebase';
import { C } from '../services/collections';
import type { RitualYearNotice } from '../types/models';

/**
 * 即時訂閱各年度原住民族歲時祭儀公告（lw_ritual_notices）：
 * - 只由假參人工填入與更正核對，不啟用任何原民會背景自動追蹤或雲端排程。
 * - 既有公告資料（含內建 2026 已確認基準與資料庫各年度紀錄）完整保留；未填入年度顯示「待公告」。
 */
export function useRitualNotices(opts?: { actorUid?: string | null; enabled?: boolean }) {
  const [authUid, setAuthUid] = useState<string | null>(() => auth.currentUser?.uid ?? null);
  const [notices, setNotices] = useState<RitualYearNotice[]>([]);
  const [loading, setLoading] = useState(true);

  const enabled = (opts?.enabled ?? true) && Boolean(opts?.actorUid ?? authUid);
  const activeKey = enabled ? (opts?.actorUid ?? authUid ?? '') : '';

  useEffect(() => onAuthStateChanged(auth, (u) => setAuthUid(u?.uid ?? null)), []);

  useEffect(() => {
    if (!activeKey) {
      setNotices([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsub = onSnapshot(
      collection(db, C.ritualNotices),
      (snap) => {
        setNotices(
          snap.docs
            .map((d) => d.data() as RitualYearNotice)
            .sort((a, b) => a.applicableYear - b.applicableYear),
        );
        setLoading(false);
      },
      () => setLoading(false),
    );
    return () => unsub();
  }, [activeKey]);

  const pendingNotices = useMemo(
    () => notices.filter((n) => n.status === 'PENDING_REVIEW' || Boolean(n.pendingCandidate)),
    [notices],
  );

  return { notices, pendingNotices, loading };
}
