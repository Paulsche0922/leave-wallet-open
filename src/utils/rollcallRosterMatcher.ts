import { RANKS, rankTierOf } from '../constants/leaveTypes';
import type { PersonProfile, Personnel } from '../types/models';
import type { RollcallRosterEntry } from './rollcallMapping';

/**
 * 點名簿名冊 ➔ 休假存摺人員對齊（只比對，不寫入）：
 * - MATCHED：存摺人員已記錄同一個點名簿人員 ID（固定對應，不隨姓名變動）。
 * - PROPOSED：存摺尚未對應的在職人員中，恰好一位「姓名＋階級」完全相同，且點名簿同姓名同階級也只有一位 → 建議對上，須按確認才寫入。
 * - NEEDS_REVIEW：同名多人、同名但階級不同、或同名者已對應其他點名簿 ID → 不自動動作，交人工選擇。
 * - TO_CREATE：存摺找不到同名在職人員 → 待新增（需手機號碼才能代建檔）。
 * 對齊只會寫入 rollcallPersonId 一個欄位；絕不覆蓋已核定身分資料或假別餘額。
 */
export type RosterMatchStatus = 'MATCHED' | 'PROPOSED' | 'NEEDS_REVIEW' | 'TO_CREATE';

type MatchPerson = Pick<Personnel, 'personId' | 'rollcallPersonId' | 'employmentStatus' | 'submittedProfile' | 'approvedProfile'>;

export interface RosterMatchRow {
  roster: RollcallRosterEntry;
  status: RosterMatchStatus;
  /** MATCHED／PROPOSED 時為對應之存摺人員 */
  personId: string | null;
  /** NEEDS_REVIEW 時可供人工選擇之存摺人員（尚未對應點名簿者） */
  candidates: string[];
  note: string;
}

export interface RosterMatchResult {
  rows: RosterMatchRow[];
  /** 存摺在職、尚未對應、且點名簿找不到同名者 */
  walletOnly: string[];
  /** 存摺記錄的點名簿 ID 在點名簿（在職名冊）找不到 */
  staleLinks: { personId: string; rollcallPersonId: string }[];
  /** 同一個點名簿人員被兩位以上存摺人員對上（例如自助開通選錯人），須人工解除 */
  duplicateLinks: { rollcallPersonId: string; personIds: string[] }[];
  counts: Record<RosterMatchStatus, number>;
}

const norm = (s: string) => s.replace(/\s+/g, '').normalize('NFKC');
const nameOf = (p: MatchPerson) => norm((p.approvedProfile ?? p.submittedProfile).name);
const rankOf = (p: MatchPerson) => (p.approvedProfile ?? p.submittedProfile).rank;

export function matchRollcallRoster(personnel: readonly MatchPerson[], roster: readonly RollcallRosterEntry[]): RosterMatchResult {
  const active = personnel.filter((p) => p.employmentStatus === 'ACTIVE');
  const activeRoster = roster.filter((r) => r.active);
  const byLink = new Map<string, MatchPerson>();
  for (const p of active) if (p.rollcallPersonId) byLink.set(p.rollcallPersonId, p);
  const rosterIds = new Set(activeRoster.map((r) => r.id));
  const rosterNameCount = new Map<string, number>();
  for (const r of activeRoster) rosterNameCount.set(norm(r.name), (rosterNameCount.get(norm(r.name)) ?? 0) + 1);

  const rows: RosterMatchRow[] = activeRoster.map((r) => {
    const linked = byLink.get(r.id);
    if (linked) return { roster: r, status: 'MATCHED', personId: linked.personId, candidates: [], note: nameOf(linked) === norm(r.name) ? '' : '姓名不同（仍以點名簿 ID 對應）' };
    const sameName = active.filter((p) => nameOf(p) === norm(r.name));
    const free = sameName.filter((p) => !p.rollcallPersonId || !rosterIds.has(p.rollcallPersonId));
    if (sameName.length === 0) return { roster: r, status: 'TO_CREATE', personId: null, candidates: [], note: '休假存摺找不到同名在職人員' };
    if (free.length === 0) return { roster: r, status: 'NEEDS_REVIEW', personId: null, candidates: [], note: '同名者已對應其他點名簿人員' };
    const exact = free.filter((p) => rankOf(p) === r.rank);
    if (exact.length === 1 && free.length === 1 && rosterNameCount.get(norm(r.name)) === 1) {
      return { roster: r, status: 'PROPOSED', personId: exact[0].personId, candidates: [exact[0].personId], note: '' };
    }
    const why = free.length > 1 || (rosterNameCount.get(norm(r.name)) ?? 0) > 1 ? '同名多人，請人工確認' : '同名但階級不同，請人工確認；對上後點名簿會改成存摺的階級';
    return { roster: r, status: 'NEEDS_REVIEW', personId: null, candidates: free.map((p) => p.personId), note: why };
  });

  const rosterNames = new Set(activeRoster.map((r) => norm(r.name)));
  const walletOnly = active.filter((p) => (!p.rollcallPersonId || !rosterIds.has(p.rollcallPersonId)) && !rosterNames.has(nameOf(p))).map((p) => p.personId);
  const staleLinks = active.filter((p) => p.rollcallPersonId && !rosterIds.has(p.rollcallPersonId))
    .map((p) => ({ personId: p.personId, rollcallPersonId: p.rollcallPersonId! }));
  const counts: Record<RosterMatchStatus, number> = { MATCHED: 0, PROPOSED: 0, NEEDS_REVIEW: 0, TO_CREATE: 0 };
  for (const row of rows) counts[row.status] += 1;
  const linkCount = new Map<string, string[]>();
  for (const p of active) if (p.rollcallPersonId) linkCount.set(p.rollcallPersonId, [...(linkCount.get(p.rollcallPersonId) ?? []), p.personId]);
  const duplicateLinks = [...linkCount].filter(([, ids]) => ids.length > 1).map(([rollcallPersonId, personIds]) => ({ rollcallPersonId, personIds }));
  return { rows, walletOnly, staleLinks, duplicateLinks, counts };
}

/** 待新增人員 CSV（接「表格／CSV 批次匯入」）：已帶姓名、階級、排組、點名簿ID；手機與其餘必填欄位由假參補齊 */
export function toCreateCsv(rows: readonly RosterMatchRow[]): string {
  const head = ['手機', '姓名', '階級', '排組', '性別', '居住地', '役別', '預計退伍日', '初任日', '點名簿ID'];
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const lines = rows.filter((r) => r.status === 'TO_CREATE')
    .map((r) => ['', r.roster.name, r.roster.rank, r.roster.squad, r.roster.female ? '女' : '男', '', '', '', '', r.roster.id].map(esc).join(','));
  return `﻿${[head.join(','), ...lines].join('\n')}\n`;
}

/** 自助開通時依點名簿帶入、不可自改的欄位 */
export type LockableProfileKey = 'name' | 'rank' | 'department' | 'gender';

export interface RollcallSelfMatch {
  rollcallPersonId: string | null;
  profilePatch: Partial<PersonProfile>;
  locked: LockableProfileKey[];
  label: string | null;
}

/** 依點名簿名冊帶入：姓名、階級、排組、性別（階級休假存摺不認得時不鎖，讓本人自選） */
export function matchFromRoster(r: RollcallRosterEntry): RollcallSelfMatch {
  const tier = (RANKS as readonly string[]).includes(r.rank) ? rankTierOf(r.rank) : null;
  const patch: Partial<PersonProfile> = { name: r.name, department: r.squad || '', gender: r.female ? 'FEMALE' : 'MALE' };
  const locked: LockableProfileKey[] = ['name', 'gender'];
  if (r.squad) locked.push('department');
  if (tier) { patch.rank = r.rank; patch.rankTier = tier; locked.push('rank'); }
  return { rollcallPersonId: r.id, profilePatch: patch, locked, label: `${r.rank} ${r.name}（${r.squad || '未分組'}）` };
}

