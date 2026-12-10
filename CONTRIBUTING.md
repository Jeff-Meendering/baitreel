# Contributing to Baitreel

Thank you for wanting to help. Baitreel turns scambaiting call recordings
into short videos that teach people to spot a scam while it is happening.
It is a student project, and it wants to stay small, careful and welcoming.

You do not need to be a programmer to contribute. Some of the most useful
help needs no code at all.

If this is your first contribution to any open-source project, that is
fine. This guide explains each step. If a step is unclear, that is a problem
with the guide, so please [tell us](#questions).

Everyone taking part is expected to follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

## The words we use

| Word | Meaning |
|---|---|
| **Bait** | A recorded call |
| **Flag** | A moment in a call where a scam tactic appears |
| **Catch** | A draft clip built around a flag |
| **Keeper** | A clip a person approved |
| **Throwback** | A clip a person rejected |
| **Field Guide** | The catalogue of tactics. Each tactic is one card, a small text file |

## Ways to help that need no code

### Improve or add a Field Guide card

Every tactic Baitreel can name, and every piece of advice it shows, comes
from a card in [`src/baitreel/fieldguide/tactics/`](src/baitreel/fieldguide/tactics/).
A card is a short text file. Fixing a clumsy sentence, adding an example
line or proposing a new tactic makes every future clip better.

The step-by-step guide is [docs/adding-a-tactic.md](docs/adding-a-tactic.md).
If you would rather describe your idea than edit a file, open a
"Field Guide card" issue instead.

Every card stays `status: draft` until a maintainer has checked it against
its source. Please leave `status` alone in your pull request.

### Report a wrong flag or a missed redaction

Baitreel makes mistakes. It can flag a line that is not a tactic, miss one
that is, bleep something harmless, or fail to bleep a personal detail. We
want to hear about every one of these.

**Never paste real names, numbers, addresses, transcript lines or
recordings into an issue.** Issues are public. Write a made-up sentence
that has the same shape instead.

For example, suppose Baitreel did not bleep a phone number that the caller
read out in pairs. Do not post the number. Post something like this:

> Not bleeped: "my number is fifty five, fifty five, zero one, forty two".
> I expected the whole number to be bleeped.

The invented sentence lets someone reproduce the problem and write a test
for it. The real one would expose a person.

Use the "Wrong flag or missed redaction" issue form. It asks for what is
needed.

### Try the demo and tell us what confused you

Follow "Try it in five minutes" in the [README](README.md). The demo needs
no real recording. It reads a scripted call aloud with synthetic voices and
runs the whole tool on it.

Then open an issue and say where you got stuck. Which step? What did you
expect to happen? What happened instead? A sentence that made no sense, a
command that failed, a button you could not find: all of it is useful. If
you were confused, the next person will be too.

## Ways to help with code

- Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first. It explains how
  the parts fit together and where each rule is enforced.
- Look through the
  [open issues](https://github.com/Jeff-Meendering/baitreel/issues).
- [ROADMAP.md](ROADMAP.md) lists what is planned.
- For anything larger than a small fix, open an issue before you start. It
  saves you from building something that cannot be merged.

## Set up

You need macOS or Linux, [ffmpeg](https://ffmpeg.org) and
[uv](https://docs.astral.sh/uv/). You need [Node](https://nodejs.org) 20 or
newer only if you change the Cutting Room's page.

### 1. Get your own copy

On GitHub, press **Fork** on
<https://github.com/Jeff-Meendering/baitreel>. A fork is your own copy of
the project. Then download your fork, putting your GitHub user name in the
address:

```bash
git clone https://github.com/YOUR-USERNAME/baitreel.git
```

```bash
cd baitreel
```

### 2. Install

```bash
uv sync
```

```bash
uv run playwright install chromium
```

The second command downloads the browser that Baitreel uses to draw clips.
You only run it once.

### 3. Check that everything is there

```bash
uv run baitreel doctor
```

`doctor` lists what Baitreel needs and tells you what is missing. "Local
model" and "Demo voices" are optional.

### 4. Try it

```bash
uv run baitreel demo
```

The first run downloads a speech model (about 460 MB). The demo needs a
text-to-speech voice: the built-in `say` on macOS, or `espeak-ng` on Linux.

When you experiment, you can keep your test files apart from your own baits.
Set `BAITREEL_HOME` to a temporary folder:

```bash
BAITREEL_HOME=/some/temp/folder uv run baitreel demo
```

### 5. Make a branch for your change

```bash
git checkout -b a-short-name-for-your-change
```

A branch keeps your change separate. Use one branch for one change.

## Run the checks

Run these before you open a pull request. The same checks run automatically
on every pull request (this is called CI, for "continuous integration").

The tests. They take about 20 seconds:

```bash
uv run pytest
```

The linter and the formatter, which keep the code style the same everywhere:

```bash
uv run ruff check . && uv run ruff format --check .
```

If the formatter complains, `uv run ruff format .` fixes the formatting for
you.

The hygiene check, which looks for recordings and secrets:

```bash
python3 scripts/check_repo_hygiene.py
```

The Field Guide check, which validates every card:

```bash
uv run baitreel guide --check
```

And only if you changed anything in `frontend/`:

```bash
(cd frontend && npm ci && npm run check && npm run build)
```

The tests never need a real recording. They build small made-up transcripts.
One test renders a real clip, and it skips itself when ffmpeg or the
headless browser is missing.

## The four promises

Every change is held to these four rules. They are the point of the project,
so they are not open to trade-offs. If your change seems to need breaking
one, stop and open an issue first.

### 1. A human approves everything

Baitreel drafts and renders. Only a person can approve a clip, and only
after playing all of it with the sound on.

**So this means:** a pull request that adds a `--yes` option to skip the
review, a setting that keeps clips automatically, or a test helper that
presses Keep will not be merged. Tests check `publish.py` and `Room.keep`
directly in Python instead. Scripts that drive the Cutting Room in a browser
go up to the point where Keep unlocks, and stop there, even on the demo.

### 2. It protects privacy

Personal details never reach a model prompt, a clip, a publish kit, a log or
a commit. Nothing is uploaded.

**So this means:** if your code shows transcript text to a model, the text
goes through `redact.masked_text` first. If you add a log line or an error
message, it must not contain words from a call. If you change a redaction
rule, it may bleep more, never less: do not loosen a rule to make a demo
clip look nicer, and add a test for anything you change in `redact.py`.

### 3. It respects creators

Baitreel works on local files the user says they have the right to use. The
credit is on every clip.

**So this means:** there is no "paste a link" feature, and a pull request
that downloads a recording from a web address will not be merged, however
convenient it would be. A change to the clip's look must keep the credit on
screen.

### 4. It is accurate and kind

Advice shown to viewers is copied word for word from a Field Guide card with
a source. No model writes advice. Nothing blames the people scammers target.

**So this means:** nothing may let a model, or a person in the review page,
type the advice on a clip. And wording everywhere (cards, captions, error
messages, docs, tests, examples) describes what the scammer did. Write "the
caller invented a deadline", never "she fell for it".

## What a pull request should look like

A pull request is how you offer your change to the project. After you push
your branch to your fork, GitHub offers to open one. Aim it at `main`.

The description has five parts. The template fills in the headings for you.

1. **What this does.** In plain words.
2. **How to try it.** The exact commands or clicks.
3. **Decisions and tradeoffs.** What you chose, what you gave up, and why.
4. **What was verified.** What you ran, saw or heard yourself.
5. **What was not verified.** Be plain about what you could not check.
   "I changed the whistle but have not listened to a rendered clip" is a
   good sentence. It tells the reviewer where to look.

Also:

- **Keep it small enough to review.** One change per pull request. If it has
  to be large, say so, and give the order in which to read the files.
- **Keep the docs true.** If you change how something behaves, update
  `README.md`, `ROADMAP.md`, `VISION.md` or the files in `docs/` in the same
  pull request.
- **Add a test** when you fix a bug or add a rule.
- **Disagree out loud.** If you think a review comment or a project rule is
  wrong, say so and give your reasons.

A maintainer reviews and merges. Please do not be discouraged by review
comments. They are part of the normal process.

## What must never be committed

- Call recordings
- Transcripts of real calls
- Rendered clips or any other audio or video
- API keys, passwords or other secrets

This applies to test data, screenshots, issue comments and commit messages
too.

Baitreel keeps its working files in `~/Baitreel`, outside the repository, so
this should not happen by accident. The `.gitignore` file blocks the common
file types as well.

Run the hygiene check before you commit:

```bash
python3 scripts/check_repo_hygiene.py
```

It fails if it finds audio or video files, files that usually hold secrets
(such as `.env`), or text that looks like an API key or a private key. CI
runs it first on every pull request.

The script cannot recognize a real transcript pasted into a text file. That
part is up to you. If a test needs call text, make it up, the way
[`tests/conftest.py`](tests/conftest.py) does.

If you commit something by mistake, say so in your pull request or issue
straight away. It is far better to hear about it early.

## Working on the Field Guide

See [docs/adding-a-tactic.md](docs/adding-a-tactic.md). In short: one
tactic per file, advice from a consumer-protection source with a link, no
blaming words, and `status: draft` until a maintainer has checked the card
against its source.

## Working on the Cutting Room page

The Cutting Room is the review page that `baitreel open` shows. Its source
is TypeScript in [`frontend/`](frontend/README.md). The built page lives in
`src/baitreel/web/static/` as three files: `index.html`, `app.js` and
`app.css`.

**The built files are committed**, so that using Baitreel never needs Node.
After any change in `frontend/`, rebuild and commit the result together with
your source change:

```bash
cd frontend && npm ci && npm run check && npm run build
```

CI builds the page again and fails if the result differs from the committed
files.

Read the rules in [`frontend/README.md`](frontend/README.md) before you
start. The short version: the page never approves anything by itself, loads
nothing from the internet, and shows only what the server decides. The rules
live in Python, in `src/baitreel/web/room.py`.

## Working on how clips look

Clips are drawn by a web page in `src/baitreel/stage/`. Changing anything
there changes every clip, and Baitreel renders old clips again when it
notices. Check your change by saving still frames with `Renderer.still` (in
`src/baitreel/render.py`) and looking at them. Look at both text sizes:
standard and large print.

Large print lives in three places that must agree: the pace in
`draft.PACES`, the sizes under `data-preset="large-print"` in
`stage/stage.css`, and `fitCounter` in `stage/stage.js`.

## Things that will save you time

- **The local model is slow.** On a 16 GB laptop one request can take about
  two minutes. Run one model job at a time. Leave "thinking" off (`THINK` in
  `src/baitreel/spot/local.py`); with it on, a request took over ten
  minutes.
- **Audio is decoded with ffmpeg** and handed to the speech model as an
  array. The speech library (faster-whisper) has its own audio decoder, but
  it is broken with the installed version of PyAV, the library it relies
  on. Keep it this way.
- **The speech model's segments are not speaker turns.** Lines are rebuilt
  from word timings and measured silences in `transcribe.into_lines`.
- **You cannot judge sound by reading code.** If you change the soundtrack,
  listen to a rendered clip. If you could not, say so in the pull request.
- **consumer.ftc.gov blocks automated requests.** Open Field Guide sources
  in a normal browser, and quote only what the page says.
- **The leak check needs the speech model.** So the tests cover
  `leakcheck.scan` on made-up transcripts and do not listen to anything. To
  check it from end to end, open the demo in the Cutting Room and remove a
  redaction in the Redaction Room. The clip that plays those words must come
  back with a finding.
- **With no keyboard attached, the demo stops at review.** Running
  `uv run baitreel demo < /dev/null` drafts and renders clips and then
  stops. That is correct: nothing is approved without a person.

## Questions

Ask in a
[GitHub issue](https://github.com/Jeff-Meendering/baitreel/issues). There
are no silly questions here. "I do not understand this part of the guide" is
a useful issue.

Remember that issues are public. Do not include personal details, yours or
anyone else's.

## License

Code in this repository is released under the [MIT License](LICENSE). The
Field Guide cards are released under
[CC BY 4.0](src/baitreel/fieldguide/LICENSE), so educators can reuse them
with credit. What you contribute is released under the same licenses.
