import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { collection, doc, type Unsubscribe } from 'firebase/firestore';
import { onSnapshot } from '../services/syncedSnapshot';
import { auth, db } from '../config/firebase';
import { C } from '../services/collections';
import type { Account, DutyRoster, Personnel, SixTierRole, SystemConfig } from '../types/models';
import { dutyForAccount, effectiveRoles } from '../utils/rbacGuard';
import { ruleMapFromDocs, type RuleStatusMap } from '../constants/leaveRulesHelp';

export type SessionStatus = 'loading' | 'signedOut' | 'needsActivation' | 'disabled' | 'ready';

export interface Session {
  status: SessionStatus;
  user: User | null;
  account: Account | null;
  person: Personnel | null;
  duty: DutyRoster | null;
  roles: SixTierRole[];
  rules: RuleStatusMap;
  config: SystemConfig;
}

const DEFAULT_CONFIG: SystemConfig = { activationTtlHours: 72, inviteRegistrationOpen: true, commanderDelegating: false, unitDisplayName: '' };

const initial: Session = { status: 'loading', user: null, account: null, person: null, duty: null, roles: [], rules: {}, config: DEFAULT_CONFIG };

/** 登入狀態 → 帳號 → 人員主檔／值星指派／規則確認狀態／系統代理複審設定（全部即時訂閱） */
export function useSession(): Session {
  const [s, setS] = useState<Session>(initial);
  useEffect(() => {
    let subs: Unsubscribe[] = [];
    const clear = () => { subs.forEach((u) => u()); subs = []; };
    const offAuth = onAuthStateChanged(auth, (user) => {
      clear();
      let lastAccountKey: string | undefined;
      if (!user) return setS({ ...initial, status: 'signedOut' });
      setS({ ...initial, user });
      subs.push(onSnapshot(doc(db, C.accounts, user.uid), (snap) => {
        if (snap.metadata.hasPendingWrites) return;
        const key = JSON.stringify(snap.exists() ? snap.data() : null);
        if (key === lastAccountKey) return;
        lastAccountKey = key;
        subs.slice(1).forEach((u) => u());
        subs = subs.slice(0, 1);
        if (!snap.exists()) return setS({ ...initial, status: 'needsActivation', user });
        const account = { uid: user.uid, ...snap.data() } as Account;
        if (account.disabled) return setS({ ...initial, status: 'disabled', user, account });
        let person: Personnel | null = null;
        let duty: DutyRoster | null = null;
        let rules: RuleStatusMap = {};
        let config: SystemConfig = DEFAULT_CONFIG;
        const emit = () => {
          const mine = dutyForAccount(duty, account.uid, account.personId);
          setS({ status: 'ready', user, account, person, duty: mine, rules, config, roles: effectiveRoles(account, mine) });
        };
        subs.push(onSnapshot(doc(db, C.personnel, account.personId), (p) => { person = p.exists() ? (p.data() as Personnel) : null; emit(); }));
        subs.push(onSnapshot(doc(db, C.duty, 'current'), (d) => {
          const v = d.data();
          duty = v ? {
            // 相容舊格式（單一值星官／值星班長）
            dutyOfficerUids: Array.isArray(v.dutyOfficerUids) ? v.dutyOfficerUids : (v.dutyOfficerUid ? [v.dutyOfficerUid] : []),
            dutyOfficerPersonIds: Array.isArray(v.dutyOfficerPersonIds) ? v.dutyOfficerPersonIds : (v.dutyOfficerPersonId ? [v.dutyOfficerPersonId] : []),
            dutyNcoUids: Array.isArray(v.dutyNcoUids) ? v.dutyNcoUids : (v.dutyNcoUid ? [v.dutyNcoUid] : []),
            dutyNcoPersonIds: Array.isArray(v.dutyNcoPersonIds) ? v.dutyNcoPersonIds : (v.dutyNcoPersonId ? [v.dutyNcoPersonId] : []),
            validFromMs: v.validFrom.toMillis(), validUntilMs: v.validUntil.toMillis(),
          } : null;
          emit();
        }, () => emit()));
        subs.push(onSnapshot(collection(db, C.ruleStatus), (rs) => {
          rules = ruleMapFromDocs(rs.docs);
          emit();
        }, () => emit()));
        subs.push(onSnapshot(doc(db, C.system, 'config'), (cs) => {
          const v = cs.data();
          config = v ? {
            activationTtlHours: typeof v.activationTtlHours === 'number' ? v.activationTtlHours : 72,
            inviteRegistrationOpen: v.inviteRegistrationOpen !== false,
            commanderDelegating: v.commanderDelegating === true,
            unitDisplayName: typeof v.unitDisplayName === 'string' ? v.unitDisplayName : '',
          } : DEFAULT_CONFIG;
          emit();
        }, () => emit()));
      }, () => setS({ ...initial, status: 'needsActivation', user })));
    });
    return () => { clear(); offAuth(); };
  }, []);
  return s;
}
