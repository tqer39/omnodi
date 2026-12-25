/**
 * 合意用の宣言の、属性の名前と決まった値。共有 HTML に入る検証が読むので、説明や例は置かない。
 * 名前が attribute-schema の表とずれると、型検査で落ちる。
 */
export const factStates = ['tentative', 'confirmed', 'undecided'] as const;
export const stepIntents = ['allow', 'block'] as const;
export const sourceVisibilities = ['public', 'private'] as const;
export const traceStates = ['confirmed', 'tentative', 'unavailable'] as const;
export const traceItemStates = ['confirmed', 'tentative'] as const;
export const traceItemKinds = ['call', 'check', 'result'] as const;

export const agreementAttributeNames = {
  source: ['repository', 'commit', 'visibility'],
  component: ['role', 'product', 'icon', 'code', 'source'],
  flow: [],
  chapter: ['components'],
  step: [
    'perspective',
    'action',
    'description',
    'simpleDescription',
    'intent',
    'decision',
    'outcomes',
    'branch',
    'outcome',
    'terminal',
  ],
  fact: ['state', 'value'],
  trace: ['source', 'state', 'endpoint', 'reason'],
  call: ['function', 'file', 'lines', 'digest', 'description', 'state', 'reason'],
  check: [
    'function',
    'file',
    'lines',
    'digest',
    'description',
    'state',
    'reason',
    'outcome',
    'response',
  ],
  result: ['description', 'outcome', 'state', 'reason'],
} as const;
export type AgreementStatement = keyof typeof agreementAttributeNames;
