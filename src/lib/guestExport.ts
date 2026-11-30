// 名單匯出 CSV：欄位與「CSV 匯入來賓」相同（含序號），改完可以直接匯回覆寫。
// Excel 相容：UTF-8 BOM、CRLF、含逗號／引號／換行的儲存格加引號、= + - @ 開頭加 ' 防公式注入。
import { attendeeName } from './attendee';
import { formatTaipeiDateTime } from './invitation';
import { RSVP_LABELS, RSVP_PENDING_LABEL } from './attendeeSearch';
import type { Attendee } from './types';

/** 前 12 欄＝匯入欄位；後面是只供參考的系統欄位，匯入時會忽略 */
export const EXPORT_HEADER = [
  '序號', '姓名', '任職單位', '身分', '職稱', '聯絡手機', '葷素', '攜伴人數', '唱名', '接駁', '桌號', '備註',
  '名單狀態', '邀請回覆', '貴賓留言', '報到時間',
] as const;

export function isAbsent(attendee: Attendee): boolean {
  return !!attendee.removed_at || attendee.rsvp_status === 'declined';
}

function escapeCell(value: string): string {
  const guarded = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

const yes = (flag: boolean | undefined): string => (flag ? '是' : '');

export function attendeeExportRow(a: Attendee): string[] {
  const identity = a.identities;
  return [
    String(a.seq_no),
    attendeeName(a),
    a.guest_org ?? identity?.legal_entities?.name ?? '',
    a.guest_tag ?? '',
    a.guest_title ?? identity?.title ?? '',
    a.guest_mobile ?? identity?.persons.mobile ?? '',
    a.diet ?? '',
    String(a.companions ?? 0),
    yes(a.roll_call),
    yes(a.needs_shuttle),
    a.table_no === null ? '' : String(a.table_no),
    a.note ?? '',
    a.removed_at ? '已除名' : a.rsvp_status === 'declined' ? '不出席' : '出席名單',
    a.rsvp_status ? RSVP_LABELS[a.rsvp_status] : RSVP_PENDING_LABEL,
    a.rsvp_note ?? '',
    a.checked_in_at ? formatTaipeiDateTime(a.checked_in_at) : '',
  ];
}

export function buildGuestCsv(attendees: Attendee[]): string {
  const rows = [...attendees].sort((x, y) => x.seq_no - y.seq_no).map(attendeeExportRow);
  return `﻿${[[...EXPORT_HEADER], ...rows].map((r) => r.map(escapeCell).join(',')).join('\r\n')}\r\n`;
}

/** 檔名：活動名稱-名單-20261130.csv（台灣日期，去掉檔名不能用的字元） */
export function exportFileName(eventName: string, now: Date = new Date()): string {
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(now).replace(/-/g, '');
  return `${eventName.replace(/[\\/:*?"<>|]/g, '_')}-名單-${date}.csv`;
}
