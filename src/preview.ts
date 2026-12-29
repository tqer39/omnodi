import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Diagram } from './core/model.js';
import { embedDiagram } from './export.js';

const contentTypes: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
};

export class PreviewUnavailableError extends Error {
  constructor() {
    super(
      'プレビューの画面を読み込めません。開発環境では mise run build を実行し、Docker イメージは再取得してください。',
    );
  }
}

/** ビルドが列挙した画面とアセットだけを読み込み、リクエストからファイルパスを作らない。 */
export async function previewHandler(
  diagram: Diagram,
  directory = new URL('../dist/', import.meta.url),
) {
  const names: unknown = JSON.parse(
    await readFile(new URL('preview-files.json', directory), 'utf8'),
  );
  if (!Array.isArray(names)) throw new Error('プレビューの配信一覧が不正です。');
  const files = new Map<string, { body: Buffer; contentType: string }>();
  const pages = new Set([
    'index.html',
    'viewer.html',
    'flow-editor.html',
    'aws-board.html',
    'agreement.html',
  ]);
  for (const name of names) {
    if (
      typeof name !== 'string' ||
      (!pages.has(name) && !/^assets\/[a-zA-Z0-9_-]+\.(js|css|svg|png)$/.test(name))
    )
      throw new Error('プレビューの配信一覧が不正です。');
    const contentType = contentTypes[name.split('.').at(-1)!];
    const body =
      name === 'viewer.html'
        ? Buffer.from(
            embedDiagram(
              (await readFile(new URL('web/viewer.html', directory), 'utf8')).replace(
                '</head>',
                '<script>window.__OMNODI__=__OMNODI_MODEL__;</script></head>',
              ),
              diagram,
            ),
          )
        : await readFile(new URL(`web/${name}`, directory));
    files.set(`/${name}`, { body, contentType });
  }
  if ([...pages].some((name) => !files.has(`/${name}`)))
    throw new Error('プレビューの画面をビルドしてください。');
  files.set('/', files.get('/index.html')!);
  return (req: IncomingMessage, res: ServerResponse): void => {
    const pathname = (req.url ?? '').split('?')[0];
    const file = files.get(pathname);
    if (!file || !['GET', 'HEAD'].includes(req.method ?? '')) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': file.contentType, 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : file.body);
  };
}
