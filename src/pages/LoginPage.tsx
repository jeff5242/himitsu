import { useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import EmailCodeLogin from '../components/auth/EmailCodeLogin';

type Mode = 'code' | 'password';

export default function LoginPage() {
  const { session, isLoading } = useAuth();
  const [searchParams] = useSearchParams();
  const next = searchParams.get('next') ?? '/';

  const [mode, setMode] = useState<Mode>('code');

  if (isLoading) return <Centered>載入中…</Centered>;
  if (session) return <Navigate to={next} replace />;

  return (
    <Centered>
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center space-y-1">
          <div className="text-5xl">🐝</div>
          <h1 className="text-2xl font-black">HiMitsu</h1>
          <p className="text-sm text-stone-500">公協會的 AI 秘書處作業系統</p>
        </div>

        <div className="bg-white rounded-xl shadow p-6 space-y-4">
          {mode === 'code' ? (
            <EmailCodeLogin redirectTo={window.location.origin + next} />
          ) : (
            <PasswordLogin />
          )}
          <button
            type="button"
            onClick={() => setMode(mode === 'code' ? 'password' : 'code')}
            className="w-full text-sm text-stone-400 hover:text-stone-600"
          >
            {mode === 'code' ? '已設過密碼？改用密碼登入' : '改用 Email 驗證碼登入'}
          </button>
        </div>
        <p className="text-xs text-stone-400 text-center">
          不用記密碼：每次登入輸入 Email，收信取得驗證碼即可。第一次使用也一樣。
        </p>
      </div>
    </Centered>
  );
}

/** 密碼登入：給已經設過密碼的舊帳號（新帳號一律用驗證碼） */
function PasswordLogin() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      // 成功時 onAuthStateChange 會更新 session，自動導向
      if (error) setErrorMessage('登入失敗：Email 或密碼不正確');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <label className="block text-sm">
        <span className="text-stone-600">Email</span>
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 w-full rounded border border-stone-300 px-3 py-2"
          placeholder="you@example.com"
        />
      </label>
      <label className="block text-sm">
        <span className="text-stone-600">密碼</span>
        <input
          type="password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="mt-1 w-full rounded border border-stone-300 px-3 py-2"
        />
      </label>
      <button
        type="submit"
        disabled={isSubmitting}
        className="w-full rounded bg-amber-600 py-2 font-bold text-white hover:bg-amber-700 disabled:opacity-50"
      >
        登入
      </button>
      {errorMessage && <p className="text-sm text-red-600">{errorMessage}</p>}
    </form>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-stone-50 text-stone-800 flex items-center justify-center p-4">
      {children}
    </main>
  );
}
