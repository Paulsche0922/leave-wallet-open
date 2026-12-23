/** 一張假單扣多少：「1 日」「零碎 2 小時」「1 日＋2 小時」（超過 8 小時：1 日＋超出的小時進零碎池） */
export function leaveAmountText(days: number, fractionalHours: number): string {
  if (days > 0 && fractionalHours > 0) return `${days} 日＋${fractionalHours} 小時`;
  if (fractionalHours > 0) return `零碎 ${fractionalHours} 小時`;
  return days > 0 ? `${days} 日` : '';
}
