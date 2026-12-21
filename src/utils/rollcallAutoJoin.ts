import type { Personnel } from '../types/models';
import { toRollcallRank } from './rollcallMaster';
import type { RollcallRosterEntry } from './rollcallMapping';
import { matchRollcallRoster } from './rollcallRosterMatcher';

type Joiner = Pick<Personnel, 'personId' | 'rollcallPersonId' | 'employmentStatus' | 'submittedProfile' | 'approvedProfile'>;
const norm = (s: string) => s.replace(/\s+/g, '').normalize('NFKC');

/** 字數相同、只差一個字（如選字錯誤）：可能是同一人，不自動新增 */
export function similarName(a: string, b: string): boolean {
  const x = [...norm(a)]; const y = [...norm(b)];
  return x.length >= 3 && x.length === y.length && x.filter((c, i) => c !== y[i]).length === 1;
}

/** 已核定、在職、從沒對過點名簿的人；鏡像為 null 代表有人手動解除過，不自動處理 */
export function autoJoinCandidates<T extends Joiner>(people: readonly T[], links: ReadonlyMap<string, string | null>): T[] {
  return people.filter((p) => p.employmentStatus === 'ACTIVE' && p.approvedProfile && !p.rollcallPersonId && !links.has(p.personId));
}

/**
 * 新人自動進點名簿：姓名＋級職唯一相符 → 對上；點名簿完全沒有 → 新增。
 * 同名但級職不同、同名多人、點名簿有還沒對上的相近姓名 → 都不動，留在「點名簿」頁由人確認。
 */
export function planAutoJoin<T extends Joiner>(people: readonly T[], joiners: readonly T[], roster: readonly RollcallRosterEntry[]) {
  const ids = new Set(joiners.map((p) => p.personId));
  // 點名簿寫「二兵」、存摺可能寫「二等兵」：先統一寫法再比對
  const same = <P extends { rank: string } | null>(p: P): P => (p ? { ...p, rank: toRollcallRank(p.rank) ?? p.rank } : p);
  const m = matchRollcallRoster(people.map((p) => ({ ...p, submittedProfile: same(p.submittedProfile), approvedProfile: same(p.approvedProfile) })), roster);
  const link = m.rows.filter((r) => r.status === 'PROPOSED' && ids.has(r.personId!)).map((r) => ({ personId: r.personId!, rollcallPersonId: r.roster.id }));
  const unmatched = m.rows.filter((r) => r.status === 'TO_CREATE').map((r) => r.roster.name);
  const only = new Set(m.walletOnly);
  const create = joiners.filter((p) => only.has(p.personId) && !unmatched.some((n) => similarName(n, p.approvedProfile!.name)));
  return { link, create };
}
