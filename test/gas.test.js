import test from 'node:test';
import assert from 'node:assert/strict';
import { createGas } from './gas-mock.js';

function setup() {
  const gas = createGas({ token: 'secret' });
  gas.setupSheets();
  return gas;
}
const post = (gas, ops, token = 'secret') => gas.post(JSON.stringify({ token, ops }));

test('setupSheets: 9枚のシートと見出し・初期データを作る', () => {
  const gas = setup();
  const names = gas.ss.getSheets().map((s) => s.name);
  assert.deepEqual(names, ['在庫', 'バーコード辞書', '目安期限', '献立', 'レシピ', 'レシピ材料', '買い物', '枠設定', '設定']);
  assert.deepEqual(gas.ss.getSheetByName('在庫').dump()[0].slice(0, 3), ['id', '状態', '名前']);
  const slots = gas.ss.getSheetByName('枠設定').dump();
  assert.deepEqual(slots[1], ['月', 'なし', '固定:おにぎり', '提案']);
  assert.deepEqual(slots[7], ['日', '提案', '提案', '提案']);
  assert.equal(gas.ss.getSheetByName('設定').dump()[1][1], '3');
  assert.ok(gas.ss.getSheetByName('目安期限').dump().length > 40);
});

test('setupSheets を2回実行しても初期データは重複しない', () => {
  const gas = setup();
  gas.setupSheets();
  assert.equal(gas.ss.getSheetByName('枠設定').dump().length, 8);
});

test('合言葉が違う・ないリクエストは拒否される', () => {
  const gas = setup();
  assert.deepEqual(gas.get({ token: 'wrong' }), { ok: false, error: 'unauthorized' });
  assert.deepEqual(gas.get({}), { ok: false, error: 'unauthorized' });
  const r = post(gas, [{ op: 'append', sheet: '在庫', row: { id: 'x' } }], 'wrong');
  assert.equal(r.ok, false);
  assert.equal(gas.ss.getSheetByName('在庫').getLastRow(), 1);
});

test('TOKEN 未設定なら全部拒否', () => {
  const gas = createGas({ token: null });
  gas.setupSheets();
  assert.equal(gas.get({ token: '' }).ok, false);
});

test('追加した日付と TRUE/FALSE が文字列のまま残る', () => {
  const gas = setup();
  const r = post(gas, [
    { op: 'append', sheet: '在庫', row: { id: 'a1', 状態: '在庫', 名前: 'もやし', 期限: '2026-12-22', 買った日: '2026-12-20', 更新日時: '2026-12-21 10:00' } },
    { op: 'append', sheet: '献立', row: { id: 'm1', 日付: '2026-12-21', 枠: '夜', 種類: '提案', 期限近い食材: true } }
  ]);
  assert.equal(r.ok, true);
  const cell = gas.ss.getSheetByName('在庫').rawCell(2, 6);
  assert.equal(cell.v, '2026-12-22');
  assert.equal(typeof cell.v, 'string');
  assert.equal(gas.ss.getSheetByName('献立').rawCell(2, 7).v, 'TRUE');
  const data = gas.get({ token: 'secret' }).data;
  assert.equal(data['在庫'][0]['期限'], '2026-12-22');
  assert.equal(data['献立'][0]['期限近い食材'], 'TRUE');
});

test('update は送った列だけ書き換える', () => {
  const gas = setup();
  post(gas, [{ op: 'append', sheet: '在庫', row: { id: 'a1', 状態: '在庫', 名前: 'もやし', 店: 'ツルヤ' } }]);
  post(gas, [{ op: 'update', sheet: '在庫', row: { id: 'a1', 状態: '使い切った' } }]);
  const row = gas.get({ token: 'secret' }).data['在庫'][0];
  assert.equal(row['状態'], '使い切った');
  assert.equal(row['店'], 'ツルヤ');
});

test('update で行が見つからなければエラーになり何も書かない', () => {
  const gas = setup();
  const r = post(gas, [{ op: 'update', sheet: '在庫', row: { id: 'nope', 状態: '在庫' } }]);
  assert.equal(r.ok, false);
});

test('未知の列・シートは書く前に拒否する', () => {
  const gas = setup();
  const r = post(gas, [
    { op: 'append', sheet: '在庫', row: { id: 'ok' } },
    { op: 'append', sheet: '在庫', row: { id: 'x', 謎: 1 } }
  ]);
  assert.equal(r.ok, false);
  assert.equal(gas.ss.getSheetByName('在庫').getLastRow(), 1);
  assert.equal(post(gas, [{ op: 'append', sheet: 'ない', row: {} }]).ok, false);
});

test('upsert と delete(目安期限)', () => {
  const gas = setup();
  post(gas, [{ op: 'upsert', sheet: '設定', row: { キー: 'お知らせ日数', 値: '5' } }]);
  post(gas, [{ op: 'upsert', sheet: 'バーコード辞書', row: { バーコード: '4901234567894', 名前: '納豆' } }]);
  let data = gas.get({ token: 'secret' }).data;
  assert.equal(data['設定'].find((r) => r['キー'] === 'お知らせ日数')['値'], '5');
  assert.equal(data['設定'].length, 4);
  assert.equal(data['バーコード辞書'][0]['名前'], '納豆');
  const before = data['目安期限'].length;
  post(gas, [{ op: 'delete', sheet: '目安期限', key: 'もやし' }]);
  data = gas.get({ token: 'secret' }).data;
  assert.equal(data['目安期限'].length, before - 1);
  assert.equal(post(gas, [{ op: 'delete', sheet: '在庫', key: 'a1' }]).ok, false);
});

test('行数の上限を超えても追記できる', () => {
  const gas = setup();
  const sheet = gas.ss.getSheetByName('レシピ材料');
  sheet.maxRows = 2;
  for (let i = 0; i < 3; i++) post(gas, [{ op: 'append', sheet: 'レシピ材料', row: { レシピID: 'r' + i, 材料名: 'x' } }]);
  assert.equal(gas.get({ token: 'secret' }).data['レシピ材料'].length, 3);
});
