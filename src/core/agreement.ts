import { agreementPerspectives } from './model.js';
import type { AgreementStep, Diagnostic, SourceLocation } from './model.js';
import { agreementAttributeNames, factStates, stepIntents } from './agreement-names.js';
import { firstRepeated, type DiagnosticFix, type FixHint } from './diagnostic-fix.js';
import { agreementSourceIds, validateAgreementTrace } from './agreement-source.js';
import { unreachableAgreementSteps } from './agreement-playback.js';
import { isAgreementIconType } from './agreement-icons.js';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const id = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(value);
const attribute = (value: unknown): boolean =>
  typeof value === 'string' ||
  typeof value === 'boolean' ||
  (typeof value === 'number' && Number.isFinite(value)) ||
  (Array.isArray(value) && value.every((item) => typeof item === 'string'));
const validLocation = (value: unknown): value is SourceLocation =>
  record(value) &&
  Number.isSafeInteger(value.line) &&
  Number(value.line) > 0 &&
  Number.isSafeInteger(value.column) &&
  Number(value.column) > 0 &&
  (value.file === undefined || typeof value.file === 'string');

const emptyLabel: FixHint = {
  target: 'syntax',
  text: 'ID の後の二重引用符の中に、空でない表示名を書く。',
};
const missingBlock = (name: 'chapter' | 'step'): FixHint => ({
  text: `{ } の中に ${name} を 1 つ以上書く。`,
  syntaxOf: name,
});
function decisionHints(step: Record<string, unknown>): FixHint[] {
  const { decision, outcomes, terminal } = step;
  const repeated = Array.isArray(outcomes) ? firstRepeated(outcomes) : undefined;
  return [
    ...(text(decision) ? [] : [{ attribute: 'decision' }]),
    ...(repeated !== undefined
      ? [{ attribute: 'outcomes', item: repeated, action: 'remove' as const }]
      : Array.isArray(outcomes) && outcomes.length >= 2 && outcomes.every(text)
        ? []
        : [{ attribute: 'outcomes' }]),
    ...(terminal === true
      ? [
          {
            attribute: 'terminal',
            action: 'edit' as const,
            text: '判定で経路が続くなら terminal を消す。ここで終わるなら decision と outcomes を消す。',
          },
        ]
      : []),
  ];
}
function branchHints(
  step: Record<string, unknown>,
  preceding: Map<unknown, Record<string, unknown>>,
  outcomes: Map<unknown, Set<unknown>>,
): FixHint[] {
  const names = [...preceding.values()]
    .filter((item) => item.perspective === step.perspective && text(item.decision))
    .map((item) => item.id)
    .filter(id);
  if (!id(step.branch) || !names.includes(step.branch)) return [{ attribute: 'branch', names }];
  return [{ attribute: 'outcome', names: [...(outcomes.get(step.branch) ?? [])].filter(text) }];
}

export type AgreementFixer = (
  hint: FixHint,
  /** 直す宣言の ID か情報名と、宣言の位置。 */
  target: { name?: string; location?: unknown },
  position: SourceLocation,
) => DiagnosticFix;

/** DSL と外部 JSON で同じ検証を使い、未定値を推測で補完しない。 */
export function agreementDiagnostics(
  value: unknown,
  /** 直し方を作る処理。共有 HTML に含めないよう、DSL を読む側から受け取る。 */
  fix?: AgreementFixer,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const report = (
    owner: unknown,
    code: string,
    message: string,
    hints: FixHint[] = [],
    /** 誤りの場所とは別の宣言を直すときの、その宣言。 */
    target: unknown = owner,
  ): void => {
    const position =
      record(owner) && validLocation(owner.location) ? owner.location : { line: 1, column: 1 };
    const subject = record(owner) ? (owner.id ?? owner.key) : undefined;
    diagnostics.push({
      ...position,
      code: `agreement.${code}`,
      message: `${message}${id(subject) ? ` 対象: ${subject.slice(0, 128)}` : ''}`,
      severity: 'error',
      ...(fix ? { fixes: hints.map((hint) => fixOf(fix, hint, target, position)) } : {}),
    });
  };
  const fixOf = (
    fix: AgreementFixer,
    hint: FixHint,
    owner: unknown,
    position: SourceLocation,
  ): DiagnosticFix => {
    const row = record(owner) ? owner : {};
    const name = id(row.id) ? row.id : id(row.key) ? row.key : undefined;
    return fix(hint, { name, location: row.location }, position);
  };
  const shape = (owner: unknown, keys: string[]): owner is Record<string, unknown> => {
    if (
      !record(owner) ||
      Object.keys(owner).some((key) => ![...keys, 'location'].includes(key)) ||
      (owner.location !== undefined && !validLocation(owner.location))
    ) {
      report(owner, 'shape', '合意用データの形式・属性名・ソース位置を確認してください。');
      return false;
    }
    return true;
  };
  const ids = new Set<string>();
  const register = (owner: Record<string, unknown>): void => {
    if (!id(owner.id) || ids.has(owner.id))
      report(
        owner,
        'id',
        '合意用 ID は英字または _ で始め、合意用データ全体で一意にしてください。',
        [
          {
            target: 'id',
            text: 'ほかの宣言と重ならない ID に変え、その ID を指す所（components・step・branch など）も直す。',
          },
        ],
      );
    else ids.add(owner.id);
  };
  const facts = (owner: Record<string, unknown>): void => {
    if (!Array.isArray(owner.facts)) {
      report(owner, 'facts', '情報は facts 配列で指定してください。');
      return;
    }
    const keys = new Set<string>();
    for (const fact of owner.facts) {
      if (!shape(fact, ['key', ...agreementAttributeNames.fact])) continue;
      if (!id(fact.key) || keys.has(fact.key))
        report(fact, 'fact.key', '情報名は ID 形式で、同じ部品・ステップ内で一意にしてください。', [
          { target: 'id', text: '同じ名前の fact のどちらかを消すか、別の情報名にする。' },
        ]);
      else keys.add(fact.key);
      if (
        !(
          typeof fact.state === 'string' && (factStates as readonly string[]).includes(fact.state)
        ) ||
        (fact.state === 'undecided' ? fact.value !== undefined : !attribute(fact.value))
      )
        report(
          fact,
          'fact.state',
          '情報は tentative（仮）・confirmed（確定）なら値を指定し、undecided（未定）なら値を省略してください。',
          !(factStates as readonly unknown[]).includes(fact.state)
            ? [{ attribute: 'state' }]
            : fact.state === 'undecided'
              ? [
                  {
                    attribute: 'value',
                    action: 'edit',
                    text: '未定のままなら value を消す。値が仮で決まっているなら state=tentative にする。',
                  },
                ]
              : [
                  {
                    attribute: 'value',
                    text: '値が分かっているなら value を足す。分からなければ state=undecided にする。',
                  },
                ],
        );
    }
  };
  const endpointFixes = (
    fix: AgreementFixer,
    chapter: Record<string, unknown>,
    step: Record<string, unknown>,
    position: SourceLocation,
  ) =>
    ['source', 'target'].flatMap((attribute) => {
      const component = step[attribute];
      const members = chapter.components as string[];
      if (members.includes(component as string)) return [];
      // 宣言した部品なら、章に入れ忘れている。
      return typeof component === 'string' && componentIds.has(component)
        ? [fixOf(fix, { attribute: 'components', insert: component }, chapter, position)]
        : [
            fixOf(
              fix,
              {
                attribute,
                names: members,
                bareId: true,
              },
              step,
              position,
            ),
          ];
    });
  const componentHints = (components: unknown): FixHint[] => {
    if (!Array.isArray(components)) return [{ attribute: 'components' }];
    if (!components.length)
      return [
        {
          attribute: 'components',
          action: 'edit',
          target: 'reference',
          text: 'この章に出す部品の ID を 1 つ以上書く。',
        },
      ];
    return [...new Set(components)].flatMap((item): FixHint[] =>
      !componentIds.has(item as string)
        ? [
            {
              attribute: 'components',
              item,
              names: [...componentIds].filter((name) => !components.includes(name)),
            },
          ]
        : components.indexOf(item) !== components.lastIndexOf(item)
          ? [{ attribute: 'components', item, action: 'remove' }]
          : [],
    );
  };
  if (!shape(value, ['sources', 'components', 'flows'])) return diagnostics;
  if (!Array.isArray(value.components) || !Array.isArray(value.flows)) {
    report(value, 'shape', '合意用データには components と flows 配列が必要です。');
    return diagnostics;
  }
  const validator = { report, shape, register };
  const sourceIds = agreementSourceIds(value.sources, validator);
  const componentIds = new Set<string>();
  for (const component of value.components) {
    if (!shape(component, ['id', 'label', ...agreementAttributeNames.component, 'facts'])) continue;
    register(component);
    if (id(component.id)) componentIds.add(component.id);
    if (
      !text(component.label) ||
      !text(component.role) ||
      (component.product !== undefined && !text(component.product)) ||
      (component.code !== undefined &&
        (!Array.isArray(component.code) || !component.code.every(text)))
    )
      report(
        component,
        'component',
        '部品の表示名・役割・製品は空でない文字列、code は空でない文字列の配列にしてください。',
        [
          ...(text(component.label) ? [] : [emptyLabel]),
          ...(text(component.role) ? [] : [{ attribute: 'role' }]),
          ...(component.product === undefined || text(component.product)
            ? []
            : [{ attribute: 'product' }]),
          ...(component.code === undefined ||
          (Array.isArray(component.code) && component.code.every(text))
            ? []
            : [{ attribute: 'code' }]),
        ],
      );
    if (component.source !== undefined && component.code === undefined)
      report(
        component,
        'component.source',
        '部品の source は、code が指すリポジトリを示すため、code と一緒に指定してください。',
        [
          {
            attribute: 'source',
            action: 'edit',
            text: 'コードとの対応がなければ source を消す。あるなら code を足す。',
          },
        ],
      );
    else if (component.source !== undefined && !sourceIds.has(component.source))
      report(
        component,
        'component.source',
        '部品の source には、agreement 直下で宣言した source の ID を指定してください。',
        [{ attribute: 'source', names: [...sourceIds].map(String) }],
      );
    facts(component);
    if (
      component.product !== undefined &&
      Array.isArray(component.facts) &&
      component.facts.some((fact) => record(fact) && fact.key === 'product')
    )
      report(
        component,
        'component.product',
        '決定した product と fact product は同時に指定できません。',
        [
          {
            attribute: 'product',
            action: 'edit',
            text: '製品が候補なら product を消す。決まったなら fact product を消す。',
          },
        ],
      );
    // 仮の製品にアイコンを付けると、決まった製品に見えてしまう。
    if (component.icon !== undefined && !isAgreementIconType(component.icon))
      report(
        component,
        'icon',
        'icon には同梱した AWS サービスのアイコン名（例: aws.lambda）を指定してください。',
        [{ attribute: 'icon' }],
      );
    else if (component.icon !== undefined && component.product === undefined)
      report(component, 'icon', 'icon は製品を決めた部品（product を指定）にだけ付けられます。', [
        {
          attribute: 'icon',
          action: 'edit',
          text: '製品が決まっていなければ icon を消す。決まっているなら product を足す。',
        },
      ]);
  }
  for (const flow of value.flows) {
    if (!shape(flow, ['id', 'label', 'chapters'])) continue;
    register(flow);
    if (!text(flow.label) || !Array.isArray(flow.chapters) || !flow.chapters.length) {
      report(flow, 'flow', '流れには表示名と 1 つ以上の章を指定してください。', [
        ...(text(flow.label) ? [] : [emptyLabel]),
        ...(Array.isArray(flow.chapters) && flow.chapters.length ? [] : [missingBlock('chapter')]),
      ]);
      continue;
    }
    for (const chapter of flow.chapters) {
      if (!shape(chapter, ['id', 'label', ...agreementAttributeNames.chapter, 'steps'])) continue;
      register(chapter);
      if (
        !text(chapter.label) ||
        !Array.isArray(chapter.components) ||
        !chapter.components.length ||
        !chapter.components.every((ref) => typeof ref === 'string' && componentIds.has(ref)) ||
        new Set(chapter.components).size !== chapter.components.length
      ) {
        report(
          chapter,
          'chapter.components',
          '章には表示名と、宣言済み部品の重複しない ID 配列を指定してください。',
          [...(text(chapter.label) ? [] : [emptyLabel]), ...componentHints(chapter.components)],
        );
        continue;
      }
      if (!Array.isArray(chapter.steps) || !chapter.steps.length) {
        report(chapter, 'chapter.steps', '章には 1 つ以上のステップを指定してください。', [
          missingBlock('step'),
        ]);
        continue;
      }
      const used = new Set<unknown>();
      const validationStart = diagnostics.length;
      const byPerspective = new Map<unknown, Set<unknown>>();
      let canCount = true;
      for (const step of chapter.steps) {
        if (
          !shape(step, [
            'id',
            'source',
            'target',
            ...agreementAttributeNames.step,
            'trace',
            'facts',
          ])
        ) {
          canCount = false;
          continue;
        }
        register(step);
        const endpointsValid =
          chapter.components.includes(step.source) && chapter.components.includes(step.target);
        const perspectiveValid = (agreementPerspectives as readonly unknown[]).includes(
          step.perspective,
        );
        if (endpointsValid && perspectiveValid) {
          used.add(step.source);
          used.add(step.target);
          const participants = byPerspective.get(step.perspective) ?? new Set<unknown>();
          participants.add(step.source);
          participants.add(step.target);
          byPerspective.set(step.perspective, participants);
        } else canCount = false;
        if (!endpointsValid) {
          report(
            step,
            'step.reference',
            'ステップの送り手と受け手は、その章の components に含めてください。',
          );
          if (fix)
            diagnostics.at(-1)!.fixes = endpointFixes(fix, chapter, step, diagnostics.at(-1)!);
        }
        if (
          !perspectiveValid ||
          !text(step.action) ||
          !text(step.description) ||
          !(
            typeof step.intent === 'string' &&
            (stepIntents as readonly string[]).includes(step.intent)
          )
        )
          report(
            step,
            'step',
            'ステップには観点、空でない動作と 1 文の説明、通信の意図 allow または block を指定してください。',
            [
              ...(perspectiveValid ? [] : [{ attribute: 'perspective' }]),
              ...(text(step.action) ? [] : [{ attribute: 'action' }]),
              ...(text(step.description) ? [] : [{ attribute: 'description' }]),
              ...((stepIntents as readonly unknown[]).includes(step.intent)
                ? []
                : [{ attribute: 'intent' }]),
            ],
          );
        if (step.simpleDescription !== undefined && !text(step.simpleDescription))
          report(step, 'step', 'simpleDescription は空でない文字列で指定してください。', [
            { attribute: 'simpleDescription' },
          ]);
        facts(step);
        validateAgreementTrace(step, sourceIds, validator);
      }
      const preceding = new Map<unknown, Record<string, unknown>>();
      const outcomesByDecision = new Map<unknown, Set<unknown>>();
      const referencedOutcomes = new Map<unknown, Set<unknown>>();
      const invalidDecisions = new Set<unknown>();
      const terminatedPerspectives = new Set<unknown>();
      for (const step of chapter.steps) {
        if (!record(step)) continue;
        const decision = step.decision !== undefined || step.outcomes !== undefined;
        if (
          decision &&
          (!text(step.decision) ||
            !Array.isArray(step.outcomes) ||
            step.outcomes.length < 2 ||
            !step.outcomes.every(text) ||
            new Set(step.outcomes).size !== step.outcomes.length ||
            step.terminal === true)
        ) {
          invalidDecisions.add(step.id);
          report(
            step,
            'decision',
            '判定には空でない decision と、重複のない 2 つ以上の outcomes を指定し、terminal=true は付けないでください。',
            decisionHints(step),
          );
        }
        if (Array.isArray(step.outcomes)) outcomesByDecision.set(step.id, new Set(step.outcomes));
        if (step.terminal !== undefined && typeof step.terminal !== 'boolean')
          report(step, 'terminal', 'terminal は true または false で指定してください。', [
            { attribute: 'terminal' },
          ]);
        if (step.branch !== undefined || step.outcome !== undefined) {
          const parent = preceding.get(step.branch);
          if (
            !parent ||
            parent.perspective !== step.perspective ||
            !text(parent.decision) ||
            !outcomesByDecision.get(step.branch)?.has(step.outcome)
          )
            report(
              step,
              'branch',
              'branch は同じ章・観点で先に書いた判定 ID、outcome はその outcomes のいずれかを指定してください。',
              branchHints(step, preceding, outcomesByDecision),
            );
          if (step.branch !== undefined && terminatedPerspectives.has(step.perspective))
            report(
              step,
              'branch.unreachable',
              '同じ章・観点の共通の終了ステップより後には、分岐のステップを置けません。',
              [{ text: 'このステップを、branch のない terminal=true のステップより前に移す。' }],
            );
          const referenced = referencedOutcomes.get(step.branch) ?? new Set<unknown>();
          referenced.add(step.outcome);
          referencedOutcomes.set(step.branch, referenced);
        }
        if (step.terminal === true && step.branch === undefined)
          terminatedPerspectives.add(step.perspective);
        preceding.set(step.id, step);
      }
      for (const step of chapter.steps) {
        if (!record(step) || !text(step.decision) || invalidDecisions.has(step.id)) continue;
        // 読み込んだ JSON では、ID が文字列でないことがある。
        const branch = id(step.id) ? step.id : 'この判定の ID';
        for (const outcome of outcomesByDecision.get(step.id) ?? [])
          if (!referencedOutcomes.get(step.id)?.has(outcome))
            report(
              step,
              'decision.empty',
              '判定のすべての結果に、branch と outcome を持つステップを 1 つ以上指定してください。',
              [
                {
                  text: `この判定より後に、branch=${branch} outcome=${JSON.stringify(outcome)} を書いた step を足す。`,
                  example: `branch=${branch} outcome=${JSON.stringify(outcome)}`,
                },
              ],
            );
      }
      if (diagnostics.length === validationStart)
        for (const perspective of agreementPerspectives)
          for (const step of unreachableAgreementSteps(
            (chapter.steps as AgreementStep[]).filter((step) => step.perspective === perspective),
          ))
            report(
              step,
              'step.unreachable',
              'このステップに到達する経路がありません。終了ステップの位置か分岐を見直してください。',
              [
                {
                  text: 'このステップを終了のステップより前に移すか、経路を終えない step の terminal=true を消す。',
                },
              ],
            );
      if (!canCount) continue;
      // ステップに現れない部品だけを共通表示とし、観点固有の部品は合算しない。
      const common = chapter.components.filter((component) => !used.has(component));
      for (const perspective of agreementPerspectives) {
        const participants = byPerspective.get(perspective);
        if (!participants) continue;
        const count = participants.size + common.length;
        if (count > 12)
          report(
            chapter,
            'chapter.limit',
            `観点 ${perspective} の図は 12 部品までです（${count} 部品）。章を分けてください。`,
            [
              {
                attribute: 'components',
                action: 'edit',
                target: 'declaration',
                text: 'step を 2 つの章に分け、それぞれの components に使う部品だけを書く。',
              },
            ],
          );
      }
    }
  }
  return diagnostics;
}
