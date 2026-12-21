import { Award, CalendarCheck2, CheckCircle2, Coins, Percent, XCircle } from 'lucide-react';
import type { ComfortLeaveCalcResult } from '../../utils/comfortLeaveEngine';
import { Badge, Card, Notice } from '../ui';

export interface ComfortStepCardsProps {
  result: ComfortLeaveCalcResult;
  commissionDate: string | null;
  modeLabel?: string;
}

/**
 * 依 CKPage 算法依序渲染五張視覺圖卡：
 * ① 截至前年底年資月數 → ② 對應慰假基數 → ③ 前一年 12 個月在職／不在職判定 → ④ 比例折算與進位 → ⑤ 預估國旅卡補助費
 */
export default function ComfortStepCards({ result, commissionDate, modeLabel }: ComfortStepCardsProps) {
  return (
    <div className="space-y-3" data-testid="comfort-step-cards">
      {!result.eligible && result.ineligibleReason && (
        <Notice tone="amber" title={result.insufficientProfile ? '基本資料未齊，暫無法計算' : '目前慰勞假核計為 0 日'}>
          {result.ineligibleReason}
        </Notice>
      )}

      {/* 圖卡 ①：截至前年底年資月數 */}
      <Card
        title={
          <span className="flex items-center gap-1.5">
            <Award size={18} className="text-brand-700" />
            ① 截至 {result.prevYear}/12/31 累計年資月數
          </span>
        }
        right={modeLabel ? <Badge tone="violet">{modeLabel}</Badge> : <Badge tone="blue">{result.targetYear} 年度</Badge>}
      >
        <div className="grid grid-cols-2 gap-2.5 text-sm">
          <div className="rounded-xl bg-stone-50 p-3">
            <div className="text-xs text-stone-500">任官／志願役生效日</div>
            <div className="mt-0.5 text-base font-black text-stone-900">{commissionDate ?? '尚未核定'}</div>
          </div>
          <div className="rounded-xl bg-brand-50 p-3">
            <div className="text-xs text-stone-600">截至前年底累計年資</div>
            <div className="mt-0.5 text-base font-black text-brand-800" data-testid="ck-seniority-text">
              {result.seniorityText}
            </div>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-stone-600">
          <span>計至 {result.prevYear} 年 12 月底（以月為單位，不計日數尾數）</span>
          {result.priorServiceMonthsAdded > 0 && (
            <Badge tone="blue">＋再入營先前年資 {result.priorServiceMonthsAdded} 個月</Badge>
          )}
          {result.deductedBreakMonths > 0 && (
            <Badge tone="amber">－育嬰留停／中斷不計年資 {result.deductedBreakMonths} 個月</Badge>
          )}
        </div>
      </Card>

      {/* 圖卡 ②：對應慰假基數 */}
      <Card
        title={
          <span className="flex items-center gap-1.5">
            <CalendarCheck2 size={18} className="text-brand-700" />
            ② 對應慰勞假法定基數
          </span>
        }
        right={<Badge tone="green">基數 {result.baseDays} 日</Badge>}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-lg font-black text-stone-900" data-testid="ck-base-days">{result.baseDays} 日</div>
            <div className="text-xs text-stone-600">{result.tierLabel}</div>
          </div>
          {result.nextTierHint && <Badge tone="stone">{result.nextTierHint}</Badge>}
        </div>
        <div className="mt-2 grid grid-cols-5 gap-1 text-center text-[11px]">
          {[
            { label: '<3年', d: 7 },
            { label: '滿3年', d: 14 },
            { label: '滿6年', d: 21 },
            { label: '滿9年', d: 28 },
            { label: '滿14年', d: 30 },
          ].map((t) => {
            const hit = result.eligible && result.baseDays === t.d;
            return (
              <div
                key={t.d}
                className={`rounded-lg py-1.5 font-bold ring-1 ${
                  hit ? 'bg-brand-700 text-white ring-brand-700' : 'bg-stone-50 text-stone-600 ring-stone-200'
                }`}
              >
                <div>{t.label}</div>
                <div>{t.d}日</div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* 圖卡 ③：前一年 12 個月在職／不在職判定 */}
      <Card
        title={
          <span className="flex items-center gap-1.5">
            <CheckCircle2 size={18} className="text-brand-700" />
            ③ {result.prevYear} 年 1～12 月在職／不在職判定
          </span>
        }
        right={<Badge tone={result.activeMonths === 12 ? 'green' : 'amber'}>在職 {result.activeMonths} / 12 個月</Badge>}
      >
        <p className="mb-2 text-xs text-stone-600">
          判定基準：<b>該月只要有 1 天責任掛在單位上，即計為「在職月」</b>；僅整月皆不在職（如全月長訓、育嬰留停或未任官）始計為不在職月。
        </p>
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4" data-testid="ck-month-grid">
          {result.months.map((m) => (
            <div
              key={m.month}
              data-testid={`ck-month-${m.month}`}
              className={`rounded-xl p-2 text-xs ring-1 ${
                m.isActiveMonth ? 'bg-emerald-50/70 text-emerald-950 ring-emerald-300' : 'bg-stone-100 text-stone-600 ring-stone-300'
              }`}
            >
              <div className="flex items-center justify-between font-black">
                <span>{m.month} 月</span>
                <span className="inline-flex items-center gap-0.5 text-[11px]">
                  {m.isActiveMonth ? (
                    <><CheckCircle2 size={13} className="text-emerald-700" />在職</>
                  ) : (
                    <><XCircle size={13} className="text-stone-500" />不在職</>
                  )}
                </span>
              </div>
              <div className="mt-0.5 text-[11px] text-stone-600">
                掛責 {m.activeDays}/{m.totalDays} 日
              </div>
              {m.reasons.length > 0 && (
                <div className="mt-0.5 truncate text-[10px] font-semibold text-amber-800" title={m.reasons.join('、')}>
                  {m.reasons[0]}
                </div>
              )}
            </div>
          ))}
        </div>
      </Card>

      {/* 圖卡 ④：比例折算與半日／一日進位結果 */}
      <Card
        title={
          <span className="flex items-center gap-1.5">
            <Percent size={18} className="text-brand-700" />
            ④ 比例折算與半日／一日進位（只計日數）
          </span>
        }
        right={<Badge tone={result.insufficientProfile ? 'amber' : 'green'}>{result.insufficientProfile ? '暫無法計算' : `核計 ${result.finalDays} 日`}</Badge>}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-2xl font-black text-brand-800" data-testid="ck-final-days">
            {result.insufficientProfile ? '基本資料未齊，暫無法計算' : `${result.finalDays} 日`}
          </div>
          <div className="text-xs font-semibold text-stone-600">{result.roundingRuleText}</div>
        </div>
      </Card>

      {/* 圖卡 ⑤：當年度預估國旅卡休假補助費 */}
      <Card
        title={
          <span className="flex items-center gap-1.5">
            <Coins size={18} className="text-brand-700" />
            ⑤ {result.targetYear} 年度預估補助費
          </span>
        }
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="text-2xl font-black text-emerald-800" data-testid="ck-subsidy-ntd">
            NT$ {result.estimatedSubsidyNtd.toLocaleString()}
          </div>
          <div className="text-xs font-semibold text-stone-600">{result.subsidyFormulaText}</div>
        </div>
        {result.dischargeSimulation && (
          <div className="mt-2.5" data-testid="ck-discharge-sim">
            <Notice tone="amber" title={`退伍影響試算（模擬退伍日：${result.dischargeSimulation.dischargeDate}）`}>
              {result.dischargeSimulation.note}
            </Notice>
          </div>
        )}
      </Card>
    </div>
  );
}
