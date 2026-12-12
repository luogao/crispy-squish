import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify, parseArgs } from 'node:util';
import { buildWechat } from './build-wechat.mjs';
import { prepareWechatUpload } from './wechat-devtools.mjs';
import { createPortal, game, PortalStop, versionPattern } from './wechat-portal.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const usage =
  'npm run wechat:release -- status\nnpm run wechat:release -- submit X.Y.Z --notes "版本说明" [--short "展示短句"] [--execute]\n默认只预演。--execute 表示已核对微信审核规则并授权上传和提审，不会正式发布。';
class Stop extends Error {}
function check(ok, message) {
  if (!ok) throw new Stop(message);
}

export function parseRelease(args) {
  const { positionals, values, tokens } = parseArgs({
    args,
    allowPositionals: true,
    tokens: true,
    options: {
      execute: { type: 'boolean' },
      notes: { type: 'string' },
      short: { type: 'string' }
    }
  });
  const [action = 'status', version] = positionals;
  check(tokens.filter((t) => t.kind === 'option').length === Object.keys(values).length, usage);
  if (action === 'status' && positionals.length <= 1 && !Object.keys(values).length) return { action };
  check(action === 'submit' && positionals.length === 2 && versionPattern.test(version), usage);
  const notes = values.notes?.trim().replace(/\s+/g, ' '),
    short = values.short?.trim();
  check(
    notes &&
      notes.length <= 300 &&
      !notes.startsWith('-') &&
      (values.short === undefined || (short && short.length <= 15)),
    usage
  );
  return { action, version, notes, short, execute: values.execute === true };
}

const newer = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0;

function plan(state, version) {
  if (state.online.version === version) return 'already-online';
  if (state.review) {
    if (state.review.version === version && state.review.status === '审核中') return 'already-in-review';
    throw new Stop('存在审核记录，请先查看审核结果。不会覆盖或重新提交。');
  }
  check(newer(version, state.online.version), '目标版本必须高于线上版本。');
  check(!state.dev || newer(version, state.dev.version), '已有同号或更高开发版，先核对上传记录，不重复上传。');
  return 'dry-run';
}

async function checkHistory(dir, version, online) {
  const entries = await readdir(dir).catch((e) => {
    if (e.code === 'ENOENT') return [];
    throw e;
  });
  for (const name of entries.filter((n) => versionPattern.test(n))) {
    check(name !== version, '本机已有同号操作记录，请核对结果，不自动重试。');
    const receipt = await readFile(join(dir, name, 'release.json'), 'utf8').catch((e) => {
      // Older manually submitted releases have no CLI record.
      if (e.code === 'ENOENT' && !newer(name, online.version)) return null;
      throw new Stop(name + ' 缺少可核对的提审记录。先检查版本管理。');
    });
    if (receipt === null) continue;
    let row;
    try {
      row = JSON.parse(receipt);
    } catch {
      throw new Stop(name + ' 提审记录损坏，请人工核对。');
    }
    check(
      row?.game === game && row.version === name && row.phase === 'verified' && row.submittedAt,
      name + ' 之前操作结果未确认。请核对版本管理，禁止换号重传。'
    );
  }
}

export async function release(options, deps) {
  const { action, version, notes, short, execute } = options;
  const first = await deps.status();
  if (action === 'status') return { result: 'status', ...first };
  const result = plan(first, version);
  if (result !== 'dry-run') return { result, ...first, target: version };
  await checkHistory(deps.dir, version, first.online);
  if (!execute) return { result, ...first, target: version };
  const folder = join(deps.dir, version);
  const lock = join(deps.dir, '.upload-lock');
  await mkdir(deps.dir, { recursive: true, mode: 0o700 });
  await mkdir(lock).catch(() => {
    throw new Stop('另有发布任务或残留锁，先查版本管理和本机发布记录。');
  });
  try {
    await checkHistory(deps.dir, version, first.online);
    const hash = await deps.build();
    const current = await deps.status();
    check(
      plan(current, version) === 'dry-run' && JSON.stringify(current) === JSON.stringify(first),
      '构建期间版本变化，已停止。'
    );
    await mkdir(folder, { mode: 0o700 });
    const record = (phase, extra = {}) =>
      writeFile(
        join(folder, 'release.json'),
        JSON.stringify(
          {
            game,
            version,
            phase,
            hash,
            originalOnline: first.online,
            at: new Date().toISOString(),
            ...extra
          },
          null,
          2
        ) + '\n',
        { mode: 0o600 }
      );
    // A durable intent before each remote mutation prevents replay after timeouts or process death.
    await record('uploading');
    await deps.upload(join(folder, 'upload.json'));
    await record('uploaded');
    const uploaded = await deps.status();
    const dev = uploaded.dev;
    check(
      !uploaded.review &&
        uploaded.online.version === first.online.version &&
        uploaded.online.time === first.online.time &&
        dev?.enabled &&
        dev.version === version &&
        dev.notes === notes &&
        dev.time,
      '未核对到可提审的同一开发包，已停止。'
    );
    await record('submitting', { uploadedAt: dev.time });
    await deps.submit(uploaded, { notes, short });
    const final = await deps.status();
    check(
      final.review?.version === version &&
        final.review.time >= dev.time &&
        final.review.status === '审核中' &&
        final.online.version === first.online.version &&
        final.online.time === first.online.time,
      '尚未回读到目标审核记录。只查状态，不重复提交。'
    );
    await record('verified', { uploadedAt: dev.time, submittedAt: final.review.time });
    return { result: 'submitted', ...final };
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

async function fingerprint(project) {
  const hash = createHash('sha256');
  for (const name of (await readdir(project, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name).slice(project.length + 1))
    .sort()) {
    hash.update(name + '\0').update(
      createHash('sha256')
        .update(await readFile(join(project, name)))
        .digest()
    );
  }
  return hash.digest('hex');
}

async function run(options) {
  const config = JSON.parse(
    await readFile(join(root, 'dist/wechatgame/project.config.json'), 'utf8').catch(() => '{}')
  );
  const appid = config.appid;
  check(
    config.compileType === 'game' &&
      !config.isGameTourist &&
      /^wx[0-9a-f]{16}$/.test(appid) &&
      (!process.env.WECHAT_APPID || process.env.WECHAT_APPID === appid),
    '请先核对本机微信工程的正式 AppID 和环境配置。'
  );
  const portal = createPortal(appid, options.execute);
  let project, hash, upload;
  try {
    const data = await release(options, {
      dir: join(root, 'dist/wechat-release'),
      status: portal.status,
      submit: portal.submit,
      async build() {
        upload = await prepareWechatUpload().catch(() => {
          throw new Stop('微信开发者工具未就绪。请运行 npm run wechat:doctor 检查登录。');
        });
        project = await mkdtemp(join(tmpdir(), 'squish-wx-'));
        await buildWechat(project, appid);
        hash = await fingerprint(project);
        await promisify(execFile)(
          process.execPath,
          [
            '--test',
            '--test-concurrency=1',
            ...['controls', 'share', 'platform', 'play'].map((s) => 'tests/wechat-' + s + '.test.mjs')
          ],
          { cwd: root, env: { ...process.env, SQUISH_WECHAT_BUILD: project }, timeout: 150_000 }
        ).catch(() => {
          throw new Stop('微信包测试未通过，上传已阻止。请单独运行微信测试定位。');
        });
        return hash;
      },
      async upload(path) {
        check(hash === (await fingerprint(project)), '待上传的包发生变化。');
        await upload(project, options.version, options.notes, path).catch(() => {
          throw new Stop('开发者工具未确认上传成功。检查登录及版本管理，不重复上传。');
        });
      }
    });
    if (data.dev) delete data.dev.notes;
    console.log(JSON.stringify({ game, ...data }, null, 2));
  } finally {
    await portal.close();
    if (project) await rm(project, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.length === 1 && argv[0] === '--help') console.log(usage);
  else
    try {
      let options;
      try {
        options = parseRelease(argv);
      } catch {
        throw new Stop(usage);
      }
      await run(options);
    } catch (error) {
      // Browser/IDE errors may contain URLs with credentials, arguments or personal information.
      console.error(
        error instanceof Stop || error instanceof PortalStop
          ? error.message
          : '操作中断，请核对本机配置与微信后台状态。不要重复执行写操作。'
      );
      process.exitCode = 1;
    }
}
