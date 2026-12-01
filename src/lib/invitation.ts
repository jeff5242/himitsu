// 邀請卡與貴賓回覆（L28）：連結、分享文字、回覆統計、截止時間（台灣時間）的純函式
import { seatsOf } from './seats';
import type { Attendee } from './types';

export const TAIPEI_TZ = 'Asia/Taipei';
export const DIET_OPTIONS = ['葷', '素', '蛋奶素'] as const;
export const MAX_COMPANIONS = 20;

/** event_invitations 一列（工作人員編輯的卡片內容） */
export interface InvitationCard {
  event_id: string;
  org_id: string;
  is_enabled: boolean;
  is_public_open: boolean;
  public_token: string;
  headline: string | null;
  greeting: string | null;
  hero_image_url: string | null;
  map_url: string | null;
  agenda: string | null;
  contact: string | null;
  deadline: string | null;
  show_table: boolean;
  /** LINE 官方帳號加好友連結（https://lin.ee/…） */
  line_oa_url: string | null;
  /** 米屋大家庭 LINE Login channel 的 LIFF ID；有填才產生 LINE 登入連結 */
  liff_id: string | null;
}

/** get_invitation 回傳（貴賓看到的內容） */
export interface InvitationView {
  ok: true;
  kind: 'personal' | 'public';
  is_closed: boolean;
  org: { name: string; logo_url: string | null; theme: Record<string, unknown> | null };
  event: { name: string; starts_at: string | null; venue: string | null };
  card: Pick<InvitationCard, 'headline' | 'greeting' | 'hero_image_url' | 'map_url' | 'agenda' | 'contact' | 'deadline' | 'show_table'>
    & { line_oa_url?: string | null; liff_id?: string | null };
  guest: {
    name: string; org: string | null; title: string | null; mobile_masked: string | null;
    diet: string | null; companions: number; rsvp_status: 'attending' | 'declined' | null;
    rsvp_note: string | null; table_no: number | null; needs_shuttle?: boolean; line_linked?: boolean;
  } | null;
}

export type InvitationResult = InvitationView | { ok: false; error: string };

export const INVITATION_ERROR_MESSAGES: Record<string, string> = {
  not_found: '這個邀請連結無效，請向主辦單位確認連結是否完整。',
  not_open: '邀請尚未開放，請稍後再試或聯絡主辦單位。',
  ended: '活動已結束，感謝您的關心。',
  deadline_passed: '回覆已截止。如需修改，請直接聯絡主辦單位。',
  invalid: '請選擇是否出席。',
  invalid_companions: `攜伴人數必須是 0～${MAX_COMPANIONS} 人。`,
  invalid_mobile: '手機號碼格式不正確，請輸入 8～15 碼數字。',
  too_long: '有欄位超過字數上限，請縮短後再送出。',
  table_full: '您的座位桌已經坐滿，無法增加攜伴。請聯絡主辦單位安排。',
  already_on_list: '您已經在邀請名單上。請使用主辦單位傳給您的專屬連結回覆，或直接聯絡主辦單位。',
  too_many: '報名人數已達上限，請聯絡主辦單位。',
};

export function invitationErrorMessage(code: string | undefined): string {
  return (code && INVITATION_ERROR_MESSAGES[code]) ?? '送出失敗，請稍後再試。';
}

export function inviteUrl(origin: string, token: string): string {
  return `${origin}/i/${token}`;
}

export function inviteMessage(eventName: string, url: string, guestName?: string): string {
  const greeting = guestName ? `${guestName} 您好：\n` : '';
  return `${greeting}誠摯邀請您參加「${eventName}」。\n請點以下連結查看邀請卡並回覆是否出席：\n${url}`;
}

/** LINE 分享：手機開啟 LINE 選擇聊天室，電腦開啟 LINE 網頁分享頁 */
export function lineShareUrl(text: string): string {
  return `https://line.me/R/msg/text/?${encodeURIComponent(text)}`;
}

export function mailtoUrl(subject: string, body: string, to = ''): string {
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export interface RsvpSummary {
  total: number;
  attending: number;
  declined: number;
  pending: number;
  /** 回覆出席者的座位數（本人＋攜伴） */
  attendingSeats: number;
}

export function rsvpSummary(attendees: Attendee[]): RsvpSummary {
  const active = attendees.filter((a) => !a.removed_at);
  const attending = active.filter((a) => a.rsvp_status === 'attending');
  return {
    total: active.length,
    attending: attending.length,
    declined: active.filter((a) => a.rsvp_status === 'declined').length,
    pending: active.filter((a) => !a.rsvp_status).length,
    attendingSeats: attending.reduce((sum, a) => sum + seatsOf(a), 0),
  };
}

function taipeiParts(date: Date): Record<string, string> {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TAIPEI_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

/** ISO → datetime-local 輸入框的值（台灣時間 YYYY-MM-DDTHH:mm） */
export function toTaipeiInput(iso: string | null): string {
  if (!iso) return '';
  const p = taipeiParts(new Date(iso));
  const hour = p.hour === '24' ? '00' : p.hour;
  return `${p.year}-${p.month}-${p.day}T${hour}:${p.minute}`;
}

/** datetime-local 的值（視為台灣時間）→ ISO；空白回 null */
export function fromTaipeiInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(`${value}:00+08:00`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

/** 2027/1/8（五）11:30 */
export function formatTaipeiDateTime(iso: string | null): string {
  if (!iso) return '';
  const p = taipeiParts(new Date(iso));
  const weekday = WEEKDAYS[new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day))).getUTCDay()];
  const hour = p.hour === '24' ? '00' : p.hour;
  return `${Number(p.year)}/${Number(p.month)}/${Number(p.day)}（${weekday}）${hour}:${p.minute}`;
}

/** Google 地圖搜尋網址（沒填地圖連結時用地點文字） */
export function mapSearchUrl(venue: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venue)}`;
}

export function isHttpsUrl(value: string): boolean {
  return /^https:\/\/\S+$/.test(value.trim());
}
