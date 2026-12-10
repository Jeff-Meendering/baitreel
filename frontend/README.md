# The Cutting Room's page

This folder is the source of the web page that `baitreel open` shows. The
Python server in `src/baitreel/web/` holds the rules; this page only shows
what the server decides.

It is plain TypeScript with no framework and nothing to download at run
time. The only tools are TypeScript (to check types) and esbuild (to bundle),
both pinned to exact versions in `package.json`.

## Build

```bash
cd frontend
npm ci            # once, or after package-lock.json changes
npm run check     # type-check, writes nothing
npm run build     # writes the page
```

`npm run build` writes exactly three files into `src/baitreel/web/static/`:
`index.html`, `app.js` and `app.css`. **Those three files are committed.**
CI builds them again and fails if they differ from what is in the
repository, so rebuild and commit them whenever you change anything here.
The build is not minified and has no source maps, hashes or dates, so the
same source always gives the same bytes.

## Try it

```bash
BAITREEL_HOME=/some/temp/folder uv run baitreel demo < /dev/null   # once, makes a demo bait
BAITREEL_HOME=/some/temp/folder uv run baitreel open
```

The server reads `static/` straight from the source tree: rebuild, then
reload the page.

## What is where

| File | What it does |
|---|---|
| `src/main.ts` | The top bar, the address after `#`, and which screen shows |
| `src/api.ts` | The shape of what the server says, and every call the page makes |
| `src/home.ts` | The list of baits |
| `src/bait.ts` | One bait's screen. Owns its data, keeps up with rendering, handles keys |
| `src/timeline.ts` | The call as a tape, with flags and a band for each catch |
| `src/queue.ts` | The list of catches and where each stands |
| `src/player.ts` | The 9:16 player: the real clip, or a silent preview while it renders |
| `src/catch.ts` | One catch: its heading and the two editors |
| `src/decide.ts` | The play-through meter, the leak check, Keep and Throw back |
| `src/trim.ts` | Moving a clip's start, replay start and end, word by word |
| `src/card.ts` | Choosing a different Field Guide card |
| `src/redaction.ts` | The Redaction Room |
| `src/words.ts` | Transcript lines whose words can be picked |
| `src/recording.ts` | Playing the whole call's audio |
| `src/ui.ts` | Notices and dialogs |
| `src/dom.ts` | Helpers for building the page, and the one thing it remembers |
| `src/room.ts` | What the parts of a bait's screen can ask of it |
| `src/app.css`, `src/index.html` | The look, and the page shell |

## Rules for this folder

These come from the project's four promises (see [CONTRIBUTING.md](../CONTRIBUTING.md)).

- **The page never approves anything.** Keep is one button and one key, and
  both only ask the server. The server refuses unless a person played the
  clip through. Do not add a second way in, a test hook or a default.
- **No request leaves this computer.** No CDN, no web fonts, no analytics.
  Fonts come from the server's `fonts/` address. Every address in the code
  is relative, because the page is served under a random token.
- **Text goes in as text.** Nothing here uses `innerHTML`. A name or a line
  of a call can never turn into markup.
- **Personal details stay on the screen.** The original words of a
  redaction, what the leak check heard, and transcript words never go into
  `localStorage`, the address bar, the page title or the console. The page
  remembers one thing: the approver's name.
- **Nobody types advice.** Advice on a clip comes word for word from a Field
  Guide card. The card picker shows it and offers no way to edit it.
- **Do not press Keep when testing, even on the demo.** Drive the page up to
  the point where Keep would unlock and stop. The rule itself is tested in
  Python (`tests/test_room.py`).

## How the play-through is counted

While the clip plays, the player tells the server where the playhead is
about once a second (`POST …/played`). The answer says how much counts as
played, and that answer is what the meter shows. The page never counts.

One detail is worth knowing before changing `player.ts`. When playing stops
(pause, the end of the clip, a jump, muting, a speed change) the player
sends two reports: first the stretch that just played, marked as playing,
then one that says it stopped. Without the first, the last second before
every pause would not count, and the server could not join the next
stretch to it.
