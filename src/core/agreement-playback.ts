import type { AgreementStep } from './model.js';

/** 図の配置順は変えず、選択された経路の再生位置だけを取り出す。 */
export function agreementPlayback(
  steps: AgreementStep[],
  choices: Record<string, string>,
): number[] {
  const result: number[] = [];
  const reached = new Set<string>();
  for (const [index, step] of steps.entries()) {
    if (step.branch && (!reached.has(step.branch) || choices[step.branch] !== step.outcome))
      continue;
    result.push(index + 1);
    reached.add(step.id);
    if (step.terminal || (step.decision && !step.outcomes?.includes(choices[step.id]))) break;
  }
  return result;
}

/** 未選択の判定を飛ばさず、読み終えた選択経路だけを同じ章で繰り返す。 */
export function agreementLoopStart(
  steps: AgreementStep[],
  choices: Record<string, string>,
  position: number,
  loop = false,
): number | undefined {
  if (!loop) return undefined;
  const route = agreementPlayback(steps, choices);
  if (!route.length || position !== route.at(-1)) return undefined;
  const step = steps[position - 1];
  if (step.decision && !step.outcomes?.includes(choices[step.id])) return undefined;
  return route[0];
}

/** 選び直す地点より後の選択を捨て、過去の経路が混ざるのを防ぐ。 */
export function rewindAgreementChoices(
  steps: AgreementStep[],
  choices: Record<string, string>,
  decisionId: string,
): Record<string, string> {
  const at = steps.findIndex((step) => step.id === decisionId);
  return Object.fromEntries(
    steps
      .slice(0, Math.max(0, at))
      .filter((step) => step.decision && Object.hasOwn(choices, step.id))
      .map((step) => [step.id, choices[step.id]]),
  );
}

/** 検証済みのステップで、全結果が終了した判定を親の経路へまとめる。 */
export function unreachableAgreementSteps(steps: AgreementStep[]): AgreementStep[] {
  const decisions = new Map<string, AgreementStep>();
  const closed = new Map<string, Set<string>>();
  const unreachable = new Set<string>();
  let ended = false;
  const unavailable = (step: AgreementStep): boolean => {
    if (ended) return true;
    for (let owner = step; owner.branch; owner = decisions.get(owner.branch)!) {
      if (unreachable.has(owner.branch) || closed.get(owner.branch)?.has(owner.outcome!))
        return true;
    }
    return false;
  };
  for (const step of steps) {
    if (unavailable(step)) {
      unreachable.add(step.id);
      continue;
    }
    if (step.decision) decisions.set(step.id, step);
    if (!step.terminal) continue;
    let owner = step;
    while (owner.branch) {
      const decision = decisions.get(owner.branch)!;
      const results = closed.get(decision.id) ?? new Set<string>();
      results.add(owner.outcome!);
      closed.set(decision.id, results);
      if (results.size !== decision.outcomes!.length) break;
      owner = decision;
    }
    if (!owner.branch) ended = true;
  }
  return steps.filter((step) => unreachable.has(step.id));
}
