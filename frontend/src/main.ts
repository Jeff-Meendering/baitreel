// The Cutting Room page: the top bar, and which screen is showing.
//
// The address after the # says where you are:
//   #/                          home
//   #/b/<bait>                  a bait: timeline, queue, first waiting catch
//   #/b/<bait>/c/<clip>         a bait with one catch on the bench
//   #/b/<bait>/redactions       the Redaction Room (optionally /<clip>)
// Only ids go in the address. Never words from a call.

import { api } from "./api";
import { BaitScreen } from "./bait";
import type { View } from "./bait";
import { h, pennant } from "./dom";
import { homeScreen } from "./home";
import { ask, fail, showShortcuts } from "./ui";

interface Route {
  bait: string | null;
  view: View;
  clip: string | null;
}

function parse(hash: string): Route {
  const parts = hash
    .replace(/^#\/?/, "")
    .split("/")
    .filter((part) => part !== "")
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
  if (parts[0] !== "b" || parts[1] === undefined) return { bait: null, view: "catches", clip: null };
  if (parts[2] === "redactions") return { bait: parts[1], view: "redactions", clip: parts[3] ?? null };
  return { bait: parts[1], view: "catches", clip: parts[2] === "c" ? (parts[3] ?? null) : null };
}

const crumb = h("div", { class: "crumb" });
const nav = h("nav", { class: "tabs", "aria-label": "This bait" });
const holder = h("div", { class: "screen-holder" });
let screen: BaitScreen | null = null;
let turn = 0; // which navigation is the latest, so a slow answer cannot overwrite a newer screen
let quit = false;

function go(hash: string): void {
  if (window.location.hash === hash) void show();
  else window.location.hash = hash;
}

function message(title: string, text: string, tone = ""): HTMLElement {
  return h("main", { class: `home ${tone}`.trim() }, h("div", { class: "empty" }, h("h2", null, title), h("p", null, text)));
}

async function show(): Promise<void> {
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
      // With a single bait there is nothing to choose: go straight in, the first time.
      const only = home.baits.length === 1 ? home.baits[0] : undefined;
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
        "problem",
      ),
    );
  }
}

async function quitApp(): Promise<void> {
  const sure = await ask({
    title: "Quit Baitreel?",
    body: [
      "This closes the Cutting Room. Your catches, edits and keepers are saved. Clips still being rendered will pick up where they left off next time.",
    ],
    confirm: "Quit",
    cancel: "Stay",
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
    message("Baitreel has closed", "You can close this tab. To come back, run `baitreel open`."),
  );
}

function start(): void {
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
      h("button", { type: "button", class: "quiet", onclick: () => void quitApp() }, "Quit"),
    ),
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
