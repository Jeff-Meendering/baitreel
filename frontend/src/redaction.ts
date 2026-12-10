// The Redaction Room: every personal detail Baitreel bleeps in this call,
// with the original words shown so a person can check them. This is the only
// screen that shows those words, and they go nowhere else: not into the
// address bar, not into storage, not into the console.

import { api } from "./api";
import type { ClipWindow, Line, Redaction, RedactionChanges, Word, WordRef } from "./api";
import { clipNumber, clock, h, plural, redraw } from "./dom";
import { kindName } from "./room";
import type { Room } from "./room";
import { ask, fail, notify } from "./ui";
import { Words } from "./words";

const AROUND = 1.5; // seconds of the recording played either side of a redaction

interface Selection {
  segment: number;
  anchor: number;
  from: number;
  to: number;
}

export class RedactionRoom {
  readonly root = h("div", { class: "redaction-room" });
  private readonly list = h("section", { class: "bleeps", "aria-label": "Bleeped details" });
  private readonly picker = h("section", { class: "picker", "aria-label": "Words you have selected", hidden: true });
  private readonly words: Words;
  private selection: Selection | null = null;
  private kind = "name";
  private tactic = "";
  private sending = false;
  private forClip: string | null = null;
  private linesKey = "";
  private hearing: string | null = null; // the redaction whose moment was asked for
  private sounding: string | null = null; // the one shown as playing

  constructor(private readonly room: Room) {
    this.words = new Words(
      "The whole call. Select words on one line to bleep them or to make a clip.",
      {
        pick: (ref, extend) => this.pick(ref, extend),
        drag: (ref) => this.extend(ref),
        settled: () => {
          this.drawPicker();
          this.uncover();
        },
        mark: (ref, word) => this.mark(ref, word),
        describe: (_ref, word) => this.describe(word),
        listen: (line) => {
          this.hearing = null;
          this.room.recording.playFrom(line.start);
        },
        markLine: (line) => this.markLine(line),
      },
    );
    this.root.append(
      this.list,
      h(
        "section",
        { class: "call", "aria-label": "The whole call" },
        h(
          "header",
          { class: "call-head" },
          h("h2", null, "The whole call"),
          h(
            "p",
            { class: "lede" },
            "Black marker means bleeped. Missed one? Select the words: click the first, then shift-click the last on the same line, or drag across them. With the keyboard, move with the arrow keys and hold Shift to select.",
          ),
        ),
        this.words.root,
        this.picker,
      ),
    );
  }

  /** Draw the room. `clipId` is the catch the person came from, if any. */
  show(clipId: string | null): void {
    const { detail } = this.room;
    const arriving = clipId !== this.forClip;
    this.forClip = clipId;
    const key = JSON.stringify(detail.lines.map((line) => [line.id, line.words.length]));
    if (key !== this.linesKey) {
      this.linesKey = key;
      this.selection = null;
    }
    this.words.show(detail.lines);
    if (this.tactic === "") this.tactic = detail.tactics[0]?.id ?? "";
    this.drawList();
    this.drawPicker();
    if (arriving && clipId !== null) {
      const item = detail.catches.find((c) => c.id === clipId);
      if (item?.window) this.words.reveal(item.window.first.segment);
    }
  }

  // --- The list of what is bleeped ----------------------------------------------

  private drawList(): void {
    const { detail } = this.room;
    const all = [...detail.redactions].sort((a, b) => a.start - b.start);
    const checked = all.filter((r) => r.checked).length;
    const focus = this.forClip ? detail.catches.find((c) => c.id === this.forClip) : undefined;
    const items = all.map((r) => this.entry(r, focus !== undefined && focus.redactions.includes(r.key)));
    const removed = detail.removed.map((r) =>
      h(
        "li",
        { class: "removed" },
        h("span", { class: "at" }, clock(r.start)),
        h("span", { class: "said" }, r.original),
        h("span", { class: "kind" }, kindName(r.kind)),
        h(
          "button",
          {
            type: "button",
            "data-fk": `restore-${r.key}`,
            disabled: this.sending,
            onclick: () => void this.change({ restore: [r.key] }, "Bleeping it again."),
          },
          "Restore",
        ),
      ),
    );
    redraw(
      this.list,
      h("h2", null, "Bleeped details"),
      h(
        "p",
        { class: "lede" },
        all.length === 0
          ? "Baitreel found nothing to bleep in this call. Read the call on the right and mark anything it missed."
          : `${plural(all.length, "detail is", "details are")} bleeped in the audio and blacked out in the captions of every clip that reaches ${all.length === 1 ? "it" : "them"}. Listen to each one and tick it when the bleep covers the right words. ${checked} of ${all.length} checked.`,
      ),
      focus
        ? h(
            "p",
            { class: "focus-note" },
            `Details in catch ${clipNumber(focus.id)} are marked. `,
            h("button", { type: "button", class: "link", "data-fk": "back-to-catch", onclick: () => this.room.openCatch(focus.id) }, "Back to the catch"),
          )
        : null,
      h("ol", { class: "bleep-list" }, ...items),
      h(
        "p",
        { class: "hint" },
        "To change a bleep someone made by hand, remove it and add it again with the right words.",
      ),
      removed.length
        ? h(
            "div",
            { class: "removed-box" },
            h("h3", null, "No longer bleeped"),
            h("p", { class: "hint" }, "A person said these are not personal details. Clips play them out loud."),
            h("ul", { class: "removed-list" }, ...removed),
          )
        : null,
    );
  }

  private entry(r: Redaction, inFocus: boolean): HTMLElement {
    const tick = h("input", { type: "checkbox", "data-fk": `check-${r.key}`, checked: r.checked });
    tick.addEventListener("change", () => void this.check(r, tick.checked));
    const where: (Node | string)[] =
      r.catches.length === 0
        ? ["Not in any catch."]
        : [
            "In ",
            ...r.catches.flatMap((id, i) => [
              i > 0 ? ", " : "",
              h("button", { type: "button", class: "link", "data-fk": `go-${r.key}-${id}`, onclick: () => this.room.openCatch(id) }, `catch ${clipNumber(id)}`),
            ]),
            ".",
          ];
    return h(
      "li",
      { class: `bleep${r.checked ? " checked" : ""}${inFocus ? " focus" : ""}`, "data-key": r.key },
      h(
        "div",
        { class: "bleep-main" },
        h("span", { class: "at" }, clock(r.start)),
        h("span", { class: "said" }, r.original),
        h("span", { class: "kind" }, kindName(r.kind)),
        h("label", { class: "check" }, tick, "Checked"),
      ),
      h(
        "p",
        { class: "bleep-meta" },
        r.source === "manual" ? "Added by a person. " : "Found by Baitreel. ",
        ...where,
      ),
      h(
        "div",
        { class: "row wrap" },
        h(
          "button",
          {
            type: "button",
            "data-fk": `hear-${r.key}`,
            "data-hear": r.key,
            title: "Hear the recording around this detail, without the bleep",
            onclick: () => this.hear(r),
          },
          this.sounding === r.key ? "Stop" : "Play this moment",
        ),
        h(
          "button",
          { type: "button", class: "quiet", "data-fk": `find-${r.key}`, onclick: () => this.words.reveal(r.segment) },
          "Show in the call",
        ),
        h(
          "button",
          { type: "button", class: "quiet", "data-fk": `remove-${r.key}`, disabled: this.sending, onclick: () => void this.remove(r) },
          "Not a personal detail",
        ),
      ),
    );
  }

  private hear(r: Redaction): void {
    const { recording } = this.room;
    if (this.hearing === r.key && recording.playing) {
      recording.pause();
      return;
    }
    this.hearing = r.key;
    recording.playRange(r.start - AROUND, r.end + AROUND);
  }

  /** The recording started, stopped or moved on: show which moment is playing, and the word. */
  tick(): void {
    const { recording } = this.room;
    this.words.now(recording.playing ? recording.time : null);
    const sounding = recording.playing ? this.hearing : null;
    if (sounding === this.sounding) return;
    this.sounding = sounding;
    for (const button of this.list.querySelectorAll<HTMLElement>("[data-hear]")) {
      button.textContent = button.dataset["hear"] === sounding ? "Stop" : "Play this moment";
    }
  }

  private async check(r: Redaction, checked: boolean): Promise<void> {
    r.checked = checked;
    this.drawList();
    try {
      await api.redact(this.room.detail.bait.id, checked ? { check: [r.key] } : { uncheck: [r.key] });
    } catch (error) {
      fail(error);
      await this.room.reload();
    }
  }

  private async remove(r: Redaction): Promise<void> {
    const where =
      r.catches.length === 0
        ? "No catch plays it at the moment."
        : `${plural(r.catches.length, "catch plays", "catches play")} it and will be rendered again.`;
    const sure = await ask({
      title: "Stop bleeping this?",
      body: [
        h("p", null, h("span", { class: "said" }, r.original)),
        `Clips will say these words out loud and show them in the captions. ${where} Only do this if it is not about a real person: not a name, a number, an address or anything else that could find someone.`,
      ],
      confirm: "It is not personal. Stop bleeping it",
      cancel: "Keep the bleep",
      danger: true,
    });
    if (sure === null) return;
    await this.change({ remove: [r.key] }, "No longer bleeped.");
  }

  /** Send a change, say what it did to the clips, and draw everything again. */
  private async change(changes: RedactionChanges, done: string): Promise<boolean> {
    if (this.sending) return false;
    this.sending = true;
    this.drawPicker();
    let ok = false;
    const before = new Map(this.room.detail.catches.map((item) => [item.id, item.leak.state]));
    const numbers = (ids: string[]) => ids.map((id) => clipNumber(id)).join(", ");
    try {
      const result = await api.redact(this.room.detail.bait.id, changes);
      ok = true;
      const aside = result.set_aside ?? [];
      const rebuilt = result.rebuilt.filter((id) => !result.taken_back.includes(id));
      if (result.taken_back.length > 0) {
        const one = result.taken_back.length === 1;
        const stillQueued = result.taken_back.some((id) => !aside.includes(id));
        notify(
          [
            h("strong", null, `${plural(result.taken_back.length, "keeper was", "keepers were")} taken back: ${numbers(result.taken_back)}. `),
            `${one ? "It" : "They"} would have played a detail you just bleeped, so the publish kit has been removed${stillQueued ? ` and the clip is back in the queue to be played and kept again` : ""}. If you already copied or posted ${one ? "it" : "them"}, that copy still says the detail out loud.`,
          ],
          "warning",
        );
      }
      if (aside.length > 0) {
        notify(
          [
            h("strong", null, `${plural(aside.length, "catch was", "catches were")} set aside: ${numbers(aside)}. `),
            `${aside.length === 1 ? "It" : "They"} could not be rebuilt around the new bleep, so ${aside.length === 1 ? "it has" : "they have"} been thrown back rather than left playing the detail. To use that moment, draft a new clip from its flag on the timeline.`,
          ],
          "warning",
        );
      }
      const also =
        rebuilt.length > 0
          ? ` ${plural(rebuilt.length, "catch is", "catches are")} being rendered again: ${numbers(rebuilt)}.`
          : "";
      notify(`${done}${also}`);
    } catch (error) {
      fail(error);
    }
    this.sending = false;
    // Every catch is fetched again: a clip that was not rebuilt can still turn
    // out to say the newly bleeped words, and its leak check will now say so.
    await this.room.reload();
    const heard = this.room.detail.catches
      .filter((item) => item.leak.state === "found" && before.get(item.id) !== "found")
      .map((item) => item.id);
    if (ok && heard.length > 0) {
      notify(
        `The leak check now hears a bleeped detail in ${plural(heard.length, "catch", "catches")} ${numbers(heard)}. Open ${heard.length === 1 ? "it" : "them"} to deal with it.`,
        "warning",
      );
    }
    return ok;
  }

  // --- Selecting words in the call ----------------------------------------------

  private pick(ref: WordRef, extend: boolean): void {
    const now = this.selection;
    if (extend && now !== null && now.segment === ref.segment) {
      this.extend(ref);
      return;
    }
    this.selection = { segment: ref.segment, anchor: ref.word, from: ref.word, to: ref.word };
    this.words.paint();
    this.drawPicker();
    if (!this.words.held) this.uncover();
    const key = this.wordAt(ref)?.redaction;
    if (key) this.flashEntry(key);
  }

  private extend(ref: WordRef): void {
    const now = this.selection;
    if (now === null || now.segment !== ref.segment) return;
    const from = Math.min(now.anchor, ref.word);
    const to = Math.max(now.anchor, ref.word);
    if (from === now.from && to === now.to) return;
    now.from = from;
    now.to = to;
    this.words.paint();
    this.drawPicker();
    if (!this.words.held) this.uncover();
  }

  /** If the panel is sitting on top of the selected words, scroll them clear of it. */
  private uncover(): void {
    const s = this.selection;
    if (s === null || this.picker.hidden) return;
    const last = this.words.buttonFor({ segment: s.segment, word: s.to });
    if (last === undefined) return;
    const hidden = last.getBoundingClientRect().bottom - this.picker.getBoundingClientRect().top;
    if (hidden > -12) window.scrollBy({ top: hidden + 28, behavior: "auto" });
  }

  /** Forget the selection. Returns whether there was one. */
  clear(): boolean {
    if (this.selection === null) return false;
    this.selection = null;
    this.words.paint();
    this.drawPicker();
    return true;
  }

  private wordAt(ref: WordRef): Word | undefined {
    return this.room.detail.lines.find((line) => line.id === ref.segment)?.words[ref.word];
  }

  private flashEntry(key: string): void {
    const entry = this.list.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
    if (entry === null) return;
    entry.scrollIntoView({ block: "nearest" });
    entry.classList.remove("flash");
    void entry.offsetWidth;
    entry.classList.add("flash");
  }

  private mark(ref: WordRef, word: Word): string {
    const classes: string[] = [];
    if (word.redaction) classes.push("detail");
    const s = this.selection;
    if (s !== null && s.segment === ref.segment && ref.word >= s.from && ref.word <= s.to) {
      classes.push("sel");
    }
    return classes.join(" ");
  }

  private describe(word: Word): string {
    if (!word.redaction) return "";
    const r = this.room.detail.redactions.find((item) => item.key === word.redaction);
    return r ? `bleeped as ${kindName(r.kind).toLowerCase()}` : "bleeped";
  }

  private markLine(line: Line): string {
    const item = this.forClip ? this.room.detail.catches.find((c) => c.id === this.forClip) : undefined;
    const window = item?.window;
    if (!window) return "";
    return line.id >= window.first.segment && line.id <= window.last.segment ? "in-catch" : "";
  }

  private drawPicker(): void {
    const { detail } = this.room;
    const s = this.selection;
    const line = s ? detail.lines.find((item) => item.id === s.segment) : undefined;
    if (s === null || line === undefined) {
      this.picker.hidden = true;
      this.picker.replaceChildren();
      return;
    }
    this.picker.hidden = false;
    // While the mouse is still dragging, the panel must not get in its way.
    this.picker.classList.toggle("ghost", this.words.held);
    const chosen = line.words.slice(s.from, s.to + 1);
    const text = chosen.map((word) => word.text).join(" ");
    const first = chosen[0];
    const overlaps = chosen.some((word) => word.redaction);
    const kinds = h("div", { class: "picks", role: "radiogroup", "aria-label": "What kind of detail it is" });
    for (const kind of detail.kinds) {
      kinds.append(
        h(
          "button",
          {
            type: "button",
            role: "radio",
            class: "pick",
            "aria-checked": String(kind === this.kind),
            "data-fk": `kind-${kind}`,
            onclick: () => {
              this.kind = kind;
              this.drawPicker();
            },
          },
          kindName(kind),
        ),
      );
    }
    const tactics = h(
      "select",
      { "aria-label": "Field Guide tactic for the new clip", "data-fk": "clip-tactic" },
      ...detail.tactics.map((card) => h("option", { value: card.id, selected: card.id === this.tactic }, card.name)),
    );
    tactics.addEventListener("change", () => {
      this.tactic = tactics.value;
    });
    redraw(
      this.picker,
      h("h2", null, "Selected words"),
      h(
        "p",
        { class: "chosen" },
        h("span", { class: "at" }, first ? clock(first.start) : ""),
        h("span", { class: "sel-text" }, text),
      ),
      overlaps
        ? h("p", { class: "hint" }, "Part of this is already bleeped. Bleeping it makes one longer bleep that covers both.")
        : null,
      h("div", { class: "pick-row" }, h("span", { class: "label" }, "It is a"), kinds),
      h(
        "div",
        { class: "row wrap" },
        h(
          "button",
          { type: "button", class: "primary marker", "data-fk": "bleep", disabled: this.sending, onclick: () => void this.bleep(s) },
          this.sending ? "Bleeping" : "Bleep this",
        ),
        h("button", { type: "button", class: "quiet", "data-fk": "clear-sel", onclick: () => this.clear() }, "Clear"),
      ),
      h(
        "details",
        { class: "make-clip" },
        h("summary", { "data-fk": "make-clip-open" }, "Or make a clip here"),
        h(
          "p",
          { class: "hint" },
          "Spotted a tactic Baitreel missed? The selected words become the line that is replayed. You can trim the clip afterwards.",
        ),
        h(
          "div",
          { class: "row wrap" },
          tactics,
          h(
            "button",
            { type: "button", "data-fk": "make-clip", disabled: this.sending, onclick: () => void this.makeClip(s) },
            "Make a clip here",
          ),
        ),
      ),
    );
  }

  private async bleep(s: Selection): Promise<void> {
    const ok = await this.change(
      { add: [{ segment: s.segment, first_word: s.from, last_word: s.to, kind: this.kind }] },
      "Bleeped.",
    );
    if (ok) this.clear();
  }

  private async makeClip(s: Selection): Promise<void> {
    if (this.sending) return;
    const window: ClipWindow = {
      first: { segment: s.segment, word: s.from },
      quote: { segment: s.segment, word: s.from },
      last: { segment: s.segment, word: s.to },
    };
    this.sending = true;
    try {
      const item = await api.draftFromWords(this.room.detail.bait.id, window, this.tactic);
      this.sending = false;
      this.clear();
      await this.room.reload();
      this.room.openCatch(item.id);
    } catch (error) {
      this.sending = false;
      fail(error);
    }
  }
}
