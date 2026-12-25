import { execFile, execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import type { Browser } from '@playwright/test';
import { hasAgreementTrace } from '../src/core/agreement-source.js';
import { hasAgreementParameters } from '../src/core/agreement-view.js';
import { agreementPerspectives } from '../src/core/model.js';
import { parseDSL } from '../src/core/parser.js';

/** 1 回の CLI の実行。見本は、どちらの版にも比べる元の版のものを渡す。 */
interface OutputRun {
  label: string;
  args: string[];
  /** CLI が書き出すファイル。 */
  files: string[];
  /** 書き出した合意用の HTML を開き、画面と SVG も比べる。 */
  screen: boolean;
}
interface Sample {
  path: string;
  source: string;
}
/** 「終了コード」「標準出力」「output.svg」など、比べる部分ごとの中身。 */
type Outputs = Record<string, string>;
export interface OutputDifference {
  index: number;
  part: string;
  before?: string;
  after?: string;
}

const boardPairs = [['tests/fixtures/aws-board-2az.infra', 'tests/fixtures/aws-board-3az.infra']];
const terraform = 'examples/terraform';
const details = ['simple', 'full', 'parameters', 'source'];
const unread =
  'PNG と PDF、trace-check、reconcile、import --hand、preview、従来の図の画面、再生やクリックの後の画面、依存の更新による違い';

export function planRuns(samples: Sample[], hasTerraform: boolean): OutputRun[] {
  const runs: OutputRun[] = [];
  const add = (args: string[], files: string[] = [], screen = false): void => {
    runs.push({ label: args.join(' '), args, files, screen });
  };
  for (const { path, source } of samples) {
    add(['validate', path]);
    add(['inspect', path]);
    add(['dsl', path, '--out', 'output.infra'], ['output.infra']);
    add(['html', path, '--out', 'output.html'], ['output.html']);
    add(['svg', path, '--out', 'output.svg'], ['output.svg']);
    const agreement = parseDSL(source).diagram?.agreement;
    if (!agreement) {
      for (const view of ['overview', 'service', 'network', 'security'])
        add(['svg', path, '--view', view, '--out', 'output.svg'], ['output.svg']);
      continue;
    }
    // 残りの組み合わせの SVG は、CLI と同じ関数を画面で呼んで比べる。
    add(['svg', path, '--style', 'agreement', '--out', 'output.svg'], ['output.svg']);
    const chapters = agreement.flows.flatMap((flow) => flow.chapters);
    for (const { id, steps } of chapters) {
      const available = agreementPerspectives.filter((perspective) =>
        steps.some((step) => step.perspective === perspective),
      );
      for (const perspective of agreementPerspectives)
        for (const detail of details) {
          const usable =
            (detail !== 'parameters' || hasAgreementParameters(agreement)) &&
            (detail !== 'source' || hasAgreementTrace(steps));
          // 選べない観点と詳しさは、章ごとに誤りの文を 1 度ずつ比べれば足りる。
          if (
            available.includes(perspective)
              ? !usable && perspective !== available[0]
              : detail !== 'simple'
          )
            continue;
          for (const points of perspective === 'network' ? [false, true] : [false])
            add(
              [
                ...['html', path, '--style', 'agreement', '--chapter', id],
                ...['--perspective', perspective, '--detail', detail],
                ...(points ? ['--single-points', 'true'] : []),
                ...['--out', 'output.html'],
              ],
              ['output.html'],
              true,
            );
        }
    }
    for (const after of chapters.slice(1))
      add(['compare', path, '--chapter', chapters[0].id, '--with-chapter', after.id]);
  }
  const paths = new Set(samples.map((sample) => sample.path));
  for (const [before, after] of boardPairs)
    if (paths.has(before) && paths.has(after)) {
      add(['compare', before, after]);
      add(['compare', after, before]);
    }
  if (hasTerraform)
    for (const json of [[], ['--json', 'fixture-plan.json'], ['--json', 'fixture-state.json']])
      add(
        ['import', terraform, ...json, '--out', 'model.json', '--dsl', 'output.infra'],
        ['model.json', 'output.infra'],
      );
  return runs;
}

export function outputDifferences(before: Outputs[], after: Outputs[]): OutputDifference[] {
  return before.flatMap((old, index) =>
    [...new Set([...Object.keys(old), ...Object.keys(after[index])])]
      .filter((part) => old[part] !== after[index][part])
      .map((part) => ({ index, part, before: old[part], after: after[index][part] })),
  );
}

/** SVG や JSON は 1 行が長いので、行ではなく、最初に違う文字の前後を切り出す。 */
export function firstDifference(before?: string, after?: string): [string, string] {
  let at = 0;
  if (before !== undefined && after !== undefined)
    while (at < before.length && before[at] === after[at]) at++;
  const cut = (text: string | undefined): string =>
    text === undefined
      ? '（なし）'
      : `${at > 40 ? '…' : ''}${text.slice(Math.max(0, at - 40), at + 80)}${text.length > at + 80 ? '…' : ''}`.replace(
          /\r?\n/g,
          '⏎',
        );
  return [cut(before), cut(after)];
}

class UsageError extends Error {}
function parseOptions(args: string[]): { base: string; head?: string; out?: string } {
  const options: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 2) {
    const [key, value] = [args[i], args[i + 1]];
    if (!['--base', '--head', '--out'].includes(key) || !value || value.startsWith('-'))
      throw new UsageError(
        '指定できるのは --base <版>、--head <版>、--out <空のフォルダー> です。--head を省くと作業ツリーと比べます。',
      );
    options[key.slice(2)] = value;
  }
  return { base: options.base ?? 'origin/main', head: options.head, out: options.out };
}

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 1 << 28 }).trim();
function commitOf(repository: string, ref: string): string {
  try {
    return git(repository, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  } catch {
    throw new UsageError(`版 ${ref} が見つかりません。git fetch が必要な場合があります。`);
  }
}

/** 今の dist と作業ツリーに触れないよう、比べる版はどちらも一時フォルダーでビルドする。 */
function extract(repository: string, commit: string | undefined, target: string): void {
  mkdirSync(target);
  if (commit) {
    git(repository, 'archive', '--output', `${target}.tar`, commit);
    execFileSync('tar', ['-xf', `${target}.tar`, '-C', target]);
  } else
    for (const name of git(repository, 'ls-files', '-coz', '--exclude-standard').split('\0')) {
      if (!name || !existsSync(join(repository, name))) continue;
      mkdirSync(dirname(join(target, name)), { recursive: true });
      cpSync(join(repository, name), join(target, name));
    }
  symlinkSync(join(repository, 'node_modules'), join(target, 'node_modules'));
}
async function buildVersion(root: string, name: string): Promise<void> {
  try {
    await promisify(execFile)(process.execPath, ['scripts/build.mjs'], {
      cwd: root,
      maxBuffer: 1 << 28,
    });
  } catch (error) {
    const detail = String((error as { stderr?: string }).stderr || error).slice(-2000);
    throw new UsageError(`${name} を今の node_modules でビルドできません。\n${detail}`);
  }
}

async function runPool<T>(items: T[], work: (item: T, index: number) => Promise<void>) {
  let next = 0;
  // ほかの作業を妨げないよう、CPU の半分までにする。
  await Promise.all(
    Array.from({ length: Math.max(2, Math.floor(availableParallelism() / 2)) }, async () => {
      while (next < items.length) {
        const index = next++;
        await work(items[index], index);
      }
    }),
  );
}

/** HTML は画面のコードごと埋め込むので、版のひな形を除き、図のデータだけを比べる。 */
function embeddedData(html: string, templates: string[]): string {
  for (const template of templates) {
    const placeholder = /__OMNODI_MODEL__|__AGREEMENT_DATA__/.exec(template);
    if (!placeholder) continue;
    const head = template.slice(0, placeholder.index);
    const tail = template.slice(placeholder.index + placeholder[0].length);
    if (html.startsWith(head) && html.endsWith(tail))
      return html.slice(head.length, html.length - tail.length);
  }
  return html;
}

async function screens(browser: Browser, html: string): Promise<Outputs> {
  const outputs: Outputs = {};
  for (const width of [1280, 400]) {
    const page = await browser.newPage({ viewport: { width, height: 720 }, colorScheme: 'light' });
    try {
      await page.route('**/*', (route) => route.abort());
      await page.setContent(html);
      const { body, svg } = await page.evaluate(async () => {
        const root = document.querySelector('#agreement-root')!;
        await document.fonts.ready;
        // 大きさの測り直しは描画の後に続くので、10 回続けて同じになるまで待ってから読む。
        let body = '';
        for (let same = 0, frame = 0; same < 10; frame++) {
          if (frame > 600) throw new Error('画面の描画が落ち着きません。');
          await new Promise(requestAnimationFrame);
          same = body === root.outerHTML ? same + 1 : 0;
          body = root.outerHTML;
        }
        const { __agreementSVG: svg } = window as unknown as { __agreementSVG: () => string };
        return { body, svg: svg() };
      });
      outputs[`画面 ${width}px`] = body;
      if (width === 1280) outputs['画面の SVG'] = svg;
    } finally {
      await page.close();
    }
  }
  return outputs;
}

async function collect(
  root: string,
  samples: string,
  runs: OutputRun[],
  folder: string,
  browser: Browser | undefined,
): Promise<Outputs[]> {
  const results: Outputs[] = [];
  const templates = ['template.html', 'agreement-template.html']
    .map((name) => join(root, 'dist', name))
    .filter((path) => existsSync(path))
    .map((path) => readFileSync(path, 'utf8'));
  await runPool(runs, async (run, index) => {
    const cwd = join(folder, String(index));
    mkdirSync(cwd, { recursive: true });
    const args = run.args.map((arg) =>
      /^(?:examples|tests\/fixtures)\//.test(arg) ? join(samples, arg) : arg,
    );
    const { status, stdout, stderr } = await new Promise<{
      status: unknown;
      stdout: string;
      stderr: string;
    }>((done) =>
      execFile(
        process.execPath,
        [join(root, 'dist/cli.js'), ...args],
        { cwd, maxBuffer: 1 << 28 },
        (error, out, err) =>
          done({ status: error ? (error.code ?? error.signal) : 0, stdout: out, stderr: err }),
      ),
    );
    // 版を置いた場所の違いを、出力の違いに数えない。
    const clean = (text: string): string =>
      text.replaceAll(samples, '<見本>').replaceAll(root, '<版>').replaceAll(cwd, '<出力先>');
    const outputs: Outputs = {
      終了コード: String(status),
      標準出力: clean(stdout),
      標準エラー: clean(stderr),
    };
    for (const name of run.files) {
      const path = join(cwd, name);
      if (!existsSync(path)) continue;
      const text = readFileSync(path, 'utf8');
      outputs[name] = clean(name.endsWith('.html') ? embeddedData(text, templates) : text);
      if (run.screen && browser) Object.assign(outputs, await screens(browser, text));
    }
    rmSync(cwd, { recursive: true, force: true });
    results[index] = outputs;
  });
  return results;
}

async function launchBrowser(): Promise<Browser> {
  try {
    const { chromium } = await import('@playwright/test');
    return await chromium.launch();
  } catch (cause) {
    throw new UsageError(
      '画面を比べるには Chromium が必要です。mise run browser:install を実行してください。',
      { cause },
    );
  }
}

function save(folder: string, runs: OutputRun[], outputs: Outputs[], found: OutputDifference[]) {
  for (const index of new Set(found.map((d) => d.index))) {
    const target = join(folder, String(index + 1).padStart(4, '0'));
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, 'command.txt'), `${runs[index].label}\n`);
    for (const [part, text] of Object.entries(outputs[index])) {
      const name = part.includes('.')
        ? part.replace(/\.html$/, '.html.json')
        : `${part}${part === '画面の SVG' ? '.svg' : '.txt'}`;
      writeFileSync(join(target, name), text);
    }
  }
}

async function main(args: string[]): Promise<number> {
  const options = parseOptions(args);
  const repository = git(process.cwd(), 'rev-parse', '--show-toplevel');
  const out = options.out === undefined ? undefined : resolve(options.out);
  if (out && existsSync(out) && readdirSync(out).length)
    throw new UsageError('--out には、空のフォルダーか、まだないフォルダーを指定してください。');
  const base = commitOf(repository, options.base);
  const head = options.head === undefined ? undefined : commitOf(repository, options.head);
  const current = head ?? commitOf(repository, 'HEAD');
  if (!existsSync(join(repository, 'node_modules')))
    throw new UsageError('node_modules がありません。mise run install を実行してください。');

  const work = realpathSync(mkdtempSync(join(tmpdir(), 'omnodi-outputs-')));
  let browser: Browser | undefined;
  try {
    const roots = [join(work, 'before'), join(work, 'after')];
    extract(repository, base, roots[0]);
    extract(repository, head, roots[1]);
    const names = [
      `${options.base}（${base.slice(0, 7)}）`,
      options.head === undefined
        ? `作業ツリー（HEAD は ${current.slice(0, 7)}）`
        : `${options.head}（${current.slice(0, 7)}）`,
    ];
    console.log(`比べる版：${names.join(' → ')}`);
    if (git(repository, 'merge-base', base, current) !== base)
      console.log(
        `注意：${names[1]} は ${names[0]} の変更を含んでいません。その分も違いに出ます。`,
      );
    await Promise.all(roots.map((root, i) => buildVersion(root, names[i])));

    const samples = git(repository, 'ls-tree', '-rz', '--name-only', base)
      .split('\0')
      .filter((name) => /^(?:examples|tests\/fixtures)\/.*\.infra$/.test(name))
      .map((path) => ({ path, source: readFileSync(join(roots[0], path), 'utf8') }));
    // 版のフォルダーと分け、出力に出る見本のパスをどちらの版でも同じにする。
    const sampleRoot = join(work, 'samples');
    for (const name of ['examples', 'tests/fixtures'])
      if (existsSync(join(roots[0], name)))
        cpSync(join(roots[0], name), join(sampleRoot, name), { recursive: true });
    const runs = planRuns(samples, existsSync(join(roots[0], terraform)));
    if (runs.some((run) => run.screen)) browser = await launchBrowser();
    const results: Outputs[][] = [];
    for (const [i, root] of roots.entries())
      results.push(await collect(root, sampleRoot, runs, join(work, `runs${i}`), browser));
    const [before, after] = results;

    const rejected = runs.filter(
      (_, i) => before[i]['終了コード'] === '1' && after[i]['終了コード'] === '1',
    ).length;
    // どちらの版も動いていないと、同じ失敗が並ぶだけで「違いなし」に見えてしまう。
    if (!runs.length || rejected === runs.length)
      throw new UsageError('どちらの版からも出力を書き出せませんでした。');
    const found = outputDifferences(before, after);
    const changed = new Set(found.map((d) => d.index));
    console.log(
      `比べた出力：見本 ${samples.length} 件・${runs.length} 通り（うち ${rejected} 通りは、どちらの版でも入力の誤り）`,
    );
    console.log(`比べなかったもの：${unread}`);
    console.log(changed.size ? `違い：${changed.size} 通り` : '違いはありません。');
    let previous = -1;
    for (const [i, { index, part, before: old, after: now }] of found.entries()) {
      if (index !== previous) console.log(`\n[${index + 1}] ${runs[index].label}`);
      previous = index;
      console.log(`  ${part}`);
      // 図の形を変えると数百件になるので、中身を示すのは初めの分だけにする。
      if (i < 20) {
        const [left, right] = firstDifference(old, now);
        console.log(`    前：${left}\n    後：${right}`);
      }
    }
    if (out && found.length) {
      save(join(out, 'before'), runs, before, found);
      save(join(out, 'after'), runs, after, found);
      console.log(`\n違いのある出力を保存しました：${out}`);
    }
    return found.length ? 2 : 0;
  } finally {
    await browser?.close();
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof UsageError ? error.message : error);
    process.exitCode = 1;
  }
