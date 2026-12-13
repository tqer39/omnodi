import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer, request, type Server } from 'node:http';
import { previewHandler } from '../src/preview.js';
import { parseDSL } from '../src/core/parser.js';

test('preview は入口と全画面・列挙済みアセットだけを配信し、指定したモデルを従来画面へ渡す', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'omnodi-preview-'));
  const pages = [
    'index.html',
    'viewer.html',
    'flow-editor.html',
    'aws-board.html',
    'agreement.html',
  ];
  const names = [
    ...pages,
    'assets/app-test.js',
    'assets/style-test.css',
    'assets/icon-test.svg',
    'assets/icon-test.png',
  ];
  const diagram = parseDSL('diagram "検証用 </script>" {}').diagram!;
  let server: Server | undefined;
  try {
    await mkdir(join(directory, 'web/assets'), { recursive: true });
    await writeFile(join(directory, 'preview-files.json'), JSON.stringify(names));
    for (const name of names)
      await writeFile(
        join(directory, 'web', name),
        name === 'viewer.html' ? '<head></head><body>viewer</body>' : name,
      );
    await writeFile(join(directory, 'web/assets/unlisted.js'), '配信しない');
    await writeFile(
      join(directory, 'template.html'),
      '<script>window.__OMNODI__=__OMNODI_MODEL__;</script>',
    );
    const handler = await previewHandler(diagram, pathToFileURL(directory + '/'));
    server = createServer(handler);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const get = (path: string, method = 'GET') =>
      new Promise<{
        status: number;
        type: string | undefined;
        cache: string | undefined;
        body: string;
      }>((resolve, reject) => {
        const req = request({ hostname: '127.0.0.1', port: address.port, path, method }, (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (part) => {
            body += part;
          });
          res.on('end', () =>
            resolve({
              status: res.statusCode!,
              type: res.headers['content-type'],
              cache: res.headers['cache-control'],
              body,
            }),
          );
        });
        req.on('error', reject);
        req.end();
      });
    assert.equal((await get('/')).body, 'index.html');
    assert.equal((await get('/index.html?from=preview')).body, 'index.html');
    for (const name of names) {
      const response = await get('/' + name);
      assert.equal(response.status, 200, name);
      assert.equal(response.cache, 'no-store');
      assert.ok(response.type);
      if (name.endsWith('.html')) assert.match(response.type, /^text\/html/);
    }
    assert.match((await get('/assets/app-test.js')).type!, /^text\/javascript/);
    assert.match((await get('/assets/style-test.css')).type!, /^text\/css/);
    const viewer = (await get('/viewer.html')).body;
    assert.ok(viewer.includes('検証用 \\u003c/script\\u003e'));
    assert.ok(!viewer.includes('__OMNODI_MODEL__'));
    assert.equal((await get('/aws-board.html', 'HEAD')).body, '');
    assert.equal((await get('/', 'POST')).status, 404);
    for (const path of [
      '/missing',
      '/assets/unlisted.js',
      '/src/cli.ts',
      '/package.json',
      '/template.html',
      '/preview-files.json',
      '/../template.html',
      '/assets/../index.html',
      '/%2e%2e/template.html',
      '/assets%2fapp-test.js',
      '//index.html',
      '/api/unknown',
    ])
      assert.equal((await get(path)).status, 404, path);
    await writeFile(
      join(directory, 'preview-files.json'),
      JSON.stringify([...names, '../package.json']),
    );
    await assert.rejects(previewHandler(diagram, pathToFileURL(directory + '/')), /配信一覧/);
    await writeFile(
      join(directory, 'preview-files.json'),
      JSON.stringify(names.filter((name) => name !== 'agreement.html')),
    );
    await assert.rejects(previewHandler(diagram, pathToFileURL(directory + '/')), /ビルド/);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server ? server.close((error) => (error ? reject(error) : resolve())) : resolve(),
    );
    await rm(directory, { recursive: true, force: true });
  }
});
