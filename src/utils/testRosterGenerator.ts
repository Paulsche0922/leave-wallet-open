import { currentYearTaipei } from './taipeiTime';

/**
 * 一鍵動態產生任意人數規模的測試名冊 CSV（假資料，非真實人員）。
 * 不寫死人數上限與年度：未指定年度時依台灣時間當年動態產生。
 */
const SURNAMES = ['陳', '林', '黃', '張', '李', '王', '吳', '劉', '蔡', '楊', '許', '鄭', '謝', '郭', '洪', '曾', '邱', '廖', '賴', '周'];
const GIVEN = ['志明', '俊傑', '建宏', '家豪', '冠宇', '承恩', '宇翔', '柏翰', '彥廷', '品睿', '怡君', '雅婷', '佳穎', '思妤', '詩涵'];
const DEPTS = ['連部', '一排', '二排', '三排', '兵器排'];
const RANKS: [string, string][] = [['上兵', '志願役'], ['一兵', '義務役'], ['二兵', '義務役'], ['下士', '志願役'], ['中士', '志願役'], ['少尉', '志願役']];
const ZONES = ['駐地縣市', '鄰近縣市', '其他縣市'];

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

export const ROSTER_CSV_HEADER = '手機,姓名,階級,排組,性別,原住民,族別,居住地,役別,預計退伍日,初任日,外散宿資格,點名簿ID,期初年度,慰假額度,攜入補假,攜入榮譽假,欠預假';

export interface GenerateRosterOptions {
  seed?: number;
  withOpening?: boolean;
  /** 指定匯入 CSV 內的期初年度；留白或省略時由匯入端依指定年度或台灣當年帶入 */
  openingYear?: number | string | null;
  baseYear?: number;
  phonePrefix?: string;
}

export function generateRosterCsv(n: number, opts: GenerateRosterOptions = {}): string {
  if (!Number.isInteger(n) || n < 1) throw new Error('人數須為正整數');
  const r = rng(opts.seed ?? Date.now());
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
  const prefix = opts.phonePrefix ?? '0970';
  const curYear = opts.baseYear ?? currentYearTaipei();
  const oy = opts.openingYear !== undefined && opts.openingYear !== null ? String(opts.openingYear).trim() : '';
  const lines = [ROSTER_CSV_HEADER];
  for (let i = 0; i < n; i++) {
    const [rank, service] = pick(RANKS);
    const female = r() < 0.15;
    const indigenous = r() < 0.2;
    const phone = `${prefix}${String(i).padStart(6, '0')}`;
    const y = curYear + 1 + Math.floor(r() * 3);
    const m = 1 + Math.floor(r() * 12);
    const discharge = `${y}-${String(m).padStart(2, '0')}-15`;
    const opening = opts.withOpening ? [oy, String([7, 14, 21][Math.floor(r() * 3)]), r() < 0.3 ? '1.5' : '', '', r() < 0.1 ? '1' : ''] : ['', '', '', '', ''];
    lines.push([
      phone, pick(SURNAMES) + pick(GIVEN), rank, pick(DEPTS), female ? '女' : '男', indigenous ? '是' : '否', indigenous ? '阿美族' : '',
      pick(ZONES), service, discharge, `${curYear - 1 - (i % 3)}-07-01`, r() < 0.2 ? '外宿' : '外散', `rc-gen-${i}`, ...opening,
    ].join(','));
  }
  return lines.join('\n');
}
