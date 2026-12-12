import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';

export const game = '脆皮捏捏游乐场';
export const versionPattern = /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/;
export class PortalStop extends Error {
  name = 'PortalStop';
}
const ensure = (ok, message) => {
  if (!ok) throw new PortalStop(message);
};
const origin = 'https://mp.weixin.qq.com';
const codePage = '/wxamp/wacodepage/getcodepage';
const redirect = '/wxamp/frame/pluginRedirect/pluginRedirect';
const frameUrl = 'https://game.weixin.qq.com/cgi-bin/minigame/static/minigame_verify/submitVerify.html';

// The portal mounts empty fields before loading their values. Wait for a populated
// field, not just its label. No refresh or repeated requests on a login failure.
function observe(read, ms = 15000) {
  return new Promise((resolve) => {
    const end = (value) => {
      clearTimeout(timer);
      observer.disconnect();
      resolve(value);
    };
    const test = () => {
      const value = read();
      if (value) end(value);
    };
    const observer = new MutationObserver(test);
    const timer = setTimeout(() => end(null), ms);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
    test();
  });
}
const ready = (expression) => '(' + observe + ')(()=>(' + expression + '))';

// Functions below run against rendered controls, never cookies, API responses or page globals.
export function readVersions(name, expected, openReview = false) {
  const visible = (e) => e.offsetWidth > 0 && e.offsetHeight > 0 && getComputedStyle(e).visibility === 'visible';
  if (
    location.origin !== 'https://mp.weixin.qq.com' ||
    location.pathname !== '/wxamp/wacodepage/getcodepage' ||
    document.querySelector('.account_info')?.innerText.trim() !== name
  )
    return null;
  const result = {};
  for (const [id, key, title] of [
    ['online', 'online', '线上版本'],
    ['test', 'review', '审核版本'],
    ['dev', 'dev', '开发版本']
  ]) {
    const section = document.querySelector('.code_version_' + id);
    if (!section || !visible(section) || section.querySelector('h4')?.innerText.trim() !== title) return null;
    const rows = [...section.querySelectorAll('.code_version_log')].filter(visible);
    if (
      !rows.length &&
      key !== 'online' &&
      (key === 'dev' ? /暂无.*开发版本/ : /暂无提交审核的版本/).test(section.innerText)
    ) {
      result[key] = null;
      continue;
    }
    if (rows.length !== 1) return null;
    const row = rows[0];
    const fields = Object.fromEntries(
      [...row.querySelectorAll('.simple_preview_item')]
        .filter(visible)
        .map((el) => [
          el.querySelector('label')?.innerText.trim(),
          el.querySelector('.simple_preview_value')?.innerText.trim()
        ])
    );
    const info = {
      version: fields['版本号'],
      time: fields[{ online: '发布时间', review: '提交审核时间', dev: '提交时间' }[key]]
    };
    if (key === 'review') info.status = row.querySelector('.status_tag')?.innerText.trim();
    if (key === 'dev') {
      const buttons = [...row.querySelectorAll('button')].filter(
        (b) =>
          visible(b) &&
          b.innerText.trim() === '提交审核' &&
          !b.disabled &&
          !b.classList.contains('weui-desktop-btn_disabled')
      );
      info.enabled = buttons.length === 1;
      info.notes = fields['项目备注'];
      if (expected) {
        if (
          !info.enabled ||
          result.review ||
          result.online.version !== expected.online.version ||
          result.online.time !== expected.online.time ||
          info.version !== expected.dev.version ||
          info.time !== expected.dev.time ||
          info.notes !== expected.dev.notes
        )
          return null;
        // Validate and act synchronously. Vue can reuse this button for a different build.
        if (openReview) buttons[0].click();
      }
    }
    result[key] = info;
  }
  return expected && !result.dev ? null : result;
}

export function reviewForm(step, notes, short) {
  if (
    location.origin + location.pathname !==
    'https://game.weixin.qq.com/cgi-bin/minigame/static/minigame_verify/submitVerify.html'
  )
    return false;
  const text = document.body.innerText;
  const only = (s, match = () => true) => {
    const a = [...document.querySelectorAll(s)].filter((e) => e.offsetWidth && !e.disabled && match(e));
    return a.length === 1 ? a[0] : null;
  };
  const engine = only('input.drop-selected[readonly]');
  const details = only('textarea', (e) => e.placeholder.startsWith('填写版本更新的游戏内容'));
  const headline = only('input[placeholder="请填写你的版本更新信息"]');
  const email = only('input[type=text]', (e) => !e.placeholder && /^\S+@\S+\.\S+$/.test(e.value));
  const radio = document.querySelectorAll('input[type=radio]');
  if (
    !text.includes('《单机承诺函》已签署') ||
    !/网络类型\s+单机/.test(text) ||
    !/当前状态：\s*已完善/.test(text) ||
    !details ||
    !email ||
    !engine ||
    (short && !headline) ||
    radio.length !== 2 ||
    !radio[0].checked ||
    !radio[0].parentElement.innerText.includes('不加急')
  )
    return false;
  if (step === 'fill') {
    if (details.value || headline?.value || (engine.value && engine.value !== 'Three.js')) return false;
    if (!engine.value) {
      engine.click();
      const item = only('li.dropdown_data_item', (e) => e.innerText.trim() === 'Three.js');
      if (!item) return false;
      item.querySelector('span').click();
    }
    for (const [el, value] of [
      [details, notes],
      [headline, short]
    ])
      if (value) {
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    return true;
  }
  if (
    engine.value !== 'Three.js' ||
    details.value !== notes ||
    headline?.value !== (short || '') ||
    !text.includes('已输入 ' + notes.length + ' /300')
  )
    return false;
  const dialog = only('.dialog_ft a.btn_primary', (e) => e.innerText.trim() === '继续提交');
  if (step === 'confirm') {
    const footer = only('.dialog_ft');
    if (!dialog || !footer?.contains(dialog)) return false;
    const message = footer.parentElement.innerText.replace(/\s+/g, '');
    const known =
      '如果你的小游戏涉及处理用户个人信息行为，你可以参考《小游戏隐私合规开发指南》完善隐私保护指引的配置及曝光、用户授权结果的上报，否则你的运营能力将可能受到影响。如已完成配置，请忽略。';
    if (message !== '关闭' + known + '取消继续提交' && message !== known + '取消继续提交') return false;
    dialog.click();
    return true;
  }
  const submit = only('button', (e) => e.innerText.trim() === '提交');
  if (step !== 'submit' || dialog || !submit) return false;
  submit.click();
  return true;
}

async function browser(...args) {
  try {
    const { stdout } = await promisify(execFile)('opencli', ['browser', ...args], {
      timeout: 35_000,
      maxBuffer: 4 * 1024 * 1024
    });
    const output = JSON.parse(stdout);
    if (output.ok) return output.data;
  } catch {
    /* Do not echo subprocess args, browser URLs or raw errors. */
  }
  throw new PortalStop(
    'OpenCLI 未完成 ' + args[0] + ' 操作。请检查 Chrome 扩展、页面状态与登录，先查状态再决定下一步。'
  );
}

export function createPortal(appid, foreground = false, transport = browser) {
  const session = 'squish-' + randomUUID();
  const action = (...args) => transport(...args, '--session', session);
  const evaluate = (js) => action('eval', js);
  const versions = (expected, click = false) =>
    evaluate('(' + readVersions + ')(' + JSON.stringify(game) + ',' + JSON.stringify(expected) + ',' + click + ')');
  const wait = (text) => action('wait', 'text', text, '--timeout', '22000');
  const mismatch = '公众平台账号、AppID 或页面结构不匹配，已停止。';
  const uncertain = '审核页面或结果未确认，请人工核对版本管理，不要重复提交。';
  let opened = false;
  async function status() {
    await action('open', origin + '/', '--window', foreground ? 'foreground' : 'background');
    opened = true;
    await wait('开发管理').catch(() => {
      throw new PortalStop('请在 Chrome 登录微信公众平台，选择「' + game + '」。');
    });
    ensure(
      (await evaluate(
        ready(
          "location.origin==='https://mp.weixin.qq.com' && document.querySelector('.account_info')?.innerText.trim()"
        )
      )) === game,
      mismatch
    );
    await action('click', '--text', '开发管理');
    await wait('AppID(小程序ID)');
    const id = await evaluate(
      ready(`location.origin==='https://mp.weixin.qq.com' &&
      location.pathname==='/wxamp/devprofile/get_profile' &&
      [...document.querySelectorAll('td')].filter(e=>e.offsetWidth &&
        e.previousElementSibling?.innerText.trim()==='AppID(小程序ID)').map(e=>e.innerText.trim()).join(',')`)
    );
    ensure(id === appid, '微信工程 AppID 与公众平台不一致，或 AppID 未加载。');
    await action('click', '--text', '版本管理');
    await wait('开发版本');
    const state = await evaluate(ready('(' + readVersions + ')(' + JSON.stringify(game) + ')'));
    ensure(
      state?.online &&
        Object.values(state).every(
          (s) => !s || (versionPattern.test(s.version) && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s.time))
        ),
      mismatch
    );
    if (state.review) ensure(/^[\u4e00-\u9fa5]{2,12}$/.test(state.review.status || ''), mismatch);
    return state;
  }

  async function submit(expected, { notes, short }) {
    ensure(foreground && !expected.review && expected.dev?.notes === notes, mismatch);
    const tabs = async () => {
      const data = await transport('chrome', 'call', 'tabs.query', '[{"url":"https://mp.weixin.qq.com/*"}]');
      return Array.isArray(data) ? data : data.result;
    };
    const before = await tabs();
    const parents = before.filter((t) => t.active && t.url && new URL(t.url).pathname === codePage);
    ensure(parents.length === 1 && (await evaluate('document.hasFocus()')), '请保持版本管理页在前台。');
    ensure(await versions(expected, true), mismatch);
    await wait('已阅读并了解平台审核规则');
    await action('click', '--text', '已阅读并了解平台审核规则');
    // A real Chrome click is required for the new window. DOM click() is popup-blocked.
    const next =
      '.code_submit_dialog .weui-desktop-dialog button.weui-desktop-btn_primary:not(.weui-desktop-btn_disabled)';
    ensure(
      await evaluate(
        "(()=>{const a=document.querySelectorAll('" +
          next +
          "');return a.length===1 && a[0].offsetWidth>0 && a[0].innerText.trim()==='下一步'})()"
      ),
      uncertain
    );
    ensure(await versions(expected), mismatch);
    await action('click', next);
    const child = (...args) => transport(...args, '--session', session + '-form');
    await child('bind');
    try {
      await child('wait', 'selector', 'iframe#js_iframe', '--timeout', '15000');
      const formUrl = await child('eval', 'location.href');
      const popup = (await tabs()).filter(
        (t) =>
          t.active && t.openerTabId === parents[0].id && t.url === formUrl && !before.some((old) => old.id === t.id)
      );
      ensure(popup.length === 1 && new URL(formUrl).pathname === redirect, uncertain);
      const frames = await child('frames');
      const frame = frames.filter((f) => f.name === 'js_iframe' && f.url.split(/[?#]/)[0] === frameUrl);
      ensure(frame.length === 1, uncertain);
      const read = (js) => child('eval', js, '--frame', String(frame[0].index));
      const run = async (step) =>
        ensure(
          (await read(
            '(' + reviewForm + ')(' + [step, notes, short].map((s) => JSON.stringify(s || '')).join(',') + ')'
          )) === true,
          uncertain
        );
      const until = (pattern) => read(ready(pattern + '.test(document.body.innerText)'));
      ensure(await until(/是否审核加急/), uncertain);
      await run('fill');
      ensure(await versions(expected), mismatch);
      await run('submit');
      ensure(await until(/继续提交|提交成功/), uncertain);
      if (!(await read("document.body.innerText.includes('提交成功')"))) {
        ensure(await versions(expected), mismatch);
        await run('confirm');
        ensure(await until(/提交成功/), uncertain);
      }
      await read(
        "Array.from(document.querySelectorAll('button,a')).find(e=>e.innerText.trim()==='关闭页面')?.click()"
      ).catch(() => {});
    } finally {
      await child('unbind').catch(() => {});
    }
  }
  return {
    status,
    submit,
    close: async () => {
      if (opened) await action('close').catch(() => {});
    }
  };
}
