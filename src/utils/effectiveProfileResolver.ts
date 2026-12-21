import type { NightOutTier, OpeningBalance, Personnel, PersonProfile, ResidenceZone } from '../types/models';

/**
 * 未核定保底鎖（SPEC §3.2）：連長核定前一律按
 * ① 非原住民 ② 住駐地縣市 ③ 無外宿資格 ④ 慰假與攜入額度 0 日。
 */
export interface EffectiveProfile extends PersonProfile {
  isApproved: boolean;
  /** 已核定過、但有新的填報待連長複審（期間仍沿用已核定資料） */
  hasPendingChange: boolean;
  /** 套用保底時，列出被覆寫的欄位，供 UI 說明 */
  fallbackApplied: string[];
}

export const FALLBACK_RESIDENCE: ResidenceZone = 'LOCAL_COUNTY';
export const FALLBACK_NIGHT_OUT: NightOutTier = 'PASS_ONLY';

export function resolveEffectiveProfile(p: Pick<Personnel, 'approvalStatus' | 'approvedProfile' | 'submittedProfile'>): EffectiveProfile {
  if (p.approvedProfile) {
    return { ...p.approvedProfile, isApproved: true, hasPendingChange: p.approvalStatus !== 'APPROVED', fallbackApplied: [] };
  }
  const s = p.submittedProfile;
  const fallbackApplied: string[] = [];
  if (s.isIndigenous) fallbackApplied.push('原住民身分（暫以非原住民計）');
  if (s.residenceZone !== FALLBACK_RESIDENCE) fallbackApplied.push('居住地（暫以駐地縣市計）');
  if (s.nightOutTier === 'STAY_ELIGIBLE') fallbackApplied.push('外宿資格（暫以無外宿資格計）');
  return {
    ...s,
    isIndigenous: false,
    indigenousTribe: null,
    parentTribe: null,
    parentTribe2: null,
    spouseTribe: null,
    residenceZone: FALLBACK_RESIDENCE,
    nightOutTier: FALLBACK_NIGHT_OUT,
    isApproved: false,
    hasPendingChange: false,
    fallbackApplied,
  };
}

export interface EffectiveOpening {
  comfortQuota: number;
  compensatory: number;
  honor: number;
  advanceDebt: number;
  isApproved: boolean;
  /** 尚未核定的填報值（只顯示、不計入） */
  pending: OpeningBalance | null;
}

/**
 * 期初額度保底：未核定的慰假額度一律以 0 計；
 * 結轉額度（carryInSource = CARRYOVER_CONFIRMED）已由連長確認提案、Rules 核對數字一致，直接採計；
 * 欠假（預假）無論是否核定都照實列入，避免未核定反而少欠。
 */
export function resolveEffectiveOpening(o: OpeningBalance | null): EffectiveOpening {
  if (!o) return { comfortQuota: 0, compensatory: 0, honor: 0, advanceDebt: 0, isApproved: false, pending: null };
  if (o.status === 'APPROVED') {
    return {
      comfortQuota: o.comfortQuota,
      compensatory: o.carryIn.compensatory,
      honor: o.carryIn.honor,
      advanceDebt: o.carryIn.advanceDebt,
      isApproved: true,
      pending: null,
    };
  }
  const confirmedCarry = o.carryInSource === 'CARRYOVER_CONFIRMED';
  return {
    comfortQuota: 0,
    compensatory: confirmedCarry ? o.carryIn.compensatory : 0,
    honor: confirmedCarry ? o.carryIn.honor : 0,
    advanceDebt: o.carryIn.advanceDebt,
    isApproved: false,
    pending: o,
  };
}
