// Home: the baits on this computer.

import type { Home, HomeBait } from "./api";
import { h, long, pennant, plural } from "./dom";

function tally(bait: HomeBait): HTMLElement {
  const part = (count: number, one: string, many: string, tone: string) =>
    h("span", { class: `tally ${tone}` }, h("b", null, String(count)), ` ${count === 1 ? one : many}`);
  return h(
    "p",
    { class: "tallies" },
    part(bait.drafts, "catch waiting", "catches waiting", "waiting"),
    part(bait.keepers, "keeper", "keepers", "keeper"),
    part(bait.throwbacks, "thrown back", "thrown back", "throwback"),
  );
}

export function homeScreen(home: Home): HTMLElement {
  const main = h("main", { class: "home" });
  main.append(
    h(
      "header",
      { class: "home-head" },
      h("h1", null, "The Cutting Room"),
      h(
        "p",
        { class: "lede" },
        "Every bait on this computer. Open one to play its catches, fix them, and keep the ones worth showing people. Nothing leaves this machine, and nothing is exported until you have played it through.",
      ),
    ),
  );

  if (home.guide.drafts > 0) {
    const all = home.guide.drafts === home.guide.cards;
    main.append(
      h(
        "p",
        { class: "warning" },
        all
          ? `All ${home.guide.cards} Field Guide cards are still drafts. `
          : `${home.guide.drafts} of ${home.guide.cards} Field Guide cards are still drafts. `,
        "Nobody has reviewed their advice against its source yet. You can cut and keep clips, and each clip's approval record will say its card was a draft.",
      ),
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
        h("pre", null, "baitreel demo"),
      ),
    );
  } else {
    const list = h("ul", { class: "baits" });
    for (const bait of home.baits) {
      const made = new Date(bait.created_at);
      const body = [
        h(
          "span",
          { class: "bait-top" },
          pennant(),
          h("span", { class: "bait-name" }, bait.title),
          bait.kind === "scripted-demo"
            ? h("span", { class: "tag demo", title: "Synthetic voices reading a script. Not a real call." }, "Scripted demo")
            : null,
        ),
        h(
          "span",
          { class: "bait-about" },
          `${long(bait.duration)} of call, recording by ${bait.credit}. Added ${
            Number.isNaN(made.getTime()) ? "earlier" : made.toLocaleDateString(undefined, { dateStyle: "medium" })
          }.`,
        ),
        bait.ready
          ? tally(bait)
          : h("span", { class: "bait-about" }, "Not transcribed yet. Run `baitreel cut` on this recording first."),
      ];
      list.append(
        h(
          "li",
          null,
          bait.ready
            ? h("a", { class: "bait-card", href: `#/b/${encodeURIComponent(bait.id)}` }, ...body)
            : h("div", { class: "bait-card unready" }, ...body),
        ),
      );
    }
    main.append(
      h("h2", { class: "section" }, plural(home.baits.length, "bait", "baits")),
      list,
    );
  }

  main.append(
    h(
      "footer",
      { class: "home-foot" },
      h("p", null, `Baitreel ${home.version}. Working folder: `, h("span", { class: "path" }, home.home)),
    ),
  );
  return main;
}
