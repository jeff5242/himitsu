import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { loadLiffSdk, startLineLogin } from '../lib/liff';
import type { LineLoginResult } from '../lib/liff';
import type { InvitationView } from '../lib/invitation';

export type LineState = LineLoginResult | { status: 'off' } | { status: 'loading' };

/**
 * LINE Login 版邀請卡：/line/... 路徑、而且邀請卡設了 LIFF ID 才啟動。
 * 專屬連結登入成功後，把 LINE 身分記到名單那一列（link_line）；公開報名則交給送出時帶上。
 */
export function useLineLogin(view: InvitationView | null, token: string | undefined, isLineMode: boolean): LineState {
  const [state, setState] = useState<LineState>({ status: 'off' });
  const liffId = view?.card.liff_id ?? null;
  const kind = view?.kind;

  useEffect(() => {
    if (!isLineMode || !liffId || !token || !kind) return;
    let isCancelled = false;
    setState({ status: 'loading' });
    void (async () => {
      let result: LineLoginResult;
      try {
        const liff = await loadLiffSdk();
        result = await startLineLogin(liff, liffId, window.sessionStorage, window.location);
      } catch (error: unknown) {
        result = { status: 'error', message: error instanceof Error ? error.message : 'LINE 登入失敗' };
      }
      if (isCancelled) return;
      setState(result);
      if (result.status === 'ready' && kind === 'personal') {
        await supabase.rpc('link_line', { p_token: token, p_line_user_id: result.profile.userId,
          p_line_name: result.profile.displayName, p_is_friend: result.isFriend });
      }
    })();
    return () => { isCancelled = true; };
  }, [isLineMode, liffId, token, kind]);

  return state;
}
