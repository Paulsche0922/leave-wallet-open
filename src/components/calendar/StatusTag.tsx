import {
  AlertOctagon, Ban, Calendar, CheckCircle2, Clock, FileText, Flag, Moon,
  Palmtree, RotateCcw, Shield, Sparkles, Sun, Undo2,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { LeaveType, PunishmentType, WeeklyScheduleStatus } from '../../types/models';

export type TagTone = 'green' | 'amber' | 'red' | 'blue' | 'stone' | 'violet';

const TONE_CLASSES: Record<TagTone, string> = {
  green: 'bg-emerald-100 text-emerald-900 ring-emerald-300',
  amber: 'bg-amber-100 text-amber-950 ring-amber-300',
  red: 'bg-red-100 text-red-900 ring-red-300',
  blue: 'bg-sky-100 text-sky-900 ring-sky-300',
  stone: 'bg-stone-100 text-stone-800 ring-stone-300',
  violet: 'bg-violet-100 text-violet-900 ring-violet-300',
};

/**
 * 一致視覺標籤（圖示 ＋ 顏色外框 ＋ 短文字標籤，避免只靠顏色辨識）。
 */
export function StatusTag({
  tone, icon, label, className = '',
}: {
  tone: TagTone;
  icon: ReactNode;
  label: string;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${TONE_CLASSES[tone]} ${className}`}>
      {icon}
      <span>{label}</span>
    </span>
  );
}

export function ScheduleStatusTag({ status }: { status: WeeklyScheduleStatus }) {
  switch (status) {
    case 'DRAFT':
      return <StatusTag tone="stone" icon={<FileText size={12} />} label="草稿" />;
    case 'AWAITING_REPORT':
      return <StatusTag tone="amber" icon={<Clock size={12} />} label="待回報假別" />;
    case 'PENDING_HR':
      return <StatusTag tone="blue" icon={<Clock size={12} />} label="待假參初審" />;
    case 'PENDING_COMMANDER':
      return <StatusTag tone="violet" icon={<Clock size={12} />} label="待連長核定" />;
    case 'REJECTED_BY_HR':
      return <StatusTag tone="red" icon={<Undo2 size={12} />} label="已退回補正" />;
    case 'APPROVED':
      return <StatusTag tone="green" icon={<CheckCircle2 size={12} />} label="已核定公告" />;
  }
}

export function PublicPresenceTag({ mode, clockHint }: { mode: 'LEAVE' | 'STAYBEHIND'; clockHint?: string }) {
  if (mode === 'STAYBEHIND') {
    return <StatusTag tone="stone" icon={<Shield size={12} />} label="在營留守" />;
  }
  return <StatusTag tone="green" icon={<Palmtree size={12} />} label={clockHint ? `休假 ${clockHint}` : '休假'} />;
}

export function PunishmentTag({ type, detail }: { type: PunishmentType; detail?: string }) {
  if (type === 'CONFINEMENT') {
    return <StatusTag tone="red" icon={<Ban size={12} />} label={detail ? `禁足 ${detail}` : '禁足'} />;
  }
  if (type === 'CANCEL_EARLY_LEAVE') {
    return <StatusTag tone="amber" icon={<AlertOctagon size={12} />} label={detail ? `08:00放 ${detail}` : '08:00放'} />;
  }
  return <StatusTag tone="amber" icon={<Moon size={12} />} label={detail ? `禁外散宿 ${detail}` : '禁外散宿'} />;
}

export function LeaveShortTag({ type }: { type: LeaveType | 'REGULAR' }) {
  if (type === 'REGULAR') return <StatusTag tone="red" icon={<Calendar size={12} />} label="例假" />;
  if (type === 'COMFORT') return <StatusTag tone="green" icon={<Palmtree size={12} />} label="慰假" />;
  if (type === 'COMPENSATORY') return <StatusTag tone="blue" icon={<RotateCcw size={12} />} label="補假" />;
  if (type === 'HONOR') return <StatusTag tone="violet" icon={<Sparkles size={12} />} label="榮譽" />;
  if (type === 'NIGHT_STAY') return <StatusTag tone="violet" icon={<Moon size={12} />} label="外宿" />;
  if (type === 'NIGHT_PASS') return <StatusTag tone="blue" icon={<Sun size={12} />} label="外散" />;
  return <StatusTag tone="green" icon={<Calendar size={12} />} label="休假" />;
}

export function TaskTag({ title }: { title: string }) {
  return <StatusTag tone="blue" icon={<Flag size={11} />} label={title} />;
}
