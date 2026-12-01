// LINE LIFF（L31）：在 LINE 裡打開邀請卡時登入，取得 LINE 身分與是否已加官方帳號好友。
// 踩雷守則（line-liff-ops）：
//   1. liff.login 的 redirectUri 只能用 origin＋pathname；帶上 query 會拿過期的 code/state 無限迴圈
//   2. 一定要有迴圈防呆：登入回來還是沒登入，就顯示看得懂的錯誤，不要空白畫面
//   3. 深層連結 https://liff.line.me/{liffId}/{path}：LINE 先打開 endpoint（/line）並帶 ?liff.state=/path
// 「登入時詢問加好友」是 LIFF app 的 Add friend option（On, aggressive），在 LINE Developers 設定，程式碼控制不了。

export const LIFF_SDK_URL = 'https://static.line-scdn.net/liff/edge/2/sdk.js';
export const LIFF_ENDPOINT_PATH = '/line';
export const LOGIN_ATTEMPT_KEY = 'himitsu:liffLoginAttempt';
const LIFF_ID_PATTERN = /^[0-9]{6,20}-[A-Za-z0-9]{4,20}$/;

export interface LiffProfile { userId: string; displayName: string }

/** 只宣告用得到的 LIFF SDK 介面（官方 SDK 由 CDN 載入，不打包進 bundle） */
export interface LiffLike {
  init: (config: { liffId: string }) => Promise<void>;
  isLoggedIn: () => boolean;
  login: (config?: { redirectUri?: string }) => void;
  getProfile: () => Promise<LiffProfile>;
  getFriendship?: () => Promise<{ friendFlag: boolean }>;
}

export type LineLoginResult =
  | { status: 'ready'; profile: LiffProfile; isFriend: boolean | null }
  | { status: 'redirecting' }
  | { status: 'error'; message: string };

export function isValidLiffId(value: string): boolean {
  return LIFF_ID_PATTERN.test(value.trim());
}

export function liffInviteUrl(liffId: string, token: string): string {
  return `https://liff.line.me/${liffId}/${token}`;
}

/** endpoint 第一次被打開時網址是 /line?liff.state=%2F<token>；取出 token */
export function tokenFromLiffState(search: string): string | null {
  const state = new URLSearchParams(search).get('liff.state');
  if (!state) return null;
  const token = state.split('?')[0].replace(/^\/+/, '').split('/')[0];
  return token || null;
}

export function loginRedirectUri(location: Pick<Location, 'origin' | 'pathname'>): string {
  return location.origin + location.pathname;
}

declare global {
  interface Window { liff?: LiffLike }
}

/** 已有 window.liff（例如測試注入）就直接用；沒有才從 LINE 官方 CDN 載入 */
export function loadLiffSdk(): Promise<LiffLike> {
  if (window.liff) return Promise.resolve(window.liff);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = LIFF_SDK_URL;
    script.async = true;
    script.onload = () => (window.liff ? resolve(window.liff) : reject(new Error('LINE 元件載入失敗')));
    script.onerror = () => reject(new Error('LINE 元件載入失敗，請檢查網路後重新開啟'));
    document.head.appendChild(script);
  });
}

/** 初始化＋登入（含迴圈防呆）＋取得 profile 與好友狀態 */
export async function startLineLogin(
  liff: LiffLike, liffId: string, storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
  location: Pick<Location, 'origin' | 'pathname'>,
): Promise<LineLoginResult> {
  try {
    await liff.init({ liffId });
  } catch {
    return { status: 'error', message: 'LINE 登入元件無法啟動（LIFF ID 可能有誤），仍可直接填寫下方表單。' };
  }
  if (!liff.isLoggedIn()) {
    if (storage.getItem(LOGIN_ATTEMPT_KEY)) {
      storage.removeItem(LOGIN_ATTEMPT_KEY);
      return { status: 'error', message: 'LINE 登入未完成。請關閉此頁，從 LINE 重新開啟；或直接填寫下方表單。' };
    }
    storage.setItem(LOGIN_ATTEMPT_KEY, '1');
    liff.login({ redirectUri: loginRedirectUri(location) });
    return { status: 'redirecting' };
  }
  storage.removeItem(LOGIN_ATTEMPT_KEY);
  try {
    const profile = await liff.getProfile();
    let isFriend: boolean | null = null;
    try {
      isFriend = liff.getFriendship ? (await liff.getFriendship()).friendFlag : null;
    } catch {
      isFriend = null;   // LINE Login channel 沒連結官方帳號時取不到，不影響回覆
    }
    return { status: 'ready', profile, isFriend };
  } catch {
    return { status: 'error', message: '讀不到 LINE 個人資料，仍可直接填寫下方表單。' };
  }
}
