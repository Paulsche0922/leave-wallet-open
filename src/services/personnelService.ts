import { collection, doc, serverTimestamp, writeBatch, type Firestore } from 'firebase/firestore';
import { C } from './collections';
import type { AccountRole, Personnel, PersonProfile } from '../types/models';
import { commitGroupsInChunks, type BatchReport, type WriteGroup } from './firestoreBatchWriter';
import type { PersonnelImportValue } from '../utils/csvImportEngine';
import { carryoverId, openingId } from '../utils/annualRolloverEngine';
import { MANUAL_OPENING_COMFORT_MAX_YEAR } from '../utils/annualComfortQuotaResolver';
import { currentYearTaipei } from '../utils/taipeiTime';
import { activationDoc, carryoverDoc, generateActivationCode, openingDoc, personnelDoc, publicRosterDoc, rollcallLinkDoc } from './docBuilders';
import { emitActivityNotice } from './activityNoticeService';

export interface Actor {
  uid: string;
  role: AccountRole;
}

export type PersonnelCreateInput = Omit<PersonnelImportValue, 'openingYear'> & { openingYear?: number };

/**
 * 把預覽通過的列轉成寫入組：人員主檔（＋期初慰假額度）（＋攜入假數「結轉提案」）。
 * 未指定 openingYear 時自動採用台灣時間當年；攜入的補假／榮譽假／欠假只會成為 PROPOSED 提案，必須連長確認後才進入期初。
 */
export function buildPersonnelImportGroups(db: Firestore, values: readonly PersonnelCreateInput[], actor: Actor, defaultYear: number = currentYearTaipei()): WriteGroup[] {
  const approved = actor.role === 'commander';
  return values.map((v) => {
    const openingYear = v.openingYear ?? defaultYear;
    const ref = doc(collection(db, C.personnel));
    const ops: WriteGroup['ops'] = [
      {
        type: 'set', ref,
        data: personnelDoc({ personId: ref.id, phone: v.phone, profile: v.profile, rollcallPersonId: v.rollcallPersonId, actorUid: actor.uid, accountUid: null, mode: approved ? 'COMMANDER_DIRECT' : 'HR_PROXY', approved }),
      },
      {
        type: 'set', ref: doc(db, C.publicRoster, ref.id),
        data: publicRosterDoc({ personId: ref.id, profile: v.profile, isApproved: approved, actorUid: actor.uid }),
      },
    ];
    if (v.comfortQuota !== null && openingYear <= MANUAL_OPENING_COMFORT_MAX_YEAR) {
      ops.push({ type: 'set', ref: doc(db, C.opening, openingId(ref.id, openingYear)), data: openingDoc(ref.id, openingYear, v.comfortQuota, actor.uid, approved) });
    }
    if (v.carryIn) {
      ops.push({ type: 'set', ref: doc(db, C.carryovers, carryoverId(ref.id, openingYear - 1)), data: carryoverDoc(ref.id, openingYear - 1, v.carryIn, '批次匯入（紙本假卡攜入，待連長確認）', actor.uid) });
    }
    return { key: v.phone, ops };
  });
}

export async function importPersonnel(db: Firestore, values: readonly PersonnelCreateInput[], actor: Actor, onProgress?: (d: number, t: number) => void): Promise<BatchReport> {
  const report = await commitGroupsInChunks(db, buildPersonnelImportGroups(db, values, actor), { onProgress });
  if (report.successCount > 0) {
    await emitActivityNotice(db, {
      personId: 'UNIT', personDisplayName: `批次匯入 ${report.successCount} 人`,
      category: 'PERSONNEL', title: `批次匯入人員 ${report.successCount} 人`,
      detail: actor.role === 'commander' ? '連長直接核定生效' : '已送連長複審核定', actorUid: actor.uid,
    });
  }
  return report;
}

export async function createPersonSingle(db: Firestore, v: PersonnelCreateInput, actor: Actor): Promise<string> {
  const groups = buildPersonnelImportGroups(db, [v], actor);
  const report = await commitGroupsInChunks(db, groups);
  if (report.failureCount) throw new Error(report.failures[0].error);
  const personId = groups[0].ops[0].ref.id;
  await emitActivityNotice(db, {
    personId, personDisplayName: `${v.profile.rank} ${v.profile.name}`,
    category: 'PERSONNEL', title: '新增人員建檔',
    detail: actor.role === 'commander' ? '連長直接核定生效' : '待連長核定身分', actorUid: actor.uid,
  });
  return personId;
}

/** 連長一鍵（整批）核定：approvedProfile = submittedProfile，不限人數、自動分批 */
export async function approvePersons(db: Firestore, persons: readonly Pick<Personnel, 'personId' | 'submittedProfile' | 'employmentStatus'>[], actorUid: string, onProgress?: (d: number, t: number) => void): Promise<BatchReport> {
  const groups: WriteGroup[] = persons.map((p) => ({
    key: p.personId,
    ops: [
      { type: 'update', ref: doc(db, C.personnel, p.personId), data: { approvedProfile: p.submittedProfile, approvalStatus: 'APPROVED', updatedAt: serverTimestamp(), updatedBy: actorUid } },
      { type: 'set', ref: doc(db, C.publicRoster, p.personId), data: publicRosterDoc({ personId: p.personId, profile: p.submittedProfile, employmentStatus: p.employmentStatus ?? 'ACTIVE', isApproved: true, actorUid }) },
    ],
  }));
  const report = await commitGroupsInChunks(db, groups, { onProgress });
  if (report.successCount > 0) {
    const first = persons[0];
    await emitActivityNotice(db, {
      personId: report.successCount === 1 && first ? first.personId : 'UNIT',
      personDisplayName: report.successCount === 1 && first ? `${first.submittedProfile.rank} ${first.submittedProfile.name}` : `核定 ${report.successCount} 人`,
      category: 'PERSONNEL', title: report.successCount === 1 ? '人員基本資料已核定' : `整批核定人員 ${report.successCount} 人`,
      detail: '連長已核定生效', actorUid,
    });
  }
  return report;
}

export async function setRollcallPersonId(db: Firestore, personId: string, rollcallPersonId: string | null, actorUid: string) {
  const b = writeBatch(db);
  b.update(doc(db, C.personnel, personId), { rollcallPersonId, updatedAt: serverTimestamp(), updatedBy: actorUid });
  b.set(doc(db, C.rollcallLinks, personId), rollcallLinkDoc(rollcallPersonId, actorUid));
  await b.commit();
}

/**
 * 更新人員基本資料（含原住民族別、父母／配偶族別）：
 * - 連長修改直接核定生效（approvedProfile = submittedProfile）；
 * - 假參／管理者修改寫入 submittedProfile 並設為 PENDING 送連長核定（期間維持原已核定資料或未核定保底）。
 */
export async function updatePersonProfile(
  db: Firestore,
  personId: string,
  profile: PersonProfile,
  actor: Actor,
): Promise<void> {
  const cleanProfile: PersonProfile = {
    name: profile.name.trim(),
    rank: profile.rank,
    rankTier: profile.rankTier,
    serviceType: profile.serviceType,
    department: profile.department.trim(),
    gender: profile.gender,
    isIndigenous: profile.isIndigenous,
    indigenousTribe: profile.isIndigenous ? (profile.indigenousTribe ?? null) : null,
    parentTribe: profile.isIndigenous ? (profile.parentTribe ?? null) : null,
    parentTribe2: profile.isIndigenous ? (profile.parentTribe2 ?? null) : null,
    spouseTribe: profile.isIndigenous ? (profile.spouseTribe ?? null) : null,
    residenceZone: profile.residenceZone,
    expectedDischargeDate: profile.expectedDischargeDate,
    commissionDate: profile.commissionDate ?? null,
    nightOutTier: profile.nightOutTier,
  };
  const b = writeBatch(db);
  if (actor.role === 'commander') {
    b.update(doc(db, C.personnel, personId), {
      submittedProfile: cleanProfile,
      approvedProfile: cleanProfile,
      approvalStatus: 'APPROVED',
      updatedAt: serverTimestamp(),
      updatedBy: actor.uid,
    });
    b.set(doc(db, C.publicRoster, personId), publicRosterDoc({
      personId, profile: cleanProfile, isApproved: true, actorUid: actor.uid,
    }));
  } else {
    b.update(doc(db, C.personnel, personId), {
      submittedProfile: cleanProfile,
      approvalStatus: 'PENDING',
      updatedAt: serverTimestamp(),
      updatedBy: actor.uid,
    });
  }
  await b.commit();
  await emitActivityNotice(db, {
    personId, personDisplayName: `${cleanProfile.rank} ${cleanProfile.name}`,
    category: 'PERSONNEL', title: '人員基本資料異動',
    detail: actor.role === 'commander' ? '連長修改並直接核定生效' : '已送連長複審核定', actorUid: actor.uid,
  });
}

export interface IssuedCode {
  personId: string;
  code: string;
}

/** 為已建檔人員產生限時一次性開通碼（可批次；不限人數、自動分批） */
export async function issuePersonActivationCodes(
  db: Firestore, persons: readonly Pick<Personnel, 'personId' | 'phone'>[], actorUid: string, ttlHours?: number,
): Promise<{ issued: IssuedCode[]; report: BatchReport }> {
  const issued: IssuedCode[] = persons.map((p) => ({ personId: p.personId, code: generateActivationCode() }));
  const groups: WriteGroup[] = persons.map((p, i) => ({
    key: p.personId,
    ops: [{ type: 'set', ref: doc(db, C.activations, issued[i].code), data: activationDoc({ type: 'PERSON_BOUND', personId: p.personId, phone: p.phone, actorUid, ttlHours }) }],
  }));
  const report = await commitGroupsInChunks(db, groups);
  const failed = new Set(report.failures.map((f) => f.key));
  return { issued: issued.filter((x) => !failed.has(x.personId)), report };
}
