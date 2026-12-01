/** Supabase Auth 錯誤 → 給工作人員看的中文說明（Email 驗證碼登入用） */

export interface AuthErrorLike {
  message?: string;
  status?: number;
  code?: string;
}

const WAIT_SECONDS = /after (\d+) seconds?/i;

export const RATE_LIMIT_MESSAGE = '寄信次數已達上限。請過一小時再試，或請主辦協助。';
export const BAD_CODE_MESSAGE = '驗證碼錯誤或已過期，請按「重新寄送」取得新的驗證碼。';

/** 寄送驗證碼失敗的說明 */
export function sendCodeErrorMessage(error: AuthErrorLike): string {
  const message = error.message ?? '';
  const wait = WAIT_SECONDS.exec(message);
  if (wait) return `剛剛已經寄過了，請等 ${wait[1]} 秒後再寄。`;
  if (error.status === 429 || error.code === 'over_email_send_rate_limit' || /rate limit/i.test(message)) {
    return RATE_LIMIT_MESSAGE;
  }
  return `寄送失敗：${message || '請稍後再試'}`;
}

/** 驗證碼登入失敗的說明 */
export function verifyCodeErrorMessage(error: AuthErrorLike): string {
  const message = error.message ?? '';
  if (error.code === 'otp_expired' || /expired|invalid/i.test(message)) return BAD_CODE_MESSAGE;
  if (error.status === 429 || /rate limit/i.test(message)) return '嘗試次數太多，請稍後再試。';
  return `登入失敗：${message || '請稍後再試'}`;
}

/** 使用者貼上或輸入的驗證碼只留數字 */
export function normalizeCode(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 10);
}
