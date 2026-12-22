import { describe, expect, test } from 'vitest';
import { decodeCsvBytes, parseCsv, parseGuestCsv, planGuestImport } from './guestCsv';
import type { GuestRow } from './guestCsv';

const EXTRA = {
  title: null, mobile: null, diet: null, companions: 0, rollCall: false, needsShuttle: false, note: null, listStatus: null,
};
const row = (name: string, overrides: Partial<GuestRow> = {}): GuestRow => ({
  line: 2, seqNo: null, name, org: null, tag: null, tableNo: null, ...EXTRA, ...overrides,
});

describe('decodeCsvBytes', () => {
  test('decodes UTF-8 and strips the BOM that Excel writes', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('姓名\n王小明')]);
    expect(decodeCsvBytes(bytes)).toBe('姓名\n王小明');
  });

  test('falls back to Big5 for CSV saved by Traditional Chinese Excel', () => {
    // 「姓名」的 Big5 編碼
    const big5 = new Uint8Array([0xa9, 0x6d, 0xa6, 0x57]);
    expect(decodeCsvBytes(big5)).toBe('姓名');
  });
});

describe('parseCsv', () => {
  test('splits CRLF lines and commas', () => {
    expect(parseCsv('a,b\r\nc,d\r\n')).toEqual([['a', 'b'], ['c', 'd']]);
  });

  test('reads tab-separated files (Excel「文字檔（Tab 字元分隔）」saved as .csv)', () => {
    expect(parseCsv('姓名\t單位\r\n王小明\t米屋,智農\r\n')).toEqual([['姓名', '單位'], ['王小明', '米屋,智農']]);
  });

  test('unwraps rows that Excel saved as one quoted cell holding tab-separated text', () => {
    expect(parseCsv('"姓名\t單位"\r\n"王小明\t米屋"\r\n"\t"\r\n')).toEqual([['姓名', '單位'], ['王小明', '米屋'], ['', '']]);
  });

  test('keeps commas, quotes and newlines inside quoted fields', () => {
    expect(parseCsv('"台南,後壁","他說""好""","第一行\n第二行"')).toEqual([
      ['台南,後壁', '他說"好"', '第一行\n第二行'],
    ]);
  });
});

describe('parseGuestCsv', () => {
  test('maps the four columns by header name in any order', () => {
    const result = parseGuestCsv('桌號,身分,單位,姓名\n3,貴賓,米屋智農,王小明\n,農民,後壁,陳大華');

    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([
      { line: 2, seqNo: null, name: '王小明', org: '米屋智農', tag: '貴賓', tableNo: 3, ...EXTRA },
      { line: 3, seqNo: null, name: '陳大華', org: '後壁', tag: '農民', tableNo: null, ...EXTRA },
    ]);
  });

  test('accepts header aliases and table numbers written as 第3桌', () => {
    const result = parseGuestCsv('姓名,公司,身份,桌次\n王小明,米屋,貴賓,第 12 桌');
    expect(result.rows[0]).toMatchObject({ org: '米屋', tag: '貴賓', tableNo: 12 });
  });

  test('only 姓名 is required; other columns may be absent', () => {
    const result = parseGuestCsv('姓名\n王小明');
    expect(result.rows).toEqual([{ line: 2, seqNo: null, name: '王小明', org: null, tag: null, tableNo: null, ...EXTRA }]);
  });

  test('reports a missing 姓名 header', () => {
    const result = parseGuestCsv('名字,單位\n王小明,米屋');
    expect(result.rows).toEqual([]);
    expect(result.errors).toEqual([{ line: 1, message: '找不到「姓名」欄，第一列必須是欄位名稱' }]);
  });

  test('skips blank lines and trims whitespace', () => {
    const result = parseGuestCsv('姓名,單位\n  王小明  , 米屋 \n,\n\n');
    expect(result.rows).toEqual([{ line: 2, seqNo: null, name: '王小明', org: '米屋', tag: null, tableNo: null, ...EXTRA }]);
  });

  test('reports rows with an empty name, a bad table number or an over-long tag', () => {
    const result = parseGuestCsv('姓名,單位,身分,桌號\n,米屋,貴賓,1\n王小明,,,A\n李四,,這是一個超過二十個字的身分標籤文字內容很長,');
    expect(result.rows).toEqual([]);
    expect(result.errors).toEqual([
      { line: 2, message: '姓名空白' },
      { line: 3, message: '桌號「A」不是正整數' },
      { line: 4, message: '身分超過 20 字' },
    ]);
  });

  test('reports duplicate name + 單位 inside the same file', () => {
    const result = parseGuestCsv('姓名,單位\n王小明,米屋\n王小明,米屋\n王小明,後壁');
    expect(result.rows.map((r) => r.line)).toEqual([2, 4]);
    expect(result.errors).toEqual([{ line: 3, message: '與第 2 列重複（同姓名＋單位）' }]);
  });
});

describe('parseGuestCsv detail columns', () => {
  test('reads 職稱、手機、葷素、攜伴人數、唱名 with aliases', () => {
    const result = parseGuestCsv([
      '姓名,任職單位,職稱,聯絡手機,葷素,攜伴人數,唱名,桌號',
      '王董,米屋智農,董事長,912345678,素,2,是,1',
      '陳大華,二林鎮,,,葷,,,2',
    ].join('\n'));
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({
      org: '米屋智農', title: '董事長', mobile: '0912345678', diet: '素', companions: 2, rollCall: true, tableNo: 1,
    });
    expect(result.rows[1]).toMatchObject({ diet: '葷', companions: 0, rollCall: false });
  });

  test('accepts V／Y／✓／1 as 唱名 and blank／否 as no', () => {
    const result = parseGuestCsv('姓名,唱名\n甲,V\n乙,Y\n丙,✓\n丁,1\n戊,否\n己,');
    expect(result.rows.map((r) => r.rollCall)).toEqual([true, true, true, true, false, false]);
  });

  test('reports bad 攜伴人數, 唱名 and 手機 values', () => {
    const result = parseGuestCsv('姓名,攜伴人數,唱名,手機\n甲,兩位,,\n乙,21,,\n丙,,也許,\n丁,,,abc');
    expect(result.errors).toEqual([
      { line: 2, message: '攜伴人數「兩位」必須是 0～20 的整數' },
      { line: 3, message: '攜伴人數「21」必須是 0～20 的整數' },
      { line: 4, message: '唱名「也許」請填「是」或留白' },
      { line: 5, message: '手機「abc」格式不正確' },
    ]);
  });
});

describe('planGuestImport', () => {
  test('skips guests already on the roster (same name + 單位)', () => {
    const plan = planGuestImport(
      [row('王小明', { org: '米屋' }), row('陳大華', { line: 3 })],
      [{ name: '王小明', org: '米屋' }],
      [], 10,
    );
    expect(plan.toInsert.map((r) => r.name)).toEqual(['陳大華']);
    expect(plan.skipped.map((r) => r.name)).toEqual(['王小明']);
  });

  test('lists table numbers that must be created, sorted', () => {
    const plan = planGuestImport(
      [row('a', { tableNo: 5 }), row('b', { tableNo: 2 }), row('c', { tableNo: 5 }), row('d', { tableNo: 1 })],
      [], [{ tableNo: 1, capacity: 10, seated: 0 }], 10,
    );
    expect(plan.newTables).toEqual([2, 5]);
  });

  test('flags tables whose seated + imported count exceeds capacity', () => {
    const rows = [row('a', { tableNo: 1 }), row('b', { tableNo: 1 }), row('c', { tableNo: 2 }), row('d', { tableNo: 2 })];
    const plan = planGuestImport(rows, [], [{ tableNo: 1, capacity: 3, seated: 2 }], 1);
    expect(plan.overflows).toEqual([
      { tableNo: 1, capacity: 3, total: 4 },
      { tableNo: 2, capacity: 1, total: 2 },
    ]);
  });

  test('counts companions as seats', () => {
    const plan = planGuestImport(
      [row('王董', { tableNo: 1, companions: 2 }), row('李總', { tableNo: 1, companions: 1 })],
      [], [{ tableNo: 1, capacity: 5, seated: 1 }], 10,
    );
    expect(plan.overflows).toEqual([{ tableNo: 1, capacity: 5, total: 6 }]);
  });

  test('does not count skipped guests toward capacity', () => {
    const plan = planGuestImport(
      [row('王小明', { tableNo: 1 })],
      [{ name: '王小明', org: null }],
      [{ tableNo: 1, capacity: 1, seated: 1 }], 10,
    );
    expect(plan.overflows).toEqual([]);
    expect(plan.newTables).toEqual([]);
  });
});

describe('序號覆寫、接駁、備註', () => {
  const current = { name: '王董', org: '米屋', tag: '貴賓', title: '董事長', mobile: '0912345678', diet: '葷',
    companions: 1, rollCall: true, needsShuttle: false, tableNo: 1, note: null };

  test('reads 序號、接駁、備註 and strips the export formula guard', () => {
    const { rows, errors } = parseGuestCsv("序號,姓名,接駁,備註,手機\n#12,王董,是,'=坐輪椅,'+886912345678\n,陳大華,,高鐵站接,\n");
    expect(errors).toEqual([]);
    expect(rows.map((r) => [r.seqNo, r.needsShuttle, r.note])).toEqual([[12, true, '=坐輪椅'], [null, false, '高鐵站接']]);
  });

  test('rejects bad and duplicate 序號 but allows same name with different 序號', () => {
    const { rows, errors } = parseGuestCsv('序號,姓名\nabc,甲\n3,乙\n3,丙\n4,乙\n');
    expect(errors.map((e) => e.line)).toEqual([2, 4]);
    expect(rows.map((r) => r.seqNo)).toEqual([3, 4]);
  });

  test('classifies overwrite rows: changed (with diffs), unchanged, member, unknown 序號', () => {
    const plan = planGuestImport(
      [row('王董', { seqNo: 1, org: '米屋', tag: '貴賓', title: null, mobile: '0912345678', diet: '素', companions: 1,
          rollCall: true, tableNo: 1, needsShuttle: true }),
       row('李總', { seqNo: 2, line: 3 }), row('會員甲', { seqNo: 3, line: 4 }), row('誰', { seqNo: 9, line: 5 })],
      [{ name: '王董', org: '米屋', seqNo: 1, current },
       { name: '李總', org: null, seqNo: 2, current: { ...current, name: '李總', org: null, tag: null, title: null,
         mobile: null, diet: null, companions: 0, rollCall: false, tableNo: null } },
       { name: '會員甲', org: null, seqNo: 3, isMember: true }],
      [{ tableNo: 1, capacity: 10, seated: 2 }], 10,
    );
    expect(plan.toUpdate.map((u) => u.changes)).toEqual([['職稱 董事長→（空白）', '葷素 葷→素', '接駁 否→是']]);
    expect(plan.unchanged.map((r) => r.name)).toEqual(['李總']);
    expect(plan.memberRows.map((r) => r.name)).toEqual(['會員甲']);
    expect(plan.seqErrors).toEqual([{ line: 5, message: '序號 9 不在本活動名單上（要新增請把序號留空）' }]);
  });

  test('moving overwritten guests frees their old seats (swap between two full tables is fine)', () => {
    const at = (tableNo: number) => ({ ...current, companions: 1, tableNo });
    const plan = planGuestImport(
      [row('王董', { seqNo: 1, companions: 1, tableNo: 2 }), row('李總', { seqNo: 2, line: 3, companions: 1, tableNo: 1 })],
      [{ name: '王董', org: null, seqNo: 1, current: { ...at(1), name: '王董', org: null } },
       { name: '李總', org: null, seqNo: 2, current: { ...at(2), name: '李總', org: null } }],
      [{ tableNo: 1, capacity: 2, seated: 2 }, { tableNo: 2, capacity: 2, seated: 2 }], 10,
    );
    expect(plan.overflows).toEqual([]);
    expect(plan.toUpdate).toHaveLength(2);
  });
});

describe('名單狀態（L38）', () => {
  const current = { name: '王董', org: null, tag: null, title: null, mobile: null, diet: null,
    companions: 1, rollCall: false, needsShuttle: false, tableNo: 1, note: null };

  test('reads 名單狀態 values from the export and from staff spreadsheets; blank means no status', () => {
    const { rows, errors } = parseGuestCsv('姓名,名單狀態\n甲,出席名單\n乙,除名\n丙,已除名\n丁,不出席\n戊,\n己,出席\n');
    expect(errors).toEqual([]);
    expect(rows.map((r) => r.listStatus)).toEqual(['attend', 'out', 'out', 'out', null, 'attend']);
  });

  test('rejects unknown 名單狀態 with the row number', () => {
    const { errors } = parseGuestCsv('姓名,名單狀態\n甲,請假\n');
    expect(errors).toEqual([{ line: 2, message: '名單狀態「請假」請填「出席名單」「除名」或「不出席」，或留白' }]);
  });

  test('parses the tab-separated sample from 米屋 with 名單狀態', () => {
    const text = '序號\t姓名\t任職單位\t身分\t聯絡手機\t接駁\t名單狀態\r\n'
      + '\t陳靜婷\tHOLA\t貴賓\t928273575\t否\t除名\r\n\t粘緯豐\t尚禾\t貴賓\t935819209\t否\t出席名單\r\n\t\t\t\t\t\t\r\n';
    const { rows, errors } = parseGuestCsv(text);
    expect(errors).toEqual([]);
    expect(rows.map((r) => [r.name, r.mobile, r.listStatus])).toEqual([
      ['陳靜婷', '0928273575', 'out'], ['粘緯豐', '0935819209', 'attend'],
    ]);
  });

  test('new rows marked 除名 are inserted but take no seats', () => {
    const plan = planGuestImport(
      [row('甲', { tableNo: 1, listStatus: 'out' }), row('乙', { line: 3, tableNo: 1, listStatus: 'attend' })],
      [], [{ tableNo: 1, capacity: 1, seated: 0 }], 10,
    );
    expect(plan.toInsert.map((r) => r.name)).toEqual(['甲', '乙']);
    expect(plan.overflows).toEqual([]);
  });

  test('overwrite rows show the status change and free or take seats', () => {
    const plan = planGuestImport(
      [row('王董', { seqNo: 1, companions: 1, tableNo: 1, listStatus: 'out' }),
       row('李總', { seqNo: 2, line: 3, companions: 1, tableNo: 1, listStatus: 'attend' })],
      [{ name: '王董', org: null, seqNo: 1, current },
       { name: '李總', org: null, seqNo: 2, isRemoved: true, current: { ...current, name: '李總' } }],
      [{ tableNo: 1, capacity: 2, seated: 2 }], 10,
    );
    expect(plan.toUpdate.map((u) => u.changes)).toEqual([['名單狀態 出席名單→不出席'], ['名單狀態 不出席→出席名單']]);
    expect(plan.overflows).toEqual([]);
  });

  test('round trip: 不出席 on a guest who declined, and blank status, change nothing', () => {
    const plan = planGuestImport(
      [row('王董', { seqNo: 1, companions: 1, tableNo: 1, listStatus: 'out' }),
       row('李總', { seqNo: 2, line: 3, companions: 1, tableNo: 1, listStatus: null })],
      [{ name: '王董', org: null, seqNo: 1, isDeclined: true, current },
       { name: '李總', org: null, seqNo: 2, isRemoved: true, current: { ...current, name: '李總' } }],
      [{ tableNo: 1, capacity: 2, seated: 2 }], 10,
    );
    expect(plan.unchanged.map((r) => r.name)).toEqual(['王董', '李總']);
  });

  test('restoring a removed guest onto a full table is flagged', () => {
    const plan = planGuestImport(
      [row('李總', { seqNo: 2, companions: 1, tableNo: 1, listStatus: 'attend' })],
      [{ name: '李總', org: null, seqNo: 2, isRemoved: true, current: { ...current, name: '李總' } }],
      [{ tableNo: 1, capacity: 2, seated: 2 }], 10,
    );
    expect(plan.overflows).toEqual([{ tableNo: 1, capacity: 2, total: 4 }]);
  });
});
