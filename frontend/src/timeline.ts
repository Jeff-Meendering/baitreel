// The timeline: the whole call as a strip of tape, with a pennant planted
// wherever a tactic was spotted and a band under each stretch a catch plays.

import { api } from "./api";
import type { Detail, Flag } from "./api";
import { clipNumber, clock, h, pennant, redraw, svg } from "./dom";
import type { Room } from "./room";
import { fail } from "./ui";

const STEP = 5; // seconds per arrow key on the tape

export class Timeline {
  readonly root = h("section", { class: "timeline", "aria-label": "The call, start to finish" });
  private readonly flagRow = h("div", { class: "flags" });
  private readonly tape = h("div", {
    class: "tape",
    role: "slider",
    tabindex: 0,
    "aria-label": "Position in the recording. Arrow keys move five seconds, Enter plays.",
    "aria-valuemin": 0,
  });
  private readonly head = h("div", { class: "playhead" });
  private readonly bands = h("div", { class: "bands" });
  private readonly playButton = h("button", { type: "button", class: "listen", "data-fk": "listen" });
  private readonly time = h("span", { class: "time" });
  private readonly about = h("div", { class: "flag-about" });
  private selected: string | null = null;
  private drafting = false;
  private drawn = "";

  constructor(private readonly room: Room) {
    this.tape.append(this.head);
    this.root.append(
      h(
        "div",
        { class: "strip" },
        this.flagRow,
        this.tape,
        this.bands,
      ),
      h(
        "div",
        { class: "transport" },
        this.playButton,
        this.time,
        h("span", { class: "hint" }, "Click the tape to listen from there. Pick a flag to see what was spotted."),
      ),
      this.about,
    );
    this.playButton.addEventListener("click", () => this.room.recording.toggle());
    this.tape.addEventListener("click", (event) => {
      const box = this.tape.getBoundingClientRect();
      const share = Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1);
      this.room.recording.playFrom(share * this.duration);
    });
    this.tape.addEventListener("keydown", (event) => {
      const { recording } = this.room;
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        const step = event.key === "ArrowRight" ? STEP : -STEP;
        recording.moveTo(Math.min(Math.max(recording.time + step, 0), this.duration));
      } else if (event.key === "Home") {
        recording.moveTo(0);
      } else if (event.key === "Enter") {
        recording.toggle();
      } else {
        return;
      }
      event.preventDefault();
    });
  }

  private get duration(): number {
    return this.room.detail.bait.duration || 1;
  }

  private share(seconds: number): string {
    return `${Math.min(Math.max(seconds / this.duration, 0), 1) * 100}%`;
  }

  /** Draw the flags, tape and bands. Call when the bait's data changes. */
  show(): void {
    const { detail } = this.room;
    const key = JSON.stringify([
      detail.flags,
      detail.catches.map((c) => [c.id, c.status, c.play_start, c.play_end, c.tactic.name]),
      this.selected,
      this.room.current?.id,
      this.drafting,
    ]);
    if (key === this.drawn) return;
    this.drawn = key;
    if (!this.tape.querySelector("svg")) this.tape.prepend(wave(detail));
    this.tape.setAttribute("aria-valuemax", String(Math.round(this.duration)));
    this.drawFlags(detail);
    this.drawBands(detail);
    this.drawAbout(detail);
    this.tick();
  }

  private name(detail: Detail, tacticId: string): string {
    return detail.tactics.find((t) => t.id === tacticId)?.name ?? tacticId;
  }

  private drawFlags(detail: Detail): void {
    // Flags close together stand on poles of different heights so each can be picked.
    const lastAt: number[] = [];
    const sorted = [...detail.flags].sort((a, b) => a.start - b.start);
    redraw(
      this.flagRow,
      ...sorted.map((flag) => {
        const at = (flag.start / this.duration) * 100;
        let row = 0;
        while (row < 3 && lastAt[row] !== undefined && at - (lastAt[row] ?? 0) < 2.6) row++;
        if (row === 3) row = 0;
        lastAt[row] = at;
        const name = this.name(detail, flag.tactic);
        const button = h(
          "button",
          {
            type: "button",
            class: `flag row${row}${flag.catch ? " caught" : ""}${at > 70 ? " right" : ""}`,
            "aria-pressed": String(this.selected === flag.id),
            "aria-label": `${name}, flagged at ${clock(flag.start)}${flag.catch ? ", has a catch" : ", no clip yet"}`,
            "data-fk": `flag-${flag.id}`,
            onclick: () => {
              this.selected = this.selected === flag.id ? null : flag.id;
              this.show();
            },
          },
          pennant(!flag.catch),
          h("span", { class: "flag-name" }, `${name} ${clock(flag.start)}`),
        );
        button.style.left = `${at}%`;
        return button;
      }),
    );
  }

  private drawBands(detail: Detail): void {
    redraw(
      this.bands,
      ...detail.catches.map((item) => {
        const band = h(
          "button",
          {
            type: "button",
            class: `band ${item.status}${this.room.current?.id === item.id ? " current" : ""}`,
            title: `Catch ${clipNumber(item.id)}: ${item.tactic.name}, ${clock(item.play_start)} to ${clock(item.play_end)}`,
            "aria-label": `Open catch ${clipNumber(item.id)}, ${item.tactic.name}`,
            "data-fk": `band-${item.id}`,
            onclick: () => this.room.openCatch(item.id),
          },
          clipNumber(item.id),
        );
        band.style.left = this.share(item.play_start);
        band.style.width = `${((item.play_end - item.play_start) / this.duration) * 100}%`;
        return band;
      }),
    );
  }

  private drawAbout(detail: Detail): void {
    const flag = detail.flags.find((f) => f.id === this.selected);
    if (flag === undefined) {
      this.about.hidden = true;
      this.about.replaceChildren();
      return;
    }
    this.about.hidden = false;
    const card = detail.tactics.find((t) => t.id === flag.tactic);
    const clear = ["", "Hard to follow alone", "Needs context", "Fairly clear", "Clear", "Clear and stands alone"];
    redraw(
      this.about,
      h(
        "div",
        { class: "flag-text" },
        h(
          "p",
          { class: "kicker" },
          pennant(),
          ` Flag at ${clock(flag.start)}`,
        ),
        h("h3", { class: "tactic-name" }, card?.name ?? flag.tactic),
        card?.plain_label ? h("p", { class: "tactic-label" }, card.plain_label) : null,
        h("blockquote", null, flag.quote),
        h(
          "p",
          { class: "by" },
          `${flag.spotter === "person" ? "Marked by a person." : `Spotted by ${flag.spotter || "Baitreel"}. ${flag.why}`} `,
          h("span", { class: "muted" }, `Teaching value ${flag.teachability} of 5: ${clear[flag.teachability] ?? ""}.`),
        ),
      ),
      h(
        "div",
        { class: "flag-actions" },
        flag.catch
          ? h(
              "button",
              {
                type: "button",
                class: "primary",
                "data-fk": "open-catch",
                onclick: () => {
                  this.selected = null; // make room for the catch
                  this.room.openCatch(flag.catch ?? "");
                },
              },
              "Open the catch",
            )
          : h(
              "button",
              {
                type: "button",
                class: "primary",
                "data-fk": "draft-flag",
                disabled: this.drafting,
                onclick: () => void this.draft(flag),
              },
              this.drafting ? "Drafting" : "Draft a clip from this flag",
            ),
        h(
          "button",
          { type: "button", "data-fk": "hear-flag", onclick: () => this.room.recording.playRange(flag.start, flag.end + 0.3) },
          "Listen to it",
        ),
        h(
          "button",
          {
            type: "button",
            class: "quiet",
            "data-fk": "close-flag",
            onclick: () => {
              this.selected = null;
              this.show();
            },
          },
          "Close",
        ),
      ),
    );
  }

  private async draft(flag: Flag): Promise<void> {
    this.drafting = true;
    this.show();
    try {
      const item = await api.draftFromFlag(this.room.detail.bait.id, flag.id);
      this.drafting = false;
      this.selected = null;
      await this.room.reload();
      this.room.openCatch(item.id);
    } catch (error) {
      this.drafting = false;
      this.show();
      fail(error);
    }
  }

  /** Clear the picked flag, if there is one. Returns whether there was. */
  dismiss(): boolean {
    if (this.selected === null) return false;
    this.selected = null;
    this.show();
    return true;
  }

  /** Move the playhead and the clock. Called while the recording plays. */
  tick(): void {
    const { recording } = this.room;
    const now = recording.time;
    this.head.style.left = this.share(now);
    this.head.classList.toggle("on", recording.playing || now > 0);
    const text = `${clock(now)} / ${clock(this.duration)}`;
    if (this.time.textContent !== text) this.time.textContent = text;
    this.tape.setAttribute("aria-valuenow", String(Math.round(now)));
    this.tape.setAttribute("aria-valuetext", `${clock(now)} of ${clock(this.duration)}`);
    const label = recording.playing ? "Pause the recording" : "Listen to the call";
    if (this.playButton.textContent !== label) this.playButton.textContent = label;
  }
}

/** The call's loudness as thin bars, mirrored around the middle. */
function wave(detail: Detail): SVGElement {
  const points = detail.waveform;
  const height = 100;
  let d = "";
  points.forEach((level, i) => {
    const half = Math.max(level * (height / 2 - 4), 0.8);
    d += `M${i + 0.5} ${(height / 2 - half).toFixed(1)}V${(height / 2 + half).toFixed(1)}`;
  });
  return svg(
    "svg",
    { viewBox: `0 0 ${Math.max(points.length, 1)} ${height}`, preserveAspectRatio: "none", "aria-hidden": "true" },
    svg("path", { d, "vector-effect": "non-scaling-stroke" }),
  );
}
