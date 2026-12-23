// 画面の通し確認。Playwright(Chromium)で iPhone 相当の画面を開き、
// GAS の呼び出しを Node 上のモック(本物の gas/Code.gs を実行)に差し替えて確かめる。
// 実行: node test/e2e.mjs [スクリーンショットの保存先]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createGas } from './gas-mock.js';
import * as L from '../js/logic.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shotDir = process.argv[2];
const API = 'https://script.google.com/macros/s/TEST/exec';
const T = L.todayTokyo();

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const p = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  const file = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, 'index.html') : p;
  if (!file.startsWith(root) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, r));
const base = `http://localhost:${server.address().port}/`;

const gas = createGas({ token: 'secret' });
gas.setupSheets();
const seed = (sheet, row) => assert.equal(gas.post(JSON.stringify({ token: 'secret', ops: [{ op: 'append', sheet, row }] })).ok, true);
const stock = (name, expiry, extra = {}) => seed('在庫', { id: L.uuid(), 状態: '在庫', 名前: name, 数え方: '袋・パック', 数量: '1', 期限: expiry, 期限の種類: expiry ? '印字' : 'なし', 置き場所: '冷蔵', 買った日: L.addDays(T, -2), 登録した日: L.addDays(T, -2), 店: 'ツルヤ', 登録元: '手入力', 更新日時: `${L.addDays(T, -2)} 10:00`, ...extra });
stock('納豆', T);
stock('豆腐', L.addDays(T, 3));
stock('牛乳', L.addDays(T, 4));
stock('ハム', L.addDays(T, -1));
stock('米', '', { 置き場所: '常温' });
stock('卵', L.addDays(T, 10), { 数え方: '個数', 数量: '1' });
// 献立とレシピ(Claude が書いた想定)
const rid = L.uuid();
seed('レシピ', { レシピID: rid, 料理名: '豚こまともやしのレンチン蒸し', 調理法: 'レンチン', 時間: '10', 人数: '1', 作り方: '豚こまともやしを耐熱皿に入れる\nラップをして5分加熱する\nポン酢をかける' });
seed('レシピ材料', { レシピID: rid, 材料名: '納豆', 分量: '1パック', 在庫: 'あり' });
seed('レシピ材料', { レシピID: rid, 材料名: 'ポン酢', 分量: '大さじ2', 在庫: '買う' });
seed('献立', { id: L.uuid(), 日付: T, 枠: '夜', 種類: '提案', 料理名: '豚こまともやしのレンチン蒸し', レシピID: rid, 期限近い食材: 'TRUE', 作成日: T });
seed('買い物', { id: L.uuid(), 品名: '白菜', 数量: '1/4個', 売り場: '野菜・果物', 用途: '土 夜:レンジ鍋', チェック: 'FALSE', 状態: '未購入', 追加元: '献立', 対象週: L.mondayOf(T) });
seed('買い物', { id: L.uuid(), 品名: 'ヨーグルト', 数量: '2個', 売り場: '卵・乳製品', 用途: '', チェック: 'FALSE', 状態: '未購入', 追加元: '手入力', 対象週: L.mondayOf(T) });

const browser = await chromium.launch();
const context = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: shotDir ? 2 : 1 });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
let failNext = false;
await page.route('https://script.google.com/**', async (route) => {
  const req = route.request();
  const headers = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
  if (req.method() === 'OPTIONS') throw new Error('CORS の事前確認が発生した');
  if (failNext && req.method() === 'POST') { failNext = false; return route.fulfill({ status: 500, headers, body: '{}' }); }
  const body = req.method() === 'GET'
    ? gas.get(Object.fromEntries(new URL(req.url()).searchParams))
    : gas.post(req.postData());
  await route.fulfill({ status: 200, headers, body: JSON.stringify(body) });
});
// バーコードはカメラを使えないので、読み取り結果を返す偽ライブラリに差し替える
let nextCode = '4901234567894';
await page.route('**/vendor/html5-qrcode.min.js', (route) => route.fulfill({
  contentType: 'text/javascript',
  body: `window.Html5QrcodeSupportedFormats={EAN_13:9,EAN_8:10};
  window.Html5Qrcode=class{constructor(){} async start(c,o,ok){setTimeout(()=>ok(window.__code),50)} async stop(){}};`
}));
const shot = async (name) => { if (shotDir) await page.screenshot({ path: path.join(shotDir, name + '.png'), fullPage: true }); };
const results = [];
const check = async (label, fn) => {
  try { await fn(); results.push(['OK ', label]); } catch (e) { results.push(['NG ', label + ' :: ' + e.message.split('\n')[0]]); }
};
const text = (sel) => page.locator(sel).innerText();

await page.goto(base);

await check('初回は接続設定から始まり、違う合言葉は拒否される', async () => {
  await page.fill('#c-url', API);
  await page.fill('#c-token', 'wrong');
  await page.click('[data-act="connect"]');
  await page.waitForFunction(() => document.getElementById('c-error').textContent.includes('合言葉'));
  assert.equal(await page.evaluate(() => localStorage.getItem('shokuzai-stock:config')), null);
  await page.fill('#c-token', 'secret');
  await page.click('[data-act="connect"]');
  await page.waitForSelector('.stats');
});
await shot('01-home');

await check('ホームの件数(期限が近い2・期限切れ1)と今日の献立', async () => {
  assert.match(await text('.stat.near'), /2\s*種/);
  assert.match(await text('.stat.expired'), /1\s*種/);
  assert.match(await text('.card:has(h2:text("今日の献立"))'), /豚こまともやし/);
  assert.match(await text('.card:has(h2:text("早めに使いたい食材"))'), /納豆\s*今日まで/);
});

await check('在庫一覧:赤字は2件(残り0〜3日。牛乳の残り4日は赤字にしない)、期限切れが先頭', async () => {
  await page.click('.tab[aria-label="在庫"]');
  await page.waitForSelector('.item');
  assert.equal(await page.locator('.item.near').count(), 2);
  assert.equal(await page.locator('.item.near:has-text("牛乳")').count(), 0);
  assert.equal(await page.locator('.item.expired').count(), 1);
  const names = await page.locator('.item .name').allInnerTexts();
  assert.equal(names[0].trim(), 'ハム');
  assert.match(await page.locator('.item.near').nth(1).innerText(), /あと\d日/);
  assert.match(await page.locator('.item.near').first().innerText(), /今日まで/);
  assert.match(await page.locator('.item:has-text("米")').innerText(), /期限なし/);
});
await shot('02-stock');

await check('もやし(買った日=2日前、目安2日)を期限なしで登録すると 目安で今日の日付', async () => {
  await page.click('.tab[aria-label="登録"]');
  await page.fill('#r-name', 'もやし');
  await page.fill('#r-bought', L.addDays(T, -2));
  await page.click('[data-act="save"][data-v="finish"]');
  await page.waitForSelector('.item:has-text("もやし")');
  const row = gas.get({ token: 'secret' }).data['在庫'].find((r) => r['名前'] === 'もやし');
  assert.equal(row['期限'], T);
  assert.equal(row['期限の種類'], '目安');
  assert.equal(row['登録元'], '手入力');
  assert.match(await page.locator('.item:has-text("もやし")').innerText(), /目安/);
});

await check('目安にない食材を期限なしで保存しようとすると促される', async () => {
  await page.click('.tab[aria-label="登録"]');
  await page.fill('#r-name', '鶏むね肉');
  await page.click('[data-act="save"][data-v="continue"]');
  assert.match(await text('#r-error'), /期限を選んでください/);
  await page.click('[data-act="preset"][data-v="p3"]');
  await page.click('[data-act="save"][data-v="continue"]');
  await page.waitForFunction(() => document.getElementById('r-name').value === '');
  const row = gas.get({ token: 'secret' }).data['在庫'].find((r) => r['名前'] === '鶏むね肉');
  assert.equal(row['期限'], L.addDays(T, 3));
  assert.equal(row['期限の種類'], '印字');
});

await check('名前の候補を押すと前回の置き場所が入る', async () => {
  await page.fill('#r-name', '米');
  await page.waitForSelector('[data-act="suggest"]');
  await page.click('[data-act="suggest"][data-v="米"]');
  assert.equal(await page.locator('[data-act="place"].on').innerText(), '常温');
});

await check('個数の食材は − 1 で0になると消え、元に戻すで戻る', async () => {
  await page.click('.tab[aria-label="在庫"]');
  await page.click('.item:has-text("卵") [data-act="dec"]');
  await page.waitForSelector('.toast .undo');
  assert.equal(await page.locator('.item:has-text("卵")').count(), 0);
  await shot('03-undo');
  await page.click('.toast .undo');
  await page.waitForSelector('.item:has-text("卵")');
  const row = gas.get({ token: 'secret' }).data['在庫'].find((r) => r['名前'] === '卵');
  assert.equal(row['状態'], '在庫');
  assert.equal(row['数量'], '1');
});

await check('保存に失敗したら「保存できませんでした」', async () => {
  failNext = true;
  await page.click('.item:has-text("豆腐") [data-act="usedup"]');
  await page.waitForSelector('.toast.error');
  assert.match(await text('.toast'), /保存できませんでした/);
  assert.equal(await page.locator('.item:has-text("豆腐")').count(), 1);
});

await check('同じバーコードを2回目に読むと名前・数え方・置き場所が入る', async () => {
  await page.evaluate((c) => { window.__code = c; }, nextCode);
  await page.click('.tab[aria-label="登録"]');
  await page.click('[data-act="scan"]');
  await page.waitForFunction(() => document.getElementById('r-barcode-hint').textContent.includes('初めて'));
  await page.fill('#r-name', 'ギリシャヨーグルト');
  await page.click('[data-act="unit"][data-v="個数"]');
  await page.click('[data-act="qty"][data-v="1"]');
  await page.click('[data-act="preset"][data-v="p7"]');
  await page.click('[data-act="save"][data-v="continue"]');
  await page.waitForFunction(() => document.getElementById('r-name').value === '');
  const dict = gas.get({ token: 'secret' }).data['バーコード辞書'][0];
  assert.equal(dict['名前'], 'ギリシャヨーグルト');
  assert.equal(dict['期限の日数'], '7');
  await page.click('[data-act="scan"]');
  await page.waitForFunction(() => document.getElementById('r-name').value === 'ギリシャヨーグルト');
  assert.equal(await page.locator('[data-act="unit"].on').innerText(), '個数');
  assert.equal(await page.locator('[data-act="place"].on').innerText(), '冷蔵');
  assert.match(await text('#r-exp-hint'), new RegExp(L.md(L.addDays(T, 7))));
});
await shot('04-register');

await check('買い物リスト:チェック→在庫に登録→詳細を入れる→在庫', async () => {
  await page.click('.tab[aria-label="買い物"]');
  await page.waitForSelector('.swipe');
  await page.click('[data-act="shop-check"][aria-label="ヨーグルト"]');
  await page.waitForSelector('.swipe.checked');
  assert.equal(gas.get({ token: 'secret' }).data['買い物'].find((r) => r['品名'] === 'ヨーグルト')['チェック'], 'TRUE');
  await shot('05-shopping');
  await page.click('[data-act="shop-register"]');
  await page.waitForSelector('.item:has-text("ヨーグルト")');
  assert.equal(gas.get({ token: 'secret' }).data['買い物'].find((r) => r['品名'] === 'ヨーグルト')['状態'], '在庫に登録済み');
  const pending = gas.get({ token: 'secret' }).data['在庫'].find((r) => r['名前'] === 'ヨーグルト');
  assert.equal(pending['状態'], '仮登録');
  assert.equal(pending['数量'], '2');
  assert.equal(pending['登録元'], '買い物リスト');
  await shot('06-pending');
  await page.click('.item:has-text("ヨーグルト") >> text=詳細を入れる');
  await page.waitForSelector('#reg');
  assert.equal(await page.inputValue('#r-name'), 'ヨーグルト');
  assert.equal(await page.locator('[data-act="unit"].on').innerText(), '個数');
  assert.equal(await page.locator('#r-date').isVisible(), false);
  await page.click('[data-act="preset"][data-v="pick"]');
  assert.equal(await page.locator('#r-date').isVisible(), true);
  await page.fill('#r-date', L.addDays(T, 9));
  assert.match(await text('#r-exp-hint'), new RegExp(L.md(L.addDays(T, 9)) + '\\(印字\\)'));
  await page.click('[data-act="save"]');
  await page.waitForSelector('.done-mark');
  const done = gas.get({ token: 'secret' }).data['在庫'].find((r) => r['名前'] === 'ヨーグルト');
  assert.equal(done['状態'], '在庫');
  assert.equal(done['登録した日'], T);
  assert.equal(done['期限'], L.addDays(T, 9));
  assert.equal(done['期限の種類'], '印字');
});

await check('手で追加・スワイプで削除', async () => {
  await page.click('.tab[aria-label="買い物"]');
  await page.fill('#s-name', 'みりん');
  await page.click('[data-act="shop-add"]');
  await page.waitForSelector('.swipe:has-text("みりん")');
  await page.evaluate(() => document.querySelector('.swipe:has(.nm)').classList.add('open'));
  await page.waitForTimeout(400);
  await page.locator('.swipe:has-text("白菜") .del').click({ force: true });
  await page.waitForFunction(() => !document.body.innerText.includes('白菜'));
  assert.equal(gas.get({ token: 'secret' }).data['買い物'].find((r) => r['品名'] === '白菜')['状態'], '削除');
});

await check('献立:今日の夜にレシピ・期限が近い印、レシピ画面', async () => {
  await page.click('.tab[aria-label="献立"]');
  await page.waitForSelector('.day.today');
  assert.match(await text('.day.today'), /豚こまともやし/);
  assert.match(await text('.day.today'), /期限が近い食材を使用/);
  await shot('07-menu');
  await page.click('.day.today .dish:has-text("豚こま")');
  await page.waitForSelector('.recipe-title');
  assert.match(await text('.ing:has-text("納豆")'), /✓ 在庫/);
  assert.match(await text('.ing:has-text("納豆")'), new RegExp(L.md(T)));
  assert.equal(await page.locator('.steps li').count(), 3);
  await shot('08-recipe');
  await page.click('.ing:has-text("ポン酢") [data-act="to-shop"]');
  await page.waitForSelector('.ing:has-text("ポン酢") >> text=買い物リストにあり');
});

await check('献立の枠を外食にできる', async () => {
  await page.click('.tab[aria-label="献立"]');
  const d = L.addDays(T, 1);
  await page.click(`[data-act="slot-edit"][data-date="${d}"][data-slot="夜"]`);
  await page.fill('#f-reason', '飲み会');
  await page.click('[data-b="外食"]');
  await page.waitForSelector(`.slot-row[data-date="${d}"]:has-text("外食:飲み会")`);
  const row = gas.get({ token: 'secret' }).data['献立'].find((r) => r['日付'] === d);
  assert.equal(row['種類'], '外食');
});

await check('シートに直接献立を足すと、アプリに戻ったときに表示される', async () => {
  seed('献立', { id: L.uuid(), 日付: T, 枠: '昼', 種類: '提案', 料理名: 'きのこうどん', レシピID: '', 期限近い食材: 'FALSE', 作成日: T });
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForSelector('.day.today :text("きのこうどん")');
});

await check('設定:枠を押すと 提案→なし→固定、お知らせ日数', async () => {
  await page.click('[data-go="#settings"]');
  await page.click('[data-act="slot-cycle"][data-w="土"][data-slot="朝"]');
  await page.waitForFunction(() => document.querySelector('[data-w="土"][data-slot="朝"]').textContent === 'なし');
  await page.click('[data-act="slot-cycle"][data-w="土"][data-slot="朝"]');
  await page.fill('#f-text', 'パン');
  await page.click('[data-b="ok"]');
  await page.waitForFunction(() => document.querySelector('[data-w="土"][data-slot="朝"]').textContent.includes('パン'));
  assert.equal(gas.get({ token: 'secret' }).data['枠設定'].find((r) => r['曜日'] === '土')['朝'], '固定:パン');
  await page.selectOption('#set-notify', '4');
  await page.waitForFunction(() => document.querySelector('#set-notify').value === '4');
  assert.equal(gas.get({ token: 'secret' }).data['設定'].find((r) => r['キー'] === 'お知らせ日数')['値'], '4');
  await shot('09-settings');
  await page.click('.tab[aria-label="ホーム"]');
  assert.match(await text('.stat.near'), /4\s*種|5\s*種|6\s*種/);
});

await check('シート上の日付がすべて yyyy-MM-dd の文字列', async () => {
  const bad = [];
  for (const sheet of gas.ss.getSheets()) {
    for (const [k, cell] of sheet.cells) if (cell.v instanceof Date || typeof cell.v === 'boolean') bad.push(sheet.name + ' ' + k);
  }
  assert.deepEqual(bad, []);
  const dateCols = { 在庫: ['期限', '買った日', '登録した日'], 献立: ['日付', '作成日'], 買い物: ['対象週'] };
  const data = gas.get({ token: 'secret' }).data;
  for (const [s, cols] of Object.entries(dateCols)) for (const r of data[s]) for (const c of cols) if (r[c]) assert.match(r[c], /^\d{4}-\d{2}-\d{2}$/, `${s}.${c}=${r[c]}`);
});

await check('ボタンの高さが44px以上', async () => {
  for (const hash of ['#home', '#stock', '#register', '#pending', '#menu', '#shopping', '#settings']) {
    await page.goto(base + hash);
    await page.waitForSelector('.head');
    const small = await page.evaluate(() => [...document.querySelectorAll('button')]
      .filter((b) => b.offsetParent && !b.closest('.slot-table') && b.getBoundingClientRect().height < 44)
      .map((b) => b.textContent.trim() || b.getAttribute('aria-label')));
    assert.deepEqual(small, [], hash);
  }
});

await check('ページのエラーなし', async () => { assert.deepEqual(errors, []); });

await browser.close();
server.close();
for (const [s, l] of results) console.log(s + l);
process.exit(results.some(([s]) => s.startsWith('NG')) ? 1 : 0);
