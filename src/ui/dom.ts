export const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
export function el(tag: string, className = '', text = ''): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}
/** Only touches the page when something changed, which keeps phones cool. */
export function setText(node: HTMLElement, text: string) { if (node.textContent !== text) node.textContent = text; }
