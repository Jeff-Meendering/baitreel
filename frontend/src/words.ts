// Transcript lines whose words can be picked: used to trim a clip and in the
// Redaction Room.
//
// The whole transcript is one stop for the Tab key. Inside it the arrow keys
// move from word to word, and Enter or Space picks the word.

import type { Line, Word, WordRef } from "./api";
import { clock, h } from "./dom";

export interface WordsHost {
  /** A word was clicked, or chosen with Enter or Space. `extend` is true with Shift held. */
  pick(ref: WordRef, extend: boolean): void;
  /** The mouse was dragged from a picked word onto this one. */
  drag?(ref: WordRef): void;
  /** Classes for a word, such as "detail" or "sel". */
  mark(ref: WordRef, word: Word): string;
  /** Extra words for screen readers and the tooltip, such as "bleeped as a name". */
  describe?(ref: WordRef, word: Word): string;
  /** The mouse button came up after picking or dragging. */
  settled?(): void;
  /** The time at the start of a line was clicked. */
  listen(line: Line): void;
  /** Classes for a whole line. */
  markLine?(line: Line): string;
}

const SPEAKERS: Record<string, string> = { scammer: "Scammer", target: "Scambaiter" };

export class Words {
  readonly root: HTMLElement;
  private lines: Line[] = [];
  private shape = "";
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private readonly rows = new Map<number, HTMLElement>();
  private focus: WordRef | null = null;
  private dragging = false;
  private speaking: HTMLButtonElement | null = null;

  constructor(
    label: string,
    private readonly host: WordsHost,
  ) {
    this.root = h("div", { class: "transcript", role: "group", "aria-label": label, "data-keys": "own" });
    this.root.addEventListener("keydown", (event) => this.key(event));
    this.root.addEventListener("mousedown", (event) => {
      const ref = this.refOf(event.target);
      if (ref === null || event.button !== 0) return;
      this.dragging = true;
      this.setFocus(ref, true);
      this.host.pick(ref, event.shiftKey);
      event.preventDefault(); // no text selection while dragging across words
    });
    this.root.addEventListener("mouseover", (event) => {
      if (!this.dragging || this.host.drag === undefined) return;
      const ref = this.refOf(event.target);
      if (ref !== null) this.host.drag(ref);
    });
    // Clicks that did not come from a mouse: a screen reader, or voice control.
    this.root.addEventListener("click", (event) => {
      const ref = this.refOf(event.target);
      if (ref !== null && event.detail === 0) this.host.pick(ref, event.shiftKey);
    });
    window.addEventListener("mouseup", () => {
      if (!this.dragging) return;
      this.dragging = false;
      this.host.settled?.();
    });
  }

  /** Is the mouse button still down on the words? */
  get held(): boolean {
    return this.dragging;
  }

  /** The button for a word, if it is on screen. */
  buttonFor(ref: WordRef): HTMLElement | undefined {
    return this.buttons.get(Words.key(ref));
  }

  private static key(ref: WordRef): string {
    return `${ref.segment}:${ref.word}`;
  }

  private refOf(target: EventTarget | null): WordRef | null {
    if (!(target instanceof Element)) return null;
    const button = target.closest<HTMLElement>("button.w");
    if (button === null) return null;
    return { segment: Number(button.dataset["line"]), word: Number(button.dataset["word"]) };
  }

  /**
   * Show these lines. Call again whenever the bait's data is fetched again:
   * the words are only laid out afresh if they are different words, but the
   * marks are always painted from the newest data.
   */
  show(lines: Line[]): void {
    const shape = JSON.stringify(lines.map((line) => [line.id, line.speaker, line.words.map((word) => word.text)]));
    this.lines = lines;
    if (shape === this.shape) {
      this.paint();
      return;
    }
    this.shape = shape;
    this.buttons.clear();
    this.rows.clear();
    const rows = lines.map((line) => {
      const who = SPEAKERS[line.speaker];
      const words = h("div", { class: "words" });
      if (who) words.append(h("span", { class: `who ${line.speaker}` }, who), " ");
      line.words.forEach((word, i) => {
        const button = h(
          "button",
          { type: "button", class: "w", tabindex: -1, "data-line": line.id, "data-word": i },
          word.text,
        );
        this.buttons.set(Words.key({ segment: line.id, word: i }), button);
        words.append(button, " ");
      });
      const row = h(
        "div",
        { class: "line" },
        h(
          "button",
          {
            type: "button",
            class: "at",
            title: "Listen to the recording from here",
            "aria-label": `Listen to the recording from ${clock(line.start)}`,
            onclick: () => this.host.listen(line),
          },
          clock(line.start),
        ),
        words,
      );
      this.rows.set(line.id, row);
      return row;
    });
    this.root.replaceChildren(...rows);
    if (this.focus === null || !this.buttons.has(Words.key(this.focus))) {
      const first = lines.find((line) => line.words.length > 0);
      this.focus = first ? { segment: first.id, word: 0 } : null;
    }
    this.paint();
  }

  /** Set every word's marks again, after a selection or the data changed. */
  paint(): void {
    for (const line of this.lines) {
      const row = this.rows.get(line.id);
      if (row) row.className = `line ${this.host.markLine?.(line) ?? ""}`.trim();
      line.words.forEach((word, i) => {
        const ref = { segment: line.id, word: i };
        const button = this.buttons.get(Words.key(ref));
        if (button === undefined) return;
        button.className = `w ${this.host.mark(ref, word)}${button === this.speaking ? " now" : ""}`.trim();
        const more = this.host.describe?.(ref, word) ?? "";
        if (more) {
          button.title = more;
          button.setAttribute("aria-label", `${word.text}, ${more}`);
        } else {
          button.removeAttribute("title");
          button.removeAttribute("aria-label");
        }
        const here = this.focus !== null && this.focus.segment === line.id && this.focus.word === i;
        button.tabIndex = here ? 0 : -1;
      });
    }
  }

  /** Mark the word being spoken as the recording plays. Pass null when it stops. */
  now(seconds: number | null): void {
    let found: HTMLButtonElement | null = null;
    if (seconds !== null) {
      for (const line of this.lines) {
        if (seconds < line.start - 0.5 || seconds > line.end + 0.5) continue;
        const index = line.words.findIndex((word) => seconds >= word.start && seconds < word.end + 0.05);
        if (index >= 0) found = this.buttons.get(Words.key({ segment: line.id, word: index })) ?? null;
      }
    }
    if (found === this.speaking) return;
    this.speaking?.classList.remove("now");
    found?.classList.add("now");
    this.speaking = found;
  }

  private setFocus(ref: WordRef, move: boolean): void {
    const old = this.focus ? this.buttons.get(Words.key(this.focus)) : undefined;
    const next = this.buttons.get(Words.key(ref));
    if (next === undefined) return;
    if (old) old.tabIndex = -1;
    next.tabIndex = 0;
    this.focus = ref;
    if (move) next.focus({ preventScroll: false });
  }

  /** Bring a line into view and flash it. */
  reveal(lineId: number): void {
    const row = this.rows.get(lineId);
    if (row === undefined) return;
    row.scrollIntoView({ block: "center", behavior: "auto" });
    row.classList.remove("flash");
    void row.offsetWidth; // start the flash again if it was already running
    row.classList.add("flash");
  }

  private key(event: KeyboardEvent): void {
    const at = this.refOf(event.target);
    if (at === null || event.ctrlKey || event.metaKey || event.altKey) return;
    const index = this.lines.findIndex((line) => line.id === at.segment);
    const line = this.lines[index];
    if (line === undefined) return;
    let to: WordRef | null = null;
    switch (event.key) {
      case "ArrowRight":
        if (at.word + 1 < line.words.length) to = { segment: at.segment, word: at.word + 1 };
        else to = this.edge(index + 1, 1, "first");
        break;
      case "ArrowLeft":
        if (at.word > 0) to = { segment: at.segment, word: at.word - 1 };
        else to = this.edge(index - 1, -1, "last");
        break;
      case "ArrowDown":
        to = this.edge(index + 1, 1, "first");
        break;
      case "ArrowUp":
        to = this.edge(index - 1, -1, "first");
        break;
      case "Home":
        to = { segment: at.segment, word: 0 };
        break;
      case "End":
        to = { segment: at.segment, word: line.words.length - 1 };
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        this.host.pick(at, event.shiftKey);
        return;
      default:
        return;
    }
    event.preventDefault();
    if (to === null) return;
    this.setFocus(to, true);
    if (event.shiftKey) this.host.pick(to, true);
  }

  /** The first or last word of the nearest line with words, looking in one direction. */
  private edge(index: number, step: 1 | -1, which: "first" | "last"): WordRef | null {
    for (let i = index; i >= 0 && i < this.lines.length; i += step) {
      const line = this.lines[i];
      if (line && line.words.length > 0) {
        return { segment: line.id, word: which === "first" ? 0 : line.words.length - 1 };
      }
    }
    return null;
  }
}
