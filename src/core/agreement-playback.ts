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
