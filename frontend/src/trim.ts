// Trimming a catch: pick the word the clip starts on, the word the replayed
// quote starts on, and the word it all ends on.
//
// The page only measures and shows. The server builds the clip, snaps the
// edges so no bleeped run is cut in half, and has the last word on limits.

import { api } from "./api";
import type { Catch, ClipWindow, Line, Word, WordRef } from "./api";
import { clock, h, redraw, secs } from "./dom";
import type { Room } from "./room";
import { fail } from "./ui";
import { Words } from "./words";

type Edge = "first" | "quote" | "last";

// The breathing room the server adds around the words (draft.py: LEAD_IN, TAIL),
// the slack it allows over a limit, and the shortest replay it accepts.
const LEAD_IN = 0.15;
const TAIL = 0.3;
const SLACK = LEAD_IN + TAIL;
const SHORTEST_REPLAY = 0.8;
const AROUND = 2; // lines of the call shown before and after the clip

const EDGES: { edge: Edge; label: string; help: string }[] = [
  { edge: "first", label: "Clip starts", help: "the first word the viewer hears" },
  { edge: "quote", label: "Replay starts", help: "the first word of the line that is played again" },
  { edge: "last", label: "Clip ends", help: "the last word of the call in the clip" },
];

const same = (a: WordRef, b: WordRef): boolean => a.segment === b.segment && a.word === b.word;
const before = (a: WordRef, b: WordRef): boolean =>
  a.segment < b.segment || (a.segment === b.segment && a.word <= b.word);

export class Trim {
  readonly root = h("div", { class: "trim" });
  private readonly words: Words;
  private readonly tools = h("div", { class: "tools", role: "radiogroup", "aria-label": "Which edge to move" });
  private readonly measures = h("div", { class: "measures" });
  private readonly actions = h("div", { class: "row wrap" });
  private item: Catch | null = null;
  private base = "";
  private window: ClipWindow | null = null;
  private tool: Edge = "first";
  private earlier = AROUND;
  private later = AROUND;
  private sending = false;
  private laid = false;

  constructor(private readonly room: Room) {
    this.words = new Words("The call around this clip. Pick a word to move the chosen edge.", {
      pick: (ref) => this.pick(ref),
      mark: (ref, word) => this.mark(ref, word),
      describe: (ref, word) => this.describe(ref, word),
      listen: (line) => this.room.recording.playFrom(line.start),
    });
  }

  show(item: Catch): void {
    const base = `${item.id}|${JSON.stringify(item.window)}`;
    this.item = item;
    if (base !== this.base) {
      this.base = base;
      this.window = item.window ? structuredClone(item.window) : null;
      this.earlier = AROUND;
      this.later = AROUND;
      this.tool = "first";
    }
    this.build();
  }

  private lineOf(id: number): Line | undefined {
    return this.room.detail.lines.find((line) => line.id === id);
  }

  private wordAt(ref: WordRef): Word | undefined {
    return this.lineOf(ref.segment)?.words[ref.word];
  }

  private build(): void {
    const item = this.item;
    const window = this.window;
    if (item === null) return;
    if (window === null) {
      this.laid = false;
      redraw(this.root, h("p", { class: "muted" }, "This clip's words could not be matched to the transcript, so it cannot be trimmed."));
      return;
    }
    const lines = this.room.detail.lines;
    const from = Math.max(lines.findIndex((line) => line.id === window.first.segment) - this.earlier, 0);
    const lastIndex = lines.findIndex((line) => line.id === window.last.segment);
    const to = Math.min((lastIndex < 0 ? lines.length - 1 : lastIndex) + this.later, lines.length - 1);
    const shown = lines.slice(from, to + 1);
    this.words.show(shown);

    this.drawTools(window);
    this.drawMeasures(item, window);

    const more = (label: string, fk: string, grow: () => void, possible: boolean) =>
      h(
        "button",
        {
          type: "button",
          class: "link more",
          "data-fk": fk,
          disabled: !possible,
          onclick: () => {
            grow();
            this.build();
          },
        },
        label,
      );

    if (!this.laid) {
      this.laid = true;
      this.root.replaceChildren(
        h(
          "p",
          { class: "hint" },
          "Choose an edge, then pick the word it should sit on. Edges snap to whole words, and a bleeped detail is never cut in half.",
        ),
        this.tools,
        h("div", { class: "more-row", "data-slot": "earlier" }),
        this.words.root,
        h("div", { class: "more-row", "data-slot": "later" }),
        this.measures,
        this.actions,
      );
    }
    const earlier = this.root.querySelector('[data-slot="earlier"]');
    const later = this.root.querySelector('[data-slot="later"]');
    if (earlier) redraw(earlier, more("Show earlier lines", "earlier", () => (this.earlier += 3), from > 0));
    if (later) redraw(later, more("Show later lines", "later", () => (this.later += 3), to < lines.length - 1));
  }

  private drawTools(window: ClipWindow): void {
    redraw(
      this.tools,
      ...EDGES.map(({ edge, label, help }) => {
        const ref = window[edge];
        const word = this.wordAt(ref);
        return h(
          "button",
          {
            type: "button",
            role: "radio",
            class: `tool ${edge}`,
            "aria-checked": String(this.tool === edge),
            "data-fk": `tool-${edge}`,
            title: `Move ${help}`,
            onclick: () => {
              this.tool = edge;
              this.build();
            },
          },
          h("span", { class: "tool-name" }, label),
          h("span", { class: "tool-word" }, word ? `“${word.text}”` : "?"),
          h("span", { class: "tool-time" }, word ? clock(edge === "last" ? word.end : word.start) : ""),
        );
      }),
    );
  }

  /** How long the clip's play and replay would be, the way the server counts them. */
  private measure(window: ClipWindow): { play: number; replay: number; from: number; to: number } | null {
    const first = this.wordAt(window.first);
    const quote = this.wordAt(window.quote);
    const last = this.wordAt(window.last);
    if (!first || !quote || !last) return null;
    const from = Math.max(first.start - LEAD_IN, 0);
    const to = Math.min(last.end + TAIL, this.room.detail.bait.duration);
    const quoteFrom = Math.max(quote.start - LEAD_IN, from);
    return { play: to - from, replay: to - quoteFrom, from, to };
  }

  private problem(window: ClipWindow): string {
    const { limits } = this.room.detail;
    if (!before(window.first, window.quote) || !before(window.quote, window.last)) {
      return "The clip has to start before the replay does, and the replay before the end.";
    }
    const m = this.measure(window);
    if (m === null) return "One of those words is not in the transcript.";
    if (m.play > limits.max_play + SLACK) {
      return `The clip can play at most ${Math.round(limits.max_play)} seconds of the call. Start later or end sooner.`;
    }
    if (m.replay > limits.max_quote + SLACK) {
      return `The replayed line can be at most ${Math.round(limits.max_quote)} seconds long. Start the replay later.`;
    }
    if (m.replay < SHORTEST_REPLAY) return "The replayed line is too short to follow.";
    return "";
  }

  private drawMeasures(item: Catch, window: ClipWindow): void {
    const { limits } = this.room.detail;
    const m = this.measure(window);
    const meter = (label: string, value: number, limit: number) => {
      const over = value > limit + SLACK;
      const fill = h("div", { class: "fill" });
      fill.style.width = `${Math.min((value / limit) * 100, 100)}%`;
      return h(
        "div",
        { class: over ? "measure over" : "measure" },
        h("p", null, h("span", null, label), h("b", null, secs(value)), h("span", { class: "muted" }, `limit ${Math.round(limit)} s`)),
        h("div", { class: "bar" }, fill),
      );
    };
    const changed = JSON.stringify(window) !== JSON.stringify(item.window);
    const problem = this.problem(window);
    redraw(
      this.measures,
      m ? meter("Plays", m.play, limits.max_play) : null,
      m ? meter("Replays", m.replay, limits.max_quote) : null,
      problem ? h("p", { class: "problem", role: "alert" }, problem) : null,
    );
    const locked = item.status !== "draft";
    redraw(
      this.actions,
      h(
        "button",
        {
          type: "button",
          class: "primary",
          "data-fk": "apply-trim",
          disabled: !changed || problem !== "" || this.sending || locked,
          onclick: () => void this.apply(),
        },
        this.sending ? "Trimming" : "Apply the trim",
      ),
      h(
        "button",
        {
          type: "button",
          "data-fk": "reset-trim",
          disabled: !changed || this.sending,
          onclick: () => {
            this.window = item.window ? structuredClone(item.window) : null;
            this.build();
          },
        },
        "Undo changes",
      ),
      m
        ? h(
            "button",
            {
              type: "button",
              "data-fk": "hear-trim",
              title: "Play this stretch of the recording, before any bleeps",
              onclick: () => this.room.recording.playRange(m.from, m.to),
            },
            "Listen to this stretch",
          )
        : null,
      changed && problem === "" && !locked
        ? h("p", { class: "hint grow" }, "Applying renders the clip again (about half a minute) and it must be played through again.")
        : null,
    );
  }

  private pick(ref: WordRef): void {
    const window = this.window;
    const item = this.item;
    if (window === null || item === null || item.status !== "draft") return;
    // Snap out of a bleeped run, the way the server will.
    const key = this.wordAt(ref)?.redaction;
    const run = key ? this.room.detail.redactions.find((r) => r.key === key) : undefined;
    let to = ref;
    if (run) to = { segment: ref.segment, word: this.tool === "last" ? run.last_word : run.first_word };
    window[this.tool] = to;
    // Starting the clip after the replay drags the replay along; the same at the other end.
    if (this.tool === "first" && !before(window.first, window.quote)) window.quote = { ...to };
    if (this.tool === "quote" && !before(window.first, window.quote)) window.first = { ...to };
    this.build();
  }

  private mark(ref: WordRef, word: Word): string {
    const window = this.window;
    if (window === null) return "";
    const classes: string[] = [];
    const inside = before(window.first, ref) && before(ref, window.last);
    classes.push(inside ? "in" : "out");
    if (inside && before(window.quote, ref)) classes.push("tactic");
    if (word.redaction) classes.push("detail");
    if (same(ref, window.first)) classes.push("edge-first");
    if (same(ref, window.quote)) classes.push("edge-quote");
    if (same(ref, window.last)) classes.push("edge-last");
    return classes.join(" ");
  }

  private describe(ref: WordRef, word: Word): string {
    const window = this.window;
    if (window === null) return "";
    const notes: string[] = [];
    if (same(ref, window.first)) notes.push("the clip starts here");
    if (same(ref, window.quote)) notes.push("the replay starts here");
    if (same(ref, window.last)) notes.push("the clip ends here");
    if (word.redaction) notes.push("bleeped");
    return notes.join(", ");
  }

  private async apply(): Promise<void> {
    const item = this.item;
    const window = this.window;
    if (item === null || window === null || this.sending) return;
    this.sending = true;
    this.build();
    try {
      const next = await api.edit(this.room.detail.bait.id, item.id, { window });
      this.sending = false;
      this.room.replace(next, "trim");
    } catch (error) {
      this.sending = false;
      this.build();
      fail(error);
    }
  }
}
