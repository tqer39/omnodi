import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { agreementPerspectives } from './core/model.js';
import type { Diagram, AgreementPerspective } from './core/model.js';
import { hasAgreementTrace, prepareAgreementShare } from './core/agreement-source.js';
import { hasAgreementParameters } from './core/agreement-view.js';
import { embedAgreement, usedAgreementIcons } from './agreement/share.js';

export class AgreementSVGUnavailableError extends Error {}
const unavailableSVG =
  '新しい見た目の SVG には Playwright と Chromium が必要です。通常の配布と現在の Docker では使えません。代わりに画面のメニューから SVG を書き出してください。';

export function includesPrivateSource(value: string | undefined): boolean {
  if (value !== undefined && !['true', 'false'].includes(value))
    throw new Error('非公開のコードとの対応を含める指定は true/false にしてください。');
  return value === 'true';
}

export async function exportAgreementFile(
  diagram: Diagram,
  format: 'html' | 'svg',
  output: string,
  options: {
    perspective?: string;
    chapter?: string;
    detail?: string;
    allowFree?: string;
    singlePoints?: string;
    attack?: string;
    includePrivateSource?: string;
    notify?: (lines: string[]) => void;
  } = {},
): Promise<void> {
  if (!diagram.agreement) throw new Error('合意用の設計を指定してください。');
  const perspective = options.perspective ?? 'process';
  if (!agreementPerspectives.includes(perspective as AgreementPerspective))
    throw new Error('観点は process/network/authentication/security を指定してください。');
  const chapters = diagram.agreement.flows.flatMap((f) => f.chapters);
  const chapterIndex =
    options.chapter === undefined ? 0 : chapters.findIndex((c) => c.id === options.chapter);
  if (chapterIndex < 0 || !chapters.length) throw new Error('存在する章の ID を指定してください。');
  const chapter = chapters[chapterIndex];
  const available = agreementPerspectives.filter((view) =>
    chapter.steps.some((step) => step.perspective === view),
  );
  if (options.perspective !== undefined && !available.includes(perspective as AgreementPerspective))
    throw new Error(
      `章「${chapter.id}」では ${perspective} は選べません。選べる観点: ${available.join(', ') || 'なし'}。`,
    );

  if (options.detail && !['simple', 'full', 'parameters', 'source'].includes(options.detail))
    throw new Error('詳しさは simple/full/parameters/source を指定してください。');
  const share = prepareAgreementShare(
    diagram.agreement,
    includesPrivateSource(options.includePrivateSource),
    diagram.title,
  );
  if (options.detail === 'parameters' && !hasAgreementParameters(share.agreement))
    throw new Error(
      '詳細で出すアイコンや設定値がありません。部品に icon か、instanceType・memory・timeout・runtime・iamPermission の fact を書いてください。',
    );
  if (
    options.detail === 'source' &&
    !hasAgreementTrace(share.agreement.flows.flatMap((f) => f.chapters)[chapterIndex].steps)
  )
    throw new Error(
      `章「${chapter.id}」には、書き出しに含められるコードとの対応がありません。trace がないか、公開と指定していないため取り除かれています。`,
    );
  if (options.allowFree && !['true', 'false'].includes(options.allowFree))
    throw new Error('自由操作は true/false を指定してください。');
  if (options.singlePoints && !['true', 'false'].includes(options.singlePoints))
    throw new Error('止まる部品の印は true/false を指定してください。');
  if (options.singlePoints === 'true' && perspective !== 'network')
    throw new Error('止まる部品の印は --perspective network で指定してください。');
  if (options.attack && !['true', 'false'].includes(options.attack))
    throw new Error('--attack は true または false で指定してください。');
  if (options.attack === 'true' && perspective !== 'security')
    throw new Error('乗っ取りの届き方は --perspective security で指定してください。');
  const template = await readFile(
    fileURLToPath(new URL('../dist/agreement-template.html', import.meta.url)),
    'utf8',
  ).catch(() => {
    throw new Error('共有用テンプレートを読み込めません。mise run build を実行してください。');
  });
  // 図で使うアイコンだけを、ビルドで書き出した一覧から読む。
  const icons: Record<string, string> = usedAgreementIcons(share.agreement).length
    ? JSON.parse(
        await readFile(
          fileURLToPath(new URL('../dist/agreement-icons.json', import.meta.url)),
          'utf8',
        ).catch(() => {
          throw new Error('アイコンを読み込めません。mise run build を実行してください。');
        }),
      )
    : {};
  const html = embedAgreement(
    template,
    {
      agreement: share.agreement,
      title: diagram.title,
      allowFree: options.allowFree === 'true',
      initial: {
        chapterIndex,
        perspective: perspective as AgreementPerspective,
        detailed: ['full', 'parameters', 'source'].includes(options.detail ?? ''),
        ...(options.detail === 'source' ? { sourceView: true } : {}),
        ...(options.detail === 'parameters' ? { parameterView: true } : {}),
        ...(options.singlePoints === 'true' ? { singlePoints: true } : {}),
        ...(options.attack === 'true' ? { attackReach: true } : {}),
        position: 0,
        build: false,
        free: false,
        camera: { x: 0, y: 0, scale: 1 },
      },
    },
    (type) => (Object.hasOwn(icons, type) ? icons[type] : undefined),
  );
  if (share.notice.length) options.notify?.(share.notice);
  if (format === 'html') {
    await writeFile(output, html);
    return;
  }
  let browser: import('@playwright/test').Browser;
  try {
    const { chromium } = await import('@playwright/test');
    browser = await chromium.launch();
  } catch (cause) {
    if (cause instanceof Error && 'code' in cause && cause.code === 'ERR_MODULE_NOT_FOUND')
      throw new AgreementSVGUnavailableError(unavailableSVG);
    if (cause instanceof Error && cause.message.includes("Executable doesn't exist"))
      throw new AgreementSVGUnavailableError(
        `${unavailableSVG} 開発環境では mise run browser:install を実行してください。`,
      );
    throw cause;
  }
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
      colorScheme: 'light',
    });
    await page.route('**/*', (route) => route.abort());
    await page.setContent(html);
    const svg = await page.evaluate(() =>
      (window as unknown as { __agreementSVG: () => string }).__agreementSVG(),
    );
    await writeFile(output, svg);
  } finally {
    await browser.close();
  }
}
