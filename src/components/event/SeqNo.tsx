import type { Attendee } from '../../lib/types';

/** 名字前的灰色序號「#12」，跟名單、匯出檔、搜尋的 #12 同一個號碼 */
export default function SeqNo({ attendee }: { attendee: Pick<Attendee, 'seq_no'> }) {
  return <span className="text-stone-400 tabular-nums mr-1">#{attendee.seq_no}</span>;
}
