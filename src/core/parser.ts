import { validateArchitecture } from './architecture.js';
import { agreementDiagnostics } from './agreement.js';
import {
  agreementStatements,
  connectionAttributes,
  customAttributePrefix,
  diagramAttributes,
  knownResourceTypes,
  resourceAttributes,
  sourceKinds,
  subnetTypes,
  traceItemKinds,
  viewAttributes,
  type AgreementStatement,
  type AttributeSpec,
  type AttributeSpecs,
} from './attribute-schema.js';
import { iconTypes } from '../assets/icon-types.js';
import { traceItemNames } from './agreement-source.js';
import {
  fixFrom,
  isSecretAttribute,
  keywordFix,
  RuleError,
  similarNames,
  similarTypes,
  unknownAttributeFix,
  type DeclarationPlace,
  type DiagnosticFix,
  type FixHint,
  type ValuePlace,
} from './diagnostic-fix.js';
import { resourceContent } from './content.js';
import { validateConfiguration } from './configuration.js';
import { validateComputeAttributes } from './resource-metadata.js';
import {
  boundaryTypes,
  isBoundary,
  isTelemetrySignals,
  edgeKinds as supportedEdgeKinds,
} from './model.js';
import type {
  Attribute,
  Agreement,
  Attributes,
  Connection,
  Diagnostic,
  Diagram,
  EdgeKind,
  ParseResult,
  Resource,
  SourceLocation,
  View,
} from './model.js';

interface Token extends SourceLocation {
  value: string;
  kind: 'word' | 'string' | 'symbol' | 'newline' | 'eof';
}
const edgeKinds: ReadonlySet<string> = new Set(supportedEdgeKinds);
const attributeSpecs: Record<'resource' | 'edge' | 'view' | 'diagram', AttributeSpecs> = {
  resource: resourceAttributes,
  edge: connectionAttributes,
  view: viewAttributes,
  diagram: diagramAttributes,
};
const matchesType = (spec: AttributeSpec | undefined, value: Attribute): boolean =>
  spec?.type === 'string[]' ? Array.isArray(value) : typeof value === (spec?.type ?? 'string');
const oneOf = (spec: AttributeSpec | undefined, value: Attribute): boolean =>
  typeof value === 'string' && !!spec?.values?.includes(value);
/** 全角の記号など、よくある書き間違い。 */
const typedInstead: Record<string, string> = {
  '→': '->',
  '＝': '=',
  '｛': '{',
  '｝': '}',
  '［': '[',
  '］': ']',
  '、': ',',
  '，': ',',
  '“': '"',
  '”': '"',
  "'": '"',
  '　': ' ',
};
class ParseFailure extends Error {}

/** 未反映の下書きでも判定し、コメント・表示文字列・既存の同名 ID は除外する。 */
export function containsAgreementDeclaration(source: string): boolean {
  let offset = 0,
    statementStart = true,
    candidate = false;
  while (offset < source.length) {
    const char = source[offset]!;
    if (/\s/.test(char) || char === ';') {
      if (char === '\n' || char === ';') statementStart = true;
      offset++;
      continue;
    }
    if (char === '#' || source.slice(offset, offset + 2) === '//') {
      while (offset < source.length && source[offset] !== '\n') offset++;
      continue;
    }
    if (char === '"') {
      const start = offset;
      offset++;
      let endedLine = false;
      while (offset < source.length) {
        const next = source[offset++]!;
        if (next === '\\') offset++;
        else if (next === '"') break;
        else if (next === '\n') {
          endedLine = true;
          break;
        }
      }
      let quotedBoundary = false;
      try {
        quotedBoundary = ['{', '}'].includes(JSON.parse(source.slice(start, offset)) as string);
      } catch {
        /* 未終端の下書きは次の行から判定を続ける。 */
      }
      candidate = false;
      statementStart = endedLine || quotedBoundary;
      continue;
    }
    if (char === '{' && candidate) return true;
    const word = /^[A-Za-z0-9_.:/@+-]+/.exec(source.slice(offset));
    if (word) {
      candidate = statementStart && word[0] === 'agreement';
      statementStart = false;
      offset += word[0].length;
    } else {
      candidate = false;
      statementStart = char === '{' || char === '}';
      offset++;
    }
  }
  return false;
}

export interface ParseLimits {
  maxResources?: number;
  maxConnections?: number;
  maxViews?: number;
  allowAgreement?: boolean;
  /** 渡すと、部品の属性を書いた位置を入れる。図のデータには残さない。 */
  places?: Map<Resource, DeclarationPlace>;
}
export function parseDSL(source: string, limits: ParseLimits = {}): ParseResult {
  const diagnostics: Diagnostic[] = [];
  const tokens: Token[] = [];
  let offset = 0,
    line = 1,
    column = 1;
  const advance = (): string => {
    const c = source[offset++]!;
    if (c === '\n') {
      line++;
      column = 1;
    } else column++;
    return c;
  };
  const report = (
    token: SourceLocation,
    code: string,
    message: string,
    fixes: DiagnosticFix[],
  ): void => {
    diagnostics.push({ ...token, code, message, severity: 'error', fixes });
  };
  // 図のデータに入る token には足さず、直し方を作るときだけ使う。
  const spans = new WeakMap<object, [number, number]>();
  const push = (token: Token, start: number): void => {
    spans.set(token, [start, offset]);
    tokens.push(token);
  };
  const positionOf = ({ line, column }: SourceLocation): SourceLocation => ({ line, column });
  const rawOf = (first: Token, last = first): string =>
    source.slice(spans.get(first)?.[0] ?? 0, spans.get(last)?.[1] ?? 0);
  const written = (token: Token) => ({
    value: token.value,
    at: positionOf(token),
    raw: rawOf(token),
  });
  const syntaxFix = (
    token: SourceLocation,
    text: string,
    rest: Partial<DiagnosticFix> = {},
  ): DiagnosticFix => ({
    action: 'edit',
    target: 'syntax',
    location: positionOf(token),
    ...rest,
    text,
  });
  const addFix = (token: SourceLocation, to: string, text = `${to} を足す。`): DiagnosticFix =>
    syntaxFix(token, text, { action: 'add', to });
  while (offset < source.length) {
    const c = source[offset]!;
    if (c === ' ' || c === '\t' || c === '\r') {
      advance();
      continue;
    }
    if (c === '#' || source.slice(offset, offset + 2) === '//') {
      while (offset < source.length && source[offset] !== '\n') advance();
      continue;
    }
    const start = { line, column };
    const begin = offset;
    if (c === '\n' || c === ';') {
      advance();
      push({ ...start, value: '\n', kind: 'newline' }, begin);
      continue;
    }
    if (c === '"') {
      advance();
      let terminated = false;
      while (offset < source.length) {
        const next = advance();
        if (next === '\\') {
          if (offset < source.length) advance();
        } else if (next === '"') {
          terminated = true;
          break;
        } else if (next === '\n') break;
      }
      if (!terminated) {
        report(start, 'syntax.string', '文字列を同じ行の二重引用符で閉じてください。', [
          syntaxFix(start, '同じ行の、文字列の終わりに " を足す。改行は \\n と書く。'),
        ]);
        break;
      }
      try {
        push(
          { ...start, value: JSON.parse(source.slice(begin, offset)) as string, kind: 'string' },
          begin,
        );
      } catch {
        report(start, 'syntax.escape', '文字列のエスケープは JSON の規則に従ってください。', [
          syntaxFix(start, '文字としての \\ は \\\\ と書く。'),
        ]);
      }
      continue;
    }
    if (source.slice(offset, offset + 2) === '->') {
      advance();
      advance();
      push({ ...start, value: '->', kind: 'symbol' }, begin);
      continue;
    }
    if ('{}[]=,'.includes(c)) {
      advance();
      push({ ...start, value: c, kind: 'symbol' }, begin);
      continue;
    }
    const match = /^[A-Za-z0-9_.:/@+-]+/.exec(source.slice(offset));
    if (match) {
      for (let n = 0; n < match[0].length; n++) advance();
      push({ ...start, value: match[0], kind: 'word' }, begin);
      continue;
    }
    const instead = Object.hasOwn(typedInstead, c) ? typedInstead[c] : undefined;
    report(start, 'syntax.character', `使用できない文字 ${JSON.stringify(c)} です。`, [
      instead === undefined
        ? syntaxFix(start, '表示する文なら、全体を二重引用符で囲む。')
        : syntaxFix(
            start,
            instead === ' ' ? '全角の空白を半角にする。' : `${c} を ${instead} に変える。`,
            { action: 'replace', from: c, to: instead },
          ),
    ]);
    advance();
  }
  push({ line, column, value: '', kind: 'eof' }, offset);
  let cursor = 0;
  const peek = (): Token => tokens[cursor]!;
  const take = (): Token => tokens[cursor++]!;
  const fail = (
    token: Token,
    message: string,
    fixes: DiagnosticFix[],
    code = 'syntax.expected',
  ): never => {
    report(token, code, message, fixes);
    throw new ParseFailure(message);
  };
  let agreementSyntax = false;
  const expectedFix = (token: Token, value: string, kind: Token['kind']): DiagnosticFix => {
    if (kind === 'symbol') return addFix(token, value, `ここに ${value} を足す。`);
    return token.kind === 'word' || token.kind === 'string'
      ? keywordFix(written(token), [value])
      : addFix(token, value, `ここに ${value} の宣言を書く。`);
  };
  const expect = (value: string): Token => {
    const token = take();
    const kind = /^[A-Za-z]/.test(value) ? 'word' : 'symbol';
    if (token.value !== value || (agreementSyntax && token.kind !== kind))
      fail(token, `${value} が必要です。`, [expectedFix(token, value, kind)]);
    return token;
  };
  const validName = /^[A-Za-z_][A-Za-z0-9_.:-]*$/;
  const word = (purpose: string, fixes?: () => DiagnosticFix[]): Token => {
    const token = take();
    if (token.kind !== 'word' || !validName.test(token.value))
      fail(
        token,
        `${purpose} は英字または _ で始まる ID にしてください。`,
        fixes?.() ?? [
          token.kind === 'string' && validName.test(token.value)
            ? syntaxFix(token, `${purpose}の引用符を外す。`, {
                action: 'replace',
                target: 'id',
                from: rawOf(token),
                to: token.value,
              })
            : syntaxFix(token, `${purpose}を、英字か _ で始まる英数字と _ . : - だけで書く。`, {
                target: 'id',
              }),
        ],
      );
    return token;
  };
  /** 表示名とタイトル。 */
  const quoted = (message: string): string => {
    const token = take();
    if (token.kind !== 'string') {
      const named = token.kind === 'word' && peek().value !== '=';
      fail(token, message, [
        named
          ? syntaxFix(token, '二重引用符で囲む。', {
              action: 'replace',
              from: rawOf(token),
              to: JSON.stringify(token.value),
            })
          : syntaxFix(token, 'この前に、二重引用符で囲んだ表示名を足す。', {
              example: '"表示名"',
            }),
      ]);
    }
    return token.value;
  };
  const skipLines = (): void => {
    while (peek().kind === 'newline') take();
  };
  const locations = new Map<string, Token>();
  let valueTokens: Token[] = [];
  const value = (): Attribute => {
    const token = take();
    valueTokens = [token];
    if (token.kind === 'string') return token.value;
    if (token.value === '[') {
      const result: string[] = [];
      skipLines();
      const closing = (): boolean =>
        peek().value === ']' && (!agreementSyntax || peek().kind === 'symbol');
      while (!closing()) {
        const item = take();
        if (item.kind !== 'word' && item.kind !== 'string')
          fail(item, '配列には ID または文字列を指定してください。', [
            item.value === ',' || item.value === '['
              ? syntaxFix(item, `余分な ${item.value} を消す。`, { action: 'remove' })
              : addFix(item, ']', '配列を ] で閉じる。'),
          ]);
        result.push(item.value);
        valueTokens.push(item);
        skipLines();
        if (closing()) break;
        expect(',');
        skipLines();
      }
      expect(']');
      return result;
    }
    if (token.kind !== 'word')
      fail(token, '属性値には文字列、数値、boolean、配列を指定してください。', [
        syntaxFix(token, '= の後に値を書く。空白や記号を含む文は二重引用符で囲む。'),
      ]);
    if (token.value === 'true' || token.value === 'false') return token.value === 'true';
    if (/^-?(?:\d+(?:\.\d+)?)(?:[eE][+-]?\d+)?$/.test(token.value)) {
      const n = Number(token.value);
      if (!Number.isFinite(n))
        fail(token, '数値は有限値にしてください。', [syntaxFix(token, '桁の少ない数値に直す。')]);
      return n;
    }
    return token.value;
  };
  /** 直前に読んだ値の位置。 */
  const valuePlace = (value: Attribute): ValuePlace => ({
    value,
    at: positionOf(valueTokens[0]!),
    raw: rawOf(valueTokens[0]!, tokens[cursor - 1]),
    items: Array.isArray(value) ? valueTokens.slice(1).map(written) : [],
  });
  const attrs = (
    at: Token,
    /** この宣言で使える属性。 */
    names: readonly string[],
  ): {
    attributes: Attributes;
    positions: Map<string, Token>;
    references: Map<string, Token[]>;
    place: DeclarationPlace;
  } => {
    const attributes: Attributes = {},
      positions = new Map<string, Token>(),
      refs = new Map<string, Token[]>();
    const place: DeclarationPlace = { at: positionOf(at), keys: new Map(), values: new Map() };
    while (peek().kind === 'word') {
      const key = word('属性名');
      expect('=');
      if (Object.hasOwn(attributes, key.value))
        report(key, 'attribute.duplicate', `属性 ${key.value} が重複しています。`, [
          {
            // 値が違えば、どちらを残すかは決められない。
            action: 'edit',
            target: 'attribute',
            attribute: key.value,
            location: positionOf(key),
            text: isSecretAttribute(key.value, names)
              ? `${positions.get(key.value)!.line} 行目にも ${key.value} がある。秘密を表す名前なので、値を残さず両方とも消す。`
              : `${positions.get(key.value)!.line} 行目にも ${key.value} がある。どちらかを消す。`,
          },
        ]);
      positions.set(key.value, key);
      place.keys.set(key.value, positionOf(key));
      attributes[key.value] = value();
      refs.set(key.value, valueTokens.slice(1));
      place.values.set(key.value, valuePlace(attributes[key.value]!));
    }
    return { attributes, positions, references: refs, place };
  };
  const validateAttrs = (
    attributes: Attributes,
    positions: Map<string, Token>,
    context: keyof typeof attributeSpecs,
    place: DeclarationPlace,
    owner?: string,
    type?: string,
  ): void => {
    const specs = attributeSpecs[context];
    // ほかの種別にしか書けない属性は、候補にしない。
    const usable = (): AttributeSpecs =>
      Object.fromEntries(
        Object.entries(specs).filter(
          ([, { onlyTypes }]) => !onlyTypes || (type !== undefined && onlyTypes.includes(type)),
        ),
      );
    for (const [key, val] of Object.entries(attributes)) {
      const token = positions.get(key)!;
      const spec = Object.hasOwn(specs, key) ? specs[key] : undefined;
      const supported =
        spec !== undefined || (context === 'resource' && key.startsWith(customAttributePrefix));
      let valid: boolean;
      if (context === 'diagram') valid = val === 1;
      else if (context === 'view')
        valid =
          key === 'label'
            ? typeof val === 'string' && val.trim().length > 0
            : spec?.type === 'string[]'
              ? Array.isArray(val) && (key !== 'kinds' || val.every((item) => edgeKinds.has(item)))
              : oneOf(spec, val);
      else if (context === 'edge')
        valid =
          key === 'step'
            ? typeof val === 'number' && Number.isSafeInteger(val) && val > 0
            : key === 'kind'
              ? oneOf(spec, val)
              : key === 'signals'
                ? isTelemetrySignals(val)
                : key === 'port'
                  ? typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 65535
                  : matchesType(spec, val);
      else valid = key === 'sourceKind' ? oneOf(spec, val) : matchesType(spec, val);
      if (!supported)
        report(
          token,
          'attribute.unknown',
          isSecretAttribute(
            key,
            Object.keys(usable()).filter((name) => !place.keys.has(name)),
            Object.keys(usable()),
          )
            ? `未知の属性 ${key} です。秘密を表す名前なので、値を残さず消してください。`
            : `未知の属性 ${key} です。拡張テキスト属性には meta. 接頭辞を使用してください。`,
          [
            unknownAttributeFix(key, {
              owner,
              specs: usable(),
              place,
              ...(context === 'resource' ? { custom: customAttributePrefix } : {}),
            }),
          ],
        );
      else if (!valid) {
        // 配列では、使えない要素だけを直す。
        const wrong =
          spec?.values && Array.isArray(val)
            ? [...new Set(val.filter((item) => !spec.values!.includes(item)))]
            : [];
        const hints: FixHint[] = wrong.length
          ? wrong.map((item) => ({ attribute: key, item }))
          : [
              context === 'diagram' && val === '1'
                ? { attribute: key, to: '1' }
                : { attribute: key },
            ];
        report(
          token,
          'attribute.type',
          context === 'diagram' && key === 'version'
            ? 'DSLの対応バージョンは version=1 のみです。version を省略するか、数値の1を指定してください。'
            : `属性 ${key} の値または型が不正です。`,
          hints.map((hint) => fixFrom(hint, { owner, specs, place, at: place.at })),
        );
      }
    }
  };
  const resources: Resource[] = [],
    connections: Connection[] = [],
    views: View[] = [];
  const edgeReferences: { id: string; token: Token }[] = [];
  const references: { token: Token; owner: Resource; key: string }[] = [];
  const register = (id: Token): void => {
    if (locations.has(id.value))
      report(
        id,
        'id.duplicate',
        `ID ${id.value} が重複しています。ID は図全体で一意にしてください。`,
        [
          syntaxFix(
            id,
            `${locations.get(id.value)!.line} 行目と重ならない ID に変え、この宣言を指す所も直す。`,
            { target: 'id', from: id.value },
          ),
        ],
      );
    else locations.set(id.value, id);
  };
  let diagram: Diagram | undefined;
  let agreement: Agreement | undefined;
  const places = new Map<string, { place: DeclarationPlace; specs: AttributeSpecs }>();
  const newlineFix = (token: Token): DiagnosticFix =>
    syntaxFix(token, 'この前で改行する。余分な文字なら消す。');
  /** 検証器が投げた誤りを、書いてある場所の直し方にする。 */
  const ruleFixes = (error: unknown, at: Token, owner?: string): DiagnosticFix[] => {
    const rule = error instanceof RuleError ? error : undefined;
    const found = places.get(rule?.owner ? `${rule.owner.kind}:${rule.owner.id}` : (owner ?? ''));
    // id= のない接続の番号は、ソースに書かれていないので出さない。
    const unnamed = rule?.owner?.kind === 'connection' && !found?.place.keys.has('id');
    const id = unnamed ? undefined : (rule?.owner?.id ?? owner?.slice(owner.indexOf(':') + 1));
    return [
      fixFrom(rule?.hint ?? { text: '文に書かれた条件に合うように、宣言を直す。' }, {
        ...(id === undefined ? {} : { owner: id }),
        specs: found?.specs ?? {},
        place: found?.place,
        at: found?.place.at ?? positionOf(at),
      }),
    ];
  };
  const boundaryFix = (resource: Resource, type: Token): DiagnosticFix => {
    // ecs のように、一覧にある種別の前を省いた名前は、境界の綴り違いではない。
    const listed = [...knownResourceTypes(), ...iconTypes].some(
      (name) => name === resource.type || name.endsWith(`.${resource.type.toLowerCase()}`),
    );
    if (!listed && similarTypes(resource.type, [...boundaryTypes]).length) {
      const fix = keywordFix(written(type), [...boundaryTypes], 'type');
      return {
        ...fix,
        owner: resource.id,
        text: `${resource.type} は、中に部品を入れられる種別ではない。${fix.candidates!.join('・')} の綴りの誤りなら、その種別に変える。独自の種別なら、{ の前に boundary=true を足す。`,
      };
    }
    return resource.type === 'sg' || resource.type === 'note'
      ? syntaxFix(type, '{ } を外し、中の宣言を外に出す。sg には members=[ID] で結ぶ。', {
          target: 'declaration',
          owner: resource.id,
        })
      : {
          action: 'add',
          target: 'attribute',
          owner: resource.id,
          attribute: 'boundary',
          to: 'boundary=true',
          location: positionOf(type),
          text: '中に部品を入れるなら、{ の前に boundary=true を足す。',
        };
  };
  /** ID の参照を、宣言してある部品から直す。 */
  const referenceFix = (token: Token, names: string[], attribute = '接続'): DiagnosticFix => {
    const at = positionOf(token);
    const { attribute: _, ...fix } = fixFrom(
      { attribute, names, bareId: attribute === '接続' },
      {
        specs: {},
        at,
        place: {
          at,
          keys: new Map(),
          values: new Map([[attribute, { ...written(token), items: [] }]]),
        },
      },
    );
    return fix;
  };
  const attributeReferenceFix = ({
    token,
    owner,
    key,
  }: {
    token: Token;
    owner: Resource;
    key: string;
  }): DiagnosticFix => {
    const type = { subnets: 'subnet', securityGroups: 'sg' }[key];
    const used = owner.attributes[key] as string[];
    const names = resources
      .filter((r) => (type === undefined || r.type === type) && r !== owner && !used.includes(r.id))
      .map((r) => r.id);
    return { ...referenceFix(token, names, key), owner: owner.id, attribute: key };
  };
  const agreementBlock = (): Agreement => {
    agreementSyntax = true;
    try {
      const start = tokens[cursor - 1]!;
      const block = (statement: () => void): void => {
        expect('{');
        skipLines();
        while (peek().kind !== 'eof' && peek().value !== '}') {
          statement();
          if (peek().kind !== 'newline' && peek().value !== '}')
            fail(peek(), '宣言の後に改行または ; を指定してください。', [newlineFix(peek())]);
          skipLines();
        }
        expect('}');
      };
      const named = (): { id: string; label: string } => {
        const id = word('合意用 ID').value;
        return { id, label: quoted('表示名を二重引用符で指定してください。') };
      };
      const agreementPlaces = new Map<
        unknown,
        DeclarationPlace & { statement: AgreementStatement }
      >();
      const fields = (
        statement: AgreementStatement,
        at: Token,
        owner?: string,
        ends?: { source: Token; target: Token },
      ): Attributes => {
        const specs: AttributeSpecs = agreementStatements[statement].attributes;
        // call・check・result の違いは、項目ごとの検証で伝える。
        const allowed = (traceItemKinds as readonly string[]).includes(statement)
          ? traceItemNames()
          : Object.keys(specs);
        const parsed = attrs(at, allowed);
        const place = { ...parsed.place, statement };
        for (const [key, token] of Object.entries(ends ?? {}))
          place.values.set(key, { ...written(token), items: [] });
        agreementPlaces.set(at, place);
        for (const key of parsed.positions.keys())
          if (!allowed.includes(key))
            report(
              parsed.positions.get(key)!,
              'attribute.unknown',
              `合意用データの未知の属性 ${key} です。`,
              [
                unknownAttributeFix(key, {
                  owner,
                  specs,
                  place,
                  ...(statement === 'component' || statement === 'step'
                    ? {
                        text: `情報として残すなら、{ } の中に fact ${key} state=状態 value=値 のように書く。`,
                      }
                    : {}),
                }),
              ],
            );
        return Object.fromEntries(
          Object.entries(parsed.attributes).filter(([key]) => allowed.includes(key)),
        );
      };
      // 行番号だけを数値にし、読めない値は共通の検証で位置付きの診断にする。
      const traceItem = (): unknown => {
        const at = word('call・check・result');
        const kind = traceItemKinds.find((name) => name === at.value);
        if (!kind)
          return fail(at, 'trace には call・check・result を指定してください。', [
            keywordFix(written(at), traceItemKinds),
          ]);
        const id = kind === 'result' ? {} : { id: word('関数・判定の名前').value };
        const attributes: Record<string, unknown> = fields(kind, at, id.id);
        if (Array.isArray(attributes.lines))
          attributes.lines = attributes.lines.map((line: string) =>
            /^\d+$/.test(line) ? Number(line) : line,
          );
        return { kind: at.value, ...id, ...attributes, location: at };
      };
      const traceBlock = (at: Token): unknown => {
        const attributes = fields('trace', at);
        const items: unknown[] = [];
        if (peek().kind === 'symbol' && peek().value === '{') block(() => items.push(traceItem()));
        return { ...attributes, items, location: at };
      };
      const facts = (onTrace?: (trace: unknown, at: Token) => void): unknown[] => {
        const result: unknown[] = [];
        if (peek().kind === 'symbol' && peek().value === '{')
          block(() => {
            if (onTrace && peek().kind === 'word' && peek().value === 'trace') {
              const at = take();
              onTrace(traceBlock(at), at);
              return;
            }
            const at = onTrace
              ? peek().kind === 'word' && peek().value === 'fact'
                ? take()
                : fail(take(), 'fact が必要です。', [
                    keywordFix(written(tokens[cursor - 1]!), ['fact', 'trace']),
                  ])
              : expect('fact');
            const key = word('情報名').value;
            result.push({ key, ...fields('fact', at, key), location: at });
          });
        return result;
      };
      const sources: unknown[] = [],
        components: unknown[] = [],
        flows: unknown[] = [];
      block(() => {
        const at = word('source・component・flow');
        if (at.value === 'source') {
          const id = word('source ID').value;
          sources.push({
            id,
            ...fields('source', at, id),
            location: at,
          });
        } else if (at.value === 'component') {
          const name = named();
          const attributes = fields('component', at, name.id);
          components.push({ ...name, ...attributes, facts: facts(), location: at });
        } else if (at.value === 'flow') {
          const name = named();
          const chapters: unknown[] = [];
          block(() => {
            const chapterAt = expect('chapter');
            const chapterName = named();
            const attributes = fields('chapter', chapterAt, chapterName.id);
            const steps: unknown[] = [];
            block(() => {
              const stepAt = expect('step');
              const id = word('ステップ ID').value;
              const source = word('送り手');
              expect('->');
              const target = word('受け手');
              const attributes = fields('step', stepAt, id, { source, target });
              let trace: unknown;
              const stepFacts = facts((value, at) => {
                if (trace !== undefined)
                  fail(
                    at,
                    '1 つの step に書ける trace は 1 つだけです。',
                    [
                      syntaxFix(at, '2 つ目の trace の中身を 1 つ目に移す。', {
                        target: 'declaration',
                      }),
                    ],
                    'agreement.trace.duplicate',
                  );
                trace = value;
              });
              steps.push({
                id,
                source: source.value,
                target: target.value,
                ...attributes,
                ...(trace === undefined ? {} : { trace }),
                facts: stepFacts,
                location: stepAt,
              });
            });
            chapters.push({ ...chapterName, ...attributes, steps, location: chapterAt });
          });
          flows.push({ ...name, chapters, location: at });
        } else
          fail(at, '合意用データには source・component・flow のいずれかを指定してください。', [
            keywordFix(
              written(at),
              Object.entries(agreementStatements)
                .filter(([, statement]) => statement.parent === 'agreement')
                .map(([name]) => name),
            ),
          ]);
      });
      const result = {
        ...(sources.length ? { sources } : {}),
        components,
        flows,
        location: start,
      };
      diagnostics.push(
        ...agreementDiagnostics(result, (hint, { name, location }, position) => {
          const place = agreementPlaces.get(location);
          return fixFrom(
            hint.syntaxOf ? { ...hint, example: agreementStatements[hint.syntaxOf].syntax } : hint,
            {
              ...(name === undefined ? {} : { owner: name }),
              specs: place ? agreementStatements[place.statement].attributes : {},
              place,
              at: place?.at ?? positionOf(position),
            },
          );
        }),
      );
      return result as unknown as Agreement;
    } finally {
      agreementSyntax = false;
    }
  };
  try {
    skipLines();
    expect('diagram');
    const title = peek();
    quoted('diagram のタイトルを二重引用符で指定してください。');
    const header = attrs(title, Object.keys(attributeSpecs.diagram));
    validateAttrs(header.attributes, header.positions, 'diagram', header.place);
    expect('{');
    const statements = (parentId?: string): void => {
      skipLines();
      while (peek().kind !== 'eof' && peek().value !== '}') {
        const first = word('リソース種別または接続元');
        if (first.value === 'agreement' && peek().kind === 'symbol' && peek().value === '{') {
          if (limits.allowAgreement === false)
            fail(
              first,
              'agreement ブロックは読み込み対象外です。',
              [syntaxFix(first, 'agreement のない図を使う。', { target: 'declaration' })],
              'limit.agreement',
            );
          if (parentId || agreement)
            fail(first, 'agreement ブロックは diagram 直下に 1 つだけ指定してください。', [
              syntaxFix(first, '1 つの agreement にまとめ、diagram の直下に書く。', {
                target: 'declaration',
              }),
            ]);
          agreement = agreementBlock();
        } else if (peek().value === '->') {
          if (connections.length >= (limits.maxConnections ?? Infinity))
            fail(
              first,
              `接続の上限 ${limits.maxConnections} 本を超えています。`,
              [syntaxFix(first, '図を分けて数を減らす。', { target: 'declaration' })],
              'limit.connections',
            );
          take();
          const target = word('接続先');
          const parsed = attrs(first, Object.keys(attributeSpecs.edge));
          validateAttrs(parsed.attributes, parsed.positions, 'edge', parsed.place);
          const kind = (parsed.attributes.kind ?? 'traffic') as EdgeKind;
          delete parsed.attributes.kind;
          const edgeId = String(parsed.attributes.id ?? `edge-${connections.length + 1}`);
          delete parsed.attributes.id;
          places.set(`connection:${edgeId}`, { place: parsed.place, specs: connectionAttributes });
          edgeReferences.push(
            { id: first.value, token: first },
            { id: target.value, token: target },
          );
          connections.push({
            id: edgeId,
            source: first.value,
            target: target.value,
            kind,
            attributes: parsed.attributes,
            location: first,
          });
        } else if (first.value === 'view') {
          if (views.length >= (limits.maxViews ?? Infinity))
            fail(
              first,
              `ビューの上限 ${limits.maxViews} 件を超えています。`,
              [syntaxFix(first, '図を分けて数を減らす。', { target: 'declaration' })],
              'limit.views',
            );
          const id = word('view ID');
          register(id);
          const parsed = attrs(first, Object.keys(attributeSpecs.view));
          validateAttrs(parsed.attributes, parsed.positions, 'view', parsed.place, id.value);
          places.set(`view:${id.value}`, { place: parsed.place, specs: viewAttributes });
          views.push({
            id: id.value,
            ...(parsed.attributes.label ? { label: parsed.attributes.label as string } : {}),
            ...Object.fromEntries(
              ['kinds', 'routes', 'purposes']
                .filter((key) => parsed.attributes[key] !== undefined)
                .map((key) => [key, parsed.attributes[key]]),
            ),
            level: (parsed.attributes.level ?? 'resource') as View['level'],
            ...(parsed.attributes.overlay ? { overlay: parsed.attributes.overlay as string } : {}),
            ...(parsed.attributes.direction
              ? { direction: parsed.attributes.direction as View['direction'] }
              : {}),
          });
        } else {
          if (resources.length >= (limits.maxResources ?? Infinity))
            fail(
              first,
              `リソースの上限 ${limits.maxResources} 個を超えています。`,
              [syntaxFix(first, '図を分けて数を減らす。', { target: 'declaration' })],
              'limit.resources',
            );
          const id = word(
            'リソース ID',
            first.value !== 'agreement' && similarNames(first.value, ['agreement']).length
              ? () => [keywordFix(written(first), ['agreement'])]
              : undefined,
          );
          register(id);
          let label = id.value;
          if (peek().kind === 'string') label = take().value;
          const attributes: Attributes = {};
          if (
            first.value === 'subnet' &&
            (subnetTypes as readonly string[]).includes(peek().value) &&
            tokens[cursor + 1]?.value !== '='
          )
            attributes.subnetType = take().value;
          const parsed = attrs(first, Object.keys(attributeSpecs.resource));
          Object.assign(attributes, parsed.attributes);
          validateAttrs(
            parsed.attributes,
            parsed.positions,
            'resource',
            parsed.place,
            id.value,
            first.value,
          );
          places.set(`resource:${id.value}`, { place: parsed.place, specs: resourceAttributes });
          const resource: Resource = {
            id: id.value,
            type: first.value,
            label,
            ...(parentId ? { parentId } : {}),
            attributes,
            location: first,
            provenance: { kind: 'design' },
          };
          if ((sourceKinds as readonly string[]).includes(String(attributes.sourceKind))) {
            resource.provenance = {
              kind: attributes.sourceKind as 'plan' | 'state' | 'static' | 'design',
            };
            for (const key of [
              'repository',
              'commit',
              'root',
              'address',
              'file',
              'line',
            ] as const) {
              const item = attributes[key];
              if (item !== undefined) Object.assign(resource.provenance, { [key]: item });
            }
          }
          if (Array.isArray(attributes.unresolved)) resource.unresolved = attributes.unresolved;
          if (Array.isArray(attributes.resolved)) resource.resolved = attributes.resolved;
          try {
            resourceContent(resource);
            validateComputeAttributes(resource);
            validateConfiguration(resource);
          } catch (error) {
            report(
              parsed.positions.get('display') ?? first,
              'resource.content',
              (error as Error).message,
              ruleFixes(error, first, `resource:${id.value}`),
            );
          }
          resources.push(resource);
          limits.places?.set(resource, parsed.place);
          for (const key of ['subnets', 'members', 'securityGroups', 'dependsOn'])
            if (Array.isArray(attributes[key]))
              for (const token of parsed.references.get(key) ?? [])
                references.push({ token, owner: resource, key });
          if (peek().value === '{') {
            if (!isBoundary(resource))
              fail(
                peek(),
                `${resource.type} は入れ子境界ではありません。SG は members 属性で関連付けてください。`,
                [boundaryFix(resource, first)],
                'resource.boundary',
              );
            take();
            statements(id.value);
            expect('}');
          }
        }
        if (peek().kind !== 'newline' && peek().value !== '}' && peek().kind !== 'eof')
          fail(peek(), '宣言の後に改行または ; を指定してください。', [newlineFix(peek())]);
        skipLines();
      }
    };
    statements();
    expect('}');
    skipLines();
    if (peek().kind !== 'eof')
      fail(peek(), 'diagram の後に追加の宣言は置けません。', [
        syntaxFix(peek(), 'diagram の { } の中に移すか、余分な } を消す。'),
      ]);
    const byId = new Map(resources.map((resource) => [resource.id, resource]));
    for (const { id, token } of edgeReferences)
      if (!byId.has(id))
        report(
          token,
          'reference.missing',
          `接続先 ${id} が存在しません。リソースを宣言してください。`,
          [
            referenceFix(
              token,
              resources
                .filter((resource) => resource.type !== 'overlay' && resource.type !== 'note')
                .map((resource) => resource.id),
            ),
          ],
        );
    for (const ref of references) {
      const target = byId.get(ref.token.value);
      if (!target)
        report(
          ref.token,
          'reference.missing',
          `属性 ${ref.key} の参照 ${ref.token.value} が存在しません。`,
          [attributeReferenceFix(ref)],
        );
      else if (ref.key === 'subnets' && target.type !== 'subnet')
        report(ref.token, 'reference.type', `${target.id} は subnet ではありません。`, [
          attributeReferenceFix(ref),
        ]);
      else if (ref.key === 'securityGroups' && target.type !== 'sg')
        report(ref.token, 'reference.type', `${target.id} は sg ではありません。`, [
          attributeReferenceFix(ref),
        ]);
    }
    diagram = {
      version: 1,
      title: title.value,
      resources,
      connections,
      views,
      diagnostics,
      ...(agreement ? { agreement } : {}),
    };
    if (!diagnostics.length) {
      try {
        validateArchitecture(diagram);
      } catch (error) {
        report(title, 'architecture.invalid', (error as Error).message, ruleFixes(error, title));
      }
    }
  } catch (error) {
    if (!(error instanceof ParseFailure)) throw error;
  }
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error')
    ? { diagnostics }
    : { diagram, diagnostics };
}
