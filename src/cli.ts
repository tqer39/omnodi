import { handleLLMRequest } from './assistant/llm-server.js';
import { handleRepositoryRequest } from './assistant/server.js';
import { exportStaticFile } from './export-static.js';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { parseDSL } from './core/parser.js';
import { serializeDSL } from './core/serialize.js';
import type { Diagram } from './core/model.js';
import { validateDiagram } from './core/validate.js';
import { importTerraformRepository } from './terraform/index.js';
import { exportHTML } from './export.js';
import { previewHandler, PreviewUnavailableError } from './preview.js';
import {
  hasAgreementSource,
  prepareAgreementShare,
  withoutSourcePaths,
} from './core/agreement-source.js';
import { checkAgreementSource, parseClones } from './source-check.js';
import {
  exportAgreementFile,
  includesPrivateSource,
  AgreementSVGUnavailableError,
} from './export-agreement.js';
import { readAWSBoard, type AWSBoard } from './core/aws-board.js';
import { compareAWSBoards, comparisonExitCode, comparisonLines } from './core/aws-board-compare.js';
import {
  inspectAWSBoard,
  inspectAgreement,
  inspectionExitCode,
  inspectionLines,
  type InspectionReport,
} from './core/inspection.js';

const help = `Omnodi\n\n  validate <file.infra>\n  inspect <aws-board.json|file.infra> [--chapter ID]\n  compare <修正前の aws-board.json|file.infra> <修正後の aws-board.json|file.infra>\n  preview <file.infra|model.json> [--port 5180] [--host 127.0.0.1|0.0.0.0]\n  import <repository> [--root .] [--json plan.json] [--out model.json] [--dsl output.infra]\n  dsl <model.json> --out output.infra\n  trace-check <file.infra|model.json> --clone <source ID>=<clone のパス> [--clone ...]\n    trace に書いた行を、指定したローカルの clone と照合します。終了コードは 0＝すべて一致、2＝未再確認あり、1＝照合できない。\n  html <file.infra|model.json> --out diagram.html\n  svg|png|pdf <file.infra|model.json> --out output [--view id] [--scale 1]\n  html|svg: [--style agreement] [--perspective process|network|authentication|security] [--chapter ID] [--detail simple|full|parameters|source] [--allow-free true|false] [--single-points true|false]\n  html|svg: [--include-private-source true|false] 非公開のコードとの対応も含める。既定は false で、公開と指定した source の対応だけを含めます。\n  pdf: [--paper A4|A3] [--orientation landscape|portrait] [--pages fit|tile]\n  inspect: 終了コードは 0=問題なし、2=満たさない項目あり、3=判断できない項目あり（満たさない項目はない）、1=入力の誤り。\n  compare: AWS 構成図の 2 案を比べます。終了コードは 0=悪くなった項目なし、2=悪くなった項目あり、3=判断できない項目あり（悪くなった項目はない）、1=入力の誤り。\n  agreement: --perspective の明示指定は、その章に手順がある観点に限ります。--chapter 省略時は最初の章を検査します。\n\nTerraform の JSON は terraform show -json で事前に生成してください。\n`;

export async function loadDiagram(path: string): Promise<Diagram> {
  const source = await readFile(path, 'utf8');
  if (path.endsWith('.json')) {
    return validateDiagram(JSON.parse(source) as unknown);
  }
  const result = parseDSL(source);
  if (!result.diagram || result.diagnostics.some((d) => d.severity === 'error')) {
    for (const d of result.diagnostics)
      console.error(`${path}:${d.line}:${d.column} [${d.code}] ${d.message}`);
    throw new Error('DSL を修正してください。');
  }
  return result.diagram;
}

/** AWS 構成図の保存ファイルか、合意用の設計か AWS 構成図の DSL を点検する。 */
async function inspectFile(path: string, chapter?: string): Promise<InspectionReport> {
  const source = await readFile(path, 'utf8');
  if (path.endsWith('.json')) {
    if (chapter !== undefined) throw new Error('--chapter は合意用の設計で指定してください。');
    return inspectAWSBoard(readAWSBoard(source));
  }
  const diagram = await loadDiagram(path);
  if (diagram.agreement) {
    if (
      chapter !== undefined &&
      !diagram.agreement.flows.some((f) => f.chapters.some((c) => c.id === chapter))
    )
      throw new Error('存在する章の ID を指定してください。');
    return inspectAgreement(diagram.agreement, chapter);
  }
  if (chapter !== undefined) throw new Error('--chapter は合意用の設計で指定してください。');
  return inspectAWSBoard(boardFromDSL(source));
}
/** DSL には点検の方針を書けないため、置き場所の点検（Well-Architected）として扱う。 */
function boardFromDSL(source: string): AWSBoard {
  const board = readAWSBoard(source, true);
  board.mode = 'wa';
  return board;
}
/** 2 つのうちどちらの入力の誤りかが分かるよう、ファイル名を添える。 */
async function loadBoard(path: string): Promise<AWSBoard> {
  try {
    const source = await readFile(path, 'utf8');
    if (path.endsWith('.json')) return readAWSBoard(source);
    if ((await loadDiagram(path)).agreement)
      throw new Error('compare で比べられるのは AWS 構成図だけです。');
    return boardFromDSL(source);
  } catch (error) {
    throw new Error(`${path}：${error instanceof Error ? error.message : '読み込めません。'}`, {
      cause: error,
    });
  }
}

async function main(args: string[]) {
  const [command, input, ...rest] = args;
  if (!command || command === '--help' || command === 'help') {
    console.log(help);
    return;
  }
  if (!input || input.startsWith('--'))
    throw new Error('入力ファイルまたはリポジトリを指定してください。');
  if (command === 'trace-check') {
    const clones = parseClones(rest);
    const result = await checkAgreementSource(await loadDiagram(input), clones);
    console.log(result.lines.join('\n'));
    if (result.unverified) process.exitCode = 2;
    return;
  }
  if (command === 'compare') {
    if (rest.length !== 1 || rest[0].startsWith('--'))
      throw new Error('compare には、修正前と修正後のファイルを 1 つずつ指定してください。');
    const comparison = compareAWSBoards(await loadBoard(input), await loadBoard(rest[0]));
    console.log(comparisonLines(comparison).join('\n'));
    process.exitCode = comparisonExitCode(comparison);
    return;
  }
  const options: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i];
    const value = rest[i + 1];
    if (
      ![
        '--port',
        '--host',
        '--root',
        '--json',
        '--out',
        '--dsl',
        '--view',
        '--paper',
        '--orientation',
        '--scale',
        '--pages',
        '--style',
        '--perspective',
        '--chapter',
        '--detail',
        '--allow-free',
        '--single-points',
        '--include-private-source',
      ].includes(key) ||
      !value ||
      value.startsWith('--')
    )
      throw new Error('オプション名と値を確認してください。');
    options[key] = value;
  }
  if (options['--include-private-source'] !== undefined) {
    includesPrivateSource(options['--include-private-source']);
    if (command !== 'html' && !(command === 'svg' && options['--style'] === 'agreement'))
      throw new Error(
        '--include-private-source は html、または svg --style agreement で指定してください。',
      );
  }
  // 標準出力の既存の形式を変えず、書き込む前に含まれる情報を示す。
  const notify = (lines: string[]): void => console.error(lines.join('\n'));
  if (
    command === 'import' &&
    ['--style', '--perspective', '--chapter', '--detail', '--allow-free', '--single-points'].some(
      (key) => options[key] !== undefined,
    )
  )
    throw new Error('合意用の書き出し指定は html または svg で使ってください。');
  if (command === 'inspect') {
    if (Object.keys(options).some((key) => key !== '--chapter'))
      throw new Error('inspect に指定できるのは --chapter だけです。');
    const report = await inspectFile(input, options['--chapter']);
    for (const line of inspectionLines(report)) console.log(line);
    if (!report.results.length)
      console.log('点検した項目がないため、問題なしとは判断していません。');
    process.exitCode = inspectionExitCode(report);
    return;
  }
  if (command === 'import') {
    const diagram = await importTerraformRepository({
      repository: input,
      root: options['--root'],
      json: options['--json'],
    });
    await writeFile(options['--out'] ?? 'model.json', JSON.stringify(diagram, null, 2) + '\n');
    if (options['--dsl']) await writeFile(options['--dsl'], serializeDSL(diagram));
    const unresolved = diagram.resources.reduce(
      (count, resource) => count + (resource.unresolved?.length ?? 0),
      0,
    );
    console.log(
      `${diagram.resources.length} 要素を取り込みました。未解決項目: ${unresolved} 件、診断: ${diagram.diagnostics.length} 件。`,
    );
    return;
  }
  const diagram = await loadDiagram(input);
  if (
    options['--style'] !== undefined ||
    ['--perspective', '--chapter', '--detail', '--allow-free', '--single-points'].some(
      (key) => options[key] !== undefined,
    )
  ) {
    if (options['--style'] !== 'agreement' || !['html', 'svg'].includes(command))
      throw new Error('新しい図は html または svg に --style agreement を指定してください。');
    if (!options['--out']) throw new Error('--out を指定してください。');
    if (command === 'svg' && options['--allow-free'] !== undefined)
      throw new Error('--allow-free は html で指定してください。');
    if (
      ['--view', '--scale', '--paper', '--orientation', '--pages'].some(
        (key) => options[key] !== undefined,
      )
    )
      throw new Error('合意用の図は --perspective と --chapter で指定してください。');
    await exportAgreementFile(diagram, command as 'html' | 'svg', options['--out'], {
      perspective: options['--perspective'],
      chapter: options['--chapter'],
      detail: options['--detail'],
      allowFree: options['--allow-free'],
      singlePoints: options['--single-points'],
      includePrivateSource: options['--include-private-source'],
      notify,
    });
    return;
  }
  if (command === 'validate') {
    console.log(
      `DSL は有効です: ${diagram.resources.length} 要素、${diagram.connections.length} 接続。`,
    );
    return;
  }
  if (command === 'dsl') {
    if (!options['--out']) throw new Error('--out を指定してください。');
    await writeFile(options['--out'], serializeDSL(diagram));
    return;
  }
  if (command === 'html') {
    if (!options['--out']) throw new Error('--out を指定してください。');
    if (diagram.agreement) {
      const share = prepareAgreementShare(
        diagram.agreement,
        includesPrivateSource(options['--include-private-source']),
        diagram.title,
      );
      if (share.notice.length) notify(share.notice);
      const shared = { ...diagram, agreement: share.agreement };
      await exportHTML(
        hasAgreementSource(diagram.agreement) ? withoutSourcePaths(shared) : shared,
        options['--out'],
      );
    } else await exportHTML(diagram, options['--out']);
    console.log(`HTML を保存しました: ${options['--out']}`);
    return;
  }
  if (command === 'svg' || command === 'png' || command === 'pdf') {
    if (!options['--out']) throw new Error('--out を指定してください。');
    if (
      command !== 'pdf' &&
      ['--paper', '--orientation', '--pages'].some((key) => options[key] !== undefined)
    )
      throw new Error('用紙・向き・分割はpdfで指定してください。');
    if (
      options['--view'] &&
      !diagram.views.some((view) => view.id === options['--view']) &&
      !['overview', 'service', 'network', 'security'].includes(options['--view'])
    )
      throw new Error('存在するviewを指定してください。');
    await exportStaticFile(diagram, command, options['--out'], {
      view: options['--view'],
      scale: options['--scale'] === undefined ? undefined : Number(options['--scale']),
      paper: options['--paper'] as 'A4' | 'A3' | undefined,
      orientation: options['--orientation'] as 'portrait' | 'landscape' | undefined,
      pages: options['--pages'] as 'fit' | 'tile' | undefined,
    });
    console.log(`${command.toUpperCase()} を保存しました: ${options['--out']}`);
    return;
  }
  if (command === 'preview') {
    const port = Number(options['--port'] ?? 5180);
    const host = options['--host'] ?? '127.0.0.1';
    if (!['127.0.0.1', '0.0.0.0'].includes(host))
      throw new Error('host は 127.0.0.1 または 0.0.0.0 を指定してください。');
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error('port は 1024〜65535 の整数を指定してください。');
    const servePreview = await previewHandler(diagram).catch(() => {
      throw new PreviewUnavailableError();
    });
    const server = createServer((req, res) => {
      void handleLLMRequest(req, res)
        .then((handled) => handled || handleRepositoryRequest(req, res))
        .then((handled) => {
          if (handled) return;
          servePreview(req, res);
        })
        .catch(() => res.writeHead(500).end());
    });
    server.on('error', () => {
      console.error('プレビューを起動できません。別の port を指定してください。');
      process.exitCode = 1;
    });
    server.listen(port, host, () =>
      console.log(
        `http://127.0.0.1:${port}/  (待ち受け: ${host}、終了: Ctrl+C)\n指定した図を見る: http://127.0.0.1:${port}/viewer.html`,
      ),
    );
    return;
  }
  throw new Error(`不明なコマンドです。\n${help}`);
}

main(process.argv.slice(2)).catch((error: unknown) => {
  if (error instanceof AgreementSVGUnavailableError || error instanceof PreviewUnavailableError) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  if (
    (['html', 'svg', 'png', 'pdf', 'trace-check', 'inspect', 'compare'].includes(
      process.argv[2] ?? '',
    ) ||
      process.argv.includes('--style')) &&
    error instanceof Error
  )
    console.error(error.message);
  console.error('処理に失敗しました。入力、オプション、出力先を確認してください。');
  process.exitCode = 1;
});
