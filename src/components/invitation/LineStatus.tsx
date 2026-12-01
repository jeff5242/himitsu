import type { LineState } from '../../hooks/useLineLogin';

interface LineStatusProps {
  state: LineState;
  orgName: string;
  lineOaUrl: string | null | undefined;
}

/** LINE 登入狀態：登入中／已登入（是否已加好友）／錯誤（仍可填表） */
export default function LineStatus({ state, orgName, lineOaUrl }: LineStatusProps) {
  if (state.status === 'off' || state.status === 'redirecting') return null;
  if (state.status === 'loading') {
    return <p className="rounded-2xl bg-white px-6 py-3 text-center text-stone-500 shadow ring-1 ring-stone-200">正在用 LINE 登入…</p>;
  }
  if (state.status === 'error') {
    return <p className="rounded-2xl bg-amber-50 px-6 py-3 text-center text-amber-800 ring-1 ring-amber-200">{state.message}</p>;
  }
  return (
    <section className="space-y-2 rounded-2xl bg-white px-6 py-3 text-center shadow ring-1 ring-stone-200">
      <p className="text-stone-700"><span className="font-bold text-[#06C755]">✓ 已用 LINE 登入</span>：{state.profile.displayName}</p>
      {state.isFriend === true && <p className="text-sm text-stone-500">您已是 {orgName} LINE 官方帳號的好友。</p>}
      {state.isFriend === false && lineOaUrl && (
        <a href={lineOaUrl} target="_blank" rel="noreferrer"
          className="inline-block rounded-xl bg-[#06C755] px-4 py-2 text-sm font-bold text-white">加入 {orgName} 官方帳號好友</a>
      )}
    </section>
  );
}
