import { describe, expect, it } from 'vitest';
import { canChangeRole, INVITABLE_ROLES } from './roles';

const ME = 'user-me';

describe('canChangeRole', () => {
  it('有帳號管理權時，可以改別人的秘書帳號', () => {
    expect(canChangeRole({ user_id: 'user-a', role: 'secretary' }, ME, true)).toBe(true);
  });

  it('沒有帳號管理權時不能改', () => {
    expect(canChangeRole({ user_id: 'user-a', role: 'secretary' }, ME, false)).toBe(false);
  });

  it('負責人的帳號不能改', () => {
    expect(canChangeRole({ user_id: 'user-a', role: 'owner' }, ME, true)).toBe(false);
  });

  it('自己的帳號不能改，避免把自己的管理權拿掉', () => {
    expect(canChangeRole({ user_id: ME, role: 'secretary_general' }, ME, true)).toBe(false);
  });

  it('可選的身分不含負責人', () => {
    expect(INVITABLE_ROLES).not.toContain('owner');
    expect(INVITABLE_ROLES).toContain('secretary_general');
  });
});
