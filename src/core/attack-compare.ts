import type { AgreementSide } from './agreement-compare.js';
import {
  agreementAttackUnread,
  boardAttack,
  boardAttackUnread,
  chapterAttack,
  reachText,
  type AttackReach,
} from './attack-reach.js';
import { boardNodes, type AWSBoard } from './aws-board.js';
import {
  absentAfter,
  absentBefore,
  labelWithId,
  type CompareItem,
  type CompareStatus,
  type Comparison,
} from './comparison.js';
import { checkStatusLabels, type CheckResult } from './inspection.js';

/** 比べる片方の判定。鍵は、2 つの図で同じ部品を指すもの。 */
interface Side {
  /** 図にあるすべての部品の名前。機密データの印だけが変わった部品を見分ける。 */
  names: Map<string, string>;
  label: (id: string) => string;
  reaches: Map<string, { reach: AttackReach; result: CheckResult }>;
  others: CheckResult[];
}

/** 「問題なし」の図の、届くまでの台数の幅。届く経路がなければ、どこまでも届かないとみなす。 */
const passRange = (reach: AttackReach) => ({
  least: reach.least ?? Infinity,
  most: reach.most ?? Infinity,
});
/** 言い切れる台数だけを比べる。減ったかどうかを取り違えるおそれがあれば、判断できないにする。 */
function reachStatus(before: AttackReach, after: AttackReach): CompareStatus {
  if (before.status === 'unknown' || after.status === 'unknown') return 'unknown';
  if (before.status !== after.status) return after.status === 'fail' ? 'worse' : 'better';
  if (before.status === 'fail') {
    if (before.count === after.count) return 'same';
    if (after.count! < before.count!) return 'worse';
    // 線だけでは 1 台でも、分からない部品しだいで 0 台のままかもしれない。
    return after.least === after.count ? 'better' : 'unknown';
  }
  const [a, b] = [before, after].map(passRange);
  if (b.most < a.least) return 'worse';
  if (b.least > a.most) return 'better';
  return a.least === b.least && a.least === a.most && b.least === b.most ? 'same' : 'unknown';
}
const rangeText = (reach: AttackReach) => {
  const { least, most } = passRange(reach);
  if (least === Infinity) return '届く経路なし';
  return least === most ? `${least} 台` : `${least} 台以上（図からは 1 つに決まらない）`;
};
const reachDetails = (reach: AttackReach) => ({
  status: reach.status,
  ...(reach.count === undefined ? {} : { count: reach.count }),
  ...(reach.status === 'pass' && reach.least !== undefined ? { atLeast: reach.least } : {}),
});

function reachItem(key: string, sides: [Side, Side]): CompareItem {
  const found = sides.map((s) => s.reaches.get(key));
  const [x, y] = found;
  const name = (sides[1].names.get(key) ?? sides[0].names.get(key))!;
  const absent = [absentBefore, absentAfter];
  const texts = found.map((f, i) =>
    f ? reachText(f.reach) : sides[i].names.has(key) ? '機密データと書かれていない' : absent[i],
  );
  const said = found.map((f) => f && `${checkStatusLabels[f.reach.status]}。${f.result.note}`);
  const notes =
    said[0] && said[0] === said[1]
      ? [`両方の図：${said[0]}`]
      : said.flatMap((text, i) => (text ? [`${i ? '修正後' : '修正前'}：${text}`] : []));
  let status: CompareStatus;
  const more: Record<string, string[]> = {};
  if (x && y) {
    status = reachStatus(x.reach, y.reach);
    if (x.reach.status === 'pass' && y.reach.status === 'pass' && status !== 'same')
      notes.unshift(
        `乗っ取る台数の最小：修正前 ${rangeText(x.reach)}・修正後 ${rangeText(y.reach)}`,
      );
    else if (x.reach.status === 'fail' && y.reach.status === 'fail' && status === 'unknown')
      notes.unshift('修正後も、図から分からない部品しだいで、もっと少ない台数で届くおそれがある');
    // 台数が同じ「問題あり」でも、届く道が増えたことは隠さない。
    if (x.reach.status === 'fail' && y.reach.status === 'fail') {
      const footholds = (y.reach.footholds ?? []).filter((id) => !x.reach.footholds?.includes(id));
      // 名前を変えただけの部品を、増えたと数えない。
      const openings = [...(y.reach.openings ?? [])].flatMap(([id, why]) =>
        x.reach.openings?.has(id) ? [] : [why],
      );
      if (openings.length) {
        notes.unshift(`修正後の図で増えた、線のない届き方：${openings.join('／')}`);
        more.addedOpenings = openings;
      }
      if (footholds.length) {
        notes.unshift(
          `修正後の図で増えた、1 台で届くとみなす足がかり：${footholds.map((id) => sides[1].label(id)).join('、')}`,
        );
        more.addedFootholds = footholds;
      }
    }
  } else if (sides.every((s) => s.names.has(key))) {
    // 印を外しただけの図を、届かなくなったと取り違えない。
    status = 'unknown';
    notes.unshift('片方の図でだけ機密データになっているため、台数を比べられない');
  } else if (y && y.reach.status !== 'pass') {
    status = y.reach.status === 'fail' ? 'worse' : 'unknown';
    notes.unshift('修正後の図で足した機密データ');
  } else status = 'only';
  return {
    id: `attack:${(y ?? x)!.reach.target}`,
    label: `${name}に届くまでに乗っ取る台数`,
    status,
    before: texts[0],
    after: texts[1],
    notes,
    components: [...new Set(found.flatMap((f) => f?.result.components ?? []))],
    details: {
      ...(x ? { beforeReach: reachDetails(x.reach) } : {}),
      ...(y ? { afterReach: reachDetails(y.reach) } : {}),
      ...more,
    },
  };
}
/** 点検で判断できない項目は、2 つの図で同じでも「変わらない」とは言わない。 */
function otherItems(sides: [Side, Side]): CompareItem[] {
  // 合意用の図の ID と名前には章が入るので、項目の種類で対応させる。
  const kind = (r: CheckResult) => r.id.split(':')[0];
  const kinds = new Set(sides.flatMap((s) => s.others.map(kind)));
  return [...kinds].map((id) => {
    const found = sides.map((s) => s.others.find((r) => kind(r) === id));
    const [before, after] = found.map((r) => (r ? '判断できない' : '当てはまらない'));
    return {
      id,
      label: otherLabels[id],
      status: 'unknown',
      before,
      after,
      notes: found.flatMap((r, i) => (r ? [`${i ? '修正後' : '修正前'}：${r.note}`] : [])),
      components: [...new Set(found.flatMap((r) => r?.components ?? []))],
    };
  });
}
const otherLabels: Record<string, string> = {
  attack: '機密データに届くまでに乗っ取る台数',
  'attack-trust': '信頼の段階が書かれていない部品',
  'attack-data': '機密データを置くかが分からない部品',
};
// 部品名の改行で、結果の行が増えたように見せない。
const oneLine = (text: string) => text.replace(/[\p{Cc}\u2028\u2029]/gu, ' ');
function withAttack(comparison: Comparison, unread: string[], sides: [Side, Side]): Comparison {
  const tail = (list: string[]) => `／読まなかったもの：${list.join('、')}`;
  const all = [...comparison.unread, ...unread];
  const keys = new Set(sides.flatMap((s) => [...s.reaches.keys()]));
  return {
    ...comparison,
    unread: all,
    scope: `${comparison.scope.slice(0, -tail(comparison.unread).length)}、機密データに届くまでに乗っ取る台数${tail(all)}`,
    items: [
      ...comparison.items,
      ...[...[...keys].map((key) => reachItem(key, sides)), ...otherItems(sides)].map((i) => ({
        ...i,
        label: oneLine(i.label),
        notes: i.notes.map(oneLine),
      })),
    ],
  };
}

/** AWS 構成図の比較に、機密データに届くまでの台数の増減を足す。選んだときだけ呼ぶ。 */
export function compareBoardAttack(
  comparison: Comparison,
  before: AWSBoard,
  after: AWSBoard,
): Comparison {
  const side = (board: AWSBoard): Side => {
    const nodes = boardNodes(board);
    const key = (id: string) => `${id}/${nodes.find((n) => n.id === id)!.kind}`;
    const { reaches, others } = boardAttack(board);
    return {
      label: (id) => labelWithId(nodes, id),
      names: new Map(nodes.map((n) => [key(n.id), labelWithId(nodes, n.id)])),
      reaches: new Map(reaches.map((r) => [key(r.reach.target), r])),
      others,
    };
  };
  return withAttack(comparison, boardAttackUnread, [side(before), side(after)]);
}
/** 合意用の 2 つの章の比較に、機密データに届くまでの台数の増減を足す。選んだときだけ呼ぶ。 */
export function compareAgreementAttack(
  comparison: Comparison,
  before: AgreementSide,
  after: AgreementSide,
): Comparison {
  const side = ({ agreement, chapter }: AgreementSide): Side => {
    const parts = agreement.components.filter((c) => chapter.components.includes(c.id));
    const { reaches, others } = chapterAttack(agreement, chapter);
    return {
      label: (id) => labelWithId(parts, id),
      names: new Map(parts.map((c) => [c.id, labelWithId(parts, c.id)])),
      reaches: new Map(reaches.map((r) => [r.reach.target, r])),
      others,
    };
  };
  return withAttack(comparison, agreementAttackUnread, [side(before), side(after)]);
}
