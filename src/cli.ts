import { handleLLMRequest } from './assistant/llm-server.js';
import { handleRepositoryRequest } from './assistant/server.js';
import { exportStaticFile } from './export-static.js';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { parseDSL, type ParseLimits } from './core/parser.js';
import { serializeDSL } from './core/serialize.js';
import type { Diagram } from './core/model.js';
import { catalogNotices, diagramKinds, dslCatalog, type DiagramKind } from './dsl-catalog.js';
import { validateDiagram } from './core/validate.js';
import {
  importTerraformRepository,
  TerraformInputError,
  type DiagnosticPlaces,
} from './terraform/index.js';
import { exportHTML } from './export.js';
import { previewHandler, PreviewUnavailableError } from './preview.js';
import {
  hasAgreementCodeInfo,
  prepareAgreementShare,
  withoutSourcePaths,
  type AgreementShareOptions,
} from './core/agreement-source.js';
import { codeInfoNotice, credentialNotice, withoutCodeInfo } from './core/code-info.js';
import { mergeNotices, shareNoticeLines, type ShareNotice } from './core/share-notice.js';
import { checkAgreementSource, parseClones } from './source-check.js';
import { exportAgreementFile, AgreementSVGUnavailableError } from './export-agreement.js';
import { readAWSBoard, type AWSBoard } from './core/aws-board.js';
import { compareAWSBoards } from './core/aws-board-compare.js';
import { compareAgreements, type AgreementSide } from './core/agreement-compare.js';
import {
  notImportedMessage,
  readCodeInput,
  reconcileAgreement,
  reconciliationExitCode,
  reconciliationLines,
} from './core/agreement-reconcile.js';
import { comparisonExitCode, comparisonLines, type Comparison } from './core/comparison.js';
import {
  inspectAWSBoard,
  inspectAgreement,
  inspectionExitCode,
  inspectionLines,
  notInspectedLine,
  type InspectionReport,
} from './core/inspection.js';
import { compareAgreementAttack, compareBoardAttack } from './core/attack-compare.js';
import { addAgreementAttack, addBoardAttack } from './core/attack-reach.js';
import {
  compareReport,
  DSLInputError,
  dslInputError,
  errorReport,
  exportReport,
  failedMessage,
  FileInputError,
  formatReport,
  importReport,
  inspectReport,
  isJSONCommand,
  jsonCommands,
  reconcileReport,
  sourceCheckReport,
  schemaLines,
  schemaReport,
  validateReport,
  type OutputReport,
  type ReconcileInput,
} from './cli-output.js';

const help = `Omnodi\n\n  schema [agreement|architecture|aws-board]\n    .infra に書ける宣言・属性・決まった値・部品の種別・アイコンと、そのまま通る例を JSON で出します。--format text は短い一覧です。\n  validate <file.infra>\n    --format json では、誤りと注意に直し方（fixes）が付きます。\n  inspect <aws-board.json|file.infra> [--chapter ID] [--attack true|false]\n  compare <修正前の aws-board.json|file.infra> <修正後の aws-board.json|file.infra> [--chapter ID] [--with-chapter ID] [--attack true|false]\n  compare <file.infra> --chapter <修正前の章の ID> --with-chapter <修正後の章の ID> [--attack true|false]\n  reconcile <agreement.infra> --code <model.json> [--code ...] [--chapter ID]\n  preview <file.infra|model.json> [--port 5180] [--host 127.0.0.1|0.0.0.0]\n  import <repository> [--root .] [--json plan.json] [--out model.json] [--dsl output.infra]\n    読み切れたと言えないときは、標準エラー、--out の diagnostics、--dsl のコメントに診断を出します（終了コードは 0）。存在しない --root と、失敗した plan（errored が true）は入力の誤りとして 1 で終わります。\n  dsl <model.json> --out output.infra\n  trace-check <file.infra|model.json> --clone <source ID>=<clone のパス> [--clone ...]\n    trace に書いた行を、指定したローカルの clone と照合します。終了コードは 0＝すべて一致、2＝未再確認あり、1＝照合できない。\n  html <file.infra|model.json> --out diagram.html\n  svg|png|pdf <file.infra|model.json> --out output [--view id] [--scale 1]\n  html|svg: [--style agreement] [--perspective process|network|authentication|security] [--chapter ID] [--detail simple|full|parameters|source] [--allow-free true|false] [--single-points true|false] [--attack true|false]\n  html・svg・png・pdf の共有: 合意用の図では、公開と指定した source の対応と、その source を書いた部品の code だけを含めます。部品の code は、書かなければ除きます。取り込んだ構成図では、Terraform のアドレスなどを含み、知らせを出します。\n  html|svg: [--include-code true|false] 合意用の図で、公開と書いていない部品の code も含める。既定は false です。\n  html|svg: [--include-private-source true|false] 合意用の図で、非公開のコードとの対応と code をすべて含める。既定は false です。\n  html|svg|png|pdf: [--exclude-code-info true|false] コードの情報をすべて除く。合意用の図では公開の対応と code も、取り込んだ構成図ではアドレス・ファイル名・行などを除きます。既定は false です。\n  合意用の図だけのファイルは、html か svg に --style agreement を付けて書き出します。付けないと、入力の誤りとして 1 で終わります。\n  pdf: [--paper A4|A3] [--orientation landscape|portrait] [--pages fit|tile]\n  inspect: 終了コードは 0=問題なし、2=満たさない項目あり、3=判断できない項目あり（満たさない項目はない）、1=入力の誤り。\n    --attack true は、入口から機密データに届くまでに乗っ取る台数の点検を足します。html・svg では --perspective security のときに印と表を出します。図の線だけで 1 台以下なら「問題あり」、止めると書かれていない所や分からない所があれば「判断できない」です。既定は false です。\n  compare: AWS 構成図の 2 案か、合意用の設計の 2 つの章を比べます。合意用の設計のファイルを 2 つ指定したときは、--chapter の ID の章どうしを比べます。修正後の章の ID が違うときは --with-chapter も指定します。--attack true は、機密データに届くまでに乗っ取る台数の増減を足します（既定は false）。台数が減れば「悪くなった」、どちらかの図で判断できなければ「判断できない」です。終了コードは 0=悪くなった項目なし、2=悪くなった項目あり、3=判断できない項目あり（悪くなった項目はない）、1=入力の誤り。\n  reconcile: 合意用の図の部品を、code に書いた Terraform のアドレスで、import --out の JSON と照合します。手順（通信・認証・権限）は照合しません。終了コードは 0=差がない、2=差がある（判断できない項目があっても 2）、3=差は見つからないが判断できない項目がある（または照合した部品がない）、1=入力の誤り。\n  --format json: 結果を JSON 1 つで標準出力に出します。誤り（終了コード 1）も JSON です。終了コードは変わりません。対応するのは schema（既定が JSON）、validate、inspect、compare、reconcile、trace-check、import、dsl、html、svg、png、pdf です。形は docs/cli-json.md と schemas/cli-output.schema.json にあります。\n  agreement: --perspective の明示指定は、その章に手順がある観点に限ります。--chapter 省略時は最初の章を検査します。\n\nTerraform の JSON は terraform show -json で事前に生成してください。\n`;

export async function loadDiagram(path: string, places?: ParseLimits['places']): Promise<Diagram> {
  const source = await readFile(path, 'utf8');
  if (path.endsWith('.json')) {
    return validateDiagram(JSON.parse(source) as unknown);
  }
  const result = parseDSL(source, { places });
  if (!result.diagram || result.diagnostics.some((d) => d.severity === 'error'))
    throw new DSLInputError(path, result.diagnostics);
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
    throw new FileInputError(path, error instanceof Error ? error.message : '読み込めません。', {
      cause: error,
    });
  }
}
const compareUsage =
  'compare には、修正前と修正後のファイルを 1 つずつ指定するか、合意用の設計 1 つに --chapter と --with-chapter で章を 2 つ指定してください。';
async function compareInputs(args: string[]): Promise<{ files: string[]; comparison: Comparison }> {
  const files: string[] = [];
  const chapters: Record<string, string> = {};
  let attack: string | undefined;
  for (let i = 0; i < args.length; i++)
    if (args[i] === '--attack') {
      if (attack !== undefined || !['true', 'false'].includes(args[i + 1]))
        throw new Error('--attack は true または false で、1 回だけ指定してください。');
      attack = args[++i];
    } else if (args[i] === '--chapter' || args[i] === '--with-chapter') {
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
  if ('board' in before && 'board' in after) {
    const comparison = compareAWSBoards(before.board, after.board);
    return {
      files,
      comparison:
        attack === 'true' ? compareBoardAttack(comparison, before.board, after.board) : comparison,
    };
  }
  if ('side' in before && 'side' in after) {
    const comparison = compareAgreements(before.side, after.side);
    return {
      files,
      comparison:
        attack === 'true'
          ? compareAgreementAttack(comparison, before.side, after.side)
          : comparison,
    };
  }
  throw new Error('AWS 構成図と合意用の設計は比べられません。');
}

const reconcileUsage =
  'reconcile には、合意用の設計（.infra）を 1 つと、--code <import --out の JSON> を 1 つ以上指定してください。';
async function reconcileInputs(args: string[]): Promise<ReconcileInput> {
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
  if (!agreement) throw new FileInputError(file, '合意用の設計（agreement）がありません。');
  const inputs = [];
  for (const path of codes) {
    const source = await readFile(path, 'utf8').catch((cause: unknown) => {
      throw new FileInputError(path, '読み込めません。', { cause });
    });
    try {
      inputs.push({
        file: path,
        input: readCodeInput(validateDiagram(JSON.parse(source) as unknown)),
      });
    } catch {
      // 解析の誤りには中身の一部が入る。plan の JSON を渡し間違えても、機密値を出さない。
      throw new FileInputError(path, notImportedMessage);
    }
  }
  const result = reconcileAgreement(
    agreement,
    inputs.map(({ input }) => input),
    chapter,
  );
  return { file, codes: inputs, result };
}

/** 途中で失敗したときも、書き終えたファイルを JSON で伝える。 */
let written: { format: string; file: string }[] = [];
class FormatError extends Error {}
/** どのコマンドでも同じ場所に書けるよう、--format だけを先に取り出す。 */
function takeFormat(args: string[]): { args: string[]; json: boolean; error?: FormatError } {
  const rest: string[] = [];
  const values: (string | undefined)[] = [];
  let error: FormatError | undefined;
  for (let i = 0; i < args.length; i++)
    if (args[i] === '--format' || args[i].startsWith('--format=')) {
      // ほかの指定の値が抜けたまま、その次の語を値として読ませない。
      if (args[i - 1]?.startsWith('--'))
        error = new FormatError(`${args[i - 1]} の値を指定してください。`);
      // 値がないときは、次の --format json を値として読まず、誤りを JSON で返せるようにする。
      if (args[i] !== '--format') values.push(args[i].slice('--format='.length));
      else values.push(args[i + 1]?.startsWith('--') ? undefined : args[++i]);
    } else rest.push(args[i]);
  if (values.length > 1 || values.some((v) => v !== 'json' && v !== 'text'))
    error = new FormatError('--format には json か text を 1 つ指定してください。');
  // schema は LLM が読む一覧なので、指定がなければ JSON にする。
  if (!values.length && rest[0] === 'schema') values.push('json');
  // 指定が重なっても、json があれば、受け取る側が読めるよう誤りも JSON で返す。
  return { args: rest, json: values.includes('json'), ...(error ? { error } : {}) };
}

const isExportFormat = (command: string): command is 'html' | 'svg' | 'png' | 'pdf' =>
  ['html', 'svg', 'png', 'pdf'].includes(command);

/** リンクでつながった別の名前も、同じファイルとみなす。 */
async function sameFile(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all(
    [a, b].map((path) => stat(path, { bigint: true }).catch(() => undefined)),
  );
  return !!x && !!y && x.dev === y.dev && x.ino === y.ino;
}

async function main(args: string[], json: boolean) {
  const [command, input, ...rest] = args;
  if (json && !isJSONCommand(command))
    throw new FormatError(`--format json を使えるコマンドは ${jsonCommands.join('、')} です。`);
  const print = (report: OutputReport): void => {
    console.log(formatReport(command, report));
    process.exitCode = report.exitCode;
  };
  if (!command || command === '--help' || command === 'help') {
    console.log(help);
    return;
  }
  if (command === 'schema') {
    if (
      rest.length ||
      (input !== undefined && !(diagramKinds as readonly string[]).includes(input))
    )
      throw new Error(`schema に指定できるのは ${diagramKinds.join('・')} のどれか 1 つです。`);
    const diagrams = dslCatalog(input === undefined ? diagramKinds : [input as DiagramKind]);
    if (json) return print(schemaReport(diagrams));
    console.log(schemaLines(diagrams).join('\n'));
    return;
  }
  if (!input || input.startsWith('--'))
    throw new Error('入力ファイルまたはリポジトリを指定してください。');
  if (command === 'trace-check') {
    const clones = parseClones(rest);
    const result = await checkAgreementSource(await loadDiagram(input), clones);
    if (json) return print(sourceCheckReport(input, result));
    console.log(result.lines.join('\n'));
    if (result.unverified) process.exitCode = 2;
    return;
  }
  if (command === 'compare') {
    const { files, comparison } = await compareInputs([input, ...rest]);
    if (json) return print(compareReport(files, comparison));
    console.log(comparisonLines(comparison).join('\n'));
    process.exitCode = comparisonExitCode(comparison);
    return;
  }
  if (command === 'reconcile') {
    const reconciled = await reconcileInputs([input, ...rest]);
    if (json) return print(reconcileReport(reconciled));
    const { result } = reconciled;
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
        '--include-code',
        '--exclude-code-info',
      ].includes(key) ||
      !value ||
      value.startsWith('--')
    )
      throw new Error('オプション名と値を確認してください。');
    options[key] = value;
  }
  const enabled = (key: string): boolean => {
    const value = options[key];
    if (value !== undefined && value !== 'true' && value !== 'false')
      throw new Error(`${key} は true または false で指定してください。`);
    return value === 'true';
  };
  const share: AgreementShareOptions = {
    includePrivate: enabled('--include-private-source'),
    includeCode: enabled('--include-code'),
    excludeAll: enabled('--exclude-code-info'),
  };
  for (const key of ['--include-private-source', '--include-code'])
    if (
      options[key] !== undefined &&
      command !== 'html' &&
      !(command === 'svg' && options['--style'] === 'agreement')
    )
      throw new Error(`${key} は html、または svg --style agreement で指定してください。`);
  if (options['--exclude-code-info'] !== undefined && !isExportFormat(command))
    throw new Error('--exclude-code-info は html・svg・png・pdf で指定してください。');
  if (share.excludeAll && (share.includePrivate || share.includeCode))
    throw new Error(
      '--exclude-code-info true は、--include-code true・--include-private-source true と一緒に指定できません。',
    );
  // 標準出力の既存の形式を変えず、書き込む前に含まれる情報を示す。
  const notices: ShareNotice[] = [];
  const notify = (added: ShareNotice[]): void => {
    if (json) notices.push(...added);
    else console.error(shareNoticeLines(added).join('\n'));
  };
  if (
    command === 'import' &&
    ['--style', '--perspective', '--chapter', '--detail', '--allow-free', '--single-points'].some(
      (key) => options[key] !== undefined,
    )
  )
    throw new Error('合意用の書き出し指定は html または svg で使ってください。');
  if (
    options['--attack'] !== undefined &&
    command !== 'inspect' &&
    !(['html', 'svg'].includes(command) && options['--style'] === 'agreement')
  )
    throw new Error('--attack は inspect か、html・svg の --style agreement で指定してください。');
  if (command === 'inspect') {
    if (Object.keys(options).some((key) => key !== '--chapter' && key !== '--attack'))
      throw new Error('inspect に指定できるのは --chapter と --attack だけです。');
    const attack = options['--attack'] ?? 'false';
    if (attack !== 'true' && attack !== 'false')
      throw new Error('--attack は true または false で指定してください。');
    const report = await inspectFile(input, options['--chapter'], attack === 'true');
    if (json) return print(inspectReport(input, report));
    for (const line of inspectionLines(report)) console.log(line);
    if (!report.results.length) console.log(notInspectedLine);
    process.exitCode = inspectionExitCode(report);
    return;
  }
  if (command === 'import') {
    const places: DiagnosticPlaces = new Map();
    const output = options['--out'] ?? 'model.json';
    const diagram = await importTerraformRepository({
      repository: input,
      root: options['--root'],
      json: options['--json'],
      places,
    });
    await writeFile(output, JSON.stringify(diagram, null, 2) + '\n');
    written = [{ format: 'model', file: output }];
    // ファイル名の改行や制御文字で、DSL の宣言やログの行を足させない。
    const notes = diagram.diagnostics.map((d) =>
      `取り込みの診断 [${d.code}] ${d.message}`.replace(/[\p{Cc}\u2028\u2029]/gu, ' '),
    );
    // DSL には診断を持つ場所がないため、コメントで残す。
    const dsl = options['--dsl'];
    if (dsl) {
      const text = notes.map((note) => `# ${note}\n`).join('') + serializeDSL(diagram);
      // --out と同じファイルなら、モデルは DSL に上書きされて残らない。
      const overwrites = await sameFile(dsl, output);
      try {
        await writeFile(dsl, text);
      } catch (error) {
        // 開けた時点で中身は消えている。開けなかったときだけ、モデルが残る。
        if (overwrites && (error as NodeJS.ErrnoException).syscall !== 'open') written = [];
        throw error;
      }
      if (overwrites) written = [];
      written.push({ format: 'dsl', file: dsl });
    }
    const unresolved = diagram.resources.reduce(
      (count, resource) => count + (resource.unresolved?.length ?? 0),
      0,
    );
    const message = `${diagram.resources.length} 要素を取り込みました。未解決項目: ${unresolved} 件、診断: ${diagram.diagnostics.length} 件。`;
    if (json)
      return print(
        importReport(
          [input, ...(options['--json'] ? [options['--json']] : [])],
          diagram,
          places,
          message,
          {
            resources: diagram.resources.length,
            unresolved,
            diagnostics: diagram.diagnostics.length,
          },
          written,
        ),
      );
    if (notes.length) console.error(notes.join('\n'));
    console.log(message);
    return;
  }
  const places: NonNullable<ParseLimits['places']> = new Map();
  const diagram = await loadDiagram(input, places);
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
      attack: options['--attack'],
      share,
      notify,
    });
    if (json) print(exportReport(command, input, options['--out'], notices));
    return;
  }
  if (command === 'validate') {
    const message = `DSL は有効です: ${diagram.resources.length} 要素、${diagram.connections.length} 接続。`;
    if (json) {
      return print(validateReport(input, diagram, message, catalogNotices(diagram, places)));
    }
    console.log(message);
    return;
  }
  if (command === 'dsl') {
    if (!options['--out']) throw new Error('--out を指定してください。');
    await writeFile(options['--out'], serializeDSL(diagram));
    if (json) print(exportReport(command, input, options['--out']));
    return;
  }
  if (isExportFormat(command) && diagram.agreement) {
    // 中身のない図を、書き出せたように見せない。
    if (!diagram.resources.length)
      throw new Error(
        `合意用の図は、--style agreement を付けないと中身のない図になります。html か svg に --style agreement を指定してください。${command === 'png' || command === 'pdf' ? `${command} には対応していません。印刷は、書き出した HTML をブラウザーで開いて行います。` : ''}`,
      );
    notify([
      {
        code: 'share.agreement-hidden',
        text: '注意：このファイルの合意用の図は、この書き出しでは表示されません。見せるには html か svg に --style agreement を指定してください。',
      },
    ]);
  }
  const redacted =
    isExportFormat(command) && share.excludeAll ? withoutCodeInfo(diagram) : undefined;
  const drawn = redacted?.diagram ?? diagram;
  const shared =
    command === 'html' && drawn.agreement
      ? prepareAgreementShare(drawn.agreement, share, drawn.title, diagram)
      : undefined;
  if (isExportFormat(command)) {
    const found = mergeNotices([
      ...(redacted?.notice ?? codeInfoNotice(diagram, command)),
      ...credentialNotice(drawn, diagram),
      ...(shared?.notices ?? []),
    ]);
    if (found.length) notify(found);
  }
  if (command === 'html') {
    if (!options['--out']) throw new Error('--out を指定してください。');
    const page = shared ? { ...drawn, agreement: shared.agreement } : drawn;
    await exportHTML(
      drawn.agreement && hasAgreementCodeInfo(drawn.agreement) ? withoutSourcePaths(page) : page,
      options['--out'],
    );
    if (json) return print(exportReport(command, input, options['--out'], notices));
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
    await exportStaticFile(drawn, command, options['--out'], {
      view: options['--view'],
      scale: options['--scale'] === undefined ? undefined : Number(options['--scale']),
      paper: options['--paper'] as 'A4' | 'A3' | undefined,
      orientation: options['--orientation'] as 'portrait' | 'landscape' | undefined,
      pages: options['--pages'] as 'fit' | 'tile' | undefined,
    });
    if (json) return print(exportReport(command, input, options['--out'], notices));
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

const { args, json, error: formatError } = takeFormat(process.argv.slice(2));
(formatError ? Promise.reject(formatError) : main(args, json)).catch((error: unknown) => {
  if (json) {
    const known =
      isJSONCommand(args[0]) || ['preview', 'help', '--help'].includes(args[0]) ? args[0] : null;
    console.log(formatReport(known, { ...errorReport(error, args), outputs: written }));
    process.exitCode = 1;
    return;
  }
  const dsl = dslInputError(error);
  for (const d of dsl?.diagnostics ?? [])
    console.error(`${dsl!.file}:${d.line}:${d.column} [${d.code}] ${d.message}`);
  if (error instanceof FormatError) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  if (error instanceof TerraformInputError) console.error(error.message);
  if (error instanceof AgreementSVGUnavailableError || error instanceof PreviewUnavailableError) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  if (
    ([
      'html',
      'svg',
      'png',
      'pdf',
      'trace-check',
      'inspect',
      'compare',
      'reconcile',
      'schema',
    ].includes(args[0] ?? '') ||
      process.argv.includes('--style')) &&
    error instanceof Error
  )
    console.error(error.message);
  console.error(failedMessage);
  process.exitCode = 1;
});
