import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import {
  parseDSL,
  serializeDSL,
  validateDiagram,
  agreementDiagnostics,
  agreementPerspectives,
  containsAgreementDeclaration,
} from '../src/core/index.js';
import type { Agreement, AgreementPerspective, Diagram } from '../src/core/model.js';
import { modelDSL, retainSourceEvidence } from '../src/assistant/model-context.js';
import { buildMessages, validateDraft } from '../src/assistant/contract.js';
import { agreementDescription, chapterPerspective } from '../src/core/agreement-view.js';
import { readAgreementDraft, writeAgreementDraft } from '../src/core/agreement-editor.js';

const source = readFileSync('examples/agreement-order.infra', 'utf8');
const sample = (): Diagram => {
  const parsed = parseDSL(source);
  assert.deepEqual(parsed.diagnostics, []);
  return validateDiagram(parsed.diagram);
};
const semantic = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value, (key, item) => (key === 'location' ? undefined : item)));

test('平易な説明は DSL・JSON 保存で保持し、省略した説明は従来のまま使う', () => {
  const diagram = sample();
  const step = diagram.agreement!.flows[0].chapters[0].steps[0];
  const original = step.description;
  assert.equal(agreementDescription(step, false), original);
  step.simpleDescription = '利用者が受付へ資料を送り、受付が受け取ります。';
  const restored = parseDSL(serializeDSL(diagram));
  assert.deepEqual(restored.diagnostics, []);
  assert.deepEqual(semantic(restored.diagram), semantic(diagram));
  assert.deepEqual(readAgreementDraft(writeAgreementDraft(diagram.agreement!)), diagram.agreement);
  assert.equal(agreementDescription(step, false), step.simpleDescription);
  assert.equal(agreementDescription(step, true), original);
  for (const invalid of ['', '   ', true, 2, [], {}]) {
    const bad = structuredClone(diagram.agreement!);
    Object.assign(bad.flows[0].chapters[0].steps[0], { simpleDescription: invalid });
    assert(
      agreementDiagnostics(bad).some(
        (d) => d.code === 'agreement.step' && d.message.includes('simpleDescription'),
      ),
    );
  }
  for (const invalid of ['2', '""', '"   "', 'true', '[]'])
    assert(
      parseDSL(
        serializeDSL(diagram).replace(/simpleDescription="[^"]*"/, `simpleDescription=${invalid}`),
      ).diagnostics.some((d) => d.code === 'agreement.step'),
    );
});

test('章の観点は希望を優先し、処理の流れ、定義順の最初へ代替する', () => {
  const chapter = sample().agreement!.flows[0].chapters[0];
  assert.equal(chapterPerspective(chapter, 'security'), 'security');
  chapter.steps = chapter.steps.filter((s) => s.perspective !== 'security');
  assert.equal(chapterPerspective(chapter, 'security'), 'process');
  assert.equal(chapterPerspective(chapter, 'security', 'authentication'), 'authentication');
  chapter.steps = chapter.steps.filter((s) => s.perspective !== 'process');
  assert.equal(chapterPerspective(chapter, 'security'), 'network');
  assert.equal(chapterPerspective(undefined, 'security'), 'security');
});

test('4 観点・分岐後の処理・最初への戻り・仮情報・コード参照を往復で保持する', () => {
  const diagram = sample();
  const agreement = diagram.agreement!;
  const chapter = agreement.flows[0]!.chapters[0]!;
  assert.deepEqual(
    chapter.steps.filter((s) => s.perspective === 'process').map((s) => [s.source, s.target]),
    [
      ['customer', 'entry'],
      ['entry', 'api'],
      ['api', 'database'],
      ['api', 'files'],
      ['api', 'customer'],
    ],
  );
  assert.deepEqual(
    [...new Set(chapter.steps.map((s) => s.perspective))],
    ['process', 'network', 'authentication', 'security'],
  );
  assert.equal(chapter.steps.find((s) => s.id === 'protect')!.intent, 'block');
  assert.equal(agreement.components.find((c) => c.id === 'api')!.product, undefined);
  assert.deepEqual(agreement.components.find((c) => c.id === 'api')!.code, [
    'module.orders.example_service.api',
  ]);
  const output = serializeDSL(diagram);
  const restored = parseDSL(output);
  assert.deepEqual(restored.diagnostics, []);
  assert.deepEqual(semantic(validateDiagram(restored.diagram)), semantic(diagram));
  assert.deepEqual(semantic(parseDSL(serializeDSL(restored.diagram!)).diagram), semantic(diagram));
  assert.match(output, /fact zone state=tentative/);
  assert.match(output, /fact cidr state=undecided/);
  for (const fact of restored.diagram!.agreement!.components.flatMap(
    (component) => component.facts,
  ))
    if (fact.state === 'undecided') assert.equal(Object.hasOwn(fact, 'value'), false);
});

test('製品の後付け、全属性値型、空配列とエスケープを保持する', () => {
  const diagram = sample();
  const component = diagram.agreement!.components[0]!;
  component.product = '製品 "候補"';
  component.code = [];
  for (const [key, value] of Object.entries({
    string: '" }\n\\',
    number: 0,
    boolean: false,
    array: ['a', 'b', ']', '{', '}', ','],
    empty: [],
  }))
    component.facts.push({ key, state: 'confirmed', value });
  assert.deepEqual(semantic(parseDSL(serializeDSL(diagram)).diagram), semantic(diagram));
});

function chapterSource(
  count: number,
  steps = 'step step1 c0 -> c1 perspective=process action="送る" description="情報を送ります。" intent=allow',
): string {
  return `diagram "章" { agreement {
    ${Array.from({ length: count }, (_, i) => `component c${i} "部品 ${i}" role="API"`).join('\n')}
    flow flow1 "流れ" {
      chapter chapter1 "章" components=[${Array.from({ length: count }, (_, i) => `c${i}`).join(',')}] {
        ${steps}
      }
    }
  } }`;
}

function perspectiveSteps(perspective: AgreementPerspective, start: number, count: number): string {
  return Array.from(
    { length: count - 1 },
    (_, i) =>
      `step ${perspective}${i} c${start} -> c${start + i + 1} perspective=${perspective} action="送る" description="情報を送ります。" intent=allow`,
  ).join('\n');
}

test('1 観点の 12 部品は許可し、13 部品は章・観点と行付き診断で拒否する', () => {
  assert.deepEqual(parseDSL(chapterSource(12)).diagnostics, []);
  const result = parseDSL(chapterSource(13, perspectiveSteps('process', 0, 13)));
  assert.equal(result.diagram, undefined);
  assert.ok(
    result.diagnostics.some(
      (d) =>
        d.code === 'agreement.chapter.limit' &&
        d.line === 16 &&
        d.column > 0 &&
        d.message.includes('chapter1') &&
        d.message.includes('process'),
    ),
  );
});

test('章の合計が 24 部品でも観点ごとに 12 以下なら検証・往復を許可する', () => {
  const steps = [
    perspectiveSteps('process', 0, 12),
    perspectiveSteps('authentication', 12, 12),
    'step repeat c0 -> c1 perspective=process action="再送する" description="情報を再送します。" intent=allow',
  ].join('\n');
  const result = parseDSL(chapterSource(24, steps));
  assert.deepEqual(result.diagnostics, []);
  const diagram = validateDiagram(result.diagram);
  assert.equal(diagram.agreement!.flows[0]!.chapters[0]!.components.length, 24);
  assert.deepEqual(semantic(parseDSL(serializeDSL(diagram)).diagram), semantic(diagram));
});

test('ステップ未使用の部品は各図に加え、ステップがない観点は診断しない', () => {
  const steps = [perspectiveSteps('process', 0, 11), perspectiveSteps('network', 11, 11)].join(
    '\n',
  );
  // c22 は共通部品なので、両観点が 11 + 1 = 12 部品になる。
  assert.deepEqual(parseDSL(chapterSource(23, steps)).diagnostics, []);
  // c23 も共通部品に加えると、両観点が 13 部品になる。
  const result = parseDSL(chapterSource(24, steps));
  assert.equal(result.diagram, undefined);
  const limits = result.diagnostics.filter((d) => d.code === 'agreement.chapter.limit');
  assert.equal(limits.length, 2);
  for (const perspective of ['process', 'network'])
    assert.ok(
      limits.some(
        (d) => d.message.includes(perspective) && d.message.includes('chapter1') && d.line === 27,
      ),
    );
});

test('複数観点で使う部品は各図で 1 回ずつ数え、共通部品として重ねて数えない', () => {
  const steps = [perspectiveSteps('process', 0, 12), perspectiveSteps('network', 1, 12)].join('\n');
  const result = parseDSL(chapterSource(13, steps));
  assert.deepEqual(result.diagnostics, []);
  assert.ok(validateDiagram(result.diagram));
  assert.deepEqual(parseDSL(serializeDSL(result.diagram!)).diagnostics, []);
});

test('4 観点とも外部 JSON と書き出しで 13 部品の図を拒否する', () => {
  for (const perspective of agreementPerspectives) {
    const other = perspective === 'network' ? 'process' : 'network';
    const steps = [
      perspectiveSteps(perspective, 0, 12),
      `step other c11 -> c12 perspective=${other} action="送る" description="別の観点で送ります。" intent=allow`,
    ].join('\n');
    const diagram = parseDSL(chapterSource(13, steps)).diagram!;
    validateDiagram(JSON.parse(JSON.stringify(diagram)));
    const chapter = diagram.agreement!.flows[0]!.chapters[0]!;
    chapter.steps.push({ ...chapter.steps[0]!, id: 'overflow', target: 'c12' });
    const message = new RegExp(`観点 ${perspective}.*13 部品.*chapter1`);
    assert.throws(() => validateDiagram(JSON.parse(JSON.stringify(diagram))), message);
    assert.throws(() => serializeDSL(diagram), message);
  }
});

test('不正な端点・観点から部品数を推測した二次診断を出さない', () => {
  for (const input of [
    chapterSource(13).replace('-> c1', '-> missing'),
    chapterSource(13).replace('perspective=process', 'perspective=unknown'),
  ]) {
    const result = parseDSL(input);
    assert.equal(result.diagram, undefined);
    assert.ok(result.diagnostics.length > 0);
    assert.ok(
      !result.diagnostics.some((diagnostic) => diagnostic.code === 'agreement.chapter.limit'),
    );
  }
});

test('章の順序と再利用部品を保持し、流れ全体の部品数は制限しない', () => {
  const diagram = parseDSL(chapterSource(12)).diagram!;
  const agreement = diagram.agreement!;
  agreement.components.push({ id: 'last', label: '次の部品', role: 'API', facts: [] });
  agreement.flows[0]!.chapters.push({
    id: 'chapter2',
    label: '続き',
    components: ['c1', 'last'],
    steps: [
      {
        id: 'step2',
        source: 'c1',
        target: 'last',
        perspective: 'process',
        action: '渡す',
        description: '次の章へ渡します。',
        intent: 'allow',
        facts: [],
      },
    ],
  });
  assert.deepEqual(
    semantic(parseDSL(serializeDSL(validateDiagram(diagram))).diagram),
    semantic(diagram),
  );
});

const invalid: [string, (a: Agreement) => void][] = [
  [
    '製品と候補の二重指定',
    (a) => {
      a.components[0]!.product = '製品';
      a.components[0]!.facts.push({ key: 'product', state: 'tentative', value: '候補' });
    },
  ],
  [
    '状態の配列',
    (a) => {
      Object.assign(a.components[1]!.facts[0]!, { state: ['tentative'] });
    },
  ],
  [
    '意図の配列',
    (a) => {
      Object.assign(a.flows[0]!.chapters[0]!.steps[0]!, { intent: ['allow'] });
    },
  ],
  [
    '未宣言部品',
    (a) => {
      a.flows[0]!.chapters[0]!.components.push('missing');
    },
  ],
  [
    '重複した章部品',
    (a) => {
      a.flows[0]!.chapters[0]!.components.push('api');
    },
  ],
  [
    '章外の端点',
    (a) => {
      a.flows[0]!.chapters[0]!.steps[0]!.target = 'missing';
    },
  ],
  [
    '重複 ID',
    (a) => {
      a.flows[0]!.id = 'api';
    },
  ],
  [
    '重複情報',
    (a) => {
      a.components[1]!.facts.push(a.components[1]!.facts[0]!);
    },
  ],
  [
    '未定に値',
    (a) => {
      a.components[1]!.facts.find((fact) => fact.state === 'undecided')!.value = '作られた値';
    },
  ],
  [
    '仮に値なし',
    (a) => {
      delete a.components[1]!.facts[0]!.value;
    },
  ],
  [
    '情報の状態',
    (a) => {
      Object.assign(a.components[1]!.facts[0]!, { state: 'true' });
    },
  ],
  [
    '未知の観点',
    (a) => {
      Object.assign(a.flows[0]!.chapters[0]!.steps[0]!, { perspective: 'other' });
    },
  ],
  [
    '通信の意図',
    (a) => {
      Object.assign(a.flows[0]!.chapters[0]!.steps[0]!, { intent: 'permitted' });
    },
  ],
  [
    '空の動作',
    (a) => {
      a.flows[0]!.chapters[0]!.steps[0]!.action = '';
    },
  ],
  [
    '空の説明',
    (a) => {
      a.flows[0]!.chapters[0]!.steps[0]!.description = ' ';
    },
  ],
  [
    '章なし',
    (a) => {
      a.flows[0]!.chapters = [];
    },
  ],
  [
    'ステップなし',
    (a) => {
      a.flows[0]!.chapters[0]!.steps = [];
    },
  ],
  [
    '部品なし',
    (a) => {
      a.flows[0]!.chapters[0]!.components = [];
    },
  ],
  [
    '不正ソース位置',
    (a) => {
      a.components[0]!.location = { line: 0, column: 1 };
    },
  ],
  [
    '情報の非有限値',
    (a) => {
      a.components[1]!.facts[0]!.value = Infinity;
    },
  ],
  [
    'code の型',
    (a) => {
      Object.assign(a.components[0]!, { code: [12] });
    },
  ],
  [
    '空の役割',
    (a) => {
      a.components[0]!.role = '';
    },
  ],
  [
    '未知の JSON 属性',
    (a) => {
      Object.assign(a.components[0]!, { unexpected: 'x' });
    },
  ],
];
for (const [name, mutate] of invalid)
  test(`外部 JSON と書き出しで ${name} を拒否する`, () => {
    const diagram = sample();
    mutate(diagram.agreement!);
    assert.throws(() => validateDiagram(diagram));
    assert.throws(() => serializeDSL(diagram));
  });

for (const [from, to, code] of [
  ['state=tentative', 'state=wrong', 'agreement.fact.state'],
  ['state=undecided', 'state=undecided value=123', 'agreement.fact.state'],
  ['perspective=process', 'perspective=other', 'agreement.step'],
  [
    'step request customer -> entry',
    'step request customer -> missing',
    'agreement.step.reference',
  ],
  ['role="利用者"', 'role="利用者" id=overwrite', 'attribute.unknown'],
  ['role="利用者"', 'role="利用者" role="API"', 'attribute.duplicate'],
] as const)
  test(`DSL の ${code} を宣言行で診断する`, () => {
    const result = parseDSL(source.replace(from, to));
    assert.equal(result.diagram, undefined);
    const line = source.slice(0, source.indexOf(from)).split('\n').length;
    assert.ok(
      result.diagnostics.some((d) => d.code === code && d.line === line && d.column > 0),
      JSON.stringify(result.diagnostics),
    );
  });

test('空の設計と既存の同名リソース種別・ID を区別する', () => {
  assert.deepEqual(agreementDiagnostics({ components: [], flows: [] }), []);
  const parsed = parseDSL('diagram "互換" { agreement agreement "既存部品"; agreement {} }');
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.diagram!.resources[0]!.type, 'agreement');
  assert.deepEqual(parsed.diagram!.agreement!.components, []);
  assert.equal(parseDSL('diagram "既存" { custom.flow flow }').diagram!.agreement, undefined);
});

test('重複・入れ子の agreement と閉じ忘れを拒否する', () => {
  for (const input of [
    'agreement {} ; agreement {}',
    'group g { agreement {} }',
    'agreement { component a "部品" role=API',
  ])
    assert.equal(parseDSL(`diagram "不正" { ${input} }`).diagram, undefined);
});

test('構文の記号・キーワードを引用文字列で代用できない', () => {
  const componentBlock = source.match(/component database[^\n]*\{/u)![0];
  for (const [from, to] of [
    ['agreement {', 'agreement "{"'],
    [componentBlock, componentBlock.slice(0, -1) + '"{"'],
    ['step request', '"step" request'],
    ['fact zone', '"fact" zone'],
    ['role="利用者"', 'role "=" "利用者"'],
    ['[customer, entry', '[customer "," entry'],
    ['\n  }\n}', '\n  "}"\n}'],
  ]) {
    const changed = source.replace(from!, to!);
    assert.notEqual(changed, source);
    assert.equal(parseDSL(changed).diagram, undefined);
  }
});

test('既存リソース・接続・ビューとの併記と再出力した位置を保持する', () => {
  const diagram = sample();
  const legacy = parseDSL(
    'diagram "既存" { custom a; custom b; a -> b; view v level=resource }',
  ).diagram!;
  Object.assign(diagram, {
    resources: legacy.resources,
    connections: legacy.connections,
    views: legacy.views,
  });
  const output = serializeDSL(diagram);
  const restored = parseDSL(output).diagram!;
  assert.deepEqual(semantic(restored), semantic(diagram));
  const step = restored.agreement!.flows[0]!.chapters[0]!.steps[0]!;
  assert.equal(
    step.location!.line,
    output.split('\n').findIndex((line) => line.includes('step request ')) + 1,
  );
  assert.equal(step.location!.column, 9);
});

test('既存チャットは合意用データを送信せず、省略や仮の確定への変更から元データを保持する', () => {
  assert.throws(() => modelDSL(source), /合意用の図はチャットでは編集できない/);
  const input = 'diagram "既存" {}';
  const draft = validateDraft({ message: '既存図の提案', dsl: input, warnings: [] });
  assert.deepEqual(
    semantic(retainSourceEvidence(draft.diagram, source).agreement),
    semantic(sample().agreement),
  );
  const edited = sample();
  edited.agreement!.components[1]!.facts[0]!.state = 'confirmed';
  const retained = retainSourceEvidence(edited, source);
  assert.equal(retained.agreement!.components[1]!.facts[0]!.state, 'tentative');
  assert.deepEqual(
    semantic(parseDSL(serializeDSL(retained)).diagram!.agreement),
    semantic(sample().agreement),
  );
});

test('不正な合意用 DSL もチャット入力・生成結果から拒否する', () => {
  for (const dsl of [
    source,
    source.slice(0, -20),
    'diagram "下書き" {\n agreement # コメント\n {\n',
    'diagram "閉じ忘れ\n agreement {\n',
  ]) {
    assert.equal(containsAgreementDeclaration(dsl), true);
    assert.throws(() => modelDSL(dsl), /DSL の編集を使ってください/);
    assert.throws(
      () => validateDraft({ message: '', dsl, warnings: [] }),
      /DSL の編集を使ってください/,
    );
  }
});

test('コメント・文字列・既存の種別や ID 内の agreement は拒否しない', () => {
  for (const dsl of [
    'diagram "agreement {" {\n # agreement {\n custom x "agreement {"\n}',
    'diagram "既存" {\n // agreement {\n vpc agreement { custom x }\n}',
    'diagram "既存" { agreement agreement "既存" }',
    'diagram "既存" { custom x description="引用 \\"agreement {\\"" }',
  ]) {
    assert.equal(containsAgreementDeclaration(dsl), false, dsl);
    assert.doesNotThrow(() => validateDraft({ message: '', dsl: modelDSL(dsl), warnings: [] }));
  }
  assert.equal(containsAgreementDeclaration('diagram "agreement {" { invalid @ }'), false);
});

test('既存 route/step の連続制約を維持する', () => {
  const result = parseDSL(
    'diagram "既存" { custom a; custom b; custom c; a -> b route=r step=1; a -> c route=r step=2 }',
  );
  assert.equal(result.diagram, undefined);
  assert.ok(result.diagnostics.some((d) => d.code === 'architecture.invalid'));
});

test('従来 DSL の引用された記号の解釈を維持する', () => {
  const result = parseDSL('"diagram" "従来" "{" custom old role "=" API tags=[a "," b] "}"');
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.diagram!.resources[0]!.attributes.role, 'API');
  assert.deepEqual(result.diagram!.resources[0]!.attributes.tags, ['a', 'b']);
});

test('リポジトリ内の合意用ファイルもモデル入力へ含めない', () => {
  for (const path of ['design.infra', 'design.INFRA'])
    assert.throws(
      () =>
        buildMessages('diagram "既存" {}', '説明', [], {
          url: 'https://github.com/example/app',
          name: 'example/app',
          ref: 'main',
          commit: 'a'.repeat(40),
          warnings: [],
          files: [{ path, content: source }],
        }),
      /合意用の図はチャットでは編集できない/,
    );
  assert.doesNotThrow(() =>
    buildMessages('diagram "既存" {}', '説明', [], {
      url: 'https://github.com/example/app',
      name: 'example/app',
      ref: 'main',
      commit: 'a'.repeat(40),
      warnings: [],
      files: [{ path: 'design.INFRA', content: 'diagram "agreement {" { custom legacy }' }],
    }),
  );
});

test('従来の引用された外側の括弧でも合意用宣言を送信しない', () => {
  for (const brace of ['"{"', '"\\u007b"']) {
    const dsl = `diagram "引用された外枠" ${brace} agreement { component api "API" role=API } }`;
    assert.ok(parseDSL(dsl).diagram?.agreement);
    assert.equal(containsAgreementDeclaration(dsl), true);
    assert.throws(() => modelDSL(dsl), /合意用の図はチャットでは編集できない/);
    assert.throws(
      () => validateDraft({ message: '', dsl, warnings: [] }),
      /合意用の図はチャットでは編集できない/,
    );
  }
});

test('通常オブジェクトで値が消える未知属性も宣言位置で拒否する', () => {
  for (const [from, to] of [
    ['role="利用者"', 'role="利用者" __proto__=unexpected'],
    ['state=tentative', 'state=tentative __proto__=unexpected'],
    ['perspective=process', 'perspective=process __proto__=unexpected'],
  ]) {
    const result = parseDSL(source.replace(from!, to!));
    assert.equal(result.diagram, undefined);
    assert.ok(
      result.diagnostics.some(
        (d) =>
          d.code === 'attribute.unknown' &&
          d.message.includes('__proto__') &&
          d.line === source.slice(0, source.indexOf(from!)).split('\n').length,
      ),
    );
  }
});

test('validate CLI の終了コードは有効入力 0、不正入力 1 を維持する', () => {
  const valid = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'src/cli.ts', 'validate', 'examples/agreement-order.infra'],
    { encoding: 'utf8' },
  );
  assert.equal(valid.status, 0, valid.stderr);
  const directory = mkdtempSync(join(tmpdir(), 'omnodi-agreement-'));
  try {
    const path = join(directory, 'invalid.infra');
    writeFileSync(path, source.replace('perspective=process', 'perspective=other'));
    const invalid = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'src/cli.ts', 'validate', path],
      { encoding: 'utf8' },
    );
    assert.equal(invalid.status, 1);
    const line = source.slice(0, source.indexOf('perspective=process')).split('\n').length;
    assert.match(invalid.stderr, new RegExp(`:${line}:\\d+ \\[agreement.step\\]`));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
