// One catch: what it is, the decision, and the two ways to edit it.

import type { Catch } from "./api";
import { CardPicker } from "./card";
import { Decision } from "./decide";
import { PrintSize } from "./print";
import { clipNumber, clock, h, redraw } from "./dom";
import type { Room } from "./room";
import { Trim } from "./trim";

export class CatchView {
  readonly root = h("div", { class: "catch" });
  readonly decision: Decision;
  private readonly head = h("header", { class: "catch-head" });
  private readonly trim: Trim;
  private readonly cards: CardPicker;
  private readonly print: PrintSize;
  private readonly trimBox: HTMLDetailsElement;
  private readonly cardBox: HTMLDetailsElement;
  private readonly printBox: HTMLDetailsElement;
  private readonly locked = h("p", { class: "hint", hidden: true }, "Put this catch back in the queue to change it.");
  private headKey = "";

  constructor(private readonly room: Room) {
    this.decision = new Decision(room);
    this.trim = new Trim(room);
    this.cards = new CardPicker(room);
    this.trimBox = h(
      "details",
      { class: "edit" },
      h("summary", { "data-fk": "open-trim" }, "Trim the clip"),
      this.trim.root,
    );
    this.cardBox = h(
      "details",
      { class: "edit" },
      h("summary", { "data-fk": "open-card" }, "Change the Field Guide card"),
      this.cards.root,
    );
    this.print = new PrintSize(room);
    this.printBox = h(
      "details",
      { class: "edit" },
      h("summary", { "data-fk": "open-print" }, "Change the text size"),
      this.print.root,
    );
    // An editor is only drawn while it is open.
    this.trimBox.addEventListener("toggle", () => this.editors());
    this.cardBox.addEventListener("toggle", () => this.editors());
    this.printBox.addEventListener("toggle", () => this.editors());
    this.root.append(
      this.head,
      this.decision.root,
      h(
        "section",
        { class: "editing", "aria-label": "Edit this catch" },
        this.locked,
        this.trimBox,
        this.cardBox,
        this.printBox,
      ),
    );
  }

  show(item: Catch): void {
    this.drawHead(item);
    this.decision.show(item);
    this.locked.hidden = item.status === "draft";
    this.editors();
  }

  private editors(): void {
    const item = this.room.current;
    if (item === null) return;
    if (this.trimBox.open) this.trim.show(item);
    if (this.cardBox.open) this.cards.show(item);
    if (this.printBox.open) this.print.show(item);
  }

  private drawHead(item: Catch): void {
    const { bait } = this.room.detail;
    const key = JSON.stringify([item.id, item.tactic, item.card_status, item.edited, item.preset, item.play_start, item.play_end, item.duration]);
    if (key === this.headKey) return;
    this.headKey = key;
    const tags: HTMLElement[] = [];
    if (bait.kind === "scripted-demo") {
      tags.push(h("span", { class: "tag demo", title: "Synthetic voices reading a script. Not a real call." }, "Scripted demo"));
    }
    if (item.card_status !== "reviewed") {
      tags.push(
        h(
          "span",
          { class: "tag draft", title: "The advice on this clip comes from a Field Guide card nobody has reviewed yet." },
          "Draft Field Guide card",
        ),
      );
    }
    if (item.edited) tags.push(h("span", { class: "tag" }, "Edited by hand"));
    if (item.preset === "large-print") tags.push(h("span", { class: "tag" }, "Large print"));
    const by =
      item.flag.spotter === "person"
        ? "Marked by a person."
        : `Flagged by ${item.flag.spotter || "Baitreel"}. ${item.flag.why}`;
    redraw(
      this.head,
      h(
        "p",
        { class: "kicker" },
        `Catch ${clipNumber(item.id)}, ${clock(item.play_start)} to ${clock(item.play_end)} of the call`,
      ),
      h("h2", { class: "tactic-name" }, item.tactic.name),
      item.tactic.plain_label ? h("p", { class: "tactic-label" }, item.tactic.plain_label) : null,
      tags.length ? h("p", { class: "tags" }, ...tags) : null,
      h("p", { class: "by" }, by.trim()),
    );
  }
}
