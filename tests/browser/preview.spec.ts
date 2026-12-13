import { test, expect } from '@playwright/test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { checkPreviewPages } from '../../scripts/check-preview-pages.js';

test('本番依存だけの CLI preview で用途の入口・新しい 2D・従来画面を操作できる', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const directory = await mkdtemp(join(tmpdir(), 'omnodi-preview-runtime-'));
  let cli;
  let log = '';
  try {
    for (const name of ['dist', 'examples', 'package.json', 'package-lock.json'])
      await cp(name, join(directory, name), { recursive: true });
    execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts'], {
      cwd: directory,
      timeout: 60_000,
    });
    // 親 checkout の開発依存を解決できない場所で確認する。
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "try { import.meta.resolve('@playwright/test'); process.exit(1); } catch (error) { if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error; }",
      ],
      { cwd: directory },
    );
    const listener = createServer();
    listener.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const address = listener.address();
    if (!address || typeof address === 'string') throw new Error('ポートを取得できません。');
    await new Promise<void>((resolve) => listener.close(() => resolve()));
    const url = `http://127.0.0.1:${address.port}`;
    cli = spawn(
      process.execPath,
      ['dist/cli.js', 'preview', 'examples/gcp-web.infra', '--port', String(address.port)],
      { cwd: directory, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    cli.stdout.on('data', (part) => {
      log += part;
    });
    cli.stderr.on('data', (part) => {
      log += part;
    });
    await expect(async () => {
      expect(cli!.exitCode, log).toBeNull();
      expect(log).toContain(url);
      expect((await fetch(url)).status).toBe(200);
    }).toPass({ timeout: 20_000 });
    // 既定の AWS サンプルへのフォールバックでは通らない入力で、モデルの注入も確認する。
    await checkPreviewPages(page, url, 'web');
    await rm(join(directory, 'dist/preview-files.json'));
    const missing = spawnSync(process.execPath, ['dist/cli.js', 'preview', 'examples/aws.infra'], {
      cwd: directory,
      encoding: 'utf8',
      env: { ...process.env, FORCE_COLOR: undefined },
      timeout: 10_000,
    });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toBe(
      'プレビューの画面を読み込めません。開発環境では mise run build を実行し、Docker イメージは再取得してください。\n',
    );
  } finally {
    if (cli && cli.exitCode === null) {
      cli.kill();
      await once(cli, 'exit');
    }
    await rm(directory, { recursive: true, force: true });
  }
});
