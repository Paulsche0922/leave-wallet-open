import { doc, runTransaction, type Firestore, serverTimestamp } from 'firebase/firestore';
import { rankTierOf } from '../constants/leaveTypes';
import type { Personnel, PersonProfile } from '../types/models';
import { selfIdentityIssue, type MasterIdentity } from '../utils/rollcallMaster';
import { emitActivityNotice } from './activityNoticeService';
import { C } from './collections';
import { publicRosterDoc } from './docBuilders';

/**
 * 本人修改自己的姓名、級職、班組：免核定、立即生效，連長與假參會收到通知。
 * 只動這三項（官士兵別由級職推導）；有其他資料在等核定時，其他欄位照樣等核定。
 */
export async function updateOwnIdentity(db: Firestore, personId: string, next: MasterIdentity, uid: string): Promise<{ rollcallPersonId: string | null }> {
  const v = { ...next, name: next.name.trim() };
  const issue = selfIdentityIssue(v);
  if (issue) throw new Error(issue);
  const patch = { name: v.name, rank: v.rank, rankTier: rankTierOf(v.rank)!, department: v.department };
  const ref = doc(db, C.personnel, personId);
  const r = await runTransaction(db, async (tx) => {
    const p = (await tx.get(ref)).data() as Personnel | undefined;
    if (!p) throw new Error('找不到你的人員資料');
    const old = p.approvedProfile ?? p.submittedProfile;
    const submittedProfile: PersonProfile = { ...p.submittedProfile, ...patch };
    const approvedProfile: PersonProfile | null = p.approvedProfile ? { ...p.approvedProfile, ...patch } : null;
    tx.update(ref, { submittedProfile, approvedProfile, updatedAt: serverTimestamp(), updatedBy: uid });
    tx.set(doc(db, C.publicRoster, personId), publicRosterDoc({
      personId, profile: approvedProfile ?? submittedProfile, isApproved: approvedProfile !== null, actorUid: uid,
    }));
    return { old, rollcallPersonId: p.approvedProfile ? p.rollcallPersonId : null };
  });
  const changes = [
    r.old.name !== v.name && `姓名 ${r.old.name} → ${v.name}`,
    r.old.rank !== v.rank && `級職 ${r.old.rank} → ${v.rank}`,
    r.old.department !== v.department && `班組 ${r.old.department} → ${v.department}`,
  ].filter(Boolean).join('；');
  if (changes) {
    await emitActivityNotice(db, {
      personId, personDisplayName: `${v.rank} ${v.name}`, category: 'CHANGE', title: '本人修改基本資料', detail: changes, actorUid: uid,
    });
  }
  return { rollcallPersonId: r.rollcallPersonId };
}
