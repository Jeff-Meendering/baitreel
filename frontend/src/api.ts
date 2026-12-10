// What the server says, and the calls the page makes.
//
// Every address is relative, because the page lives under a random token:
// http://127.0.0.1:PORT/TOKEN/. A leading slash would leave that folder.
// Nothing here ever talks to another computer.

export type SourceKind = "real" | "scripted-demo";
export type Status = "draft" | "keeper" | "throwback";
export type RenderState = "queued" | "rendering" | "checking" | "ready" | "failed" | "waiting";
export type LeakState = "pending" | "passed" | "found" | "dismissed";

export interface HomeBait {
  id: string;
  title: string;
  kind: SourceKind;
  credit: string;
  duration: number;
  created_at: string;
  ready: boolean;
  drafts: number;
  keepers: number;
  throwbacks: number;
}

export interface Home {
  version: string;
  home: string;
  baits: HomeBait[];
  guide: { cards: number; drafts: number };
}

export interface Word {
  text: string;
  start: number;
  end: number;
  redaction: string | null;
}

export interface Line {
  id: number;
  start: number;
  end: number;
  speaker: "scammer" | "target" | "unknown";
  words: Word[];
}

export interface Redaction {
  key: string;
  segment: number;
  first_word: number;
  last_word: number;
  kind: string;
  start: number;
  end: number;
  original: string;
  source: "rule" | "manual";
  checked: boolean;
  catches: string[];
}

export interface Removed {
  key: string;
  kind: string;
  start: number;
  original: string;
}

export interface Flag {
  id: string;
  tactic: string;
  start: number;
  end: number;
  teachability: number;
  why: string;
  spotter: string;
  quote: string;
  catch: string | null;
}

export interface Tactic {
  id: string;
  name: string;
  plain_label?: string;
  description?: string;
  counter_move?: string;
  source_title?: string;
  source_url?: string;
  status?: string;
}

export interface WordRef {
  segment: number;
  word: number;
}

export interface ClipWindow {
  first: WordRef;
  quote: WordRef;
  last: WordRef;
}

export interface Beat {
  name: "play" | "flag" | "replay" | "counter" | "credit";
  start: number;
  end: number;
}

export interface Render {
  state: RenderState;
  progress: number;
  error: string;
}

export interface Finding {
  kind: string;
  at: number;
  heard: string;
  reason: string;
}

export interface Gate {
  watched: number;
  complete: boolean;
  remaining?: number;
}

export type Preset = "standard" | "large-print";

export interface Catch {
  id: string;
  status: Status;
  edited: boolean;
  preset: Preset;
  tactic: Tactic;
  card_status: string;
  duration: number;
  call_time: number;
  play_start: number;
  play_end: number;
  quote_start: number;
  window: ClipWindow | null;
  beats: Beat[];
  spec: unknown; // handed to the stage page as it is
  flag: { id: string; tactic: string; why: string; spotter: string; teachability: number };
  redactions: string[];
  render: Render;
  /** The address of the rendered file. It names one render: use it exactly as given. */
  clip: string;
  /** The SHA-256 of that file. Play reports must name the file the player loaded. */
  clip_sha256: string;
  leak: { state: LeakState; dismissed_by: string; findings: Finding[] };
  gate: Gate;
  kit: string;
}

export interface Detail {
  bait: {
    id: string;
    title: string;
    kind: SourceKind;
    credit: string;
    duration: number;
    attested_by: string;
    source_name: string;
  };
  lines: Line[];
  redactions: Redaction[];
  removed: Removed[];
  flags: Flag[];
  catches: Catch[];
  tactics: Tactic[];
  kinds: string[];
  limits: { max_play: number; max_quote: number };
  waveform: number[];
}

export interface Progress {
  catches: { id: string; status: Status; render: Render; leak: LeakState }[];
  busy: boolean;
}

export interface RedactionChanges {
  add?: { segment: number; first_word: number; last_word: number; kind: string }[];
  remove?: string[];
  restore?: string[];
  check?: string[];
  uncheck?: string[];
}

export interface Played {
  /** The SHA-256 of the file the player loaded, not of whatever is newest. */
  clip: string;
  position: number;
  playing: boolean;
  audible: boolean;
  rate: number;
}

/** The server said no, or could not be reached. The message is written for the person. */
export class Refusal extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function call<T>(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, cache: "no-store" };
  if (method !== "GET") {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body ?? {});
  }
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new Refusal(
      "Baitreel is not answering. If you closed it, start it again with `baitreel open`.",
      0,
    );
  }
  let data: unknown = null;
  try {
    data = await response.json();
  } catch {
    // Not JSON: the token is wrong or the app is a different one. Handled below.
  }
  if (!response.ok) {
    const said =
      data !== null && typeof data === "object" && "error" in data
        ? String((data as { error: unknown }).error)
        : "";
    throw new Refusal(
      said || "Baitreel could not do that. Start it again with `baitreel open` and retry.",
      response.status,
    );
  }
  return data as T;
}

const bait = (id: string) => `api/baits/${encodeURIComponent(id)}`;
const clip = (baitId: string, clipId: string) =>
  `${bait(baitId)}/catches/${encodeURIComponent(clipId)}`;

export const api = {
  home: () => call<Home>("GET", "api/home"),
  detail: (baitId: string) => call<Detail>("GET", bait(baitId)),
  progress: (baitId: string) => call<Progress>("GET", `${bait(baitId)}/progress`),
  catch: (baitId: string, clipId: string) => call<Catch>("GET", clip(baitId, clipId)),
  draftFromFlag: (baitId: string, flag: string) =>
    call<Catch>("POST", `${bait(baitId)}/catches`, { flag }),
  draftFromWords: (baitId: string, window: ClipWindow, tactic: string) =>
    call<Catch>("POST", `${bait(baitId)}/catches`, { window, tactic }),
  edit: (baitId: string, clipId: string, change: { window?: ClipWindow; tactic?: string; preset?: Preset }) =>
    call<Catch>("PUT", clip(baitId, clipId), change),
  redact: (baitId: string, changes: RedactionChanges) =>
    call<{ rebuilt: string[]; taken_back: string[]; set_aside?: string[] }>(
      "PUT",
      `${bait(baitId)}/redactions`,
      changes,
    ),
  played: (baitId: string, clipId: string, at: Played) =>
    call<Required<Gate>>("POST", `${clip(baitId, clipId)}/played`, at),
  // Only ever called from the Keep button or the K key, by a person. See decide.ts.
  keep: (baitId: string, clipId: string, name: string) =>
    call<{ kit: string }>("POST", `${clip(baitId, clipId)}/keep`, { name }),
  throwBack: (baitId: string, clipId: string) =>
    call<{ ok: boolean }>("POST", `${clip(baitId, clipId)}/throwback`, {}),
  reopen: (baitId: string, clipId: string) =>
    call<{ ok: boolean }>("POST", `${clip(baitId, clipId)}/reopen`, {}),
  retry: (baitId: string, clipId: string) =>
    call<{ ok: boolean }>("POST", `${clip(baitId, clipId)}/retry`, {}),
  reveal: (baitId: string, clipId: string) =>
    call<{ ok: boolean }>("POST", `${clip(baitId, clipId)}/reveal`, {}),
  notPersonal: (baitId: string, clipId: string, name: string) =>
    call<{ ok: boolean }>("POST", `${clip(baitId, clipId)}/not-personal`, { name }),
  quit: () => call<{ ok: boolean }>("POST", "api/quit", {}),
  recording: (baitId: string) => `media/${encodeURIComponent(baitId)}/recording`,
};
