"use strict";
(() => {
  // src/api.ts
  var Refusal = class extends Error {
    status;
    constructor(message2, status) {
      super(message2);
      this.status = status;
    }
  };
  async function call(method, path, body) {
    const init = { method, cache: "no-store" };
    if (method !== "GET") {
      init.headers = { "Content-Type": "application/json" };
      init.body = JSON.stringify(body ?? {});
    }
    let response;
    try {
      response = await fetch(path, init);
    } catch {
      throw new Refusal(
        "Baitreel is not answering. If you closed it, start it again with `baitreel open`.",
        0
      );
    }
    let data = null;
    try {
      data = await response.json();
    } catch {
    }
    if (!response.ok) {
      const said = data !== null && typeof data === "object" && "error" in data ? String(data.error) : "";
      throw new Refusal(
        said || "Baitreel could not do that. Start it again with `baitreel open` and retry.",
        response.status
      );
    }
    return data;
  }
  var bait = (id) => `api/baits/${encodeURIComponent(id)}`;
  var clip = (baitId, clipId) => `${bait(baitId)}/catches/${encodeURIComponent(clipId)}`;
  var api = {
    home: () => call("GET", "api/home"),
    detail: (baitId) => call("GET", bait(baitId)),
    progress: (baitId) => call("GET", `${bait(baitId)}/progress`),
    catch: (baitId, clipId) => call("GET", clip(baitId, clipId)),
    draftFromFlag: (baitId, flag) => call("POST", `${bait(baitId)}/catches`, { flag }),
    draftFromWords: (baitId, window2, tactic) => call("POST", `${bait(baitId)}/catches`, { window: window2, tactic }),
    edit: (baitId, clipId, change) => call("PUT", clip(baitId, clipId), change),
    redact: (baitId, changes) => call(
      "PUT",
      `${bait(baitId)}/redactions`,
      changes
    ),
    played: (baitId, clipId, at) => call("POST", `${clip(baitId, clipId)}/played`, at),
    // Only ever called from the Keep button or the K key, by a person. See decide.ts.
    keep: (baitId, clipId, name) => call("POST", `${clip(baitId, clipId)}/keep`, { name }),
    throwBack: (baitId, clipId) => call("POST", `${clip(baitId, clipId)}/throwback`, {}),
    reopen: (baitId, clipId) => call("POST", `${clip(baitId, clipId)}/reopen`, {}),
    retry: (baitId, clipId) => call("POST", `${clip(baitId, clipId)}/retry`, {}),
    reveal: (baitId, clipId) => call("POST", `${clip(baitId, clipId)}/reveal`, {}),
    notPersonal: (baitId, clipId, name) => call("POST", `${clip(baitId, clipId)}/not-personal`, { name }),
    quit: () => call("POST", "api/quit", {}),
    recording: (baitId) => `media/${encodeURIComponent(baitId)}/recording`
  };

  // src/dom.ts
  function h(tag, attrs = null, ...children) {
    const el = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs ?? {})) {
      if (value === null || value === void 0 || value === false) continue;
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
  function add(el, ...children) {
    for (const child of children) {
      if (child === null || child === void 0 || child === false) continue;
      el.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
  }
  var SVG = "http://www.w3.org/2000/svg";
  function svg(tag, attrs = {}, ...children) {
    const el = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
    el.append(...children);
    return el;
  }
  function pennant(hollow = false) {
    return svg(
      "svg",
      { viewBox: "0 0 18 14", class: hollow ? "pennant hollow" : "pennant", "aria-hidden": "true" },
      svg("path", { d: "M1.5 1.5 L16.5 7 L1.5 12.5 Z" })
    );
  }
  function redraw(root, ...children) {
    const active = document.activeElement;
    const key = active instanceof HTMLElement && root.contains(active) ? active.dataset["fk"] : void 0;
    root.replaceChildren();
    add(root, ...children);
    if (key !== void 0) {
      const again = root.querySelector(`[data-fk="${CSS.escape(key)}"]`);
      again?.focus({ preventScroll: true });
    }
  }
  function clock(seconds) {
    const s = Math.max(0, Math.floor(seconds));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }
  function secs(seconds) {
    return `${seconds.toFixed(1)} s`;
  }
  function long(seconds) {
    const s = Math.round(seconds);
    if (s < 60) return `${s} s`;
    const hours = Math.floor(s / 3600);
    const minutes = Math.floor(s % 3600 / 60);
    if (hours > 0) return `${hours} h ${minutes} min`;
    return s % 60 === 0 ? `${minutes} min` : `${minutes} min ${s % 60} s`;
  }
  function plural(count, one, many) {
    return `${count} ${count === 1 ? one : many}`;
  }
  function clipNumber(id) {
    return id.split("-")[0] ?? id;
  }
  function typing(target) {
    if (!(target instanceof HTMLElement)) return false;
    if (target.isContentEditable) return true;
    return target.matches("input, textarea, select");
  }
  var NAME = "baitreel.approver";
  function savedName() {
    try {
      return localStorage.getItem(NAME) ?? "";
    } catch {
      return "";
    }
  }
  function saveName(name) {
    try {
      localStorage.setItem(NAME, name);
    } catch {
    }
  }

  // src/ui.ts
  var shelf = null;
  function notices() {
    if (shelf === null) {
      shelf = h("div", { class: "notices", "aria-live": "polite", "aria-label": "Messages" });
      document.body.append(shelf);
    }
    return shelf;
  }
  function notify(message2, tone = "info") {
    const note = h("div", { class: `notice ${tone}`, role: tone === "info" ? "status" : "alert" });
    const text = h("p", null);
    add(text, ...typeof message2 === "string" ? [message2] : message2);
    const close = h(
      "button",
      { type: "button", class: "quiet", "aria-label": "Dismiss this message", onclick: () => note.remove() },
      "Dismiss"
    );
    note.append(text, close);
    notices().append(note);
    if (tone === "info") window.setTimeout(() => note.remove(), 7e3);
  }
  function fail(error) {
    notify(error instanceof Error ? error.message : "Something went wrong.", "error");
  }
  function ask(question) {
    return new Promise((resolve) => {
      const dialog = h("dialog", { class: "ask" });
      const form = h("form", { method: "dialog" });
      form.append(h("h2", null, question.title));
      for (const part of question.body) {
        form.append(typeof part === "string" ? h("p", null, part) : part);
      }
      let field = null;
      if (question.input) {
        field = h("input", {
          type: "text",
          name: "answer",
          maxlength: 120,
          autocomplete: "name",
          required: true,
          value: question.input.value
        });
        const label = h("label", { class: "field" }, h("span", null, question.input.label), field);
        form.append(label);
        if (question.input.hint) form.append(h("p", { class: "hint" }, question.input.hint));
      }
      const yes = h(
        "button",
        { type: "submit", class: question.danger ? "primary danger" : "primary", value: "yes" },
        question.confirm
      );
      const no = h(
        "button",
        { type: "button", onclick: () => dialog.close("no") },
        question.cancel ?? "Cancel"
      );
      form.append(h("div", { class: "row end" }, no, yes));
      dialog.append(form);
      dialog.addEventListener("close", () => {
        const answer = dialog.returnValue === "yes" ? field?.value.trim() ?? "" : null;
        dialog.remove();
        resolve(field !== null && answer === "" ? null : answer);
      });
      document.body.append(dialog);
      dialog.showModal();
      if (field) {
        field.focus();
        field.select();
      } else if (question.danger) {
        no.focus();
      }
    });
  }
  var SHORTCUTS = [
    ["Space", "Play or pause the clip"],
    ["K", "Keep the catch (once you have played it through)"],
    ["T", "Throw the catch back"],
    ["N", "Next catch"],
    ["P", "Previous catch"],
    ["?", "Show this list"],
    ["Esc", "Close a dialog, or clear a selection"]
  ];
  var helpOpen = false;
  function showShortcuts() {
    if (helpOpen) return;
    helpOpen = true;
    const dialog = h("dialog", { class: "ask keys" });
    const list = h("dl", null);
    for (const [key, what] of SHORTCUTS) {
      list.append(h("dt", null, h("kbd", null, key)), h("dd", null, what));
    }
    const close = h("button", { type: "button", class: "primary", onclick: () => dialog.close() }, "Got it");
    dialog.append(
      h("h2", null, "Keyboard shortcuts"),
      list,
      h(
        "p",
        { class: "hint" },
        "Shortcuts rest while you type in a field. Space always plays or pauses, so press Enter to use a button you have tabbed to."
      ),
      h("div", { class: "row end" }, close)
    );
    dialog.addEventListener("close", () => {
      helpOpen = false;
      dialog.remove();
    });
    document.body.append(dialog);
    dialog.showModal();
    close.focus();
  }
  var dialogOpen = () => document.querySelector("dialog[open]") !== null;

  // src/card.ts
  function cardFace(card) {
    const face = h("div", { class: "guide-card" });
    add(
      face,
      h("p", { class: "guide-name" }, card.name),
      card.plain_label ? h("p", { class: "guide-label" }, card.plain_label) : null,
      card.description ? h("p", { class: "guide-about" }, card.description) : null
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
            card.source_url ? h(
              "a",
              { href: card.source_url, target: "_blank", rel: "noopener noreferrer", referrerpolicy: "no-referrer" },
              card.source_title ?? card.source_url
            ) : card.source_title ?? "the Field Guide"
          )
        )
      );
    }
    if (card.status !== void 0 && card.status !== "reviewed") {
      face.append(
        h(
          "p",
          { class: "warning" },
          "This card is still a draft: nobody has reviewed its advice against the source yet. A clip made from it says so in its approval record."
        )
      );
    }
    return face;
  }
  var CardPicker = class {
    constructor(room) {
      this.room = room;
    }
    room;
    root = h("div", { class: "cards" });
    item = null;
    chosen = "";
    forClip = "";
    sending = false;
    show(item) {
      const key = `${item.id}|${item.tactic.id}`;
      if (key !== this.forClip) {
        this.forClip = key;
        this.chosen = item.tactic.id;
      }
      this.item = item;
      this.build();
    }
    build() {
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
              }
            },
            card.name
          )
        );
      }
      const isCurrent = chosen.id === item.tactic.id;
      redraw(
        this.root,
        h(
          "p",
          { class: "hint" },
          "The stamp, the label and the advice on the clip all come from one Field Guide card. Pick the card that fits what the caller is doing."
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
              onclick: () => void this.apply(chosen)
            },
            this.sending ? "Changing the card" : isCurrent ? "This card is on the clip" : "Put this card on the clip"
          ),
          !isCurrent && !locked ? h("p", { class: "hint grow" }, "The clip is rendered again and must be played through again.") : null
        )
      );
    }
    async apply(card) {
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
  };

  // src/room.ts
  var KINDS = {
    name: "Name",
    number: "Number",
    spelled: "Spelled out",
    email: "Email address",
    web: "Web address",
    address: "Street address",
    date: "Date"
  };
  var kindName = (kind) => KINDS[kind] ?? kind;

  // src/decide.ts
  var Decision = class {
    constructor(room) {
      this.room = room;
    }
    room;
    root = h("section", { class: "decision", "aria-label": "Decide" });
    signature = "";
    item = null;
    busy = false;
    // The parts that change every second, updated in place so a click is never lost.
    meterText = h("p", { class: "meter-text" });
    meterFill = h("div", { class: "fill" });
    meter = h(
      "div",
      { class: "bar gate", role: "progressbar", "aria-label": "How much of the clip has been played" },
      this.meterFill
    );
    aside = h("p", { class: "aside", role: "status" });
    keepButton = h(
      "button",
      { type: "button", class: "keep", "data-fk": "keep", onclick: () => void this.keep() },
      "Keep"
    );
    reason = h("p", { class: "reason", "aria-live": "polite" });
    show(item) {
      this.item = item;
      const signature = JSON.stringify([
        item.id,
        item.status,
        item.render.state,
        item.leak,
        item.kit,
        savedName(),
        this.busy
      ]);
      if (signature !== this.signature) {
        this.signature = signature;
        this.build(item);
      }
      this.tick();
    }
    build(item) {
      if (item.status === "keeper") {
        redraw(this.root, ...this.kept(item));
      } else if (item.status === "throwback") {
        redraw(this.root, ...this.thrownBack(item));
      } else {
        redraw(this.root, this.gate(), this.leak(item), this.buttons());
      }
    }
    // --- A catch waiting for a decision -------------------------------------------
    gate() {
      return h(
        "div",
        { class: "block" },
        h("h3", null, "Play it through"),
        this.meter,
        this.meterText,
        this.aside
      );
    }
    buttons() {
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
              onclick: () => void this.throwBack()
            },
            "Throw back"
          )
        ),
        this.reason,
        h(
          "p",
          { class: "hint" },
          name ? `Approving as ${name}. ` : "Baitreel asks for your name the first time you keep a clip. ",
          name ? h("button", { type: "button", class: "link", "data-fk": "name", onclick: () => void this.rename() }, "Change") : null
        )
      );
    }
    /** Why Keep is locked, or "" if the server should now accept it. */
    blocked(item) {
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
    tick() {
      const item = this.item;
      if (item === null || item.status !== "draft") return;
      const { player } = this.room;
      const total = item.duration;
      const watched = Math.min(item.gate.watched, total);
      const ready = item.render.state === "ready";
      this.meterFill.style.width = `${total > 0 ? item.gate.complete ? 100 : watched / total * 100 : 0}%`;
      this.meter.classList.toggle("done", item.gate.complete);
      this.meter.setAttribute("aria-valuemin", "0");
      this.meter.setAttribute("aria-valuemax", String(Math.round(total)));
      this.meter.setAttribute("aria-valuenow", String(Math.round(watched)));
      let text = `Played ${Math.floor(watched)} of ${Math.round(total)} s`;
      if (item.gate.complete) text = `Played all ${Math.round(total)} s. Nothing unheard.`;
      else if (!ready) text = `Played 0 of ${Math.round(total)} s. The count starts when the clip is ready.`;
      if (this.meterText.textContent !== text) this.meterText.textContent = text;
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
              `Go back to ${clock(watched)}`
            )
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
    leak(item) {
      const block = h("div", { class: "block leak" }, h("h3", null, "Leak check"));
      const state = item.render.state;
      const { leak } = item;
      if (state === "checking") {
        block.classList.add("working");
        block.append(
          h("p", null, "Listening to the finished clip for anything that slipped past the bleeps.")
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
            "Baitreel transcribed the finished clip again and heard no personal details. Your own ears are still the last check."
          )
        );
      } else {
        const dismissed = leak.state === "dismissed";
        block.classList.add(dismissed ? "dismissed" : "found");
        block.append(
          h(
            "p",
            null,
            h("strong", null, dismissed ? "Overruled. " : "Heard something. "),
            dismissed ? `${leak.dismissed_by} listened and said this is not a personal detail. The approval record will say so.` : "The finished clip seems to say a personal detail out loud. Listen to each one."
          )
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
                  onclick: () => this.room.player.seek(Math.max(finding.at - 1, 0), true)
                },
                h("span", { class: "at" }, clock(finding.at)),
                h("span", { class: "heard" }, finding.heard),
                h("span", { class: "what" }, `${kindName(finding.kind)}: ${finding.reason}`)
              )
            )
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
                  onclick: () => this.room.openRedactions(item.id)
                },
                "Fix it in the Redaction Room"
              ),
              h(
                "button",
                { type: "button", "data-fk": "not-personal", onclick: () => void this.notPersonal() },
                "I listened, this is not personal"
              )
            )
          );
        }
      }
      return block;
    }
    async notPersonal() {
      const item = this.item;
      if (item === null) return;
      const name = await ask({
        title: "Not a personal detail?",
        body: [
          "You are saying that you listened to this clip and what the leak check heard is safe to publish. The approval record will show that the check was overruled, and by whom."
        ],
        confirm: "I listened, it is not personal",
        input: { label: "Your name", value: savedName() || this.room.detail.bait.attested_by }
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
    async keep() {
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
            "Your name goes in the approval record that travels with every clip you keep. Baitreel remembers it on this computer, so it only asks once."
          ],
          confirm: "Keep this catch",
          input: { label: "Your name", value: this.room.detail.bait.attested_by }
        });
        if (answer === null) return;
        name = answer;
      }
      this.busy = true;
      this.show(item);
      await this.room.player.flushed();
      try {
        await api.keep(this.room.detail.bait.id, item.id, name);
        saveName(name);
        notify(`Catch ${clipNumber(item.id)} is a keeper. Its publish kit is ready.`);
      } catch (error) {
        fail(error);
      } finally {
        this.busy = false;
      }
      await this.room.refresh(item.id);
    }
    /** Keep was asked for while it is locked: draw the eye to the reason. */
    nudge() {
      this.reason.classList.remove("nudge");
      void this.reason.offsetWidth;
      this.reason.classList.add("nudge");
    }
    async throwBack() {
      const item = this.item;
      if (item === null || item.status !== "draft" || this.busy) return;
      this.room.player.leave();
      await this.room.player.flushed();
      try {
        await api.throwBack(this.room.detail.bait.id, item.id);
      } catch (error) {
        fail(error);
      }
      await this.room.refresh(item.id);
    }
    async rename() {
      const name = await ask({
        title: "Your name",
        body: ["This name goes in the approval record of every clip you keep from now on."],
        confirm: "Use this name",
        input: { label: "Your name", value: savedName() }
      });
      if (name === null) return;
      saveName(name);
      if (this.item) this.show(this.item);
    }
    // --- After the decision -------------------------------------------------------
    kept(item) {
      const kit = item.kit;
      return [
        h(
          "div",
          { class: "block outcome keeper" },
          h("p", { class: "stamp keeper" }, "Keeper"),
          h(
            "p",
            null,
            "A person played this clip through and kept it. Nothing has been posted: the publish kit is a folder on this computer, and uploading it is up to you."
          ),
          kit ? h(
            "div",
            { class: "kit" },
            h("p", { class: "label" }, "The publish kit is in"),
            h("p", { class: "path" }, kit),
            h(
              "button",
              { type: "button", "data-fk": "reveal", onclick: () => void this.reveal(item) },
              "Show in folder"
            )
          ) : h("p", { class: "muted" }, "Its publish kit is no longer in the exports folder.")
        ),
        h(
          "div",
          { class: "block" },
          h(
            "button",
            { type: "button", "data-fk": "reopen", onclick: () => void this.reopen(item) },
            "Put back in the queue"
          ),
          h("p", { class: "hint" }, "This removes the publish kit. The clip must be played and kept again.")
        )
      ];
    }
    thrownBack(item) {
      return [
        h(
          "div",
          { class: "block outcome throwback" },
          h("p", { class: "stamp throwback" }, "Thrown back"),
          h("p", null, "This catch will not be exported. Changed your mind?"),
          h(
            "button",
            { type: "button", "data-fk": "reopen", onclick: () => void this.reopen(item) },
            "Put back in the queue"
          )
        )
      ];
    }
    async reveal(item) {
      try {
        await api.reveal(this.room.detail.bait.id, item.id);
      } catch (error) {
        fail(error);
      }
    }
    async reopen(item) {
      if (item.status === "keeper") {
        const sure = await ask({
          title: "Put this keeper back in the queue?",
          body: [
            "Its publish kit will be removed from the exports folder. A copy you already took or posted is not affected. To export it again, play it through and keep it again."
          ],
          confirm: "Remove the kit and put it back",
          cancel: "Leave it kept",
          danger: true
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
  };

  // src/print.ts
  var PRESETS = [
    {
      id: "standard",
      name: "Standard",
      about: "Up to 12 words on screen at a time. The usual pace."
    },
    {
      id: "large-print",
      name: "Large print",
      about: "Bigger words, no more than about 7 at a time, and longer to read the advice. The clip runs a few seconds longer."
    }
  ];
  var PrintSize = class {
    constructor(room) {
      this.room = room;
    }
    room;
    root = h("div", { class: "cards" });
    item = null;
    chosen = "standard";
    forClip = "";
    sending = false;
    show(item) {
      const key = `${item.id}|${item.preset}`;
      if (key !== this.forClip) {
        this.forClip = key;
        this.chosen = item.preset;
      }
      this.item = item;
      this.build();
    }
    build() {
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
              }
            },
            preset.name
          )
        );
      }
      const chosen = PRESETS.find((preset) => preset.id === this.chosen) ?? PRESETS[0];
      const isCurrent = chosen.id === item.preset;
      redraw(
        this.root,
        h(
          "p",
          { class: "hint" },
          "Large print is made for older viewers and small screens. The recording and the advice stay the same."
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
              onclick: () => void this.apply(chosen.id)
            },
            this.sending ? "Changing the text size" : isCurrent ? "The clip uses this size" : `Use ${chosen.name.toLowerCase()}`
          ),
          !isCurrent && !locked ? h("p", { class: "hint grow" }, "The clip is rendered again and must be played through again.") : null
        )
      );
    }
    async apply(preset) {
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
  };

  // src/words.ts
  var SPEAKERS = { scammer: "Scammer", target: "Scambaiter" };
  var Words = class _Words {
    constructor(label, host) {
      this.host = host;
      this.root = h("div", { class: "transcript", role: "group", "aria-label": label, "data-keys": "own" });
      this.root.addEventListener("keydown", (event) => this.key(event));
      this.root.addEventListener("mousedown", (event) => {
        const ref = this.refOf(event.target);
        if (ref === null || event.button !== 0) return;
        this.dragging = true;
        this.setFocus(ref, true);
        this.host.pick(ref, event.shiftKey);
        event.preventDefault();
      });
      this.root.addEventListener("mouseover", (event) => {
        if (!this.dragging || this.host.drag === void 0) return;
        const ref = this.refOf(event.target);
        if (ref !== null) this.host.drag(ref);
      });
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
    host;
    root;
    lines = [];
    shape = "";
    buttons = /* @__PURE__ */ new Map();
    rows = /* @__PURE__ */ new Map();
    focus = null;
    dragging = false;
    speaking = null;
    /** Is the mouse button still down on the words? */
    get held() {
      return this.dragging;
    }
    /** The button for a word, if it is on screen. */
    buttonFor(ref) {
      return this.buttons.get(_Words.key(ref));
    }
    static key(ref) {
      return `${ref.segment}:${ref.word}`;
    }
    refOf(target) {
      if (!(target instanceof Element)) return null;
      const button = target.closest("button.w");
      if (button === null) return null;
      return { segment: Number(button.dataset["line"]), word: Number(button.dataset["word"]) };
    }
    /**
     * Show these lines. Call again whenever the bait's data is fetched again:
     * the words are only laid out afresh if they are different words, but the
     * marks are always painted from the newest data.
     */
    show(lines) {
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
            word.text
          );
          this.buttons.set(_Words.key({ segment: line.id, word: i }), button);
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
              onclick: () => this.host.listen(line)
            },
            clock(line.start)
          ),
          words
        );
        this.rows.set(line.id, row);
        return row;
      });
      this.root.replaceChildren(...rows);
      if (this.focus === null || !this.buttons.has(_Words.key(this.focus))) {
        const first = lines.find((line) => line.words.length > 0);
        this.focus = first ? { segment: first.id, word: 0 } : null;
      }
      this.paint();
    }
    /** Set every word's marks again, after a selection or the data changed. */
    paint() {
      for (const line of this.lines) {
        const row = this.rows.get(line.id);
        if (row) row.className = `line ${this.host.markLine?.(line) ?? ""}`.trim();
        line.words.forEach((word, i) => {
          const ref = { segment: line.id, word: i };
          const button = this.buttons.get(_Words.key(ref));
          if (button === void 0) return;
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
    now(seconds) {
      let found = null;
      if (seconds !== null) {
        for (const line of this.lines) {
          if (seconds < line.start - 0.5 || seconds > line.end + 0.5) continue;
          const index = line.words.findIndex((word) => seconds >= word.start && seconds < word.end + 0.05);
          if (index >= 0) found = this.buttons.get(_Words.key({ segment: line.id, word: index })) ?? null;
        }
      }
      if (found === this.speaking) return;
      this.speaking?.classList.remove("now");
      found?.classList.add("now");
      this.speaking = found;
    }
    setFocus(ref, move) {
      const old = this.focus ? this.buttons.get(_Words.key(this.focus)) : void 0;
      const next = this.buttons.get(_Words.key(ref));
      if (next === void 0) return;
      if (old) old.tabIndex = -1;
      next.tabIndex = 0;
      this.focus = ref;
      if (move) next.focus({ preventScroll: false });
    }
    /** Bring a line into view and flash it. */
    reveal(lineId) {
      const row = this.rows.get(lineId);
      if (row === void 0) return;
      row.scrollIntoView({ block: "center", behavior: "auto" });
      row.classList.remove("flash");
      void row.offsetWidth;
      row.classList.add("flash");
    }
    key(event) {
      const at = this.refOf(event.target);
      if (at === null || event.ctrlKey || event.metaKey || event.altKey) return;
      const index = this.lines.findIndex((line2) => line2.id === at.segment);
      const line = this.lines[index];
      if (line === void 0) return;
      let to = null;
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
    edge(index, step, which) {
      for (let i = index; i >= 0 && i < this.lines.length; i += step) {
        const line = this.lines[i];
        if (line && line.words.length > 0) {
          return { segment: line.id, word: which === "first" ? 0 : line.words.length - 1 };
        }
      }
      return null;
    }
  };

  // src/trim.ts
  var LEAD_IN = 0.15;
  var TAIL = 0.3;
  var SLACK = LEAD_IN + TAIL;
  var SHORTEST_REPLAY = 0.8;
  var AROUND = 2;
  var EDGES = [
    { edge: "first", label: "Clip starts", help: "the first word the viewer hears" },
    { edge: "quote", label: "Replay starts", help: "the first word of the line that is played again" },
    { edge: "last", label: "Clip ends", help: "the last word of the call in the clip" }
  ];
  var same = (a, b) => a.segment === b.segment && a.word === b.word;
  var before = (a, b) => a.segment < b.segment || a.segment === b.segment && a.word <= b.word;
  var Trim = class {
    constructor(room) {
      this.room = room;
      this.words = new Words("The call around this clip. Pick a word to move the chosen edge.", {
        pick: (ref) => this.pick(ref),
        mark: (ref, word) => this.mark(ref, word),
        describe: (ref, word) => this.describe(ref, word),
        listen: (line) => this.room.recording.playFrom(line.start)
      });
    }
    room;
    root = h("div", { class: "trim" });
    words;
    tools = h("div", { class: "tools", role: "radiogroup", "aria-label": "Which edge to move" });
    measures = h("div", { class: "measures" });
    actions = h("div", { class: "row wrap" });
    item = null;
    base = "";
    window = null;
    tool = "first";
    earlier = AROUND;
    later = AROUND;
    sending = false;
    laid = false;
    show(item) {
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
    lineOf(id) {
      return this.room.detail.lines.find((line) => line.id === id);
    }
    wordAt(ref) {
      return this.lineOf(ref.segment)?.words[ref.word];
    }
    build() {
      const item = this.item;
      const window2 = this.window;
      if (item === null) return;
      if (window2 === null) {
        this.laid = false;
        redraw(this.root, h("p", { class: "muted" }, "This clip's words could not be matched to the transcript, so it cannot be trimmed."));
        return;
      }
      const lines = this.room.detail.lines;
      const from = Math.max(lines.findIndex((line) => line.id === window2.first.segment) - this.earlier, 0);
      const lastIndex = lines.findIndex((line) => line.id === window2.last.segment);
      const to = Math.min((lastIndex < 0 ? lines.length - 1 : lastIndex) + this.later, lines.length - 1);
      const shown = lines.slice(from, to + 1);
      this.words.show(shown);
      this.drawTools(window2);
      this.drawMeasures(item, window2);
      const more = (label, fk, grow, possible) => h(
        "button",
        {
          type: "button",
          class: "link more",
          "data-fk": fk,
          disabled: !possible,
          onclick: () => {
            grow();
            this.build();
          }
        },
        label
      );
      if (!this.laid) {
        this.laid = true;
        this.root.replaceChildren(
          h(
            "p",
            { class: "hint" },
            "Choose an edge, then pick the word it should sit on. Edges snap to whole words, and a bleeped detail is never cut in half."
          ),
          this.tools,
          h("div", { class: "more-row", "data-slot": "earlier" }),
          this.words.root,
          h("div", { class: "more-row", "data-slot": "later" }),
          this.measures,
          this.actions
        );
      }
      const earlier = this.root.querySelector('[data-slot="earlier"]');
      const later = this.root.querySelector('[data-slot="later"]');
      if (earlier) redraw(earlier, more("Show earlier lines", "earlier", () => this.earlier += 3, from > 0));
      if (later) redraw(later, more("Show later lines", "later", () => this.later += 3, to < lines.length - 1));
    }
    drawTools(window2) {
      redraw(
        this.tools,
        ...EDGES.map(({ edge, label, help }) => {
          const ref = window2[edge];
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
              }
            },
            h("span", { class: "tool-name" }, label),
            h("span", { class: "tool-word" }, word ? `“${word.text}”` : "?"),
            h("span", { class: "tool-time" }, word ? clock(edge === "last" ? word.end : word.start) : "")
          );
        })
      );
    }
    /** How long the clip's play and replay would be, the way the server counts them. */
    measure(window2) {
      const first = this.wordAt(window2.first);
      const quote = this.wordAt(window2.quote);
      const last = this.wordAt(window2.last);
      if (!first || !quote || !last) return null;
      const from = Math.max(first.start - LEAD_IN, 0);
      const to = Math.min(last.end + TAIL, this.room.detail.bait.duration);
      const quoteFrom = Math.max(quote.start - LEAD_IN, from);
      return { play: to - from, replay: to - quoteFrom, from, to };
    }
    problem(window2) {
      const { limits } = this.room.detail;
      if (!before(window2.first, window2.quote) || !before(window2.quote, window2.last)) {
        return "The clip has to start before the replay does, and the replay before the end.";
      }
      const m = this.measure(window2);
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
    drawMeasures(item, window2) {
      const { limits } = this.room.detail;
      const m = this.measure(window2);
      const meter = (label, value, limit) => {
        const over = value > limit + SLACK;
        const fill = h("div", { class: "fill" });
        fill.style.width = `${Math.min(value / limit * 100, 100)}%`;
        return h(
          "div",
          { class: over ? "measure over" : "measure" },
          h("p", null, h("span", null, label), h("b", null, secs(value)), h("span", { class: "muted" }, `limit ${Math.round(limit)} s`)),
          h("div", { class: "bar" }, fill)
        );
      };
      const changed = JSON.stringify(window2) !== JSON.stringify(item.window);
      const problem = this.problem(window2);
      redraw(
        this.measures,
        m ? meter("Plays", m.play, limits.max_play) : null,
        m ? meter("Replays", m.replay, limits.max_quote) : null,
        problem ? h("p", { class: "problem", role: "alert" }, problem) : null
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
            onclick: () => void this.apply()
          },
          this.sending ? "Trimming" : "Apply the trim"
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
            }
          },
          "Undo changes"
        ),
        m ? h(
          "button",
          {
            type: "button",
            "data-fk": "hear-trim",
            title: "Play this stretch of the recording, before any bleeps",
            onclick: () => this.room.recording.playRange(m.from, m.to)
          },
          "Listen to this stretch"
        ) : null,
        changed && problem === "" && !locked ? h("p", { class: "hint grow" }, "Applying renders the clip again (about half a minute) and it must be played through again.") : null
      );
    }
    pick(ref) {
      const window2 = this.window;
      const item = this.item;
      if (window2 === null || item === null || item.status !== "draft") return;
      const key = this.wordAt(ref)?.redaction;
      const run = key ? this.room.detail.redactions.find((r) => r.key === key) : void 0;
      let to = ref;
      if (run) to = { segment: ref.segment, word: this.tool === "last" ? run.last_word : run.first_word };
      window2[this.tool] = to;
      if (this.tool === "first" && !before(window2.first, window2.quote)) window2.quote = { ...to };
      if (this.tool === "quote" && !before(window2.first, window2.quote)) window2.first = { ...to };
      this.build();
    }
    mark(ref, word) {
      const window2 = this.window;
      if (window2 === null) return "";
      const classes = [];
      const inside = before(window2.first, ref) && before(ref, window2.last);
      classes.push(inside ? "in" : "out");
      if (inside && before(window2.quote, ref)) classes.push("tactic");
      if (word.redaction) classes.push("detail");
      if (same(ref, window2.first)) classes.push("edge-first");
      if (same(ref, window2.quote)) classes.push("edge-quote");
      if (same(ref, window2.last)) classes.push("edge-last");
      return classes.join(" ");
    }
    describe(ref, word) {
      const window2 = this.window;
      if (window2 === null) return "";
      const notes = [];
      if (same(ref, window2.first)) notes.push("the clip starts here");
      if (same(ref, window2.quote)) notes.push("the replay starts here");
      if (same(ref, window2.last)) notes.push("the clip ends here");
      if (word.redaction) notes.push("bleeped");
      return notes.join(", ");
    }
    async apply() {
      const item = this.item;
      const window2 = this.window;
      if (item === null || window2 === null || this.sending) return;
      this.sending = true;
      this.build();
      try {
        const next = await api.edit(this.room.detail.bait.id, item.id, { window: window2 });
        this.sending = false;
        this.room.replace(next, "trim");
      } catch (error) {
        this.sending = false;
        this.build();
        fail(error);
      }
    }
  };

  // src/catch.ts
  var CatchView = class {
    constructor(room) {
      this.room = room;
      this.decision = new Decision(room);
      this.trim = new Trim(room);
      this.cards = new CardPicker(room);
      this.trimBox = h(
        "details",
        { class: "edit" },
        h("summary", { "data-fk": "open-trim" }, "Trim the clip"),
        this.trim.root
      );
      this.cardBox = h(
        "details",
        { class: "edit" },
        h("summary", { "data-fk": "open-card" }, "Change the Field Guide card"),
        this.cards.root
      );
      this.print = new PrintSize(room);
      this.printBox = h(
        "details",
        { class: "edit" },
        h("summary", { "data-fk": "open-print" }, "Change the text size"),
        this.print.root
      );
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
          this.printBox
        )
      );
    }
    room;
    root = h("div", { class: "catch" });
    decision;
    head = h("header", { class: "catch-head" });
    trim;
    cards;
    print;
    trimBox;
    cardBox;
    printBox;
    locked = h("p", { class: "hint", hidden: true }, "Put this catch back in the queue to change it.");
    headKey = "";
    show(item) {
      this.drawHead(item);
      this.decision.show(item);
      this.locked.hidden = item.status === "draft";
      this.editors();
    }
    editors() {
      const item = this.room.current;
      if (item === null) return;
      if (this.trimBox.open) this.trim.show(item);
      if (this.cardBox.open) this.cards.show(item);
      if (this.printBox.open) this.print.show(item);
    }
    drawHead(item) {
      const { bait: bait2 } = this.room.detail;
      const key = JSON.stringify([item.id, item.tactic, item.card_status, item.edited, item.preset, item.play_start, item.play_end, item.duration]);
      if (key === this.headKey) return;
      this.headKey = key;
      const tags = [];
      if (bait2.kind === "scripted-demo") {
        tags.push(h("span", { class: "tag demo", title: "Synthetic voices reading a script. Not a real call." }, "Scripted demo"));
      }
      if (item.card_status !== "reviewed") {
        tags.push(
          h(
            "span",
            { class: "tag draft", title: "The advice on this clip comes from a Field Guide card nobody has reviewed yet." },
            "Draft Field Guide card"
          )
        );
      }
      if (item.edited) tags.push(h("span", { class: "tag" }, "Edited by hand"));
      if (item.preset === "large-print") tags.push(h("span", { class: "tag" }, "Large print"));
      const by = item.flag.spotter === "person" ? "Marked by a person." : `Flagged by ${item.flag.spotter || "Baitreel"}. ${item.flag.why}`;
      redraw(
        this.head,
        h(
          "p",
          { class: "kicker" },
          `Catch ${clipNumber(item.id)}, ${clock(item.play_start)} to ${clock(item.play_end)} of the call`
        ),
        h("h2", { class: "tactic-name" }, item.tactic.name),
        item.tactic.plain_label ? h("p", { class: "tactic-label" }, item.tactic.plain_label) : null,
        tags.length ? h("p", { class: "tags" }, ...tags) : null,
        h("p", { class: "by" }, by.trim())
      );
    }
  };

  // src/player.ts
  var BEATS = {
    play: "The play",
    flag: "Flag",
    replay: "Replay",
    counter: "What to do",
    credit: "Credit"
  };
  var WAITING = {
    queued: "In line to be rendered",
    rendering: "Rendering",
    checking: "Listening for leaks",
    failed: "The render failed",
    waiting: "Not rendered yet"
  };
  var Player = class {
    constructor(host) {
      this.host = host;
      this.playButton = h("button", {
        type: "button",
        class: "playbutton",
        "data-fk": "play",
        onclick: () => this.toggle()
      });
      this.muteButton = h("button", { type: "button", class: "quiet", onclick: () => this.mute() });
      this.speed = h(
        "select",
        { "aria-label": "Playing speed", onchange: () => this.setRate() },
        ...[1, 1.25, 1.5, 2].map((r) => h("option", { value: r }, `${r}×`))
      );
      this.screen.append(this.video, this.stagebox, this.overlay);
      this.root = h(
        "div",
        { class: "player" },
        this.screen,
        h(
          "div",
          { class: "controls" },
          h("div", { class: "row" }, this.playButton, this.time, h("span", { class: "grow" }), this.muteButton, this.speed),
          this.scrub,
          this.beatStrip
        )
      );
      const video = this.video;
      video.addEventListener("click", () => this.toggle());
      video.addEventListener("play", () => {
        this.host.onStart();
        this.heard = this.audible;
        this.rateWas = video.playbackRate;
        this.report(video.currentTime, true);
        this.sync();
      });
      video.addEventListener("timeupdate", () => {
        if (video.seeking || this.seeking) return;
        this.last = video.currentTime;
        if (this.playing && performance.now() - this.lastSent >= 1e3) this.report(this.last, true);
        this.sync();
      });
      video.addEventListener("pause", () => {
        if (!this.seeking) this.endStretch(video.currentTime);
        this.sync();
      });
      video.addEventListener("ended", () => this.sync());
      video.addEventListener("seeking", () => {
        if (this.seeking) return;
        this.seeking = true;
        if (!video.paused) this.endStretch(this.last);
      });
      video.addEventListener("seeked", () => {
        this.seeking = false;
        this.last = video.currentTime;
        if (this.playing) this.report(this.last, true);
        this.sync();
      });
      const changed = () => {
        if (this.playing) this.report(video.currentTime, true, this.heard, this.rateWas);
        this.heard = this.audible;
        this.rateWas = video.playbackRate;
        if (this.playing) this.report(video.currentTime, true);
        this.sync();
      };
      video.addEventListener("volumechange", changed);
      video.addEventListener("ratechange", changed);
      video.addEventListener("loadedmetadata", () => this.sync());
      video.addEventListener("error", () => {
        if (this.mode !== "video" || !video.getAttribute("src")) return;
        if (!this.stale()) this.note("This clip's file could not be played. Reload the page to try again.");
      });
      this.scrub.addEventListener("input", () => this.seek(Number(this.scrub.value)));
      new ResizeObserver(() => this.fit()).observe(this.screen);
      this.sync();
    }
    host;
    root;
    video = h("video", { playsinline: true, preload: "auto" });
    screen = h("div", { class: "screen" });
    stagebox = h("div", { class: "stagebox", hidden: true });
    overlay = h("div", { class: "overlay", hidden: true });
    playButton;
    time = h("span", { class: "time" }, "0:00 / 0:00");
    scrub = h("input", {
      type: "range",
      class: "scrub",
      min: 0,
      max: 1,
      step: 0.01,
      value: 0,
      "aria-label": "Position in the clip"
    });
    beatStrip = h("div", { class: "beats" });
    muteButton;
    speed;
    item = null;
    mode = "preview";
    // Reporting to the play-through gate.
    chain = Promise.resolve();
    lastSent = 0;
    last = 0;
    // where the clip was at the last tick that was not a seek
    seeking = false;
    loaded = "";
    // the SHA-256 of the file in the player, taken when it was loaded
    staleAt = 0;
    heard = true;
    // was the stretch now ending audible, and at what speed?
    rateWas = 1;
    // The silent preview.
    frame = null;
    stage = null;
    spec = null;
    loadedSpec = null;
    at = 0;
    running = false;
    raf = 0;
    stamp = 0;
    // --- What is showing ----------------------------------------------------------
    /** Show a catch, or the same catch again after something about it changed. */
    show(item, startAt) {
      const previous = this.item;
      const real = item.clip !== "" && (item.render.state === "ready" || item.status !== "draft");
      const changed = previous === null || previous.id !== item.id;
      if (changed || this.mode === "video" && (!real || this.video.getAttribute("src") !== item.clip)) {
        this.leave();
      }
      this.item = item;
      this.spec = item.spec;
      if (real) {
        if (this.running) this.stop();
        this.mode = "video";
        if (this.video.getAttribute("src") !== item.clip) {
          this.video.src = item.clip;
          this.loaded = item.clip_sha256;
          this.video.playbackRate = Number(this.speed.value);
          this.last = 0;
        }
      } else {
        this.mode = "preview";
        if (this.video.getAttribute("src")) {
          this.video.removeAttribute("src");
          this.video.load();
        }
        if (changed) this.at = 0;
        if (startAt !== void 0) this.at = startAt;
        this.at = Math.min(this.at, item.duration);
        this.draw();
      }
      this.video.hidden = this.mode !== "video";
      this.stagebox.hidden = this.mode !== "preview";
      this.wait(item);
      if (this.mode === "video" && this.video.error !== null && this.video.getAttribute("src") === item.clip) {
        this.note("This clip's file could not be played. Put it back through the renderer by trimming it, or start Baitreel again.");
      }
      this.beats(item);
      this.sync();
    }
    wait(item) {
      this.overlay.replaceChildren();
      if (this.mode === "video") {
        this.overlay.hidden = true;
        return;
      }
      const { state, progress, error } = item.render;
      this.overlay.hidden = false;
      this.overlay.className = `overlay ${state}`;
      let label = WAITING[state] ?? "Getting ready";
      if (state === "rendering") label = `Rendering ${Math.round(progress * 100)}%`;
      this.overlay.append(h("p", { class: "state" }, label));
      if (state === "rendering" || state === "queued" || state === "checking") {
        const bar = h("div", { class: "bar", role: "progressbar", "aria-label": label });
        const fill = h("div", { class: state === "rendering" ? "fill" : "fill busy" });
        if (state === "rendering") {
          fill.style.width = `${Math.round(progress * 100)}%`;
          bar.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
        }
        bar.append(fill);
        this.overlay.append(bar);
      }
      if (state === "failed" || state === "waiting") {
        if (error) this.overlay.append(h("p", { class: "why" }, error));
        this.overlay.append(
          h(
            "button",
            { type: "button", "data-fk": "retry", onclick: () => this.host.onRetry(item.id) },
            state === "failed" ? "Try again" : "Render it now"
          )
        );
        this.overlay.append(h("p", { class: "preview-note" }, "This is a preview without sound."));
      } else {
        this.overlay.append(
          h("p", { class: "preview-note" }, "This is a preview without sound. The real clip is on its way.")
        );
      }
    }
    note(message2) {
      this.overlay.hidden = false;
      this.overlay.className = "overlay failed";
      this.overlay.replaceChildren(h("p", { class: "why" }, message2));
    }
    beats(item) {
      const total = item.duration || 1;
      this.beatStrip.replaceChildren(
        ...item.beats.map((beat) => {
          const label = BEATS[beat.name];
          const roomy = (beat.end - beat.start) / total > 0.12;
          const part = h(
            "button",
            {
              type: "button",
              tabindex: -1,
              title: `${label}, from ${clock(beat.start)}`,
              "aria-label": `Jump to: ${label}`,
              onclick: () => this.seek(beat.start)
            },
            roomy ? label : ""
          );
          part.style.flexGrow = String(Math.max(beat.end - beat.start, 0.1));
          return part;
        })
      );
    }
    // --- State others ask about ---------------------------------------------------
    get showing() {
      return this.item?.id ?? null;
    }
    get real() {
      return this.mode === "video";
    }
    get playing() {
      return this.mode === "video" ? !this.video.paused && !this.video.ended : this.running;
    }
    get position() {
      return this.mode === "video" ? this.video.currentTime : this.at;
    }
    get length() {
      const own = this.video.duration;
      if (this.mode === "video" && Number.isFinite(own) && own > 0) return own;
      return this.item?.duration ?? 0;
    }
    get audible() {
      return !this.video.muted && this.video.volume > 0;
    }
    get rate() {
      return this.video.playbackRate;
    }
    /** Does playing right now count toward the play-through? */
    get counted() {
      const item = this.item;
      return this.mode === "video" && item !== null && item.status === "draft" && item.render.state === "ready";
    }
    // --- Controls -----------------------------------------------------------------
    toggle() {
      if (this.item === null) return;
      if (this.mode === "video") {
        if (this.video.paused || this.video.ended) {
          this.video.play().catch(() => this.note("The browser would not play this clip."));
        } else {
          this.video.pause();
        }
      } else if (this.running) {
        this.stop();
      } else {
        this.run();
      }
    }
    pause() {
      if (this.mode === "video") this.video.pause();
      else if (this.running) this.stop();
    }
    seek(seconds, thenPlay = false) {
      const to = Math.min(Math.max(seconds, 0), this.length);
      if (this.mode === "video") {
        this.video.currentTime = to;
        if (thenPlay && this.video.paused) {
          this.video.play().catch(() => this.note("The browser would not play this clip."));
        }
      } else {
        this.at = to;
        this.draw();
        this.sync();
      }
    }
    mute() {
      this.video.muted = !this.video.muted;
    }
    setRate() {
      this.video.playbackRate = Number(this.speed.value);
    }
    /** Resolves once every report so far has reached the server. */
    flushed() {
      return this.chain;
    }
    /** Stop, and close the books on whatever was playing. */
    leave() {
      if (this.mode === "video" && this.playing) {
        this.endStretch(this.video.currentTime);
        this.seeking = true;
        this.video.pause();
        this.seeking = false;
      }
      if (this.running) this.stop();
    }
    sync() {
      const playing = this.playing;
      const total = this.length;
      const now = Math.min(this.position, total);
      this.playButton.replaceChildren(
        svg(
          "svg",
          { viewBox: "0 0 20 20", "aria-hidden": "true" },
          svg("path", { d: playing ? "M5 3h4v14H5zM11 3h4v14h-4z" : "M5 3l12 7-12 7z" })
        )
      );
      this.playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
      this.playButton.title = playing ? "Pause (Space)" : "Play (Space)";
      this.time.textContent = `${clock(now)} / ${clock(total)}`;
      this.scrub.max = String(total || 1);
      if (document.activeElement !== this.scrub || !this.seeking) this.scrub.value = String(now);
      this.scrub.style.setProperty("--at", total > 0 ? `${now / total * 100}%` : "0%");
      this.scrub.setAttribute("aria-valuetext", `${clock(now)} of ${clock(total)}`);
      const muted = !this.audible;
      this.muteButton.textContent = muted ? "Sound is off" : "Sound on";
      this.muteButton.setAttribute("aria-pressed", String(muted));
      this.muteButton.title = muted ? "Turn the sound on" : "Turn the sound off";
      this.muteButton.classList.toggle("alert", muted && this.mode === "video");
      this.muteButton.disabled = this.mode !== "video";
      this.speed.disabled = this.mode !== "video";
      this.host.onState();
    }
    // --- Telling the server where the playhead is ---------------------------------
    report(position, playing, audible = this.audible, rate = this.rate) {
      const item = this.item;
      if (item === null || !this.counted || !Number.isFinite(position)) return;
      const { baitId } = this.host;
      const clipId = item.id;
      const clip2 = this.loaded;
      if (clip2 === "") return;
      this.lastSent = performance.now();
      this.chain = this.chain.then(async () => {
        try {
          const gate = await api.played(baitId, clipId, {
            clip: clip2,
            position: Math.max(position, 0),
            playing,
            audible,
            rate
          });
          this.host.onGate(clipId, gate);
        } catch (error) {
          if (error instanceof Refusal && error.status === 409 && this.item?.id === clipId) this.stale();
        }
      });
    }
    /** Ask for the clip again, at most once every few seconds. Returns false if it just did. */
    stale() {
      const item = this.item;
      const now = performance.now();
      if (item === null || this.staleAt !== 0 && now - this.staleAt < 4e3) return false;
      this.staleAt = now;
      this.host.onStale(item.id);
      return true;
    }
    /**
     * The clip was playing up to `position` and has now stopped or jumped.
     * Say so in two steps: the stretch that just played, then that it is over.
     * Without the first step the last second before every pause would be lost,
     * and the count could not pick up again where it left off.
     */
    endStretch(position) {
      this.report(position, true, this.heard, this.rateWas);
      this.report(position, false);
    }
    // --- The silent preview -------------------------------------------------------
    fit() {
      this.stagebox.style.setProperty("--k", String(this.screen.clientWidth / 1080));
    }
    draw() {
      if (this.frame === null) {
        const frame = h("iframe", {
          src: "stage/index.html",
          title: "A silent preview of the clip",
          tabindex: -1,
          "aria-hidden": "true",
          scrolling: "no"
        });
        frame.addEventListener("load", () => {
          const inner = frame.contentWindow;
          this.stage = inner?.stage ?? null;
          this.loadedSpec = null;
          this.draw();
        });
        this.frame = frame;
        this.stagebox.append(frame);
        this.fit();
        return;
      }
      const stage = this.stage;
      if (stage === null || this.spec === null) return;
      if (this.loadedSpec !== this.spec) {
        const spec = this.spec;
        this.loadedSpec = spec;
        stage.load(spec).then(() => {
          if (this.loadedSpec === spec && this.mode === "preview") stage.seek(this.at);
        }).catch(() => {
        });
        return;
      }
      try {
        stage.seek(this.at);
      } catch {
      }
    }
    run() {
      if (this.at >= this.length - 0.05) this.at = 0;
      this.running = true;
      this.stamp = performance.now();
      const step = (now) => {
        if (!this.running) return;
        this.at += (now - this.stamp) / 1e3;
        this.stamp = now;
        if (this.at >= this.length) {
          this.at = this.length;
          this.running = false;
        }
        this.draw();
        this.sync();
        if (this.running) this.raf = requestAnimationFrame(step);
      };
      this.raf = requestAnimationFrame(step);
      this.sync();
    }
    stop() {
      this.running = false;
      cancelAnimationFrame(this.raf);
      this.sync();
    }
    /** Where the preview should open after an edit, so the change is the first thing seen. */
    static openingFor(item, edit) {
      return edit === "trim" ? Math.min(1.2, item.duration) : flagTime(item);
    }
  };
  function flagTime(item) {
    const flag = item.beats.find((beat) => beat.name === "flag");
    return flag ? flag.start + 0.8 : 0;
  }

  // src/queue.ts
  var STATUS = {
    draft: "Waiting",
    keeper: "Keeper",
    throwback: "Thrown back"
  };
  var Queue = class {
    constructor(room, retry) {
      this.room = room;
      this.retry = retry;
    }
    room;
    retry;
    root = h("nav", { class: "queue", "aria-label": "Catches" });
    rows = /* @__PURE__ */ new Map();
    drawn = "";
    show() {
      const { catches } = this.room.detail;
      const current = this.room.current?.id ?? "";
      const key = JSON.stringify([catches.map((c) => [c.id, c.status, c.tactic.name, c.duration]), current]);
      if (key !== this.drawn) {
        this.drawn = key;
        this.build(catches, current);
      }
      this.patch();
    }
    build(catches, current) {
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
          "Try again"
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
                onclick: () => this.room.openCatch(item.id)
              },
              h("span", { class: "number" }, clipNumber(item.id)),
              h(
                "span",
                { class: "what" },
                h("span", { class: "name" }, item.tactic.name),
                h("span", { class: "meta" }, `${long(item.duration)}`, " ", state),
                bar
              ),
              h("span", { class: `mark ${item.status}` }, STATUS[item.status])
            ),
            retry
          )
        );
      }
      redraw(
        this.root,
        h(
          "h2",
          null,
          "The queue ",
          h("span", { class: "count" }, waiting === 0 ? "all decided" : `${waiting} waiting`)
        ),
        catches.length ? list : h("p", { class: "muted" }, "No catches yet. Pick a flag on the timeline and draft a clip from it."),
        h("p", { class: "hint keys" }, h("kbd", null, "N"), " next ", h("kbd", null, "P"), " previous ", h("kbd", null, "?"), " all shortcuts")
      );
    }
    /** Update each row's state in place. Called on every progress check. */
    patch() {
      for (const item of this.room.detail.catches) {
        const row = this.rows.get(item.id);
        if (row === void 0) continue;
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
  };

  // src/recording.ts
  var Recording = class {
    constructor(baitId) {
      this.baitId = baitId;
      this.audio.preload = "none";
      for (const name of ["play", "pause", "seeked", "ended"]) {
        this.audio.addEventListener(name, () => this.changed());
      }
      this.audio.addEventListener("error", () => {
        if (this.loaded) this.onError("The recording could not be played. Has the file been moved?");
      });
    }
    baitId;
    audio = new Audio();
    stopAt = null;
    raf = 0;
    loaded = false;
    /** Called while it plays, and whenever it starts, stops or moves. */
    onChange = () => {
    };
    /** Called just before it starts, so the clip player can go quiet. */
    onStart = () => {
    };
    onError = () => {
    };
    changed() {
      cancelAnimationFrame(this.raf);
      if (this.playing) this.raf = requestAnimationFrame(() => this.tick());
      this.onChange();
    }
    tick() {
      if (this.stopAt !== null && this.audio.currentTime >= this.stopAt) {
        this.stopAt = null;
        this.audio.pause();
        return;
      }
      this.onChange();
      if (this.playing) this.raf = requestAnimationFrame(() => this.tick());
    }
    load() {
      if (this.loaded) return;
      this.loaded = true;
      this.audio.src = api.recording(this.baitId);
    }
    get time() {
      return this.audio.currentTime;
    }
    get playing() {
      return !this.audio.paused && !this.audio.ended;
    }
    /** Is it playing a short stretch that ends by itself? Returns where that stretch stops. */
    get until() {
      return this.playing ? this.stopAt : null;
    }
    start(from) {
      this.load();
      this.onStart();
      this.audio.currentTime = Math.max(from, 0);
      this.audio.play().catch(() => {
        this.onError("The recording could not be played. Has the file been moved?");
      });
    }
    playFrom(seconds) {
      this.stopAt = null;
      this.start(seconds);
    }
    playRange(from, to) {
      this.stopAt = to;
      this.start(from);
    }
    moveTo(seconds) {
      this.load();
      this.stopAt = null;
      this.audio.currentTime = Math.max(seconds, 0);
      this.onChange();
    }
    toggle() {
      if (this.playing) this.audio.pause();
      else this.playFrom(this.audio.currentTime);
    }
    pause() {
      if (this.playing) this.audio.pause();
    }
    close() {
      cancelAnimationFrame(this.raf);
      this.audio.pause();
      this.audio.removeAttribute("src");
      this.audio.load();
      this.loaded = false;
    }
  };

  // src/redaction.ts
  var AROUND2 = 1.5;
  var RedactionRoom = class {
    // the one shown as playing
    constructor(room) {
      this.room = room;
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
          markLine: (line) => this.markLine(line)
        }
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
              "Black marker means bleeped. Missed one? Select the words: click the first, then shift-click the last on the same line, or drag across them. With the keyboard, move with the arrow keys and hold Shift to select."
            )
          ),
          this.words.root,
          this.picker
        )
      );
    }
    room;
    root = h("div", { class: "redaction-room" });
    list = h("section", { class: "bleeps", "aria-label": "Bleeped details" });
    picker = h("section", { class: "picker", "aria-label": "Words you have selected", hidden: true });
    words;
    selection = null;
    kind = "name";
    tactic = "";
    sending = false;
    forClip = null;
    linesKey = "";
    hearing = null;
    // the redaction whose moment was asked for
    sounding = null;
    /** Draw the room. `clipId` is the catch the person came from, if any. */
    show(clipId) {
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
    drawList() {
      const { detail } = this.room;
      const all = [...detail.redactions].sort((a, b) => a.start - b.start);
      const checked = all.filter((r) => r.checked).length;
      const focus = this.forClip ? detail.catches.find((c) => c.id === this.forClip) : void 0;
      const items = all.map((r) => this.entry(r, focus !== void 0 && focus.redactions.includes(r.key)));
      const removed = detail.removed.map(
        (r) => h(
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
              onclick: () => void this.change({ restore: [r.key] }, "Bleeping it again.")
            },
            "Restore"
          )
        )
      );
      redraw(
        this.list,
        h("h2", null, "Bleeped details"),
        h(
          "p",
          { class: "lede" },
          all.length === 0 ? "Baitreel found nothing to bleep in this call. Read the call on the right and mark anything it missed." : `${plural(all.length, "detail is", "details are")} bleeped in the audio and blacked out in the captions of every clip that reaches ${all.length === 1 ? "it" : "them"}. Listen to each one and tick it when the bleep covers the right words. ${checked} of ${all.length} checked.`
        ),
        focus ? h(
          "p",
          { class: "focus-note" },
          `Details in catch ${clipNumber(focus.id)} are marked. `,
          h("button", { type: "button", class: "link", "data-fk": "back-to-catch", onclick: () => this.room.openCatch(focus.id) }, "Back to the catch")
        ) : null,
        h("ol", { class: "bleep-list" }, ...items),
        h(
          "p",
          { class: "hint" },
          "To change a bleep someone made by hand, remove it and add it again with the right words."
        ),
        removed.length ? h(
          "div",
          { class: "removed-box" },
          h("h3", null, "No longer bleeped"),
          h("p", { class: "hint" }, "A person said these are not personal details. Clips play them out loud."),
          h("ul", { class: "removed-list" }, ...removed)
        ) : null
      );
    }
    entry(r, inFocus) {
      const tick = h("input", { type: "checkbox", "data-fk": `check-${r.key}`, checked: r.checked });
      tick.addEventListener("change", () => void this.check(r, tick.checked));
      const where = r.catches.length === 0 ? ["Not in any catch."] : [
        "In ",
        ...r.catches.flatMap((id, i) => [
          i > 0 ? ", " : "",
          h("button", { type: "button", class: "link", "data-fk": `go-${r.key}-${id}`, onclick: () => this.room.openCatch(id) }, `catch ${clipNumber(id)}`)
        ]),
        "."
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
          h("label", { class: "check" }, tick, "Checked")
        ),
        h(
          "p",
          { class: "bleep-meta" },
          r.source === "manual" ? "Added by a person. " : "Found by Baitreel. ",
          ...where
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
              onclick: () => this.hear(r)
            },
            this.sounding === r.key ? "Stop" : "Play this moment"
          ),
          h(
            "button",
            { type: "button", class: "quiet", "data-fk": `find-${r.key}`, onclick: () => this.words.reveal(r.segment) },
            "Show in the call"
          ),
          h(
            "button",
            { type: "button", class: "quiet", "data-fk": `remove-${r.key}`, disabled: this.sending, onclick: () => void this.remove(r) },
            "Not a personal detail"
          )
        )
      );
    }
    hear(r) {
      const { recording } = this.room;
      if (this.hearing === r.key && recording.playing) {
        recording.pause();
        return;
      }
      this.hearing = r.key;
      recording.playRange(r.start - AROUND2, r.end + AROUND2);
    }
    /** The recording started, stopped or moved on: show which moment is playing, and the word. */
    tick() {
      const { recording } = this.room;
      this.words.now(recording.playing ? recording.time : null);
      const sounding = recording.playing ? this.hearing : null;
      if (sounding === this.sounding) return;
      this.sounding = sounding;
      for (const button of this.list.querySelectorAll("[data-hear]")) {
        button.textContent = button.dataset["hear"] === sounding ? "Stop" : "Play this moment";
      }
    }
    async check(r, checked) {
      r.checked = checked;
      this.drawList();
      try {
        await api.redact(this.room.detail.bait.id, checked ? { check: [r.key] } : { uncheck: [r.key] });
      } catch (error) {
        fail(error);
        await this.room.reload();
      }
    }
    async remove(r) {
      const where = r.catches.length === 0 ? "No catch plays it at the moment." : `${plural(r.catches.length, "catch plays", "catches play")} it and will be rendered again.`;
      const sure = await ask({
        title: "Stop bleeping this?",
        body: [
          h("p", null, h("span", { class: "said" }, r.original)),
          `Clips will say these words out loud and show them in the captions. ${where} Only do this if it is not about a real person: not a name, a number, an address or anything else that could find someone.`
        ],
        confirm: "It is not personal. Stop bleeping it",
        cancel: "Keep the bleep",
        danger: true
      });
      if (sure === null) return;
      await this.change({ remove: [r.key] }, "No longer bleeped.");
    }
    /** Send a change, say what it did to the clips, and draw everything again. */
    async change(changes, done) {
      if (this.sending) return false;
      this.sending = true;
      this.drawPicker();
      let ok = false;
      const before2 = new Map(this.room.detail.catches.map((item) => [item.id, item.leak.state]));
      const numbers = (ids) => ids.map((id) => clipNumber(id)).join(", ");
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
              `${one ? "It" : "They"} would have played a detail you just bleeped, so the publish kit has been removed${stillQueued ? ` and the clip is back in the queue to be played and kept again` : ""}. If you already copied or posted ${one ? "it" : "them"}, that copy still says the detail out loud.`
            ],
            "warning"
          );
        }
        if (aside.length > 0) {
          notify(
            [
              h("strong", null, `${plural(aside.length, "catch was", "catches were")} set aside: ${numbers(aside)}. `),
              `${aside.length === 1 ? "It" : "They"} could not be rebuilt around the new bleep, so ${aside.length === 1 ? "it has" : "they have"} been thrown back rather than left playing the detail. To use that moment, draft a new clip from its flag on the timeline.`
            ],
            "warning"
          );
        }
        const also = rebuilt.length > 0 ? ` ${plural(rebuilt.length, "catch is", "catches are")} being rendered again: ${numbers(rebuilt)}.` : "";
        notify(`${done}${also}`);
      } catch (error) {
        fail(error);
      }
      this.sending = false;
      await this.room.reload();
      const heard = this.room.detail.catches.filter((item) => item.leak.state === "found" && before2.get(item.id) !== "found").map((item) => item.id);
      if (ok && heard.length > 0) {
        notify(
          `The leak check now hears a bleeped detail in ${plural(heard.length, "catch", "catches")} ${numbers(heard)}. Open ${heard.length === 1 ? "it" : "them"} to deal with it.`,
          "warning"
        );
      }
      return ok;
    }
    // --- Selecting words in the call ----------------------------------------------
    pick(ref, extend) {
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
    extend(ref) {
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
    uncover() {
      const s = this.selection;
      if (s === null || this.picker.hidden) return;
      const last = this.words.buttonFor({ segment: s.segment, word: s.to });
      if (last === void 0) return;
      const hidden = last.getBoundingClientRect().bottom - this.picker.getBoundingClientRect().top;
      if (hidden > -12) window.scrollBy({ top: hidden + 28, behavior: "auto" });
    }
    /** Forget the selection. Returns whether there was one. */
    clear() {
      if (this.selection === null) return false;
      this.selection = null;
      this.words.paint();
      this.drawPicker();
      return true;
    }
    wordAt(ref) {
      return this.room.detail.lines.find((line) => line.id === ref.segment)?.words[ref.word];
    }
    flashEntry(key) {
      const entry = this.list.querySelector(`[data-key="${CSS.escape(key)}"]`);
      if (entry === null) return;
      entry.scrollIntoView({ block: "nearest" });
      entry.classList.remove("flash");
      void entry.offsetWidth;
      entry.classList.add("flash");
    }
    mark(ref, word) {
      const classes = [];
      if (word.redaction) classes.push("detail");
      const s = this.selection;
      if (s !== null && s.segment === ref.segment && ref.word >= s.from && ref.word <= s.to) {
        classes.push("sel");
      }
      return classes.join(" ");
    }
    describe(word) {
      if (!word.redaction) return "";
      const r = this.room.detail.redactions.find((item) => item.key === word.redaction);
      return r ? `bleeped as ${kindName(r.kind).toLowerCase()}` : "bleeped";
    }
    markLine(line) {
      const item = this.forClip ? this.room.detail.catches.find((c) => c.id === this.forClip) : void 0;
      const window2 = item?.window;
      if (!window2) return "";
      return line.id >= window2.first.segment && line.id <= window2.last.segment ? "in-catch" : "";
    }
    drawPicker() {
      const { detail } = this.room;
      const s = this.selection;
      const line = s ? detail.lines.find((item) => item.id === s.segment) : void 0;
      if (s === null || line === void 0) {
        this.picker.hidden = true;
        this.picker.replaceChildren();
        return;
      }
      this.picker.hidden = false;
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
              }
            },
            kindName(kind)
          )
        );
      }
      const tactics = h(
        "select",
        { "aria-label": "Field Guide tactic for the new clip", "data-fk": "clip-tactic" },
        ...detail.tactics.map((card) => h("option", { value: card.id, selected: card.id === this.tactic }, card.name))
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
          h("span", { class: "sel-text" }, text)
        ),
        overlaps ? h("p", { class: "hint" }, "Part of this is already bleeped. Bleeping it makes one longer bleep that covers both.") : null,
        h("div", { class: "pick-row" }, h("span", { class: "label" }, "It is a"), kinds),
        h(
          "div",
          { class: "row wrap" },
          h(
            "button",
            { type: "button", class: "primary marker", "data-fk": "bleep", disabled: this.sending, onclick: () => void this.bleep(s) },
            this.sending ? "Bleeping" : "Bleep this"
          ),
          h("button", { type: "button", class: "quiet", "data-fk": "clear-sel", onclick: () => this.clear() }, "Clear")
        ),
        h(
          "details",
          { class: "make-clip" },
          h("summary", { "data-fk": "make-clip-open" }, "Or make a clip here"),
          h(
            "p",
            { class: "hint" },
            "Spotted a tactic Baitreel missed? The selected words become the line that is replayed. You can trim the clip afterwards."
          ),
          h(
            "div",
            { class: "row wrap" },
            tactics,
            h(
              "button",
              { type: "button", "data-fk": "make-clip", disabled: this.sending, onclick: () => void this.makeClip(s) },
              "Make a clip here"
            )
          )
        )
      );
    }
    async bleep(s) {
      const ok = await this.change(
        { add: [{ segment: s.segment, first_word: s.from, last_word: s.to, kind: this.kind }] },
        "Bleeped."
      );
      if (ok) this.clear();
    }
    async makeClip(s) {
      if (this.sending) return;
      const window2 = {
        first: { segment: s.segment, word: s.from },
        quote: { segment: s.segment, word: s.from },
        last: { segment: s.segment, word: s.to }
      };
      this.sending = true;
      try {
        const item = await api.draftFromWords(this.room.detail.bait.id, window2, this.tactic);
        this.sending = false;
        this.clear();
        await this.room.reload();
        this.room.openCatch(item.id);
      } catch (error) {
        this.sending = false;
        fail(error);
      }
    }
  };

  // src/timeline.ts
  var STEP = 5;
  var Timeline = class {
    constructor(room) {
      this.room = room;
      this.tape.append(this.head);
      this.root.append(
        h(
          "div",
          { class: "strip" },
          this.flagRow,
          this.tape,
          this.bands
        ),
        h(
          "div",
          { class: "transport" },
          this.playButton,
          this.time,
          h("span", { class: "hint" }, "Click the tape to listen from there. Pick a flag to see what was spotted.")
        ),
        this.about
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
    room;
    root = h("section", { class: "timeline", "aria-label": "The call, start to finish" });
    flagRow = h("div", { class: "flags" });
    tape = h("div", {
      class: "tape",
      role: "slider",
      tabindex: 0,
      "aria-label": "Position in the recording. Arrow keys move five seconds, Enter plays.",
      "aria-valuemin": 0
    });
    head = h("div", { class: "playhead" });
    bands = h("div", { class: "bands" });
    playButton = h("button", { type: "button", class: "listen", "data-fk": "listen" });
    time = h("span", { class: "time" });
    about = h("div", { class: "flag-about" });
    selected = null;
    drafting = false;
    drawn = "";
    get duration() {
      return this.room.detail.bait.duration || 1;
    }
    share(seconds) {
      return `${Math.min(Math.max(seconds / this.duration, 0), 1) * 100}%`;
    }
    /** Draw the flags, tape and bands. Call when the bait's data changes. */
    show() {
      const { detail } = this.room;
      const key = JSON.stringify([
        detail.flags,
        detail.catches.map((c) => [c.id, c.status, c.play_start, c.play_end, c.tactic.name]),
        this.selected,
        this.room.current?.id,
        this.drafting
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
    name(detail, tacticId) {
      return detail.tactics.find((t) => t.id === tacticId)?.name ?? tacticId;
    }
    drawFlags(detail) {
      const lastAt = [];
      const sorted = [...detail.flags].sort((a, b) => a.start - b.start);
      redraw(
        this.flagRow,
        ...sorted.map((flag) => {
          const at = flag.start / this.duration * 100;
          let row = 0;
          while (row < 3 && lastAt[row] !== void 0 && at - (lastAt[row] ?? 0) < 2.6) row++;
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
              }
            },
            pennant(!flag.catch),
            h("span", { class: "flag-name" }, `${name} ${clock(flag.start)}`)
          );
          button.style.left = `${at}%`;
          return button;
        })
      );
    }
    drawBands(detail) {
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
              onclick: () => this.room.openCatch(item.id)
            },
            clipNumber(item.id)
          );
          band.style.left = this.share(item.play_start);
          band.style.width = `${(item.play_end - item.play_start) / this.duration * 100}%`;
          return band;
        })
      );
    }
    drawAbout(detail) {
      const flag = detail.flags.find((f) => f.id === this.selected);
      if (flag === void 0) {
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
            ` Flag at ${clock(flag.start)}`
          ),
          h("h3", { class: "tactic-name" }, card?.name ?? flag.tactic),
          card?.plain_label ? h("p", { class: "tactic-label" }, card.plain_label) : null,
          h("blockquote", null, flag.quote),
          h(
            "p",
            { class: "by" },
            `${flag.spotter === "person" ? "Marked by a person." : `Spotted by ${flag.spotter || "Baitreel"}. ${flag.why}`} `,
            h("span", { class: "muted" }, `Teaching value ${flag.teachability} of 5: ${clear[flag.teachability] ?? ""}.`)
          )
        ),
        h(
          "div",
          { class: "flag-actions" },
          flag.catch ? h(
            "button",
            {
              type: "button",
              class: "primary",
              "data-fk": "open-catch",
              onclick: () => {
                this.selected = null;
                this.room.openCatch(flag.catch ?? "");
              }
            },
            "Open the catch"
          ) : h(
            "button",
            {
              type: "button",
              class: "primary",
              "data-fk": "draft-flag",
              disabled: this.drafting,
              onclick: () => void this.draft(flag)
            },
            this.drafting ? "Drafting" : "Draft a clip from this flag"
          ),
          h(
            "button",
            { type: "button", "data-fk": "hear-flag", onclick: () => this.room.recording.playRange(flag.start, flag.end + 0.3) },
            "Listen to it"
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
              }
            },
            "Close"
          )
        )
      );
    }
    async draft(flag) {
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
    dismiss() {
      if (this.selected === null) return false;
      this.selected = null;
      this.show();
      return true;
    }
    /** Move the playhead and the clock. Called while the recording plays. */
    tick() {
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
  };
  function wave(detail) {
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
      svg("path", { d, "vector-effect": "non-scaling-stroke" })
    );
  }

  // src/bait.ts
  var POLL = 1500;
  var WORKING = /* @__PURE__ */ new Set(["queued", "rendering", "checking"]);
  var BaitScreen = class {
    constructor(detail, chrome) {
      this.chrome = chrome;
      this.data = detail;
      this.recording = new Recording(detail.bait.id);
      this.player = new Player({
        baitId: detail.bait.id,
        onGate: (clipId, gate) => this.gate(clipId, gate),
        onState: () => this.catchView?.decision.tick(),
        onStart: () => this.recording.pause(),
        onRetry: (clipId) => void this.retry(clipId),
        onStale: (clipId) => void this.refresh(clipId)
      });
      this.timeline = new Timeline(this);
      this.queue = new Queue(this, (clipId) => void this.retry(clipId));
      this.catchView = new CatchView(this);
      this.redactions = new RedactionRoom(this);
      this.recording.onStart = () => this.player.pause();
      this.recording.onChange = () => {
        this.timeline.tick();
        this.redactions.tick();
      };
      this.recording.onError = (message2) => notify(message2, "error");
      this.bench.append(h("div", { class: "player-col" }, this.player.root), this.catchView.root);
      this.work.append(this.queue.root, this.bench, this.empty);
      this.root.append(this.timeline.root, this.work, this.redactions.root);
    }
    chrome;
    root = h("main", { class: "bait" });
    player;
    recording;
    data;
    view = "catches";
    clipId = null;
    timeline;
    queue;
    catchView;
    redactions;
    bench = h("div", { class: "bench" });
    empty = h("div", { class: "empty", hidden: true });
    work = h("div", { class: "work" });
    timer = 0;
    closed = false;
    // --- The Room the parts see ---------------------------------------------------
    get detail() {
      return this.data;
    }
    get current() {
      return this.data.catches.find((item) => item.id === this.clipId) ?? null;
    }
    replace(item, edit) {
      const index = this.data.catches.findIndex((c) => c.id === item.id);
      if (index < 0) this.data.catches.push(item);
      else this.data.catches[index] = item;
      this.draw(edit ? Player.openingFor(item, edit) : void 0);
      this.watch();
    }
    async refresh(clipId) {
      try {
        this.replace(await api.catch(this.data.bait.id, clipId));
      } catch (error) {
        fail(error);
      }
    }
    async reload() {
      try {
        this.data = await api.detail(this.data.bait.id);
      } catch (error) {
        fail(error);
        return;
      }
      if (this.closed) return;
      this.draw();
      this.watch();
    }
    openCatch(clipId) {
      this.chrome.go(`#/b/${encodeURIComponent(this.data.bait.id)}/c/${encodeURIComponent(clipId)}`);
    }
    openRedactions(clipId) {
      const tail = clipId ? `/${encodeURIComponent(clipId)}` : "";
      this.chrome.go(`#/b/${encodeURIComponent(this.data.bait.id)}/redactions${tail}`);
    }
    // --- Showing ------------------------------------------------------------------
    /** The address changed: show this view, and this catch if one is named. */
    route(view, clipId) {
      const leaving = this.view !== view;
      this.view = view;
      const known = clipId !== null && this.data.catches.some((item) => item.id === clipId);
      if (known) {
        this.clipId = clipId;
      } else if (this.current === null) {
        const first = this.data.catches.find((item) => item.status === "draft") ?? this.data.catches[0];
        this.clipId = first?.id ?? null;
      }
      if (view === "redactions") this.player.pause();
      this.draw(void 0, view === "redactions" ? known ? clipId : null : void 0);
      if (leaving) window.scrollTo(0, 0);
      this.watch();
    }
    focusClip = null;
    draw(previewAt, focusClip) {
      if (focusClip !== void 0) this.focusClip = focusClip;
      const item = this.current;
      const catches = this.view === "catches";
      this.timeline.root.hidden = !catches;
      this.work.hidden = !catches;
      this.redactions.root.hidden = catches;
      this.drawChrome();
      if (catches) {
        this.timeline.show();
        this.queue.show();
        this.bench.hidden = item === null;
        this.empty.hidden = item !== null;
        if (item === null) {
          redraw(
            this.empty,
            h("h2", null, "Nothing on the bench yet"),
            h(
              "p",
              null,
              this.data.flags.length > 0 ? "This call has flags but no catches. Pick a flag on the timeline and draft a clip from it." : "Baitreel spotted no tactics in this call. You can still read it in the Redaction Room and make a clip from words you pick."
            )
          );
        } else {
          this.player.show(item, previewAt);
          this.catchView.show(item);
        }
      } else {
        this.redactions.show(this.focusClip);
      }
    }
    drawChrome() {
      const { bait: bait2, redactions } = this.data;
      const id = encodeURIComponent(bait2.id);
      const checked = redactions.filter((r) => r.checked).length;
      redraw(
        this.chrome.crumb,
        h("span", { class: "bait-title" }, bait2.title),
        h("span", { class: "bait-meta" }, `${long(bait2.duration)}, recording by ${bait2.credit}`),
        bait2.kind === "scripted-demo" ? h("span", { class: "tag demo", title: "Synthetic voices reading a script. Not a real call." }, "Scripted demo") : null
      );
      const tab = (label, hash, on, fk, count = "") => h(
        "a",
        { href: hash, class: "tab", "aria-current": on ? "page" : null, "data-fk": fk },
        label,
        count ? h("span", { class: "tab-count" }, count) : null
      );
      const current = this.current;
      redraw(
        this.chrome.nav,
        tab(
          "Catches",
          current ? `#/b/${id}/c/${encodeURIComponent(current.id)}` : `#/b/${id}`,
          this.view === "catches",
          "tab-catches"
        ),
        tab(
          "Redaction Room",
          `#/b/${id}/redactions`,
          this.view === "redactions",
          "tab-redactions",
          redactions.length ? `${checked} of ${redactions.length} checked` : ""
        )
      );
    }
    // --- Keeping up with rendering ------------------------------------------------
    get working() {
      return this.data.catches.some((item) => WORKING.has(item.render.state));
    }
    watch() {
      if (this.timer !== 0 || this.closed || !this.working) return;
      this.timer = window.setTimeout(() => void this.poll(), POLL);
    }
    async poll() {
      this.timer = 0;
      if (this.closed) return;
      let stale = [];
      try {
        const progress = await api.progress(this.data.bait.id);
        if (this.closed) return;
        if (progress.catches.length !== this.data.catches.length) {
          await this.reload();
          return;
        }
        for (const now of progress.catches) {
          const item = this.data.catches.find((c) => c.id === now.id);
          if (item === void 0) continue;
          const settled = WORKING.has(item.render.state) && !WORKING.has(now.render.state);
          if (settled || item.status !== now.status) stale.push(item.id);
          item.render = now.render;
        }
      } catch {
        stale = [];
      }
      for (const id of stale) {
        try {
          const fresh = await api.catch(this.data.bait.id, id);
          const index = this.data.catches.findIndex((c) => c.id === id);
          if (index >= 0) this.data.catches[index] = fresh;
          if (fresh.render.state === "ready" && fresh.leak.state === "found") {
            notify(`The leak check heard something in catch ${clipNumber(id)}.`, "warning");
          }
        } catch (error) {
          fail(error);
        }
      }
      if (this.closed) return;
      this.draw();
      this.watch();
    }
    gate(clipId, gate) {
      const item = this.data.catches.find((c) => c.id === clipId);
      if (item === void 0) return;
      const finished = gate.complete && !item.gate.complete;
      item.gate = gate;
      if (item.id === this.clipId) this.catchView.decision.tick();
      if (finished) this.queue.patch();
    }
    async retry(clipId) {
      try {
        await api.retry(this.data.bait.id, clipId);
      } catch (error) {
        fail(error);
      }
      await this.refresh(clipId);
    }
    // --- Keys ---------------------------------------------------------------------
    /** A key was pressed somewhere on the page. */
    key(event) {
      if (event.ctrlKey || event.metaKey || event.altKey || dialogOpen()) return;
      if (typing(event.target)) return;
      const own = event.target instanceof Element && event.target.closest('[data-keys="own"]') !== null;
      if (event.key === "Escape") {
        if (this.view === "redactions") this.redactions.clear();
        else this.timeline.dismiss();
        return;
      }
      if (event.key === "?") {
        event.preventDefault();
        showShortcuts();
        return;
      }
      if (event.key === " ") {
        if (own) return;
        if (this.recording.playing) {
          event.preventDefault();
          this.recording.pause();
        } else if (this.view === "catches" && this.current !== null) {
          event.preventDefault();
          this.player.toggle();
        }
        return;
      }
      if (this.view !== "catches" || event.repeat) return;
      switch (event.key.toLowerCase()) {
        case "k":
          void this.catchView.decision.keep();
          break;
        case "t":
          void this.catchView.decision.throwBack();
          break;
        case "n":
          this.step(1);
          break;
        case "p":
          this.step(-1);
          break;
        default:
          return;
      }
      event.preventDefault();
    }
    step(by) {
      const { catches } = this.data;
      const index = catches.findIndex((item) => item.id === this.clipId);
      const next = catches[index + by];
      if (next) this.openCatch(next.id);
    }
    close() {
      this.closed = true;
      window.clearTimeout(this.timer);
      this.player.leave();
      this.recording.close();
      this.chrome.crumb.replaceChildren();
      this.chrome.nav.replaceChildren();
    }
  };

  // src/home.ts
  function tally(bait2) {
    const part = (count, one, many, tone) => h("span", { class: `tally ${tone}` }, h("b", null, String(count)), ` ${count === 1 ? one : many}`);
    return h(
      "p",
      { class: "tallies" },
      part(bait2.drafts, "catch waiting", "catches waiting", "waiting"),
      part(bait2.keepers, "keeper", "keepers", "keeper"),
      part(bait2.throwbacks, "thrown back", "thrown back", "throwback")
    );
  }
  function homeScreen(home) {
    const main = h("main", { class: "home" });
    main.append(
      h(
        "header",
        { class: "home-head" },
        h("h1", null, "The Cutting Room"),
        h(
          "p",
          { class: "lede" },
          "Every bait on this computer. Open one to play its catches, fix them, and keep the ones worth showing people. Nothing leaves this machine, and nothing is exported until you have played it through."
        )
      )
    );
    if (home.guide.drafts > 0) {
      const all = home.guide.drafts === home.guide.cards;
      main.append(
        h(
          "p",
          { class: "warning" },
          all ? `All ${home.guide.cards} Field Guide cards are still drafts. ` : `${home.guide.drafts} of ${home.guide.cards} Field Guide cards are still drafts. `,
          "Nobody has reviewed their advice against its source yet. You can cut and keep clips, and each clip's approval record will say its card was a draft."
        )
      );
    }
    if (home.baits.length === 0) {
      main.append(
        h(
          "div",
          { class: "empty" },
          h("h2", null, "No baits yet"),
          h("p", null, "Cut a recording you have the right to use, then come back here:"),
          h("pre", null, "baitreel cut path/to/recording"),
          h("p", null, "Or try the scripted demo call:"),
          h("pre", null, "baitreel demo")
        )
      );
    } else {
      const list = h("ul", { class: "baits" });
      for (const bait2 of home.baits) {
        const made = new Date(bait2.created_at);
        const body = [
          h(
            "span",
            { class: "bait-top" },
            pennant(),
            h("span", { class: "bait-name" }, bait2.title),
            bait2.kind === "scripted-demo" ? h("span", { class: "tag demo", title: "Synthetic voices reading a script. Not a real call." }, "Scripted demo") : null
          ),
          h(
            "span",
            { class: "bait-about" },
            `${long(bait2.duration)} of call, recording by ${bait2.credit}. Added ${Number.isNaN(made.getTime()) ? "earlier" : made.toLocaleDateString(void 0, { dateStyle: "medium" })}.`
          ),
          bait2.ready ? tally(bait2) : h("span", { class: "bait-about" }, "Not transcribed yet. Run `baitreel cut` on this recording first.")
        ];
        list.append(
          h(
            "li",
            null,
            bait2.ready ? h("a", { class: "bait-card", href: `#/b/${encodeURIComponent(bait2.id)}` }, ...body) : h("div", { class: "bait-card unready" }, ...body)
          )
        );
      }
      main.append(
        h("h2", { class: "section" }, plural(home.baits.length, "bait", "baits")),
        list
      );
    }
    main.append(
      h(
        "footer",
        { class: "home-foot" },
        h("p", null, `Baitreel ${home.version}. Working folder: `, h("span", { class: "path" }, home.home))
      )
    );
    return main;
  }

  // src/main.ts
  function parse(hash) {
    const parts = hash.replace(/^#\/?/, "").split("/").filter((part) => part !== "").map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
    if (parts[0] !== "b" || parts[1] === void 0) return { bait: null, view: "catches", clip: null };
    if (parts[2] === "redactions") return { bait: parts[1], view: "redactions", clip: parts[3] ?? null };
    return { bait: parts[1], view: "catches", clip: parts[2] === "c" ? parts[3] ?? null : null };
  }
  var crumb = h("div", { class: "crumb" });
  var nav = h("nav", { class: "tabs", "aria-label": "This bait" });
  var holder = h("div", { class: "screen-holder" });
  var screen = null;
  var turn = 0;
  var quit = false;
  function go(hash) {
    if (window.location.hash === hash) void show();
    else window.location.hash = hash;
  }
  function message(title, text, tone = "") {
    return h("main", { class: `home ${tone}`.trim() }, h("div", { class: "empty" }, h("h2", null, title), h("p", null, text)));
  }
  async function show() {
    if (quit) return;
    const mine = ++turn;
    const route = parse(window.location.hash);
    if (route.bait !== null && screen !== null && screen.detail.bait.id === route.bait) {
      screen.route(route.view, route.clip);
      return;
    }
    screen?.close();
    screen = null;
    try {
      if (route.bait === null) {
        const home = await api.home();
        if (mine !== turn) return;
        const only = home.baits.length === 1 ? home.baits[0] : void 0;
        if (window.location.hash === "" && only?.ready) {
          window.location.replace(`#/b/${encodeURIComponent(only.id)}`);
          return;
        }
        holder.replaceChildren(homeScreen(home));
        return;
      }
      holder.replaceChildren(message("Opening the bait", "Laying out the call."));
      const detail = await api.detail(route.bait);
      if (mine !== turn) return;
      screen = new BaitScreen(detail, { crumb, nav, go });
      holder.replaceChildren(screen.root);
      screen.route(route.view, route.clip);
    } catch (error) {
      if (mine !== turn) return;
      holder.replaceChildren(
        message(
          "That did not work",
          error instanceof Error ? error.message : "Something went wrong.",
          "problem"
        )
      );
    }
  }
  async function quitApp() {
    const sure = await ask({
      title: "Quit Baitreel?",
      body: [
        "This closes the Cutting Room. Your catches, edits and keepers are saved. Clips still being rendered will pick up where they left off next time."
      ],
      confirm: "Quit",
      cancel: "Stay"
    });
    if (sure === null) return;
    try {
      await api.quit();
    } catch (error) {
      fail(error);
      return;
    }
    quit = true;
    screen?.close();
    screen = null;
    document.body.replaceChildren(
      message("Baitreel has closed", "You can close this tab. To come back, run `baitreel open`.")
    );
  }
  function start() {
    const bar = h(
      "header",
      { class: "top" },
      h("a", { class: "brand", href: "#/", title: "All baits" }, pennant(), "Baitreel"),
      crumb,
      nav,
      h(
        "div",
        { class: "top-actions" },
        h("button", { type: "button", class: "quiet", title: "Keyboard shortcuts (?)", onclick: () => showShortcuts() }, "Shortcuts"),
        h("button", { type: "button", class: "quiet", onclick: () => void quitApp() }, "Quit")
      )
    );
    document.body.replaceChildren(bar, holder);
    window.addEventListener("hashchange", () => void show());
    window.addEventListener("keydown", (event) => {
      if (quit) return;
      if (screen !== null) screen.key(event);
      else if (event.key === "?" && !(event.target instanceof HTMLInputElement)) showShortcuts();
    });
    void show();
  }
  start();
})();
