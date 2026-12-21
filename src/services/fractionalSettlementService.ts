import { doc, serverTimestamp, type Firestore } from 'firebase/firestore';
import type { AccountRole, FractionalSettlement } from '../types/models';
import {
  fractionalRecordId, isValidYearMonth, type FractionalSettlementPreviewItem,
} from '../utils/leaveQuotaEngine';
import { daysInMonth, nowIsoTaipei } from '../utils/taipeiTime';
import { C } from './collections';
import { commitGroupsInChunks, type BatchReport, type WriteGroup } from './firestoreBatchWriter';

/**
 * 執行指定年月（YYYY-MM）月底零碎假時池結算：
 * - 僅連長（或開放代理時之管理者）可核定執行正式扣假結算。
 * - 已結算過的項目自動略過（冪等防重複扣假）。
 * - 每滿 4.0 小時進位寫入 1 筆 FRAC_{personId}_{yearMonth}_{leaveType} 正式假單（0.5 日倍數），未滿 4h 零頭記錄於 carryOutHours 跨月保留（12 月底 RESET 類假別自動歸零）。
 * - 採用自動分批寫入（commitGroupsInChunks），不設全連人數上限。
 */
export async function commitMonthlyFractionalSettlements(
  db: Firestore,
  opts: {
    yearMonth: string;
    items: readonly FractionalSettlementPreviewItem[];
    actor: { uid: string; role: AccountRole };
    commanderDelegating: boolean;
    nowIso?: string;
  },
): Promise<{ settledItemsCount: number; totalSettledDays: number; report: BatchReport }> {
  if (!isValidYearMonth(opts.yearMonth)) {
    throw new Error('結算年月格式錯誤（須為 YYYY-MM）');
  }
  const canSettle = opts.actor.role === 'commander' || (opts.actor.role === 'manager' && opts.commanderDelegating);
  if (!canSettle) {
    throw new Error('僅連長（或連長開放代理時之管理者）可核定執行月底零碎假時池正式扣假結算');
  }

  const pending = opts.items.filter((i) => !i.alreadySettled && i.yearMonth === opts.yearMonth);
  if (pending.length === 0) {
    return {
      settledItemsCount: 0,
      totalSettledDays: 0,
      report: { total: 0, successCount: 0, failureCount: 0, batchesCommitted: 0, failures: [] },
    };
  }

  const [yr, mo] = opts.yearMonth.split('-').map(Number);
  const lastDay = `${opts.yearMonth}-${String(daysInMonth(yr, mo)).padStart(2, '0')}`;
  const nowIso = opts.nowIso ?? nowIsoTaipei();

  let totalSettledDays = 0;
  const groups: WriteGroup[] = pending.map((item) => {
    const recId = item.settledDays > 0 ? fractionalRecordId(item.personId, item.yearMonth, item.leaveType) : null;
    totalSettledDays = Math.round((totalSettledDays + item.settledDays) * 2) / 2;

    const settlementDoc: Omit<FractionalSettlement, 'id'> & { updatedBy: string; updatedAt: unknown } = {
      personId: item.personId,
      personDisplayName: item.personDisplayName,
      yearMonth: item.yearMonth,
      year: item.year,
      leaveType: item.leaveType,
      carryInHours: item.carryInHours,
      addedHours: item.addedHours,
      totalHours: item.totalHours,
      settledDays: item.settledDays,
      carryOutHours: item.carryOutHours,
      yearEndResetApplied: item.yearEndResetApplied,
      leaveRecordId: recId,
      settledByUid: opts.actor.uid,
      settledAt: nowIso,
      updatedBy: opts.actor.uid,
      updatedAt: serverTimestamp(),
    };

    const ops: WriteGroup['ops'] = [
      {
        type: 'set',
        ref: doc(db, C.fractionalSettlements, item.id),
        data: settlementDoc,
      },
    ];

    if (recId && item.settledDays > 0) {
      ops.push({
        type: 'set',
        ref: doc(db, C.leaveRecords, recId),
        data: {
          personId: item.personId,
          year: item.year,
          leaveType: item.leaveType,
          startAt: `${lastDay}T08:00:00+08:00`,
          endAt: `${lastDay}T18:00:00+08:00`,
          days: item.settledDays,
          fractionalHours: 0,
          status: 'APPROVED',
          revision: 1,
          ritualNoticeYear: null,
          ritualRelation: null,
          ritualTribe: null,
          ritualName: null,
          updatedBy: opts.actor.uid,
          updatedAt: serverTimestamp(),
        },
      });
    }

    return { key: item.id, ops };
  });

  const report = await commitGroupsInChunks(db, groups);
  return {
    settledItemsCount: report.successCount,
    totalSettledDays,
    report,
  };
}
