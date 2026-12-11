/** L37 重設活動：reset_event RPC 回傳的筆數與畫面文字 */

export interface ResetCounts {
  status: string;
  checkins: number;
  pickups: number;
  called: number;
  greetings: number;
  walkins: number;
}

export interface ResetResult {
  ok: boolean;
  dry_run?: boolean;
  counts?: ResetCounts;
  error?: string;
}

const COUNT_LABELS: { key: keyof Omit<ResetCounts, 'status'>; label: (n: number) => string }[] = [
  { key: 'checkins', label: (n) => `報到 ${n} 位` },
  { key: 'pickups', label: (n) => `發放 ${n} 筆` },
  { key: 'called', label: (n) => `唱名標記 ${n} 位` },
  { key: 'greetings', label: (n) => `祝福與簽名 ${n} 則` },
  { key: 'walkins', label: (n) => `現場報名 ${n} 位（會除名）` },
];

/** 會被清掉的項目；0 筆的不列 */
export function resetSummaryLines(counts: ResetCounts): string[] {
  return COUNT_LABELS.filter(({ key }) => counts[key] > 0).map(({ key, label }) => label(counts[key]));
}

/** 輸入的名稱與活動名稱相同（去頭尾空白）才算確認；與 DB 端 btrim 比對一致 */
export function isResetConfirmed(input: string, eventName: string): boolean {
  const typed = input.trim();
  return typed.length > 0 && typed === eventName.trim();
}

const ERROR_MESSAGES: Record<string, string> = {
  forbidden: '重設被拒：只有負責人和秘書長能重設活動。',
  confirm_mismatch: '重設被拒：輸入的活動名稱不對。',
  not_found: '找不到這場活動，請重新整理頁面。',
};

export function resetErrorMessage(error: string | undefined): string {
  return (error && ERROR_MESSAGES[error]) ?? `重設失敗：${error ?? '未知錯誤'}`;
}
