import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { request } from 'node:http';
import { text } from 'node:stream/consumers';
import { join, resolve } from 'node:path';
import { mkdtemp, copyFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { chromium, expect } from '@playwright/test';
import { checkPreviewPages } from './check-preview-pages.ts';

const exec = promisify(execFile);
const { fetch, AbortSignal } = globalThis;
const image = process.argv[2] ?? 'omnodi:local';
const platform = process.argv[3] ?? `linux/${process.arch === 'arm64' ? 'arm64' : 'amd64'}`;
const docker = async (...args) =>
  (await exec('docker', args, { timeout: 120000, maxBuffer: 4 * 1024 * 1024 })).stdout.trim();
const reportContainerLogs = async (container) => {
  try {
    const { stdout, stderr } = await exec('docker', ['logs', container], { timeout: 5000 });
    console.error(stdout + stderr);
  } catch {
    console.error('コンテナーの診断ログを取得できませんでした。');
  }
};
// fetchがHostヘッダーを上書きする環境でも、実際のHTTPヘッダーを検証する。
const requestStatus = (url, options) =>
  new Promise((resolve, reject) => {
    const req = request(url, options, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('HTTP応答がタイムアウトしました。')));
    req.end();
  });
const container = await docker(
  'run',
  '--detach',
  '--platform',
  platform,
  '--publish',
  '127.0.0.1::5180',
  image,
);
let browser;
try {
  const binding = await docker('port', container, '5180/tcp');
  assert.match(binding, /^127\.0\.0\.1:\d+$/);
  const url = `http://${binding}`;
  await expect(async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<title>Omnodi<\/title>/);
    assert.match(html, /type="module"/);
  }).toPass({ timeout: 60000 });
  assert.notEqual(await docker('exec', container, 'id', '-u'), '0');
  await docker(
    'exec',
    container,
    'node',
    '-e',
    "for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'dist/THIRD_PARTY_LICENSES.txt']) { if (!require('node:fs').readFileSync(file, 'utf8').trim()) process.exit(1); }",
  );
  const status = await fetch(`${url}/api/llm/status`);
  assert.equal(status.status, 200);
  assert.equal((await status.json()).storageError, undefined);
  // 待ち受けを広げても、別 Origin / Host から認証情報・LLM操作を利用できない。
  for (const headers of [{ Origin: 'http://example.com' }, { Host: 'example.com:5180' }]) {
    assert.equal(await requestStatus(`${url}/api/llm/status`, { headers }), 403);
    assert.equal(await requestStatus(`${url}/api/repository`, { method: 'POST', headers }), 403);
  }
  assert.equal((await fetch(`${url}/missing`)).status, 404);
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await checkPreviewPages(page, url);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // アイコンやJS/CSSがCDNなしでも読み込めることを確認する。
  await page.route('**/*', (route) =>
    route.request().url().startsWith(`${url}/`) ? route.continue() : route.abort(),
  );
  await page.goto(`${url}/viewer.html`);
  assert.match(await page.content(), /id="omnodi-license-notices"/);
  await page.locator('[data-id="api"] .resource-label').click();
  const form = page.getByRole('form', { name: 'リソース情報の編集' });
  await form.getByLabel('名前', { exact: true }).fill('Docker検証API');
  await form.getByLabel('名前', { exact: true }).press('Tab');
  await page.getByRole('button', { name: 'DSL を編集', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'DSL 入力', exact: true })).toHaveValue(
    /Docker検証API/,
  );
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'DSL を保存', exact: true }).click();
  const download = await downloaded;
  assert.equal(await download.failure(), null);
  assert.match(await text(await download.createReadStream()), /Docker検証API/);
  await page.locator('input[type=file]').setInputFiles('examples/gcp-web.infra');
  await expect(page.getByRole('textbox', { name: 'DSL 入力', exact: true })).toHaveValue(
    /Cloud Run/,
  );
  assert.deepEqual(errors, []);
  assert.match(
    await docker(
      'exec',
      container,
      'node',
      'dist/cli.js',
      'validate',
      'examples/agreement-order.infra',
    ),
    /DSL は有効です/,
  );
  await docker(
    'exec',
    container,
    'node',
    'dist/cli.js',
    'svg',
    'examples/expressions.infra',
    '--out',
    '/tmp/legacy.svg',
  );
  await docker(
    'exec',
    container,
    'node',
    'dist/cli.js',
    'html',
    'examples/agreement-order.infra',
    '--style',
    'agreement',
    '--out',
    '/tmp/shared.html',
  );
  await assert.rejects(
    docker(
      'exec',
      container,
      'node',
      'dist/cli.js',
      'svg',
      'examples/agreement-order.infra',
      '--style',
      'agreement',
      '--out',
      '/tmp/agreement.svg',
    ),
    (error) => {
      assert.equal(error.code, 1);
      assert.equal(
        error.stderr,
        '部品の参照先（code）を取り除きます（1 部品：注文 API）。残るのは、visibility=public の source を部品の source に書いた code だけです。\n' +
          '書き出しにコードの情報の欄は含まれません。\n' +
          '新しい見た目の SVG には Playwright と Chromium が必要です。通常の配布と現在の Docker では使えません。代わりに画面のメニューから SVG を書き出してください。\n',
      );
      assert.doesNotMatch(error.stderr, /ERR_MODULE_NOT_FOUND|Cannot find package|\n\s+at /);
      return true;
    },
  );
  await docker(
    'exec',
    container,
    'node',
    '-e',
    "const fs = require('node:fs'); if (!fs.readFileSync('/tmp/legacy.svg', 'utf8').includes('<svg') || !fs.readFileSync('/tmp/shared.html', 'utf8').includes('agreement-data') || fs.existsSync('/tmp/agreement.svg')) process.exit(1);",
  );
  console.log(
    `${platform}: 開発依存なしで既定SVG・validate・共有HTML成功、新SVGは制約を案内して終了1`,
  );
  await expect(async () => {
    assert.equal(
      await docker('inspect', '--format', '{{.State.Health.Status}}', container),
      'healthy',
    );
  }).toPass({ timeout: 60000, intervals: [1000] });
  console.log(
    `${platform}: 全画面のHTTP・新2D操作・API保護・非root・図の編集・DSL保存/読み込み・healthcheck成功`,
  );
} catch (error) {
  await reportContainerLogs(container);
  throw error;
} finally {
  await browser?.close();
  await docker('rm', '--force', container);
}

// CMDの上書き・読み取り専用マウントと、不正な待ち受け指定を検証する。
// checkoutはUMask=0077の所有者専用。UIDの異なるコンテナーには公開サンプルだけ渡す。
const fixture = await mkdtemp(join(tmpdir(), 'omnodi-mount-'));
try {
  await chmod(fixture, 0o755);
  await copyFile(resolve('examples/gcp-web.infra'), join(fixture, 'example.infra'));
  await chmod(join(fixture, 'example.infra'), 0o644);
  assert.match(
    await docker(
      'run',
      '--rm',
      '--platform',
      platform,
      '--mount',
      `type=bind,source=${fixture},target=/data,readonly`,
      image,
      'validate',
      '/data/example.infra',
    ),
    /DSL は有効です/,
  );
} finally {
  await rm(fixture, { recursive: true, force: true });
}
await assert.rejects(
  docker(
    'run',
    '--rm',
    '--platform',
    platform,
    image,
    'preview',
    'examples/aws.infra',
    '--host',
    'example.com',
  ),
  (error) => error.code === 1,
);

// --hostを省略した通常のCLIは、コンテナー内でもループバック限定を保つ。
const local = await docker(
  'run',
  '--detach',
  '--platform',
  platform,
  '--publish',
  '127.0.0.1::5180',
  image,
  'preview',
  'examples/aws.infra',
  '--port',
  '5180',
);
try {
  await expect(async () => {
    assert.equal(await docker('inspect', '--format', '{{.State.Health.Status}}', local), 'healthy');
  }).toPass({ timeout: 60000, intervals: [1000] });
  const binding = await docker('port', local, '5180/tcp');
  await assert.rejects(fetch(`http://${binding}`, { signal: AbortSignal.timeout(2000) }));
  console.log(`${platform}: CLI既定のループバック限定・不正host拒否・読み取り専用マウント成功`);
} catch (error) {
  await reportContainerLogs(local);
  throw error;
} finally {
  await docker('rm', '--force', local);
}
