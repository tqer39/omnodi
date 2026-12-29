import {
  addBoardNode,
  connectBoardNodes,
  emptyAWSBoard,
  type AWSBoard,
} from '../src/core/aws-board.js';

export function usabilityBoard(): AWSBoard {
  let board = emptyAWSBoard();
  for (const [kind, zone, az] of [
    ['user', 'external', 'both'],
    ['alb', 'public', 'both'],
    ['ecs', 'application', 'a'],
    ['ecs', 'application', 'a'],
    ['ecs', 'application', 'c'],
    ['rds', 'data', 'a'],
    ['rds', 'data', 'c'],
    ['s3', 'service', 'both'],
    ['s3', 'service', 'both'],
  ] as const)
    board = addBoardNode(board, kind, zone, az);
  for (const [from, to] of [
    ['user1', 'alb1'],
    ['alb1', 'ecs1'],
    ['alb1', 'ecs2'],
    ['alb1', 'ecs3'],
    ['ecs1', 'rds1'],
    ['ecs2', 'rds1'],
    ['ecs3', 'rds2'],
    ['ecs1', 's31'],
    ['ecs3', 's32'],
  ])
    board = connectBoardNodes(board, from, to);
  return board;
}
export function orderBoard(order: number[]): AWSBoard {
  let board = emptyAWSBoard();
  board.mode = 'free';
  for (const [kind, zone, az] of [
    ['alb', 'public', 'c'],
    ['ecs', 'application', 'a'],
    ['rds', 'data', 'c'],
    ['alb', 'public', 'a'],
    ['ecs', 'application', 'c'],
  ] as const)
    board = addBoardNode(board, kind, zone, az);
  const edges = [
    ['alb1', 'ecs1'],
    ['rds1', 'ecs1'],
    ['ecs2', 'alb2'],
  ];
  for (const i of order) board = connectBoardNodes(board, edges[i][0], edges[i][1]);
  return board;
}

// 公開する例は架空の役割と連番だけを使う。
export const denseEdges = [
  ['user1', 'alb1'],
  ['user1', 'alb2'],
  ['alb1', 'ecs1'],
  ['alb1', 'ecs2'],
  ['alb2', 'ecs3'],
  ['alb2', 'ecs4'],
  ['ecs1', 'rds1'],
  ['ecs2', 'rds1'],
  ['ecs3', 'rds2'],
  ['ecs4', 'rds2'],
  ['ecs1', 's31'],
  ['ecs2', 's32'],
  ['ecs3', 's33'],
  ['ecs4', 's31'],
];
export function denseBoard(variant: number, order: number[] = []): AWSBoard {
  let b = emptyAWSBoard();
  b = addBoardNode(b, 'user', 'external', 'both');
  for (let i = 0; i < 2; i++)
    b = addBoardNode(b, 'alb', 'public', variant === 0 ? 'both' : i === 0 ? 'a' : 'c');
  for (let i = 0; i < 4; i++)
    b = addBoardNode(
      b,
      'ecs',
      'application',
      variant === 0 ? (i < 2 ? 'a' : 'c') : i % 2 ? 'c' : 'a',
    );
  for (let i = 0; i < 2; i++) b = addBoardNode(b, 'rds', 'data', i === 0 ? 'a' : 'c');
  for (let i = 0; i < 3; i++) b = addBoardNode(b, 's3', 'service', 'both');
  for (const i of order) b = connectBoardNodes(b, denseEdges[i][0], denseEdges[i][1]);
  return b;
}
