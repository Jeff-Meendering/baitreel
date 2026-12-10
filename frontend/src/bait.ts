// One bait's screen: the timeline, the queue, the catch on the bench, and
// the Redaction Room. It owns the bait's data and keeps it fresh.

import { api } from "./api";
import type { Catch, Detail, Gate } from "./api";
import { CatchView } from "./catch";
import { clipNumber, h, long, redraw, typing } from "./dom";
import { Player } from "./player";
import { Queue } from "./queue";
import { Recording } from "./recording";
import { RedactionRoom } from "./redaction";
import type { Room } from "./room";
import { Timeline } from "./timeline";
import { dialogOpen, fail, notify, showShortcuts } from "./ui";

const POLL = 1500; // milliseconds between progress checks while something renders
const WORKING = new Set(["queued", "rendering", "checking"]);

export type View = "catches" | "redactions";

export interface Chrome {
  /** Where the screen writes its title in the top bar. */
  crumb: HTMLElement;
  /** Where the screen puts its own navigation in the top bar. */
  nav: HTMLElement;
  go(hash: string): void;
}

export class BaitScreen implements Room {
  readonly root = h("main", { class: "bait" });
  readonly player: Player;
  readonly recording: Recording;
  private data: Detail;
  private view: View = "catches";
  private clipId: string | null = null;
  private readonly timeline: Timeline;
  private readonly queue: Queue;
  private readonly catchView: CatchView;
  private readonly redactions: RedactionRoom;
  private readonly bench = h("div", { class: "bench" });
  private readonly empty = h("div", { class: "empty", hidden: true });
  private readonly work = h("div", { class: "work" });
  private timer = 0;
  private closed = false;

  constructor(
    detail: Detail,
    private readonly chrome: Chrome,
  ) {
    this.data = detail;
    this.recording = new Recording(detail.bait.id);
    this.player = new Player({
      baitId: detail.bait.id,
      onGate: (clipId, gate) => this.gate(clipId, gate),
      onState: () => this.catchView?.decision.tick(),
      onStart: () => this.recording.pause(),
      onRetry: (clipId) => void this.retry(clipId),
      onStale: (clipId) => void this.refresh(clipId),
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
    this.recording.onError = (message) => notify(message, "error");

    this.bench.append(h("div", { class: "player-col" }, this.player.root), this.catchView.root);
    this.work.append(this.queue.root, this.bench, this.empty);
    this.root.append(this.timeline.root, this.work, this.redactions.root);
  }

  // --- The Room the parts see ---------------------------------------------------

  get detail(): Detail {
    return this.data;
  }

  get current(): Catch | null {
    return this.data.catches.find((item) => item.id === this.clipId) ?? null;
  }

  replace(item: Catch, edit?: "trim" | "card"): void {
    const index = this.data.catches.findIndex((c) => c.id === item.id);
    if (index < 0) this.data.catches.push(item);
    else this.data.catches[index] = item;
    this.draw(edit ? Player.openingFor(item, edit) : undefined);
    this.watch();
  }

  async refresh(clipId: string): Promise<void> {
    try {
      this.replace(await api.catch(this.data.bait.id, clipId));
    } catch (error) {
      fail(error);
    }
  }

  async reload(): Promise<void> {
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

  openCatch(clipId: string): void {
    this.chrome.go(`#/b/${encodeURIComponent(this.data.bait.id)}/c/${encodeURIComponent(clipId)}`);
  }

  openRedactions(clipId?: string): void {
    const tail = clipId ? `/${encodeURIComponent(clipId)}` : "";
    this.chrome.go(`#/b/${encodeURIComponent(this.data.bait.id)}/redactions${tail}`);
  }

  // --- Showing ------------------------------------------------------------------

  /** The address changed: show this view, and this catch if one is named. */
  route(view: View, clipId: string | null): void {
    const leaving = this.view !== view;
    this.view = view;
    const known = clipId !== null && this.data.catches.some((item) => item.id === clipId);
    if (known) {
      this.clipId = clipId;
    } else if (this.current === null) {
      // Start on the first catch still waiting for a decision.
      const first = this.data.catches.find((item) => item.status === "draft") ?? this.data.catches[0];
      this.clipId = first?.id ?? null;
    }
    if (view === "redactions") this.player.pause();
    this.draw(undefined, view === "redactions" ? (known ? clipId : null) : undefined);
    if (leaving) window.scrollTo(0, 0);
    this.watch();
  }

  private focusClip: string | null = null;

  private draw(previewAt?: number, focusClip?: string | null): void {
    if (focusClip !== undefined) this.focusClip = focusClip;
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
            this.data.flags.length > 0
              ? "This call has flags but no catches. Pick a flag on the timeline and draft a clip from it."
              : "Baitreel spotted no tactics in this call. You can still read it in the Redaction Room and make a clip from words you pick.",
          ),
        );
      } else {
        this.player.show(item, previewAt);
        this.catchView.show(item);
      }
    } else {
      this.redactions.show(this.focusClip);
    }
  }

  private drawChrome(): void {
    const { bait, redactions } = this.data;
    const id = encodeURIComponent(bait.id);
    const checked = redactions.filter((r) => r.checked).length;
    redraw(
      this.chrome.crumb,
      h("span", { class: "bait-title" }, bait.title),
      h("span", { class: "bait-meta" }, `${long(bait.duration)}, recording by ${bait.credit}`),
      bait.kind === "scripted-demo"
        ? h("span", { class: "tag demo", title: "Synthetic voices reading a script. Not a real call." }, "Scripted demo")
        : null,
    );
    const tab = (label: string, hash: string, on: boolean, fk: string, count = "") =>
      h(
        "a",
        { href: hash, class: "tab", "aria-current": on ? "page" : null, "data-fk": fk },
        label,
        count ? h("span", { class: "tab-count" }, count) : null,
      );
    const current = this.current;
    redraw(
      this.chrome.nav,
      tab(
        "Catches",
        current ? `#/b/${id}/c/${encodeURIComponent(current.id)}` : `#/b/${id}`,
        this.view === "catches",
        "tab-catches",
      ),
      tab(
        "Redaction Room",
        `#/b/${id}/redactions`,
        this.view === "redactions",
        "tab-redactions",
        redactions.length ? `${checked} of ${redactions.length} checked` : "",
      ),
    );
  }

  // --- Keeping up with rendering ------------------------------------------------

  private get working(): boolean {
    return this.data.catches.some((item) => WORKING.has(item.render.state));
  }

  private watch(): void {
    if (this.timer !== 0 || this.closed || !this.working) return;
    this.timer = window.setTimeout(() => void this.poll(), POLL);
  }

  private async poll(): Promise<void> {
    this.timer = 0;
    if (this.closed) return;
    let stale: string[] = [];
    try {
      const progress = await api.progress(this.data.bait.id);
      if (this.closed) return;
      if (progress.catches.length !== this.data.catches.length) {
        await this.reload();
        return;
      }
      for (const now of progress.catches) {
        const item = this.data.catches.find((c) => c.id === now.id);
        if (item === undefined) continue;
        const settled = WORKING.has(item.render.state) && !WORKING.has(now.render.state);
        if (settled || item.status !== now.status) stale.push(item.id);
        item.render = now.render;
      }
    } catch {
      stale = []; // the app may be closing; the next action will say so
    }
    // A clip that just finished has a new file, a leak report and a fresh gate.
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

  private gate(clipId: string, gate: Required<Gate>): void {
    const item = this.data.catches.find((c) => c.id === clipId);
    if (item === undefined) return;
    const finished = gate.complete && !item.gate.complete;
    item.gate = gate;
    if (item.id === this.clipId) this.catchView.decision.tick();
    if (finished) this.queue.patch();
  }

  private async retry(clipId: string): Promise<void> {
    try {
      await api.retry(this.data.bait.id, clipId);
    } catch (error) {
      fail(error);
    }
    await this.refresh(clipId);
  }

  // --- Keys ---------------------------------------------------------------------

  /** A key was pressed somewhere on the page. */
  key(event: KeyboardEvent): void {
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
      if (own) return; // Space picks a word in a transcript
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

  private step(by: 1 | -1): void {
    const { catches } = this.data;
    const index = catches.findIndex((item) => item.id === this.clipId);
    const next = catches[index + by];
    if (next) this.openCatch(next.id);
  }

  close(): void {
    this.closed = true;
    window.clearTimeout(this.timer);
    this.player.leave();
    this.recording.close();
    this.chrome.crumb.replaceChildren();
    this.chrome.nav.replaceChildren();
  }
}
