// 画面に依存しない計算。Node のテストからも読み込む。

export const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'];
export const SLOTS = ['朝', '昼', '夜'];
export const PLACES = ['冷蔵', '冷凍', '常温'];
export const SECTIONS = ['野菜・果物', '肉・魚', '卵・乳製品', '豆腐・納豆', '主食', '調味料・その他'];

/* ---------- 日付(yyyy-MM-dd 文字列で扱う) ---------- */

export function todayTokyo(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function nowTokyo(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(now);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

export function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function toUTC(s) {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromUTC(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(s, n) {
  return fromUTC(toUTC(s) + n * 86400000);
}

export function addMonths(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return fromUTC(Date.UTC(y, m - 1 + n, Math.min(d, last)));
}

/** b − a の日数 */
export function diffDays(a, b) {
  return Math.round((toUTC(b) - toUTC(a)) / 86400000);
}

/** 残り日数 = 期限 − 今日(今日が期限なら 0)。期限なしは null */
export function daysLeft(expiry, today) {
  return isDate(expiry) ? diffDays(today, expiry) : null;
}

/** 0=月 … 6=日 */
export function weekdayIndex(s) {
  return (new Date(toUTC(s)).getUTCDay() + 6) % 7;
}

export function weekdayName(s) {
  return WEEKDAYS[weekdayIndex(s)];
}

export function mondayOf(s) {
  return addDays(s, -weekdayIndex(s));
}

export function weekDates(monday) {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
}

/** 12/22 */
export function md(s) {
  if (!isDate(s)) return '';
  const [, m, d] = s.split('-').map(Number);
  return `${m}/${d}`;
}

/* ---------- 設定 ---------- */

export function settingsMap(rows) {
  const m = {};
  for (const r of rows || []) if (r['キー']) m[r['キー']] = r['値'];
  return m;
}

export function notifyDays(settings) {
  const n = parseInt(settings['お知らせ日数'], 10);
  return Number.isFinite(n) && n >= 0 ? n : 3;
}

export function isTrue(v) {
  return String(v).trim().toUpperCase() === 'TRUE';
}

/* ---------- 在庫 ---------- */

export function activeStock(rows) {
  return (rows || []).filter((r) => r['状態'] === '在庫');
}

export function isNear(row, today, notify) {
  const d = daysLeft(row['期限'], today);
  return d !== null && d >= 0 && d <= notify;
}

export function isExpired(row, today) {
  const d = daysLeft(row['期限'], today);
  return d !== null && d < 0;
}

export function homeCounts(rows, today, notify) {
  const stock = activeStock(rows);
  return {
    near: stock.filter((r) => isNear(r, today, notify)).length,
    expired: stock.filter((r) => isExpired(r, today)).length
  };
}

/** 在庫一覧の並び:期限切れ → 期限が近い順 → 期限なし */
export function sortStock(rows, today) {
  const withDate = rows.filter((r) => isDate(r['期限']));
  const noDate = rows.filter((r) => !isDate(r['期限']));
  const byExpiry = (a, b) => (a['期限'] < b['期限'] ? -1 : a['期限'] > b['期限'] ? 1 : (a['名前'] || '').localeCompare(b['名前'] || '', 'ja'));
  const expired = withDate.filter((r) => isExpired(r, today)).sort(byExpiry);
  const rest = withDate.filter((r) => !isExpired(r, today)).sort(byExpiry);
  noDate.sort((a, b) => (a['名前'] || '').localeCompare(b['名前'] || '', 'ja'));
  return { expired, rest, noDate };
}

export function remainingLabel(d) {
  if (d === null) return '';
  if (d === 0) return '今日まで';
  if (d > 0) return `あと${d}日`;
  return `${-d}日過ぎ`;
}

/** 早めに使いたい食材:期限が近いものを最大 n 件 */
export function useSoon(rows, today, notify, n = 5) {
  return sortStock(activeStock(rows).filter((r) => isNear(r, today, notify)), today).rest.slice(0, n);
}

/* ---------- 名前の候補・目安期限 ---------- */

/** ひらがなをカタカナに寄せ、全角英数を半角に、大文字を小文字にして比べやすくする */
export function normalizeName(s) {
  return String(s || '')
    .normalize('NFKC')
    .replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .toLowerCase()
    .trim();
}

export function findEstimate(estimates, name) {
  const key = normalizeName(name);
  if (!key) return null;
  return (estimates || []).find((r) => normalizeName(r['名前']) === key) || null;
}

/** 入力中の文字に合う過去の名前(在庫の履歴と目安期限)を最大 n 件。前方一致を先に出す */
export function nameSuggestions(input, stockRows, estimates, n = 3) {
  const q = normalizeName(input);
  if (!q) return [];
  const seen = new Map();
  const add = (name) => {
    const k = normalizeName(name);
    if (name && !seen.has(k)) seen.set(k, name);
  };
  // 新しく更新したものを先に
  [...(stockRows || [])].sort((a, b) => String(b['更新日時'] || '').localeCompare(String(a['更新日時'] || ''))).forEach((r) => add(r['名前']));
  (estimates || []).forEach((r) => add(r['名前']));
  const all = [...seen.entries()].filter(([k]) => k.includes(q) && k !== q);
  const exact = [...seen.entries()].filter(([k]) => k === q);
  const starts = all.filter(([k]) => k.startsWith(q));
  const others = all.filter(([k]) => !k.startsWith(q));
  return [...exact, ...starts, ...others].slice(0, n).map(([, v]) => v);
}

/** 候補を押したときに入れる「前回どおり」の値 */
export function previousValues(name, stockRows, estimates) {
  const key = normalizeName(name);
  const last = [...(stockRows || [])]
    .filter((r) => normalizeName(r['名前']) === key && r['状態'] !== '仮登録')
    .sort((a, b) => String(b['更新日時'] || '').localeCompare(String(a['更新日時'] || '')))[0];
  const est = findEstimate(estimates, name);
  return {
    名前: last ? last['名前'] : est ? est['名前'] : name,
    数え方: (last && last['数え方']) || '袋・パック',
    置き場所: (last && last['置き場所']) || (est && est['置き場所']) || '冷蔵'
  };
}

/**
 * 保存時の期限を決める。
 * mode: 'date'(期限を選んだ)/ 'none'(期限なし)/ null(選んでいない)
 * 戻り値: { 期限, 期限の種類 } または { error }
 */
export function resolveExpiry({ mode, date, kind, name, boughtOn, estimates }) {
  if (mode === 'date' && isDate(date)) return { 期限: date, 期限の種類: kind || '印字' };
  if (mode === 'none') return { 期限: '', 期限の種類: 'なし' };
  const est = findEstimate(estimates, name);
  const days = est ? parseInt(est['日数'], 10) : NaN;
  if (est && Number.isFinite(days) && isDate(boughtOn)) return { 期限: addDays(boughtOn, days), 期限の種類: '目安' };
  return { error: '期限を選んでください(この食材は目安期限の表にありません)' };
}

/* ---------- 買い物 → 在庫 ---------- */

/** 「2個」「3本」から数を読む。読めなければ 1 */
export function parseCount(...texts) {
  for (const t of texts) {
    const s = String(t || '').normalize('NFKC');
    if (/\d+\s*\/\s*\d+/.test(s)) continue; // 1/4個 などは数えられない
    const m = s.match(/(\d+)\s*(個|本|枚|玉|株|尾|切れ|パック|袋|束|缶|房)?/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n >= 1 && n <= 99) return n;
    }
  }
  return 1;
}

/** 袋・パックで数える量かどうかの推測(仮登録の初期値に使う) */
export function guessUnit(qty) {
  return qty > 1 ? '個数' : '袋・パック';
}

/* ---------- 献立・枠設定 ---------- */

/** 枠設定の値 → { type: '提案'|'なし'|'固定', text } */
export function parseSlot(v) {
  const s = String(v || '').trim();
  if (s.startsWith('固定')) return { type: '固定', text: s.replace(/^固定[::]?/, '').trim() };
  if (s === 'なし') return { type: 'なし', text: '' };
  return { type: '提案', text: '' };
}

export function slotConfig(rows, weekday) {
  const r = (rows || []).find((x) => x['曜日'] === weekday) || {};
  return Object.fromEntries(SLOTS.map((s) => [s, parseSlot(r[s])]));
}

/** 設定画面で押したときの次の値 */
export function nextSlotType(type) {
  return type === '提案' ? 'なし' : type === 'なし' ? '固定' : '提案';
}

export function menuFor(menuRows, date, slot) {
  return (menuRows || []).filter((r) => r['日付'] === date && r['枠'] === slot);
}

/* ---------- その他 ---------- */

export function uuid() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** JAN(EAN-13 / EAN-8)のチェックデジットを確かめる */
export function isValidJan(code) {
  if (!/^(\d{8}|\d{13})$/.test(code)) return false;
  const digits = code.split('').map(Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}
