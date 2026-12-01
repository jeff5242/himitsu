import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { supabase } from '../../lib/supabase';
import { normalizeCode, sendCodeErrorMessage, verifyCodeErrorMessage } from '../../lib/authErrors';

const RESEND_COOLDOWN_SECONDS = 60;

interface EmailCodeLoginProps {
  /** 信裡如果也有登入連結，點了要回到哪裡 */
  redirectTo: string;
  emailPlaceholder?: string;
}

/**
 * Email 驗證碼登入：輸入 Email → 收信 → 在同一頁輸入驗證碼。
 * 不用密碼；在 LINE 或 App 內建瀏覽器開信也不會登入到別的瀏覽器。
 * 登入成功後 session 改變，由外層頁面接手（導向或接受邀請）。
 */
export default function EmailCodeLogin({ redirectTo, emailPlaceholder = 'you@example.com' }: EmailCodeLoginProps) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return undefined;
    const timer = window.setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const sendCode = async (target: string) => {
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        email: target,
        options: { emailRedirectTo: redirectTo },
      });
      if (error) {
        setErrorMessage(sendCodeErrorMessage(error));
        return;
      }
      setSentTo(target);
      setCode('');
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSend = (event: FormEvent) => {
    event.preventDefault();
    void sendCode(email.trim());
  };

  const handleVerify = async (event: FormEvent) => {
    event.preventDefault();
    if (!sentTo) return;
    setErrorMessage(null);
    setIsSubmitting(true);
    try {
      const { error } = await supabase.auth.verifyOtp({ email: sentTo, token: code, type: 'email' });
      if (error) setErrorMessage(verifyCodeErrorMessage(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!sentTo) {
    return (
      <form onSubmit={handleSend} className="space-y-3 text-left">
        <label className="block text-sm">
          <span className="text-stone-600">Email</span>
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={emailPlaceholder}
            className="mt-1 w-full rounded border border-stone-300 px-3 py-2"
          />
        </label>
        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full rounded bg-amber-600 py-2 font-bold text-white hover:bg-amber-700 disabled:opacity-50"
        >
          寄送驗證碼
        </button>
        {errorMessage && <p className="text-sm text-red-600">{errorMessage}</p>}
      </form>
    );
  }

  return (
    <form onSubmit={handleVerify} className="space-y-3 text-left">
      <p className="text-sm text-stone-600">
        驗證碼已寄到 <span className="font-bold">{sentTo}</span>。請打開信，把數字驗證碼輸入下方。
      </p>
      <label className="block text-sm">
        <span className="text-stone-600">驗證碼</span>
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          required
          minLength={6}
          value={code}
          onChange={(e) => setCode(normalizeCode(e.target.value))}
          placeholder="信中的數字"
          className="mt-1 w-full rounded border border-stone-300 px-3 py-2 text-center text-2xl tracking-[0.3em]"
        />
      </label>
      <button
        type="submit"
        disabled={isSubmitting || code.length < 6}
        className="w-full rounded bg-amber-600 py-2 font-bold text-white hover:bg-amber-700 disabled:opacity-50"
      >
        登入
      </button>
      {errorMessage && <p className="text-sm text-red-600">{errorMessage}</p>}
      <div className="flex justify-between text-sm text-stone-500">
        <button type="button" onClick={() => { setSentTo(null); setErrorMessage(null); }} className="underline">
          改用其他 Email
        </button>
        <button
          type="button"
          disabled={cooldown > 0 || isSubmitting}
          onClick={() => void sendCode(sentTo)}
          className="underline disabled:no-underline disabled:text-stone-300"
        >
          {cooldown > 0 ? `重新寄送（${cooldown} 秒）` : '重新寄送'}
        </button>
      </div>
      <p className="text-xs text-stone-400">沒收到信？請看垃圾郵件匣。信裡如果只有連結，請在這台裝置上點連結。</p>
    </form>
  );
}
