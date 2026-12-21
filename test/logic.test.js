import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../js/logic.js';

test('日付の計算', () => {
  assert.equal(L.addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(L.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(L.daysLeft('2026-12-21', '2026-12-21'), 0);
  assert.equal(L.daysLeft('2026-12-22', '2026-12-21'), 1);
  assert.equal(L.daysLeft('2026-12-19', '2026-12-21'), -2);
  assert.equal(L.daysLeft('', '2026-12-21'), null);
  assert.equal(L.weekdayName('2026-12-21'), '月');
  assert.equal(L.mondayOf('2026-12-27'), '2026-12-21');
  assert.equal(L.md('2026-12-22'), '12/22');
});

test('東京の今日', () => {
  // UTC 15:30 は東京では翌日 0:30
  assert.equal(L.todayTokyo(new Date('2026-12-20T15:30:00Z')), '2026-12-21');
  assert.equal(L.nowTokyo(new Date('2026-12-20T15:30:00Z')), '2026-12-21 00:30');
});

const today = '2026-12-21';
const rows = [
  { id: '1', 状態: '在庫', 名前: 'もやし', 期限: '2026-12-22' },
  { id: '2', 状態: '在庫', 名前: '豆腐', 期限: '2026-12-24' },
  { id: '3', 状態: '在庫', 名前: '牛乳', 期限: '2026-12-25' },
  { id: '4', 状態: '在庫', 名前: 'ハム', 期限: '2026-12-19' },
  { id: '5', 状態: '在庫', 名前: '米', 期限: '' },
  { id: '6', 状態: '使い切った', 名前: '卵', 期限: '2026-12-21' },
  { id: '7', 状態: '在庫', 名前: '納豆', 期限: '2026-12-21' }
];

test('期限が近い・期限切れの件数(残り0〜3日が近い)', () => {
  assert.deepEqual(L.homeCounts(rows, today, 3), { near: 3, expired: 1 });
  assert.deepEqual(L.homeCounts(rows, today, 4), { near: 4, expired: 1 });
});

test('並び順', () => {
  const s = L.sortStock(L.activeStock(rows), today);
  assert.deepEqual(s.expired.map((r) => r.名前), ['ハム']);
  assert.deepEqual(s.rest.map((r) => r.名前), ['納豆', 'もやし', '豆腐', '牛乳']);
  assert.deepEqual(s.noDate.map((r) => r.名前), ['米']);
  assert.deepEqual(L.useSoon(rows, today, 3).map((r) => r.名前), ['納豆', 'もやし', '豆腐']);
});

test('残り日数の表示', () => {
  assert.equal(L.remainingLabel(0), '今日まで');
  assert.equal(L.remainingLabel(1), 'あと1日');
});

const estimates = [{ 名前: 'もやし', 日数: '2', 置き場所: '冷蔵' }, { 名前: 'しめじ', 日数: '5', 置き場所: '冷蔵' }];

test('目安期限:期限を選ばずに保存すると 買った日+日数・目安', () => {
  assert.deepEqual(L.resolveExpiry({ mode: null, name: 'もやし', boughtOn: '2026-12-20', estimates }), { 期限: '2026-12-22', 期限の種類: '目安' });
  assert.deepEqual(L.resolveExpiry({ mode: null, name: 'モヤシ', boughtOn: '2026-12-20', estimates }), { 期限: '2026-12-22', 期限の種類: '目安' });
  assert.ok(L.resolveExpiry({ mode: null, name: '鶏むね', boughtOn: '2026-12-20', estimates }).error);
  assert.deepEqual(L.resolveExpiry({ mode: 'none', name: '鶏むね', estimates }), { 期限: '', 期限の種類: 'なし' });
  assert.deepEqual(L.resolveExpiry({ mode: 'date', date: '2026-12-30', name: 'もやし', estimates }), { 期限: '2026-12-30', 期限の種類: '印字' });
});

test('名前の候補と前回の値', () => {
  const stock = [
    { 名前: 'しめじ', 数え方: '袋・パック', 置き場所: '冷凍', 状態: '使い切った', 更新日時: '2026-12-10 10:00' },
    { 名前: 'しいたけ', 数え方: '個数', 置き場所: '冷蔵', 状態: '在庫', 更新日時: '2026-12-11 10:00' }
  ];
  assert.deepEqual(L.nameSuggestions('し', stock, estimates), ['しいたけ', 'しめじ', 'もやし']);
  assert.deepEqual(L.nameSuggestions('シメ', stock, estimates), ['しめじ']);
  assert.deepEqual(L.previousValues('しめじ', stock, estimates), { 名前: 'しめじ', 数え方: '袋・パック', 置き場所: '冷凍' });
  assert.deepEqual(L.previousValues('もやし', stock, estimates), { 名前: 'もやし', 数え方: '袋・パック', 置き場所: '冷蔵' });
});

test('買い物の数量から数を読む', () => {
  assert.equal(L.parseCount('2個'), 2);
  assert.equal(L.parseCount('1/4個'), 1);
  assert.equal(L.parseCount(''), 1);
  assert.equal(L.parseCount('', 'ヨーグルト3個'), 3);
});

test('枠設定', () => {
  assert.deepEqual(L.parseSlot('固定:おにぎり'), { type: '固定', text: 'おにぎり' });
  assert.deepEqual(L.parseSlot('なし'), { type: 'なし', text: '' });
  assert.deepEqual(L.parseSlot('提案'), { type: '提案', text: '' });
  assert.equal(L.nextSlotType('提案'), 'なし');
  assert.equal(L.nextSlotType('なし'), '固定');
  assert.equal(L.nextSlotType('固定'), '提案');
});

test('JAN のチェックデジット', () => {
  assert.equal(L.isValidJan('4901234567894'), true);
  assert.equal(L.isValidJan('4901234567890'), false);
  assert.equal(L.isValidJan('49123456'), true);
});

test('UUID 形式', () => {
  assert.match(L.uuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});
