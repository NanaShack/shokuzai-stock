// GAS の SpreadsheetApp などを Node 上で真似る最小限のモック。
// 「書式なしテキスト」(@) でないセルに日付風の文字列を書くと、本物と同じく日付型に化ける。
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

class Sheet {
  constructor(name) {
    this.name = name;
    this.maxRows = 1000;
    this.cells = new Map(); // "r,c" -> { v, fmt }
    this.frozen = 0;
  }
  key(r, c) { return r + ',' + c; }
  cell(r, c) { return this.cells.get(this.key(r, c)) || { v: '', fmt: '' }; }
  getMaxRows() { return this.maxRows; }
  insertRowsAfter(after, n) { this.maxRows += n; }
  getLastRow() {
    let last = 0;
    for (const [k, cell] of this.cells) if (cell.v !== '') last = Math.max(last, +k.split(',')[0]);
    return last;
  }
  getLastColumn() {
    let last = 0;
    for (const [k, cell] of this.cells) if (cell.v !== '') last = Math.max(last, +k.split(',')[1]);
    return last;
  }
  setFrozenRows(n) { this.frozen = n; }
  deleteRow(r) {
    const next = new Map();
    for (const [k, cell] of this.cells) {
      const [rr, cc] = k.split(',').map(Number);
      if (rr === r) continue;
      next.set(this.key(rr > r ? rr - 1 : rr, cc), cell);
    }
    this.cells = next;
  }
  getRange(r, c, nr = 1, nc = 1) {
    if (r < 1 || c < 1 || r + nr - 1 > this.maxRows) throw new Error('範囲の座標が無効です');
    return new Range(this, r, c, nr, nc);
  }
  // テスト用:表示値の2次元配列
  dump() {
    const lr = this.getLastRow(), lc = this.getLastColumn();
    if (!lr) return [];
    return this.getRange(1, 1, lr, lc).getDisplayValues();
  }
  rawCell(r, c) { return this.cell(r, c); }
}

function display(v) {
  if (v instanceof Date) return `${v.getFullYear()}/${v.getMonth() + 1}/${v.getDate()}`;
  if (v === true) return 'TRUE';
  if (v === false) return 'FALSE';
  return String(v);
}

class Range {
  constructor(sheet, r, c, nr, nc) { Object.assign(this, { sheet, r, c, nr, nc }); }
  each(fn) {
    for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) fn(this.r + i, this.c + j, i, j);
  }
  setNumberFormat(fmt) {
    this.each((r, c) => {
      const cell = this.sheet.cell(r, c);
      this.sheet.cells.set(this.sheet.key(r, c), { v: cell.v, fmt });
    });
    return this;
  }
  setValues(values) {
    if (values.length !== this.nr || values.some((row) => row.length !== this.nc)) throw new Error('サイズが一致しません');
    this.each((r, c, i, j) => {
      const cell = this.sheet.cell(r, c);
      let v = values[i][j];
      if (cell.fmt !== '@' && typeof v === 'string') {
        if (/^\d{4}-\d{2}-\d{2}$/.test(v)) v = new Date(v + 'T00:00:00');
        else if (v === 'TRUE') v = true;
        else if (v === 'FALSE') v = false;
      }
      this.sheet.cells.set(this.sheet.key(r, c), { v, fmt: cell.fmt });
    });
    return this;
  }
  getDisplayValues() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = [];
      for (let j = 0; j < this.nc; j++) row.push(display(this.sheet.cell(this.r + i, this.c + j).v));
      out.push(row);
    }
    return out;
  }
  setFontWeight() { return this; }
}

class Spreadsheet {
  constructor() { this.sheets = [new Sheet('シート1')]; this.tz = ''; }
  setSpreadsheetTimeZone(tz) { this.tz = tz; }
  getSheetByName(n) { return this.sheets.find((s) => s.name === n) || null; }
  insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; }
  getSheets() { return this.sheets.slice(); }
  deleteSheet(s) { this.sheets = this.sheets.filter((x) => x !== s); }
}

/** Code.gs を読み込んだ GAS 環境を作る。now を渡すと「今日」を固定できる。 */
export function createGas({ token = 'secret', now } = {}) {
  const ss = new Spreadsheet();
  const props = new Map(token ? [['TOKEN', token]] : []);
  const RealDate = Date;
  const context = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, flush: () => {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props.get(k) ?? null }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } })
    },
    Utilities: {
      formatDate: (d, tz, fmt) => {
        const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
        if (fmt !== 'yyyy-MM-dd') throw new Error('unsupported format');
        return p;
      }
    },
    Date: now ? class extends RealDate { constructor(...a) { super(...(a.length ? a : [now])); } } : RealDate,
    JSON, Object, Array, String, Math, Error
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(here, '..', 'gas', 'Code.gs'), 'utf8'), context);
  return {
    ss,
    props,
    setupSheets: () => context.setupSheets(),
    get: (params) => JSON.parse(context.doGet({ parameter: params }).text),
    post: (bodyText) => JSON.parse(context.doPost({ postData: { contents: bodyText } }).text)
  };
}
