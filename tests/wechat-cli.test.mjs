import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cliCandidates, launchCommand, runWechat, prepareWechatUpload } from '../tools/wechat-devtools.mjs';

async function fixture(t, settings = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'wechat cli '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const script = join(dir, 'fake.mjs');
  const cli = process.platform === 'win32' ? join(dir, 'cli.bat') : script;
  await writeFile(script, `#!/usr/bin/env node
import { appendFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(process.env.CALL_LOG, JSON.stringify(args) + '\\n');
const command = args[0];
if (command === 'upload' && process.env.TEST_RECEIPT)
  writeFileSync(args[args.indexOf('--info-output') + 1], process.env.TEST_RECEIPT);
if (command === 'preview' && process.env.IMAGE_DATA)
  writeFileSync(args[args.indexOf('--qr-output') + 1], Buffer.from(process.env.IMAGE_DATA, 'base64'));
console.log(command === 'islogin' ? process.env.LOGIN : command);
if (process.env.CLI_ERROR) console.error(process.env.CLI_ERROR);
process.exitCode = Number(process.env.EXIT_CODE || 0);
`, { mode: 0o755 });
  if (process.platform === 'win32') {
    await writeFile(cli, '@"' + process.execPath + '" "%~dp0fake.mjs" %*\r\n');
  }
  const project = join(dir, process.platform === 'win32' ? 'game files' : 'game files; $x & name');
  const calls = join(dir, 'calls');
  const messages = [];
  let builds = 0;
  const options = {
    projectDir: project, log: line => messages.push(line),
    env: { ...process.env, WECHAT_DEVTOOLS_CLI: cli, CALL_LOG: calls, LOGIN: '{"login":false}', ...settings },
    buildProject: async (target) => {
      assert.equal(target, project);
      builds++;
    }
  };
  return { dir, project, options, messages, get builds() { return builds; },
    calls: async () => (await readFile(calls, 'utf8')).trim().split('\n').map(line => JSON.parse(line)) };
}

test('正式上传要求登录和官方回执，说明中的标点作为一个参数传入', async t => {
  const f = await fixture(t);
  const receipt = join(f.dir, 'upload.json');
  const send = async () => (await prepareWechatUpload(f.options.env))(f.project, '1.2.3', '一捏，糖壳就碎了', receipt);
  await assert.rejects(send(), /未登录/);
  assert.deepEqual(await f.calls(), [['islogin']]);
  f.options.env.LOGIN = '{"login":true}';
  f.options.env.TEST_RECEIPT = '{}';
  await assert.rejects(send(), /上传回执/);
  f.options.env.TEST_RECEIPT = '{"size":{"total":1024}}';
  await send();
  assert.deepEqual((await f.calls()).at(-1),
    ['upload','--project',f.project,'--version','1.2.3','--desc','一捏，糖壳就碎了','--info-output',receipt]);
});

test('CLI discovery checks the override, per-user applications, system apps and Windows installs', () => {
  assert.deepEqual(cliCandidates('darwin', { WECHAT_DEVTOOLS_CLI: '/an explicit/cli' }, '/home/u'), ['/an explicit/cli']);
  const mac = cliCandidates('darwin', {}, '/home/u');
  assert.ok(mac.includes('/home/u/Applications/wechatwebdevtools.app/Contents/MacOS/cli'));
  assert.ok(mac.includes('/Applications/微信开发者工具.app/Contents/MacOS/cli'));
  const windows = cliCandidates('win32', { ProgramFiles: 'D:\\Program Files' }, 'D:\\Users\\tester');
  assert.ok(windows.includes('D:\\Program Files\\Tencent\\微信web开发者工具\\cli.bat'));
});

test('Windows batch launcher quotes paths with spaces and rejects cmd expansions', () => {
  const cli = 'C:\\Program Files (x86)\\Tencent\\cli.bat';
  const project = 'D:\\my games\\build';
  const cmd = launchCommand(cli, ['open', '--project', project], 'win32');
  assert.equal(cmd.args.at(-1), '""' + cli + '" "open" "--project" "' + project + '""');
  assert.equal(cmd.options.windowsVerbatimArguments, true);
  for (const bad of ['" & echo bad', 'echo%PATH%', '!PATH!', '^escape', 'a\nb']) {
    assert.throws(() => launchCommand(cli, ['open', '--project', bad], 'win32'));
    assert.throws(() => launchCommand(bad + '.bat', ['islogin'], 'win32'));
  }
});

test('open builds and passes a single absolute project path even with shell punctuation', async t => {
  const f = await fixture(t);
  await runWechat('open', f.options);
  assert.equal(f.builds, 1);
  assert.deepEqual(await f.calls(), [['open', '--project', f.project]]);
});

test('doctor distinguishes a working guest session, a logged-in user, and an unknown reply', async t => {
  const f = await fixture(t);
  await runWechat('doctor', f.options);
  assert.match(f.messages.join('\n'), /未登录.*游客/);
  f.options.env.LOGIN = '{"login":true}';
  await runWechat('doctor', f.options);
  assert.match(f.messages.at(-1), /已登录/);
  f.options.env.LOGIN = '✔ islogin';
  await assert.rejects(runWechat('doctor', f.options), /登录状态/);
  assert.equal(f.builds, 0);
  assert.deepEqual(await f.calls(), [['islogin'], ['islogin'], ['islogin']]);
});

test('reports a missing override, propagates official exit codes and catches errors on exit zero', async t => {
  const f = await fixture(t, { CLI_ERROR: 'IDE service port disabled', EXIT_CODE: '42' });
  await assert.rejects(runWechat('doctor', f.options), err => err.exitCode === 42 && /设置.*服务端口/.test(err.message));
  f.options.env.CLI_ERROR = '[error] failed to open project';
  f.options.env.EXIT_CODE = '0';
  await assert.rejects(runWechat('open', f.options), /failed to open project/);
  f.options.env.WECHAT_DEVTOOLS_CLI = join(f.dir, 'missing');
  await assert.rejects(runWechat('doctor', f.options), /WECHAT_DEVTOOLS_CLI/);
});

test('reports the first diagnostic from a multiline CLI error without its stack or other fields', async t => {
  const f = await fixture(t, { CLI_ERROR: [
    '[error] {',
    '  code: 10,',
    "  message: 'Error: 错误 Error: 不存在此 AppID 请检查后重新输入 (code 10)Error: 不存在此 AppID 请检查后重新输入 (code 10)\\n' +",
    "    '    at open (/private/example.js:2:3)',",
    "  token: 'private-token'",
    '}'
  ].join('\r\n') });
  await assert.rejects(runWechat('open', f.options), {
    message: '[error] 不存在此 AppID 请检查后重新输入 (code 10)', exitCode: 1
  });
  f.options.env.CLI_ERROR = "[error] {\n  code: 23,\n  request: {\n    message: 'private-token'\n  }\n}";
  await assert.rejects(runWechat('open', f.options), {
    message: '[error] 微信开发者工具 CLI 返回错误 (code 23)', exitCode: 1
  });
});

test('preview drops old QR codes and requires project AppID, login, and a newly produced image', async t => {
  const f = await fixture(t);
  await mkdir(f.project);
  const config = join(f.project, 'project.config.json');
  const qr = join(f.dir, 'wechat-preview-qr.png');
  const jpg = join(f.dir, 'wechat-preview-qr.jpg');
  await writeFile(qr, 'stale');
  await writeFile(jpg, 'stale');
  await writeFile(config, JSON.stringify({ isGameTourist: true, appid: 'wx0123456789abcdef' }));
  await assert.rejects(runWechat('preview', f.options), /AppID/);
  await assert.rejects(readFile(qr), { code: 'ENOENT' });
  await assert.rejects(readFile(jpg), { code: 'ENOENT' });
  await writeFile(config, JSON.stringify({ appid: 'wx0123456789abcdef' }));
  await assert.rejects(runWechat('preview', f.options), /登录/);
  assert.deepEqual(await f.calls(), [['islogin']]);
  f.options.env.LOGIN = '{"login":true}';
  await assert.rejects(runWechat('preview', f.options), /二维码/);
  await assert.rejects(readFile(qr), { code: 'ENOENT' });
  f.options.env.IMAGE_DATA = 'iVBORw0KGgo=';
  await assert.rejects(runWechat('preview', f.options), /PNG/);
  await assert.rejects(readFile(qr), { code: 'ENOENT' });
  f.options.env.IMAGE_DATA = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jY6kAAAAASUVORK5CYII=';
  await runWechat('preview', f.options);
  const args = (await f.calls()).at(-1);
  assert.deepEqual(args.slice(0, 6), ['preview', '--project', f.project, '--qr-format', 'image', '--qr-output']);
  assert.equal(args.length, 7);
  assert.deepEqual(await readFile(qr), Buffer.from(f.options.env.IMAGE_DATA, 'base64'));
  assert.ok(f.messages.at(-1).endsWith(qr));
  const damaged = Buffer.from(f.options.env.IMAGE_DATA, 'base64');
  damaged[damaged.length - 1] ^= 1;
  f.options.env.IMAGE_DATA = damaged.toString('base64');
  await assert.rejects(runWechat('preview', f.options), /PNG/);
  await assert.rejects(readFile(qr), { code: 'ENOENT' });
});

test('preview saves JPEG output as .jpg and rejects a damaged JPEG', async t => {
  const f = await fixture(t, { LOGIN: '{"login":true}' });
  await mkdir(f.project);
  await writeFile(join(f.project, 'project.config.json'), JSON.stringify({ appid: 'wx0123456789abcdef' }));
  const png = join(f.dir, 'wechat-preview-qr.png');
  const jpg = join(f.dir, 'wechat-preview-qr.jpg');
  await writeFile(png, 'stale');
  // A 2 × 2 white JFIF image, independent of a live WeChat QR code.
  const jpeg = Buffer.from('/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAyAP/bAEMACAQEBAQEBQUFBQUFBgYGBgYGBgYGBgYGBgYGBgcHBwgICAcHBwYGBwcICAgICQkJCAgICAkJCgoKDAwLCw4ODhERFP/EAEsAAQEAAAAAAAAAAAAAAAAAAAAHAQEAAAAAAAAAAAAAAAAAAAAAEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAAgACAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8Av4AP/9k=', 'base64');
  f.options.env.IMAGE_DATA = jpeg.toString('base64');
  await runWechat('preview', f.options);
  assert.deepEqual(await readFile(jpg), jpeg);
  assert.ok(f.messages.at(-1).endsWith(jpg));
  await assert.rejects(readFile(png), { code: 'ENOENT' });
  for (const damaged of [jpeg.subarray(0, -1), jpeg.subarray(1)]) {
    f.options.env.IMAGE_DATA = damaged.toString('base64');
    await assert.rejects(runWechat('preview', f.options), /JPEG/);
    await assert.rejects(readFile(jpg), { code: 'ENOENT' });
  }
});
