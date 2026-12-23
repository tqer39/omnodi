import { validateArchitecture } from './architecture.js';
import { agreementDiagnostics } from './agreement.js';
import {
  textAttributes,
  arrayAttributes,
  numberAttributes,
  boolAttributes,
} from './attribute-schema.js';
import { resourceContent } from './content.js';
import { validateConfiguration } from './configuration.js';
import { validateComputeAttributes } from './resource-metadata.js';
import { isBoundary, isTelemetrySignals, edgeKinds as supportedEdgeKinds } from './model.js';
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
  const report = (token: SourceLocation, code: string, message: string): void => {
    diagnostics.push({ ...token, code, message, severity: 'error' });
  };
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
    if (c === '\n' || c === ';') {
      advance();
      tokens.push({ ...start, value: '\n', kind: 'newline' });
      continue;
    }
    if (c === '"') {
      const begin = offset;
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
        report(start, 'syntax.string', '文字列を同じ行の二重引用符で閉じてください。');
        break;
      }
      try {
        tokens.push({
          ...start,
          value: JSON.parse(source.slice(begin, offset)) as string,
          kind: 'string',
        });
      } catch {
        report(start, 'syntax.escape', '文字列のエスケープは JSON の規則に従ってください。');
      }
      continue;
    }
    if (source.slice(offset, offset + 2) === '->') {
      advance();
      advance();
      tokens.push({ ...start, value: '->', kind: 'symbol' });
      continue;
    }
    if ('{}[]=,'.includes(c)) {
      advance();
      tokens.push({ ...start, value: c, kind: 'symbol' });
      continue;
    }
    const match = /^[A-Za-z0-9_.:/@+-]+/.exec(source.slice(offset));
    if (match) {
      for (let n = 0; n < match[0].length; n++) advance();
      tokens.push({ ...start, value: match[0], kind: 'word' });
      continue;
    }
    report(start, 'syntax.character', `使用できない文字 ${JSON.stringify(c)} です。`);
    advance();
  }
  tokens.push({ line, column, value: '', kind: 'eof' });
  let cursor = 0;
  const peek = (): Token => tokens[cursor]!;
  const take = (): Token => tokens[cursor++]!;
  const fail = (token: Token, message: string, code = 'syntax.expected'): never => {
    report(token, code, message);
    throw new ParseFailure(message);
  };
  let agreementSyntax = false;
  const expect = (value: string): Token => {
    const token = take();
    const kind = /^[A-Za-z]/.test(value) ? 'word' : 'symbol';
    if (token.value !== value || (agreementSyntax && token.kind !== kind))
      fail(token, `${value} が必要です。`);
    return token;
  };
  const word = (purpose: string): Token => {
    const token = take();
    if (token.kind !== 'word' || !/^[A-Za-z_][A-Za-z0-9_.:-]*$/.test(token.value))
      fail(token, `${purpose} は英字または _ で始まる ID にしてください。`);
    return token;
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
          fail(item, '配列には ID または文字列を指定してください。');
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
      fail(token, '属性値には文字列、数値、boolean、配列を指定してください。');
    if (token.value === 'true' || token.value === 'false') return token.value === 'true';
    if (/^-?(?:\d+(?:\.\d+)?)(?:[eE][+-]?\d+)?$/.test(token.value)) {
      const n = Number(token.value);
      if (!Number.isFinite(n)) fail(token, '数値は有限値にしてください。');
      return n;
    }
    return token.value;
  };
  const attrs = (): {
    attributes: Attributes;
    positions: Map<string, Token>;
    references: Map<string, Token[]>;
  } => {
    const attributes: Attributes = {},
      positions = new Map<string, Token>(),
      refs = new Map<string, Token[]>();
    while (peek().kind === 'word') {
      const key = word('属性名');
      expect('=');
      if (Object.hasOwn(attributes, key.value))
        report(key, 'attribute.duplicate', `属性 ${key.value} が重複しています。`);
      positions.set(key.value, key);
      attributes[key.value] = value();
      refs.set(key.value, valueTokens.slice(1));
    }
    return { attributes, positions, references: refs };
  };
  const validateAttrs = (
    attributes: Attributes,
    positions: Map<string, Token>,
    context: 'resource' | 'edge' | 'view' | 'diagram',
  ): void => {
    for (const [key, val] of Object.entries(attributes)) {
      const token = positions.get(key)!;
      let valid: boolean, supported: boolean;
      if (context === 'diagram') {
        supported = key === 'version';
        valid = val === 1;
      } else if (context === 'view') {
        supported = [
          'label',
          'level',
          'overlay',
          'direction',
          'kinds',
          'routes',
          'purposes',
        ].includes(key);
        valid =
          key === 'label'
            ? typeof val === 'string' && val.trim().length > 0
            : ['kinds', 'routes', 'purposes'].includes(key)
              ? Array.isArray(val) && (key !== 'kinds' || val.every((item) => edgeKinds.has(item)))
              : key === 'level'
                ? typeof val === 'string' &&
                  ['overview', 'service', 'subnet', 'resource'].includes(val)
                : key === 'direction'
                  ? typeof val === 'string' && ['RIGHT', 'DOWN'].includes(val)
                  : val === 'sg';
      } else if (context === 'edge') {
        supported = [
          'id',
          'encrypted',
          'authMethod',
          'evidence',
          'change',
          'kind',
          'protocol',
          'port',
          'label',
          'description',
          'signals',
          'purpose',
          'route',
          'step',
          'routeDirection',
          'sourcePort',
          'targetPort',
          'polarity',
          'delay',
          'sourceMultiplicity',
          'targetMultiplicity',
        ].includes(key);
        valid =
          key === 'encrypted' || key === 'delay'
            ? typeof val === 'boolean'
            : key === 'step'
              ? typeof val === 'number' && Number.isSafeInteger(val) && val > 0
              : key === 'kind'
                ? typeof val === 'string' && edgeKinds.has(val)
                : key === 'signals'
                  ? isTelemetrySignals(val)
                  : key === 'port'
                    ? typeof val === 'number' && Number.isInteger(val) && val >= 0 && val <= 65535
                    : typeof val === 'string';
      } else {
        supported =
          textAttributes.has(key) ||
          arrayAttributes.has(key) ||
          numberAttributes.has(key) ||
          boolAttributes.has(key) ||
          key.startsWith('meta.');
        valid =
          key === 'sourceKind'
            ? typeof val === 'string' && ['design', 'plan', 'state', 'static'].includes(val)
            : textAttributes.has(key)
              ? typeof val === 'string'
              : arrayAttributes.has(key)
                ? Array.isArray(val)
                : numberAttributes.has(key)
                  ? typeof val === 'number'
                  : boolAttributes.has(key)
                    ? typeof val === 'boolean'
                    : typeof val === 'string';
      }
      if (!supported)
        report(
          token,
          'attribute.unknown',
          `未知の属性 ${key} です。拡張テキスト属性には meta. 接頭辞を使用してください。`,
        );
      else if (!valid)
        report(
          token,
          'attribute.type',
          context === 'diagram' && key === 'version'
            ? 'DSLの対応バージョンは version=1 のみです。version を省略するか、数値の1を指定してください。'
            : `属性 ${key} の値または型が不正です。`,
        );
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
      );
    else locations.set(id.value, id);
  };
  let diagram: Diagram | undefined;
  let agreement: Agreement | undefined;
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
            fail(peek(), '宣言の後に改行または ; を指定してください。');
          skipLines();
        }
        expect('}');
      };
      const named = (): { id: string; label: string } => {
        const id = word('合意用 ID').value;
        const label = take();
        if (label.kind !== 'string') fail(label, '表示名を二重引用符で指定してください。');
        return { id, label: label.value };
      };
      const fields = (allowed: string[]): Attributes => {
        const parsed = attrs();
        for (const key of parsed.positions.keys())
          if (!allowed.includes(key))
            report(
              parsed.positions.get(key)!,
              'attribute.unknown',
              `合意用データの未知の属性 ${key} です。`,
            );
        return Object.fromEntries(
          Object.entries(parsed.attributes).filter(([key]) => allowed.includes(key)),
        );
      };
      // 行番号だけを数値にし、読めない値は共通の検証で位置付きの診断にする。
      const traceItem = (): unknown => {
        const at = word('call・check・result');
        if (!['call', 'check', 'result'].includes(at.value))
          fail(at, 'trace には call・check・result を指定してください。');
        const id = at.value === 'result' ? {} : { id: word('関数・判定の名前').value };
        const attributes: Record<string, unknown> = fields([
          'function',
          'file',
          'lines',
          'digest',
          'description',
          'outcome',
          'response',
          'state',
          'reason',
        ]);
        if (Array.isArray(attributes.lines))
          attributes.lines = attributes.lines.map((line: string) =>
            /^\d+$/.test(line) ? Number(line) : line,
          );
        return { kind: at.value, ...id, ...attributes, location: at };
      };
      const traceBlock = (at: Token): unknown => {
        const attributes = fields(['source', 'state', 'endpoint', 'reason']);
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
            const at = expect('fact');
            const key = word('情報名').value;
            result.push({ key, ...fields(['state', 'value']), location: at });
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
            ...fields(['repository', 'commit', 'visibility']),
            location: at,
          });
        } else if (at.value === 'component') {
          const name = named();
          const attributes = fields(['role', 'product', 'icon', 'code']);
          components.push({ ...name, ...attributes, facts: facts(), location: at });
        } else if (at.value === 'flow') {
          const name = named();
          const chapters: unknown[] = [];
          block(() => {
            const chapterAt = expect('chapter');
            const chapterName = named();
            const attributes = fields(['components']);
            const steps: unknown[] = [];
            block(() => {
              const stepAt = expect('step');
              const id = word('ステップ ID').value;
              const source = word('送り手').value;
              expect('->');
              const target = word('受け手').value;
              const attributes = fields([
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
              ]);
              let trace: unknown;
              const stepFacts = facts((value, at) => {
                if (trace !== undefined)
                  fail(
                    at,
                    '1 つの step に書ける trace は 1 つだけです。',
                    'agreement.trace.duplicate',
                  );
                trace = value;
              });
              steps.push({
                id,
                source,
                target,
                ...attributes,
                ...(trace === undefined ? {} : { trace }),
                facts: stepFacts,
                location: stepAt,
              });
            });
            chapters.push({ ...chapterName, ...attributes, steps, location: chapterAt });
          });
          flows.push({ ...name, chapters, location: at });
        } else fail(at, '合意用データには source・component・flow のいずれかを指定してください。');
      });
      const result = {
        ...(sources.length ? { sources } : {}),
        components,
        flows,
        location: start,
      };
      diagnostics.push(...agreementDiagnostics(result));
      return result as unknown as Agreement;
    } finally {
      agreementSyntax = false;
    }
  };
  try {
    skipLines();
    expect('diagram');
    const title = take();
    if (title.kind !== 'string') fail(title, 'diagram のタイトルを二重引用符で指定してください。');
    const header = attrs();
    validateAttrs(header.attributes, header.positions, 'diagram');
    expect('{');
    const statements = (parentId?: string): void => {
      skipLines();
      while (peek().kind !== 'eof' && peek().value !== '}') {
        const first = word('リソース種別または接続元');
        if (first.value === 'agreement' && peek().kind === 'symbol' && peek().value === '{') {
          if (limits.allowAgreement === false)
            fail(first, 'agreement ブロックは読み込み対象外です。', 'limit.agreement');
          if (parentId || agreement)
            fail(first, 'agreement ブロックは diagram 直下に 1 つだけ指定してください。');
          agreement = agreementBlock();
        } else if (peek().value === '->') {
          if (connections.length >= (limits.maxConnections ?? Infinity))
            fail(
              first,
              `接続の上限 ${limits.maxConnections} 本を超えています。`,
              'limit.connections',
            );
          take();
          const target = word('接続先');
          const parsed = attrs();
          validateAttrs(parsed.attributes, parsed.positions, 'edge');
          const kind = (parsed.attributes.kind ?? 'traffic') as EdgeKind;
          delete parsed.attributes.kind;
          const edgeId = String(parsed.attributes.id ?? `edge-${connections.length + 1}`);
          delete parsed.attributes.id;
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
            fail(first, `ビューの上限 ${limits.maxViews} 件を超えています。`, 'limit.views');
          const id = word('view ID');
          register(id);
          const parsed = attrs();
          validateAttrs(parsed.attributes, parsed.positions, 'view');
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
              'limit.resources',
            );
          const id = word('リソース ID');
          register(id);
          let label = id.value;
          if (peek().kind === 'string') label = take().value;
          const attributes: Attributes = {};
          if (
            first.value === 'subnet' &&
            ['public', 'private', 'unknown'].includes(peek().value) &&
            tokens[cursor + 1]?.value !== '='
          )
            attributes.subnetType = take().value;
          const parsed = attrs();
          Object.assign(attributes, parsed.attributes);
          validateAttrs(parsed.attributes, parsed.positions, 'resource');
          const resource: Resource = {
            id: id.value,
            type: first.value,
            label,
            ...(parentId ? { parentId } : {}),
            attributes,
            location: first,
            provenance: { kind: 'design' },
          };
          if (['plan', 'state', 'static', 'design'].includes(String(attributes.sourceKind))) {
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
            );
          }
          resources.push(resource);
          for (const key of ['subnets', 'members', 'securityGroups', 'dependsOn'])
            if (Array.isArray(attributes[key]))
              for (const token of parsed.references.get(key) ?? [])
                references.push({ token, owner: resource, key });
          if (peek().value === '{') {
            if (!isBoundary(resource))
              fail(
                peek(),
                `${resource.type} は入れ子境界ではありません。SG は members 属性で関連付けてください。`,
                'resource.boundary',
              );
            take();
            statements(id.value);
            expect('}');
          }
        }
        if (peek().kind !== 'newline' && peek().value !== '}' && peek().kind !== 'eof')
          fail(peek(), '宣言の後に改行または ; を指定してください。');
        skipLines();
      }
    };
    statements();
    expect('}');
    skipLines();
    if (peek().kind !== 'eof') fail(peek(), 'diagram の後に追加の宣言は置けません。');
    const byId = new Map(resources.map((resource) => [resource.id, resource]));
    for (const { id, token } of edgeReferences)
      if (!byId.has(id))
        report(
          token,
          'reference.missing',
          `接続先 ${id} が存在しません。リソースを宣言してください。`,
        );
    for (const ref of references) {
      const target = byId.get(ref.token.value);
      if (!target)
        report(
          ref.token,
          'reference.missing',
          `属性 ${ref.key} の参照 ${ref.token.value} が存在しません。`,
        );
      else if (ref.key === 'subnets' && target.type !== 'subnet')
        report(ref.token, 'reference.type', `${target.id} は subnet ではありません。`);
      else if (ref.key === 'securityGroups' && target.type !== 'sg')
        report(ref.token, 'reference.type', `${target.id} は sg ではありません。`);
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
        report(title, 'architecture.invalid', (error as Error).message);
      }
    }
  } catch (error) {
    if (!(error instanceof ParseFailure)) throw error;
  }
  return diagnostics.some((diagnostic) => diagnostic.severity === 'error')
    ? { diagnostics }
    : { diagram, diagnostics };
}
