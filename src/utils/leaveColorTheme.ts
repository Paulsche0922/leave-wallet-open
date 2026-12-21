import { LEAVE_TYPES } from '../constants/leaveTypes';
import type { LeaveType } from '../types/models';

export type LeaveVisualTag = 'REGULAR' | 'SELECTED' | LeaveType;

export interface LeaveBlockPalette {
  /** 色塊卡片底色與邊框 class */
  blockCls: string;
  /** 左側色塊標籤（深色高對比短色籤） */
  swatchCls: string;
  /** 月曆格內高亮底色與外框 class */
  cellCls: string;
  /** 簡短標籤文字 */
  shortTag: string;
}

/**
 * 統一假別與例假色塊視覺主題（同時搭配文字短標籤，不單靠顏色辨識）：
 * - 例假（含國定假日）：紅／玫瑰色塊
 * - 慰勞假：翠綠色塊
 * - 補假：天藍色塊
 * - 榮譽假：琥珀金色塊
 * - 預假：橘色塊
 * - 歲時祭儀假：紫羅蘭色塊
 * - 事／病／公／婚／喪等法定假：靛藍色塊
 */
export function getLeaveBlockPalette(tag: LeaveVisualTag): LeaveBlockPalette {
  if (tag === 'REGULAR') {
    return {
      blockCls: 'bg-rose-50 text-rose-950 ring-rose-300',
      swatchCls: 'bg-rose-600 text-white',
      cellCls: 'bg-rose-100 ring-2 ring-rose-600',
      shortTag: '例假',
    };
  }
  if (tag === 'SELECTED') {
    return {
      blockCls: 'bg-brand-50 text-brand-950 ring-brand-300',
      swatchCls: 'bg-brand-700 text-white',
      cellCls: 'bg-brand-100 ring-2 ring-brand-700',
      shortTag: '已選',
    };
  }
  switch (tag) {
    case 'COMFORT':
      return {
        blockCls: 'bg-emerald-50 text-emerald-950 ring-emerald-300',
        swatchCls: 'bg-emerald-600 text-white',
        cellCls: 'bg-emerald-100 ring-2 ring-emerald-700',
        shortTag: '慰假',
      };
    case 'COMPENSATORY':
      return {
        blockCls: 'bg-sky-50 text-sky-950 ring-sky-300',
        swatchCls: 'bg-sky-600 text-white',
        cellCls: 'bg-sky-100 ring-2 ring-sky-700',
        shortTag: '補假',
      };
    case 'HONOR':
      return {
        blockCls: 'bg-amber-50 text-amber-950 ring-amber-300',
        swatchCls: 'bg-amber-600 text-white',
        cellCls: 'bg-amber-100 ring-2 ring-amber-700',
        shortTag: '榮譽',
      };
    case 'ADVANCE':
      return {
        blockCls: 'bg-orange-50 text-orange-950 ring-orange-300',
        swatchCls: 'bg-orange-600 text-white',
        cellCls: 'bg-orange-100 ring-2 ring-orange-700',
        shortTag: '預假',
      };
    case 'OFFICIAL':
      return {
        blockCls: 'bg-slate-50 text-slate-950 ring-slate-300',
        swatchCls: 'bg-slate-700 text-white',
        cellCls: 'bg-slate-100 ring-2 ring-slate-700',
        shortTag: '公假',
      };
    case 'INDIGENOUS':
      return {
        blockCls: 'bg-violet-50 text-violet-950 ring-violet-300',
        swatchCls: 'bg-violet-600 text-white',
        cellCls: 'bg-violet-100 ring-2 ring-violet-700',
        shortTag: '祭儀',
      };
    default: {
      const label = LEAVE_TYPES[tag]?.label ?? tag;
      return {
        blockCls: 'bg-indigo-50 text-indigo-950 ring-indigo-300',
        swatchCls: 'bg-indigo-600 text-white',
        cellCls: 'bg-indigo-100 ring-2 ring-indigo-700',
        shortTag: label.replace(/假$/, '').slice(0, 2) || label.slice(0, 2),
      };
    }
  }
}
