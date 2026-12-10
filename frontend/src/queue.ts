// The queue: every catch from this bait, with where it stands.

import type { Catch } from "./api";
import { clipNumber, h, long, redraw } from "./dom";
import type { Room } from "./room";

interface Row {
  state: HTMLElement;
  fill: HTMLElement;
  bar: HTMLElement;
  retry: HTMLButtonElement;
}

const STATUS: Record<Catch["status"], string> = {
  draft: "Waiting",
  keeper: "Keeper",
  throwback: "Thrown back",
};

export class Queue {
  readonly root = h("nav", { class: "queue", "aria-label": "Catches" });
  private readonly rows = new Map<string, Row>();
  private drawn = "";

  constructor(
    private readonly room: Room,
    private readonly retry: (clipId: string) => void,
  ) {}

  show(): void {
    const { catches } = this.room.detail;
    const current = this.room.current?.id ?? "";
    const key = JSON.stringify([catches.map((c) => [c.id, c.status, c.tactic.name, c.duration]), current]);
    if (key !== this.drawn) {
      this.drawn = key;
      this.build(catches, current);
    }
    this.patch();
  }

  private build(catches: Catch[], current: string): void {
    this.rows.clear();
    const waiting = catches.filter((c) => c.status === "draft").length;
    const list = h("ol", null);
    for (const item of catches) {
      const state = h("span", { class: "state" });
      const fill = h("div", { class: "fill" });
      const bar = h("div", { class: "bar", hidden: true }, fill);
      const retry = h(
        "button",
        { type: "button", class: "retry", hidden: true, "data-fk": `retry-${item.id}`, onclick: () => this.retry(item.id) },
        "Try again",
      );
      this.rows.set(item.id, { state, fill, bar, retry });
      list.append(
        h(
          "li",
          { class: `status-${item.status}` },
          h(
            "button",
            {
              type: "button",
              class: "catch-row",
              "aria-current": item.id === current ? "true" : null,
              "data-fk": `row-${item.id}`,
              onclick: () => this.room.openCatch(item.id),
            },
            h("span", { class: "number" }, clipNumber(item.id)),
            h(
              "span",
              { class: "what" },
              h("span", { class: "name" }, item.tactic.name),
              h("span", { class: "meta" }, `${long(item.duration)}`, " ", state),
              bar,
            ),
            h("span", { class: `mark ${item.status}` }, STATUS[item.status]),
          ),
          retry,
        ),
      );
    }
    redraw(
      this.root,
      h(
        "h2",
        null,
        "The queue ",
        h("span", { class: "count" }, waiting === 0 ? "all decided" : `${waiting} waiting`),
      ),
      catches.length
        ? list
        : h("p", { class: "muted" }, "No catches yet. Pick a flag on the timeline and draft a clip from it."),
      h("p", { class: "hint keys" }, h("kbd", null, "N"), " next ", h("kbd", null, "P"), " previous ", h("kbd", null, "?"), " all shortcuts"),
    );
  }

  /** Update each row's state in place. Called on every progress check. */
  patch(): void {
    for (const item of this.room.detail.catches) {
      const row = this.rows.get(item.id);
      if (row === undefined) continue;
      const { state, progress } = item.render;
      let text = "";
      let tone = "";
      if (state === "queued") text = "in line to render";
      else if (state === "rendering") text = `rendering ${Math.round(progress * 100)}%`;
      else if (state === "checking") text = "checking for leaks";
      else if (state === "failed") [text, tone] = ["render failed", "bad"];
      else if (state === "waiting") text = item.status === "draft" ? "not rendered yet" : "";
      else if (item.status === "draft") {
        if (item.leak.state === "found") [text, tone] = ["leak check heard something", "bad"];
        else if (item.gate.complete) [text, tone] = ["played through", "good"];
        else text = "ready to play";
      }
      if (row.state.textContent !== text) row.state.textContent = text;
      row.state.className = `state ${tone}`.trim();
      const working = state === "rendering" || state === "queued" || state === "checking";
      row.bar.hidden = !working;
      row.fill.className = state === "rendering" ? "fill" : "fill busy";
      row.fill.style.width = state === "rendering" ? `${Math.round(progress * 100)}%` : "";
      row.retry.hidden = !(state === "failed" && item.status === "draft");
    }
  }
}
