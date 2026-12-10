// Choosing a catch's text size: standard, or large print.
//
// Large print is for older viewers and small screens. The words on the clip
// are bigger, fewer of them show at once, and each card stays up longer. The
// advice is the same Field Guide card either way.

import { api } from "./api";
import type { Catch, Preset } from "./api";
import { h, redraw } from "./dom";
import type { Room } from "./room";
import { fail } from "./ui";

const PRESETS: { id: Preset; name: string; about: string }[] = [
  {
    id: "standard",
    name: "Standard",
    about: "About 12 words on screen at a time. The usual pace.",
  },
  {
    id: "large-print",
    name: "Large print",
    about:
      "Bigger words, no more than about 7 at a time, and longer to read the advice. The clip runs a few seconds longer.",
  },
];

export class PrintSize {
  readonly root = h("div", { class: "cards" });
  private item: Catch | null = null;
  private chosen: Preset = "standard";
  private forClip = "";
  private sending = false;

  constructor(private readonly room: Room) {}

  show(item: Catch): void {
    const key = `${item.id}|${item.preset}`;
    if (key !== this.forClip) {
      this.forClip = key;
      this.chosen = item.preset;
    }
    this.item = item;
    this.build();
  }

  private build(): void {
    const item = this.item;
    if (item === null) return;
    const locked = item.status !== "draft";
    const picks = h("div", { class: "picks", role: "radiogroup", "aria-label": "Text size" });
    for (const preset of PRESETS) {
      picks.append(
        h(
          "button",
          {
            type: "button",
            role: "radio",
            class: preset.id === item.preset ? "pick current" : "pick",
            "aria-checked": String(preset.id === this.chosen),
            "data-fk": `print-${preset.id}`,
            onclick: () => {
              this.chosen = preset.id;
              this.build();
            },
          },
          preset.name,
        ),
      );
    }
    const chosen = PRESETS.find((preset) => preset.id === this.chosen) ?? PRESETS[0]!;
    const isCurrent = chosen.id === item.preset;
    redraw(
      this.root,
      h(
        "p",
        { class: "hint" },
        "Large print is made for older viewers and small screens. The recording and the advice stay the same.",
      ),
      picks,
      h("p", {}, chosen.about),
      h(
        "div",
        { class: "row wrap" },
        h(
          "button",
          {
            type: "button",
            class: "primary",
            "data-fk": "apply-print",
            disabled: isCurrent || this.sending || locked,
            onclick: () => void this.apply(chosen.id),
          },
          this.sending ? "Changing the text size" : isCurrent ? "The clip uses this size" : `Use ${chosen.name.toLowerCase()}`,
        ),
        !isCurrent && !locked
          ? h("p", { class: "hint grow" }, "The clip is rendered again and must be played through again.")
          : null,
      ),
    );
  }

  private async apply(preset: Preset): Promise<void> {
    const item = this.item;
    if (item === null || this.sending) return;
    this.sending = true;
    this.build();
    try {
      const next = await api.edit(this.room.detail.bait.id, item.id, { preset });
      this.sending = false;
      this.room.replace(next, "trim");
    } catch (error) {
      this.sending = false;
      this.build();
      fail(error);
    }
  }
}
