import { describe, expect, it } from 'vitest';
import type { Personnel, PersonProfile, WeeklyScheduleEntry } from '../../src/types/models';
import type { LeaveRequest } from '../../src/types/phase3Models';
import { matchRollcallRoster, toCreateCsv } from '../../src/utils/rollcallRosterMatcher';
import { planRollcallBackfill } from '../../src/services/rollcallBackfillService';
import type { RollcallLeaveSyncDoc } from '../../src/services/rollcallSyncContract';
import type { RollcallRosterEntry } from '../../src/utils/rollcallMapping';

const prof = (name: string, rank = '上兵') => ({ name, rank } as unknown as PersonProfile);
const person = (personId: string, name: string, rank = '上兵', rollcallPersonId: string | null = null, employmentStatus = 'ACTIVE') =>
  ({ personId, rollcallPersonId, employmentStatus, submittedProfile: prof(name, rank), approvedProfile: prof(name, rank) } as unknown as Personnel);
const rc = (id: string, name: string, rank = '上兵', active = true): RollcallRosterEntry => ({ id, name, rank, category: '士兵', squad: '一排', active });

describe('點名簿名冊對齊', () => {
  it('以點名簿 ID 已對上者固定對應，改名也不影響', () => {
    const r = matchRollcallRoster([person('p1', '王小明', '上兵', 'rc1')], [rc('rc1', '王曉明')]);
    expect(r.rows[0]).toMatchObject({ status: 'MATCHED', personId: 'p1', note: '姓名不同（仍以點名簿 ID 對應）' });
  });
  it('姓名＋階級唯一相符才建議對上，不自動寫入', () => {
    const r = matchRollcallRoster([person('p1', '王小明'), person('p2', '李大華')], [rc('rc1', '王小明'), rc('rc2', '陳新人')]);
    expect(r.rows.find((x) => x.roster.id === 'rc1')).toMatchObject({ status: 'PROPOSED', personId: 'p1' });
    expect(r.rows.find((x) => x.roster.id === 'rc2')).toMatchObject({ status: 'TO_CREATE' });
    expect(r.walletOnly).toEqual(['p2']);
    expect(r.counts).toEqual({ MATCHED: 0, PROPOSED: 1, NEEDS_REVIEW: 0, TO_CREATE: 1 });
  });
  it('同名多人或階級不同 → 待人工確認，不建議', () => {
    const dup = matchRollcallRoster([person('p1', '張偉'), person('p2', '張偉', '一兵')], [rc('rc1', '張偉')]);
    expect(dup.rows[0]).toMatchObject({ status: 'NEEDS_REVIEW', personId: null, candidates: ['p1', 'p2'] });
    const rank = matchRollcallRoster([person('p1', '張偉', '下士')], [rc('rc1', '張偉', '上兵')]);
    expect(rank.rows[0]).toMatchObject({ status: 'NEEDS_REVIEW', candidates: ['p1'], note: '同名但階級不同，請人工確認；對上後點名簿會改成存摺的階級' });
    const twoRoster = matchRollcallRoster([person('p1', '張偉')], [rc('rc1', '張偉'), rc('rc2', '張偉')]);
    expect(twoRoster.rows.every((x) => x.status === 'NEEDS_REVIEW')).toBe(true);
  });
  it('同名者已對應其他點名簿在職人員 → 不重複對應；離退封存人員不參與', () => {
    const r = matchRollcallRoster([person('p1', '張偉', '上兵', 'rc9'), person('p2', '林一', '上兵', null, 'ARCHIVED_DISCHARGED')], [rc('rc9', '張偉'), rc('rc1', '張偉'), rc('rc2', '林一')]);
    expect(r.rows.find((x) => x.roster.id === 'rc1')).toMatchObject({ status: 'NEEDS_REVIEW', candidates: [] });
    expect(r.rows.find((x) => x.roster.id === 'rc2')).toMatchObject({ status: 'TO_CREATE' });
  });
  it('點名簿停用人員不列入；存摺對到已停用 ID 列為異常', () => {
    const r = matchRollcallRoster([person('p1', '王小明', '上兵', 'rc-old')], [rc('rc-old', '王小明', '上兵', false)]);
    expect(r.rows).toHaveLength(0);
    expect(r.staleLinks).toEqual([{ personId: 'p1', rollcallPersonId: 'rc-old' }]);
  });
  it('待新增表格帶點名簿ID，手機留空，不含其他敏感資料', () => {
    const r = matchRollcallRoster([], [rc('rc2', '陳新人', '二兵')]);
    const csv = toCreateCsv(r.rows);
    expect(csv).toContain('手機,姓名,階級,排組,性別,居住地,役別,預計退伍日,初任日,點名簿ID');
    expect(csv).toContain(',陳新人,二兵,一排,男,,,,,rc2');
  });
});

const NOW = '2027-01-10T10:00:00+08:00';
const ws = (id: string, over: Partial<WeeklyScheduleEntry> = {}) => ({
  id, personId: 'p1', year: 2027, mode: 'LEAVE', status: 'APPROVED', scheduledDays: 2, revision: 1,
  startAt: '2027-01-09T16:00:00+08:00', endAt: '2027-01-11T07:30:00+08:00', ...over,
} as WeeklyScheduleEntry);
const lr = (id: string, over: Partial<LeaveRequest> = {}) => ({
  id, personId: 'p1', year: 2027, leaveType: 'SICK', status: 'APPROVED', days: 1, revision: 1, overrideToAdvance: false,
  startAt: '2027-01-12T08:00:00+08:00', endAt: '2027-01-13T07:30:00+08:00', ...over,
} as LeaveRequest);
const people = [{ personId: 'p1', rollcallPersonId: 'rc1', employmentStatus: 'ACTIVE' as const }];

describe('補推已核定休假', () => {
  it('只推已核定、未結束、已對上點名簿者；不含假別', () => {
    const out = planRollcallBackfill({
      schedules: [ws('s1'), ws('s2', { status: 'PENDING_COMMANDER' }), ws('s3', { endAt: '2027-01-05T07:30:00+08:00' }), ws('s4', { mode: 'STAYBEHIND' as never })],
      requests: [lr('r1'), lr('r2', { status: 'CANCELLED' }), lr('r3', { personId: 'p-unlinked' })],
      personnel: people, existing: new Map(), nowIso: NOW,
    });
    expect(out.map((d) => d.syncId)).toEqual(['WS_s1', 'LR_r1']);
    expect(out.every((d) => d.state === 'ACTIVE' && d.rollcallStatus === 'LEAVE' && d.rollcallPersonId === 'rc1')).toBe(true);
    expect(JSON.stringify(out)).not.toMatch(/SICK|COMFORT|reason/);
  });
  it('已同步且未變不重寫；改對應到新點名簿 ID 時以同文件更正', () => {
    const prev: RollcallLeaveSyncDoc = { schemaVersion: 1, syncId: 'WS_s1', rollcallPersonId: 'rc1', walletPersonId: 'p1', rollcallStatus: 'LEAVE', startAt: ws('s1').startAt!, endAt: ws('s1').endAt!, state: 'ACTIVE', revision: 1, notice: null, advisoryOnly: true };
    const same = planRollcallBackfill({ schedules: [ws('s1')], requests: [], personnel: people, existing: new Map([['WS_s1', prev]]), nowIso: NOW });
    expect(same).toEqual([]);
    const moved = planRollcallBackfill({ schedules: [ws('s1')], requests: [], personnel: [{ ...people[0], rollcallPersonId: 'rc2' }], existing: new Map([['WS_s1', prev]]), nowIso: NOW });
    expect(moved[0]).toMatchObject({ rollcallPersonId: 'rc2', state: 'AMENDED', revision: 2 });
  });
});

describe('自助開通對點名簿', () => {
  it('依點名簿帶入並鎖定姓名／階級／班組／性別；階級不認得時不鎖讓本人選', async () => {
    const { matchFromRoster } = await import('../../src/utils/rollcallRosterMatcher');
    const m = matchFromRoster({ id: 'rc9', name: '徐測試', rank: '上尉', category: '軍官', squad: '連部組', active: true, female: false });
    expect(m).toMatchObject({ rollcallPersonId: 'rc9', profilePatch: { name: '徐測試', rank: '上尉', department: '連部組', gender: 'MALE' } });
    expect(m.locked.sort()).toEqual(['department', 'gender', 'name', 'rank']);
    const odd = matchFromRoster({ id: 'rc8', name: '林測試', rank: '士官長', category: '士官', squad: '後勤班', active: true, female: true });
    expect(odd.locked).not.toContain('rank');
    expect(odd.profilePatch.gender).toBe('FEMALE');
  });
  it('兩人選到同一位點名簿人員 → 列為重複對應', () => {
    const r = matchRollcallRoster([person('p1', '王小明', '上兵', 'rc1'), person('p2', '王曉明', '上兵', 'rc1')], [rc('rc1', '王小明')]);
    expect(r.duplicateLinks).toEqual([{ rollcallPersonId: 'rc1', personIds: ['p1', 'p2'] }]);
  });
});
