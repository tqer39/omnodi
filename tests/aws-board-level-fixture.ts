import {
  addBoardNode,
  boardRegions,
  configureBoard,
  editAWSBoard,
  emptyAWSBoard,
} from '../src/core/aws-board.js';

// 架空の役割と連番だけで、3 AZ と復旧先の帯への接続を検査する。
export function levelBoard() {
  let b = configureBoard(emptyAWSBoard(), 3, 2);
  const [primary, recovery] = boardRegions(b);
  for (const [kind, zone, az] of [
    ['user', 'external', 'both'],
    ['alb', 'public', 'all'],
    ['ecs', 'application', 'a'],
    ['ecs', 'application', 'b'],
    ['ecs', 'application', 'c'],
    ['rds', 'data', 'ab'],
    ['rds', 'data', 'c'],
    ['s3', 'service', 'both'],
  ] as const)
    b = addBoardNode(b, kind, zone, az, primary.id);
  for (const [kind, zone, az] of [
    ['alb', 'public', 'all'],
    ['ecs', 'application', 'all'],
    ['rds', 'data', 'ab'],
    ['s3', 'service', 'both'],
  ] as const)
    b = addBoardNode(b, kind, zone, az, recovery.id);
  return editAWSBoard(b, (d) => {
    for (const [id, role] of [
      ['alb2', 'stopped'],
      ['ecs4', 'scaled'],
      ['rds3', 'replica'],
      ['s32', 'backup'],
    ])
      d.diagram.resources.find((r) => r.id === id)!.attributes.role = role;
  });
}
export const levelEdges = [
  ['user1', 'alb1'],
  ['alb1', 'ecs1'],
  ['alb1', 'ecs2'],
  ['alb1', 'ecs3'],
  ['ecs1', 'rds1'],
  ['ecs2', 'rds1'],
  ['ecs3', 'rds2'],
  ['ecs1', 's31'],
  ['ecs3', 's31'],
  ['rds1', 'rds3'],
  ['s31', 's32'],
  ['alb2', 'ecs4'],
  ['ecs4', 'rds3'],
  ['ecs4', 's32'],
];
