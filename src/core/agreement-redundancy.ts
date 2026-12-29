import type {
  AgreementChapter,
  AgreementComponent,
  AgreementFact,
  AgreementStep,
} from './model.js';

/** 1 台止まっても、同じ役割の残りで続く部品の組。 */
export interface AgreementRedundancy {
  /** 部品の ID。章の components に書いた順。 */
  members: string[];
  /** まとめた箱の名前。番号の部分だけを並べる（例：注文 API A・B）。 */
  label: string;
  tentative: boolean;
}

/** 名前の末尾の番号。「API 2」「API B」「API（c）」のように、同じものを数えるための印だけを外す。 */
const numbered = /^(.*\S)\s*(?:[（(]\s*([A-Za-z]|\d{1,2})\s*[）)]|([A-Za-z]|(?<!\d)\d{1,2}))$/u;
function splitName(label: string): { base: string; mark: string } | undefined {
  const found = numbered.exec(label.trim().normalize('NFKC'));
  if (!found) return undefined;
  const base = found[1];
  const mark = found[2] ?? found[3];
  // 「DB」の B や「IPv6」の 6 のように、続く英数字の一部は番号とみなさない。
  if (found[3] && /[A-Za-z0-9]$/.test(base) && !/\s/.test(label.trim().at(-mark.length - 1)!))
    return undefined;
  // 「API 1.1」や「1-1」の末尾は、版や枝番の一部とみなす。
  if (/[.,:/]$|\d[-_]$/.test(base)) return undefined;
  return { base, mark };
}
/**
 * 「冗長化」の欄に「1 台あれば動く」と書いてあるか。台数を書いてあれば total に返す。
 * 「二系統」だけでは、同時に動くのか切り替えるのかが分からないので数えない。
 * 切り替える組は、どちらが主かで意味が変わるので数えない。
 */
export function agreementOneIsEnough(
  fact: AgreementFact | undefined,
): { total?: number } | undefined {
  if (!fact || fact.state === 'undecided' || typeof fact.value !== 'string') return undefined;
  const text = fact.value.normalize('NFKC').replace(/\s/g, '').toLowerCase();
  if (
    /切り?替|フェイル|failover|待機|スタンバイ|standby|予備|主系|副系|passive|パッシブ/.test(text)
  )
    return undefined;
  const found =
    /^(?:(\d+)台(?:のうち|中)、?)?(?:どちらか|どれか|いずれか)?1台(?:だけ)?あれば(?:動く|動きます|続く|続きます)。?$/.exec(
      text,
    );
  return found ? (found[1] ? { total: Number(found[1]) } : {}) : undefined;
}

const factsKey = (facts: AgreementFact[]) =>
  JSON.stringify(
    facts
      .map((f) => [f.key, f.state, f.value ?? null])
      .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)),
  );
/** 手順の中身。相手と向きが同じ手順どうしを、部品を入れ替えても同じかで比べる。 */
const stepKey = (step: AgreementStep, id: string) =>
  JSON.stringify([
    step.perspective,
    step.source === id ? 'out' : 'in',
    step.source === id ? step.target : step.source,
    step.action,
    step.intent,
    step.branch ?? null,
    step.outcome ?? null,
    step.terminal ?? false,
    factsKey(step.facts),
  ]);

/**
 * 章の中で「N 台のうち 1 台あれば動く」と読める部品の組。図に書いてあることだけで決める。
 * - 冗長化の欄に、1 台あれば動くと書いてある（切り替えと書いてあれば除く）
 * - 名前が末尾の番号だけ違い、役割・製品・アイコン・情報がすべて同じ
 * - どの観点でも、つながる相手・向き・動作・情報が同じで、組の中どうしの線や判定がない
 * どれかを満たさなければ、まとめずに 1 台ずつ示す。
 */
export function agreementRedundancies(
  chapter: AgreementChapter,
  components: AgreementComponent[],
): AgreementRedundancy[] {
  const groups = new Map<string, { component: AgreementComponent; base: string; mark: string }[]>();
  for (const id of chapter.components) {
    const component = components.find((c) => c.id === id);
    const name = component && splitName(component.label);
    if (!component || !name) continue;
    if (!agreementOneIsEnough(component.facts.find((f) => f.key === 'redundancy'))) continue;
    const steps = chapter.steps.filter((s) => s.source === id || s.target === id);
    if (!steps.length || steps.some((s) => s.decision || s.source === s.target)) continue;
    const key = JSON.stringify([
      name.base,
      component.role,
      component.product ?? null,
      component.icon ?? null,
      factsKey(component.facts),
      // 相手が組の仲間なら、互いの相手が食い違って同じ鍵にならない。
      steps.map((s) => stepKey(s, id)).sort(),
    ]);
    groups.set(key, [...(groups.get(key) ?? []), { component, ...name }]);
  }
  const named = (base: string) =>
    components.filter(
      (c) =>
        splitName(c.label)?.base === base &&
        agreementOneIsEnough(c.facts.find((f) => f.key === 'redundancy')),
    ).length;
  return [...groups.values()].flatMap((list) => {
    const fact = list[0].component.facts.find((f) => f.key === 'redundancy');
    const total = agreementOneIsEnough(fact)!.total;
    if (
      list.length < 2 ||
      new Set(list.map((m) => m.mark)).size !== list.length ||
      // 台数の指定がなければ、同じ名前で 1 台あれば動くと書いた部品の全員がそろうときだけまとめる。
      (total ?? named(list[0].base)) !== list.length
    )
      return [];
    return [
      {
        members: list.map((m) => m.component.id),
        label: `${list[0].base}${/[-_]$/.test(list[0].base) ? '' : ' '}${list.map((m) => m.mark).join('・')}`,
        tentative: fact!.state === 'tentative',
      },
    ];
  });
}
/** まとめた箱に書く文。 */
export const agreementRedundancyNote = (group: AgreementRedundancy): string =>
  `${group.members.length} 台のうち 1 台あれば動く${group.tentative ? '（仮）' : ''}`;
