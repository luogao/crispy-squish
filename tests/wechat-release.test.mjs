import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { release, parseRelease } from '../tools/wechat-release.mjs';
import { createPortal, readVersions, reviewForm } from '../tools/wechat-portal.mjs';

const appid = 'wx0123456789abcdef';
const online = { version: '1.2.0', time: '2026-12-12 10:00:00' };
const dev = { version: '1.2.1', time: '2026-12-12 12:00:00', notes: '优化糖壳', enabled: true };
const review = { ...dev, status: '审核中' };
const args = ['submit', dev.version, '--notes', dev.notes, '--short', '糖壳更新'];
const live = parseRelease([...args, '--execute']);

async function fixture(t) {
  const log = [];
  const dir = await mkdtemp(join(tmpdir(), 'wx-submit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const state = { online, dev: null, review: null };
  const deps = {
    dir,
    appid,
    status: async () => ({ ...state }),
    build: async () => {
      log.push('build');
      return 'hash';
    },
    upload: async () => {
      log.push('upload');
      state.dev = dev;
    },
    submit: async () => {
      log.push('submit');
      state.review = review;
    }
  };
  return { deps, log, state };
}

test('无参数只查状态，预演和非法参数都不会写入', async (t) => {
  const { deps, log } = await fixture(t);
  assert.equal(parseRelease([]).action, 'status');
  for (const input of [
    ['status', '--execute'],
    ['publish'],
    ['submit', '../', '--notes', 'a'],
    [...args, '--typo'],
    ['submit', '2.0.0', '--notes', ' '],
    [...args, '--short', '重复']
  ])
    assert.throws(() => parseRelease(input));
  assert.equal((await release(parseRelease(args), deps)).result, 'dry-run');
  assert.deepEqual(log, []);
  assert.deepEqual(await readdir(deps.dir), []);
});

test('上传、精确回读、一次送审，重复运行不会再发', async (t) => {
  const { deps, log } = await fixture(t);
  const result = await release(live, deps);
  assert.equal(result.review.status, '审核中');
  assert.deepEqual(log, ['build', 'upload', 'submit']);
  assert.equal((await release(live, deps)).result, 'already-in-review');
  assert.deepEqual(log, ['build', 'upload', 'submit']);
  const receipt = await readFile(join(deps.dir, dev.version, 'release.json'), 'utf8');
  assert.ok(!receipt.includes(appid));
  assert.equal(JSON.parse(receipt).phase, 'verified');
  assert.deepEqual(JSON.parse(receipt).originalOnline, online);
});

test('不确定的旧版本也阻止换号预演和执行，损坏的记录不能绕过检查', async (t) => {
  const { deps, log } = await fixture(t);
  deps.upload = async () => {
    throw Error('timeout');
  };
  await assert.rejects(release(live, deps), /timeout/);
  const newer = { ...live, version: '1.2.2' };
  await assert.rejects(release({ ...newer, execute: false }, deps), /未确认/);
  await assert.rejects(release(newer, deps), /未确认/);
  await writeFile(join(deps.dir, dev.version, 'release.json'), '{');
  await assert.rejects(release(newer, deps), /损坏/);
  assert.deepEqual(log, ['build']);
});

test('拒审、在审冲突、旧版本或同号未知开发包均停止', async (t) => {
  const { deps, state, log } = await fixture(t);
  for (const change of [
    { review: { ...review, status: '审核不通过' } },
    { review: { ...review, version: '2.0.0' } },
    { dev },
    { online: { ...online, version: '1.3.0' } }
  ]) {
    Object.assign(state, { review: null, dev: null, online }, change);
    await assert.rejects(release(live, deps));
  }
  assert.deepEqual(log, []);
});

test('上传后备注不符、提审后无回执、上传超时或新审核插入，都不能盲重试', async (t) => {
  for (const kind of ['changed', 'missing', 'timeout', 'race']) {
    const { deps, state, log } = await fixture(t);
    if (kind === 'changed')
      deps.upload = async () => {
        log.push('upload');
        state.dev = { ...dev, notes: '别的包' };
      };
    if (kind === 'missing')
      deps.submit = async () => {
        log.push('submit');
      };
    if (kind === 'timeout')
      deps.upload = async () => {
        log.push('upload');
        throw Error('timeout');
      };
    if (kind === 'race')
      deps.build = async () => {
        log.push('build');
        state.review = { ...review, version: '2.0.0' };
        return 'hash';
      };
    await assert.rejects(release(live, deps));
    const first = log.slice();
    await assert.rejects(release(live, deps));
    assert.deepEqual(log, first);
    assert.deepEqual(
      first,
      kind === 'race' ? ['build'] : kind === 'missing' ? ['build', 'upload', 'submit'] : ['build', 'upload']
    );
  }
});

test('并行命令不会重复上传', async (t) => {
  const { deps, log } = await fixture(t);
  await Promise.allSettled([release(live, deps), release(live, deps)]);
  assert.equal(log.filter((x) => x === 'upload').length, 1);
  assert.equal(log.filter((x) => x === 'submit').length, 1);
});

test('离线 Chrome 回放微信页面，隔离线上/审核/开发，验证表单和二次提醒', async (t) => {
  const browser = await chromium.launch({ channel: 'chromium' });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  // Intercept every navigation and serve only synthetic local HTML, even on the official origins.
  await context.route('**/*', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset=utf-8>' })
  );
  await page.goto('https://mp.weixin.qq.com/wxamp/wacodepage/getcodepage');
  const game = '脆皮捏捏游乐场';
  const field = (name, value) =>
    '<div class="simple_preview_item"><label>' +
    name +
    '</label><p class="simple_preview_value">' +
    value +
    '</p></div>';
  const row = (item, label, other = '') =>
    '<div class="code_version_log">' + field('版本号', item.version) + field(label, item.time) + other + '</div>';
  const section = (key, title, body) =>
    '<section class="code_version_' + key + '"><h4>' + title + '</h4>' + body + '</section>';
  const markup =
    '<div class="account_info">' +
    game +
    '</div>' +
    section('online', '线上版本', row(online, '发布时间')) +
    section('test', '审核版本', '你暂无提交审核的版本或者版本已发布上线') +
    section(
      'dev',
      '开发版本',
      row(dev, '提交时间', field('项目备注', dev.notes) + '<button onclick="window.clicked=true">提交审核</button>')
    );
  await page.setContent(markup);
  const run = (fn, ...a) => page.evaluate('(' + fn + ')(...' + JSON.stringify(a) + ')');
  const expected = { online, review: null, dev };
  assert.equal(await run(readVersions, '其他账号', expected, true), null);
  assert.equal(await run(readVersions, game, { ...expected, dev: { ...dev, time: online.time } }, true), null);
  assert.deepEqual(await run(readVersions, game), expected);
  const number = page.locator('.code_version_dev p').first();
  await number.evaluate((el) => (el.innerText = '2.0.0'));
  assert.equal(await run(readVersions, game, expected, true), null);
  assert.equal(await page.evaluate(() => !!window.clicked), false);
  await number.evaluate((el, v) => (el.innerText = v), dev.version);
  assert.deepEqual(await run(readVersions, game, expected, true), expected);
  assert.equal(await page.evaluate(() => window.clicked), true);
  await page.setContent(
    markup.replace(
      '你暂无提交审核的版本或者版本已发布上线',
      row(dev, '提交审核时间', '<span class="status_tag">审核中</span>')
    )
  );
  assert.equal((await run(readVersions, game)).review.status, '审核中');
  assert.equal(await run(readVersions, game, expected, true), null);
  await page.goto('https://game.weixin.qq.com/cgi-bin/minigame/static/minigame_verify/submitVerify.html');
  const form =
    '<div>网络类型 单机</div><div>《单机承诺函》已签署</div><div>当前状态： 已完善</div>' +
    '<input class="drop-selected" readonly><li class="dropdown_data_item"><span onclick="document.querySelector(\'input\').value=this.innerText">Three.js</span></li>' +
    '<input type="text" value="test@example.invalid"><textarea placeholder="填写版本更新的游戏内容" oninput="document.querySelector(\'p\').innerText=\'已输入 \'+this.value.length+\' /300个字\'"></textarea><p></p>' +
    '<input placeholder="请填写你的版本更新信息"><label><input type=radio checked>不加急</label><label><input type=radio>加急</label>' +
    '<button onclick="this.innerText=\'已点击\'">提交</button>';
  const act = (step) => run(reviewForm, step, dev.notes, live.short);
  for (const bad of [
    form.replace('已完善', '未完善'),
    form.replace('test@example.invalid', ''),
    form.replace('checked', '')
  ]) {
    await page.setContent(bad);
    assert.equal(await act('fill'), false);
  }
  await page.setContent(form);
  assert.equal(await act('fill'), true);
  assert.equal(await act('fill'), false);
  assert.equal(await run(reviewForm, 'submit', '不同的说明', live.short), false);
  assert.equal(await act('submit'), true);
  assert.equal(await page.locator('button').innerText(), '已点击');
  await page.evaluate(() =>
    document.body.insertAdjacentHTML(
      'beforeend',
      '<aside><b></b><div class="dialog_ft">取消<a class="btn_primary">继续提交</a></div></aside>'
    )
  );
  assert.equal(await act('confirm'), false);
  await page.evaluate(() =>
    document.body.insertAdjacentText('beforeend', '小游戏隐私合规开发指南 如已完成配置，请忽略')
  );
  assert.equal(await act('confirm'), false);
  const known =
    '如果你的小游戏涉及处理用户个人信息行为，你可以参考《小游戏隐私合规开发指南》 完善隐私保护指引的配置及曝光、用户授权结果的上报，否则你的运营能力将可能受到影响。如已完成配置，请忽略。';
  await page.locator('aside b').evaluate((e, s) => (e.innerText = s), known + '需另付费');
  assert.equal(await act('confirm'), false);
  await page.locator('aside b').evaluate((e, s) => (e.innerText = s), known);
  assert.equal(await act('confirm'), true);

  // Drive the real portal adapter through both synthetic windows without using a live login.
  const parent = await context.newPage();
  await parent.goto('https://mp.weixin.qq.com/wxamp/wacodepage/getcodepage');
  const popup = 'https://mp.weixin.qq.com/wxamp/frame/pluginRedirect/pluginRedirect';
  const parentTab = { id: 3, active: true, url: parent.url() };
  let tabs, opener;
  const fake = async (cmd, ...args) => {
    const child = args.at(-1).endsWith('-form');
    if (cmd === 'chrome') return tabs;
    if (cmd === 'frames') return [{ name: 'js_iframe', index: 0, url: page.url() }];
    if (cmd === 'eval') {
      if (child && !args.includes('--frame')) return popup;
      return (child ? page : parent).evaluate(args[0]);
    }
    if (cmd === 'click' && args[0] !== '--text') {
      assert.equal(await parent.evaluate(() => window.clicked), true);
      tabs = [parentTab, { id: 4, active: true, url: popup, openerTabId: opener }];
    }
  };
  for (opener of [88, 3]) {
    tabs = [parentTab];
    await parent.setContent(
      markup +
        '<div class="code_submit_dialog"><div class="weui-desktop-dialog"><button class="weui-desktop-btn_primary">下一步</button></div></div>'
    );
    await page.setContent(form);
    await page.evaluate((msg) => {
      document.body.insertAdjacentText('beforeend', '是否审核加急');
      document.querySelector('button').onclick = () => {
        document.body.insertAdjacentHTML(
          'beforeend',
          '<aside>' + msg + '<div class="dialog_ft">取消<a class="btn_primary">继续提交</a></div></aside>'
        );
        document.querySelector('aside a').onclick = () => (document.body.innerText = '提交成功');
      };
    }, known);
    const portal = createPortal(appid, true, fake);
    if (opener === 88) {
      await assert.rejects(portal.submit(expected, live), /未确认/);
      assert.equal(await page.locator('textarea').inputValue(), '');
    } else {
      await portal.submit(expected, live);
      assert.equal(await page.locator('body').innerText(), '提交成功');
    }
  }
});

test('错号只读到 AppID 就停止，不打开提审。只读模式无法点击', async () => {
  const calls = [];
  const fake = async (cmd, ...args) => {
    calls.push([cmd, args[1]]);
    if (cmd === 'eval') return args[0].includes('devprofile') ? 'wx0000000000000000' : '脆皮捏捏游乐场';
  };
  const portal = createPortal(appid, false, fake);
  await assert.rejects(portal.status(), /AppID/);
  assert.deepEqual(
    calls.filter(([key]) => key === 'click'),
    [['click', '开发管理']]
  );
  const count = calls.length;
  await assert.rejects(portal.submit({ online, dev, review: null }, live), /不匹配/);
  assert.equal(calls.length, count);
});
