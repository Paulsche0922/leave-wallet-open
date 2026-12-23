import { describe, expect, it, vi } from 'vitest';

let emit: (s: unknown) => void = () => {};
vi.mock('firebase/firestore', () => ({ onSnapshot: (_r: unknown, _o: unknown, next: (s: unknown) => void) => { emit = next; return () => {}; } }));
const { onSnapshot } = await import('../../src/services/syncedSnapshot');
const { markRan, ranRecently } = await import('../../src/utils/recentRun');

const snap = (fromCache: boolean, changes: number) => ({ metadata: { fromCache }, docChanges: () => Array(changes).fill(0) });

describe('省讀取', () => {
  it('快取資料不交出去，伺服器確認後才給；沒變動不重複給', () => {
    const next = vi.fn();
    onSnapshot({} as never, next);
    emit(snap(true, 3));
    expect(next).not.toHaveBeenCalled();
    emit(snap(false, 0));
    emit(snap(false, 0));
    expect(next).toHaveBeenCalledTimes(1);
    emit(snap(true, 1));
    emit(snap(false, 0));
    expect(next).toHaveBeenCalledTimes(2);
  });
  it('同樣內容幾小時內做過就略過', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
    markRan('a', 'x', 1000);
    expect(ranRecently('a', 'x', 6, 2000)).toBe(true);
    expect(ranRecently('a', 'y', 6, 2000)).toBe(false);
    expect(ranRecently('a', 'x', 6, 1000 + 7 * 3_600_000)).toBe(false);
  });
});
