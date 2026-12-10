// Notices at the edge of the page, and the small dialogs that ask a question.

import { add, h } from "./dom";

type Tone = "info" | "warning" | "error";

let shelf: HTMLElement | null = null;

function notices(): HTMLElement {
  if (shelf === null) {
    shelf = h("div", { class: "notices", "aria-live": "polite", "aria-label": "Messages" });
    document.body.append(shelf);
  }
  return shelf;
}

/**
 * Tell the person something. Plain news fades by itself. Warnings and errors
 * stay until they are dismissed, because they usually need doing something about.
 */
export function notify(message: string | (Node | string)[], tone: Tone = "info"): void {
  const note = h("div", { class: `notice ${tone}`, role: tone === "info" ? "status" : "alert" });
  const text = h("p", null);
  add(text, ...(typeof message === "string" ? [message] : message));
  const close = h(
    "button",
    { type: "button", class: "quiet", "aria-label": "Dismiss this message", onclick: () => note.remove() },
    "Dismiss",
  );
  note.append(text, close);
  notices().append(note);
  if (tone === "info") window.setTimeout(() => note.remove(), 7000);
}

/** Show what the server (or anything else) said went wrong. */
export function fail(error: unknown): void {
  notify(error instanceof Error ? error.message : "Something went wrong.", "error");
}

interface Question {
  title: string;
  body: (Node | string)[];
  confirm: string;
  cancel?: string;
  danger?: boolean;
  input?: { label: string; value: string; hint?: string };
}

/**
 * Ask a question in a dialog. Resolves to null if the person backs out,
 * otherwise to what they typed (or "" when there was nothing to type).
 */
export function ask(question: Question): Promise<string | null> {
  return new Promise((resolve) => {
    const dialog = h("dialog", { class: "ask" });
    const form = h("form", { method: "dialog" });
    form.append(h("h2", null, question.title));
    for (const part of question.body) {
      form.append(typeof part === "string" ? h("p", null, part) : part);
    }
    let field: HTMLInputElement | null = null;
    if (question.input) {
      field = h("input", {
        type: "text",
        name: "answer",
        maxlength: 120,
        autocomplete: "name",
        required: true,
        value: question.input.value,
      });
      const label = h("label", { class: "field" }, h("span", null, question.input.label), field);
      form.append(label);
      if (question.input.hint) form.append(h("p", { class: "hint" }, question.input.hint));
    }
    const yes = h(
      "button",
      { type: "submit", class: question.danger ? "primary danger" : "primary", value: "yes" },
      question.confirm,
    );
    const no = h(
      "button",
      { type: "button", onclick: () => dialog.close("no") },
      question.cancel ?? "Cancel",
    );
    form.append(h("div", { class: "row end" }, no, yes));
    dialog.append(form);
    dialog.addEventListener("close", () => {
      const answer = dialog.returnValue === "yes" ? (field?.value.trim() ?? "") : null;
      dialog.remove();
      resolve(field !== null && answer === "" ? null : answer);
    });
    document.body.append(dialog);
    dialog.showModal();
    if (field) {
      field.focus();
      field.select();
    } else if (question.danger) {
      no.focus(); // the safe answer is the one under the Enter key
    }
  });
}

const SHORTCUTS: [string, string][] = [
  ["Space", "Play or pause the clip"],
  ["K", "Keep the catch (once you have played it through)"],
  ["T", "Throw the catch back"],
  ["N", "Next catch"],
  ["P", "Previous catch"],
  ["?", "Show this list"],
  ["Esc", "Close a dialog, or clear a selection"],
];

let helpOpen = false;

export function showShortcuts(): void {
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
      "Shortcuts rest while you type in a field. Space always plays or pauses, so press Enter to use a button you have tabbed to.",
    ),
    h("div", { class: "row end" }, close),
  );
  dialog.addEventListener("close", () => {
    helpOpen = false;
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  close.focus();
}

export const dialogOpen = (): boolean => document.querySelector("dialog[open]") !== null;
