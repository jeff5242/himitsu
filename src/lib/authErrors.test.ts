import { describe, expect, it } from 'vitest';
import {
  BAD_CODE_MESSAGE,
  RATE_LIMIT_MESSAGE,
  normalizeCode,
  sendCodeErrorMessage,
  verifyCodeErrorMessage,
} from './authErrors';

describe('sendCodeErrorMessage', () => {
  it('explains the hourly email limit in Chinese', () => {
    expect(sendCodeErrorMessage({ status: 429, message: 'email rate limit exceeded' })).toBe(RATE_LIMIT_MESSAGE);
    expect(sendCodeErrorMessage({ code: 'over_email_send_rate_limit' })).toBe(RATE_LIMIT_MESSAGE);
  });

  it('tells how many seconds to wait before resending', () => {
    const error = { status: 429, message: 'For security purposes, you can only request this after 42 seconds.' };
    expect(sendCodeErrorMessage(error)).toBe('剛剛已經寄過了，請等 42 秒後再寄。');
  });

  it('falls back to the raw message', () => {
    expect(sendCodeErrorMessage({ message: 'boom' })).toBe('寄送失敗：boom');
  });
});

describe('verifyCodeErrorMessage', () => {
  it('maps expired or wrong codes to one message', () => {
    expect(verifyCodeErrorMessage({ code: 'otp_expired', message: 'Token has expired or is invalid' })).toBe(BAD_CODE_MESSAGE);
    expect(verifyCodeErrorMessage({ message: 'Token has expired or is invalid' })).toBe(BAD_CODE_MESSAGE);
  });

  it('falls back to the raw message', () => {
    expect(verifyCodeErrorMessage({ message: 'boom' })).toBe('登入失敗：boom');
  });
});

describe('normalizeCode', () => {
  it('keeps digits only, up to 10', () => {
    expect(normalizeCode(' 123 456 ')).toBe('123456');
    expect(normalizeCode('12-34-56-78-90-12')).toBe('1234567890');
  });
});
