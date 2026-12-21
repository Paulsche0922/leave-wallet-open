import { describe, expect, it } from 'vitest';
import { buildUpdateFeed } from '../../src/utils/updateFeedEngine';
import type { WeeklyScheduleEntry } from '../../src/types/models';

const at = (ms: number) => ({ toMillis: () => ms });
const s = (over: Partial<WeeklyScheduleEntry> & Record<string, unknown>) => ({
  id: 'S', mode: 'LEAVE', leaveStartDate: '2027-03-05', leaveEndDate: '2027-03-07', status: 'APPROVED', rejectionReason: null,
  staybehindReason: '', ...over,
}) as unknown as WeeklyScheduleEntry;

describe('首頁新消息', () => {
  it('只算別人動過、且晚於上次查看的消息；依時間新到舊', () => {
    const feed = buildUpdateFeed({
      uid: 'me', personId: 'p', requests: [], swaps: [], sinceMs: 100,
      schedules: [
        s({ id: 'a', updatedAt: at(200), updatedBy: 'cmd' }),
        s({ id: 'b', status: 'REJECTED_BY_HR', rejectionReason: '假別錯', updatedAt: at(300), updatedBy: 'hr' }),
        s({ id: 'c', updatedAt: at(50), updatedBy: 'cmd' }),
        s({ id: 'd', status: 'PENDING_HR', updatedAt: at(400), updatedBy: 'me' }),
        s({ id: 'e', staybehindCancelledDates: { '2027-03-06': 'X' }, updatedAt: at(250), updatedBy: 'cmd' }),
      ],
    });
    expect(feed.map((f) => f.id)).toEqual(['s-b', 's-e', 's-a']);
    expect(feed[0].detail).toContain('假別錯');
    expect(feed[1].title).toContain('調整為留守');
  });

  it('連隊異動通知（刪除／人員異動）會進新消息；核准／變更不重複顯示；自己刪的或已看過的不跳', () => {
    const feed = buildUpdateFeed({
      uid: 'me', personId: 'p', requests: [], swaps: [], schedules: [], sinceMs: 100,
      activityNotices: [
        { id: 'n1', category: 'DELETE', title: '排休單已被連長永久刪除 12/25', detail: '已清除', updatedAt: at(250), updatedBy: 'cmd' },
        { id: 'n2', category: 'PERSONNEL', title: '人員基本資料異動', detail: '已核定', updatedAt: at(220), updatedBy: 'cmd' },
        { id: 'n6', category: 'APPROVE', title: '外散宿管制已由連長核定解除（12/20）', detail: '已解除', updatedAt: at(240), updatedBy: 'cmd' },
        { id: 'n3', category: 'APPROVE', title: '重複核准', detail: '', updatedAt: at(260), updatedBy: 'cmd' },
        { id: 'n4', category: 'DELETE', title: '舊通知', detail: '', updatedAt: at(50), updatedBy: 'cmd' },
        { id: 'n5', category: 'DELETE', title: '自己觸發', detail: '', updatedAt: at(300), updatedBy: 'me' },
      ],
    });
    expect(feed.map((f) => f.id)).toEqual(['a-n1', 'a-n6', 'a-n2']);
    expect(feed[0].tone).toBe('red');
    expect(feed[0].title).toContain('永久刪除');
    expect(feed[1].tone).toBe('green');
    expect(feed[2].tone).toBe('amber');
  });
});
