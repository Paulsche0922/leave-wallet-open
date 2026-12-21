/**
 * 正式版／測試模擬器執行期功能狀態解析：
 * 點名簿連接狀態：
 * - 測試模擬器（USE_EMULATOR=true）且未強制關閉時，方可使用測試假名冊（TEST_FIXTURE）。
 * - 正式環境（USE_EMULATOR=false）在未明確設定 VITE_ROLLCALL_CONNECTED=true 前，
 *   一律為 DISCONNECTED（顯示「尚未連接點名簿」，絕不載入假名冊、亦不誤判現有人員）。
 */
export type RollcallConnectionMode = 'TEST_FIXTURE' | 'CONNECTED' | 'DISCONNECTED';

const rawEnv = (import.meta.env ?? {}) as Record<string, string | undefined>;

/**
 * 僅允許在本機 localhost/127.0.0.1 測試預覽時透過網址參數模擬「正式環境未連接點名簿」畫面，
 * 正式網域上完全忽略網址模擬參數，確保正式站行為 100% 由建置環境變數與資料庫真實狀態決定。
 */
function localPreviewOverride(paramName: string): string | undefined {
  if (typeof window === 'undefined') return undefined;
  const h = window.location.hostname;
  if (h !== 'localhost' && h !== '127.0.0.1') return undefined;
  const sp = new URLSearchParams(window.location.search);
  const val = sp.get(paramName);
  return val !== null ? val : undefined;
}

export function isProductionUiMode(useEmulatorFlag: boolean): boolean {
  if (!useEmulatorFlag) return true;
  return localPreviewOverride('lw_prod_preview') === '1';
}

export function resolveRollcallConnectionMode(opts: {
  useEmulator: boolean;
  rollcallConnectedEnv?: string;
}): RollcallConnectionMode {
  const effectiveUseEmulator = opts.useEmulator && localPreviewOverride('lw_prod_preview') !== '1';
  const envFlag = localPreviewOverride('lw_rollcall') ?? opts.rollcallConnectedEnv ?? rawEnv.VITE_ROLLCALL_CONNECTED;
  if (envFlag === 'true') return 'CONNECTED';
  if (envFlag === 'false') return 'DISCONNECTED';
  return effectiveUseEmulator ? 'TEST_FIXTURE' : 'DISCONNECTED';
}
