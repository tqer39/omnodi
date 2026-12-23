import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';

/** 「詳細」のアイコンを data URL の一覧にする。共有 HTML には図で使うものだけを入れる。 */
export async function agreementIconData() {
  const result = await build({
    entryPoints: ['src/agreement/icons.ts'],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    write: false,
    loader: { '.svg': 'dataurl' },
    outfile: 'icons.js',
  });
  const code = result.outputFiles[0].text;
  const { agreementIcons } = await import(
    `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
  );
  return agreementIcons;
}

export async function agreementTemplate() {
  const result = await build({
    entryPoints: ['src/agreement/share-main.ts'],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    minify: true,
    write: false,
    outfile: 'player.js',
  });
  const js = result.outputFiles
    .find((file) => file.path.endsWith('.js'))
    .text.replace(/<\/script/gi, '<\\/script')
    .replace(/<!--/g, '<\\x21--');
  const css = result.outputFiles.find((file) => file.path.endsWith('.css')).text;
  const license = (await readFile('LICENSE', 'utf8')).replace(/--/g, '—');
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"><title>Omnodi 合意用の図</title><style>${css}</style></head><body><main id="agreement-root"></main><script type="application/json" id="agreement-data">__AGREEMENT_DATA__</script><script>${js}</script><!-- ${license} --></body></html>`;
}
