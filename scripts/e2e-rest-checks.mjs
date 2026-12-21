// 以真實 Auth 模擬器 ID Token 直接呼叫 Firestore REST，驗證越權讀寫會被 Rules 拒絕（繞過前端 UI）
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099';
const FS = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
const PROJECT = 'demo-leave-wallet';
const PW = 'LeaveDemo#2027';
const DOCS = `http://${FS}/v1/projects/${PROJECT}/databases/(default)/documents`;

async function token(phone) {
  const r = await fetch(`http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${phone}@leave-wallet.invalid`, password: PW, returnSecureToken: true }),
  });
  const j = await r.json();
  if (!j.idToken) throw new Error(`sign-in failed for ${phone}: ${JSON.stringify(j)}`);
  return j;
}

const get = (path, t) => fetch(`${DOCS}/${path}`, { headers: t ? { Authorization: `Bearer ${t}` } : {} }).then((r) => r.status);
const patch = (path, t, fields) => fetch(`${DOCS}/${path}`, {
  method: 'PATCH', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }),
}).then((r) => r.status);
const query = (t, collection, field, value) => fetch(`${DOCS}:runQuery`, {
  method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ structuredQuery: { from: [{ collectionId: collection }], where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } } } }),
}).then((r) => r.status);

export async function restChecks() {
  const out = [];
  const add = (name, pass, detail) => out.push({ name: `[REST] ${name}`, pass, detail });
  const cmdAuth = await token('0911000001');
  const cmd = cmdAuth.idToken;
  const memberAuth = await token('0911000005');
  const member = memberAuth.idToken;
  const hr = (await token('0911000004')).idToken;
  const sub = (await token('0911000003')).idToken;
  const mgr = (await token('0911000002')).idToken;
  const duty = (await token('0911000007')).idToken;
  const discharged = (await token('0911000006')).idToken;

  add('已退伍永久封存帳號讀寫資料庫 → 拒絕', (await get('lw_personnel/p-m6', discharged)) === 403, '');

  add('未登入讀人員主檔 → 拒絕', (await get('lw_personnel/p-m5')) === 403, '');
  add('一般使用者讀自己主檔 → 允許', (await get('lw_personnel/p-m5', member)) === 200, '');
  add('一般使用者讀他人主檔 → 拒絕', (await get('lw_personnel/p-m6', member)) === 403, '');
  add('一般使用者查他人歷史 → 拒絕', (await query(member, 'lw_leave_history', 'personId', 'p-m6')) === 403, '');
  add('一般使用者讀他人處分 → 拒絕', (await get('lw_punishments/pun-m6-ban', member)) === 403, '');
  add('一般使用者把自己改成連長 → 拒絕', (await patch(`lw_accounts/${memberAuth.localId}?updateMask.fieldPaths=role`, member, { role: { stringValue: 'commander' } })) === 403, '');
  add('值星官（一般帳號）讀他人主檔 → 拒絕', (await get('lw_personnel/p-m6', duty)) === 403, '');
  add('副管理者讀全連主檔 → 允許', (await get('lw_personnel/p-m6', sub)) === 200, '');
  add('假參直接改寫處分事由 → 拒絕', (await patch('lw_punishments/pun-m6-ban?updateMask.fieldPaths=reason', hr, { reason: { stringValue: '竄改' } })) === 403, '');
  add('管理者直接核定人員 → 拒絕', (await patch('lw_personnel/p-m8?updateMask.fieldPaths=approvalStatus', mgr, { approvalStatus: { stringValue: 'APPROVED' } })) === 403, '');
  add('假參寫入點名簿同步集合 → 拒絕', (await patch('rollcall_leave_sync/x', hr, { a: { stringValue: '1' } })) === 403, '');
  add('管理者於未開放代理時寫入點名簿同步集合 → 拒絕', (await patch('rollcall_leave_sync/WS_unauth', mgr, {
    schemaVersion: { integerValue: '1' }, syncId: { stringValue: 'WS_unauth' }, rollcallPersonId: { stringValue: 'rc-mem-005' },
    walletPersonId: { stringValue: 'p-m5' }, rollcallStatus: { stringValue: 'LEAVE' },
    startAt: { stringValue: '2026-12-18T16:00:00+08:00' }, endAt: { stringValue: '2026-12-21T07:30:00+08:00' },
    state: { stringValue: 'ACTIVE' }, revision: { integerValue: '1' }, notice: { nullValue: null }, advisoryOnly: { booleanValue: true },
  })) === 403, '');
  add('副管理者直接新增週排表 → 拒絕', (await patch('lw_weekly_schedules/2026-12-14_p-m5', sub, { status: { stringValue: 'APPROVED' } })) === 403, '');
  add('一般使用者列出開通碼 → 拒絕', (await fetch(`${DOCS}/lw_activations`, { headers: { Authorization: `Bearer ${member}` } }).then((r) => r.status)) === 403, '');
  add('一般同袍查他人排表明細（具體假別／管制） → 拒絕', (await query(member, 'lw_weekly_schedules', 'personId', 'p-m6')) === 403, '');
  add('一般同袍查他人正式假單（具體假別） → 拒絕', (await query(member, 'lw_leave_records', 'personId', 'p-m7')) === 403, '');
  add('一般同袍讀他人不在職年資紀錄 → 拒絕', (await get('lw_absence_records/p-m7', member)) === 403, '');
  add('一般同袍查他人請假／外散宿申請單 → 拒絕', (await query(member, 'lw_leave_requests', 'personId', 'p-m7')) === 403, '');
  add('一般同袍查他人零碎假時月結紀錄 → 拒絕', (await query(member, 'lw_fractional_settlements', 'personId', 'p-m7')) === 403, '');
  add('管理者越權直接核定離職／離退結算單 → 拒絕', (await patch('lw_separations/sep_unauth', mgr, { status: { stringValue: 'APPROVED' } })) === 403, '');
  add('假參繞過連長直接寫入月底零碎結算 → 拒絕', (await patch('lw_fractional_settlements/p-m5_2027-03_OFFICIAL', hr, { settledDays: { doubleValue: 0.5 } })) === 403, '');
  add('假參繞過連長核定直接寫入公開行事曆 → 拒絕', (await patch('lw_public_calendar/CAL_unauth', hr, { state: { stringValue: 'PUBLISHED' } })) === 403, '');
  add('假參越權改寫連長外散宿禁止管制（lw_system/nightout_policy） → 拒絕', (await patch('lw_system/nightout_policy', hr, { unitBanLevel: { stringValue: 'BAN_ALL' } })) === 403, '');
  add('一般使用者繞過介面直接送出外散宿申請單 → 拒絕', (await patch('lw_leave_requests/REQ_BYPASS_NO', member, { personId: { stringValue: 'p-m5' }, leaveType: { stringValue: 'NIGHT_STAY' }, status: { stringValue: 'PENDING_HR' } })) === 403, '');
  const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' });
  const todayStr = ymdFmt.format(new Date());
  const addDaysStr = (ymd, delta) => {
    const [y, m, d] = ymd.split('-').map(Number);
    return ymdFmt.format(new Date(Date.UTC(y, m - 1, d + delta, 4)));
  };
  const dow = (() => {
    const [y, m, d] = todayStr.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 4)).getUTCDay();
  })();
  const nextMon = addDaysStr(addDaysStr(todayStr, dow === 0 ? -6 : 1 - dow), 7);
  add('值星官讀取當期收假現場清點紀錄（lw_duty_checkoffs） → 允許', (await get(`lw_duty_checkoffs/${nextMon}_p-m5`, duty)) === 200, '');
  add('一般非值星同袍讀取收假現場清點紀錄 → 拒絕', (await get(`lw_duty_checkoffs/${nextMon}_p-m5`, member)) === 403, '');
  add('一般非值星同袍偽造寫入收假清點打勾 → 拒絕', (await patch(`lw_duty_checkoffs/${nextMon}_p-m5`, member, { checked: { booleanValue: false } })) === 403, '');
  add('值星官越權寫入點名簿同步集合 → 拒絕', (await patch('rollcall_leave_sync/NO-today-sub', duty, { state: { stringValue: 'CANCELLED' } })) === 403, '');
  add('值星官越權寫入點名簿正式出勤集合（reports） → 拒絕', (await patch('reports/today_night', duty, { manualOverride: { booleanValue: true } })) === 403, '');
  add('一般使用者查閱他人當日勤務禁止紀錄（lw_duty_nightout_bans） → 拒絕', (await get(`lw_duty_nightout_bans/${todayStr}_p-sub`, member)) === 403, '');
  add('管理者（非值星）越權寫入當日勤務禁止紀錄（lw_duty_nightout_bans） → 拒絕', (await patch(`lw_duty_nightout_bans/${todayStr}_p-m5`, mgr, { active: { booleanValue: true } })) === 403, '');
  add('副管理者（非值星）越權寫入當日勤務禁止紀錄（lw_duty_nightout_bans） → 拒絕', (await patch(`lw_duty_nightout_bans/${todayStr}_p-m5`, sub, { active: { booleanValue: true } })) === 403, '');
  add('連長或假參繞過介面手動設定 2027 期初慰假（lw_opening_balances） → 拒絕', (await patch('lw_opening_balances/p-cmd_2027', cmd, {
    personId: { stringValue: 'p-cmd' }, year: { integerValue: '2027' }, comfortQuota: { integerValue: '21' },
    carryIn: { mapValue: { fields: { compensatory: { integerValue: '0' }, honor: { integerValue: '0' }, advanceDebt: { integerValue: '0' } } } },
    carryInSource: { nullValue: null }, status: { stringValue: 'APPROVED' },
    updatedBy: { stringValue: cmdAuth.localId }, updatedAt: { timestampValue: new Date().toISOString() },
  })) === 403, '');
  add('管理者繞過假參直接寫入歲時祭儀公告（限假參／連長） → 拒絕',
    (await patch('lw_ritual_notices/2030', mgr, { applicableYear: { integerValue: '2030' }, status: { stringValue: 'CONFIRMED' } })) === 403, '');
  const pubRes = await fetch(`${DOCS}/lw_public_calendar`, { headers: { Authorization: `Bearer ${member}` } });
  const pubJson = await pubRes.json();
  const pubRaw = JSON.stringify(pubJson);
  add(
    '一般同袍讀取公開行事曆遮罩集合 → 允許且物理上不含他人假別與處罰事由',
    pubRes.status === 200
      && !pubRaw.includes('"allocations"')
      && !pubRaw.includes('"staybehindReason"')
      && !pubRaw.includes('"confinementApplied"')
      && !pubRaw.includes('"leaveType"'),
    `status=${pubRes.status}, docs=${(pubJson.documents ?? []).length}`,
  );
  return out;
}
