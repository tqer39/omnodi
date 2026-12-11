import { agreementDiagnostics } from './agreement.js';
import type { Agreement, AgreementFact, AgreementPerspective, AgreementStep } from './model.js';

export interface FlowInput {
  source: string;
  target: string;
  action: string;
  perspective: AgreementPerspective;
  intent: 'allow' | 'block';
  tentative: boolean;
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
          { key: 'zone', state: 'tentative', value: '検討中の区画' },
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
  const chapter = next.flows[0].chapters[0];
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
  const errors = agreementDiagnostics(next);
  if (errors.some((error) => error.code === 'agreement.chapter.limit'))
    throw new Error(
      'この観点の図は 12 部品までです。現在の図は変更していません。章を分ける画面は次の段階で追加します。',
    );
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
    data.format !== 'omnodi-agreement-1' ||
    !('agreement' in data)
  )
    throw new Error('この画面で保存した設計ファイルを選んでください。');
  const errors = agreementDiagnostics(data.agreement);
  if (errors.length) throw new Error(errors[0].message);
  const agreement = data.agreement as Agreement;
  const names = agreement.components.map((c) => c.label.trim());
  if (new Set(names).size !== names.length)
    throw new Error('同じ名前の部品が複数あります。名前を区別した設計を開いてください。');
  writeAgreementDraft(agreement);
  return agreement;
}
export function writeAgreementDraft(agreement: Agreement): string {
  const errors = agreementDiagnostics(agreement);
  if (errors.length) throw new Error(errors[0].message);
  const text = JSON.stringify({ format: 'omnodi-agreement-1', agreement }, null, 2);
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
