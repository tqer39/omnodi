import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseDSL } from '../src/core/parser.ts';
import { agreementIconData, agreementTemplate } from './agreement-template.mjs';
import { embedAgreement, usedAgreementIcons } from '../src/agreement/share.ts';

export async function agreementHTML(agreement, title) {
  const template = await agreementTemplate();
  // icon のある図では、使うアイコンだけを渡して埋め込む。
  const icons = usedAgreementIcons(agreement).length ? await agreementIconData() : {};
  const html = embedAgreement(
    template,
    { agreement, title, allowFree: true },
    (type) => icons[type],
  );
  return {
    html,
    javascriptBytes: Buffer.byteLength(template.match(/<script>([\s\S]*)<\/script>/)[1]),
    cssBytes: Buffer.byteLength(template.match(/<style>([\s\S]*)<\/style>/)[1]),
  };
}

export async function editorHTML() {
  return bundleHTML(
    `import { mountAgreementEditor } from './src/agreement/editor.ts'; import './src/agreement/icons.ts'; import './src/agreement/style.css'; import './src/agreement/editor.css'; import './src/compare/style.css'; const root = document.querySelector('#agreement-root'); root.id = 'flow-editor'; mountAgreementEditor(root);`,
    'Omnodi — 白紙から流れを書く',
  );
}

export async function awsBoardHTML() {
  return bundleHTML(
    `import { mountAWSBoard } from './src/aws-board/view.ts'; import './src/aws-board/style.css'; import './src/compare/style.css'; const root = document.querySelector('#agreement-root'); root.id = 'aws-board'; mountAWSBoard(root);`,
    'Omnodi — AWS 構成図',
  );
}
export async function entryHTML() {
  const template = await readFile('dist/template.html', 'utf8');
  if (!template.includes('__OMNODI_MODEL__'))
    throw new Error('既存画面のテンプレートをビルドしてください。');
  const legacy = template.replace('__OMNODI_MODEL__', 'null');
  const aws = (await awsBoardHTML()).html;
  return bundleHTML(
    `import { mountEntry } from './src/entry/view.ts'; import './src/agreement/icons.ts'; import './src/agreement/style.css'; import './src/agreement/editor.css'; import './src/compare/style.css'; import './src/entry/style.css'; mountEntry(document.querySelector('#agreement-root'), ${JSON.stringify({ legacy, aws })});`,
    'Omnodi — 用途を選ぶ',
    true,
  );
}

async function bundleHTML(contents, title = 'Omnodi 合意用の図', allowFrames = false) {
  const result = await build({
    stdin: {
      contents,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    minify: true,
    write: false,
    // 「詳細」の AWS アイコンを HTML 内に埋め込み、外部へ読みに行かない。
    loader: { '.svg': 'dataurl' },
    outfile: 'agreement.js',
    define: { __AGREEMENT_TEMPLATE__: JSON.stringify(await agreementTemplate()) },
  });
  const js = result.outputFiles.find((file) => file.path.endsWith('.js')).text;
  const css = result.outputFiles.find((file) => file.path.endsWith('.css')).text;
  const license = (await readFile('LICENSE', 'utf8')).replace(/--/g, '—');
  const embeddedJS = js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\x21--');
  const imageAndFramePolicy = allowFrames
    ? "img-src data: blob:; frame-src 'self';"
    : 'img-src data:;';
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; ${imageAndFramePolicy} connect-src 'none'; base-uri 'none'; form-action 'none'"><title>${title}</title><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body><main id="agreement-root"></main><script>${embeddedJS}</script><!-- ${license} --></body></html>`;
  return { html, javascriptBytes: Buffer.byteLength(js), cssBytes: Buffer.byteLength(css) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = parseDSL(await readFile('examples/agreement-order.infra', 'utf8'));
  if (!result.diagram?.agreement || result.diagnostics.some((d) => d.severity === 'error'))
    throw new Error('合意用サンプルが不正です。');
  const { html, javascriptBytes, cssBytes } = await agreementHTML(
    result.diagram.agreement,
    result.diagram.title,
  );
  await mkdir('artifacts/agreement', { recursive: true });
  const destination = 'artifacts/agreement/order.html';
  await writeFile(destination, html);
  const editor = await editorHTML();
  await writeFile('artifacts/agreement/editor.html', editor.html);
  const board = await awsBoardHTML();
  await writeFile('artifacts/agreement/entry.html', (await entryHTML()).html);
  await mkdir('artifacts/aws-board', { recursive: true });
  await writeFile('artifacts/aws-board/editor.html', board.html);
  console.log(`artifacts/aws-board/editor.html: ${Buffer.byteLength(board.html)} bytes`);
  console.log(
    `artifacts/agreement/editor.html: ${Buffer.byteLength(editor.html)} bytes (JavaScript ${editor.javascriptBytes}, CSS ${editor.cssBytes})`,
  );
  console.log(
    `${destination}: ${Buffer.byteLength(html)} bytes (JavaScript ${javascriptBytes}, CSS ${cssBytes})`,
  );
}
