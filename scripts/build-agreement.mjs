import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parseDSL } from '../src/core/parser.ts';

export async function agreementHTML(agreement, title) {
  const result = await build({
    stdin: {
      contents: `import { mountAgreement } from './src/agreement/view.ts'; import './src/agreement/style.css'; mountAgreement(document.querySelector('#agreement-root'), ${JSON.stringify(agreement)}, ${JSON.stringify(title)});`,
      resolveDir: process.cwd(),
      loader: 'ts',
    },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    minify: true,
    write: false,
    outfile: 'agreement.js',
  });
  const js = result.outputFiles.find((file) => file.path.endsWith('.js')).text;
  const css = result.outputFiles.find((file) => file.path.endsWith('.css')).text;
  const license = (await readFile('LICENSE', 'utf8')).replace(/--/g, '—');
  const embeddedJS = js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\x21--');
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"><title>Omnodi 合意用の図</title><style>${css.replace(/<\/style/gi, '<\\/style')}</style></head><body><main id="agreement-root"></main><script>${embeddedJS}</script><!-- ${license} --></body></html>`;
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
  console.log(
    `${destination}: ${Buffer.byteLength(html)} bytes (JavaScript ${javascriptBytes}, CSS ${cssBytes})`,
  );
}
