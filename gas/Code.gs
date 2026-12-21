/**
 * 食材ストック API(Google Apps Script)
 *
 * スプレッドシートに紐づけたスクリプトとして貼り付け、Webアプリとして公開する。
 *   実行するユーザー: 自分 / アクセスできるユーザー: 全員
 * 合言葉はスクリプトプロパティ TOKEN に保存する(このファイルには書かない)。
 *
 * 読み込み: GET  ?token=合言葉           → 全シートをまとめて返す
 * 書き込み: POST (text/plain) {"token":"…","ops":[…]}
 *   op: append(行を追加) / update(キーが一致する行を部分更新) /
 *       upsert(あれば更新・なければ追加) / delete(目安期限のみ・行を削除)
 */

var TZ = 'Asia/Tokyo';

var SHEETS = {
  '在庫': ['id', '状態', '名前', '数え方', '数量', '期限', '期限の種類', '置き場所', '買った日', '登録した日', '店', 'レシート表記', 'バーコード', '登録元', '更新日時'],
  'バーコード辞書': ['バーコード', '名前', '数え方', '置き場所', '期限の日数'],
  '目安期限': ['名前', '日数', '置き場所'],
  '献立': ['id', '日付', '枠', '種類', '料理名', 'レシピID', '期限近い食材', '作成日'],
  'レシピ': ['レシピID', '料理名', '調理法', '時間', '人数', '作り方'],
  'レシピ材料': ['レシピID', '材料名', '分量', '在庫'],
  '買い物': ['id', '品名', '数量', '売り場', '用途', 'チェック', '状態', '追加元', '対象週'],
  '枠設定': ['曜日', '朝', '昼', '夜'],
  '設定': ['キー', '値']
};

// 行を特定するための列(レシピ材料はアプリから更新しないので持たない)
var KEYS = {
  '在庫': 'id',
  'バーコード辞書': 'バーコード',
  '目安期限': '名前',
  '献立': 'id',
  'レシピ': 'レシピID',
  '買い物': 'id',
  '枠設定': '曜日',
  '設定': 'キー'
};

var DELETABLE = { '目安期限': true };

var SEED_SLOTS = [
  ['月', 'なし', '固定:おにぎり', '提案'],
  ['火', 'なし', '固定:おにぎり', '提案'],
  ['水', 'なし', '固定:おにぎり', '提案'],
  ['木', 'なし', '固定:おにぎり', '提案'],
  ['金', 'なし', '固定:おにぎり', '提案'],
  ['土', '提案', '提案', '提案'],
  ['日', '提案', '提案', '提案']
];

var SEED_SETTINGS = [
  ['お知らせ日数', '3'],
  ['作り置き', 'ON'],
  ['作り置き曜日', '日'],
  ['作り置き品数', '1']
];

// 一般的な日持ちの目安(買った日からの日数)。家庭での保存を想定した控えめな値。
var SEED_ESTIMATES = [
  ['もやし', '2', '冷蔵'],
  ['小松菜', '3', '冷蔵'],
  ['ほうれん草', '3', '冷蔵'],
  ['ニラ', '3', '冷蔵'],
  ['水菜', '3', '冷蔵'],
  ['アスパラガス', '3', '冷蔵'],
  ['レタス', '5', '冷蔵'],
  ['キャベツ', '10', '冷蔵'],
  ['白菜', '7', '冷蔵'],
  ['ブロッコリー', '4', '冷蔵'],
  ['きゅうり', '5', '冷蔵'],
  ['トマト', '5', '冷蔵'],
  ['ミニトマト', '7', '冷蔵'],
  ['なす', '5', '冷蔵'],
  ['ピーマン', '7', '冷蔵'],
  ['ズッキーニ', '5', '冷蔵'],
  ['にんじん', '14', '冷蔵'],
  ['大根', '7', '冷蔵'],
  ['ごぼう', '7', '冷蔵'],
  ['れんこん', '7', '冷蔵'],
  ['長ねぎ', '7', '冷蔵'],
  ['しょうが', '14', '冷蔵'],
  ['玉ねぎ', '30', '常温'],
  ['じゃがいも', '30', '常温'],
  ['さつまいも', '30', '常温'],
  ['かぼちゃ', '30', '常温'],
  ['にんにく', '30', '常温'],
  ['しめじ', '5', '冷蔵'],
  ['えのき', '5', '冷蔵'],
  ['まいたけ', '4', '冷蔵'],
  ['エリンギ', '5', '冷蔵'],
  ['しいたけ', '5', '冷蔵'],
  ['バナナ', '5', '常温'],
  ['りんご', '30', '冷蔵'],
  ['みかん', '14', '常温'],
  ['キウイ', '7', '冷蔵'],
  ['いちご', '3', '冷蔵'],
  ['豆腐', '4', '冷蔵'],
  ['納豆', '7', '冷蔵'],
  ['油揚げ', '5', '冷蔵'],
  ['厚揚げ', '4', '冷蔵'],
  ['こんにゃく', '30', '冷蔵']
];

/* ---------- 初期化 ---------- */

/** シートと見出しを作り、空のシートに初期データを入れる。何度実行しても既存データは消さない。 */
function setupSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TZ);
  Object.keys(SHEETS).forEach(function (name) {
    var headers = SHEETS[name];
    var sheet = ss.getSheetByName(name) || ss.insertSheet(name);
    // 列全体を「書式なしテキスト」にして、日付や TRUE/FALSE が型変換されないようにする
    sheet.getRange(1, 1, sheet.getMaxRows(), headers.length).setNumberFormat('@');
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    if (sheet.getLastRow() <= 1) {
      var seed = name === '枠設定' ? SEED_SLOTS : name === '設定' ? SEED_SETTINGS : name === '目安期限' ? SEED_ESTIMATES : null;
      if (seed) writeRows_(sheet, 2, seed);
    }
  });
  // 新規スプレッドシートの空の「シート1」を片付ける
  ['シート1', 'Sheet1'].forEach(function (n) {
    var s = ss.getSheetByName(n);
    if (s && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s);
  });
}

/* ---------- Web API ---------- */

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (!checkToken_(p.token)) return json_({ ok: false, error: 'unauthorized' });
  try {
    return json_({ ok: true, today: today_(), data: readAll_() });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function doPost(e) {
  var body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'bad json' });
  }
  if (!checkToken_(body.token)) return json_({ ok: false, error: 'unauthorized' });
  var ops = body.ops || [];
  if (!Array.isArray(ops) || ops.length === 0) return json_({ ok: false, error: 'no ops' });

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    validateOps_(ops);
    ops.forEach(function (op) { applyOp_(ss, op); });
    SpreadsheetApp.flush();
    return json_({ ok: true, today: today_() });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- 内部処理 ---------- */

function checkToken_(token) {
  var saved = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!saved || typeof token !== 'string' || token.length === 0) return false;
  // 長さで早く抜けないように全文字を比べる
  if (saved.length !== token.length) return false;
  var diff = 0;
  for (var i = 0; i < saved.length; i++) diff |= saved.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

function readAll_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var out = {};
  Object.keys(SHEETS).forEach(function (name) {
    var sheet = ss.getSheetByName(name);
    out[name] = sheet ? readSheet_(sheet, name) : [];
  });
  return out;
}

function readSheet_(sheet, name) {
  var lastRow = sheet.getLastRow();
  var lastCol = Math.max(sheet.getLastColumn(), SHEETS[name].length);
  if (lastRow < 2) return [];
  // 表示値で読むので、万一日付型になったセルも yyyy-MM-dd などの文字列で返る
  var values = sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();
  var headers = values[0];
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var row = values[r];
    if (row.every(function (v) { return v === ''; })) continue;
    var obj = {};
    for (var c = 0; c < headers.length; c++) if (headers[c]) obj[headers[c]] = row[c];
    rows.push(obj);
  }
  return rows;
}

function validateOps_(ops) {
  ops.forEach(function (op) {
    if (!SHEETS[op.sheet]) throw new Error('unknown sheet: ' + op.sheet);
    if (['append', 'update', 'upsert', 'delete'].indexOf(op.op) < 0) throw new Error('unknown op: ' + op.op);
    if (op.op === 'delete') {
      if (!DELETABLE[op.sheet]) throw new Error('delete not allowed: ' + op.sheet);
      if (typeof op.key !== 'string' || !op.key) throw new Error('delete needs key');
      return;
    }
    if (!op.row || typeof op.row !== 'object') throw new Error('row required');
    Object.keys(op.row).forEach(function (k) {
      if (SHEETS[op.sheet].indexOf(k) < 0) throw new Error('unknown column: ' + op.sheet + '.' + k);
    });
    if (op.op !== 'append' && !KEYS[op.sheet]) throw new Error('no key for ' + op.sheet);
    if (op.op !== 'append' && !op.row[KEYS[op.sheet]]) throw new Error('key value required');
  });
}

function applyOp_(ss, op) {
  var sheet = ss.getSheetByName(op.sheet);
  if (!sheet) throw new Error('sheet missing: ' + op.sheet + '(setupSheets を実行してください)');
  var headers = headerRow_(sheet, op.sheet);
  if (op.op === 'append') return appendRow_(sheet, headers, op.row);

  var keyCol = KEYS[op.sheet];
  var keyValue = op.op === 'delete' ? op.key : String(op.row[keyCol]);
  var rowIndex = findRow_(sheet, headers, keyCol, keyValue);

  if (op.op === 'delete') {
    if (rowIndex > 0) sheet.deleteRow(rowIndex);
    return;
  }
  if (rowIndex < 0) {
    if (op.op === 'upsert') return appendRow_(sheet, headers, op.row);
    throw new Error('row not found: ' + op.sheet + ' ' + keyValue);
  }
  // 送られてきた列だけを書き換える(Claude が同時に書いた他の列を壊さない)
  var range = sheet.getRange(rowIndex, 1, 1, headers.length);
  var current = range.getDisplayValues()[0];
  var next = headers.map(function (h, i) {
    return Object.prototype.hasOwnProperty.call(op.row, h) ? toCell_(op.row[h]) : current[i];
  });
  range.setNumberFormat('@');
  range.setValues([next]);
}

function headerRow_(sheet, name) {
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  SHEETS[name].forEach(function (h) {
    if (headers.indexOf(h) < 0) throw new Error('header missing: ' + name + '.' + h);
  });
  return headers;
}

function findRow_(sheet, headers, keyCol, keyValue) {
  var c = headers.indexOf(keyCol);
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  var col = sheet.getRange(2, c + 1, lastRow - 1, 1).getDisplayValues();
  for (var i = 0; i < col.length; i++) if (col[i][0] === keyValue) return i + 2;
  return -1;
}

function appendRow_(sheet, headers, rowObj) {
  var values = headers.map(function (h) {
    return Object.prototype.hasOwnProperty.call(rowObj, h) ? toCell_(rowObj[h]) : '';
  });
  writeRows_(sheet, sheet.getLastRow() + 1, [values]);
}

function writeRows_(sheet, startRow, rows) {
  var need = startRow + rows.length - 1;
  var max = sheet.getMaxRows();
  if (need > max) sheet.insertRowsAfter(max, Math.max(need - max, 100));
  var range = sheet.getRange(startRow, 1, rows.length, rows[0].length);
  range.setNumberFormat('@');
  range.setValues(rows);
}

function toCell_(v) {
  if (v === null || v === undefined) return '';
  if (v === true) return 'TRUE';
  if (v === false) return 'FALSE';
  return String(v);
}

function today_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
