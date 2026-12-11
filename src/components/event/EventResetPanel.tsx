import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { isResetConfirmed, resetErrorMessage, resetSummaryLines } from '../../lib/eventReset';
import type { ResetCounts, ResetResult } from '../../lib/eventReset';
import type { OrgEvent } from '../../lib/types';

interface EventResetPanelProps {
  event: OrgEvent;
  onCancel: () => void;
  onDone: () => void;
}

/** L37 重設活動：先預覽會清掉的筆數，輸入活動名稱才執行 */
export default function EventResetPanel({ event, onCancel, onDone }: EventResetPanelProps) {
  const [counts, setCounts] = useState<ResetCounts | null>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  useEffect(() => {
    let isActive = true;
    void (async () => {
      const { data, error: rpcError } = await supabase.rpc('reset_event', { p_event: event.id });
      if (!isActive) return;
      const result = data as ResetResult | null;
      if (rpcError || !result?.ok || !result.counts) setError(resetErrorMessage(rpcError?.message ?? result?.error));
      else setCounts(result.counts);
    })();
    return () => { isActive = false; };
  }, [event.id]);

  const confirm = async () => {
    setIsBusy(true);
    const { data, error: rpcError } = await supabase.rpc('reset_event', {
      p_event: event.id, p_confirm_name: typed, p_dry_run: false,
    });
    setIsBusy(false);
    const result = data as ResetResult | null;
    if (rpcError || !result?.ok) setError(resetErrorMessage(rpcError?.message ?? result?.error));
    else onDone();
  };

  const lines = counts ? resetSummaryLines(counts) : [];
  const isConfirmed = isResetConfirmed(typed, event.name);

  return (
    <section aria-label="重設活動" className="rounded-lg border border-red-200 bg-red-50/60 p-4 space-y-3 text-sm">
      <h3 className="font-bold text-red-800">重設活動</h3>
      <p>清掉測試留下的紀錄，活動回到「籌備中」。名單、桌次、邀請卡和貴賓回覆不會改。</p>
      {!counts && !error && <p className="text-stone-500">正在計算要清掉的紀錄…</p>}
      {counts && (lines.length > 0 ? (
        <div>
          <p className="font-medium">會清掉：</p>
          <ul className="list-disc pl-5">
            {lines.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
      ) : (
        <p>沒有測試留下的紀錄，只會把活動改回「籌備中」。</p>
      ))}
      <p className="font-bold text-red-700">活動當天不要按。按下後，正式的報到紀錄也會被清掉，不能復原。</p>
      {counts && (
        <label className="block space-y-1">
          <span>輸入活動名稱「{event.name}」確認：</span>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="輸入活動名稱確認"
            className="block w-full max-w-md rounded border border-stone-300 bg-white px-3 py-2 text-base" />
        </label>
      )}
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button onClick={() => void confirm()} disabled={!isConfirmed || isBusy}
          className="rounded bg-red-700 px-3 py-1.5 text-white hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-40">
          {isBusy ? '重設中…' : '清除並回到籌備中'}
        </button>
        <button onClick={onCancel} className="rounded border border-stone-300 bg-white px-3 py-1.5 hover:bg-stone-100">取消</button>
      </div>
    </section>
  );
}
