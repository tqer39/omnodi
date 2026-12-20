import type { AgreementStep } from './model.js';

/** 静的な図でも、判定と進む先・終了地点を元の番号で照合できるようにする。 */
export function agreementBranchLegend(steps: AgreementStep[]): string[] {
  const destinations = new Map<string, Map<string, number[]>>();
  steps.forEach((step, index) => {
    if (!step.branch) return;
    const outcomes = destinations.get(step.branch) ?? new Map<string, number[]>();
    const indexes = outcomes.get(step.outcome!) ?? [];
    indexes.push(index + 1);
    outcomes.set(step.outcome!, indexes);
    destinations.set(step.branch, outcomes);
  });
  return steps.flatMap((step, index) => [
    ...(step.decision
      ? [
          `${index + 1}. ${step.action} — 判定条件：${step.decision}`,
          ...step.outcomes!.map(
            (outcome) =>
              `結果「${outcome}」 → ステップ ${(destinations.get(step.id)?.get(outcome) ?? []).join('・')}`,
          ),
        ]
      : []),
    ...(step.terminal ? [`${index + 1}. ${step.action} — この応答で経路を終了`] : []),
  ]);
}
