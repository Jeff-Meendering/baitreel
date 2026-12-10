// The decision: the play-through meter, the leak check, Keep and Throw back.
//
// Baitreel's first promise is that a person approves every clip. So nothing
// in this file keeps a clip by itself: `keep` runs only from the Keep button
// or the K key, and the server refuses it unless the clip was played through.
// The page shows the server's count. It does not keep its own.

import { api } from "./api";
import type { Catch } from "./api";
import { clipNumber, clock, h, redraw, saveName, savedName } from "./dom";
import { kindName } from "./room";
import type { Room } from "./room";
import { ask, fail, notify } from "./ui";

export class Decision {
  readonly root = h("section", { class: "decision", "aria-label": "Decide" });
  private signature = "";
  private item: Catch | null = null;
  private busy = false;

  // The parts that change every second, updated in place so a click is never lost.
  private readonly meterText = h("p", { class: "meter-text" });
  private readonly meterFill = h("div", { class: "fill" });
  private readonly meter = h(
    "div",
    { class: "bar gate", role: "progressbar", "aria-label": "How much of the clip has been played" },
    this.meterFill,
  );
  private readonly aside = h("p", { class: "aside", role: "status" });
  private readonly keepButton = h(
    "button",
    { type: "button", class: "keep", "data-fk": "keep", onclick: () => void this.keep() },
    "Keep",
  );
  private readonly reason = h("p", { class: "reason", "aria-live": "polite" });

  constructor(private readonly room: Room) {}

  show(item: Catch): void {
    this.item = item;
    const signature = JSON.stringify([
      item.id,
      item.status,
      item.render.state,
      item.leak,
      item.kit,
      savedName(),
      this.busy,
    ]);
    if (signature !== this.signature) {
      this.signature = signature;
      this.build(item);
    }
    this.tick();
  }

  private build(item: Catch): void {
    if (item.status === "keeper") {
      redraw(this.root, ...this.kept(item));
    } else if (item.status === "throwback") {
      redraw(this.root, ...this.thrownBack(item));
    } else {
      redraw(this.root, this.gate(), this.leak(item), this.buttons());
    }
  }

  // --- A catch waiting for a decision -------------------------------------------

  private gate(): HTMLElement {
    return h(
      "div",
      { class: "block" },
      h("h3", null, "Play it through"),
      this.meter,
      this.meterText,
      this.aside,
    );
  }

  private buttons(): HTMLElement {
    const name = savedName();
    return h(
      "div",
      { class: "block verdict" },
      h(
        "div",
        { class: "row" },
        this.keepButton,
        h(
          "button",
          {
            type: "button",
            class: "throw",
            "data-fk": "throw",
            disabled: this.busy,
            title: "Throw back (T)",
            onclick: () => void this.throwBack(),
          },
          "Throw back",
        ),
      ),
      this.reason,
      h(
        "p",
        { class: "hint" },
        name ? `Approving as ${name}. ` : "Baitreel asks for your name the first time you keep a clip. ",
        name
          ? h("button", { type: "button", class: "link", "data-fk": "name", onclick: () => void this.rename() }, "Change")
          : null,
      ),
    );
  }

  /** Why Keep is locked, or "" if the server should now accept it. */
  private blocked(item: Catch): string {
    const state = item.render.state;
    if (state === "failed") return "The render failed. Try it again before deciding.";
    if (state === "queued" || state === "rendering" || state === "waiting") {
      return "Keep unlocks once the clip is rendered, checked for leaks and played through.";
    }
    if (state === "checking" || item.leak.state === "pending") {
      return "Keep unlocks once the leak check is done and you have played the clip through.";
    }
    if (item.leak.state === "found") {
      return "The leak check heard something. Deal with that first.";
    }
    if (!item.gate.complete) {
      return "Keep unlocks when you have played the whole clip, with sound, at normal speed.";
    }
    return "";
  }

  /** Update the meter and the lock from the server's latest answer. Cheap; called often. */
  tick(): void {
    const item = this.item;
    if (item === null || item.status !== "draft") return;
    const { player } = this.room;
    const total = item.duration;
    const watched = Math.min(item.gate.watched, total);
    const ready = item.render.state === "ready";

    this.meterFill.style.width = `${total > 0 ? (item.gate.complete ? 100 : (watched / total) * 100) : 0}%`;
    this.meter.classList.toggle("done", item.gate.complete);
    this.meter.setAttribute("aria-valuemin", "0");
    this.meter.setAttribute("aria-valuemax", String(Math.round(total)));
    this.meter.setAttribute("aria-valuenow", String(Math.round(watched)));
    let text = `Played ${Math.floor(watched)} of ${Math.round(total)} s`;
    if (item.gate.complete) text = `Played all ${Math.round(total)} s. Nothing unheard.`;
    else if (!ready) text = `Played 0 of ${Math.round(total)} s. The count starts when the clip is ready.`;
    if (this.meterText.textContent !== text) this.meterText.textContent = text;

    // Playing that does not count: say so while it is happening.
    let aside = "";
    let back = false;
    if (ready && player.real && player.showing === item.id && !item.gate.complete) {
      if (player.playing && !player.audible) {
        aside = "The sound is off, so this does not count as played.";
        back = player.position > watched + 1;
      } else if (player.playing && Math.abs(player.rate - 1) > 0.01) {
        aside = `Playing at ${player.rate}×. Only normal speed counts.`;
        back = player.position > watched + 1;
      } else if (player.position > watched + 1.5) {
        aside = "You are ahead of the part that has been played. Only an unbroken play-through counts.";
        back = true;
      }
    }
    const key = `${aside}|${back ? Math.floor(watched) : ""}`;
    if (this.aside.dataset["key"] !== key) {
      this.aside.dataset["key"] = key;
      this.aside.hidden = aside === "";
      this.aside.replaceChildren(aside);
      if (back) {
        this.aside.append(
          " ",
          h(
            "button",
            { type: "button", class: "link", onclick: () => player.seek(watched, true) },
            `Go back to ${clock(watched)}`,
          ),
        );
      }
    }

    const why = this.blocked(item);
    this.keepButton.disabled = why !== "" || this.busy;
    this.keepButton.title = why === "" ? "Keep (K)" : why;
    const reason = why || "Played through and clear. Keep it, or throw it back.";
    if (this.reason.textContent !== reason) this.reason.textContent = reason;
    this.reason.classList.toggle("open", why === "");
  }

  // --- The leak check -----------------------------------------------------------

  private leak(item: Catch): HTMLElement {
    const block = h("div", { class: "block leak" }, h("h3", null, "Leak check"));
    const state = item.render.state;
    const { leak } = item;
    if (state === "checking") {
      block.classList.add("working");
      block.append(
        h("p", null, "Listening to the finished clip for anything that slipped past the bleeps."),
      );
    } else if (state !== "ready" || leak.state === "pending") {
      block.append(h("p", { class: "muted" }, "Runs as soon as the clip is rendered."));
    } else if (leak.state === "passed") {
      block.classList.add("passed");
      block.append(
        h(
          "p",
          null,
          h("strong", null, "Passed. "),
          "Baitreel transcribed the finished clip again and heard no personal details. Your own ears are still the last check.",
        ),
      );
    } else {
      const dismissed = leak.state === "dismissed";
      block.classList.add(dismissed ? "dismissed" : "found");
      block.append(
        h(
          "p",
          null,
          h("strong", null, dismissed ? "Overruled. " : "Heard something. "),
          dismissed
            ? `${leak.dismissed_by} listened and said this is not a personal detail. The approval record will say so.`
            : "The finished clip seems to say a personal detail out loud. Listen to each one.",
        ),
      );
      const list = h("ul", { class: "findings" });
      leak.findings.forEach((finding, i) => {
        list.append(
          h(
            "li",
            null,
            h(
              "button",
              {
                type: "button",
                class: "finding",
                "data-fk": `finding-${i}`,
                title: "Play the clip from just before this",
                onclick: () => this.room.player.seek(Math.max(finding.at - 1, 0), true),
              },
              h("span", { class: "at" }, clock(finding.at)),
              h("span", { class: "heard" }, finding.heard),
              h("span", { class: "what" }, `${kindName(finding.kind)}: ${finding.reason}`),
            ),
          ),
        );
      });
      block.append(list);
      if (!dismissed) {
        block.append(
          h(
            "div",
            { class: "row wrap" },
            h(
              "button",
              {
                type: "button",
                "data-fk": "fix-leak",
                onclick: () => this.room.openRedactions(item.id),
              },
              "Fix it in the Redaction Room",
            ),
            h(
              "button",
              { type: "button", "data-fk": "not-personal", onclick: () => void this.notPersonal() },
              "I listened, this is not personal",
            ),
          ),
        );
      }
    }
    return block;
  }

  private async notPersonal(): Promise<void> {
    const item = this.item;
    if (item === null) return;
    const name = await ask({
      title: "Not a personal detail?",
      body: [
        "You are saying that you listened to this clip and what the leak check heard is safe to publish. The approval record will show that the check was overruled, and by whom.",
      ],
      confirm: "I listened, it is not personal",
      input: { label: "Your name", value: savedName() || this.room.detail.bait.attested_by },
    });
    if (name === null) return;
    try {
      await api.notPersonal(this.room.detail.bait.id, item.id, name);
      saveName(name);
      await this.room.refresh(item.id);
    } catch (error) {
      fail(error);
    }
  }

  // --- Keep and throw back ------------------------------------------------------

  /** A person pressed Keep, or K. */
  async keep(): Promise<void> {
    const item = this.item;
    if (item === null || item.status !== "draft" || this.busy) return;
    if (this.blocked(item) !== "") {
      this.nudge();
      return;
    }
    let name = savedName();
    if (name === "") {
      const answer = await ask({
        title: "Who is keeping this catch?",
        body: [
          "Your name goes in the approval record that travels with every clip you keep. Baitreel remembers it on this computer, so it only asks once.",
        ],
        confirm: "Keep this catch",
        input: { label: "Your name", value: this.room.detail.bait.attested_by },
      });
      if (answer === null) return;
      name = answer;
    }
    this.busy = true;
    this.show(item);
    await this.room.player.flushed();
    try {
      await api.keep(this.room.detail.bait.id, item.id, name);
      saveName(name); // remembered only once the server has accepted it
      notify(`Catch ${clipNumber(item.id)} is a keeper. Its publish kit is ready.`);
    } catch (error) {
      fail(error);
    } finally {
      this.busy = false;
    }
    await this.room.refresh(item.id);
  }

  /** Keep was asked for while it is locked: draw the eye to the reason. */
  private nudge(): void {
    this.reason.classList.remove("nudge");
    void this.reason.offsetWidth;
    this.reason.classList.add("nudge");
  }

  async throwBack(): Promise<void> {
    const item = this.item;
    if (item === null || item.status !== "draft" || this.busy) return;
    // Let the player finish telling the server where it stopped before the decision lands.
    this.room.player.leave();
    await this.room.player.flushed();
    try {
      await api.throwBack(this.room.detail.bait.id, item.id);
    } catch (error) {
      fail(error);
    }
    await this.room.refresh(item.id);
  }

  private async rename(): Promise<void> {
    const name = await ask({
      title: "Your name",
      body: ["This name goes in the approval record of every clip you keep from now on."],
      confirm: "Use this name",
      input: { label: "Your name", value: savedName() },
    });
    if (name === null) return;
    saveName(name);
    if (this.item) this.show(this.item);
  }

  // --- After the decision -------------------------------------------------------

  private kept(item: Catch): HTMLElement[] {
    const kit = item.kit;
    return [
      h(
        "div",
        { class: "block outcome keeper" },
        h("p", { class: "stamp keeper" }, "Keeper"),
        h(
          "p",
          null,
          "A person played this clip through and kept it. Nothing has been posted: the publish kit is a folder on this computer, and uploading it is up to you.",
        ),
        kit
          ? h(
              "div",
              { class: "kit" },
              h("p", { class: "label" }, "The publish kit is in"),
              h("p", { class: "path" }, kit),
              h(
                "button",
                { type: "button", "data-fk": "reveal", onclick: () => void this.reveal(item) },
                "Show in folder",
              ),
            )
          : h("p", { class: "muted" }, "Its publish kit is no longer in the exports folder."),
      ),
      h(
        "div",
        { class: "block" },
        h(
          "button",
          { type: "button", "data-fk": "reopen", onclick: () => void this.reopen(item) },
          "Put back in the queue",
        ),
        h("p", { class: "hint" }, "This removes the publish kit. The clip must be played and kept again."),
      ),
    ];
  }

  private thrownBack(item: Catch): HTMLElement[] {
    return [
      h(
        "div",
        { class: "block outcome throwback" },
        h("p", { class: "stamp throwback" }, "Thrown back"),
        h("p", null, "This catch will not be exported. Changed your mind?"),
        h(
          "button",
          { type: "button", "data-fk": "reopen", onclick: () => void this.reopen(item) },
          "Put back in the queue",
        ),
      ),
    ];
  }

  private async reveal(item: Catch): Promise<void> {
    try {
      await api.reveal(this.room.detail.bait.id, item.id);
    } catch (error) {
      fail(error);
    }
  }

  private async reopen(item: Catch): Promise<void> {
    if (item.status === "keeper") {
      const sure = await ask({
        title: "Put this keeper back in the queue?",
        body: [
          "Its publish kit will be removed from the exports folder. A copy you already took or posted is not affected. To export it again, play it through and keep it again.",
        ],
        confirm: "Remove the kit and put it back",
        cancel: "Leave it kept",
        danger: true,
      });
      if (sure === null) return;
    }
    try {
      await api.reopen(this.room.detail.bait.id, item.id);
    } catch (error) {
      fail(error);
    }
    await this.room.reload();
  }
}
