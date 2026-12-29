/** Petits outils pour construire l'interface. */
export const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const button = (id: string) => el<HTMLButtonElement>(id);
export const input = (id: string) => el<HTMLInputElement>(id);

type Props = { class?: string; label?: string; style?: string; onclick?: () => void };

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: (Node | string | null)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.label) node.setAttribute('aria-label', props.label);
  if (props.style) node.style.cssText = props.style;
  if (props.onclick) node.onclick = props.onclick;
  node.append(...children.filter((c) => c !== null));
  return node;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
export const percent = (part: number, whole: number) => (whole ? Math.floor((part * 100) / whole) : 0);
