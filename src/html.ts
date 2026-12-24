export const esc = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (s) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[s]!,
  );
/** data-action で操作を、data-focus で描き直した後のフォーカスの戻り先を示す。 */
export const button = (text: string, action: string, attrs = '') =>
  `<button type="button" data-action="${esc(action)}" data-focus="${esc(action)}" ${attrs}>${esc(text)}</button>`;
