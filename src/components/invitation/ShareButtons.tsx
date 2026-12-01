import { useState } from 'react';
import { lineShareUrl, mailtoUrl } from '../../lib/invitation';

interface ShareButtonsProps {
  url: string;
  message: string;
  subject: string;
  /** 有 LIFF 時，LINE 按鈕改傳這段（LINE 登入連結）；Email 與複製仍用一般連結 */
  lineMessage?: string;
  /** 名單列用小按鈕 */
  isCompact?: boolean;
}

const COPIED_MS = 1500;

/** 複製連結／LINE 分享／Email：工作人員自己發給貴賓 */
export default function ShareButtons({ url, message, subject, lineMessage, isCompact = false }: ShareButtonsProps) {
  const [isCopied, setIsCopied] = useState(false);
  const size = isCompact ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm';

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setIsCopied(true);
      setTimeout(() => setIsCopied(false), COPIED_MS);
    } catch {
      window.prompt('請手動複製邀請文字', message);
    }
  };

  return (
    <span className="inline-flex flex-wrap gap-1.5">
      <button type="button" onClick={() => void copy()} data-url={url}
        className={`rounded border border-stone-300 hover:bg-stone-100 ${size}`}>
        {isCopied ? '✓ 已複製' : '複製邀請'}
      </button>
      <a href={lineShareUrl(lineMessage ?? message)} target="_blank" rel="noreferrer" title={lineMessage ? 'LINE 登入連結' : undefined}
        className={`rounded border border-green-300 bg-green-50 text-green-800 hover:bg-green-100 ${size}`}>LINE</a>
      <a href={mailtoUrl(subject, message)} className={`rounded border border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100 ${size}`}>Email</a>
    </span>
  );
}
