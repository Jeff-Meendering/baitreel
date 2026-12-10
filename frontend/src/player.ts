// The 9:16 player for one catch.
//
// It has two faces. When the clip is rendered it plays the real file, and
// tells the server where the playhead is so the server can decide whether the
// clip has been played through. While a clip is being rendered or checked it
// shows a silent preview drawn by the stage page, so an edit is visible at once.
//
// The player never decides that Keep is unlocked. It reports; the server counts.

import { Refusal, api } from "./api";
import type { Beat, Catch, Gate } from "./api";
import { clock, h, svg } from "./dom";

interface Stage {
  load(spec: unknown): Promise<boolean>;
  seek(seconds: number): string;
}

export interface PlayerHost {
  baitId: string;
  /** The server's answer about how much of a clip counts as played. */
  onGate(clipId: string, gate: Required<Gate>): void;
  /** Something the decision panel shows has changed: playing, sound, speed, position. */
  onState(): void;
  /** The clip is about to make sound. */
  onStart(): void;
  onRetry(clipId: string): void;
  /** The file the player loaded is no longer the clip's current render. */
  onStale(clipId: string): void;
}

const BEATS: Record<Beat["name"], string> = {
  play: "The play",
  flag: "Flag",
  replay: "Replay",
  counter: "What to do",
  credit: "Credit",
};

const WAITING: Record<string, string> = {
  queued: "In line to be rendered",
  rendering: "Rendering",
  checking: "Listening for leaks",
  failed: "The render failed",
  waiting: "Not rendered yet",
};

export class Player {
  readonly root: HTMLElement;
  private readonly video = h("video", { playsinline: true, preload: "auto" });
  private readonly screen = h("div", { class: "screen" });
  private readonly stagebox = h("div", { class: "stagebox", hidden: true });
  private readonly overlay = h("div", { class: "overlay", hidden: true });
  private readonly playButton: HTMLButtonElement;
  private readonly time = h("span", { class: "time" }, "0:00 / 0:00");
  private readonly scrub = h("input", {
    type: "range",
    class: "scrub",
    min: 0,
    max: 1,
    step: 0.01,
    value: 0,
    "aria-label": "Position in the clip",
  });
  private readonly beatStrip = h("div", { class: "beats" });
  private readonly muteButton: HTMLButtonElement;
  private readonly speed: HTMLSelectElement;

  private item: Catch | null = null;
  private mode: "video" | "preview" = "preview";

  // Reporting to the play-through gate.
  private chain: Promise<void> = Promise.resolve();
  private lastSent = 0;
  private last = 0; // where the clip was at the last tick that was not a seek
  private seeking = false;
  private loaded = ""; // the SHA-256 of the file in the player, taken when it was loaded
  private staleAt = 0;
  private heard = true; // was the stretch now ending audible, and at what speed?
  private rateWas = 1;

  // The silent preview.
  private frame: HTMLIFrameElement | null = null;
  private stage: Stage | null = null;
  private spec: unknown = null;
  private loadedSpec: unknown = null;
  private at = 0;
  private running = false;
  private raf = 0;
  private stamp = 0;

  constructor(private readonly host: PlayerHost) {
    this.playButton = h("button", {
      type: "button",
      class: "playbutton",
      "data-fk": "play",
      onclick: () => this.toggle(),
    });
    this.muteButton = h("button", { type: "button", class: "quiet", onclick: () => this.mute() });
    this.speed = h(
      "select",
      { "aria-label": "Playing speed", onchange: () => this.setRate() },
      ...[1, 1.25, 1.5, 2].map((r) => h("option", { value: r }, `${r}×`)),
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
        this.beatStrip,
      ),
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
      if (this.playing && performance.now() - this.lastSent >= 1000) this.report(this.last, true);
      this.sync();
    });
    // Reaching the end fires "pause" and then "ended".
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
      // Close the stretch that just ended with the sound and speed it really had.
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
      // Most likely the clip was rendered again and this address is for the old file.
      if (!this.stale()) this.note("This clip's file could not be played. Reload the page to try again.");
    });

    this.scrub.addEventListener("input", () => this.seek(Number(this.scrub.value)));
    new ResizeObserver(() => this.fit()).observe(this.screen);
    this.sync();
  }

  // --- What is showing ----------------------------------------------------------

  /** Show a catch, or the same catch again after something about it changed. */
  show(item: Catch, startAt?: number): void {
    const previous = this.item;
    const real = item.clip !== "" && (item.render.state === "ready" || item.status !== "draft");
    const changed = previous === null || previous.id !== item.id;
    if (changed || (this.mode === "video" && (!real || this.video.getAttribute("src") !== item.clip))) {
      this.leave();
    }
    this.item = item;
    this.spec = item.spec;

    if (real) {
      if (this.running) this.stop();
      this.mode = "video";
      if (this.video.getAttribute("src") !== item.clip) {
        this.video.src = item.clip;
        this.loaded = item.clip_sha256; // reports name this file, whatever is rendered later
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
      if (startAt !== undefined) this.at = startAt;
      this.at = Math.min(this.at, item.duration);
      this.draw();
    }
    this.video.hidden = this.mode !== "video";
    this.stagebox.hidden = this.mode !== "preview";
    this.wait(item);
    if (this.mode === "video" && this.video.error !== null && this.video.getAttribute("src") === item.clip) {
      // Fetching the clip again did not help: the file itself will not play.
      this.note("This clip's file could not be played. Put it back through the renderer by trimming it, or start Baitreel again.");
    }
    this.beats(item);
    this.sync();
  }

  private wait(item: Catch): void {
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
          state === "failed" ? "Try again" : "Render it now",
        ),
      );
      this.overlay.append(h("p", { class: "preview-note" }, "This is a preview without sound."));
    } else {
      this.overlay.append(
        h("p", { class: "preview-note" }, "This is a preview without sound. The real clip is on its way."),
      );
    }
  }

  private note(message: string): void {
    this.overlay.hidden = false;
    this.overlay.className = "overlay failed";
    this.overlay.replaceChildren(h("p", { class: "why" }, message));
  }

  private beats(item: Catch): void {
    const total = item.duration || 1;
    this.beatStrip.replaceChildren(
      ...item.beats.map((beat) => {
        const label = BEATS[beat.name];
        const roomy = (beat.end - beat.start) / total > 0.12; // short beats keep only their colour
        const part = h(
          "button",
          {
            type: "button",
            tabindex: -1,
            title: `${label}, from ${clock(beat.start)}`,
            "aria-label": `Jump to: ${label}`,
            onclick: () => this.seek(beat.start),
          },
          roomy ? label : "",
        );
        part.style.flexGrow = String(Math.max(beat.end - beat.start, 0.1));
        return part;
      }),
    );
  }

  // --- State others ask about ---------------------------------------------------

  get showing(): string | null {
    return this.item?.id ?? null;
  }

  get real(): boolean {
    return this.mode === "video";
  }

  get playing(): boolean {
    return this.mode === "video" ? !this.video.paused && !this.video.ended : this.running;
  }

  get position(): number {
    return this.mode === "video" ? this.video.currentTime : this.at;
  }

  get length(): number {
    const own = this.video.duration;
    if (this.mode === "video" && Number.isFinite(own) && own > 0) return own;
    return this.item?.duration ?? 0;
  }

  get audible(): boolean {
    return !this.video.muted && this.video.volume > 0;
  }

  get rate(): number {
    return this.video.playbackRate;
  }

  /** Does playing right now count toward the play-through? */
  private get counted(): boolean {
    const item = this.item;
    return (
      this.mode === "video" && item !== null && item.status === "draft" && item.render.state === "ready"
    );
  }

  // --- Controls -----------------------------------------------------------------

  toggle(): void {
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

  pause(): void {
    if (this.mode === "video") this.video.pause();
    else if (this.running) this.stop();
  }

  seek(seconds: number, thenPlay = false): void {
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

  private mute(): void {
    this.video.muted = !this.video.muted;
  }

  private setRate(): void {
    this.video.playbackRate = Number(this.speed.value);
  }

  /** Resolves once every report so far has reached the server. */
  flushed(): Promise<void> {
    return this.chain;
  }

  /** Stop, and close the books on whatever was playing. */
  leave(): void {
    if (this.mode === "video" && this.playing) {
      this.endStretch(this.video.currentTime);
      this.seeking = true; // keep the pause below from reporting the same stretch twice
      this.video.pause();
      this.seeking = false;
    }
    if (this.running) this.stop();
  }

  private sync(): void {
    const playing = this.playing;
    const total = this.length;
    const now = Math.min(this.position, total);
    this.playButton.replaceChildren(
      svg(
        "svg",
        { viewBox: "0 0 20 20", "aria-hidden": "true" },
        svg("path", { d: playing ? "M5 3h4v14H5zM11 3h4v14h-4z" : "M5 3l12 7-12 7z" }),
      ),
    );
    this.playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
    this.playButton.title = playing ? "Pause (Space)" : "Play (Space)";
    this.time.textContent = `${clock(now)} / ${clock(total)}`;
    this.scrub.max = String(total || 1);
    if (document.activeElement !== this.scrub || !this.seeking) this.scrub.value = String(now);
    this.scrub.style.setProperty("--at", total > 0 ? `${(now / total) * 100}%` : "0%");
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

  private report(position: number, playing: boolean, audible = this.audible, rate = this.rate): void {
    const item = this.item;
    if (item === null || !this.counted || !Number.isFinite(position)) return;
    const { baitId } = this.host;
    const clipId = item.id;
    const clip = this.loaded;
    if (clip === "") return;
    this.lastSent = performance.now();
    this.chain = this.chain.then(async () => {
      try {
        const gate = await api.played(baitId, clipId, {
          clip,
          position: Math.max(position, 0),
          playing,
          audible,
          rate,
        });
        this.host.onGate(clipId, gate);
      } catch (error) {
        // The clip was rendered again since it was loaded, is being rendered,
        // or was just decided. Nothing counts; fetch the clip as it is now.
        if (error instanceof Refusal && error.status === 409 && this.item?.id === clipId) this.stale();
      }
    });
  }

  /** Ask for the clip again, at most once every few seconds. Returns false if it just did. */
  private stale(): boolean {
    const item = this.item;
    const now = performance.now();
    if (item === null || (this.staleAt !== 0 && now - this.staleAt < 4000)) return false;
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
  private endStretch(position: number): void {
    this.report(position, true, this.heard, this.rateWas);
    this.report(position, false);
  }

  // --- The silent preview -------------------------------------------------------

  private fit(): void {
    this.stagebox.style.setProperty("--k", String(this.screen.clientWidth / 1080));
  }

  private draw(): void {
    if (this.frame === null) {
      const frame = h("iframe", {
        src: "stage/index.html",
        title: "A silent preview of the clip",
        tabindex: -1,
        "aria-hidden": "true",
        scrolling: "no",
      });
      frame.addEventListener("load", () => {
        const inner = frame.contentWindow as (Window & { stage?: Stage }) | null;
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
      stage
        .load(spec)
        .then(() => {
          if (this.loadedSpec === spec && this.mode === "preview") stage.seek(this.at);
        })
        .catch(() => {});
      return;
    }
    try {
      stage.seek(this.at);
    } catch {
      // The stage has not finished loading this clip. The next frame will draw.
    }
  }

  private run(): void {
    if (this.at >= this.length - 0.05) this.at = 0;
    this.running = true;
    this.stamp = performance.now();
    const step = (now: number) => {
      if (!this.running) return;
      this.at += (now - this.stamp) / 1000;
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

  private stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.sync();
  }

  /** Where the preview should open after an edit, so the change is the first thing seen. */
  static openingFor(item: Catch, edit: "trim" | "card"): number {
    // A trim: the first caption, a few words in. A new card: the stamp, just landed.
    return edit === "trim" ? Math.min(1.2, item.duration) : flagTime(item);
  }
}

function flagTime(item: Catch): number {
  const flag = item.beats.find((beat) => beat.name === "flag");
  return flag ? flag.start + 0.8 : 0;
}
