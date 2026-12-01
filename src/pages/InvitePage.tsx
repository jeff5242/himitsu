import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { INVITE_ERROR_MESSAGES } from '../lib/roles';
import EmailCodeLogin from '../components/auth/EmailCodeLogin';

type AcceptResult =
  | { ok: true; org_slug: string; org_name: string; role: string }
  | { ok: false; error: string };

/** 受邀入職頁：/invite/:token——未登入者先用 Email 驗證碼登入，已登入者直接接受邀請 */
export default function InvitePage() {
  const { token } = useParams();
  const { session, isLoading } = useAuth();
  const [result, setResult] = useState<AcceptResult | null>(null);
  const hasAcceptedRef = useRef(false);

  useEffect(() => {
    if (!session || !token || hasAcceptedRef.current) return;
    hasAcceptedRef.current = true;
    supabase
      .rpc('accept_invitation', { p_token: token })
      .then(({ data, error }) => {
        if (error) setResult({ ok: false, error: error.message });
        else setResult(data as AcceptResult);
      });
  }, [session, token]);

  return (
    <main className="min-h-screen bg-stone-50 text-stone-800 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-xl shadow p-6 space-y-4 text-center">
        <div className="text-4xl">🐝</div>
        <h1 className="text-xl font-black">HiMitsu 邀請</h1>

        {isLoading && <p className="text-stone-400">載入中…</p>}

        {!isLoading && !session && (
          <div className="space-y-3">
            <p className="text-sm text-stone-500">請輸入受邀的 Email，收信取得驗證碼登入：</p>
            <EmailCodeLogin redirectTo={window.location.href} emailPlaceholder="受邀 Email" />
          </div>
        )}

        {session && !result && <p className="text-stone-500">正在確認邀請…</p>}

        {result?.ok && (
          <div className="space-y-3">
            <p className="text-green-700 font-bold">已加入「{result.org_name}」！</p>
            <Link
              to={`/o/${result.org_slug}/members`}
              className="inline-block rounded bg-amber-600 px-4 py-2 font-bold text-white hover:bg-amber-700"
            >
              進入協會
            </Link>
          </div>
        )}
        {result && !result.ok && (
          <div className="space-y-3">
            <p className="text-red-600">
              {INVITE_ERROR_MESSAGES[result.error] ?? `邀請無法使用（${result.error}）`}
            </p>
            <Link to="/" className="inline-block rounded border border-stone-300 px-4 py-2 hover:bg-stone-100">
              到我的協會
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}
