import * as L from './logic.js';
import { getConfig, setConfig, loadAll, postOps } from './api.js';
import { icon } from './icons.js';

/* ================= 状態 ================= */

const KEYS = { 在庫: 'id', バーコード辞書: 'バーコード', 目安期限: '名前', 献立: 'id', レシピ: 'レシピID', 買い物: 'id', 枠設定: '曜日', 設定: 'キー' };
const SHEET_NAMES = ['在庫', 'バーコード辞書', '目安期限', '献立', 'レシピ', 'レシピ材料', '買い物', '枠設定', '設定'];

const state = {
  data: Object.fromEntries(SHEET_NAMES.map((n) => [n, []])),
  loaded: false,
  loadError: '',
  saving: false,
  stockFilter: 'すべて',
  form: null,
  formKey: ''
};

const $view = document.getElementById('view');
const $tabs = document.getElementById('tabs');
const $app = document.getElementById('app');

const today = () => L.todayTokyo();
const settings = () => L.settingsMap(state.data['設定']);
const notify = () => L.notifyDays(settings());

/* ================= 小道具 ================= */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function longDate(s) {
  const [, m, d] = s.split('-').map(Number);
  return `${m}月${d}日(${L.weekdayName(s)})`;
}

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = raw.split('?');
  return { path: path || 'home', params: Object.fromEntries(new URLSearchParams(query)) };
}

function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

let toastTimer = null;
function toast(msg, { error = false, undo = null, ms = 5000 } = {}) {
  document.querySelector('.toast')?.remove();
  clearTimeout(toastTimer);
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' error' : '');
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="msg">${esc(msg)}</span>` + (undo ? '<button class="undo" type="button">元に戻す</button>' : '');
  document.body.appendChild(el);
  if (undo) el.querySelector('.undo').addEventListener('click', () => { el.remove(); clearTimeout(toastTimer); undo(); });
  toastTimer = setTimeout(() => el.remove(), ms);
}

function setBusy(on) {
  state.saving = on;
  document.body.classList.toggle('busy', on);
  document.querySelectorAll('button').forEach((b) => { if (on) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled'); });
}

/** サーバーと同じ規則で手元のデータにも反映する */
function applyLocal(ops) {
  for (const op of ops) {
    const rows = state.data[op.sheet] || (state.data[op.sheet] = []);
    const key = KEYS[op.sheet];
    const strRow = op.row ? Object.fromEntries(Object.entries(op.row).map(([k, v]) => [k, v === true ? 'TRUE' : v === false ? 'FALSE' : v == null ? '' : String(v)])) : null;
    if (op.op === 'append') { rows.push(strRow); continue; }
    if (op.op === 'delete') { const i = rows.findIndex((r) => r[key] === op.key); if (i >= 0) rows.splice(i, 1); continue; }
    const found = rows.find((r) => r[key] === strRow[key]);
    if (found) Object.assign(found, strRow);
    else if (op.op === 'upsert') rows.push(strRow);
  }
}

/** 保存:成功したら手元にも反映。失敗したら「保存できませんでした」 */
async function save(ops) {
  if (state.saving) return false;
  setBusy(true);
  try {
    await postOps(ops);
    applyLocal(ops);
    return true;
  } catch (e) {
    console.error(e);
    toast('保存できませんでした', { error: true, ms: 4000 });
    return false;
  } finally {
    setBusy(false);
  }
}

function stockById(id) {
  return state.data['在庫'].find((r) => r.id === id);
}

function snapshot(row, keys) {
  return Object.fromEntries(keys.map((k) => [k, row[k] ?? '']));
}

/* ================= モーダル ================= */

/**
 * 下から出るシート。fields の値とどのボタンを押したかを返す(閉じたら null)
 */
function ask({ title, body = '', fields = [], buttons }) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'overlay';
    ov.innerHTML = `<div class="sheet" role="dialog" aria-label="${esc(title)}">
      <h3>${esc(title)}</h3>${body}
      ${fields.map((f) => `<div class="field"><label for="f-${f.name}">${esc(f.label)}</label>${
        f.options
          ? `<select class="input" id="f-${f.name}" name="${f.name}">${f.options.map((o) => `<option ${o === f.value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
          : `<input class="input" id="f-${f.name}" name="${f.name}" type="${f.type || 'text'}" ${f.type === 'number' ? 'inputmode="numeric"' : ''} value="${esc(f.value ?? '')}" placeholder="${esc(f.placeholder || '')}">`
      }</div>`).join('')}
      <div class="stack">${buttons.map((b) => `<button type="button" class="btn block ${b.cls || ''}" data-b="${b.id}">${esc(b.label)}</button>`).join('')}
      <button type="button" class="btn block" data-b="">キャンセル</button></div></div>`;
    const done = (b) => {
      const values = Object.fromEntries(fields.map((f) => [f.name, ov.querySelector(`[name="${f.name}"]`).value]));
      ov.remove();
      resolve(b ? { button: b, values } : null);
    };
    ov.addEventListener('click', (e) => {
      if (e.target === ov) return done(null);
      const b = e.target.closest('[data-b]');
      if (b) done(b.dataset.b || null);
    });
    document.body.appendChild(ov);
    ov.querySelector('input')?.focus();
  });
}

/* ================= 画面の枠 ================= */

const TABS = [
  { id: 'home', label: 'ホーム', icon: 'home' },
  { id: 'stock', label: '在庫', icon: 'box' },
  { id: 'register', label: '登録', icon: 'plus', center: true },
  { id: 'menu', label: '献立', icon: 'calendar' },
  { id: 'shopping', label: '買い物', icon: 'cart' }
];
const TAB_OF = { home: 'home', stock: 'stock', register: 'register', pending: 'register', menu: 'menu', recipe: 'menu', shopping: 'shopping', settings: '' };

function renderTabs(path) {
  const active = TAB_OF[path] ?? '';
  $tabs.innerHTML = `<div class="tabs-inner">${TABS.map((t) => `<button type="button" class="tab ${active === t.id ? 'on' : ''}" data-go="#${t.id}" aria-label="${t.label}">
    ${t.center ? `<span class="plus">${icon(t.icon)}</span>` : icon(t.icon)}<span>${t.label}</span></button>`).join('')}</div>`;
}

function head(title, { back = false, right = '' } = {}) {
  return `<div class="head">${back ? `<button type="button" class="icon-btn" data-act="back" aria-label="戻る">${icon('back')}</button>` : ''}<h1>${esc(title)}</h1>${right}</div>`;
}

/* ================= 描画 ================= */

function render() {
  const { path, params } = parseHash();
  const configured = !!getConfig();
  const showTabs = configured && state.loaded;
  $tabs.hidden = !showTabs;
  $app.classList.toggle('no-tabs', !showTabs);
  if (!configured) { $view.innerHTML = viewConnect(true); return; }
  if (!state.loaded) {
    $view.innerHTML = state.loadError
      ? head('食材ストック') + `<div class="card"><p>読み込めませんでした。</p><p class="muted">${esc(state.loadError)}</p><div class="btn-row"><button class="btn primary" data-act="reload">もう一度読み込む</button><button class="btn" data-go="#settings">接続設定</button></div></div>` + (path === 'settings' ? viewConnect(false) : '')
      : '<div class="loading">読み込み中…</div>';
    return;
  }
  renderTabs(path);
  const views = { home: viewHome, stock: viewStock, register: viewRegister, pending: viewPending, menu: viewMenu, recipe: viewRecipe, shopping: viewShopping, settings: viewSettings };
  const fn = views[path] || viewHome;
  $view.innerHTML = fn(params);
  if (path === 'register') afterRegisterRender();
  window.scrollTo?.(0, window.__keepScroll ?? 0);
  window.__keepScroll = undefined;
}

/** 画面の位置を保ったまま描き直す */
function rerender() {
  window.__keepScroll = window.scrollY;
  render();
}

/* ---------- ホーム ---------- */

function viewHome() {
  const t = today();
  const n = notify();
  const counts = L.homeCounts(state.data['在庫'], t, n);
  const meals = ['朝', '昼', '夜', '作り置き'].flatMap((slot) => L.menuFor(state.data['献立'], t, slot));
  const soon = L.useSoon(state.data['在庫'], t, n, 5);
  const shopCount = state.data['買い物'].filter((r) => r['状態'] === '未購入').length;
  const pendingCount = state.data['在庫'].filter((r) => r['状態'] === '仮登録').length;
  return `${head('食材ストック', { right: `<button type="button" class="icon-btn" data-go="#settings" aria-label="設定">${icon('gear')}</button>` })}
  <div class="head-sub">${esc(longDate(t))}</div>
  <div class="stats">
    <button type="button" class="stat near" data-go="#stock"><div class="label">賞味期限が近い</div><div class="num">${counts.near}<small>種</small></div></button>
    <button type="button" class="stat expired" data-go="#stock"><div class="label">期限切れ</div><div class="num">${counts.expired}<small>種</small></div></button>
  </div>
  <div class="card"><h2>今日の献立</h2>${
    meals.length
      ? meals.map((m) => mealLine(m)).join('')
      : '<p class="muted">Claudeに『今週の献立考えて』と頼むと入ります</p>'
  }</div>
  <div class="card"><h2>早めに使いたい食材</h2>${
    soon.length
      ? soon.map((r) => `<div class="soon"><span>${esc(r['名前'])}</span><span class="left">${esc(L.remainingLabel(L.daysLeft(r['期限'], t)))}</span></div>`).join('')
      : `<p class="muted">${n}日以内に期限が来る食材はありません</p>`
  }</div>
  <button type="button" class="row-link" data-go="#shopping"><span>買い物リスト(未購入)</span><span class="count">${shopCount}品 ›</span></button>
  <button type="button" class="row-link" data-go="#pending"><span>詳細を入れる</span><span class="count">${pendingCount}件 ›</span></button>`;
}

function mealLine(m) {
  const label = m['種類'] === '外食' ? `外食${m['料理名'] ? ':' + m['料理名'] : ''}` : m['種類'] === 'なし' ? 'なし' : m['料理名'] || '未定';
  const body = `<span class="slot">${esc(m['枠'])}</span><span class="dish">${esc(label)}</span>`;
  return m['レシピID']
    ? `<button type="button" class="meal" data-go="#recipe?id=${encodeURIComponent(m['レシピID'])}&m=${encodeURIComponent(m.id)}">${body}${icon('chev')}</button>`
    : `<div class="meal">${body}</div>`;
}

/* ---------- 在庫一覧 ---------- */

function viewStock() {
  const t = today();
  const n = notify();
  const f = state.stockFilter;
  const all = L.activeStock(state.data['在庫']);
  const rows = f === 'すべて' ? all : all.filter((r) => r['置き場所'] === f);
  const { expired, rest, noDate } = L.sortStock(rows, t);
  const chips = ['すべて', ...L.PLACES].map((p) => `<button type="button" class="chip ${p === f ? 'on' : ''}" data-act="filter" data-v="${p}">${p}</button>`).join('');
  const section = (title, list) => list.length ? `${title ? `<div class="section-title">${title}</div>` : ''}<div class="card flush">${list.map((r) => stockItem(r, t, n)).join('')}</div>` : '';
  return `${head('在庫', { right: `<span class="muted">${all.length}品</span>` })}
  <div class="chips">${chips}</div>
  ${rows.length ? section('期限切れ', expired) + section(expired.length ? '期限が近い順' : '', rest) + section('期限なし', noDate) : '<div class="card empty">在庫はありません。下の「登録」から追加できます</div>'}`;
}

function stockItem(r, t, n) {
  const d = L.daysLeft(r['期限'], t);
  const expired = d !== null && d < 0;
  const near = d !== null && d >= 0 && d <= n;
  let exp = '期限なし';
  if (d !== null) exp = near ? (d === 0 ? '今日まで' : `${L.md(r['期限'])}(${L.remainingLabel(d)})`) : `${L.md(r['期限'])}まで`;
  const bought = [r['買った日'] ? L.md(r['買った日']) + '購入' : '', r['店']].filter(Boolean).join('・');
  const isCount = r['数え方'] === '個数';
  const btn = expired
    ? `<button type="button" class="btn small" data-act="discard" data-id="${esc(r.id)}">片付けた</button>`
    : isCount
      ? `<button type="button" class="btn small" data-act="dec" data-id="${esc(r.id)}" aria-label="${esc(r['名前'])}を1つ減らす">− 1</button>`
      : `<button type="button" class="btn small" data-act="usedup" data-id="${esc(r.id)}">使い切った</button>`;
  return `<div class="item tap ${near ? 'near' : ''} ${expired ? 'expired' : ''}" data-act="edit" data-id="${esc(r.id)}">
    <div class="main"><div class="name">${esc(r['名前'])}${r['期限の種類'] === '目安' ? '<span class="badge">目安</span>' : ''}${isCount ? `<span class="qty">×${esc(r['数量'] || 1)}</span>` : ''}</div>
    <div class="exp">${esc(exp)}</div>${bought ? `<div class="meta">${esc(bought)}</div>` : ''}</div>${btn}</div>`;
}

async function stockAction(act, id) {
  const r = stockById(id);
  if (!r) return;
  const before = snapshot(r, ['状態', '数量', '更新日時']);
  const row = { id, 更新日時: L.nowTokyo() };
  let msg = '';
  if (act === 'dec') {
    const q = Math.max(0, (parseInt(r['数量'], 10) || 1) - 1);
    row['数量'] = String(q);
    if (q === 0) row['状態'] = '使い切った';
    msg = q === 0 ? `${r['名前']}を使い切りました` : `${r['名前']} 残り${q}`;
  } else if (act === 'usedup') {
    row['状態'] = '使い切った';
    msg = `${r['名前']}を使い切りました`;
  } else if (act === 'discard') {
    row['状態'] = '片付けた';
    msg = `${r['名前']}を片付けました`;
  }
  if (await save([{ op: 'update', sheet: '在庫', row }])) {
    rerender();
    toast(msg, {
      undo: async () => {
        if (await save([{ op: 'update', sheet: '在庫', row: { id, ...before } }])) rerender();
      }
    });
  }
}

/* ---------- 食材を登録 ---------- */

function newForm(keep = {}) {
  return {
    mode: 'new', id: '', 名前: '', 数え方: '袋・パック', 数量: 1, expiryMode: null, 期限: '', 期限の種類: '', preset: '',
    置き場所: keep.置き場所 || '冷蔵', 買った日: keep.買った日 || today(), 店: '', バーコード: '', レシート表記: '', 辞書になし: false, 登録元: ''
  };
}

function formFromRow(r, mode) {
  const qty = parseInt(r['数量'], 10) || 1;
  // 仮登録は数え方・置き場所が空なので、同じ名前の前回の値を使う
  const prev = r['名前'] ? L.previousValues(r['名前'], state.data['在庫'].filter((x) => x.id !== r.id), state.data['目安期限']) : null;
  return {
    mode, id: r.id, 名前: r['名前'] || '', 数え方: r['数え方'] || (qty > 1 ? '個数' : prev ? prev.数え方 : L.guessUnit(qty)), 数量: qty,
    expiryMode: L.isDate(r['期限']) ? 'date' : r['期限の種類'] === 'なし' ? 'none' : null,
    期限: r['期限'] || '', 期限の種類: r['期限の種類'] || '', preset: L.isDate(r['期限']) ? 'keep' : r['期限の種類'] === 'なし' ? 'none' : '',
    置き場所: r['置き場所'] || (prev ? prev.置き場所 : '冷蔵'), 買った日: r['買った日'] || today(), 店: r['店'] || '', バーコード: r['バーコード'] || '',
    レシート表記: r['レシート表記'] || '', 辞書になし: false, 登録元: r['登録元'] || ''
  };
}

function viewRegister(params) {
  const key = `${params.mode || 'new'}:${params.id || ''}`;
  if (!state.form || state.formKey !== key) {
    const r = params.id ? stockById(params.id) : null;
    state.form = r ? formFromRow(r, params.mode === 'pending' ? 'pending' : 'edit') : newForm();
    state.formKey = r ? key : 'new:';
  }
  const f = state.form;
  const pendingCount = state.data['在庫'].filter((r) => r['状態'] === '仮登録').length;
  const title = f.mode === 'edit' ? '在庫を直す' : f.mode === 'pending' ? '詳細を入れる' : '食材を登録';
  const presets = [['p3', '+3日'], ['p7', '+1週'], ['p1m', '+1か月'], ['pick', '日付'], ['none', '期限なし']];
  return `${head(title, { back: f.mode !== 'new' })}
  ${f.mode === 'new' && pendingCount ? `<button type="button" class="row-link" data-go="#pending"><span>詳細を入れる(仮登録)</span><span class="count">${pendingCount}件 ›</span></button>` : ''}
  <form class="card" id="reg" autocomplete="off" onsubmit="return false">
    <button type="button" class="btn soft block" data-act="scan" style="margin-bottom:16px">${icon('barcode')}バーコードで読む</button>
    <div class="field"><label for="r-name">食材名</label>
      <input class="input" id="r-name" name="名前" value="${esc(f.名前)}" placeholder="例:もやし" enterkeyhint="done">
      ${f.レシート表記 ? `<div class="receipt">レシート表記:${esc(f.レシート表記)}</div>` : ''}
      <div class="suggest" id="r-suggest"></div>
      <div class="hint" id="r-barcode-hint"></div>
    </div>
    <div class="field"><div class="label">数え方</div>
      <div class="seg">${['個数', '袋・パック'].map((u) => `<button type="button" class="btn ${f.数え方 === u ? 'on' : ''}" data-act="unit" data-v="${u}">${u}</button>`).join('')}</div>
    </div>
    <div class="field" id="r-qty" ${f.数え方 === '個数' ? '' : 'hidden'}><div class="label">数量</div>
      <div class="stepper"><button type="button" class="btn" data-act="qty" data-v="-1" aria-label="減らす">−</button><span class="val" id="r-qty-val">${f.数量}</span><button type="button" class="btn" data-act="qty" data-v="1" aria-label="増やす">+</button></div>
    </div>
    <div class="field"><div class="label">期限</div>
      <div class="seg" id="r-presets">${presets.map(([id, label]) => `<button type="button" class="btn small" data-act="preset" data-v="${id}">${label}</button>`).join('')}</div>
      <div id="r-date-row" class="date-row" hidden><label for="r-date" class="small muted">期限の日付(押すとカレンダーが開きます)</label><input type="date" class="input" id="r-date" value="${esc(f.expiryMode === 'date' ? f.期限 : '')}"></div>
      <div class="hint" id="r-exp-hint"></div>
    </div>
    <div class="field"><div class="label">置き場所</div>
      <div class="seg">${L.PLACES.map((p) => `<button type="button" class="btn ${f.置き場所 === p ? 'on' : ''}" data-act="place" data-v="${p}">${p}</button>`).join('')}</div>
    </div>
    <div class="field"><label for="r-bought">買った日</label><input class="input" type="date" id="r-bought" name="買った日" value="${esc(f.買った日)}"></div>
    ${f.mode !== 'new' || f.店 ? `<div class="field"><label for="r-shop">店</label><input class="input" id="r-shop" name="店" value="${esc(f.店)}" placeholder="例:ツルヤ"></div>` : ''}
    <div class="hint warn" id="r-error" role="alert"></div>
    <div class="stack" style="margin-top:8px">${
      f.mode === 'new'
        ? '<button type="button" class="btn primary block" data-act="save" data-v="continue">登録して続けて入力</button><button type="button" class="btn block" data-act="save" data-v="finish">登録して終わる</button>'
        : '<button type="button" class="btn primary block" data-act="save" data-v="finish">保存</button>'
    }</div>
  </form>`;
}

function afterRegisterRender() {
  refreshForm();
  const name = document.getElementById('r-name');
  name.addEventListener('input', () => { state.form.名前 = name.value; refreshForm(); });
  document.getElementById('r-bought').addEventListener('input', (e) => { state.form.買った日 = e.target.value; refreshForm(); });
  document.getElementById('r-shop')?.addEventListener('input', (e) => { state.form.店 = e.target.value; });
  const onDate = (e) => {
    if (L.isDate(e.target.value)) Object.assign(state.form, { expiryMode: 'date', 期限: e.target.value, 期限の種類: '印字', preset: 'pick' });
    refreshForm();
  };
  document.getElementById('r-date').addEventListener('input', onDate);
  document.getElementById('r-date').addEventListener('change', onDate);
}

/** フォームの一部だけを描き直す(入力中のフォーカスを保つため) */
function refreshForm() {
  const f = state.form;
  if (!f || !document.getElementById('reg')) return;
  const sugg = document.getElementById('r-suggest');
  const list = f.名前 ? L.nameSuggestions(f.名前, state.data['在庫'], state.data['目安期限'], 3) : [];
  sugg.innerHTML = list.map((n) => `<button type="button" class="btn small soft" data-act="suggest" data-v="${esc(n)}">${esc(n)}</button>`).join('');
  document.getElementById('r-qty').hidden = f.数え方 !== '個数';
  document.getElementById('r-qty-val').textContent = f.数量;
  document.querySelectorAll('[data-act="unit"]').forEach((b) => b.classList.toggle('on', b.dataset.v === f.数え方));
  document.querySelectorAll('[data-act="place"]').forEach((b) => b.classList.toggle('on', b.dataset.v === f.置き場所));
  document.querySelectorAll('[data-act="preset"]').forEach((b) => b.classList.toggle('on', b.dataset.v === f.preset));
  const dateRow = document.getElementById('r-date-row');
  dateRow.hidden = !(f.showDate || f.preset === 'pick' || f.preset === 'keep');
  const dateInput = document.getElementById('r-date');
  if (f.expiryMode === 'date' && dateInput.value !== f.期限) dateInput.value = f.期限;
  const hint = document.getElementById('r-exp-hint');
  hint.className = 'hint';
  if (f.expiryMode === 'date') {
    hint.textContent = `期限 ${L.md(f.期限)}(${f.期限の種類 || '印字'})`;
    hint.classList.add('ok');
  } else if (f.expiryMode === 'none') {
    hint.textContent = '期限なしで登録します';
  } else {
    const r = L.resolveExpiry({ mode: null, name: f.名前, boughtOn: f.買った日, estimates: state.data['目安期限'] });
    hint.textContent = r.error ? (f.名前 ? 'この食材は目安期限の表にありません。期限を選んでください' : '選ばなければ、目安期限の表から自動で入ります') : `選ばなければ目安で ${L.md(r.期限)} になります`;
  }
  const bh = document.getElementById('r-barcode-hint');
  bh.textContent = f.バーコード ? (f.辞書になし ? `バーコード ${f.バーコード}:初めての商品です。名前を入れると次回から自動で入ります` : `バーコード ${f.バーコード}`) : '';
}

function onFormAction(act, v) {
  const f = state.form;
  const t = today();
  if (act === 'unit') f.数え方 = v;
  if (act === 'place') f.置き場所 = v;
  if (act === 'qty') f.数量 = Math.max(1, Math.min(99, f.数量 + Number(v)));
  if (act === 'suggest') {
    Object.assign(f, L.previousValues(v, state.data['在庫'], state.data['目安期限']));
    document.getElementById('r-name').value = f.名前;
  }
  if (act === 'preset') {
    if (v === 'pick') {
      // iPhone の Safari は隠れた日付欄ではカレンダーを開かないので、見える日付欄を出して押してもらう
      f.showDate = true;
      refreshForm();
      const d = document.getElementById('r-date');
      if (!d.value) d.value = f.expiryMode === 'date' ? f.期限 : '';
      try { d.focus(); if (d.showPicker) d.showPicker(); } catch { /* 押してもらえば開く */ }
      return;
    }
    if (v === 'none') Object.assign(f, { expiryMode: 'none', 期限: '', 期限の種類: 'なし', preset: 'none' });
    else {
      const date = v === 'p3' ? L.addDays(t, 3) : v === 'p7' ? L.addDays(t, 7) : L.addMonths(t, 1);
      Object.assign(f, { expiryMode: 'date', 期限: date, 期限の種類: '印字', preset: v });
    }
  }
  refreshForm();
}

async function saveForm(how) {
  const f = state.form;
  const err = document.getElementById('r-error');
  f.名前 = document.getElementById('r-name').value.trim();
  if (!f.名前) { err.textContent = '食材名を入れてください'; return; }
  if (!L.isDate(f.買った日)) { err.textContent = '買った日を入れてください'; return; }
  const exp = L.resolveExpiry({ mode: f.expiryMode, date: f.期限, kind: f.期限の種類, name: f.名前, boughtOn: f.買った日, estimates: state.data['目安期限'] });
  if (exp.error) { err.textContent = exp.error; return; }
  err.textContent = '';
  const t = today();
  const row = {
    名前: f.名前, 数え方: f.数え方, 数量: String(f.数え方 === '個数' ? f.数量 : 1),
    期限: exp.期限, 期限の種類: exp.期限の種類, 置き場所: f.置き場所, 買った日: f.買った日, 店: f.店 || '', バーコード: f.バーコード || '', 更新日時: L.nowTokyo()
  };
  const ops = [];
  if (f.mode === 'new') {
    ops.push({ op: 'append', sheet: '在庫', row: { id: L.uuid(), 状態: '在庫', ...row, 登録した日: t, レシート表記: '', 登録元: f.バーコード ? 'バーコード' : '手入力' } });
  } else if (f.mode === 'pending') {
    ops.push({ op: 'update', sheet: '在庫', row: { id: f.id, 状態: '在庫', ...row, 登録した日: t } });
  } else {
    ops.push({ op: 'update', sheet: '在庫', row: { id: f.id, ...row } });
  }
  if (f.バーコード) {
    ops.push({ op: 'upsert', sheet: 'バーコード辞書', row: {
      バーコード: f.バーコード, 名前: f.名前, 数え方: f.数え方, 置き場所: f.置き場所,
      期限の日数: L.isDate(exp.期限) ? String(L.diffDays(f.買った日, exp.期限)) : ''
    } });
  }
  if (!(await save(ops))) return;
  const name = f.名前;
  if (f.mode === 'pending') { state.form = null; go('#pending'); toast(`${name}を在庫にしました`, { ms: 2500 }); return; }
  if (f.mode === 'edit') { state.form = null; go('#stock'); toast(`${name}を直しました`, { ms: 2500 }); return; }
  if (how === 'continue') {
    state.form = newForm({ 買った日: f.買った日, 置き場所: f.置き場所 });
    state.formKey = 'new:';
    render();
    toast(`${name}を登録しました`, { ms: 2500 });
    document.getElementById('r-name')?.focus();
  } else {
    state.form = null;
    go('#stock');
    toast(`${name}を登録しました`, { ms: 2500 });
  }
}

/* ---------- バーコード ---------- */

let scriptPromise = null;
function loadScanner() {
  if (window.Html5Qrcode) return Promise.resolve();
  scriptPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'vendor/html5-qrcode.min.js';
    s.onload = resolve;
    s.onerror = () => { scriptPromise = null; reject(new Error('load failed')); };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

async function scanBarcode() {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="sheet"><h3>バーコードで読む</h3><div class="scanner" id="scanner"></div><p class="muted" id="scan-msg">JANコード(商品の13桁・8桁のバーコード)を枠に入れてください</p><button type="button" class="btn block" data-b="close">やめる</button></div>`;
  document.body.appendChild(ov);
  let scanner = null;
  let finished = false;
  const close = async (code) => {
    if (finished) return;
    finished = true;
    try { if (scanner) await scanner.stop(); } catch { /* 停止済み */ }
    ov.remove();
    if (code) applyBarcode(code);
  };
  ov.querySelector('[data-b="close"]').addEventListener('click', () => close(null));
  try {
    await loadScanner();
    const F = window.Html5QrcodeSupportedFormats;
    scanner = new window.Html5Qrcode('scanner', { formatsToSupport: [F.EAN_13, F.EAN_8], verbose: false });
    await scanner.start(
      { facingMode: 'environment' },
      { fps: 10, qrbox: (w) => ({ width: Math.min(300, w - 20), height: 120 }), aspectRatio: 1.333 },
      (text) => { if (L.isValidJan(text)) close(text); },
      () => {}
    );
  } catch (e) {
    console.error(e);
    const msg = ov.querySelector('#scan-msg');
    if (msg) msg.textContent = 'カメラを使えませんでした。Safariの設定でカメラを許可してください。';
  }
}

function applyBarcode(code) {
  const f = state.form;
  if (!f) return;
  f.バーコード = code;
  const dict = state.data['バーコード辞書'].find((r) => r['バーコード'] === code);
  if (dict) {
    f.辞書になし = false;
    f.名前 = dict['名前'] || f.名前;
    if (dict['数え方']) f.数え方 = dict['数え方'];
    if (dict['置き場所']) f.置き場所 = dict['置き場所'];
    const days = parseInt(dict['期限の日数'], 10);
    if (Number.isFinite(days)) Object.assign(f, { expiryMode: 'date', 期限: L.addDays(today(), days), 期限の種類: '目安', preset: '' });
    document.getElementById('r-name').value = f.名前;
  } else {
    f.辞書になし = true;
    if (f.mode === 'new') { f.名前 = ''; document.getElementById('r-name').value = ''; }
    document.getElementById('r-name').focus();
  }
  refreshForm();
}

/* ---------- 詳細を入れる(仮登録) ---------- */

function viewPending() {
  const t = today();
  const rows = state.data['在庫'].filter((r) => r['状態'] === '仮登録'
    || (r['状態'] === '在庫' && r['登録した日'] === t && ['レシート', '買い物リスト'].includes(r['登録元'])));
  const groups = new Map();
  for (const r of rows) {
    const k = `${r['買った日'] || ''}\t${r['店'] || ''}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  }
  const keys = [...groups.keys()].sort().reverse();
  const waiting = rows.filter((r) => r['状態'] === '仮登録').length;
  return `${head('詳細を入れる', { right: `<span class="muted">残り${waiting}件</span>` })}
  ${keys.length ? keys.map((k) => {
    const [d, shop] = k.split('\t');
    return `<div class="section-title">${esc([d ? L.md(d) : '日付なし', shop || ''].filter(Boolean).join(' '))}</div><div class="card flush">${groups.get(k).map(pendingItem).join('')}</div>`;
  }).join('') : '<div class="card empty">詳細を入れる食材はありません。<br>レシートの写真をClaudeに送って「レシート登録して」と頼むと、ここに入ります</div>'}`;
}

function pendingItem(r) {
  const done = r['状態'] === '在庫';
  return `<div class="item">
    <div class="main"><div class="name">${esc(r['名前'])}${parseInt(r['数量'], 10) > 1 ? `<span class="qty">×${esc(r['数量'])}</span>` : ''}</div>
    ${r['レシート表記'] ? `<div class="receipt">${esc(r['レシート表記'])}</div>` : ''}</div>
    ${done ? '<span class="done-mark">済</span>' : `<button type="button" class="btn small danger" data-act="pdel" data-id="${esc(r.id)}">削除</button><button type="button" class="btn small primary" data-go="#register?id=${encodeURIComponent(r.id)}&mode=pending">詳細を入れる</button>`}
  </div>`;
}

async function deletePending(id) {
  const r = stockById(id);
  if (!r) return;
  if (await save([{ op: 'update', sheet: '在庫', row: { id, 状態: '片付けた', 更新日時: L.nowTokyo() } }])) {
    rerender();
    toast(`${r['名前']}を削除しました`, { undo: async () => { if (await save([{ op: 'update', sheet: '在庫', row: { id, 状態: '仮登録' } }])) rerender(); } });
  }
}

/* ---------- 今週の献立 ---------- */

function viewMenu(params) {
  const t = today();
  const monday = L.isDate(params.week) ? L.mondayOf(params.week) : L.mondayOf(t);
  const dates = L.weekDates(monday);
  const menu = state.data['献立'];
  const s = settings();
  const prepOn = String(s['作り置き'] || '').toUpperCase() === 'ON';
  const prepDay = s['作り置き曜日'] || '日';
  const anyInWeek = menu.some((r) => dates.includes(r['日付']));
  const days = dates.map((d) => {
    const w = L.weekdayName(d);
    const weekday = L.weekdayIndex(d) < 5;
    const conf = L.slotConfig(state.data['枠設定'], w);
    const lines = L.SLOTS.map((slot) => {
      const rows = L.menuFor(menu, d, slot);
      if (conf[slot].type === 'なし' && !rows.some((r) => ['提案', '固定', '外食'].includes(r['種類']) && r['料理名'])) return '';
      const size = weekday && slot === '夜' ? 'big' : conf[slot].type === '固定' ? 'small' : '';
      if (!rows.length) {
        const text = conf[slot].type === '固定' ? conf[slot].text : '未定';
        return slotRow({ d, slot, size: conf[slot].type === '固定' ? 'small' : size, label: text, unset: conf[slot].type !== '固定', tag: conf[slot].type === '固定' ? '固定' : '' });
      }
      return rows.map((r) => slotRow({ d, slot, size: r['種類'] === '固定' ? 'small' : size, row: r })).join('');
    }).join('');
    const preps = L.menuFor(menu, d, '作り置き');
    const prepLines = preps.length
      ? preps.map((r) => slotRow({ d, slot: '作り置き', row: r, prep: true })).join('')
      : prepOn && w === prepDay ? slotRow({ d, slot: '作り置き', label: '未定', unset: true, prep: true, noEdit: true }) : '';
    return `<div class="day ${d === t ? 'today' : ''}"><div class="day-head"><span class="d">${L.md(d)}</span><span class="w">${w}曜日</span>${d === t ? '<span class="t">今日</span>' : ''}</div>${lines}${prepLines}</div>`;
  }).join('');
  return `${head('今週の献立', { right: '<button type="button" class="link-btn" data-go="#settings">枠の設定</button>' })}
  <div class="week-nav"><button type="button" class="icon-btn" data-go="#menu?week=${L.addDays(monday, -7)}" aria-label="前の週">${icon('back')}</button>
  <span class="range">${L.md(monday)}〜${L.md(L.addDays(monday, 6))}</span>
  <button type="button" class="icon-btn" data-go="#menu?week=${L.addDays(monday, 7)}" aria-label="次の週">${icon('chev')}</button></div>
  ${anyInWeek ? '' : '<div class="card muted">Claudeに『今週の献立考えて』と頼むと入ります。外食や「なし」の予定は、枠の鉛筆ボタン(長押しでも可)から先に入れておけます。</div>'}
  ${days}`;
}

function slotRow({ d, slot, size = '', row = null, label = '', unset = false, tag = '', prep = false, noEdit = false }) {
  let name = label;
  let warn = '';
  let target = '';
  if (row) {
    const kind = row['種類'];
    if (kind === '外食') { name = `外食${row['料理名'] ? ':' + row['料理名'] : ''}`; }
    else if (kind === 'なし') { name = 'なし'; unset = true; }
    else { name = row['料理名'] || '未定'; unset = !row['料理名']; }
    if (kind === '固定') tag = '固定';
    if (L.isTrue(row['期限近い食材'])) warn = '<span class="warn">期限が近い食材を使用</span>';
    if (row['レシピID']) target = `#recipe?id=${encodeURIComponent(row['レシピID'])}&m=${encodeURIComponent(row.id)}`;
  }
  const attrs = `data-slot="${esc(slot)}" data-date="${d}" ${row ? `data-mid="${esc(row.id)}"` : ''}`;
  const editable = !noEdit && slot !== '作り置き';
  return `<div class="slot-row ${size} ${prep ? 'prep' : ''}" ${attrs}>
    <span class="slot">${esc(slot)}</span>
    <button type="button" class="dish ${editable ? 'longpress' : ''}" ${target ? `data-go="${target}"` : ''} ${attrs}><span class="nm ${unset ? 'unset' : ''}">${esc(name)}</span>${tag ? `<span class="tag">${tag}</span>` : ''}${warn}</button>
    ${editable ? `<button type="button" class="icon-btn" data-act="slot-edit" ${attrs} aria-label="${L.md(d)} ${slot}の予定を変える">${icon('pencil')}</button>` : ''}
  </div>`;
}

async function editSlot(date, slot) {
  const rows = L.menuFor(state.data['献立'], date, slot);
  const row = rows[0];
  const res = await ask({
    title: `${L.md(date)}(${L.weekdayName(date)}) ${slot}`,
    fields: [{ name: 'reason', label: '外食の理由(任意)', value: row && row['種類'] === '外食' ? row['料理名'] : '', placeholder: '例:飲み会' }],
    buttons: [{ id: '外食', label: '外食にする', cls: 'primary' }, { id: 'なし', label: 'なしにする' }, { id: '提案', label: '提案に戻す' }]
  });
  if (!res) return;
  const kind = res.button;
  const fields = { 種類: kind, 料理名: kind === '外食' ? res.values.reason.trim() : '', レシピID: '', 期限近い食材: 'FALSE' };
  const ops = row
    ? [{ op: 'update', sheet: '献立', row: { id: row.id, ...fields } }]
    : kind === '提案' ? [] : [{ op: 'append', sheet: '献立', row: { id: L.uuid(), 日付: date, 枠: slot, ...fields, 作成日: today() } }];
  if (!ops.length) return;
  if (await save(ops)) rerender();
}

/* ---------- レシピ ---------- */

function viewRecipe(params) {
  const r = state.data['レシピ'].find((x) => x['レシピID'] === params.id);
  const m = state.data['献立'].find((x) => x.id === params.m) || state.data['献立'].find((x) => x['レシピID'] === params.id);
  if (!r) return head('レシピ', { back: true }) + '<div class="card empty">レシピが見つかりません</div>';
  const t = today();
  const n = notify();
  const stock = L.activeStock(state.data['在庫']);
  const shop = state.data['買い物'].filter((x) => x['状態'] === '未購入');
  const ings = state.data['レシピ材料'].filter((x) => x['レシピID'] === r['レシピID']);
  const steps = String(r['作り方'] || '').split(/\r?\n/).map((s) => s.replace(/^\s*(\d+[.)．、]|[①-⑳])\s*/, '').trim()).filter(Boolean);
  const ingHtml = ings.map((g, i) => {
    let right;
    if (g['在庫'] === 'あり') {
      const hit = L.sortStock(stock.filter((s) => L.normalizeName(s['名前']) === L.normalizeName(g['材料名'])), t);
      const s = [...hit.expired, ...hit.rest][0];
      const d = s ? L.daysLeft(s['期限'], t) : null;
      const warn = d !== null && d <= n ? `<span class="exp-near">${L.md(s['期限'])}${d < 0 ? '(期限切れ)' : '(' + L.remainingLabel(d) + ')'}</span>` : '';
      right = `<span class="have">✓ 在庫${warn}</span>`;
    } else {
      const listed = shop.some((x) => L.normalizeName(x['品名']) === L.normalizeName(g['材料名']));
      right = listed ? '<span class="muted small">買い物リストにあり</span>' : `<button type="button" class="btn small soft" data-act="to-shop" data-i="${i}">買い物へ</button>`;
    }
    return `<div class="ing"><div class="nm">${esc(g['材料名'])} <span class="amt">${esc(g['分量'])}</span></div>${right}</div>`;
  }).join('');
  const marks = [r['調理法'], r['時間'] ? `${r['時間']}分` : '', r['人数'] ? `${r['人数']}人分` : ''].filter(Boolean);
  return `${head('レシピ', { back: true })}
  <div class="card">${m ? `<div class="muted">${esc(longDate(m['日付']))} ${esc(m['枠'])}</div>` : ''}
    <h2 class="recipe-title">${esc(r['料理名'])}</h2>
    <div class="marks">${marks.map((x) => `<span class="mark">${esc(x)}</span>`).join('')}</div>
    ${m && L.isTrue(m['期限近い食材']) ? '<p class="hint warn">期限が近い食材を使用</p>' : ''}</div>
  <div class="section-title">材料</div><div class="card" data-recipe="${esc(r['レシピID'])}" data-m="${esc(m ? m.id : '')}">${ingHtml || '<p class="muted">材料が登録されていません</p>'}</div>
  <div class="section-title">作り方</div><div class="card"><ol class="steps">${steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>`;
}

async function ingredientToShop(btn) {
  const card = btn.closest('[data-recipe]');
  const rid = card.dataset.recipe;
  const g = state.data['レシピ材料'].filter((x) => x['レシピID'] === rid)[Number(btn.dataset.i)];
  const m = state.data['献立'].find((x) => x.id === card.dataset.m);
  const r = state.data['レシピ'].find((x) => x['レシピID'] === rid);
  if (!g) return;
  const use = m ? `${L.weekdayName(m['日付'])} ${m['枠']}:${r ? r['料理名'] : ''}` : (r ? r['料理名'] : '');
  const row = { id: L.uuid(), 品名: g['材料名'], 数量: g['分量'] || '', 売り場: '調味料・その他', 用途: use, チェック: 'FALSE', 状態: '未購入', 追加元: '献立', 対象週: L.mondayOf(m ? m['日付'] : today()) };
  if (await save([{ op: 'append', sheet: '買い物', row }])) { rerender(); toast(`${g['材料名']}を買い物リストに入れました`, { ms: 2500 }); }
}

/* ---------- 買い物リスト ---------- */

function viewShopping() {
  const rows = state.data['買い物'].filter((r) => r['状態'] === '未購入');
  const checked = rows.filter((r) => L.isTrue(r['チェック']));
  const groups = L.SECTIONS.map((sec) => [sec, rows.filter((r) => (L.SECTIONS.includes(r['売り場']) ? r['売り場'] : '調味料・その他') === sec)]).filter(([, list]) => list.length);
  return `${head('買い物リスト', { right: `<span class="muted">${rows.length}品</span>` })}
  <form class="card" id="shop-add" onsubmit="return false">
    <div class="add-row"><input class="input" id="s-name" placeholder="品物を追加" aria-label="品名" enterkeyhint="done">
    <select class="input" id="s-sec" aria-label="売り場">${L.SECTIONS.map((s) => `<option ${s === '調味料・その他' ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
    <button type="button" class="btn primary block" data-act="shop-add">追加</button>
  </form>
  ${groups.length ? groups.map(([sec, list]) => `<div class="section-title">${sec}</div><div class="card flush">${list.map(shopItem).join('')}</div>`).join('') : '<div class="card empty">未購入の品はありません</div>'}
  ${checked.length ? `<div class="sticky-bottom"><button type="button" class="btn primary block" data-act="shop-register">チェックした${checked.length}品を在庫に登録</button></div>` : ''}
  ${rows.length ? '<p class="muted small" style="text-align:center">左にスワイプすると削除できます</p>' : ''}`;
}

function shopItem(r) {
  const on = L.isTrue(r['チェック']);
  return `<div class="swipe ${on ? 'checked' : ''}" data-id="${esc(r.id)}">
    <button type="button" class="del" data-act="shop-del" data-id="${esc(r.id)}">削除</button>
    <div class="front">
      <button type="button" class="check ${on ? 'on' : ''}" data-act="shop-check" data-id="${esc(r.id)}" role="checkbox" aria-checked="${on}" aria-label="${esc(r['品名'])}"><span class="box">${on ? icon('check') : ''}</span></button>
      <div class="shop-main"><div><span class="nm">${esc(r['品名'])}</span> <span class="amt">${esc(r['数量'])}</span></div>${r['用途'] ? `<div class="use">${esc(r['用途'])}</div>` : ''}</div>
    </div></div>`;
}

async function shopCheck(id) {
  const r = state.data['買い物'].find((x) => x.id === id);
  if (!r) return;
  if (await save([{ op: 'update', sheet: '買い物', row: { id, チェック: L.isTrue(r['チェック']) ? 'FALSE' : 'TRUE' } }])) rerender();
}

async function shopAdd() {
  const name = document.getElementById('s-name').value.trim();
  const sec = document.getElementById('s-sec').value;
  if (!name) { document.getElementById('s-name').focus(); return; }
  const row = { id: L.uuid(), 品名: name, 数量: '', 売り場: sec, 用途: '', チェック: 'FALSE', 状態: '未購入', 追加元: '手入力', 対象週: L.mondayOf(today()) };
  if (await save([{ op: 'append', sheet: '買い物', row }])) { rerender(); document.getElementById('s-name')?.focus(); }
}

async function shopDelete(id) {
  const r = state.data['買い物'].find((x) => x.id === id);
  if (!r) return;
  if (await save([{ op: 'update', sheet: '買い物', row: { id, 状態: '削除' } }])) {
    rerender();
    toast(`${r['品名']}を削除しました`, { undo: async () => { if (await save([{ op: 'update', sheet: '買い物', row: { id, 状態: '未購入' } }])) rerender(); } });
  }
}

async function shopRegister() {
  const t = today();
  const now = L.nowTokyo();
  const checked = state.data['買い物'].filter((r) => r['状態'] === '未購入' && L.isTrue(r['チェック']));
  if (!checked.length) return;
  const ops = [];
  for (const r of checked) {
    const qty = L.parseCount(r['数量'], r['品名']);
    ops.push({ op: 'append', sheet: '在庫', row: {
      id: L.uuid(), 状態: '仮登録', 名前: r['品名'], 数え方: '', 数量: String(qty), 期限: '', 期限の種類: '', 置き場所: '',
      買った日: t, 登録した日: '', 店: '', レシート表記: '', バーコード: '', 登録元: '買い物リスト', 更新日時: now
    } });
    ops.push({ op: 'update', sheet: '買い物', row: { id: r.id, 状態: '在庫に登録済み' } });
  }
  if (await save(ops)) { go('#pending'); toast(`${checked.length}品を仮登録しました。詳細を入れてください`, { ms: 3000 }); }
}

/* スワイプで削除ボタンを出す */
let swipe = null;
document.addEventListener('touchstart', (e) => {
  const el = e.target.closest('.swipe');
  document.querySelectorAll('.swipe.open').forEach((x) => { if (x !== el) x.classList.remove('open'); });
  if (!el) return;
  swipe = { el, x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, moving: false };
}, { passive: true });
document.addEventListener('touchmove', (e) => {
  if (!swipe) return;
  const dx = e.touches[0].clientX - swipe.x;
  const dy = e.touches[0].clientY - swipe.y;
  if (!swipe.moving && Math.abs(dy) > Math.abs(dx)) { swipe = null; return; }
  swipe.moving = true;
  swipe.dx = dx;
  const base = swipe.el.classList.contains('open') ? -88 : 0;
  swipe.el.querySelector('.front').style.transform = `translateX(${Math.min(0, Math.max(-88, base + dx))}px)`;
}, { passive: true });
document.addEventListener('touchend', () => {
  if (!swipe) return;
  const { el, dx, moving } = swipe;
  swipe = null;
  if (!moving) return;
  el.querySelector('.front').style.transform = '';
  const wasOpen = el.classList.contains('open');
  el.classList.toggle('open', wasOpen ? dx < 44 : dx < -44);
});

/* 献立の枠を長押しで編集 */
let pressTimer = null;
let pressFired = false;
document.addEventListener('touchstart', (e) => {
  const el = e.target.closest('.longpress');
  if (!el) return;
  pressFired = false;
  pressTimer = setTimeout(() => { pressFired = true; editSlot(el.dataset.date, el.dataset.slot); }, 550);
}, { passive: true });
['touchend', 'touchmove', 'touchcancel'].forEach((ev) => document.addEventListener(ev, () => clearTimeout(pressTimer), { passive: true }));
document.addEventListener('contextmenu', (e) => { if (e.target.closest('.longpress')) e.preventDefault(); });

/* ---------- 設定 ---------- */

const FIXED_MEMO = 'shokuzai-stock:fixed:';

function viewSettings() {
  const s = settings();
  const slotRows = state.data['枠設定'];
  const table = `<table class="slot-table"><thead><tr><th></th>${L.SLOTS.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${L.WEEKDAYS.map((w) => {
    const conf = L.slotConfig(slotRows, w);
    return `<tr><th>${w}</th>${L.SLOTS.map((slot) => {
      const c = conf[slot];
      return `<td><button type="button" class="slot-cell t-${c.type}" data-act="slot-cycle" data-w="${w}" data-slot="${slot}">${c.type === '固定' ? `固定<br>${esc(c.text)}` : c.type}</button></td>`;
    }).join('')}</tr>`;
  }).join('')}</tbody></table>`;
  const ests = [...state.data['目安期限']];
  const prepOn = String(s['作り置き'] || '').toUpperCase() === 'ON';
  return `${head('設定', { back: true })}
  <div class="section-title">献立の枠</div>
  <div class="card"><p class="muted" style="margin-top:0">押すたびに「提案 → なし → 固定」と切り替わります</p>${table}</div>
  <div class="section-title">作り置き</div>
  <div class="card">
    <div class="set-row"><span>作り置き</span><div class="seg"><button type="button" class="btn small ${prepOn ? 'on' : ''}" data-act="set" data-k="作り置き" data-v="ON">ON</button><button type="button" class="btn small ${prepOn ? '' : 'on'}" data-act="set" data-k="作り置き" data-v="OFF">OFF</button></div></div>
    <div class="set-row"><label for="set-day">曜日</label><select class="input" id="set-day" data-set="作り置き曜日">${L.WEEKDAYS.map((w) => `<option ${w === (s['作り置き曜日'] || '日') ? 'selected' : ''}>${w}</option>`).join('')}</select></div>
    <div class="set-row"><label for="set-count">品数</label><select class="input" id="set-count" data-set="作り置き品数">${[1, 2, 3, 4, 5].map((n) => `<option ${String(n) === String(s['作り置き品数'] || '1') ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
  </div>
  <div class="section-title">期限のお知らせ</div>
  <div class="card"><div class="set-row"><label for="set-notify">期限の何日前から赤字にするか</label><select class="input" id="set-notify" data-set="お知らせ日数">${[1, 2, 3, 4, 5, 6, 7].map((n) => `<option value="${n}" ${n === notify() ? 'selected' : ''}>${n}日前</option>`).join('')}</select></div></div>
  <div class="section-title">目安期限の表(${ests.length}品)</div>
  <div class="card"><button type="button" class="btn soft block" data-act="est-add" style="margin-bottom:8px">${icon('plus')}追加</button>
  ${ests.map((e) => `<button type="button" class="est" data-act="est-edit" data-name="${esc(e['名前'])}"><span class="nm">${esc(e['名前'])}</span><span class="muted">${esc(e['置き場所'])}・${esc(e['日数'])}日</span>${icon('chev')}</button>`).join('')}</div>
  ${viewConnect(false)}`;
}

function viewConnect(first) {
  const c = getConfig() || { url: '', token: '' };
  return `${first ? head('食材ストック') + '<div class="card"><p style="margin-top:0">はじめに、GASのWebアプリのURLと合言葉を入れてください。この端末にだけ保存されます。</p><p class="muted" style="margin-bottom:0">手順はREADMEにあります。</p></div>' : '<div class="section-title">接続設定</div>'}
  <form class="card" id="connect" onsubmit="return false">
    <div class="field"><label for="c-url">APIのURL</label><input class="input" id="c-url" type="url" inputmode="url" value="${esc(c.url)}" placeholder="https://script.google.com/macros/s/…/exec" autocapitalize="off" autocorrect="off" spellcheck="false"></div>
    <div class="field"><label for="c-token">合言葉</label><input class="input" id="c-token" type="password" value="${esc(c.token)}" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
    <div class="hint warn" id="c-error" role="alert"></div>
    <button type="button" class="btn primary block" data-act="connect">保存して接続</button>
  </form>`;
}

async function connect() {
  const url = document.getElementById('c-url').value.trim();
  const token = document.getElementById('c-token').value.trim();
  const err = document.getElementById('c-error');
  if (!/^https:\/\//.test(url) || !token) { err.textContent = 'URL(https://…)と合言葉を入れてください'; return; }
  err.textContent = '';
  setBusy(true);
  try {
    const res = await loadAll({ url, token });
    setConfig(url, token);
    acceptData(res);
    go('#home');
  } catch (e) {
    err.textContent = e.message === 'unauthorized' ? '合言葉が違います' : '接続できませんでした。URLと公開設定を確かめてください';
  } finally {
    setBusy(false);
  }
}

async function cycleSlot(w, slot) {
  const conf = L.slotConfig(state.data['枠設定'], w)[slot];
  const next = L.nextSlotType(conf.type);
  let value = next;
  if (next === '固定') {
    const memo = localStorage.getItem(FIXED_MEMO + w + slot) || (conf.type === '固定' ? conf.text : '') || '';
    const res = await ask({ title: `${w}曜日 ${slot}:固定の内容`, fields: [{ name: 'text', label: '内容', value: memo, placeholder: '例:おにぎり' }], buttons: [{ id: 'ok', label: '固定にする', cls: 'primary' }] });
    if (!res || !res.values.text.trim()) return;
    value = `固定:${res.values.text.trim()}`;
    localStorage.setItem(FIXED_MEMO + w + slot, res.values.text.trim());
  }
  if (conf.type === '固定' && conf.text) localStorage.setItem(FIXED_MEMO + w + slot, conf.text);
  if (await save([{ op: 'upsert', sheet: '枠設定', row: { 曜日: w, [slot]: value } }])) rerender();
}

async function setSetting(k, v) {
  if (await save([{ op: 'upsert', sheet: '設定', row: { キー: k, 値: String(v) } }])) rerender();
}

async function editEstimate(name) {
  const cur = name ? state.data['目安期限'].find((e) => e['名前'] === name) : null;
  const res = await ask({
    title: cur ? '目安期限を直す' : '目安期限を追加',
    fields: [
      { name: 'name', label: '食材名', value: cur ? cur['名前'] : '' },
      { name: 'days', label: '買った日からの日数', value: cur ? cur['日数'] : '', type: 'number' },
      { name: 'place', label: '置き場所', value: cur ? cur['置き場所'] : '冷蔵', options: L.PLACES }
    ],
    buttons: [{ id: 'save', label: '保存', cls: 'primary' }, ...(cur ? [{ id: 'del', label: '削除', cls: 'danger' }] : [])]
  });
  if (!res) return;
  if (res.button === 'del') { if (await save([{ op: 'delete', sheet: '目安期限', key: cur['名前'] }])) rerender(); return; }
  const n = res.values.name.trim();
  const days = parseInt(res.values.days, 10);
  if (!n || !Number.isFinite(days) || days < 0) { toast('食材名と日数を入れてください', { error: true, ms: 3000 }); return; }
  const ops = [];
  if (cur && cur['名前'] !== n) ops.push({ op: 'delete', sheet: '目安期限', key: cur['名前'] });
  ops.push({ op: 'upsert', sheet: '目安期限', row: { 名前: n, 日数: String(days), 置き場所: res.values.place } });
  if (await save(ops)) rerender();
}

/* ================= 操作 ================= */

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act], [data-go]');
  if (!el || state.saving) return;
  if (el.classList.contains('longpress') && pressFired) { pressFired = false; return; }
  if (el.closest('.swipe.open') && !el.matches('.del')) { el.closest('.swipe').classList.remove('open'); return; }
  const act = el.dataset.act;
  if (el.dataset.go && !act) {
    if (el.dataset.go === '#register') { state.form = null; state.formKey = ''; }
    go(el.dataset.go);
    return;
  }
  switch (act) {
    case 'back': history.length > 1 ? history.back() : go('#home'); break;
    case 'reload': reload(true); break;
    case 'filter': state.stockFilter = el.dataset.v; rerender(); break;
    case 'edit': go(`#register?id=${encodeURIComponent(el.dataset.id)}&mode=edit`); break;
    case 'dec': case 'usedup': case 'discard': stockAction(act, el.dataset.id); break;
    case 'unit': case 'place': case 'qty': case 'suggest': case 'preset': onFormAction(act, el.dataset.v); break;
    case 'save': saveForm(el.dataset.v); break;
    case 'scan': scanBarcode(); break;
    case 'pdel': deletePending(el.dataset.id); break;
    case 'slot-edit': editSlot(el.dataset.date, el.dataset.slot); break;
    case 'to-shop': ingredientToShop(el); break;
    case 'shop-check': shopCheck(el.dataset.id); break;
    case 'shop-add': shopAdd(); break;
    case 'shop-del': shopDelete(el.dataset.id); break;
    case 'shop-register': shopRegister(); break;
    case 'slot-cycle': cycleSlot(el.dataset.w, el.dataset.slot); break;
    case 'set': setSetting(el.dataset.k, el.dataset.v); break;
    case 'est-add': editEstimate(null); break;
    case 'est-edit': editEstimate(el.dataset.name); break;
    case 'connect': connect(); break;
  }
});

document.addEventListener('change', (e) => {
  const k = e.target.dataset?.set;
  if (k) setSetting(k, e.target.value);
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  if (e.target.id === 's-name') { e.preventDefault(); shopAdd(); }
  if (e.target.id === 'r-name') { e.preventDefault(); e.target.blur(); }
});

/* ================= 読み込み ================= */

function acceptData(res) {
  for (const n of SHEET_NAMES) state.data[n] = Array.isArray(res.data?.[n]) ? res.data[n] : [];
  state.loaded = true;
  state.loadError = '';
}

let loading = null;
async function reload(force = false) {
  if (!getConfig() || state.saving) return;
  if (loading) return loading;
  loading = (async () => {
    try {
      acceptData(await loadAll());
      // 入力中のフォームやダイアログは描き直さない
      const { path } = parseHash();
      if (force || !(path === 'register' && state.loaded && document.getElementById('reg')) && !document.querySelector('.overlay')) rerender();
    } catch (e) {
      console.error(e);
      if (!state.loaded) { state.loadError = e.message === 'unauthorized' ? '合言葉が違います。接続設定を確かめてください' : '通信できませんでした'; render(); }
      else toast('最新のデータを読み込めませんでした', { error: true, ms: 3000 });
    } finally {
      loading = null;
    }
  })();
  return loading;
}

window.addEventListener('hashchange', () => {
  const { path } = parseHash();
  if (path !== 'register') { state.form = null; state.formKey = ''; }
  render();
});

// ほかのアプリから戻ってきたら読み直す(Claude が書いた献立などをすぐ反映)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reload(); });

render();
reload();
