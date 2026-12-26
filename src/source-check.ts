import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  access,
  constants,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgreementTraceItem, Diagram } from './core/model.js';

const maxBlob = 5 * 1024 * 1024;
const oidPattern = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** 読むと秘密情報に触れ得るファイルは、内容ではなく名前だけで判断して開かない。 */
export function isSecretPath(path: string): boolean {
  const parts = path.toLowerCase().split('/');
  const file = parts.at(-1)!;
  return (
    parts.some((part) =>
      ['.git', '.aws', '.azure', '.ssh', '.gnupg', '.kube', '.docker', '.terraform'].includes(part),
    ) ||
    /^(?:\.env.*|\.dev\.vars.*|\.npmrc|\.netrc|_netrc|\.pypirc|\.pgpass|\.htpasswd|\.git-credentials|id_(?:rsa|dsa|ecdsa|ed25519).*|credentials|kubeconfig)$/.test(
      file,
    ) ||
    // sort.key.ts のように、コードのファイルとして終わる名前は拡張子の途中だけでは扱わない。
    (!/\.(?:[cm]?[jt]sx?|py|go|rb|rs|java|kts?|swift|cs|php|c|cc|cpp|h|hpp|md)$/.test(file) &&
      /\.(?:env|pem|key|p8|p12|pfx|jks|keystore|kdbx|gpg|asc|tfstate|tfvars)(?:\.|$)/.test(file)) ||
    /(?:secrets?|credentials?|service[-_]?account)[^/]*\.(?:json|ya?ml|toml|ini|txt|properties|enc)$/.test(
      file,
    )
  );
}

/** 改行コードの違いだけで変化としないよう、CRLF を LF にそろえてから計算する。 */
export function sourceDigest(lines: string[]): string {
  return `sha256:${createHash('sha256')
    .update(Buffer.from(lines.join('\n'), 'latin1'))
    .digest('hex')}`;
}

export function parseClones(args: string[]): Map<string, string> {
  const clones = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const value = args[i + 1] ?? '';
    const at = value.indexOf('=');
    if (args[i] !== '--clone' || at < 1 || at === value.length - 1)
      throw new Error('trace-check には --clone <source ID>=<clone のパス> を指定してください。');
    const id = value.slice(0, at);
    if (clones.has(id)) throw new Error(`source ${id} の --clone は 1 つだけ指定してください。`);
    clones.set(id, value.slice(at + 1));
  }
  if (!clones.size)
    throw new Error('読んでよい clone を --clone <source ID>=<clone のパス> で指定してください。');
  return clones;
}

/**
 * .git の中を、途中のシンボリックリンクもたどらずに読む。ない場合は undefined。
 * 種類が違うものをないとすると、packed-refs の古いコミットを HEAD としてしまう。
 */
async function readGitFile(git: string, path: string): Promise<string | undefined> {
  let current = git;
  const parts = path.split('/');
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const stat = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!stat) return undefined;
    if (stat.isSymbolicLink())
      throw new Error('.git の中にシンボリックリンクがあるため読みません。');
    if (index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())
      throw new Error('.git の中に、ファイルとフォルダーの種類が違うものがあるため読みません。');
  }
  return readFile(current, 'utf8');
}

async function resolveHead(git: string): Promise<string> {
  let value = (await readGitFile(git, 'HEAD'))?.trim();
  for (let depth = 0; value && depth < 5; depth++) {
    if (oidPattern.test(value)) return value;
    const ref = /^ref: (refs\/[^\\\n]+)$/.exec(value)?.[1];
    if (!ref || ref.split('/').some((part) => ['', '.', '..'].includes(part))) break;
    value =
      (await readGitFile(git, ref))?.trim() ??
      (await readGitFile(git, 'packed-refs'))
        ?.split('\n')
        .find((line) => line.slice(line.indexOf(' ') + 1).trimEnd() === ref)
        ?.split(' ')[0];
  }
  throw new Error(
    'HEAD のコミットを読めません。コミットのない clone と reftable 形式には対応していません。',
  );
}

type Content = { lines: string[] } | { problem: string };
interface Clone {
  head: string;
  hasCommit: (commit: string) => Promise<boolean>;
  read: (commit: string, file: string) => Promise<Content>;
}

/**
 * clone の設定・フック・属性を git に読ませないため、空の GIT_DIR を別に作り、
 * 保存済みのオブジェクトだけを参照する。作業ツリーは読まない。
 */
async function openClone(path: string, temporary: string): Promise<Clone> {
  const root = await realpath(path).catch(() => undefined);
  if (!root) throw new Error('clone のディレクトリが見つかりません。');
  const git = join(root, '.git');
  const stat = await lstat(git).catch(() => undefined);
  if (!stat?.isDirectory())
    throw new Error(
      '.git ディレクトリがありません。clone のルートを指定してください。worktree と submodule は、clone の外を読むことになるため対象外です。',
    );
  const objects = join(git, 'objects');
  if (!(await lstat(objects).catch(() => undefined))?.isDirectory())
    throw new Error('.git/objects を読めません。シンボリックリンクの場合は対象外です。');
  const entries = await readdir(objects, { recursive: true, withFileTypes: true });
  if (
    (await lstat(join(git, 'commondir')).catch(() => undefined)) ||
    entries.some((entry) => entry.isSymbolicLink() || /^(?:http-)?alternates$/i.test(entry.name))
  )
    throw new Error(
      'この clone は別の場所のオブジェクトを参照しているため読みません。参照を共有しない clone を指定してください。',
    );
  const head = await resolveHead(git);

  await mkdir(join(temporary, 'refs'), { recursive: true });
  await mkdir(join(temporary, 'objects'));
  await writeFile(join(temporary, 'HEAD'), 'ref: refs/heads/none\n');
  await writeFile(
    join(temporary, 'config'),
    head.length === 64
      ? '[core]\n\trepositoryformatversion = 1\n\tbare = true\n[extensions]\n\tobjectformat = sha256\n'
      : '[core]\n\trepositoryformatversion = 0\n\tbare = true\n',
  );
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    HOME: temporary,
    LC_ALL: 'C',
    GIT_DIR: temporary,
    GIT_OBJECT_DIRECTORY: objects,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: devNull,
    GIT_NO_LAZY_FETCH: '1',
    GIT_NO_REPLACE_OBJECTS: '1',
    GIT_ALLOW_PROTOCOL: '',
    GIT_TERMINAL_PROMPT: '0',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_LITERAL_PATHSPECS: '1',
  };
  /** git の診断にはパスなどが入り得るため、失敗の文には写さない。 */
  const run = (args: string[], input = ''): Promise<{ stdout: Buffer; stderr: Buffer }> =>
    new Promise((resolve, reject) => {
      const child = execFile(
        'git',
        args,
        { cwd: temporary, env, encoding: 'buffer', maxBuffer: maxBlob + 1024, timeout: 30_000 },
        (error, stdout, stderr) => {
          if (!error) resolve({ stdout, stderr });
          else if (error.code === 'ENOENT')
            reject(new Error('git が見つかりません。git を入れてから実行してください。'));
          else
            reject(
              new Error(
                'git の読み取りに失敗しました（読めない・壊れたデータ、時間切れ、出力の上限超過など）。clone にないとは判断していません。',
              ),
            );
        },
      );
      // git が入力を読まずに終わったときの EPIPE では落とさず、終了の結果で判断する。
      child.stdin!.on('error', () => {}).end(input);
    });
  /**
   * git は、読めない pack や片方のファイルがない pack を、何も知らせずに飛ばすことがある。
   * その中にあるかもしれないため、すべての pack を読めるときだけ「ない」と言える。
   */
  const packsReadable = async (): Promise<boolean> => {
    const pack = join(objects, 'pack');
    try {
      const names = (await readdir(pack)).filter((name) => /\.(?:pack|idx)$/.test(name));
      const stems = new Set(names.map((name) => name.replace(/\.\w+$/, '')));
      for (const stem of stems)
        for (const suffix of ['.pack', '.idx']) {
          const path = join(pack, stem + suffix);
          if (!(await lstat(path)).isFile()) return false;
          await access(path, constants.R_OK);
        }
      return true;
    } catch (error) {
      return (
        (error as NodeJS.ErrnoException).path === pack &&
        (error as NodeJS.ErrnoException).code === 'ENOENT'
      );
    }
  };
  /**
   * 終了コードと診断の文だけでは、ないことと読めないことを区別できない。
   * git が missing と答え、ほかに何も知らせていないときだけ、ないとする。
   */
  const isMissing = async (object: string): Promise<boolean> => {
    const { stdout, stderr } = await run(['cat-file', '--batch-check'], `${object}\n`);
    return (
      stdout.toString().trim() === `${object} missing` && !stderr.length && (await packsReadable())
    );
  };
  /** object が本当にない場合は undefined。ほかの失敗では照合をやめる。 */
  const readObject = async (args: string[], object: string): Promise<Buffer | undefined> => {
    try {
      return (await run(args)).stdout;
    } catch (error) {
      if (await isMissing(object)) return undefined;
      throw error;
    }
  };

  const hasCommit = async (commit: string): Promise<boolean> =>
    commit.length === head.length &&
    (await readObject(['cat-file', '-t', commit], commit))?.toString().trim() === 'commit';
  if (!(await hasCommit(head))) throw new Error('HEAD のコミットを clone から読めません。');

  const load = async (commit: string, file: string): Promise<Content> => {
    const parts = file.split('/');
    let tree = commit;
    for (const [index, part] of parts.entries()) {
      const listed = await readObject(['ls-tree', '-z', tree, '--', part], `${tree}^{tree}`);
      if (!listed) return { problem: 'フォルダーの情報が clone にない' };
      const entry = /^(\d{6}) (\w+) ([0-9a-f]+)\t/.exec(listed.toString('latin1'));
      if (!entry) return { problem: 'ファイルがない' };
      const [, mode, type, oid] = entry;
      if (mode === '120000') return { problem: 'シンボリックリンクのため読まない' };
      if (mode === '160000') return { problem: 'submodule のため読まない' };
      if (type !== (index < parts.length - 1 ? 'tree' : 'blob'))
        return { problem: 'ファイルがない' };
      tree = oid;
    }
    const size = await readObject(['cat-file', '-s', tree], tree);
    if (!size) return { problem: 'ファイルの内容が clone にない' };
    if (Number(size.toString()) > maxBlob) return { problem: '5 MB を超えるため読まない' };
    const blob = await readObject(['cat-file', 'blob', tree], tree);
    if (!blob) return { problem: 'ファイルの内容が clone にない' };
    if (blob.includes(0)) return { problem: 'テキストではないため読まない' };
    // 文字コードに依存せず元のバイト列を保つため latin1 で分ける。
    // 改行の CRLF だけを LF にそろえ、単独の CR は内容として残す。
    const lines = blob.toString('latin1').replace(/\r\n/g, '\n').split('\n');
    if (lines.at(-1) === '') lines.pop();
    return { lines };
  };
  const cache = new Map<string, Promise<Content>>();
  return {
    head,
    hasCommit,
    read: (commit, file) => {
      const key = `${commit}:${file}`;
      const found = cache.get(key) ?? load(commit, file);
      cache.set(key, found);
      return found;
    },
  };
}

type Range = { digest: string } | { problem: string };
async function readRange(clone: Clone, commit: string, item: AgreementTraceItem): Promise<Range> {
  const content = await clone.read(commit, item.file!);
  if ('problem' in content) return content;
  const [start, end] = item.lines!;
  return end > content.lines.length
    ? { problem: `行が足りない（全 ${content.lines.length} 行）` }
    : { digest: sourceDigest(content.lines.slice(start - 1, end)) };
}

async function checkItem(
  clone: Clone | undefined,
  commit: string,
  hasCommit: boolean,
  item: AgreementTraceItem,
): Promise<{ reasons: string[]; digest?: string }> {
  if (!clone) return { reasons: ['clone の指定がない'] };
  if (isSecretPath(item.file!)) return { reasons: ['秘密情報を含み得るファイルのため読まない'] };
  const reasons: string[] = [];
  const recorded = hasCommit ? await readRange(clone, commit, item) : undefined;
  if (!recorded) reasons.push('記録したコミットが clone にない');
  else if ('problem' in recorded) reasons.push(`記録したコミット：${recorded.problem}`);
  const actual = recorded && 'digest' in recorded ? recorded.digest : undefined;
  if (!item.digest) reasons.push('読んだときの内容の記録（digest）がない');
  else if (actual && actual !== item.digest)
    reasons.push('記録したコミットの内容が、読んだときの記録（digest）と違う');
  if (clone.head !== commit) {
    const current = await readRange(clone, clone.head, item);
    const base = actual ?? item.digest;
    reasons.push(
      'problem' in current
        ? `HEAD：${current.problem}`
        : !base
          ? 'HEAD：比べる内容がなく、変わったか分からない'
          : current.digest === base
            ? 'HEAD が記録したコミットと違う（この範囲の内容は同じ）'
            : 'HEAD ではこの範囲の内容が変わっている',
    );
  }
  return { reasons, digest: item.digest ? undefined : actual };
}

export interface SourceCheckItem {
  step: string;
  /** 手順の両端の部品の ID。 */
  components: string[];
  source: string;
  id: string;
  file: string;
  lines: [number, number];
  status: 'matched' | 'unverified';
  reasons: string[];
  /** 記録がないときに、該当行を読んだ後に追記する digest。 */
  digest?: string;
}
export interface SourceCheckResult {
  lines: string[];
  matched: number;
  unverified: number;
  items: SourceCheckItem[];
  /** head は clone の指定がなければ undefined。 */
  sources: { id: string; commit: string; head?: string }[];
}
export const sourceCheckScope =
  'ローカルの clone との照合（コードは実行せず、未コミットの変更は見ません）';
export const sourceCheckSummary = ({ matched, unverified }: SourceCheckResult): string[] => [
  `一致 ${matched} 件、未再確認 ${unverified} 件。`,
  '一致は、記録と clone の内容が同じという意味です。説明の正しさは示しません。図の state は変更していません。',
];
export const sourceCheckStatusLabels = { matched: '一致', unverified: '未再確認' } as const;
export const sourceCheckLine = (item: SourceCheckItem): string =>
  `${sourceCheckStatusLabels[item.status]}：${item.step} / ${item.id} ${item.file}:${item.lines.join('-')}`;

/** 図と clone は変更しない。state の更新は、人が読み直した後の編集に任せる。 */
export async function checkAgreementSource(
  diagram: Diagram,
  clones: Map<string, string>,
): Promise<SourceCheckResult> {
  const sources = diagram.agreement?.sources ?? [];
  for (const id of clones.keys())
    if (!sources.some((source) => source.id === id))
      throw new Error('--clone の source ID が図の source にありません。');
  const targets = (diagram.agreement?.flows ?? [])
    .flatMap((flow) => flow.chapters.flatMap((chapter) => chapter.steps))
    .flatMap((step) =>
      (step.trace?.items ?? [])
        .filter((item) => item.file && item.lines)
        .map((item) => ({ step, source: step.trace!.source!, item })),
    );
  if (!targets.length) throw new Error('照合する call・check が図にありません。');

  // ファイル操作の例外の文には手元の絶対パスが入るため、そのまま出さない。
  const temporary = await mkdtemp(join(tmpdir(), 'omnodi-trace-check-')).catch(() => {
    throw new Error('照合用の一時フォルダーを作れません。一時フォルダーの権限を確かめてください。');
  });
  try {
    const lines = [sourceCheckScope, ''];
    const result: SourceCheckResult = { lines, matched: 0, unverified: 0, items: [], sources: [] };
    for (const [index, source] of sources.entries()) {
      const own = targets.filter((target) => target.source === source.id);
      const path = clones.get(source.id);
      const clone =
        path === undefined
          ? undefined
          : await openClone(path, join(temporary, String(index))).catch((error: unknown) => {
              const message = (error as NodeJS.ErrnoException).syscall
                ? 'clone の中に読めないファイルかフォルダーがあります。権限を確かめてください。'
                : (error as Error).message;
              throw new Error(`source ${source.id}：${message}`);
            });
      const hasCommit = !!clone && (await clone.hasCommit(source.commit));
      result.sources.push({
        id: source.id,
        commit: source.commit,
        ...(clone ? { head: clone.head } : {}),
      });
      lines.push(
        `source ${source.id}`,
        `  記録したコミット：${source.commit}`,
        `  clone の HEAD：${clone ? `${clone.head}（${clone.head === source.commit ? '一致' : '不一致'}）` : '指定なし'}`,
      );
      for (const { step, item } of own) {
        const { reasons, digest } = await checkItem(clone, source.commit, hasCommit, item);
        const checked: SourceCheckItem = {
          step: step.id,
          components: [...new Set([step.source, step.target])],
          source: source.id,
          id: item.id!,
          file: item.file!,
          lines: item.lines!,
          status: reasons.length ? 'unverified' : 'matched',
          reasons,
          ...(digest ? { digest } : {}),
        };
        result[checked.status]++;
        result.items.push(checked);
        lines.push(
          `  ${sourceCheckLine(checked)}`,
          ...reasons.map((reason) => `    - ${reason}`),
          ...(digest ? [`    - 該当行を読んで説明と合えば追記：digest="${digest}"`] : []),
        );
      }
      lines.push('');
    }
    lines.push(...sourceCheckSummary(result));
    return result;
  } finally {
    await rm(temporary, { recursive: true, force: true }).catch(() => {
      throw new Error('照合用の一時フォルダーを消せませんでした。');
    });
  }
}
