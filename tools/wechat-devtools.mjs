import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, readFile, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, posix, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

const defaultProject = fileURLToPath(new URL('../dist/wechatgame', import.meta.url));
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');
const jpegSignature = Buffer.from('ffd8ff', 'hex');
const jpegStartOfScan = Buffer.from('ffda', 'hex');
const jpegEnd = Buffer.from('ffd9', 'hex');

function previewImageExtension(bytes) {
  if (bytes.subarray(0, 8).equals(pngSignature) && bytes.toString('ascii', 12, 16) === 'IHDR'
    && bytes.subarray(-12).equals(pngEnd)) return '.png';
  if (bytes.subarray(0, 3).equals(jpegSignature) && bytes.includes(jpegStartOfScan)
    && bytes.subarray(-2).equals(jpegEnd)) return '.jpg';
  throw new Error('官方 CLI 未返回完整的 PNG 或 JPEG 预览二维码。');
}

export function cliCandidates(platform, env, home) {
  const path = platform === 'win32' ? win32 : posix;
  if (env.WECHAT_DEVTOOLS_CLI) return [path.resolve(env.WECHAT_DEVTOOLS_CLI)];
  if (platform === 'darwin') {
    const names = ['wechatwebdevtools', '微信开发者工具', '微信web开发者工具', 'WeChatDevTools', 'WeChat DevTools', 'WeChat Developer Tools'];
    return [posix.join(home, 'Applications'), '/Applications'].flatMap(root =>
      names.map(name => posix.join(root, name + '.app', 'Contents/MacOS/cli')));
  }
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && win32.join(env.LOCALAPPDATA, 'Programs'),
      'C:\\Program Files (x86)', 'C:\\Program Files'].filter(Boolean);
    return [...new Set(roots)].flatMap(root => ['微信开发者工具', '微信web开发者工具', 'WeChat DevTools', 'wechatwebdevtools']
      .flatMap(name => [win32.join(root, 'Tencent', name, 'cli.bat'), win32.join(root, name, 'cli.bat')]));
  }
  return [];
}

async function findCli(env) {
  for (const cli of cliCandidates(process.platform, env, homedir())) {
    try {
      if (!(await stat(cli)).isFile()) continue;
      await access(cli, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
      return cli;
    } catch (error) {
      if (!['ENOENT', 'EACCES', 'ENOTDIR'].includes(error.code)) throw error;
    }
  }
  throw new Error(env.WECHAT_DEVTOOLS_CLI
    ? 'WECHAT_DEVTOOLS_CLI 指定的文件不存在或无法执行：' + env.WECHAT_DEVTOOLS_CLI
    : '未找到微信开发者工具 CLI。请安装官方开发者工具，自定义安装位置可用 WECHAT_DEVTOOLS_CLI 指定 cli 或 cli.bat 的完整路径。');
}

export function launchCommand(cli, args, platform = process.platform) {
  if (platform !== 'win32' || !/\.(bat|cmd)$/i.test(cli)) return { file: cli, args, options: {} };
  // Batch files pass through cmd.exe and can expand %variables% even inside quotes.
  const words = [cli, ...args];
  if (words.some(word => /["%!^&|<>\x00-\x1f]/.test(word))) {
    throw new Error('Windows 批处理无法安全传递这个路径。请将项目和开发者工具放在路径只含文字、空格、括号或普通文件名字符的位置。');
  }
  const command = '"' + words.map(word => '"' + word + '"').join(' ') + '"';
  return {
    file: win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe'),
    args: ['/d', '/v:off', '/s', '/c', command], options: { windowsVerbatimArguments: true }
  };
}

function officialErrorMessage(output) {
  const marker = /\[error\][^\r\n]*/i.exec(output);
  if (!marker || !/^\[error\]\s*\{\s*$/i.test(marker[0])) return marker?.[0];

  // The CLI prints an inspected object. Read only its numeric code and first message string.
  const body = output.slice(marker.index + marker[0].length).split(/^\S/m, 1)[0];
  const indent = body.match(/^[ \t]+(?=\S)/m)?.[0] || '';
  const fields = body.replace(new RegExp('^' + indent, 'gm'), '');
  const code = fields.match(/^code:[ \t]*(-?\d+),?[ \t]*\r?$/m)?.[1];
  const quoted = fields.match(/^message:[ \t]*(["'])((?:\\.|(?!\1)[^\\\r\n])*)\1/m);
  const diagnostic = quoted?.[2].split(/\\[rn]/, 1)[0]
    .replace(/^(?:(?:错误[ \t]+)?Error:[ \t]*)+/i, '')
    .replace(/(\(code -?\d+\))\s*Error:.*$/i, '$1').trim();
  const message = diagnostic || '微信开发者工具 CLI 返回错误';
  const suffix = code && !message.includes('(code ' + code + ')') ? ' (code ' + code + ')' : '';
  return '[error] ' + message + suffix;
}

async function invoke(cli, args, env) {
  const command = launchCommand(cli, args);
  return new Promise((done, fail) => {
    const child = execFile(command.file, command.args, {
      ...command.options, env, windowsHide: true, timeout: ['preview', 'upload'].includes(args[0]) ? 120_000 : 45_000
    }, (error, stdout, stderr) => {
      const output = stripVTControlCharacters(stdout + '\n' + stderr).trim();
      const officialError = officialErrorMessage(output);
      let reason;
      if (/IDE service port (?:is )?(disabled|closed)|服务端口.{0,6}(?:关闭|未开启)/i.test(output)) {
        reason = '微信开发者工具的服务端口已关闭。请在「设置 → 安全设置 → 服务端口」中手动开启。';
      } else if (error?.killed) {
        reason = '微信开发者工具 CLI 响应超时。请检查工具窗口及本地服务端口。';
      } else if (error || officialError) {
        reason = officialError || output.slice(-800) || error.message;
      }
      if (reason) {
        fail(Object.assign(new Error(reason), { exitCode: Number.isInteger(error?.code) ? error.code : 1 }));
      } else done(output);
    });
    child.stdin?.end();
  });
}

async function isLoggedIn(cli, env) {
  const output = await invoke(cli, ['islogin'], env);
  for (const line of output.split(/\r?\n/)) {
    if (!line.trimStart().startsWith('{')) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (typeof record?.login === 'boolean') return record.login;
  }
  throw new Error('官方 CLI 未返回可识别的登录状态。请在开发者工具中检查登录。');
}

async function buildProject(dir) {
  const { buildWechat } = await import('./build-wechat.mjs');
  await buildWechat(dir);
}

export async function prepareWechatUpload(env = process.env) {
  const cli = await findCli(env);
  if (!await isLoggedIn(cli, env)) throw new Error('微信开发者工具未登录');
  return async (project, version, desc, receipt) => {
    await invoke(cli, ['upload', '--project', project, '--version', version, '--desc', desc, '--info-output', receipt], env);
    const { size } = JSON.parse(await readFile(receipt, 'utf8'));
    if (!(size?.total > 0)) throw new Error('缺少上传回执');
  };
}

export async function runWechat(action, options = {}) {
  const env = options.env || process.env;
  const log = options.log || console.log;
  const project = resolve(options.projectDir || defaultProject);
  const qrBase = join(dirname(project), 'wechat-preview-qr');
  if (!['doctor', 'open', 'preview'].includes(action)) throw new Error('请选择 doctor、open 或 preview。');
  if (action === 'preview') {
    await Promise.all(['.png', '.jpg'].map(ext => rm(qrBase + ext, { force: true })));
  }
  if (action !== 'doctor') await (options.buildProject || buildProject)(project);
  const cli = await findCli(env);
  log('微信开发者工具 CLI · ' + cli);
  if (action === 'doctor') {
    const loggedIn = await isLoggedIn(cli, env);
    log('本地 CLI 已连接。' + (loggedIn ? '微信账号已登录。' : '微信账号未登录，可在开发者工具中用游客模式本地试玩。'));
    return;
  }
  if (action === 'open') {
    await invoke(cli, ['open', '--project', project], env);
    log('已请求开发者工具打开本地小游戏 · ' + project);
    return;
  }
  const config = JSON.parse(await readFile(join(project, 'project.config.json'), 'utf8'));
  if (config.isGameTourist || !/^wx[0-9a-f]{16}$/.test(config.appid || '')) {
    throw new Error('手机预览需要小游戏开发者或测试号的 AppID。请设置 WECHAT_APPID 后重试，并在开发者工具中登录有项目权限的微信账号。');
  }
  if (!await isLoggedIn(cli, env)) throw new Error('手机预览需要先在微信开发者工具登录有项目权限的微信账号。');
  const dir = await mkdtemp(join(dirname(project), '.wechat-preview-'));
  try {
    const output = join(dir, 'qr.png');
    await invoke(cli, ['preview', '--project', project, '--qr-format', 'image', '--qr-output', output], env);
    const qr = await readFile(output).catch(error => {
      if (error.code === 'ENOENT') throw new Error('官方 CLI 未生成预览二维码。请检查开发者工具中的预览结果。');
      throw error;
    });
    const qrPath = qrBase + previewImageExtension(qr);
    await rename(output, qrPath);
    log('用微信扫一扫预览小游戏 · ' + qrPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('请选择一个操作：doctor、open 或 preview。');
    await runWechat(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exitCode = error.exitCode || 1;
  }
}
