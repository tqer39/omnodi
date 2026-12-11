import { mountAgreementEditor } from './editor.js';
import './style.css';
import './editor.css';

const root = document.querySelector<HTMLElement>('#flow-editor');
if (!root) throw new Error('編集画面の表示先がありません。');
mountAgreementEditor(root);
