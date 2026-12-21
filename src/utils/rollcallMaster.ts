import { DEPARTMENT_ORDER } from './departmentOrder';
import { rankTierOf } from '../constants/leaveTypes';

/**
 * 「點名簿名冊以休假存摺為主」的純計算：
 * 比對姓名、級職、班組、性別；人員以點名簿人員 ID 固定對應，不用姓名配對。
 */
/** gender 只有本人、假參、連長等讀得到人員主檔的人才有；沒帶就不動點名簿的性別 */
export interface MasterIdentity { name: string; rank: string; department: string; gender?: 'MALE' | 'FEMALE' }

/** 點名簿名冊認得的級職（與 點名簿 firestore.rules isRank 一致），由大到小 */
export const ROLLCALL_RANKS = [
  '上校', '中校', '少校', '上尉', '中尉', '少尉',
  '一等士官長', '二等士官長', '三等士官長', '士官長', '上士', '中士', '下士',
  '上兵', '一兵', '二兵',
] as const;

const RANK_ALIAS: Record<string, string> = { 上等兵: '上兵', 一等兵: '一兵', 二等兵: '二兵' };
const CATEGORY = { OFFICER: '軍官', NCO: '士官', ENLISTED: '士兵' } as const;

/** 存摺級職 → 點名簿寫法（二等兵 → 二兵）；點名簿不認得就回 null */
export function toRollcallRank(rank: string): string | null {
  const r = RANK_ALIAS[rank] ?? rank;
  return (ROLLCALL_RANKS as readonly string[]).includes(r) ? r : null;
}

/** 本人修改姓名／級職／班組的檢查；沒問題回傳 null */
export function selfIdentityIssue(v: MasterIdentity): string | null {
  const name = v.name.trim();
  if (!name || name.length > 20) return '姓名要填 1～20 個字';
  if (/09\d{8}/.test(name)) return '姓名不能填電話';
  if (toRollcallRank(v.rank) !== v.rank) return '請點選你的級職';
  if (!(DEPARTMENT_ORDER as readonly string[]).includes(v.department)) return '請點選你的班組';
  return null;
}

export interface RollcallRosterPatch {
  fields: { name: string; rank: string; category: string; squad: string; female?: boolean };
  /** 寫進點名簿修改歷史的文字 */
  detail: string;
}

/** 算出點名簿名冊要改什麼；一致回傳 null，點名簿收不下（級職或班組不認得）也回傳 null 並附原因 */
export function rollcallPatch(
  wallet: MasterIdentity, roster: { name: string; rank: string; squad: string; female?: boolean },
): { patch: RollcallRosterPatch | null; problem: string | null } {
  const rank = toRollcallRank(wallet.rank);
  const name = wallet.name.trim();
  if (!rank) return { patch: null, problem: `點名簿沒有「${wallet.rank}」這個級職` };
  if (!name) return { patch: null, problem: '姓名空白' };
  if (!(DEPARTMENT_ORDER as readonly string[]).includes(wallet.department)) return { patch: null, problem: `點名簿沒有「${wallet.department}」這個班組` };
  const changes: string[] = [];
  if (roster.name !== name) changes.push(`姓名 ${roster.name} → ${name}`);
  if (roster.rank !== rank) changes.push(`級職 ${roster.rank} → ${rank}`);
  if (roster.squad !== wallet.department) changes.push(`班組 ${roster.squad} → ${wallet.department}`);
  const female = wallet.gender && wallet.gender === 'FEMALE';
  if (female !== undefined && Boolean(roster.female) !== female) changes.push(`性別 ${roster.female ? '女' : '男'} → ${female ? '女' : '男'}`);
  if (!changes.length) return { patch: null, problem: null };
  return {
    patch: {
      fields: { name, rank, category: CATEGORY[rankTierOf(rank)!], squad: wallet.department, ...(female === undefined ? {} : { female }) },
      detail: `${rank} ${name}：${changes.join('；')}（依休假存摺更新）`,
    },
    problem: null,
  };
}

/** 公開名冊的「級職 姓名」拆回兩欄 */
export function splitDisplayName(display: string): { rank: string; name: string } | null {
  const i = display.indexOf(' ');
  return i > 0 ? { rank: display.slice(0, i), name: display.slice(i + 1).trim() } : null;
}

interface PublicRow { personId: string; personDisplayName: string; department: string; employmentStatus: string; isApproved: boolean }
/**
 * 公開名冊＋對應 → 要核對的名單。只收已核定、已對上的人。
 * 離退／調出者標記移除；但同一個點名簿人員已改由另一位在職者對上時，不移除。
 */
export function masterTargets(
  rows: readonly PublicRow[], links: ReadonlyMap<string, string | null>, gender: ReadonlyMap<string, 'MALE' | 'FEMALE'>,
): { rollcallPersonId: string; identity: MasterIdentity; archived: boolean }[] {
  const inUse = new Set(rows.filter((r) => r.employmentStatus === 'ACTIVE').map((r) => links.get(r.personId)));
  return rows.flatMap((r) => {
    const rollcallPersonId = links.get(r.personId);
    const who = splitDisplayName(r.personDisplayName);
    const archived = r.employmentStatus !== 'ACTIVE';
    if (!rollcallPersonId || !who || !r.isApproved || (archived && inUse.has(rollcallPersonId))) return [];
    return [{ rollcallPersonId, archived, identity: { ...who, department: r.department, gender: gender.get(r.personId) } }];
  });
}
