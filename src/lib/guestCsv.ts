// 來賓 CSV 匯入的純函式：解碼 → 解析 → 驗證 → 匯入規劃（先預覽再匯入）
// 欄位：序號（有填＝覆寫該列）、姓名（必填）、單位、身分（例：貴賓／農民）、桌號、職稱、手機、葷素、攜伴人數、唱名、接駁、備註、名單狀態
import { normalizeMobile } from './phone';

/** 名單狀態：attend＝出席名單；out＝除名／不出席（不佔座位） */
export type ListStatus = 'attend' | 'out';

export interface GuestRow {
  /** CSV 原始列號（含標題列，從 1 起算），給使用者對照 Excel */
  line: number;
  /** 有填序號＝完全覆寫名單上這一列；null＝新增 */
  seqNo: number | null;
  name: string;
  org: string | null;
  tag: string | null;
  tableNo: number | null;
  title: string | null;
  mobile: string | null;
  diet: string | null;
  /** 攜伴人數（不含本人）；每人佔 1＋攜伴 個座位 */
  companions: number;
  rollCall: boolean;
  needsShuttle: boolean;
  note: string | null;
  /** null＝檔案沒寫（新增列＝出席名單；覆寫列＝維持原狀） */
  listStatus: ListStatus | null;
}

export interface GuestRowError {
  line: number;
  message: string;
}

export interface GuestParseResult {
  rows: GuestRow[];
  errors: GuestRowError[];
}

/** 名單上既有的一列（含除名）；覆寫時用來比對差異與重算座位 */
export interface ExistingGuest {
  name: string;
  org: string | null;
  seqNo?: number;
  isRemoved?: boolean;
  isMember?: boolean;
  /** 邀請回覆「不克出席」（沒除名，但列在「不出席」頁籤） */
  isDeclined?: boolean;
  /** 覆寫比對用：目前的欄位值 */
  current?: Omit<GuestRow, 'line' | 'seqNo' | 'listStatus'>;
}

export interface GuestUpdate {
  row: GuestRow;
  /** 例：「桌號 3→5」 */
  changes: string[];
}

export interface TableOccupancy {
  tableNo: number;
  capacity: number;
  /** 已用座位（含攜伴） */
  seated: number;
}

export interface TableOverflow {
  tableNo: number;
  capacity: number;
  total: number;
}

export interface GuestImportPlan {
  toInsert: GuestRow[];
  /** 有序號、而且內容有變的列 */
  toUpdate: GuestUpdate[];
  /** 有序號、內容完全一樣的列（不送出） */
  unchanged: GuestRow[];
  /** 有序號但是會員列（不能用 CSV 覆寫） */
  memberRows: GuestRow[];
  /** 序號不在名單上 */
  seqErrors: GuestRowError[];
  skipped: GuestRow[];
  newTables: number[];
  overflows: TableOverflow[];
}

export const MAX_NAME_LENGTH = 50;
export const MAX_ORG_LENGTH = 100;
export const MAX_TAG_LENGTH = 20;
export const MAX_IMPORT_ROWS = 1000;
export const MAX_COMPANIONS = 20;
const MAX_TITLE_LENGTH = 50;
const MAX_DIET_LENGTH = 10;
const MAX_NOTE_LENGTH = 500;

type Field = 'seqNo' | 'name' | 'org' | 'tag' | 'tableNo' | 'title' | 'mobile' | 'diet' | 'companions' | 'rollCall'
  | 'needsShuttle' | 'note' | 'listStatus';

const HEADER_ALIASES: Record<Field, string[]> = {
  seqNo: ['序號', '編號', 'seq', 'seq_no', '#'],
  name: ['姓名', 'name'],
  org: ['單位', '公司', '單位名稱', '任職單位', '服務單位', 'org', 'company'],
  tag: ['身分', '身份', '類別', 'tag'],
  tableNo: ['桌號', '桌次', '桌', 'table'],
  title: ['職稱', 'title'],
  mobile: ['手機', '聯絡手機', '電話', '聯絡電話', 'mobile', 'phone'],
  diet: ['葷素', '飲食', '素食', 'diet'],
  companions: ['攜伴人數', '攜伴', '同行人數', 'companions'],
  rollCall: ['唱名', '唱名資格', 'roll_call'],
  needsShuttle: ['接駁', '需接駁', '需要接駁', '交通接駁', 'shuttle'],
  note: ['備註', '說明', 'note'],
  listStatus: ['名單狀態', '出席狀態', 'status'],
};

const ATTEND_VALUES = new Set(['出席名單', '出席']);
const OUT_VALUES = new Set(['除名', '已除名', '不出席', '不克出席']);

const YES_VALUES = new Set(['是', 'y', 'yes', 'v', '✓', '✔', '1', 'o', 'true', '要']);
const NO_VALUES = new Set(['', '否', 'n', 'no', '0', 'x', 'false', '不要']);

const TABLE_NO_PATTERN = /^第?\s*(\d{1,3})\s*桌?$/;

/** Excel 的 CSV 可能是 UTF-8（含 BOM）或 Big5（繁中 Windows 預設「CSV（逗號分隔）」） */
export function decodeCsvBytes(bytes: Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('big5').decode(bytes);
  }
  return text.startsWith('﻿') ? text.slice(1) : text;
}

/** 第一列的 Tab 比逗號多＝Excel「文字檔（Tab 字元分隔）」 */
function detectDelimiter(text: string): ',' | '\t' {
  const firstLine = text.split(/\r|\n/, 1)[0];
  const count = (ch: string) => firstLine.split(ch).length - 1;
  return count('\t') > count(',') ? '\t' : ',';
}

/** RFC 4180：引號內可含分隔字元、換行，"" 代表一個引號；分隔字元自動判斷（逗號或 Tab） */
export function parseCsv(text: string): string[][] {
  const delimiter = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') { inQuotes = false; }
      else { field += ch; }
      continue;
    }
    if (ch === '"') { inQuotes = true; }
    else if (ch === delimiter) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      rows.push([...row, field]);
      row = []; field = '';
    } else { field += ch; }
  }
  if (field !== '' || row.length > 0) rows.push([...row, field]);
  return unwrapQuotedTabRows(rows);
}

/** Excel 把 Tab 分隔的文字貼在 A 欄再存 CSV：每列只有一格、整列用引號包住；拆回多欄 */
function unwrapQuotedTabRows(rows: string[][]): string[][] {
  const isWrapped = rows.length > 0 && rows.every((r) => r.length === 1) && rows[0][0].includes('\t');
  return isWrapped ? rows.map((r) => r[0].split('\t')) : rows;
}

const guestKey = (name: string, org: string | null): string => `${name}\u0000${org ?? ''}`;

/** 匯出時為了防 Excel 公式注入會在 = + - @ 前加 '，匯入時拿掉 */
function stripFormulaGuard(value: string): string {
  return /^'[=+\-@]/.test(value) ? value.slice(1) : value;
}

function mapHeader(header: string[]): Partial<Record<Field, number>> {
  const normalized = header.map((h) => h.trim().toLowerCase());
  const mapping: Partial<Record<Field, number>> = {};
  for (const field of Object.keys(HEADER_ALIASES) as Field[]) {
    const index = normalized.findIndex((h) => HEADER_ALIASES[field].includes(h));
    if (index >= 0) mapping[field] = index;
  }
  return mapping;
}

function parseTableNo(raw: string): number | null | 'invalid' {
  if (raw === '') return null;
  const match = TABLE_NO_PATTERN.exec(raw);
  if (!match) return 'invalid';
  const value = Number(match[1]);
  return value > 0 ? value : 'invalid';
}

function parseCompanions(raw: string): number | 'invalid' {
  if (raw === '') return 0;
  if (!/^\d{1,2}$/.test(raw)) return 'invalid';
  const value = Number(raw);
  return value <= MAX_COMPANIONS ? value : 'invalid';
}

function parseRollCall(raw: string): boolean | 'invalid' {
  const value = raw.toLowerCase();
  if (YES_VALUES.has(value)) return true;
  if (NO_VALUES.has(value)) return false;
  return 'invalid';
}

function parseListStatus(raw: string): ListStatus | null | 'invalid' {
  if (raw === '') return null;
  if (ATTEND_VALUES.has(raw)) return 'attend';
  if (OUT_VALUES.has(raw)) return 'out';
  return 'invalid';
}

function validateRow(cells: string[], mapping: Partial<Record<Field, number>>, line: number):
  GuestRow | GuestRowError {
  const cell = (field: Field): string =>
    mapping[field] === undefined ? '' : stripFormulaGuard((cells[mapping[field] as number] ?? '').trim());
  const name = cell('name');
  const org = cell('org');
  const tag = cell('tag');
  const title = cell('title');
  const diet = cell('diet');
  const rawTable = cell('tableNo');
  const rawMobile = cell('mobile');
  const rawCompanions = cell('companions');
  const rawRollCall = cell('rollCall');
  const rawShuttle = cell('needsShuttle');
  const rawSeq = cell('seqNo').replace(/^#/, '');
  const note = cell('note');
  const rawStatus = cell('listStatus');

  if (name === '') return { line, message: '姓名空白' };
  if (name.length > MAX_NAME_LENGTH) return { line, message: `姓名超過 ${MAX_NAME_LENGTH} 字` };
  if (org.length > MAX_ORG_LENGTH) return { line, message: `單位超過 ${MAX_ORG_LENGTH} 字` };
  if (tag.length > MAX_TAG_LENGTH) return { line, message: `身分超過 ${MAX_TAG_LENGTH} 字` };
  if (title.length > MAX_TITLE_LENGTH) return { line, message: `職稱超過 ${MAX_TITLE_LENGTH} 字` };
  if (diet.length > MAX_DIET_LENGTH) return { line, message: `葷素超過 ${MAX_DIET_LENGTH} 字` };
  const tableNo = parseTableNo(rawTable);
  if (tableNo === 'invalid') return { line, message: `桌號「${rawTable}」不是正整數` };
  const companions = parseCompanions(rawCompanions);
  if (companions === 'invalid') return { line, message: `攜伴人數「${rawCompanions}」必須是 0～${MAX_COMPANIONS} 的整數` };
  const rollCall = parseRollCall(rawRollCall);
  if (rollCall === 'invalid') return { line, message: `唱名「${rawRollCall}」請填「是」或留白` };
  const needsShuttle = parseRollCall(rawShuttle);
  if (needsShuttle === 'invalid') return { line, message: `接駁「${rawShuttle}」請填「是」或留白` };
  const mobile = normalizeMobile(rawMobile);
  if (mobile === 'invalid') return { line, message: `手機「${rawMobile}」格式不正確` };
  if (note.length > MAX_NOTE_LENGTH) return { line, message: `備註超過 ${MAX_NOTE_LENGTH} 字` };
  if (rawSeq !== '' && !/^[1-9]\d{0,5}$/.test(rawSeq)) return { line, message: `序號「${rawSeq}」必須是正整數，新增的人請留空` };
  const listStatus = parseListStatus(rawStatus);
  if (listStatus === 'invalid') return { line, message: `名單狀態「${rawStatus}」請填「出席名單」「除名」或「不出席」，或留白` };

  return {
    line, seqNo: rawSeq === '' ? null : Number(rawSeq), name, org: org || null, tag: tag || null, tableNo,
    title: title || null, mobile, diet: diet || null, companions, rollCall, needsShuttle, note: note || null, listStatus,
  };
}

export function parseGuestCsv(text: string): GuestParseResult {
  const [header = [], ...body] = parseCsv(text);
  const mapping = mapHeader(header);
  if (mapping.name === undefined) {
    return { rows: [], errors: [{ line: 1, message: '找不到「姓名」欄，第一列必須是欄位名稱' }] };
  }

  const rows: GuestRow[] = [];
  const errors: GuestRowError[] = [];
  const seen = new Map<string, number>();

  body.forEach((cells, index) => {
    const line = index + 2;
    if (cells.every((c) => c.trim() === '')) return;
    if (rows.length + errors.length >= MAX_IMPORT_ROWS) {
      if (errors.at(-1)?.message.startsWith('超過')) return;
      errors.push({ line, message: `超過 ${MAX_IMPORT_ROWS} 筆上限，請分批匯入` });
      return;
    }
    const result = validateRow(cells, mapping, line);
    if ('message' in result) { errors.push(result); return; }
    const key = result.seqNo !== null ? `#${result.seqNo}` : guestKey(result.name, result.org);
    const firstLine = seen.get(key);
    if (firstLine !== undefined) {
      errors.push({ line, message: result.seqNo !== null
        ? `序號 ${result.seqNo} 與第 ${firstLine} 列重複` : `與第 ${firstLine} 列重複（同姓名＋單位）` });
      return;
    }
    seen.set(key, line);
    rows.push(result);
  });

  return { rows, errors };
}

const FIELD_LABELS: [keyof Omit<GuestRow, 'line' | 'seqNo' | 'listStatus'>, string][] = [
  ['name', '姓名'], ['org', '單位'], ['tag', '身分'], ['title', '職稱'], ['mobile', '手機'], ['diet', '葷素'],
  ['companions', '攜伴'], ['rollCall', '唱名'], ['needsShuttle', '接駁'], ['tableNo', '桌號'], ['note', '備註'],
];

const showValue = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return '（空白）';
  if (typeof value === 'boolean') return value ? '是' : '否';
  return String(value);
};

const STATUS_LABEL: Record<ListStatus, string> = { attend: '出席名單', out: '不出席' };

const statusOf = (guest: ExistingGuest): ListStatus => (guest.isRemoved || guest.isDeclined ? 'out' : 'attend');

/** 覆寫後是否除名：out 對已在「不出席」的人不動；attend＝恢復；沒寫＝維持 */
function isRemovedAfter(row: GuestRow, target: ExistingGuest): boolean {
  if (row.listStatus === 'attend') return false;
  if (row.listStatus === 'out') return statusOf(target) === 'out' ? !!target.isRemoved : true;
  return !!target.isRemoved;
}

function diffRow(row: GuestRow, target: ExistingGuest, current: Omit<GuestRow, 'line' | 'seqNo' | 'listStatus'>): string[] {
  const changes = FIELD_LABELS.flatMap(([field, label]) => {
    const before = current[field] ?? null;
    const after = row[field] ?? null;
    return before === after ? [] : [`${label} ${showValue(before)}→${showValue(after)}`];
  });
  const before = statusOf(target);
  return row.listStatus !== null && row.listStatus !== before
    ? [...changes, `名單狀態 ${STATUS_LABEL[before]}→${STATUS_LABEL[row.listStatus]}`]
    : changes;
}

const seatsOfRow = (r: { companions: number }): number => 1 + r.companions;

/**
 * 比對現有名單與桌次，算出要新增、要覆寫、不變、略過的列，以及要新建的桌、會爆桌的桌。
 * existing 要傳整份名單（含除名）；覆寫列先扣掉舊座位、再加上新座位（DB 守衛是最後防線）。
 */
export function planGuestImport(
  rows: GuestRow[],
  existing: ExistingGuest[],
  tables: TableOccupancy[],
  defaultCapacity: number,
): GuestImportPlan {
  const bySeq = new Map(existing.filter((g) => g.seqNo !== undefined).map((g) => [g.seqNo as number, g]));
  const existingKeys = new Set(existing.filter((g) => !g.isRemoved).map((g) => guestKey(g.name, g.org)));
  const plan: GuestImportPlan = {
    toInsert: [], toUpdate: [], unchanged: [], memberRows: [], seqErrors: [], skipped: [], newTables: [], overflows: [],
  };
  const delta = new Map<number, number>();
  const addSeats = (tableNo: number | null | undefined, seats: number) => {
    if (tableNo !== null && tableNo !== undefined) delta.set(tableNo, (delta.get(tableNo) ?? 0) + seats);
  };

  for (const r of rows) {
    if (r.seqNo === null) {
      if (existingKeys.has(guestKey(r.name, r.org))) { plan.skipped.push(r); continue; }
      plan.toInsert.push(r);
      if (r.listStatus !== 'out') addSeats(r.tableNo, seatsOfRow(r));
      continue;
    }
    const target = bySeq.get(r.seqNo);
    if (!target) { plan.seqErrors.push({ line: r.line, message: `序號 ${r.seqNo} 不在本活動名單上（要新增請把序號留空）` }); continue; }
    if (target.isMember) { plan.memberRows.push(r); continue; }
    const changes = target.current ? diffRow(r, target, target.current) : ['（整列覆寫）'];
    if (changes.length === 0) { plan.unchanged.push(r); continue; }
    plan.toUpdate.push({ row: r, changes });
    if (!target.isRemoved && target.current) addSeats(target.current.tableNo, -seatsOfRow(target.current));
    if (target.current && !isRemovedAfter(r, target)) addSeats(r.tableNo, seatsOfRow(r));
  }

  const tableByNo = new Map(tables.map((t) => [t.tableNo, t]));
  const touched = [...delta.keys()].sort((a, b) => a - b);
  plan.newTables = touched.filter((no) => !tableByNo.has(no) && (delta.get(no) ?? 0) > 0);
  plan.overflows = touched.flatMap((no) => {
    const table = tableByNo.get(no);
    const capacity = table?.capacity ?? defaultCapacity;
    const total = (table?.seated ?? 0) + (delta.get(no) ?? 0);
    return (delta.get(no) ?? 0) > 0 && total > capacity ? [{ tableNo: no, capacity, total }] : [];
  });
  return plan;
}
