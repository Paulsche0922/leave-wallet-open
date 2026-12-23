import { describe, expect, it } from 'vitest';
import { placeAndReason } from '../../src/utils/awayRoster';
import { officialBlockers, splitPlace, withPlace } from '../../src/utils/officialPlace';

describe('洽公地點', () => {
  it('地點寫在事由前面，拆得回來', () => {
    expect(splitPlace(withPlace('軍醫院', '回診'))).toEqual({ place: '軍醫院', text: '回診' });
    expect(placeAndReason('【軍醫院】回診')).toEqual(['地點：軍醫院', '事由：回診']);
    expect(placeAndReason('舊資料沒地點')).toEqual(['事由：舊資料沒地點']);
  });
  it('洽公缺地點或缺事由都不能送；不是洽公不管', () => {
    expect(officialBlockers(true, '回診')).toEqual(['洽公事由：請選地點']);
    expect(officialBlockers(true, '【軍醫院】')).toEqual(['洽公事由：還要寫去做什麼']);
    expect(officialBlockers(true, '【軍醫院】回診')).toEqual([]);
    expect(officialBlockers(false, '')).toEqual([]);
  });
});
