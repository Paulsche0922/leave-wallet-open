import { collection, doc, serverTimestamp, writeBatch, type Firestore } from 'firebase/firestore';
import { C } from './collections';
import type { AccountRole, Punishment } from '../types/models';
import { buildPunishment, validateIssue, validateLift, type IssuePunishmentInput } from '../utils/punishmentEngine';

/** 三級處分服務：前端先以引擎檢查，Rules 再強制「僅連長、必填事由」 */
export async function issuePunishment(db: Firestore, actor: { uid: string; role: AccountRole }, input: IssuePunishmentInput): Promise<string> {
  const errs = validateIssue(actor.role, input);
  if (errs.length) throw new Error(errs.join('；'));
  const ref = doc(collection(db, C.punishments));
  const p = buildPunishment(ref.id, input);
  const { id: _omit, ...data } = p;
  void _omit;
  const b = writeBatch(db);
  b.set(ref, { ...data, issuedBy: actor.uid, issuedAt: serverTimestamp(), liftedBy: null, liftedAt: null });
  await b.commit();
  return ref.id;
}

export async function liftPunishment(db: Firestore, actor: { uid: string; role: AccountRole }, p: Punishment, liftReason: string) {
  const errs = validateLift(actor.role, p, liftReason);
  if (errs.length) throw new Error(errs.join('；'));
  const b = writeBatch(db);
  b.update(doc(db, C.punishments, p.id), { status: 'LIFTED', liftReason: liftReason.trim(), liftedBy: actor.uid, liftedAt: serverTimestamp() });
  await b.commit();
}
