import { mountAWSBoard } from './view.js';
import './style.css';
import '../compare/style.css';
const root = document.querySelector<HTMLElement>('#aws-board');
if (!root) throw new Error('AWS 構成図の表示先がありません。');
mountAWSBoard(root);
