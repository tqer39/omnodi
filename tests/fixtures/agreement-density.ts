import type { Agreement, AgreementPerspective } from '../../src/core/model.js';

export function densityFixture(count: number, uneven = false, fanout = false): Agreement {
  const components: Agreement['components'] = Array.from({ length: count }, (_, i) => ({
    id: `part${i}`,
    label: `資料処理の窓口 ${i + 1}`,
    role: '資料を受け取る',
    facts: [
      { key: 'zone', state: 'confirmed', value: uneven && i === 0 ? '入口' : '処理区画' },
      { key: 'trustLevel', state: 'confirmed', value: uneven && i === 0 ? 'external' : 'internal' },
    ],
  }));
  return {
    components,
    flows: [
      {
        id: 'flow',
        label: '架空の処理',
        chapters: [
          {
            id: 'chapter',
            label: '資料を回す',
            components: components.map((c) => c.id),
            steps: (
              ['process', 'network', 'authentication', 'security'] as AgreementPerspective[]
            ).flatMap((perspective) =>
              [
                ...Array.from({ length: count - 1 }, (_, i) => [fanout ? 0 : i, i + 1]),
                [count - 1, 0],
                [1, 1],
              ].map(([source, target], i) => ({
                id: `${perspective}${i}`,
                source: `part${source}`,
                target: `part${target}`,
                perspective,
                intent: 'allow' as const,
                action: '送る',
                description: '次の窓口に資料を送ります。',
                facts: [],
              })),
            ),
          },
        ],
      },
    ],
  };
}
