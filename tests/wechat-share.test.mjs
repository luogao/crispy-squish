import assert from 'node:assert/strict';
import test from 'node:test';
import {toys} from '../src/toys.js';
import {createWechatShare} from '../src/wechat/share.js';

test('the in-game button and WeChat menu share the toy selected at the moment of sharing', () => {
  let selected = 'berry', menu, menuOptions, card, removed;
  const share = createWechatShare({
    onShareAppMessage(fn) { menu = fn; },
    offShareAppMessage(fn) { removed = fn; },
    showShareMenu(options) { menuOptions = options; },
    shareAppMessage(options) { card = options; }
  }, () => selected);
  assert.equal(share.supported, true);
  assert.deepEqual(menuOptions.menus, ['shareAppMessage']);
  assert.equal(menuOptions.withShareTicket, false);
  for (const toy of toys) {
    selected = toy.id;
    assert.equal(share.open(), true);
    assert.ok(card.title.includes(toy.name));
    assert.equal(card.query, 'toy=' + toy.id);
    assert.equal(card.imageUrl, 'thumbs/' + toy.id + '.png');
    assert.equal(card.toCurrentGroup, false);
    assert.deepEqual(menu(), card);
  }
  share.dispose();
  assert.equal(removed, menu);
  assert.equal(share.open(), false);
});

test('cold launch and duplicate show events apply a shared toy only once per visit', () => {
  const entry = toy => ({scene: 1007, query: {toy}});
  const share = createWechatShare({getLaunchOptionsSync: () => entry('peach')}, () => 'berry');
  assert.equal(share.initialToyId, 'peach');
  assert.equal(share.onShow(entry('peach')), null);
  assert.equal(share.onShow(entry('peach')), null);
  share.onHide();
  assert.deepEqual(share.onShow(entry('mandarin')), {id:'mandarin', sameCard:false});
  assert.equal(share.onShow(entry('mandarin')), null);
  share.onHide();
  assert.deepEqual(share.onShow(entry('mandarin')), {id:'mandarin', sameCard:true});
  share.dispose();
  assert.equal(share.onShow(entry('berry')), null);
});

test('an ordinary return or cancelled share preserves the current toy', () => {
  let current = 'peach';
  const previous = {scene: 1007, query: {toy: 'peach'}};
  const wx = {getLaunchOptionsSync: () => previous, shareAppMessage() {}};
  const share = createWechatShare(wx, () => current);
  assert.equal(share.initialToyId, 'peach');
  current = 'matcha';
  share.open();
  share.onHide();
  assert.equal(share.onShow(previous), null);
  share.onHide();
  assert.equal(share.onShow({scene: 1001, query: {}}), null);
  share.onHide();
  assert.deepEqual(share.onShow(previous), {id:'peach', sameCard:false});
});

test('malformed entries, unsupported hosts and native API failures are safe', () => {
  const missing = createWechatShare({}, () => 'berry');
  assert.equal(missing.initialToyId, null);
  assert.equal(missing.supported, false);
  assert.equal(missing.open(), false);
  for (const toy of ['constructor', '../peach', ['peach'], 17, '', null]) {
    missing.onHide();
    assert.equal(missing.onShow({query: {toy}}), null);
  }
  const fail = () => { throw new Error('unavailable'); };
  const broken = createWechatShare({
    getLaunchOptionsSync: fail, shareAppMessage: fail, showShareMenu: fail, onShareAppMessage: fail
  }, () => 'peach');
  assert.equal(broken.initialToyId, null);
  assert.equal(broken.open(), false);
  broken.dispose();
});

test('selected coatings travel with the card while legacy and unknown coatings open the original shell', () => {
  let card;
  const share = createWechatShare({
    shareAppMessage(options) { card = options; },
    getLaunchOptionsSync: () => ({query:{toy:'peach',coating:'sugar'}})
  }, () => 'peach', () => 'chocolate');
  assert.equal(share.initialCoating, 'sugar');
  share.open();
  assert.ok(card.title.includes('巧克力壳'));
  assert.equal(card.query, 'toy=peach&coating=chocolate');
  assert.equal(card.imageUrl, 'thumbs/peach.png');
  share.onHide();
  assert.equal(share.onShow({query:{toy:'peach',coating:'sugar'}}), null);
  share.onHide();
  assert.deepEqual(share.onShow({query:{toy:'peach',coating:'chocolate'}}), {id:'peach',coating:'chocolate',sameCard:false});
  const legacy = createWechatShare({getLaunchOptionsSync: () => ({query:{toy:'peach',coating:'invalid'}})}, () => 'peach');
  assert.equal(legacy.initialCoating, 'default');
  assert.equal(legacy.onShow({query:{toy:'peach'}}), null);
});
