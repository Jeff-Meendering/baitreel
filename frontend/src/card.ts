// Choosing the Field Guide card for a catch.
//
// Advice shown to viewers comes word for word from a card. There is no box
// to type advice into, here or anywhere else, and there must never be one.

import { api } from "./api";
import type { Catch, Tactic } from "./api";
import { add, h, redraw } from "./dom";
import type { Room } from "./room";
import { fail } from "./ui";

/** A card's counter-move and source, exactly as the Field Guide has them. */
export function cardFace(card: Tactic): HTMLElement {
  const face = h("div", { class: "guide-card" });
  add(
    face,
    h("p", { class: "guide-name" }, card.name),
    card.plain_label ? h("p", { class: "guide-label" }, card.plain_label) : null,
    card.description ? h("p", { class: "guide-about" }, card.description) : null,
  );
  if (card.counter_move) {
    face.append(
      h(
        "div",
        { class: "counter" },
        h("p", { class: "counter-head" }, "What to do instead"),
        h("p", { class: "counter-body" }, card.counter_move),
        h(
          "p",
          { class: "counter-source" },
          "Advice from ",
          card.source_url
            ? h(
                "a",
                { href: card.source_url, target: "_blank", rel: "noopener noreferrer", referrerpolicy: "no-referrer" },
                card.source_title ?? card.source_url,
              )
            : (card.source_title ?? "the Field Guide"),
        ),
      ),
    );
  }
  if (card.status !== undefined && card.status !== "reviewed") {
    face.append(
      h(
        "p",
        { class: "warning" },
        "This card is still a draft: nobody has reviewed its advice against the source yet. A clip made from it says so in its approval record.",
      ),
    );
  }
  return face;
}

export class CardPicker {
  readonly root = h("div", { class: "cards" });
  private item: Catch | null = null;
  private chosen = "";
  private forClip = "";
  private sending = false;

  constructor(private readonly room: Room) {}

  show(item: Catch): void {
    const key = `${item.id}|${item.tactic.id}`;
    if (key !== this.forClip) {
      this.forClip = key;
      this.chosen = item.tactic.id;
    }
    this.item = item;
    this.build();
  }

  private build(): void {
    const item = this.item;
    if (item === null) return;
    const { tactics } = this.room.detail;
    const chosen = tactics.find((card) => card.id === this.chosen) ?? item.tactic;
    const locked = item.status !== "draft";
    const picks = h("div", { class: "picks", role: "radiogroup", "aria-label": "Field Guide cards" });
    for (const card of tactics) {
      picks.append(
        h(
          "button",
          {
            type: "button",
            role: "radio",
            class: card.id === item.tactic.id ? "pick current" : "pick",
            "aria-checked": String(card.id === this.chosen),
            "data-fk": `card-${card.id}`,
            title: card.plain_label ?? "",
            onclick: () => {
              this.chosen = card.id;
              this.build();
            },
          },
          card.name,
        ),
      );
    }
    const isCurrent = chosen.id === item.tactic.id;
    redraw(
      this.root,
      h(
        "p",
        { class: "hint" },
        "The stamp, the label and the advice on the clip all come from one Field Guide card. Pick the card that fits what the caller is doing.",
      ),
      picks,
      cardFace(chosen),
      h(
        "div",
        { class: "row wrap" },
        h(
          "button",
          {
            type: "button",
            class: "primary",
            "data-fk": "apply-card",
            disabled: isCurrent || this.sending || locked,
            onclick: () => void this.apply(chosen),
          },
          this.sending ? "Changing the card" : isCurrent ? "This card is on the clip" : "Put this card on the clip",
        ),
        !isCurrent && !locked
          ? h("p", { class: "hint grow" }, "The clip is rendered again and must be played through again.")
          : null,
      ),
    );
  }

  private async apply(card: Tactic): Promise<void> {
    const item = this.item;
    if (item === null || this.sending) return;
    this.sending = true;
    this.build();
    try {
      const next = await api.edit(this.room.detail.bait.id, item.id, { tactic: card.id });
      this.sending = false;
      this.room.replace(next, "card");
    } catch (error) {
      this.sending = false;
      this.build();
      fail(error);
    }
  }
}
