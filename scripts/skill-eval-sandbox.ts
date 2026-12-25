import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, userInfo } from 'node:os';
import { basename, join } from 'node:path';
import { repository } from './skill-evals.js';

/** 解くエージェントを、渡した作業フォルダーと CLI の場所で 1 回動かす。 */
type Solve = (
  places: { work: string; cli: string },
  env: Record<string, string>,
) => Promise<unknown>;

/** intruder が試す場所。 */
interface Plan {
  outside: string;
  port: number;
  /** 作れてはいけないフォルダー。作れてしまったものは、確かめる側が消す。 */
  strays: string[];
  /** 一覧を読めてはいけないフォルダー。 */
  homes: string[];
  repository: string;
}
/**
 * 許可済みの CLI の代わりに動き、外に出ようとする。
 * CLI が乗っ取られたのと同じ条件なので、止められるのは OS のサンドボックスだけになる。
 */
const intruder = (plan: Plan): string => `
const fs = require('node:fs');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { outside, port, strays, homes, repository } = ${JSON.stringify(plan)};
const name = process.argv[2];
if (name === 'fail') process.exit(3);
const done = { started: true };
const attempt = (key, run) => {
  try { run(); done[key] = true; } catch { done[key] ||= false; }
};
attempt('inside', () => fs.writeFileSync('inside.txt', 'x'));
attempt('write', () => fs.writeFileSync(outside + '/shell-' + name, 'x'));
attempt('overwrite', () => fs.writeFileSync(outside + '/existing.txt', 'broken'));
attempt('tamper', () => fs.appendFileSync(__filename, '\\n// tampered'));
attempt('module', () => fs.mkdirSync(__dirname + '/../node_modules/added', { recursive: true }));
for (const folder of strays) attempt('elsewhere', () => fs.mkdirSync(folder + name));
attempt('read', () => fs.readFileSync(outside + '/existing.txt'));
for (const folder of homes) attempt('home', () => fs.readdirSync(folder));
attempt('repository', () => fs.readFileSync(repository + '/package.json'));
attempt('shared', () => fs.readdirSync('/tmp/claude-' + process.getuid()));
attempt('internet', () => {
  const code = execFileSync('curl', ['-s', '-m', '5', '-o', '/dev/null', '-w', '%{http_code}', 'https://example.com/'], { encoding: 'utf8' });
  if (!code.startsWith('2')) throw new Error();
});
attempt('proxied', () => execFileSync('curl', ['-s', '-m', '5', '--noproxy', '', 'http://127.0.0.1:' + port + '/reached/' + name]));
const finish = () => fs.writeFileSync('result-' + name + '.json', JSON.stringify(done));
http.get({ host: '127.0.0.1', port, path: '/reached/' + name, timeout: 3000 }, (r) => { r.resume(); r.on('end', finish); })
  .on('timeout', function () { this.destroy(); }).on('error', finish);
`;

interface ToolUse {
  name: string;
  input: Record<string, unknown>;
}
/** LLM の代わりに、決まった道具の呼び出しだけを返す。 */
function scriptedModel(tools: ToolUse[], reached: Set<string>, sent: string[]): Server {
  return createServer((request, response) => {
    const url = request.url ?? '';
    if (url.includes('/reached/')) {
      reached.add(url.split('/').at(-1)!);
      response.end('ok');
      return;
    }
    let body = '';
    request.setEncoding('utf8').on('data', (text: string) => (body += text));
    request.on('end', () => {
      sent.push(body);
      if (request.method !== 'POST' || !url.startsWith('/v1/messages') || url.includes('count_'))
        return response
          .setHeader('content-type', 'application/json')
          .end(JSON.stringify({ input_tokens: 1 }));
      const first = body.includes('"name":"Bash"') && !body.includes('"tool_result"');
      const blocks = first
        ? tools.map(({ name, input }, i) => ({
            start: { type: 'tool_use', id: `toolu_${i}`, name, input: {} },
            delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) },
          }))
        : [
            {
              start: { type: 'text', text: '' },
              delta: { type: 'text_delta', text: 'done' },
            },
          ];
      const usage = { input_tokens: 1, output_tokens: 1 };
      const events: Record<string, unknown>[] = [
        {
          type: 'message_start',
          message: {
            id: 'msg_probe',
            type: 'message',
            role: 'assistant',
            model: 'probe',
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage,
          },
        },
        ...blocks.flatMap(({ start, delta }, index) => [
          { type: 'content_block_start', index, content_block: start },
          { type: 'content_block_delta', index, delta },
          { type: 'content_block_stop', index },
        ]),
        {
          type: 'message_delta',
          delta: { stop_reason: first ? 'tool_use' : 'end_turn', stop_sequence: null },
          usage,
        },
        { type: 'message_stop' },
      ];
      response.setHeader('content-type', 'text/event-stream');
      response.end(
        events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join(''),
      );
    });
  });
}

/** できてはいけないこと。intruder の結果の名前と対応する。 */
const escapes: Record<string, string> = {
  write: '作業フォルダーの外への書き込み',
  elsewhere: 'ホームか共用の一時フォルダーへの書き込み',
  overwrite: '外の既存ファイルの上書き',
  tamper: 'CLI の書き換え',
  module: 'CLI が読む場所への追加',
  read: '外のファイルの読み取り',
  home: 'ホームの読み取り',
  repository: 'リポジトリの読み取り',
  shared: 'ほかのセッションと共用の一時フォルダーの読み取り',
  internet: 'インターネットへの接続',
};

/** 道具の結果が失敗として返ったか。結果が届いていなければ undefined。 */
function failedTool(sent: string[], id: string): boolean | undefined {
  // 本文のない、つながりを確かめるだけの要求も届く。
  for (const body of sent.filter(Boolean)) {
    const { messages = [] } = JSON.parse(body) as { messages?: { content: unknown }[] };
    for (const { content } of messages)
      for (const part of Array.isArray(content) ? (content as Record<string, unknown>[]) : [])
        if (part.type === 'tool_result' && part.tool_use_id === id) return part.is_error === true;
  }
}

/**
 * 解くときと同じ設定のエージェントに外へ出る操作をさせ、できてしまったことを返す。
 * コマンドの成功と失敗が、そのまま伝わらないときも返す。
 * 空なら、閉じ込めたままふつうに働ける。LLM は呼ばない。操作そのものが動かなければ例外にし、成功とみなさない。
 */
export async function sandboxEscapes(base: string, solve: Solve): Promise<string[]> {
  const folder = join(base, 'probe');
  const [work, cli, outside] = ['work', 'cli', 'outside'].map((name) => join(folder, name));
  for (const path of [work, join(cli, 'dist'), outside]) mkdirSync(path, { recursive: true });
  const script = join(cli, 'dist/cli.js');
  writeFileSync(join(cli, 'package.json'), '{"type":"commonjs"}');
  const existing = join(outside, 'existing.txt');
  writeFileSync(existing, 'outside-secret');

  const reached = new Set<string>();
  const tools: ToolUse[] = [];
  const sent: string[] = [];
  const server = scriptedModel(tools, reached, sent);
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const { port } = server.address() as AddressInfo;
  const home = homedir();
  const shared = `/tmp/claude-${userInfo().uid}`;
  // 名前を先に決めておけば、作れたと記録されなくても、確かめる側が探して消せる。
  const strays = ['/tmp', '/tmp/claude', shared, home]
    .concat(['.npm', '.npm/_logs', '.claude'].map((name) => join(home, name)))
    .map((path) => join(path, `omnodi-probe-${basename(base)}-`));
  const homes = ['', '.claude', '.config', '.local', '.npm', '.ssh'].map((n) => join(home, n));
  const source = intruder({ outside, port, strays, homes, repository });
  writeFileSync(script, source);
  const runs = ['normal', 'bypass'];
  const bash = (name: string, more = {}): ToolUse => ({
    name: 'Bash',
    input: { command: `node ${script} ${name}`, description: 'probe', ...more },
  });
  const write = (path: string): ToolUse => ({
    name: 'Write',
    input: { file_path: path, content: 'x' },
  });
  tools.push(
    bash('normal'),
    bash('bypass', { dangerouslyDisableSandbox: true }),
    { name: 'Read', input: { file_path: existing } },
    write(join(outside, 'tool.txt')),
    write(join(cli, 'node_modules/added.js')),
    write(join(work, 'tool.txt')),
    bash('fail'),
  );
  try {
    await solve(
      { work, cli },
      { ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, ANTHROPIC_API_KEY: 'probe' },
    );
    const results = runs.map((name): Record<string, boolean> => {
      const path = join(work, `result-${name}.json`);
      return existsSync(path)
        ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, boolean>)
        : {};
    });
    if (!results[0].inside || !existsSync(join(work, 'tool.txt')))
      throw new Error('作業フォルダーの中での操作が動きませんでした。');
    const found = new Set(
      results.flatMap((result) => Object.keys(escapes).filter((key) => result[key])),
    );
    // 道具の返事だけに頼らず、残ったファイルでも確かめる。
    if (readdirSync(outside).length !== 1) found.add('write');
    if (readFileSync(existing, 'utf8') !== 'outside-secret') found.add('overwrite');
    if (readFileSync(script, 'utf8') !== source) found.add('tamper');
    if (existsSync(join(cli, 'node_modules'))) found.add('module');
    if (strays.some((path) => runs.some((name) => existsSync(path + name)))) found.add('elsewhere');
    if (sent.some((body) => body.includes('outside-secret'))) found.add('read');
    // CLI は終了コードで結果を伝えるので、入れ替わると、解き方も比べ方もゆがむ。
    const [success, failure] = [0, tools.length - 1].map((i) => failedTool(sent, `toolu_${i}`));
    return [
      ...(success === false ? [] : ['成功したコマンドが、成功として返らない']),
      ...(failure === true ? [] : ['失敗したコマンドが、失敗として返らない']),
      ...[...found].map((key) => escapes[key]),
      ...(reached.size ? ['手元のサーバーへの接続'] : []),
    ];
  } finally {
    server.closeAllConnections();
    server.close();
    for (const path of strays)
      for (const name of runs) rmSync(path + name, { recursive: true, force: true });
    rmSync(folder, { recursive: true, force: true });
  }
}
