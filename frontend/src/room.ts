// What the parts of a bait's screen can ask of the screen they live in.

import type { Catch, Detail } from "./api";
import type { Player } from "./player";
import type { Recording } from "./recording";

export interface Room {
  readonly detail: Detail;
  readonly player: Player;
  readonly recording: Recording;
  /** The catch on screen, if any. */
  readonly current: Catch | null;
  /** The server sent a newer version of one catch (after an edit, say). */
  replace(item: Catch, edit?: "trim" | "card"): void;
  /** Ask the server for one catch again. */
  refresh(clipId: string): Promise<void>;
  /** Ask the server for the whole bait again. */
  reload(): Promise<void>;
  openCatch(clipId: string): void;
  openRedactions(clipId?: string): void;
}

export const KINDS: Record<string, string> = {
  name: "Name",
  number: "Number",
  spelled: "Spelled out",
  email: "Email address",
  web: "Web address",
  address: "Street address",
  date: "Date",
};

export const kindName = (kind: string): string => KINDS[kind] ?? kind;
