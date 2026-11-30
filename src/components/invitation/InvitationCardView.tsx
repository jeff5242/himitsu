import { formatTaipeiDateTime, mapSearchUrl } from '../../lib/invitation';
import type { InvitationView } from '../../lib/invitation';

interface InvitationCardViewProps {
  view: Pick<InvitationView, 'org' | 'event' | 'card'>;
  accent: string;
}

/** 邀請卡本體（貴賓頁與後台預覽共用） */
export default function InvitationCardView({ view, accent }: InvitationCardViewProps) {
  const { org, event, card } = view;
  const mapHref = card.map_url ?? (event.venue ? mapSearchUrl(event.venue) : null);
  return (
    <article className="overflow-hidden rounded-3xl bg-white shadow-lg ring-1 ring-stone-200">
      {card.hero_image_url && (
        <img src={card.hero_image_url} alt="活動主視覺" className="block max-h-[420px] w-full object-cover" />
      )}
      <div className="space-y-5 px-6 py-7 sm:px-10">
        <header className="space-y-2 text-center">
          <p className="flex items-center justify-center gap-2 text-sm font-bold tracking-widest" style={{ color: accent }}>
            {org.logo_url && <img src={org.logo_url} alt="" className="h-6 w-6 object-contain" />}
            {org.name}
          </p>
          <h1 className="text-2xl font-black leading-snug text-stone-900 sm:text-3xl">{card.headline || event.name}</h1>
          {card.headline && <p className="text-stone-500">{event.name}</p>}
        </header>

        {card.greeting && <p className="whitespace-pre-line leading-relaxed text-stone-700">{card.greeting}</p>}

        <dl className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-2xl bg-stone-50 px-4 py-3">
            <dt className="text-xs text-stone-500">日期時間</dt>
            <dd className="text-lg font-bold text-stone-900">{formatTaipeiDateTime(event.starts_at) || '另行通知'}</dd>
          </div>
          <div className="rounded-2xl bg-stone-50 px-4 py-3">
            <dt className="text-xs text-stone-500">地點</dt>
            <dd className="text-lg font-bold text-stone-900">{event.venue || '另行通知'}</dd>
            {mapHref && (
              <a href={mapHref} target="_blank" rel="noreferrer" className="text-sm font-bold underline" style={{ color: accent }}>
                📍 開啟地圖
              </a>
            )}
          </div>
        </dl>

        {card.agenda && (
          <section>
            <h2 className="mb-1 font-bold text-stone-900">活動流程</h2>
            <p className="whitespace-pre-line leading-relaxed text-stone-700">{card.agenda}</p>
          </section>
        )}
        {card.contact && <p className="text-sm text-stone-600">聯絡窗口：{card.contact}</p>}
        {card.line_oa_url && (
          <a href={card.line_oa_url} target="_blank" rel="noreferrer"
            className="flex items-center justify-center gap-2 rounded-2xl bg-[#06C755] px-4 py-3 font-bold text-white">
            加入 {org.name} LINE 官方帳號，接收活動通知
          </a>
        )}
        {card.deadline && (
          <p className="text-sm text-stone-600">請於 <b>{formatTaipeiDateTime(card.deadline)}</b> 前回覆。</p>
        )}
      </div>
    </article>
  );
}
