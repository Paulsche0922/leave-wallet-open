import { describe, expect, it } from 'vitest';
import { emptyProfile, validateProfile } from '../../src/components/onboarding/ProfileForm';

const base = () => ({ ...emptyProfile(), rank: '上兵', name: '測試', department: '勤務組', expectedDischargeDate: '2030-06-30' });

describe('基本資料：初任官／志願役生效日', () => {
  it('志願役未填初任日 → 擋下', () => {
    expect(validateProfile({ ...base(), serviceType: 'VOLUNTEER', commissionDate: null }).join()).toContain('初任官');
  });
  it('義務役也必填', () => {
    expect(validateProfile({ ...base(), serviceType: 'CONSCRIPT', commissionDate: null }).join()).toContain('初任官');
    expect(validateProfile({ ...base(), serviceType: 'CONSCRIPT', commissionDate: '2026-01-05' })).toEqual([]);
  });
  it('志願役填妥 → 通過；晚於退伍日 → 擋下', () => {
    expect(validateProfile({ ...base(), commissionDate: '2024-07-01' })).toEqual([]);
    expect(validateProfile({ ...base(), commissionDate: '2031-01-01' }).join()).toContain('晚於預計退伍日');
  });
});

it('階級不預選：沒點就提醒「請點選你的階級」', () => {
  expect(validateProfile({ ...base(), rank: '' } as never)).toContain('請點選你的階級');
});
