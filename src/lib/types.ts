import type { Role } from './roles';

export interface Organization {
  id: string;
  slug: string;
  name: string;
  logo_url: string | null;
  theme: Record<string, unknown>;
  created_at: string;
}

export interface OrgUser {
  org_id: string;
  user_id: string;
  role: Role;
  status: 'invited' | 'active' | 'disabled';
  email: string | null;
  created_at: string;
}

export interface Person {
  id: string;
  org_id: string;
  name: string;
  mobile: string | null;
  email: string | null;
  note: string | null;
  /** 單位（農民的鄉鎮、貴賓的服務單位） */
  affiliation: string | null;
  created_at: string;
}

export interface Invitation {
  id: string;
  org_id: string;
  email: string;
  role: Role;
  token: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expires_at: string;
  created_at: string;
}

export type IdentityKind =
  | 'individual_member'
  | 'group_rep'
  | 'honorary'
  | 'permanent'
  | 'guest'
  | 'staff';

export type MembershipStatus =
  | 'applying'
  | 'active'
  | 'renewal_due'
  | 'honorary'
  | 'permanent'
  | 'withdrawn'
  | 'expelled'
  | 'hidden';

export interface Membership {
  id: string;
  identity_id: string;
  member_no: string;
  member_type: 'individual' | 'group';
  status: MembershipStatus;
  joined_at: string | null;
}

export interface IdentityWithDetails {
  id: string;
  kind: IdentityKind;
  title: string | null;
  legal_entities: { name: string } | null;
  memberships: Membership[];
}

/** 成員清單用：一個自然人聚合其所有身分與會籍（AC-5 雙身分聚合） */
export interface PersonWithDetails extends Person {
  identities: IdentityWithDetails[];
}

export type EventKind = 'assembly' | 'meeting' | 'banquet' | 'other';
export type EventStatus = 'draft' | 'open' | 'closed';

export interface OrgEvent {
  id: string;
  org_id: string;
  name: string;
  kind: EventKind;
  starts_at: string | null;
  venue: string | null;
  status: EventStatus;
  note: string | null;
  created_at: string;
}

export type AttendeeCategory = 'member' | 'guest' | 'walkin';

/** 出席名單列（巢狀帶出身分→自然人/法人/會籍，供報到卡按 person 聚合） */
export type RsvpStatus = 'attending' | 'declined';

export interface Attendee {
  id: string;
  event_id: string;
  seq_no: number;
  identity_id: string | null;
  guest_name: string | null;
  guest_org: string | null;
  /** 來賓身分標籤（例：貴賓／農民；CSV 匯入的「身分」欄） */
  guest_tag: string | null;
  /** 依人員分類從會員庫匯入的來賓，連回成員 */
  person_id?: string | null;
  /** L24 來賓詳細欄位（舊資料或測試假資料可能缺，讀取時以預設值處理） */
  guest_title?: string | null;
  guest_mobile?: string | null;
  diet?: string | null;
  /** 攜伴人數（不含本人）；佔座位＝1＋攜伴 */
  companions?: number;
  roll_call?: boolean;
  /** L28 邀請卡：專屬連結 token、回覆狀態（null＝尚未回覆） */
  invite_token?: string;
  rsvp_status?: RsvpStatus | null;
  rsvp_at?: string | null;
  rsvp_note?: string | null;
  /** L29 已唱名時間（多台裝置同步） */
  called_at?: string | null;
  /** L30 需接駁、工作人員備註 */
  needs_shuttle?: boolean;
  note?: string | null;
  /** L31 LINE Login：LIFF 取得的 LINE 身分（未經伺服器驗證，只供對照） */
  line_user_id?: string | null;
  line_display_name?: string | null;
  line_is_friend?: boolean | null;
  category: AttendeeCategory;
  table_no: number | null;
  source: 'import' | 'manual' | 'walkin';
  checked_in_at: string | null;
  removed_at: string | null;
  identities: {
    id: string;
    kind: IdentityKind;
    title: string | null;
    /** affiliation：成員單位（名單編輯時帶入；只有活動頁的查詢會取） */
    persons: { id: string; name: string; mobile: string | null; affiliation?: string | null };
    legal_entities: { name: string } | null;
    memberships: { id: string; member_no: string; status: MembershipStatus }[];
  } | null;
}

export interface SettingsCatalogItem {
  key: string;
  category: string;
  label: string;
  description: string | null;
  value_type: 'text' | 'number' | 'boolean' | 'json';
  default_value: unknown;
  sort: number;
}

export interface OrgSetting {
  org_id: string;
  key: string;
  value: unknown;
  updated_at: string;
}

export interface AuditEntry {
  id: number;
  org_id: string | null;
  actor: string | null;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  tbl: string;
  row_id: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  at: string;
}
