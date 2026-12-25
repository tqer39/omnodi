import { handleLLMRequest } from './assistant/llm-server.js';
import { handleRepositoryRequest } from './assistant/server.js';
import { exportStaticFile } from './export-static.js';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { parseDSL } from './core/parser.js';
import { serializeDSL } from './core/serialize.js';
import type { Diagram } from './core/model.js';
import { validateDiagram } from './core/validate.js';
import { importTerraformRepository, TerraformInputError } from './terraform/index.js';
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
import { compareAWSBoards } from './core/aws-board-compare.js';
import { compareAgreements, type AgreementSide } from './core/agreement-compare.js';
import {
  CodeInputError,
  notImportedMessage,
  readCodeInput,
  reconcileAgreement,
  reconciliationExitCode,
  reconciliationLines,
  type CodeInput,
  type Reconciliation,
} from './core/agreement-reconcile.js';
import { comparisonExitCode, comparisonLines, type Comparison } from './core/comparison.js';
import {
  inspectAWSBoard,
  inspectAgreement,
  inspectionExitCode,
  inspectionLines,
  type InspectionReport,
} from './core/inspection.js';
import { addAgreementAttack, addBoardAttack } from './core/attack-reach.js';

const help = `Omnodi\n\n  validate <file.infra>\n  inspect <aws-board.json|file.infra> [--chapter ID] [--attack true|false]\n  compare <修正前の aws-board.json|file.infra> <修正後の aws-board.json|file.infra> [--chapter ID] [--with-chapter ID]\n  compare <file.infra> --chapter <修正前の章の ID> --with-chapter <修正後の章の ID>\n  reconcile <agreement.infra> --code <model.json> [--code ...] [--chapter ID]\n  preview <file.infra|model.json> [--port 5180] [--host 127.0.0.1|0.0.0.0]\n  import <repository> [--root .] [--json plan.json] [--hand hand.infra] [--out model.json] [--dsl output.infra]\n    読み切れたと言えないときは、標準エラー、--out の diagnostics、--dsl のコメントに診断を出します（終了コードは 0）。存在しない --root と、失敗した plan（errored が true）は入力の誤りとして 1 で終わります。\n    --hand は、手書きの .infra を取り込み結果に重ねます。部品の address が同じなら重ね、なければ手書きの部品として足します。手書きが勝つのは表示名だけで、取り込んだ値との違い、見つからない address、名前が変わった可能性は、上と同じ場所に知らせます（終了コードは 0）。重ねられない手書きは 1 で終わります。\n  dsl <model.json> --out output.infra\n  trace-check <file.infra|model.json> --clone <source ID>=<clone のパス> [--clone ...]\n    trace に書いた行を、指定したローカルの clone と照合します。終了コードは 0＝すべて一致、2＝未再確認あり、1＝照合できない。\n  html <file.infra|model.json> --out diagram.html\n  svg|png|pdf <file.infra|model.json> --out output [--view id] [--scale 1]\n  html|svg: [--style agreement] [--perspective process|network|authentication|security] [--chapter ID] [--detail simple|full|parameters|source] [--allow-free true|false] [--single-points true|false]\n  html|svg: [--include-private-source true|false] 非公開のコードとの対応も含める。既定は false で、公開と指定した source の対応だけを含めます。\n  pdf: [--paper A4|A3] [--orientation landscape|portrait] [--pages fit|tile]\n  inspect: 終了コードは 0=問題なし、2=満たさない項目あり、3=判断できない項目あり（満たさない項目はない）、1=入力の誤り。\n    --attack true は、入口から機密データに届くまでに乗っ取る台数の点検を足します。図の線だけで 1 台以下なら「問題あり」、止めると書かれていない所や分からない所があれば「判断できない」です。既定は false です。\n  compare: AWS 構成図の 2 案か、合意用の設計の 2 つの章を比べます。合意用の設計のファイルを 2 つ指定したときは、--chapter の ID の章どうしを比べます。修正後の章の ID が違うときは --with-chapter も指定します。終了コードは 0=悪くなった項目なし、2=悪くなった項目あり、3=判断できない項目あり（悪くなった項目はない）、1=入力の誤り。\n  reconcile: 合意用の図の部品を、code に書いた Terraform のアドレスで、import --out の JSON と照合します。手順（通信・認証・権限）は照合しません。終了コードは 0=差がない、2=差がある（判断できない項目があっても 2）、3=差は見つからないが判断できない項目がある（または照合した部品がない）、1=入力の誤り。\n  agreement: --perspective の明示指定は、その章に手順がある観点に限ります。--chapter 省略時は最初の章を検査します。\n\nTerraform の JSON は terraform show -json で事前に生成してください。\n`;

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
async function inspectFile(
  path: string,
  chapter: string | undefined,
  attack: boolean,
): Promise<InspectionReport> {
  const inspectBoard = (board: AWSBoard): InspectionReport =>
    attack ? addBoardAttack(inspectAWSBoard(board), board) : inspectAWSBoard(board);
  const source = await readFile(path, 'utf8');
  if (path.endsWith('.json')) {
    if (chapter !== undefined) throw new Error('--chapter は合意用の設計で指定してください。');
    return inspectBoard(readAWSBoard(source));
  }
  const diagram = await loadDiagram(path);
  if (diagram.agreement) {
    if (
      chapter !== undefined &&
      !diagram.agreement.flows.some((f) => f.chapters.some((c) => c.id === chapter))
    )
      throw new Error('存在する章の ID を指定してください。');
    const report = inspectAgreement(diagram.agreement, chapter);
    return attack ? addAgreementAttack(report, diagram.agreement, chapter) : report;
  }
  if (chapter !== undefined) throw new Error('--chapter は合意用の設計で指定してください。');
  return inspectBoard(boardFromDSL(source));
}
/** DSL には点検の方針を書けないため、置き場所の点検（Well-Architected）として扱う。 */
function boardFromDSL(source: string): AWSBoard {
  const board = readAWSBoard(source, true);
  board.mode = 'wa';
  return board;
}
/** 比べる片方。AWS 構成図か、合意用の設計の 1 つの章。 */
type CompareInput = { board: AWSBoard } | { side: AgreementSide };
const agreementCompareFormat =
  '合意用の設計の比較には .infra を指定してください。保存ファイル（.json）は、流れを書く画面の「別の設計と比べる」で比べられます。';
function isAgreementDraft(source: string): boolean {
  try {
    return /^omnodi-agreement-/.test(JSON.parse(source)?.format);
  } catch {
    return false;
  }
}
/** 2 つのうちどちらの入力の誤りかが分かるよう、ファイル名を添える。 */
async function loadCompareInput(
  path: string,
  chapterId: string | undefined,
): Promise<CompareInput> {
  try {
    const source = await readFile(path, 'utf8');
    const agreement = path.endsWith('.json') ? undefined : (await loadDiagram(path)).agreement;
    if (!agreement) {
      // 合意用の保存ファイルは画面でだけ比べられるので、使えるファイルの種類を伝える。
      if (path.endsWith('.json') && (chapterId !== undefined || isAgreementDraft(source)))
        throw new Error(agreementCompareFormat);
      if (chapterId !== undefined)
        throw new Error('--chapter と --with-chapter は合意用の設計で指定してください。');
      return { board: path.endsWith('.json') ? readAWSBoard(source) : boardFromDSL(source) };
    }
    const chapters = agreement.flows.flatMap((f) => f.chapters);
    // 章が 2 つ以上あるとき、どの章を比べたかを推測で決めない。
    const chapter =
      chapterId === undefined && chapters.length === 1
        ? chapters[0]
        : chapters.find((c) => c.id === chapterId);
    if (!chapter)
      throw new Error(
        chapters.length
          ? `${chapterId === undefined ? '比べる章を --chapter で指定してください' : '存在する章の ID を指定してください'}（${chapters.map((c) => c.id).join('、')}）。`
          : '合意用の設計に章がないため比べられません。',
      );
    return { side: { agreement, chapter } };
  } catch (error) {
    throw new Error(`${path}：${error instanceof Error ? error.message : '読み込めません。'}`, {
      cause: error,
    });
  }
}
const compareUsage =
  'compare には、修正前と修正後のファイルを 1 つずつ指定するか、合意用の設計 1 つに --chapter と --with-chapter で章を 2 つ指定してください。';
async function compareInputs(args: string[]): Promise<Comparison> {
  const files: string[] = [];
  const chapters: Record<string, string> = {};
  for (let i = 0; i < args.length; i++)
    if (args[i] === '--chapter' || args[i] === '--with-chapter') {
      const value = args[i + 1];
      if (value === undefined || value.startsWith('--') || Object.hasOwn(chapters, args[i]))
        throw new Error(`${args[i]} には章の ID を 1 つ指定してください。`);
      chapters[args[i]] = value;
      i++;
    } else if (args[i].startsWith('--')) throw new Error(compareUsage);
    else files.push(args[i]);
  const { '--chapter': chapter, '--with-chapter': withChapter } = chapters;
  const single = files.length === 1;
  if (files.length > 2 || (single && (chapter === undefined || withChapter === undefined)))
    throw new Error(compareUsage);
  if (single && chapter === withChapter)
    throw new Error('--chapter と --with-chapter には別の章を指定してください。');
  const before = await loadCompareInput(files[0], chapter);
  // 2 つのファイルでは、同じ ID の章どうしを比べる。
  const after = await loadCompareInput(files[1] ?? files[0], withChapter ?? chapter);
  if ('board' in before && 'board' in after) return compareAWSBoards(before.board, after.board);
  if ('side' in before && 'side' in after) return compareAgreements(before.side, after.side);
  throw new Error('AWS 構成図と合意用の設計は比べられません。');
}

const reconcileUsage =
  'reconcile には、合意用の設計（.infra）を 1 つと、--code <import --out の JSON> を 1 つ以上指定してください。';
async function reconcileInputs(args: string[]): Promise<Reconciliation> {
  const [file, ...rest] = args;
  const codes: string[] = [];
  let chapter: string | undefined;
  for (let i = 0; i < rest.length; i += 2) {
    const [key, value] = [rest[i], rest[i + 1]];
    if (!value || value.startsWith('--')) throw new Error(reconcileUsage);
    if (key === '--code') codes.push(value);
    else if (key === '--chapter' && chapter === undefined) chapter = value;
    else throw new Error(reconcileUsage);
  }
  if (!codes.length || file.endsWith('.json')) throw new Error(reconcileUsage);
  const { agreement } = await loadDiagram(file);
  if (!agreement) throw new Error(`${file}：合意用の設計（agreement）がありません。`);
  const inputs = [];
  for (const path of codes) {
    const source = await readFile(path, 'utf8').catch(() => {
      throw new Error(`${path}：読み込めません。`);
    });
    let input: CodeInput | undefined;
    // 解析の誤りには中身の一部が入る。plan の JSON を渡し間違えても、機密値を出さない。
    let reason = notImportedMessage;
    try {
      input = readCodeInput(validateDiagram(JSON.parse(source) as unknown));
    } catch (error) {
      if (error instanceof CodeInputError) reason = error.message;
    }
    if (!input) throw new Error(`${path}：${reason}`);
    inputs.push(input);
  }
  return reconcileAgreement(agreement, inputs, chapter);
}

async function loadHand(path: string, outputs: (string | undefined)[]): Promise<Diagram> {
  const file = await stat(path).catch(() => undefined);
  if (!file?.isFile() || path.endsWith('.json'))
    throw new TerraformInputError('--hand には、手書きの .infra ファイルを指定してください。');
  for (const output of outputs) {
    const target = output === undefined ? undefined : await stat(output).catch(() => undefined);
    if (target && target.dev === file.dev && target.ino === file.ino)
      throw new TerraformInputError(
        '--hand と同じファイルには書き出せません。--out と --dsl に別のファイルを指定してください。',
      );
  }
  return loadDiagram(path);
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
    const comparison = await compareInputs([input, ...rest]);
    console.log(comparisonLines(comparison).join('\n'));
    process.exitCode = comparisonExitCode(comparison);
    return;
  }
  if (command === 'reconcile') {
    const result = await reconcileInputs([input, ...rest]);
    console.log(reconciliationLines(result).join('\n'));
    process.exitCode = reconciliationExitCode(result);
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
        '--hand',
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
        '--attack',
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
  if (options['--hand'] !== undefined && command !== 'import')
    throw new TerraformInputError('--hand は import で指定してください。');
  if (options['--attack'] !== undefined && command !== 'inspect')
    throw new Error('--attack は inspect で指定してください。');
  if (command === 'inspect') {
    if (Object.keys(options).some((key) => key !== '--chapter' && key !== '--attack'))
      throw new Error('inspect に指定できるのは --chapter と --attack だけです。');
    const attack = options['--attack'] ?? 'false';
    if (attack !== 'true' && attack !== 'false')
      throw new Error('--attack は true または false で指定してください。');
    const report = await inspectFile(input, options['--chapter'], attack === 'true');
    for (const line of inspectionLines(report)) console.log(line);
    if (!report.results.length)
      console.log('点検した項目がないため、問題なしとは判断していません。');
    process.exitCode = inspectionExitCode(report);
    return;
  }
  if (command === 'import') {
    const out = options['--out'] ?? 'model.json';
    const hand = options['--hand']
      ? await loadHand(options['--hand'], [out, options['--dsl']])
      : undefined;
    const diagram = await importTerraformRepository({
      repository: input,
      root: options['--root'],
      json: options['--json'],
      hand,
    });
    await writeFile(out, JSON.stringify(diagram, null, 2) + '\n');
    // ファイル名の改行や制御文字で、DSL の宣言やログの行を足させない。
    const notes = diagram.diagnostics.map((d) =>
      `取り込みの診断 [${d.code}] ${d.message}`.replace(/[\p{Cc}\u2028\u2029]/gu, ' '),
    );
    // DSL には診断を持つ場所がないため、コメントで残す。
    if (options['--dsl'])
      await writeFile(
        options['--dsl'],
        notes.map((note) => `# ${note}\n`).join('') + serializeDSL(diagram),
      );
    if (notes.length) notify(notes);
    const unresolved = diagram.resources.reduce(
      (count, resource) => count + (resource.unresolved?.length ?? 0),
      0,
    );
    const imported = diagram.resources.filter((r) => r.provenance?.kind !== 'design').length;
    console.log(
      `${imported} 要素を取り込みました。${hand ? `手書きだけの部品: ${diagram.resources.length - imported} 件、` : ''}未解決項目: ${unresolved} 件、診断: ${diagram.diagnostics.length} 件。`,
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
  if (error instanceof TerraformInputError) console.error(error.message);
  if (error instanceof AgreementSVGUnavailableError || error instanceof PreviewUnavailableError) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  if (
    (['html', 'svg', 'png', 'pdf', 'trace-check', 'inspect', 'compare', 'reconcile'].includes(
      process.argv[2] ?? '',
    ) ||
      process.argv.includes('--style')) &&
    error instanceof Error
  )
    console.error(error.message);
  console.error('処理に失敗しました。入力、オプション、出力先を確認してください。');
  process.exitCode = 1;
});
