import sample from '../../examples/agreement-order.infra?raw';
import { parseDSL } from '../core/parser.js';
import { mountAgreement } from './view.js';
import './style.css';
import './icons.js';

const model = parseDSL(sample).diagram;
const root = document.querySelector<HTMLElement>('#agreement-root');
if (!root) throw new Error('合意用画面の表示先がありません。');
if (model?.agreement) mountAgreement(root, model.agreement, model.title);
else root.textContent = '合意用の設計を読み込めませんでした。';
