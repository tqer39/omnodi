import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';

const workflow = parse(readFileSync('.github/workflows/docker.yml', 'utf8'));
test('すべての画面入口を Docker のビルド入力へ含める', () => {
  const config = readFileSync('vite.config.ts', 'utf8');
  const allowed = new Set(
    readFileSync('.dockerignore', 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('!'))
      .map((line) => line.slice(1)),
  );
  const entries = [...config.matchAll(/['"]([^'"]+\.html)['"]/g)].map((match) => match[1]);
  assert.ok(entries.length > 0);
  for (const entry of entries)
    assert.ok(allowed.has(entry), `${entry} をビルド入力へ含めてください。`);
});
test('publicのPRでも両CPUのDocker検証を独立したGitHub-hosted VMで実行する', () => {
  const job = workflow.jobs.test;
  assert.equal(workflow.on.pull_request, null);
  assert.equal(workflow.on.pull_request_target, undefined);
  assert.equal(job.if, undefined);
  assert.equal(job['runs-on'], '${{ matrix.runner }}');
  assert.deepEqual(job.strategy.matrix.include, [
    { arch: 'amd64', runner: 'ubuntu-24.04' },
    { arch: 'arm64', runner: 'ubuntu-24.04-arm' },
  ]);
  assert.equal(job.strategy['fail-fast'], false);
  assert.equal(job['continue-on-error'], undefined);
  for (const current of Object.values(workflow.jobs)) {
    for (const step of current.steps) {
      if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/);
      if (step.uses?.startsWith('actions/checkout@'))
        assert.equal(step.with['persist-credentials'], false);
    }
  }
  assert.deepEqual(workflow.permissions, { contents: 'read' });
});

test('Docker CI は公開を行わず、Release ワークフローに公開を集約する', () => {
  assert.deepEqual(Object.keys(workflow.jobs), ['test']);
  assert.equal(workflow.on.push.tags, undefined);
  assert.deepEqual(workflow.on.push.branches, ['main']);
});

const dockerfile = readFileSync('Dockerfile', 'utf8');

// 対応する FROM の書式をこの 1 つに限り、読み落としではなくテストの失敗にする。
function parseStages(source) {
  return source
    .split('\n')
    .filter((line) => /^\s*from\b/i.test(line))
    .map((line) => {
      const match =
        /^FROM (node:\d+\.\d+\.\d+-bookworm-slim@sha256:[a-f0-9]{64}) AS ([a-z]+)$/.exec(line);
      assert.ok(match, `対応していない FROM の書式です: ${JSON.stringify(line)}`);
      return { image: match[1], name: match[2] };
    });
}

function assertSameNodeImage(source) {
  const stages = parseStages(source);
  assert.deepEqual(
    stages.map(({ name }) => name),
    ['build', 'runtime'],
  );
  assert.equal(stages[0].image, stages[1].image, 'build と runtime の Node をそろえてください。');
}

// docker をスタブに置き換えてステップ全体を実行し、呼び出しごとの引数を返す。
function runEnvironmentCheck(source, arch = 'amd64') {
  const step = workflow.jobs.test.steps.find(
    ({ name }) => name === 'Dockerと対象CPUの実行環境を確認',
  );
  const script = step.run.replaceAll('${{ matrix.arch }}', arch);
  assert.doesNotMatch(script, /\$\{\{/);
  const directory = mkdtempSync(join(tmpdir(), 'omnodi-docker-workflow-'));
  try {
    const log = join(directory, 'docker.log');
    writeFileSync(join(directory, 'Dockerfile'), source);
    writeFileSync(
      join(directory, 'docker'),
      '#!/bin/sh\nprintf "%s\\t" "$@" >> "$DOCKER_LOG"\necho >> "$DOCKER_LOG"\n',
      { mode: 0o755 },
    );
    const result = spawnSync('bash', ['-e', '-c', script], {
      cwd: directory,
      encoding: 'utf8',
      env: { ...process.env, DOCKER_LOG: log, PATH: `${directory}${delimiter}${process.env.PATH}` },
    });
    assert.equal(result.error, undefined);
    const calls = readFileSync(log, 'utf8')
      .split('\n')
      .slice(0, -1)
      .map((line) => line.split('\t').slice(0, -1));
    return { status: result.status, stdout: result.stdout, calls };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('Dockerfile の build と runtime は同じ固定 Node イメージを使う', () => {
  assertSameNodeImage(dockerfile);
});

test('対応外の FROM や版のずれを見逃さない', () => {
  const build = dockerfile.split('\n').find((line) => line.endsWith(' AS build'));
  for (const line of [
    build.replace('FROM', 'from'),
    build.replace('FROM ', 'FROM\t'),
    ` ${build}`,
    build.replace('FROM ', 'FROM --platform=linux/amd64 '),
    build.replace(/node:\d+/, 'node:1'),
    '',
  ])
    assert.throws(
      () => assertSameNodeImage(dockerfile.replace(build, line)),
      assert.AssertionError,
    );
});

test('実行環境の確認は Dockerfile の runtime のイメージを docker run に渡す', () => {
  const updated = `node:99.8.7-bookworm-slim@sha256:${'a'.repeat(64)}`;
  const { image } = parseStages(dockerfile).find(({ name }) => name === 'runtime');
  // 版を変えた Dockerfile にも追従することを確かめ、直書きへの逆戻りを防ぐ。
  for (const [source, expected] of [
    [dockerfile, image],
    [dockerfile.replaceAll(image, updated), updated],
  ])
    for (const arch of ['amd64', 'arm64']) {
      const result = runEnvironmentCheck(source, arch);
      assert.equal(result.status, 0);
      assert.deepEqual(result.calls, [
        ['info'],
        ['run', '--rm', '--platform', `linux/${arch}`, expected, 'node', '--version'],
      ]);
    }
});

test('runtime のイメージを正しく読み取れないときは docker run の前に失敗する', () => {
  const runtime = dockerfile.split('\n').find((line) => line.endsWith(' AS runtime'));
  for (const line of [
    '',
    runtime.replace('FROM', 'from'),
    runtime.replace('FROM ', 'FROM --platform=linux/amd64 '),
    'FROM ${NODE_IMAGE} AS runtime',
    'FROM node:latest AS runtime',
    runtime.replace(/@sha256:[a-f0-9]+/, ''),
    runtime.replace(/[a-f0-9] AS/, ' AS'),
    `${runtime}\n${runtime}`,
  ]) {
    const result = runEnvironmentCheck(dockerfile.replace(runtime, () => line));
    assert.equal(result.status, 1, line);
    assert.match(result.stdout, /::error::Dockerfile の runtime は/);
    assert.deepEqual(result.calls, [['info']], line);
  }
});
