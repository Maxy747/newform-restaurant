import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { searchMenu, editDistance } from '../menu-search.js';
import { pairsWith } from '../pairings.js';
import { indianMobile } from '../supabase/functions/_shared/phone.js';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const dish = (name, category, extra = {}) => ({ id: name, name, category, diet: 'non-veg', description: '', ...extra });
const menu = [
  dish('Chicken Mandhi', 'mandhi', { description: 'Arabian rice with chicken.' }), dish('BUTTER  CHICKEN', 'chicken'), dish('AFGHANI  AL FAHAM', 'broast_alfaham'),
  dish('Prawns Varattu', 'seafood'), dish('Beef Fry (Ularthiyathu)', 'beef'), dish('Egg Fried Rice', 'fried_rice'),
  dish('Paneer Butter Masala', 'veg', { diet: 'veg' }), dish('Porotta', 'breads', { diet: 'veg' }), dish('Chikku Juice', 'fresh_juices', { diet: 'veg' }),
  dish('Pista Ice Cream', 'ice_cream', { diet: 'veg' }), dish('Fresh Lime', 'fresh_lime', { diet: 'veg' }), dish('Mint Lime', 'fresh_lime', { diet: 'veg' }), dish('Butter Chicken', 'chicken', { id: 'second' }),
];
const found = query => { const { match } = searchMenu(menu, query); return menu.filter(match).map(item => item.name); };

test('an exact search works as before, with no note', () => {
  assert.deepEqual(found('mandhi'), ['Chicken Mandhi']);
  assert.equal(searchMenu(menu, 'mandhi').note, null);
  assert.equal(found('').length, menu.length);
  assert.deepEqual(found('arabian rice'), ['Chicken Mandhi']); // descriptions still count
});

test('one search shows every spelling the menu uses for the same dish', () => {
  const both = [dish('Alfaham Chicken', 'broast_alfaham'), dish('AFGHANI  AL FAHAM', 'broast_alfaham'), dish('Beef Fry', 'beef')];
  for (const typed of ['alfaham', 'al faham']) assert.equal(both.filter(searchMenu(both, typed).match).length, 2, typed);
});

test('misspelled dishes are still found, and the page says so', () => {
  assert.deepEqual(found('mandi'), ['Chicken Mandhi']);
  for (const typed of ['chiken', 'chikken', 'chciken']) assert.ok(found(typed).includes('Chicken Mandhi') && !found(typed).includes('Chikku Juice'), typed);
  for (const [typed, name] of [['chickn', 'Chicken Mandhi'], ['alfaham', 'AFGHANI  AL FAHAM'], ['alfam', 'AFGHANI  AL FAHAM'], ['prons', 'Prawns Varattu'], ['beaf', 'Beef Fry (Ularthiyathu)'], ['panner', 'Paneer Butter Masala'], ['parotta', 'Porotta'], ['buter chiken', 'Butter Chicken']]) assert.ok(found(typed).includes(name), typed);
  assert.match(searchMenu(menu, 'chiken').note, /No exact match for “chiken”/);
});

test('biriyani is not on the menu: say so and show the rice dishes', () => {
  for (const typed of ['biriani', 'biryani', 'chicken biriyani']) {
    assert.deepEqual(found(typed), ['Chicken Mandhi', 'Egg Fried Rice'], typed);
    assert.match(searchMenu(menu, typed).note, /don’t have biriyani/);
  }
  assert.equal(searchMenu([...menu, dish('Chicken Biriyani', 'mandhi')], 'biriyani').note, null);
});

test('unrelated words find nothing', () => {
  for (const typed of ['pizza', 'sushi', 'xyz', '!!', 'zz']) assert.deepEqual(found(typed), [], typed);
  assert.equal(editDistance('chiken', 'chicken'), 1);
  assert.ok(editDistance('abcdef', 'uvwxyz', 2) > 2);
});

test('pairings come from the fixed list, skip missing or sold-out dishes, and keep veg with veg', () => {
  assert.deepEqual(pairsWith(menu[0], menu).map(item => item.name), ['Mint Lime']);
  assert.deepEqual(pairsWith(menu[0], menu.map(item => item.name === 'Mint Lime' ? { ...item, available: false } : item)), []);
  assert.deepEqual(pairsWith(menu.find(item => item.name === 'Porotta'), menu).map(item => item.name), ['Paneer Butter Masala']);
  assert.deepEqual(pairsWith(dish('Tea', 'hot_beverages'), menu), []);
});

test('checkout accepts Indian mobiles only, on the page and on the server', () => {
  for (const good of ['9847012345', '+91 98470 12345', '919847012345', '09847012345', '98470-12345']) assert.equal(indianMobile(good), '9847012345', good);
  for (const bad of ['', null, '12345', '5847012345', '98470123456', '+1 555 010 9999', '9847o12345', '04936 202020']) assert.equal(indianMobile(bad), null, String(bad));
  assert.match(read('orders.js'), /indianMobile\(payload\.customer\.phone\)/);
  assert.match(read('supabase/functions/oms-api/index.ts'), /if\(!indianMobile\(body\.customer\?\.phone\)\)/);
});

test('the menu shows placeholders while loading, and Place order needs a filled cart', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /0 DISHES/);
  assert.match(html, /food-card-skeleton/);
  assert.match(read('orders.js'), /button\.disabled=!status\.open\|\|!getCart\(\)\.length/);
});
