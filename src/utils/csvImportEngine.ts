import { correctDepartment } from './departmentOrder';
import Papa from 'papaparse';
import type { CarryIn, NightOutTier, PersonProfile, ResidenceZone } from '../types/models';
import { normalizeTribeName } from '../constants/indigenousTribes';
import { rankTierOf } from '../constants/leaveTypes';
import { isValidYear, normalizeDateInput, resolveYearInput } from './taipeiTime';

/**
 * 名冊 CSV／表格批次匯入（不設人數上限）：先解析與預覽，逐列指出錯誤列與重複列；
 * 確認後才交給 firestoreBatchWriter 自動分批寫入。
 */
/** SELF_REGISTER：沒填手機 → 不匯入、不算錯誤，改由本人用邀請碼開通（輸入姓名即對到點名簿） */
export type RowStatus = 'OK' | 'ERROR' | 'DUPLICATE' | 'SELF_REGISTER';

export interface PreviewRow<T> {
  /** 試算表上的列號（含標題列，第一筆資料為第 2 列） */
  line: number;
  raw: Record<string, string>;
  value: T | null;
  errors: string[];
  duplicateOf: string | null;
  status: RowStatus;
}

export interface PreviewResult<T> {
  rows: PreviewRow<T>[];
  okCount: number;
  errorCount: number;
  duplicateCount: number;
  selfRegisterCount: number;
  missingHeaders: string[];
}

export interface PersonnelImportValue {
  phone: string;
  rollcallPersonId: string | null;
  profile: PersonProfile;
  openingYear: number;
  comfortQuota: number | null;
  carryIn: CarryIn | null;
}

const PERSONNEL_HEADERS: Record<string, string[]> = {
  phone: ['手機', '手機號碼', 'phone'],
  name: ['姓名', 'name'],
  rank: ['階級', 'rank'],
  department: ['排組', '單位', 'department'],
  gender: ['性別', 'gender'],
  isIndigenous: ['原住民', 'indigenous'],
  tribe: ['族別', '原住民族別', 'tribe'],
  parentTribe: ['父母族別', '父母原住民族別', 'parentTribe'],
  parentTribe2: ['父母族別2', '父母第二族別', 'parentTribe2'],
  spouseTribe: ['配偶族別', '配偶原住民族別', 'spouseTribe'],
  residence: ['居住地', 'residence'],
  serviceType: ['役別', 'serviceType'],
  discharge: ['預計退伍日', '退伍日', 'expectedDischargeDate'],
  commission: ['初任日', '初任官日', 'commissionDate'],
  nightOut: ['外散宿資格', 'nightOut'],
  rollcallId: ['點名簿ID', 'rollcallPersonId'],
  openingYear: ['期初年度', 'openingYear'],
  comfortQuota: ['慰假額度', 'comfortQuota'],
  compensatory: ['攜入補假', 'compensatory'],
  honor: ['攜入榮譽假', 'honor'],
  advanceDebt: ['欠預假', 'advanceDebt'],
};
const REQUIRED_PERSONNEL = ['phone', 'name', 'rank', 'department', 'gender', 'residence', 'serviceType', 'discharge'];

export function parseCsv(text: string): { headers: string[]; records: Record<string, string>[] } {
  const res = Papa.parse<Record<string, string>>(text.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: 'greedy', transformHeader: (h) => h.trim() });
  return { headers: res.meta.fields ?? [], records: res.data };
}

export function resolveHeaders(headers: string[], spec: Record<string, string[]>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [key, aliases] of Object.entries(spec)) out[key] = headers.find((h) => aliases.includes(h)) ?? null;
  return out;
}

export const normalizePhone = (s: string) => s.replace(/[\s-]/g, '');
const PHONE_RE = /^09\d{8}$/;
export const ROLLCALL_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function parseBool(s: string): boolean | null {
  const v = s.trim().toLowerCase();
  if (['是', 'y', 'yes', 'true', '1'].includes(v)) return true;
  if (['否', 'n', 'no', 'false', '0', ''].includes(v)) return false;
  return null;
}

export function parseResidence(s: string): ResidenceZone | null {
  const v = s.trim();
  if (['駐地縣市', '駐地縣市', 'LOCAL_COUNTY'].includes(v)) return 'LOCAL_COUNTY';
  if (['鄰近縣市', '鄰近縣市', 'NEARBY_COUNTY'].includes(v)) return 'NEARBY_COUNTY';
  if (['其他縣市', '北南', 'FAR_COUNTY'].includes(v)) return 'FAR_COUNTY';
  return null;
}

function parseNightOut(s: string): NightOutTier | null {
  const v = s.trim();
  if (['', '外散', '僅外散', 'PASS_ONLY'].includes(v)) return 'PASS_ONLY';
  if (['外宿', '具外宿資格', 'STAY_ELIGIBLE'].includes(v)) return 'STAY_ELIGIBLE';
  return null;
}

export function parseHalfDay(s: string | undefined, label: string, errs: string[]): number | null {
  const v = (s ?? '').trim();
  if (!v) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || (n * 2) % 1 !== 0) {
    errs.push(`${label} 須為 0.5 的倍數`);
    return null;
  }
  return n;
}

function parsePersonnelRow(
  get: (k: string) => string,
  defaultYearRes: { year: number; error: string | null },
): { value: PersonnelImportValue | null; errors: string[] } {
  const errors: string[] = [];
  const phone = normalizePhone(get('phone'));
  if (!PHONE_RE.test(phone)) errors.push('手機須為 09 開頭 10 碼');
  const name = get('name').trim();
  if (name.length < 1 || name.length > 20) errors.push('姓名須 1～20 字');
  const rank = get('rank').trim();
  const rankTier = rankTierOf(rank);
  if (!rankTier) errors.push(`無法辨識階級「${rank}」`);
  const department = correctDepartment(get('department'));
  if (department.length < 1 || department.length > 20) errors.push('排組須 1～20 字');
  const g = get('gender').trim();
  const gender = ['男', 'M', 'MALE'].includes(g) ? 'MALE' : ['女', 'F', 'FEMALE'].includes(g) ? 'FEMALE' : null;
  if (!gender) errors.push('性別須為 男／女');
  const isIndigenous = parseBool(get('isIndigenous'));
  if (isIndigenous === null) errors.push('原住民欄須為 是／否');
  const tribeRaw = get('tribe').trim();
  const tribe = tribeRaw ? normalizeTribeName(tribeRaw, true) : null;
  if (isIndigenous && !tribeRaw) errors.push('原住民須填族別');
  else if (isIndigenous && !tribe) errors.push(`無法辨識原住民族別「${tribeRaw}」（須為原民會法定 17 族或未註記族別）`);
  const parentRaw = get('parentTribe').trim();
  const parentTribe = parentRaw ? normalizeTribeName(parentRaw, false) : null;
  if (parentRaw && !parentTribe) errors.push(`無法辨識父母族別「${parentRaw}」`);
  const parent2Raw = get('parentTribe2').trim();
  const parentTribe2 = parent2Raw ? normalizeTribeName(parent2Raw, false) : null;
  if (parent2Raw && !parentTribe2) errors.push(`無法辨識父母族別2「${parent2Raw}」`);
  const spouseRaw = get('spouseTribe').trim();
  const spouseTribe = spouseRaw ? normalizeTribeName(spouseRaw, false) : null;
  if (spouseRaw && !spouseTribe) errors.push(`無法辨識配偶族別「${spouseRaw}」`);
  const residenceZone = parseResidence(get('residence'));
  if (!residenceZone) errors.push('居住地須為 駐地縣市／鄰近縣市／其他縣市');
  const st = get('serviceType').trim();
  const serviceType = st === '志願役' || st === 'VOLUNTEER' ? 'VOLUNTEER' : st === '義務役' || st === 'CONSCRIPT' ? 'CONSCRIPT' : null;
  if (!serviceType) errors.push('役別須為 志願役／義務役');
  const discharge = normalizeDateInput(get('discharge'));
  if (!discharge) errors.push('預計退伍日必填且須為合法日期');
  const commissionRaw = get('commission').trim();
  const commissionDate = commissionRaw ? normalizeDateInput(commissionRaw) : null;
  if (!commissionRaw) errors.push('初任官／入伍生效日必填');
  else if (!commissionDate) errors.push('初任日格式錯誤');
  const nightOutTier = parseNightOut(get('nightOut'));
  if (!nightOutTier) errors.push('外散宿資格須為 外散／外宿');
  const rollcallRaw = get('rollcallId').trim();
  if (rollcallRaw && !ROLLCALL_ID_RE.test(rollcallRaw)) errors.push('點名簿ID 格式錯誤');
  const yRaw = get('openingYear').trim();
  let openingYear = defaultYearRes.year;
  if (yRaw) {
    openingYear = Number(yRaw);
    if (!isValidYear(openingYear)) errors.push('期初年度不合理');
  } else if (defaultYearRes.error) {
    errors.push(`預設期初${defaultYearRes.error}`);
  }
  const comfortQuota = parseHalfDay(get('comfortQuota'), '慰假額度', errors);
  const comp = parseHalfDay(get('compensatory'), '攜入補假', errors);
  const honor = parseHalfDay(get('honor'), '攜入榮譽假', errors);
  const debt = parseHalfDay(get('advanceDebt'), '欠預假', errors);
  const carryIn = comp !== null || honor !== null || debt !== null ? { compensatory: comp ?? 0, honor: honor ?? 0, advanceDebt: debt ?? 0 } : null;
  if (errors.length) return { value: null, errors };
  return {
    errors,
    value: {
      phone,
      rollcallPersonId: rollcallRaw || null,
      openingYear,
      comfortQuota,
      carryIn,
      profile: {
        name, rank, rankTier: rankTier!, serviceType: serviceType!, department, gender: gender!,
        isIndigenous: isIndigenous!, indigenousTribe: isIndigenous ? tribe : null,
        ...(isIndigenous && parentTribe ? { parentTribe } : {}),
        ...(isIndigenous && parentTribe2 ? { parentTribe2 } : {}),
        ...(isIndigenous && spouseTribe ? { spouseTribe } : {}),
        residenceZone: residenceZone!,
        expectedDischargeDate: discharge!, commissionDate, nightOutTier: nightOutTier!,
      },
    },
  };
}

export interface ExistingIndex {
  phones: ReadonlySet<string>;
  rollcallIds: ReadonlySet<string>;
}

export interface PersonnelCsvOptions {
  /** CSV 列未填期初年度時的指定年度；未指定時自動使用台灣時間當年 */
  defaultOpeningYear?: number | string | null;
  now?: Date;
}

export function previewPersonnelCsv(text: string, existing: ExistingIndex, opts: PersonnelCsvOptions = {}): PreviewResult<PersonnelImportValue> {
  const { headers, records } = parseCsv(text);
  const map = resolveHeaders(headers, PERSONNEL_HEADERS);
  const missingHeaders = REQUIRED_PERSONNEL.filter((k) => !map[k]).map((k) => PERSONNEL_HEADERS[k][0]);
  const defaultYearRes = resolveYearInput(opts.defaultOpeningYear, opts.now);
  const seenPhone = new Map<string, number>();
  const seenRollcall = new Map<string, number>();
  const rows: PreviewRow<PersonnelImportValue>[] = records.map((raw, i) => {
    const line = i + 2;
    const get = (k: string) => (map[k] ? (raw[map[k]!] ?? '') : '');
    if (missingHeaders.length) return { line, raw, value: null, errors: ['缺少必要欄位'], duplicateOf: null, status: 'ERROR' };
    // 手機留白：這位由本人拿邀請碼自行開通（姓名對到點名簿、其餘自己補），不當錯誤
    if (!normalizePhone(get('phone'))) return { line, raw, value: null, errors: [], duplicateOf: null, status: 'SELF_REGISTER' };
    const { value, errors } = parsePersonnelRow(get, defaultYearRes);
    let duplicateOf: string | null = null;
    if (value) {
      if (existing.phones.has(value.phone)) duplicateOf = '名冊中已有此手機';
      else if (seenPhone.has(value.phone)) duplicateOf = `與第 ${seenPhone.get(value.phone)} 列手機重複`;
      else if (value.rollcallPersonId && existing.rollcallIds.has(value.rollcallPersonId)) duplicateOf = '點名簿ID 已對應其他人員';
      else if (value.rollcallPersonId && seenRollcall.has(value.rollcallPersonId)) duplicateOf = `與第 ${seenRollcall.get(value.rollcallPersonId)} 列點名簿ID 重複`;
      if (!duplicateOf) {
        seenPhone.set(value.phone, line);
        if (value.rollcallPersonId) seenRollcall.set(value.rollcallPersonId, line);
      }
    }
    const status: RowStatus = errors.length ? 'ERROR' : duplicateOf ? 'DUPLICATE' : 'OK';
    return { line, raw, value: status === 'OK' ? value : null, errors, duplicateOf, status };
  });
  return summarize(rows, missingHeaders);
}

export function summarize<T>(rows: PreviewRow<T>[], missingHeaders: string[]): PreviewResult<T> {
  return {
    rows,
    okCount: rows.filter((r) => r.status === 'OK').length,
    errorCount: rows.filter((r) => r.status === 'ERROR').length,
    duplicateCount: rows.filter((r) => r.status === 'DUPLICATE').length,
    selfRegisterCount: rows.filter((r) => r.status === 'SELF_REGISTER').length,
    missingHeaders,
  };
}
