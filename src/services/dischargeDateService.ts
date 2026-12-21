import { doc, runTransaction, serverTimestamp, type Firestore } from 'firebase/firestore';
import type { Personnel, YMD } from '../types/models';
import { isValidYmd } from '../utils/taipeiTime';
import { emitActivityNotice } from './activityNoticeService';
import { C } from './collections';

/** 本人自填新退伍日的檢查：只能往後延（留營／續留營）；沒問題回傳 null */
export function selfDischargeDateIssue(current: YMD | null | undefined, next: YMD): string | null {
  if (!isValidYmd(next)) return '請選好年、月、日';
  if (current && next === current) return '和目前的退伍日一樣，不用更新';
  if (current && next < current) return '自己只能往後延；要改早請找假參或連長';
  return null;
}

/**
 * 本人延後預計退伍日（留營／續留營）：免核定、立即生效。
 * 只動退伍日一欄；有基本資料異動在等核定時，其他欄位維持原狀、照樣等核定。
 */
export async function extendOwnDischargeDate(db: Firestore, personId: string, next: YMD, uid: string): Promise<void> {
  const ref = doc(db, C.personnel, personId);
  const { old, name } = await runTransaction(db, async (tx) => {
    const p = (await tx.get(ref)).data() as Personnel | undefined;
    if (!p) throw new Error('找不到你的人員資料');
    const eff = p.approvedProfile ?? p.submittedProfile;
    const issue = selfDischargeDateIssue(eff.expectedDischargeDate, next);
    if (issue) throw new Error(issue);
    if (next < p.submittedProfile.expectedDischargeDate) {
      throw new Error(`假參已送出退伍日 ${p.submittedProfile.expectedDischargeDate.replace(/-/g, '/')} 等連長核定，請填同一天或更晚`);
    }
    tx.update(ref, {
      submittedProfile: { ...p.submittedProfile, expectedDischargeDate: next },
      approvedProfile: p.approvedProfile ? { ...p.approvedProfile, expectedDischargeDate: next } : null,
      updatedAt: serverTimestamp(), updatedBy: uid,
    });
    return { old: eff.expectedDischargeDate, name: `${eff.rank} ${eff.name}` };
  });
  await emitActivityNotice(db, {
    personId, personDisplayName: name, category: 'CHANGE', title: '本人延後預計退伍日（留營）',
    detail: `${(old || '未填').replace(/-/g, '/')} → ${next.replace(/-/g, '/')}`, actorUid: uid,
  });
}
