import { agreementDiagnostics } from './agreement.js';
import type { Agreement, AgreementFact, AgreementPerspective, AgreementStep } from './model.js';

export interface FlowInput {
  source: string;
  target: string;
  action: string;
  perspective: AgreementPerspective;
  intent: 'allow' | 'block';
  tentative: boolean;
  placement?: PlacementMethod;
}
export const emptyAgreement = (): Agreement => ({ components: [], flows: [] });
export const agreementDraftMaxBytes = 2_000_000;
const undecided = (key: string): AgreementFact => ({ key, state: 'undecided' });

/** 同名の役割を再利用する。名前から区画・権限・通信方式を推測しない。 */
export function addAgreementStep(agreement: Agreement, input: FlowInput): Agreement {
  const next = structuredClone(agreement);
  const sourceName = input.source.trim(),
    targetName = input.target.trim(),
    action = input.action.trim();
  if (!sourceName || !targetName || !action)
    throw new Error('誰が・誰に・何をするを入力してください。');
  const ids = new Set([
    ...(next.sources ?? []).map((s) => s.id),
    ...next.components.map((c) => c.id),
    ...next.flows.flatMap((f) => [
      f.id,
      ...f.chapters.flatMap((c) => [c.id, ...c.steps.map((s) => s.id)]),
    ]),
  ]);
  const fresh = (prefix: string) => {
    let i = 1;
    while (ids.has(`${prefix}${i}`)) i++;
    const id = `${prefix}${i}`;
    ids.add(id);
    return id;
  };
  const component = (label: string) => {
    const matches = next.components.filter((c) => c.label.trim() === label);
    if (matches.length > 1)
      throw new Error('同じ名前の部品が複数あります。名前を区別した設計を開いてください。');
    let item = matches[0];
    if (!item) {
      item = {
        id: fresh('component'),
        label,
        role: label,
        facts: [
          input.placement === 'manual'
            ? undecided('zone')
            : { key: 'zone', state: 'tentative', value: '検討中の区画' },
          ...['cidr', 'product', 'trustLevel', 'zoneReason', 'redundancy'].map(undecided),
        ],
      };
      next.components.push(item);
    }
    return item.id;
  };
  const source = component(sourceName),
    target = component(targetName);
  if (!next.flows.length)
    next.flows.push({
      id: fresh('flow'),
      label: '書いた流れ',
      chapters: [{ id: fresh('chapter'), label: '最初の章', components: [], steps: [] }],
    });
  let chapter = next.flows[0].chapters.at(-1)!;
  const previous = structuredClone(chapter);
  chapter.components = [...new Set([...chapter.components, source, target])];
  const step: AgreementStep = {
    id: fresh('step'),
    source,
    target,
    action,
    perspective: input.perspective,
    intent: input.intent,
    description: `${sourceName}が${targetName}に「${action}」。`,
    facts: [
      {
        key: 'flowStatus',
        state: input.tentative ? 'tentative' : 'confirmed',
        value: '記述した流れ',
      },
      ...[
        'protocol',
        'port',
        'authMethod',
        'tokenType',
        'permission',
        'permissionScope',
        'encryption',
      ].map(undecided),
      ...(input.perspective === 'authentication' ? [undecided('authenticationKind')] : []),
    ],
  };
  chapter.steps.push(step);
  let errors = agreementDiagnostics(next);
  const unreachable = errors.find(
    (error) =>
      error.code === 'agreement.step.unreachable' || error.code === 'agreement.branch.unreachable',
  );
  if (unreachable) throw new Error(unreachable.message);
  if (errors.some((error) => error.code === 'agreement.chapter.limit')) {
    // 最後の一歩を次章に送り、既存の章と部品 ID を保つ。
    Object.assign(chapter, previous);
    chapter = {
      id: fresh('chapter'),
      label: `第 ${next.flows[0].chapters.length + 1} 章`,
      components: [...new Set([source, target])],
      steps: [step],
    };
    next.flows[0].chapters.push(chapter);
    errors = agreementDiagnostics(next);
  }
  if (errors.length) throw new Error(errors[0].message);
  return next;
}

export function readAgreementDraft(text: string): Agreement {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('設計ファイルの JSON が壊れています。保存したファイルを選び直してください。');
  }
  if (
    !data ||
    typeof data !== 'object' ||
    !('format' in data) ||
    (data.format !== 'omnodi-agreement-1' && data.format !== 'omnodi-agreement-2') ||
    !('agreement' in data)
  )
    throw new Error('この画面で保存した設計ファイルを選んでください。');
  if (data.format === 'omnodi-agreement-2') readEditorOptions(data);
  const errors = agreementDiagnostics(data.agreement);
  if (errors.length) throw new Error(errors[0].message);
  const agreement = data.agreement as Agreement;
  const names = agreement.components.map((c) => c.label.trim());
  if (new Set(names).size !== names.length)
    throw new Error('同じ名前の部品が複数あります。名前を区別した設計を開いてください。');
  writeAgreementDraft(
    agreement,
    data.format === 'omnodi-agreement-2' ? readEditorOptions(data) : undefined,
  );
  return agreement;
}
export function writeAgreementDraft(agreement: Agreement, options?: EditorOptions): string {
  if (options) {
    options = readEditorOptions({ options });
    // 既定の選択は第1版でも表せる。上限近くの旧ファイルにも設定分の余白を求めない。
    if (options.method === 'flow' && options.placement === 'tentative') options = undefined;
  }
  const errors = agreementDiagnostics(agreement);
  if (errors.length) throw new Error(errors[0].message);
  const text = JSON.stringify(
    options
      ? { format: 'omnodi-agreement-2', agreement, options: readEditorOptions({ options }) }
      : { format: 'omnodi-agreement-1', agreement },
    null,
    2,
  );
  if (new TextEncoder().encode(text).byteLength > agreementDraftMaxBytes)
    throw new Error('設計ファイルは 2 MB 以下にしてください。');
  return text;
}

export function remainingAgreementFacts(agreement: Agreement): {
  tentative: number;
  undecided: number;
} {
  const facts = [
    ...agreement.components.flatMap((c) => c.facts),
    ...agreement.flows.flatMap((f) => f.chapters.flatMap((c) => c.steps.flatMap((s) => s.facts))),
  ];
  return {
    tentative: facts.filter((f) => f.state === 'tentative').length,
    undecided: facts.filter((f) => f.state === 'undecided').length,
  };
}

export type DesignMethod = 'flow' | 'components' | 'questions';
export type PlacementMethod = 'tentative' | 'manual';
export interface EditorOptions {
  method: DesignMethod;
  placement: PlacementMethod;
}
export const defaultEditorOptions = (): EditorOptions => ({
  method: 'flow',
  placement: 'tentative',
});
function readEditorOptions(data: unknown): EditorOptions {
  const options = (data as { options?: EditorOptions }).options;
  if (
    !options ||
    !['flow', 'components', 'questions'].includes(options.method) ||
    !['tentative', 'manual'].includes(options.placement)
  )
    throw new Error('設計方法と未定の扱いを確認してください。');
  return { method: options.method, placement: options.placement };
}
export function readAgreementSession(text: string): {
  agreement: Agreement;
  options: EditorOptions;
} {
  const agreement = readAgreementDraft(text);
  const data = JSON.parse(text);
  return {
    agreement,
    options:
      data.format === 'omnodi-agreement-2' ? readEditorOptions(data) : defaultEditorOptions(),
  };
}

/** 履歴は設計と方法を一緒に保持し、切替・読み込みも一度で取り消せる。 */
export class AgreementHistory<T> {
  private entries: T[] = [];
  get length(): number {
    return this.entries.length;
  }
  push(value: T): void {
    this.entries.push(structuredClone(value));
  }
  pop(): T | undefined {
    return this.entries.pop();
  }
}

/** 接続前の部品も同じモデルへ保存する。章へは接続した時点で参加する。 */
export function placeAgreementComponent(
  agreement: Agreement,
  label: string,
  role: string,
  placement: PlacementMethod,
): Agreement {
  label = label.trim();
  role = role.trim();
  if (!label || !role) throw new Error('部品名と役割を入力してください。');
  if (agreement.components.some((c) => c.label.trim() === label))
    throw new Error('同じ名前の部品はすでにあります。');
  const next = structuredClone(agreement);
  const ids = new Set([
    ...(next.sources ?? []).map((s) => s.id),
    ...next.components.map((c) => c.id),
    ...next.flows.flatMap((f) => [
      f.id,
      ...f.chapters.flatMap((c) => [c.id, ...c.steps.map((s) => s.id)]),
    ]),
  ]);
  let i = 1;
  while (ids.has(`component${i}`)) i++;
  next.components.push({
    id: `component${i}`,
    label,
    role,
    facts: [
      placement === 'manual'
        ? undecided('zone')
        : { key: 'zone', state: 'tentative', value: '検討中の区画' },
      ...['cidr', 'product', 'trustLevel', 'zoneReason', 'redundancy'].map(undecided),
    ],
  });
  return next;
}
export interface AgreementAnswers {
  source: string;
  service: string;
  storage: boolean;
  authentication: boolean;
}
/** 既存の製品別ひな形は具体値を含むため、合意用は役割と回答だけで組み立てる。 */
export function agreementFromAnswers(
  agreement: Agreement,
  answers: AgreementAnswers,
  placement: PlacementMethod,
): Agreement {
  let next = agreement;
  const add = (
    source: string,
    target: string,
    action: string,
    perspective: AgreementPerspective = 'process',
  ) => {
    next = addAgreementStep(next, {
      source,
      target,
      action,
      perspective,
      tentative: true,
      intent: 'allow',
      placement,
    });
  };
  add(answers.source, answers.service, '処理を依頼する');
  if (answers.storage) add(answers.service, 'データベース', '記録を保存する');
  if (answers.authentication)
    add(answers.source, answers.service, '本人確認を求める', 'authentication');
  return next;
}
