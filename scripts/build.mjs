import { build } from 'esbuild';
import { build as viteBuild } from 'vite';
import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { bundleLicenseNotices, licenseNoticeHTML } from './build-licenses.mjs';
import { agreementIconData, agreementTemplate } from './agreement-template.mjs';
await mkdir('dist', { recursive: true });
await writeFile('dist/agreement-template.html', await agreementTemplate());
await writeFile('dist/agreement-icons.json', JSON.stringify(await agreementIconData()));
const viewer = await build({
  entryPoints: ['src/viewer/main.tsx'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  minify: true,
  metafile: true,
  legalComments: 'inline',
  outfile: 'dist/viewer.js',
  loader: { '.svg': 'dataurl', '.png': 'dataurl', '.infra': 'text' },
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'raw',
      setup(builder) {
        builder.onResolve({ filter: /\?raw$/ }, (args) => ({
          path: path.resolve(args.resolveDir, args.path.slice(0, -4)),
          namespace: 'raw',
        }));
        builder.onLoad({ filter: /.*/, namespace: 'raw' }, async (args) => ({
          contents: await readFile(args.path, 'utf8'),
          loader: 'text',
        }));
      },
    },
  ],
});
const js = await readFile('dist/viewer.js', 'utf8');
const css = await readFile('dist/viewer.css', 'utf8');
const flagManifest = JSON.parse(await readFile('src/assets/flags/manifest.json', 'utf8'));
const flagLicense = await readFile('src/assets/flags/LICENSE.txt', 'utf8');
const notices = await bundleLicenseNotices(viewer.metafile);
await writeFile('dist/THIRD_PARTY_LICENSES.txt', notices);
const template =
  '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Omnodi</title><style>' +
  css +
  '</style></head><body><div id="root"></div><script>window.__OMNODI__=__OMNODI_MODEL__;</script><script>' +
  js.replace(/<\/script/gi, '<\\/script') +
  '</script><!-- flag-icons ' +
  flagManifest.version +
  '\n' +
  flagLicense +
  '-->' +
  licenseNoticeHTML(notices) +
  '</body></html>';
await writeFile('dist/template.html', template);
await build({
  entryPoints: ['src/assets/icons.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  loader: { '.svg': 'dataurl', '.png': 'dataurl' },
  outfile: 'dist/icon-assets.mjs',
});
await build({
  entryPoints: ['src/cli.ts'],
  loader: { '.svg': 'dataurl', '.png': 'dataurl' },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: 'dist/cli.js',
  packages: 'external',
  banner: { js: '#!/usr/bin/env node' },
});
await chmod('dist/cli.js', 0o755);
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], {
  stdio: 'inherit',
});
const web = await viteBuild();
// ディレクトリの走査ではなく、今回のビルドが生成したファイルだけを配信する。
const previewFiles = (Array.isArray(web) ? web : [web]).flatMap((result) =>
  result.output.map((file) => file.fileName),
);
await writeFile('dist/preview-files.json', JSON.stringify(previewFiles));
for (const name of previewFiles.filter((name) => name.endsWith('.html'))) {
  const filename = path.join('dist/web', name);
  const page = await readFile(filename, 'utf8');
  await writeFile(
    filename,
    page.replace('</body>', () => licenseNoticeHTML(notices) + '</body>'),
  );
}
await writeFile('dist/web/THIRD_PARTY_LICENSES.txt', notices);
