// The whole call's audio: for listening from any point on the timeline, and
// for hearing the second or two around a redaction.
//
// This is the recording as it was made, personal details and all. It plays
// from this computer to this computer and is never part of a clip.

import { api } from "./api";

export class Recording {
  private readonly audio = new Audio();
  private stopAt: number | null = null;
  private raf = 0;
  private loaded = false;
  /** Called while it plays, and whenever it starts, stops or moves. */
  onChange: () => void = () => {};
  /** Called just before it starts, so the clip player can go quiet. */
  onStart: () => void = () => {};
  onError: (message: string) => void = () => {};

  constructor(private readonly baitId: string) {
    this.audio.preload = "none";
    for (const name of ["play", "pause", "seeked", "ended"] as const) {
      this.audio.addEventListener(name, () => this.changed());
    }
    this.audio.addEventListener("error", () => {
      if (this.loaded) this.onError("The recording could not be played. Has the file been moved?");
    });
  }

  private changed(): void {
    cancelAnimationFrame(this.raf);
    if (this.playing) this.raf = requestAnimationFrame(() => this.tick());
    this.onChange();
  }

  private tick(): void {
    if (this.stopAt !== null && this.audio.currentTime >= this.stopAt) {
      this.stopAt = null;
      this.audio.pause();
      return;
    }
    this.onChange();
    if (this.playing) this.raf = requestAnimationFrame(() => this.tick());
  }

  private load(): void {
    if (this.loaded) return;
    this.loaded = true;
    this.audio.src = api.recording(this.baitId);
  }

  get time(): number {
    return this.audio.currentTime;
  }

  get playing(): boolean {
    return !this.audio.paused && !this.audio.ended;
  }

  /** Is it playing a short stretch that ends by itself? Returns where that stretch stops. */
  get until(): number | null {
    return this.playing ? this.stopAt : null;
  }

  private start(from: number): void {
    this.load();
    this.onStart();
    this.audio.currentTime = Math.max(from, 0);
    this.audio.play().catch(() => {
      this.onError("The recording could not be played. Has the file been moved?");
    });
  }

  playFrom(seconds: number): void {
    this.stopAt = null;
    this.start(seconds);
  }

  playRange(from: number, to: number): void {
    this.stopAt = to;
    this.start(from);
  }

  moveTo(seconds: number): void {
    this.load();
    this.stopAt = null;
    this.audio.currentTime = Math.max(seconds, 0);
    this.onChange();
  }

  toggle(): void {
    if (this.playing) this.audio.pause();
    else this.playFrom(this.audio.currentTime);
  }

  pause(): void {
    if (this.playing) this.audio.pause();
  }

  close(): void {
    cancelAnimationFrame(this.raf);
    this.audio.pause();
    this.audio.removeAttribute("src");
    this.audio.load();
    this.loaded = false;
  }
}
