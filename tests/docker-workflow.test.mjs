import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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

test('実行環境の確認は Dockerfile の runtime と同じ Node イメージを使う', () => {
  const step = workflow.jobs.test.steps.find(
    ({ name }) => name === 'Dockerと対象CPUの実行環境を確認',
  );
  assert.doesNotMatch(step.run, /node:\d|sha256:/, '版と digest を直書きしないでください。');
  const extract = step.run.split('\n').find((line) => line.startsWith('image='));
  const image = execFileSync('bash', ['-c', `${extract}\nprintf '%s' "$image"`], {
    encoding: 'utf8',
  });
  assert.match(image, /^node:\d+\.\d+\.\d+-bookworm-slim@sha256:[a-f0-9]{64}$/);
  const bases = [...readFileSync('Dockerfile', 'utf8').matchAll(/^FROM (\S+)/gm)];
  assert.deepEqual([...new Set(bases.map((match) => match[1]))], [image]);
});
