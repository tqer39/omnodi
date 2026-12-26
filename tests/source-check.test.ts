import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseDSL, validateDiagram } from '../src/core/index.js';
import {
  checkAgreementSource,
  isSecretPath,
  parseClones,
  sourceDigest,
} from '../src/source-check.js';

// フックから実行された場合も、このリポジトリの GIT_DIR などを引き継がない。
const gitEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=Sample', '-c', 'user.email=sample@example.com', ...args], {
    cwd,
    env: gitEnv,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
const file = 'src/login.ts';
const body = ['one', 'two', 'PRIVATE_BODY', 'four', 'five'];
const digest = sourceDigest(body.slice(1, 3));

function setup(t: TestContext) {
  const base = mkdtempSync(join(tmpdir(), 'omnodi-source-check-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const clone = join(base, 'clone');
  mkdirSync(clone);
  git(clone, 'init', '-q', '-b', 'main');
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(join(clone, path)), { recursive: true });
    writeFileSync(join(clone, path), text);
  };
  const commit = (): string => {
    git(clone, 'add', '--', '.');
    git(clone, 'commit', '-q', '--allow-empty', '-m', 'sample');
    return git(clone, 'rev-parse', 'HEAD');
  };
  write(file, body.join('\n') + '\n');
  return { base, clone, write, commit };
}
const design = (commit: string, attributes = `digest="${digest}"`, path = file, lines = '2, 3') =>
  `diagram "架空" { agreement {
    source site repository="https://git.example.com/sample/site" commit="${commit}"
    component a "利用者" role="利用"
    component b "受付" role="受付"
    flow f "流れ" { chapter c "章" components=[a, b] {
      step s a -> b perspective=process action="頼む" description="頼みます。" simpleDescription="頼みます。" intent=allow {
        trace source=site state=confirmed { call login file="${path}" lines=[${lines}] ${attributes} description="確かめる" }
      }
    } }
  } }`;
const diagram = (text: string) => {
  const parsed = parseDSL(text);
  assert.deepEqual(parsed.diagnostics, []);
  return validateDiagram(parsed.diagram);
};
const check = async (clone: string, text: string) => {
  const result = await checkAgreementSource(diagram(text), new Map([['site', clone]]));
  const output = result.lines.join('\n');
  assert(!output.includes('PRIVATE_BODY'), 'コード本文を出さない');
  assert(!output.includes(clone), '手元のパスを出さない');
  return { ...result, output };
};
const unverified = async (clone: string, text: string, reason: string) => {
  const result = await check(clone, text);
  assert.equal(result.unverified, 1);
  assert.equal(result.matched, 0);
  assert(result.output.includes(reason), result.output);
  return result;
};

test('コミット・行・内容がそろえば一致とし、CRLF と pack と分離 HEAD でも同じ結果になる', async (t) => {
  const { clone, write, commit } = setup(t);
  const first = commit();
  assert.equal((await check(clone, design(first))).matched, 1);
  git(clone, 'gc', '-q');
  git(clone, 'checkout', '-q', '--detach');
  assert.equal((await check(clone, design(first))).matched, 1);
  write(file, body.join('\r\n'));
  const crlf = commit();
  assert.equal((await check(clone, design(crlf))).matched, 1);
  assert.equal(
    (await check(clone, design(crlf, `digest="${sourceDigest([body[4]])}"`, file, '5, 5'))).matched,
    1,
  );
});

test('改行の CRLF だけを LF にそろえ、単独の CR は内容として残す', async (t) => {
  const { clone, write, commit } = setup(t);
  // 最後の行が LF で終わらず、CR だけが付いている。
  write(file, 'one\r\nfive\r');
  const first = commit();
  const at = (digest: string) => design(first, `digest="${digest}"`, file, '1, 2');
  assert.equal((await check(clone, at(sourceDigest(['one', 'five\r'])))).matched, 1);
  assert.equal((await check(clone, at(sourceDigest(['one', 'five'])))).unverified, 1);
});

test('digest がなければ未再確認とし、追記用の値を示す', async (t) => {
  const { clone, commit } = setup(t);
  const first = commit();
  const result = await unverified(clone, design(first, ''), '（digest）がない');
  const shown = /digest="(sha256:[0-9a-f]{64})"/.exec(result.output)![1];
  assert.equal(shown, digest);
});

test('HEAD が進むと、同じ内容・変更・行不足・削除を分けて未再確認にする', async (t) => {
  const { clone, write, commit } = setup(t);
  const text = design(commit());
  write('other.ts', 'x\n');
  commit();
  await unverified(clone, text, 'この範囲の内容は同じ');
  write(file, ['one', 'changed', ...body.slice(2)].join('\n'));
  const changed = commit();
  await unverified(clone, text, 'この範囲の内容が変わっている');
  // コミットだけを新しくしても、読み直していない記録は一致にならない。
  const bumped = await unverified(clone, design(changed), '（digest）と違う');
  assert(!bumped.output.includes('追記'), '違った内容の値を貼り付け用に示さない');
  write(file, 'one\n');
  await unverified(clone, design(commit()), '行が足りない（全 1 行）');
  await unverified(clone, text, 'HEAD：行が足りない（全 1 行）');
  rmSync(join(clone, file));
  commit();
  await unverified(clone, text, 'HEAD：ファイルがない');
});

test('記録したコミットがない浅い clone では、分かる範囲だけを示す', async (t) => {
  const { base, clone, write, commit } = setup(t);
  const first = commit();
  write('other.ts', 'x\n');
  commit();
  const shallow = join(base, 'shallow');
  git(base, 'clone', '-q', '--depth=1', `file://${clone}`, shallow);
  const result = await unverified(shallow, design(first), '記録したコミットが clone にない');
  assert(result.output.includes('この範囲の内容は同じ'));
  await unverified(shallow, design(first, ''), '変わったか分からない');
});

test('作業ツリーの未コミットの変更は読まない', async (t) => {
  const { clone, write, commit } = setup(t);
  const first = commit();
  write(file, 'uncommitted\n');
  assert.equal((await check(clone, design(first))).matched, 1);
});

test('シンボリックリンク・秘密情報・バイナリは読まない', async (t) => {
  const { base, clone, write, commit } = setup(t);
  writeFileSync(join(base, 'outside.ts'), body.join('\n'));
  symlinkSync('../outside.ts', join(clone, 'link.ts'));
  symlinkSync('src', join(clone, 'linked'));
  write('.env.local', body.join('\n'));
  write('binary.ts', 'a\0\nb\nc\n');
  const first = commit();
  for (const [path, reason] of [
    ['link.ts', 'シンボリックリンク'],
    ['linked/login.ts', 'シンボリックリンク'],
    ['.env.local', '秘密情報'],
    ['binary.ts', 'テキストではない'],
    ['src', 'ファイルがない'],
    ['src/*.ts', 'ファイルがない'],
  ]) {
    const result = await unverified(clone, design(first, '', path), reason);
    assert(!result.output.includes('sha256:'), path);
  }
  for (const path of [
    '.env',
    'app/.ENV.production',
    'prod.env',
    '.dev.vars',
    '.npmrc',
    'certs/site.pem',
    'a.key',
    'infra/main.tfstate.backup',
    'certs/site.pem.bak',
    'prod.env.json',
    'x.tfvars',
    '.ssh/config',
    'id_ed25519',
    'config/secrets.yaml',
    'client_secret_1.json',
    'my-service-account.json',
    '.git/config',
  ])
    assert(isSecretPath(path), path);
  // 秘密情報の拡張子に見える部分があっても、コードのファイルとして終わる名前は読む。
  for (const path of [
    'src/secrets.ts',
    'src/credentials/load.ts',
    'src/keyboard.ts',
    'env.ts',
    'src/sort.key.ts',
    'config.env.ts',
    'order.asc.ts',
  ])
    assert(!isSecretPath(path), path);
});

test('clone の外を参照する .git は拒否する', async (t) => {
  const { base, clone, commit } = setup(t);
  const text = design(commit());
  const worktree = join(base, 'worktree');
  git(clone, 'worktree', 'add', '-q', '--detach', worktree);
  await assert.rejects(check(worktree, text), /\.git ディレクトリがありません/);
  const shared = join(base, 'shared');
  git(base, 'clone', '-q', '--shared', clone, shared);
  await assert.rejects(check(shared, text), /別の場所のオブジェクト/);
  const linked = join(base, 'linked');
  mkdirSync(linked);
  symlinkSync(join(clone, '.git'), join(linked, '.git'));
  await assert.rejects(check(linked, text), /\.git ディレクトリがありません/);
  await assert.rejects(check(join(base, 'none'), text), /見つかりません/);

  renameSync(join(clone, '.git/HEAD'), join(base, 'HEAD'));
  symlinkSync(join(base, 'HEAD'), join(clone, '.git/HEAD'));
  await assert.rejects(check(clone, text), /シンボリックリンク/);
  rmSync(join(clone, '.git/HEAD'));
  writeFileSync(join(clone, '.git/HEAD'), 'ref: refs/../../../HEAD\n');
  await assert.rejects(check(clone, text), /HEAD のコミットを読めません/);
  renameSync(join(base, 'HEAD'), join(clone, '.git/HEAD'));
  renameSync(join(clone, '.git/objects/pack'), join(base, 'pack'));
  symlinkSync(join(base, 'pack'), join(clone, '.git/objects/pack'));
  await assert.rejects(check(clone, text), /別の場所のオブジェクト/);
});

test('大文字小文字の違う alternates も、別の場所のオブジェクトの参照として拒否する', async (t) => {
  const { base, clone, commit } = setup(t);
  const text = design(commit());
  // 大文字小文字を区別しないファイルシステムでは、git がこの名前も alternates として読む。
  writeFileSync(join(clone, '.git/objects/info/Alternates'), `${join(base, 'other')}\n`);
  await assert.rejects(check(clone, text), /別の場所のオブジェクト/);
});

const cannotChmod = process.platform === 'win32' || process.getuid?.() === 0;
/** 権限を戻してから、照合不可の文に手元のパスがないことを確かめる。 */
const rejectsWithoutPath = async (run: Promise<unknown>, restore: () => void, paths: string[]) => {
  // 一時フォルダーを消す後処理より先に、権限を戻す。
  const error = await run
    .then(
      () => assert.fail('照合できない状態を受け付けた'),
      (error: Error) => error,
    )
    .finally(restore);
  for (const path of paths) assert(!error.message.includes(path), error.message);
  return error.message;
};
test(
  '読めないフォルダー・読めないオブジェクト・一時フォルダーの失敗を、手元のパスを出さずに照合不可にする',
  { skip: cannotChmod && '権限で読めない状態を作れない環境' },
  async (t) => {
    const { base, clone, commit } = setup(t);
    const text = design(commit());
    const info = join(clone, '.git/objects/info');
    chmodSync(info, 0o000);
    assert.match(
      await rejectsWithoutPath(check(clone, text), () => chmodSync(info, 0o755), [clone]),
      /読めないファイルかフォルダー/,
    );

    // ないオブジェクトと違い、読めないオブジェクトは「clone にない」としない。
    const blob = git(clone, 'rev-parse', `HEAD:${file}`);
    const object = join(clone, '.git/objects', blob.slice(0, 2), blob.slice(2));
    chmodSync(object, 0o000);
    assert.match(
      await rejectsWithoutPath(check(clone, text), () => chmodSync(object, 0o444), [clone]),
      /git の読み取りに失敗/,
    );

    const locked = join(base, 'locked');
    mkdirSync(locked, { mode: 0o500 });
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = locked;
    const restore = () => {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
      chmodSync(locked, 0o755);
    };
    assert.match(
      await rejectsWithoutPath(check(clone, text), restore, [clone, locked]),
      /一時フォルダー/,
    );
  },
);

test(
  'git の時間切れなどの失敗は、clone にないとせず照合不可にする',
  { skip: process.platform === 'win32' && 'シェルの代わりの git を置けない環境' },
  async (t) => {
    const { base, clone, commit } = setup(t);
    const input = join(base, 'design.infra');
    writeFileSync(input, design(commit()));
    // 時間切れと同じく、git をシグナルで止めて失敗させる。それ以外は本物の git に渡す。
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const bin = join(base, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'git'),
      `#!/bin/sh\ncase "$1 $2" in "cat-file blob") kill -TERM $$ ;; esac\nexec '${real}' "$@"\n`,
      { mode: 0o755 },
    );
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'src/cli.ts', 'trace-check', input, '--clone', `site=${clone}`],
      { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
    );
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /git の読み取りに失敗/);
    assert(!result.stdout.includes('clone にない'), result.stdout);
    assert(!result.stderr.includes(clone), result.stderr);
  },
);

const undecided = /git の読み取りに失敗/;
const objectPath = (clone: string, object: string): string => {
  const oid = git(clone, 'rev-parse', object);
  return join(clone, '.git/objects', oid.slice(0, 2), oid.slice(2));
};

test('コミット・フォルダー・ファイルの内容が本当にないときだけ、clone にないとする', async (t) => {
  const { clone, write, commit } = setup(t);
  const first = commit();
  write(file, 'changed\n');
  commit();
  for (const [object, reason] of [
    [`${first}^{commit}`, '記録したコミットが clone にない'],
    [`${first}^{tree}`, '記録したコミット：フォルダーの情報が clone にない'],
    [`${first}:src`, '記録したコミット：フォルダーの情報が clone にない'],
    [`${first}:${file}`, '記録したコミット：ファイルの内容が clone にない'],
  ]) {
    const path = objectPath(clone, object);
    const saved = readFileSync(path);
    rmSync(path);
    await unverified(clone, design(first), reason);
    writeFileSync(path, saved);
  }
});

test('壊れたオブジェクトは、git の診断の形によらず照合不可にする', async (t) => {
  const { clone, write, commit } = setup(t);
  const first = commit();
  write(file, 'changed\n');
  commit();
  const content = readFileSync(objectPath(clone, `${first}:${file}`));
  for (const object of [
    `${first}^{commit}`,
    `${first}^{tree}`,
    `${first}:src`,
    `${first}:${file}`,
  ]) {
    const path = objectPath(clone, object);
    const saved = readFileSync(path);
    for (const damage of [
      () => writeFileSync(path, ''),
      () => writeFileSync(path, 'broken'),
      // フォルダーに置き換わると、git は error: を出さず fatal: だけで失敗する。
      () => mkdirSync(path),
      // 別の種類のオブジェクトと入れ替わったフォルダーを、ないとしない。
      ...(/tree|src$/.test(object) ? [() => writeFileSync(path, content)] : []),
    ]) {
      rmSync(path, { recursive: true });
      damage();
      assert.match(
        await rejectsWithoutPath(check(clone, design(first)), () => {}, [clone]),
        undecided,
      );
    }
    rmSync(path, { recursive: true });
    writeFileSync(path, saved);
  }
});

test('pack の片方のファイルがなければ、見つからないコミットを clone にないとしない', async (t) => {
  const { base, clone, write, commit } = setup(t);
  const first = commit();
  git(clone, 'gc', '-q');
  write(file, 'changed\n');
  commit();
  const pack = join(clone, '.git/objects/pack');
  for (const suffix of ['.idx', '.pack']) {
    const name = readdirSync(pack).find((name) => name.endsWith(suffix))!;
    renameSync(join(pack, name), join(base, name));
    await assert.rejects(check(clone, design(first)), undecided);
    renameSync(join(base, name), join(pack, name));
  }
  // pack がすべて読めれば、ないコミットは「ない」とする。
  await unverified(clone, design('a'.repeat(40)), '記録したコミットが clone にない');
});

test('pack の片方がフォルダーなら、見つからないコミットを clone にないとしない', async (t) => {
  const { base, clone, write, commit } = setup(t);
  const first = commit();
  git(clone, 'gc', '-q');
  write(file, 'changed\n');
  commit();
  const pack = join(clone, '.git/objects/pack');
  for (const suffix of ['.idx', '.pack']) {
    const path = join(
      pack,
      readdirSync(pack).find((name) => name.endsWith(suffix))!,
    );
    renameSync(path, join(base, 'saved'));
    // 読む権限だけを確かめると、フォルダーも読めるものとして通る。
    mkdirSync(path);
    assert.match(
      await rejectsWithoutPath(check(clone, design(first)), () => {}, [clone]),
      undecided,
    );
    rmSync(path, { recursive: true });
    renameSync(join(base, 'saved'), path);
  }
});

test('種類の違う参照の代わりに packed-refs の古いコミットを HEAD とせず、照合不可にする', async (t) => {
  const { base, clone, write, commit } = setup(t);
  const first = commit();
  git(clone, 'pack-refs', '--all');
  // 参照が本当になければ、packed-refs を読む。
  assert.equal((await check(clone, design(first))).matched, 1);
  write(file, 'changed\n');
  commit();
  await unverified(clone, design(first), 'HEAD：行が足りない');
  for (const [name, replace] of [
    ['refs', (path: string) => writeFileSync(path, '')],
    ['refs/heads', (path: string) => writeFileSync(path, '')],
    ['refs/heads/main', (path: string) => mkdirSync(path)],
  ] as const) {
    const path = join(clone, '.git', name);
    renameSync(path, join(base, 'saved'));
    replace(path);
    assert.match(
      await rejectsWithoutPath(check(clone, design(first)), () => {}, [clone]),
      /種類が違う/,
    );
    rmSync(path, { recursive: true });
    renameSync(join(base, 'saved'), path);
  }
});

test(
  '権限で読めない pack と参照は、ないものとして扱わず照合不可にする',
  { skip: cannotChmod && '権限で読めない状態を作れない環境' },
  async (t) => {
    const { clone, write, commit } = setup(t);
    const first = commit();
    git(clone, 'gc', '-q');
    // HEAD は pack の外のコミットにし、記録したコミットだけを pack に残す。
    write(file, 'changed\n');
    commit();
    const pack = join(clone, '.git/objects/pack');
    // git は読めない pack について何も知らせず、オブジェクトがないと答える。
    for (const suffix of ['.idx', '.pack']) {
      const path = join(
        pack,
        readdirSync(pack).find((name) => name.endsWith(suffix))!,
      );
      chmodSync(path, 0o000);
      assert.match(
        await rejectsWithoutPath(check(clone, design(first)), () => chmodSync(path, 0o444), [
          clone,
        ]),
        undecided,
      );
    }
    // 読めない参照の代わりに packed-refs の古いコミットを HEAD とすると、変化を見逃す。
    const heads = join(clone, '.git/refs/heads');
    chmodSync(heads, 0o000);
    assert.match(
      await rejectsWithoutPath(check(clone, design(first)), () => chmodSync(heads, 0o755), [clone]),
      /読めないファイルかフォルダー/,
    );
  },
);

test(
  'git が別の理由で失敗したら、CLI は未再確認（2）ではなく照合不可（1）で終わる',
  { skip: process.platform === 'win32' && 'シェルの代わりの git を置けない環境' },
  async (t) => {
    const { base, clone, commit } = setup(t);
    const input = join(base, 'design.infra');
    writeFileSync(input, design(commit()));
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const bin = join(base, 'bin');
    mkdirSync(bin);
    for (const command of ['ls-tree -z', 'cat-file blob']) {
      writeFileSync(
        join(bin, 'git'),
        `#!/bin/sh\ncase "$1 $2" in "${command}") echo 'fatal: Out of memory, malloc failed' >&2; exit 128 ;; esac\nexec '${real}' "$@"\n`,
        { mode: 0o755 },
      );
      const result = spawnSync(
        process.execPath,
        ['--import', 'tsx', 'src/cli.ts', 'trace-check', input, '--clone', `site=${clone}`],
        { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
      );
      assert.equal(result.status, 1, `${command}\n${result.stdout}${result.stderr}`);
      assert.match(result.stderr, undecided);
      assert(!result.stderr.includes(clone), result.stderr);
    }
  },
);

test('clone の設定・フック・遅延取得から外部のコマンドを動かさない', async (t) => {
  const { base, clone, commit } = setup(t);
  const first = commit();
  const marker = join(base, 'marker');
  const script = join(base, 'run.sh');
  writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\nexit 1\n`);
  chmodSync(script, 0o755);
  const blob = git(clone, 'rev-parse', `HEAD:${file}`);
  for (const [key, value] of [
    ['core.repositoryformatversion', '1'],
    ['extensions.partialClone', 'origin'],
    ['remote.origin.url', `ext::${script}`],
    ['remote.origin.promisor', 'true'],
    ['protocol.ext.allow', 'always'],
    ['core.fsmonitor', script],
    ['core.pager', script],
    ['core.hooksPath', base],
    ['filter.x.smudge', script],
    ['diff.x.textconv', script],
  ])
    git(clone, 'config', key, value);
  writeFileSync(join(clone, '.git/info/attributes'), '* filter=x diff=x\n');
  rmSync(join(clone, '.git/objects', blob.slice(0, 2), blob.slice(2)));

  // 対照：clone の設定を読む通常の git では、取得のためのコマンドが動く。
  assert.throws(() => git(clone, 'cat-file', 'blob', blob));
  assert(existsSync(marker));
  rmSync(marker);
  await unverified(clone, design(first), 'ファイルの内容が clone にない');
  assert(!existsSync(marker));
});

test('呼び出し元の GIT_* 環境変数に影響されず、clone を変更せず、一時ファイルを残さない', async (t) => {
  const { base, clone, commit } = setup(t);
  const first = commit();
  const temporary = join(base, 'tmp');
  mkdirSync(temporary);
  const list = () => readdirSync(clone, { recursive: true }).map(String).sort();
  const before = list();
  const saved = { ...process.env };
  t.after(() => {
    process.env = saved;
  });
  process.env = {
    ...saved,
    TMPDIR: temporary,
    GIT_DIR: base,
    GIT_OBJECT_DIRECTORY: base,
    GIT_TRACE: join(base, 'trace.log'),
    GIT_CONFIG_COUNT: 'broken',
  };
  assert.equal((await check(clone, design(first))).matched, 1);
  assert(!existsSync(join(base, 'trace.log')));
  assert.deepEqual(list(), before);
  assert.deepEqual(readdirSync(temporary), []);
});

test('SHA-256 形式の clone も読める', async (t) => {
  const { base } = setup(t);
  const clone = join(base, 'sha256');
  mkdirSync(join(clone, 'src'), { recursive: true });
  git(clone, 'init', '-q', '--object-format=sha256');
  writeFileSync(join(clone, file), body.join('\n'));
  git(clone, 'add', '--', file);
  git(clone, 'commit', '-q', '-m', 'sample');
  const head = git(clone, 'rev-parse', 'HEAD');
  assert.equal(head.length, 64);
  assert.equal((await check(clone, design(head))).matched, 1);
  await unverified(clone, design(head.slice(0, 40)), '記録したコミットが clone にない');
});

test('指定した source の clone だけを読み、指定の誤りを拒否する', async (t) => {
  const { clone, commit } = setup(t);
  const text = design(commit()).replace(
    'component a',
    `source other repository="https://git.example.com/sample/other" commit="${'a'.repeat(40)}"\n    component a`,
  );
  const result = await checkAgreementSource(
    diagram(text.replace('trace source=site', 'trace source=other')),
    new Map([['site', clone]]),
  );
  assert.equal(result.unverified, 1);
  assert(result.lines.join('\n').includes('clone の指定がない'));
  await assert.rejects(
    checkAgreementSource(diagram(text), new Map([['none', clone]])),
    /source ID/,
  );
  assert.deepEqual(
    [...parseClones(['--clone', 'a=/x=y', '--clone', 'b=z'])],
    [
      ['a', '/x=y'],
      ['b', 'z'],
    ],
  );
  for (const args of [
    [],
    ['--clone'],
    ['--clone', '/x'],
    ['--clone', 'a='],
    ['--out', 'a=b'],
    ['--clone', 'a=x', '--clone', 'a=y'],
  ])
    assert.throws(() => parseClones(args));
});

test('CLI は終了コードで結果を分け、図のファイルを書き換えない', async (t) => {
  const { base, clone, write, commit } = setup(t);
  const input = join(base, 'design.infra');
  const text = design(commit());
  writeFileSync(input, text);
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { encoding: 'utf8' });
  const ok = run('trace-check', input, '--clone', `site=${clone}`);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /一致 1 件、未再確認 0 件/);
  write(file, 'changed\n');
  commit();
  const changed = run('trace-check', input, '--clone', `site=${clone}`);
  assert.equal(changed.status, 2, changed.stderr);
  assert.match(changed.stdout, /未再確認：s \/ login/);
  assert.equal(readFileSync(input, 'utf8'), text);
  const missing = run('trace-check', input);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /--clone/);
  assert.equal(run('validate', input, '--clone', `site=${clone}`).status, 1);
});
