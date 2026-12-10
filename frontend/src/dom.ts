// Small helpers for building the page by hand.
//
// Text always goes in as text nodes. Nothing in this app parses a string as
// HTML, so a name or a transcript line can never turn into markup.

type Child = Node | string | number | false | null | undefined;

type Attrs = Record<string, string | number | boolean | null | undefined | EventListener>;

/** Make an element. `class`, `data-*`, `aria-*` and friends are attributes; `on*` are listeners. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (typeof value === "function") {
      el.addEventListener(name.replace(/^on/, ""), value);
    } else if (value === true) {
      el.setAttribute(name, "");
    } else {
      el.setAttribute(name, String(value));
    }
  }
  add(el, ...children);
  return el;
}

export function add(el: Element, ...children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

const SVG = "http://www.w3.org/2000/svg";

export function svg(
  tag: string,
  attrs: Record<string, string | number> = {},
  ...children: SVGElement[]
): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
  el.append(...children);
  return el;
}

/** A pennant: the flag the clips plant on a tactic. Hollow when no clip has been drafted yet. */
export function pennant(hollow = false): SVGElement {
  return svg(
    "svg",
    { viewBox: "0 0 18 14", class: hollow ? "pennant hollow" : "pennant", "aria-hidden": "true" },
    svg("path", { d: "M1.5 1.5 L16.5 7 L1.5 12.5 Z" }),
  );
}

/** Replace what is inside `root`, keeping the keyboard focus on the same control if it survives. */
export function redraw(root: Element, ...children: Child[]): void {
  const active = document.activeElement;
  const key =
    active instanceof HTMLElement && root.contains(active) ? active.dataset["fk"] : undefined;
  root.replaceChildren();
  add(root, ...children);
  if (key !== undefined) {
    const again = root.querySelector<HTMLElement>(`[data-fk="${CSS.escape(key)}"]`);
    again?.focus({ preventScroll: true });
  }
}

/** 75.2 -> "1:15" */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** 19.89 -> "19.9 s" */
export function secs(seconds: number): string {
  return `${seconds.toFixed(1)} s`;
}

/** "144.03" seconds -> "2 min 24 s" */
export function long(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s} s`;
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  if (hours > 0) return `${hours} h ${minutes} min`;
  return s % 60 === 0 ? `${minutes} min` : `${minutes} min ${s % 60} s`;
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "01-the-ticking-clock" -> "01" */
export function clipNumber(id: string): string {
  return id.split("-")[0] ?? id;
}

export const reducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Is the person typing somewhere? Shortcuts stay quiet if so. */
export function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.matches("input, textarea, select");
}

// --- What the page may remember -------------------------------------------------
//
// Only the approver's name and view preferences. Never transcript words,
// redactions or anything the leak check heard.

const NAME = "baitreel.approver";

export function savedName(): string {
  try {
    return localStorage.getItem(NAME) ?? "";
  } catch {
    return "";
  }
}

export function saveName(name: string): void {
  try {
    localStorage.setItem(NAME, name);
  } catch {
    // Private windows may refuse. The name is then asked for again next time.
  }
}
