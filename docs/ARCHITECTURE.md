# How Baitreel is put together

This is a map for new contributors. It says what each part does, which files
it reads and writes, and where each of the project's rules is enforced.

Read [VISION.md](../VISION.md) for why the project exists and the
[README](../README.md) for how it is used. To set up and send a change, see
[CONTRIBUTING.md](../CONTRIBUTING.md).

## The words

| Word | Meaning |
|---|---|
| **Bait** | A recorded call |
| **Flag** | A moment where a scam tactic appears |
| **Catch** | A draft clip built around a flag. In the code it is a `Draft` |
| **Keeper** | A clip a person approved |
| **Throwback** | A clip a person rejected |
| **Field Guide** | The catalogue of tactics. One card per tactic |
| **Publish kit** | The folder a keeper is exported to |

## The big picture

A recording goes through a line of stages. Each stage saves its result as a
readable JSON file in the bait's working folder, so you can open any file
and see exactly what a stage decided.

```
 recording        a local file. It is read where it is, never copied or uploaded.
     |
     v
 intake.py -------> bait.json
     |
     v
 transcribe.py ---> transcript.json
     |
     v
 redact.py -------> redactions.json        (allow.json and redaction_edits.json feed in)
     |
     |   from here on, a model sees masked text only
     v
 spot/ -----------> runs/<run-id>.json, flags.json
     |
     v
 draft.py --------> catches/<clip-id>/draft.json
     |
     v
 render.py -------> catches/<clip-id>/audio.wav and clip.mp4
     |
     v
 leakcheck.py ----> catches/<clip-id>/leak.json
     |
     v
 A PERSON           review.py (terminal) or web/ (the Cutting Room)
     |
     v
 publish.py ------> exports/<bait-id>/<clip-id>/     the publish kit
```

[`pipeline.py`](../src/baitreel/pipeline.py) runs the stages from
transcribing to the leak check, in order. It never approves or exports
anything. That takes a person.

[`cli.py`](../src/baitreel/cli.py) is the `baitreel` command. It is a thin
layer: it asks questions, shows progress bars and calls the modules below.

## The working folder

Everything Baitreel writes lives under one home folder: `~/Baitreel`, or
whatever `BAITREEL_HOME` is set to. It is kept outside the repository on
purpose, so recordings and transcripts cannot be committed by accident.
[`workspace.py`](../src/baitreel/workspace.py) knows the layout and has the
helpers that load and save files.

```
~/Baitreel/
  baits/<bait-id>/
    bait.json              intake record: rights statement, credit, where the recording is
    transcript.json        words with their timings, grouped into lines
    allow.json             words the person chose to leave unredacted (--allow)
    redactions.json        the personal details in force
    redaction_edits.json   what a person added, removed or ticked in the Redaction Room
    runs/<run-id>.json     every spotter run, kept for comparison
    flags.json             the flags from the run that was used
    speakers.json          who is speaking in the lines around each chosen flag
    catches/<clip-id>/
      draft.json           the catch: what to draw, and the record behind it
      audio.wav            the clip's soundtrack
      clip.mp4             the rendered clip
      leak.json            what the leak check heard
    labels/<labeler>.json  hand-made labels, for scoring (times only, no words)
    review_log.json        keep and throw-back decisions, and how long each took
    waveform.json          the call's loudness, for the Cutting Room's timeline
    listen.m4a             a copy the browser can play, made only if it is needed
  exports/<bait-id>/<clip-id>/   publish kits for keepers
  eval/                    the latest evaluation report
  demo/                    the generated audio of the scripted demo call
```

A bait's id is made from the recording's file name and the first eight
characters of its SHA-256 hash (a fingerprint of the file's contents). The
same file always gets the same id, so running a command twice picks up where
it left off. A clip's id is a number and its tactic, such as `01-the-hush`.

Treat the whole `baits/` folder as private. Many of its files hold personal
details: the transcript, the redaction files, each `draft.json` (in its
record of what was hidden) and each `leak.json`. A publish kit holds the
clip, text from the Field Guide card, the credit and some counts. It never
holds the original words of a redaction.

## The pipeline, stage by stage

| Stage | Code | Reads | Writes |
|---|---|---|---|
| Intake | [`intake.py`](../src/baitreel/intake.py) | the recording | `bait.json` |
| Transcribe | [`transcribe.py`](../src/baitreel/transcribe.py) | the recording | `transcript.json` |
| Redact | [`redact.py`](../src/baitreel/redact.py) | `transcript.json`, the allow list, `redaction_edits.json` | `allow.json`, `redactions.json` |
| Spot flags | [`spot/`](../src/baitreel/spot/__init__.py) | masked lines, the Field Guide | `runs/<run-id>.json`, `flags.json` |
| Tag speakers | [`spot/local.py`](../src/baitreel/spot/local.py) | masked lines near each chosen flag | `speakers.json` |
| Draft | [`draft.py`](../src/baitreel/draft.py) | transcript, redactions, a flag, its card | a `Draft` (saved as `draft.json`) |
| Render | [`render.py`](../src/baitreel/render.py), [`stage/`](../src/baitreel/stage/index.html) | the recording, the draft | `audio.wav`, `clip.mp4`, `draft.json` |
| Leak check | [`leakcheck.py`](../src/baitreel/leakcheck.py) | `clip.mp4`, the call's redactions | `leak.json` |
| Review | [`review.py`](../src/baitreel/review.py) or [`web/`](../src/baitreel/web/room.py) | everything above | `draft.json` (its status), `review_log.json` |
| Publish | [`publish.py`](../src/baitreel/publish.py) | `clip.mp4`, the draft, the card, the leak report | the publish kit |

**Intake** registers a recording. It needs a file on this computer, a credit
and the name of the person stating they have the right to use it. There is
no code that downloads a recording from a link.

**Transcribe** runs the faster-whisper speech model on this computer. The
audio is decoded by ffmpeg and handed to the model as an array of samples.
The model's own "segments" are not used as lines, because they often run two
speakers together. Instead `into_lines` groups the words into lines at
pauses, using both the gaps between word timings and silences measured in
the audio. One line is mostly one person saying one thing.

**Redact** is quick, so it runs every time. See
[Redaction](#redaction-in-layers) below.

**Spot flags** reads the transcript with personal details already masked and
returns flags. See [Flag spotting](#flag-spotting).

**Tag speakers** only happens when the local model did the spotting and
speaker tags were not turned off. The model reads the lines around each
chosen flag and guesses who is speaking.

**Draft** first picks which flags are worth a clip (`choose`): the most
teachable ones, covering different tactics first, up to `--max-clips`. Then
it turns each into a `Draft`. This stage only does arithmetic on the
transcript. It touches no audio.

**Render** builds the soundtrack and films the clip. See
[How a clip is drawn](#how-a-clip-is-drawn-and-rendered).

**Leak check** listens to each finished clip. See
[The leak check](#the-leak-check).

### What is reused on a second run

Running `baitreel cut` again on the same recording is quick, because:

- The transcript is reused unless you pass `--fresh`.
- A spotter run is reused when the spotter, its version and the lines it
  read are all unchanged (see [Runs and fingerprints](#runs-and-fingerprints)).
- A clip is not rendered again if its draft would draw the same picture and
  the stage page has not changed.
- A leak report is reused while it belongs to the clip file on disk.

Two things are protected from a second run:

- **A draft a person edited** (trimmed, given another card, or drafted by
  hand) keeps its edits. Only its redactions are brought up to date.
- **A keeper stays exactly as it was approved.** There is one exception. If
  the run finds that the call's redactions now cover a word the keeper
  plays, the keeper is taken back: its publish kit is removed, and the clip
  is built again and returns to the queue.

## The data that flows between stages

The models are in [`models.py`](../src/baitreel/models.py). They are
[pydantic](https://docs.pydantic.dev) classes, which means each one checks
its own fields and can be saved as JSON.

| Model | What it is | Where it is saved |
|---|---|---|
| `Bait`, `Rights` | One recorded call, its credit and the rights statement | `bait.json` |
| `Transcript`, `Segment`, `Word` | The call as lines of words with start and end times | `transcript.json` |
| `Redaction` | A run of words in one line that must not be heard or read. It keeps the original words, for the person checking it | `redactions.json` |
| `RedactionEdits` | What a person added, removed or confirmed | `redaction_edits.json` |
| `Flag` | A tactic, the lines it covers, a masked quote, the cue phrases to highlight, why, and a teachability score from 1 to 5 | `flags.json` |
| `Run` | One spotter's flags for one call, with the fingerprints that say what produced them | `runs/<run-id>.json` |
| `Draft` | A catch: a `ClipSpec`, the flag, the redactions inside the clip, its status and its `Window` | `draft.json` |
| `ClipSpec` | Everything the stage page needs to draw the clip: beats, caption cards, the tactic card, the credit. It contains no raw personal details | inside `draft.json` |
| `Window`, `WordRef` | Which words of the call a clip plays: the first word, the first word of the replayed quote, and the last word | inside `draft.json` |
| `LeakReport`, `LeakFinding` | What was heard in a rendered clip, and anything that sounded personal | `leak.json` |
| `ReviewEvent` | One keep or throw-back decision | `review_log.json` |
| `Passport` | The approval record of a keeper | `passport.json` in the publish kit |

A few models live next to the code that owns them: `Tactic` (a Field Guide
card) in [`fieldguide/__init__.py`](../src/baitreel/fieldguide/__init__.py),
`Line` (one masked transcript line, as a spotter sees it) in
[`spot/__init__.py`](../src/baitreel/spot/__init__.py), and `Labels` in
[`labels.py`](../src/baitreel/labels.py).

A `Draft` has one of three statuses: `draft` (waiting for a person),
`keeper` or `throwback`.

## The Field Guide

Each tactic is one YAML file in
[`fieldguide/tactics/`](../src/baitreel/fieldguide/tactics/). The loader in
[`fieldguide/__init__.py`](../src/baitreel/fieldguide/__init__.py) validates
every card (`problems`) and refuses to load the guide if any card is
invalid.

The Field Guide is used in four places:

- The **local spotter's prompt** lists each card's id, plain label,
  description and first three example lines. The model may only answer with
  those ids.
- The **keyword spotter** matches each card's `cues` patterns.
- A **draft** copies the card's name, plain label, counter-move and source
  title into its `ClipSpec`, word for word.
- The **publish kit** quotes the counter-move and links the source.

To add or change a card, see [adding-a-tactic.md](adding-a-tactic.md).

## How a clip is drawn and rendered

Every clip has the same five beats, built in
[`draft.py`](../src/baitreel/draft.py):

| Beat | What happens |
|---|---|
| `play` | The scammer's real line, with a little context before it |
| `flag` | A whistle, a freeze, and a stamp that names the tactic |
| `replay` | The key line again, with the cue words highlighted |
| `counter` | What to do instead, copied from the Field Guide card |
| `credit` | Whose recording it is |

### A clip is made of words, not seconds

A draft's `Window` names three words: where the clip starts, where the
replayed quote starts, and where it ends. `draft.assemble` turns a window
into a `ClipSpec`. It also guards the edges:

- `snap` moves an edge outward so it never cuts a redacted run of words in
  two.
- The clip never plays a word that the captions do not show.
- A person's trim is refused if it is out of order, too long or too short.
  The message says why.

A `ClipSpec` also carries a `preset`: `standard` or `large-print`. The
`--large-print` option on `baitreel cut`, `baitreel demo` and
`baitreel open` asks for the second one, which has bigger captions and a
slower pace for older viewers. A single clip can also be switched in the
Cutting Room. The recording itself is never slowed down.

Large print lives in three places that must agree: the pace in
`draft.PACES`, the sizes under `data-preset="large-print"` in
`stage/stage.css`, and `fitCounter` in `stage/stage.js`.

### The stage page

The picture is drawn by a small web page in
[`stage/`](../src/baitreel/stage/index.html): `index.html`, `stage.css` and
`stage.js`. It has two functions:

- `stage.load(spec)` builds the page for one clip spec.
- `stage.seek(t)` draws the frame at `t` seconds.

The page is a pure function of the spec and the time. Give it the same spec
and the same `t`, and it draws the same frame. It uses no CSS animations and
no timers. This is what makes rendering repeatable.

### Rendering

[`render.py`](../src/baitreel/render.py) does two things.

1. **The soundtrack** (`soundtrack`). ffmpeg decodes just the part of the
   recording the clip plays. Redacted spans are replaced with a tone before
   anything else happens. The original sound in the span is thrown away, not
   covered, so it cannot be recovered from the clip. Then the pieces are
   laid out: the play, the whistle, the replayed quote, and two soft notes
   that mark the advice.
2. **The picture** (`Renderer.render`). A headless Chromium browser (a
   browser with no window, driven through Playwright) opens the stage page
   and loads the spec. For every frame it calls `stage.seek` and takes a
   screenshot. ffmpeg joins the frames and the soundtrack into `clip.mp4`, a
   1080 x 1920 video.

`seek` returns a short "state key" that changes only when the picture
changes. The renderer skips the screenshot when the key repeats, which makes
still moments cheap.

The clip is written beside the old one and swapped in at the end, so a clip
that is being played or checked is never half-written.

### The same page draws the preview

The Cutting Room shows the same stage page as a silent preview while a clip
is being rendered. So what a person sees while editing and what is exported
come from the same code and cannot drift apart.

### The stage fingerprint

`render.stage_fingerprint()` is a short hash of the three stage files. Each
draft remembers the fingerprint it was rendered with (`Draft.stage`). If you
change anything in `stage/`, every old render is out of date and is made
again. `pipeline.is_current` is the check.

To look at a change to the stage, save still frames with `Renderer.still`
and open them.

## Redaction in layers

[`redact.py`](../src/baitreel/redact.py) finds personal details in the
transcript. It is deliberately cautious: it would rather bleep something
harmless than let a real detail through.

It looks in three layers:

1. **Code runs.** Numbers read aloud ("four one five..."), long digit
   strings and things spelled out letter by letter. This covers phone, card
   and account numbers, verification codes and spelled names. Amounts of
   money, times of day, years and a lone number before a unit ("ten
   minutes") are left alone.
2. **Patterns.** Email addresses, web addresses and street addresses. Dates
   are redacted only near words like "born".
3. **Names.** Found three ways: by a small local language model (spaCy), by
   context ("Mrs. ...", "my name is ..."), and by repetition (a name found
   once is redacted everywhere else it is said).

A list of well-known organizations, such as banks and government agencies,
is never treated as names. Naming the one being impersonated is part of the
lesson.

Scammers' details are redacted too.

Each `Redaction` covers a run of words in one line, with a little time added
before and after, because word timings are approximate.

A redaction is applied in three places:

| Where | How | Code |
|---|---|---|
| Text shown to a model | The words become a placeholder such as `[name]` | `redact.masked_text` |
| Captions | The run becomes one masked word in the clip spec | `draft._clip_words` |
| Audio | The span is replaced with a tone | `audio.bleep` |

**The known limit:** redaction works from the transcript. If the speech
model mishears a name as an ordinary word, no rule will see it. That is why
the leak check exists, and why a person must listen to the whole clip.

### A person's corrections

A person can correct the rules in two ways.

- **`--allow WORD`** keeps a word that would otherwise be redacted, such as
  a scambaiter's invented persona name. The list is saved as `allow.json`.
- **The Redaction Room** in the Cutting Room. A person can add a redaction
  the rules missed, remove one that is not personal, or tick one as checked.
  These are saved as `redaction_edits.json`.

`redact.apply_edits` combines the rules' findings with the person's edits.
It can loosen a redaction in exactly one way: a person removes it, by its
exact words. Everything else errs toward bleeping more:

- A removal applies only while the rules still find exactly those words.
- A hand-made redaction that overlaps an automatic one covers both.
- A hand-made redaction for words that no longer exist is ignored.

Edits point at words by their position in the transcript. If the call is
transcribed again, the positions mean nothing, so the edits are discarded.

When a redaction changes in the Redaction Room (`Room.redact`), the change
applies to the whole call at once:

1. Every catch that plays those words is rebuilt and rendered again.
2. A keeper that would now play the detail is taken back. Its publish kit is
   removed and it returns to the queue.
3. A catch that cannot be rebuilt is set aside as a throwback, because its
   old picture and sound would still play the detail.
4. Every other waiting clip is scanned again, in case it says the same
   detail somewhere the speech model missed.

## The leak check

Redaction works from the transcript of the whole call.
[`leakcheck.py`](../src/baitreel/leakcheck.py) works from the other end. It
transcribes the rendered `clip.mp4`, the very file that would be published,
and scans what it hears. This checks the result, not the intention.

`scan` looks for two things:

- anything the redaction rules would redact if they met it fresh, and
- any detail that was redacted somewhere else in the same call. A name the
  speech model heard correctly once and missed the second time is caught
  this way.

The result is a `LeakReport`, saved as `leak.json`. It has one of three
states:

| State | Meaning | Can the clip be kept? |
|---|---|---|
| `passed` | Nothing was heard | Yes |
| `found` | Something was heard and nobody has looked at it | No |
| `dismissed` | A named person listened and said it is not a personal detail | Yes |

Three details matter if you change this module:

- **A report belongs to one file.** It stores the clip's SHA-256. If the
  clip is rendered again, the old report no longer counts.
- **A report can be scanned again without listening again.** It keeps what
  the speech model heard. When the call's redactions change, that text is
  scanned again. New findings need a person again.
- **The check can miss things too.** It hears through the same speech model
  as the first transcription. The full listen is still the last safeguard.

## Review: the two paths, and what Keep requires

A clip becomes a keeper in one of two places. Both end in
`publish.publish`, and nothing else calls it.

### In the terminal

[`review.py`](../src/baitreel/review.py) runs after `baitreel cut` and for
`baitreel review BAIT_ID`. For each waiting clip it shows the tactic, the
quote, the redactions and the leak report, and asks what to do.

Keep works only when all of this is true:

1. Input comes from a keyboard. If input is piped in, review prints a
   message and approves nothing.
2. The clip on disk is the current render of its draft.
3. The leak check is clear: it passed, or the person chose "not personal".
   That choice is only accepted after the clip has been opened.
4. The clip has been opened with "play", and at least the clip's length has
   passed since.

The terminal opens the clip in the system's video player, so it can only
measure time. Trimming and fixing redactions are not possible here.

### In the Cutting Room

`Room.keep` in [`web/room.py`](../src/baitreel/web/room.py) is the only way
to keep a clip from the web page. It refuses unless every one of these is
true:

1. **A name is given** for the approval record.
2. **The clip agrees with the call's redactions.** The redactions inside the
   draft are the same as the ones in force for those words now.
3. **The clip is waiting for a decision.** Its status is `draft`.
4. **It is not being rendered or checked**, and the file on disk is the
   current render of the draft.
5. **There is a leak report for that exact file**, and it is up to date with
   the call's redactions.
6. **The leak check is clear**: `passed`, or `dismissed` by a named person
   who had started playing that file.
7. **The play-through gate for that exact file is complete.**
8. **The clip's tactic is still in the Field Guide.**
9. **The file that is copied into the kit has the same hash** as the one the
   leak check listened to. `publish.publish` checks this, and removes the
   kit if it does not match.

### The play-through gate

[`playgate.py`](../src/baitreel/playgate.py) decides whether a clip has been
played all the way through. While a clip plays, the page reports the
playhead position to the server about once a second. The server, not the
page, does the counting.

- Progress counts only while the clip plays at normal speed with the sound
  on. Dragging the playhead to the end does not count.
- The clip can never count as played further than the time really spent
  playing it.
- Playing a part again is fine. Skipping ahead leaves a gap that still has
  to be played.
- The gate belongs to one rendered file. A new render must be played again.

The gate lives in memory in the running app. It is not saved, cannot be set
from the command line, and has no switch that opens it. It cannot know
whether anyone was listening. It makes sure the clip was really played.

### The publish kit

`publish.publish` writes four files: `clip.mp4`, `caption.txt`,
`credits.txt` and `passport.json`. The passport records who approved the
clip, when, where (terminal or web app), the card's status, how many
redactions of each kind were made, and what the leak check said.

Baitreel has no upload feature and holds no account credentials. A kit is a
folder. The person uploads it wherever they like.

## The Cutting Room

`baitreel open` starts a small web server on this computer and opens a page
in the browser.

```
 the page            frontend/ (TypeScript), built into web/static/
     |
     |   JSON, to http://127.0.0.1:<port>/<token>/...
     v
 LocalOnly           web/__init__.py: checks the Host, the token and the kind of request
     |
     v
 the routes          web/__init__.py: thin. Each one calls a Room method
     |
     v
 Room                web/room.py: the rules
     |       \
     |        Jobs   web/jobs.py: one worker that renders, then leak-checks
     v
 the working folder  the same files the command line uses
```

### The server

[`web/__init__.py`](../src/baitreel/web/__init__.py) is a
[FastAPI](https://fastapi.tiangolo.com) app. Each route does one small
thing: it checks the shape of the request and calls a method on `Room`.

| Request | What it does | `Room` method |
|---|---|---|
| `GET api/home` | Lists the baits | `home` |
| `GET api/baits/{bait}` | Everything about one bait. Also queues any rendering that is owed | `detail` |
| `GET api/baits/{bait}/progress` | A light summary the page asks for often | `progress` |
| `GET api/baits/{bait}/catches/{clip}` | One catch | `catch` |
| `POST api/baits/{bait}/catches` | Draft a new catch from a flag, or from words a person picked | `draft_from` |
| `PUT api/baits/{bait}/catches/{clip}` | Trim a catch, change its card or its preset | `edit` |
| `PUT api/baits/{bait}/redactions` | Add, remove, restore or tick redactions | `redact` |
| `POST .../catches/{clip}/played` | The player reports its position | `played` |
| `POST .../catches/{clip}/keep` | Approve the clip | `keep` |
| `POST .../catches/{clip}/throwback` | Reject the clip | `throw_back` |
| `POST .../catches/{clip}/reopen` | Put a keeper or throwback back in the queue. A keeper's kit is removed | `reopen` |
| `POST .../catches/{clip}/not-personal` | Dismiss the leak check's findings, by name | `dismiss_leak` |
| `POST .../catches/{clip}/retry` | Try a failed render again | `retry` |
| `POST .../catches/{clip}/reveal` | Show a keeper's kit in the file manager | `reveal` |
| `POST api/quit` | Stop the server | |
| `GET media/{bait}/{clip}/clip.mp4?v=...` | The rendered clip. The `v` names one render | |
| `GET media/{bait}/recording` | The whole call, for the timeline | |

The page itself, the fonts and the stage page are served as plain files.

[`web/room.py`](../src/baitreel/web/room.py) holds every rule, with no HTTP
in it, so tests can call it directly. When a request cannot be done it
raises `Refused` with a sentence written for the person at the screen.

### The render worker

Rendering drives a browser and the leak check runs a speech model. Both are
heavy, so they never overlap. [`web/jobs.py`](../src/baitreel/web/jobs.py)
has one worker thread that takes one clip at a time. It renders the clip if
its picture is out of date, then runs the leak check on the result.

A clip's job is in one of these states: `idle`, `queued`, `rendering`,
`checking` or `failed`. The page asks for progress and shows it. If a draft
is edited while it renders, the worker goes round again with the new draft.

The worker never approves anything. It only makes the file a person will
play.

### The page

The page's source is TypeScript in
[`frontend/`](../frontend/README.md), with no framework. It is built into
three files in `src/baitreel/web/static/`: `index.html`, `app.js` and
`app.css`. The built files are committed, so using Baitreel never needs
Node. CI builds them again and fails if they differ.

The page only shows what the server decides. It has no rules of its own.
[`frontend/README.md`](../frontend/README.md) lists what each source file
does and the rules for changing them.

### Local only

The page shows the transcript with its personal details visible, because a
person cannot check a redaction they cannot see. So the server is built for
one person at one computer:

- **It listens only on `127.0.0.1`**, the address that means "this
  computer". Other computers cannot connect.
- **Every address starts with a random token**, made fresh each time the app
  starts. A request without it gets "Not found".
- **The Host header must be this server's own.** This stops another website
  from reaching the server through a made-up domain name.
- **A request that changes anything must be JSON**, and if the browser says
  where the request comes from, it must come from this page. Another website
  open in the same browser cannot press Keep.
- **Ids are checked before they touch the disk.** A bait or clip id may only
  contain letters, digits, hyphens and underscores, and media addresses
  cannot point outside the working folder.
- **The page loads nothing from the internet.** No outside scripts, fonts or
  images.
- **Nothing is cached** by the browser except the fonts.

All of this is in `LocalOnly`, `create_app` and `_inside` in
[`web/__init__.py`](../src/baitreel/web/__init__.py).

The labeling page ([`labeling/`](../src/baitreel/labeling/__init__.py)) is a
separate, smaller server with the same protections: `127.0.0.1` only, a
random token, and a Host check.

## Flag spotting

A spotter takes the masked transcript, line by line, and returns flags. The
code is in [`spot/`](../src/baitreel/spot/__init__.py).

### The two spotters

**`local`** ([`spot/local.py`](../src/baitreel/spot/local.py)) asks a
language model running on this computer through
[Ollama](https://ollama.com). The default model is `gemma4:12b`, and
`BAITREEL_MODEL` picks another.

- The prompt lists the Field Guide's tactics, then the rules, then the
  transcript lines with their numbers.
- The answer must fit a schema (a description of the allowed shape). The
  tactic must be one of the Field Guide's ids.
- A long call is sent in chunks of lines that overlap a little.
- Two guards keep the text on this computer. The Ollama server must be at a
  local address, and Ollama's cloud-hosted models are refused.

**`keywords`** ([`spot/keywords.py`](../src/baitreel/spot/keywords.py))
matches each card's `cues` patterns against each line. It needs no model and
always gives the same answer. It cannot tell who is speaking, so it raises
more false alarms. It is the fallback when no model is available, and the
baseline the model is measured against.

`--spotter auto`, the default, uses `local` when a model is ready and
`keywords` otherwise.

### Nothing a model says is trusted as it comes

Whatever a model returns goes through `spot.validate` before it becomes a
flag. A flag survives only if:

- its tactic is in the Field Guide, and
- its lines exist in the transcript.

A quote is cut down to one or two lines. Cue phrases are kept only if they
appear word for word in the quote. If none survive, the card's own cue
patterns are tried instead.

### Runs and fingerprints

Every spotter result is saved as a `Run` in the bait's `runs/` folder. A run
carries two fingerprints (short hashes):

- **`version`**: everything that shapes the spotter's answer except the
  transcript. For `local` that is the instructions, the Field Guide text,
  the answer schema, the chunk sizes, the request settings and the checks in
  `validate` (`local.prompt_version`). For `keywords` it is the cue patterns
  and the matching code (`keywords.version`).
- **`lines`**: exactly what the spotter read: line numbers, times and masked
  text (`spot.lines_fingerprint`).

A run is reused only when the spotter, the model, the version and the lines
are all the same. So if you change the prompt, the parts of a card that the
spotter reads, or a redaction, the spotter runs again and the old run stays
on disk. `baitreel eval` uses this to compare models and prompt versions
side by side.

### Adding a spotter

1. Write a module in `src/baitreel/spot/` with a function that takes the
   lines and the Field Guide and returns a list of `Flag`s, like
   `keywords.spot`.
2. Give it a function that returns a version fingerprint, like
   `keywords.version`. Include everything that could change its answers.
3. If it uses a model, pass the model's answer through `spot.validate`.
4. Add it to `spot.run` in
   [`spot/__init__.py`](../src/baitreel/spot/__init__.py). That function
   picks the spotter, works out the name of the run file and saves the
   `Run`.
5. Add its name to the `spotter` field of `Run` in
   [`models.py`](../src/baitreel/models.py), which lists the allowed names,
   and to the help text of `--spotter` in
   [`cli.py`](../src/baitreel/cli.py).
6. Add tests in [`tests/test_spot.py`](../tests/test_spot.py).

Once its runs are saved, `baitreel eval` scores them with the others. It
scores every saved run that read the same lines.

A spotter only ever receives `Line` objects, whose text is already masked.
Keep it that way. Everything runs locally by default. A spotter that sends
text off this computer touches the privacy promise, so open an issue and
talk to the maintainer before you build one.

## Evaluation

The question is simple: how often is Baitreel right? To answer it, a person
labels a call by hand, without seeing Baitreel's answers, and Baitreel is
scored against them.

### Labels

A person's labels ([`labels.py`](../src/baitreel/labels.py)) hold two lists,
both as times in the call:

- where a Field Guide tactic appears, and which one, and
- stretches of audio that should be bleeped.

Label files hold times and tactic ids, never the words that were said.

Labels come from three places:

- **The labeling page** (`baitreel label`,
  [`labeling/`](../src/baitreel/labeling/__init__.py)). It is blind by
  construction: the server never sends Baitreel's flags or redactions to the
  page.
- **A label track exported from Audacity** (`baitreel label --import`).
- **The demo script's own answer key.** Each line of
  [`demo/edna.yaml`](../src/baitreel/demo/edna.yaml) names the tactic it
  shows and the details a careful person would bleep.

Only finished labels are scored. Labels started or changed after Baitreel
had already spotted flags for the call are marked, and the report says they
may not be blind.

### Scoring

[`evaluate.py`](../src/baitreel/evaluate.py) gathers what is needed for each
call (`gather`):

1. It picks the **reference** labels: the demo script's answer key, or the
   first person who finished labeling the call. `--reference` names someone
   else.
2. It redoes redaction with today's code and the allow list the bait was cut
   with, so a change to `redact.py` shows up in the numbers. Redactions made
   by hand are not scored, because they are not the tool's work.
3. It makes sure the keyword spotter has run, runs any local model asked for
   with `--model`, and collects every saved run that read the same lines.
4. It scores each run, and any second labeler, against the reference.

The arithmetic is in [`scoring.py`](../src/baitreel/scoring.py). It uses no
files and no models, so it is easy to test and to check by hand.

| Number | What it means |
|---|---|
| Precision | Of the flags a spotter raised, the share that were right |
| Recall | Of the moments the person labeled, the share the spotter found |
| F1 | One number that combines the two |
| Cohen's kappa | Agreement line by line, corrected for the agreement expected by chance |
| Redaction recall | The share of hand-marked details that the bleeps cover |

Two rules are worth knowing:

- A spotted flag is correct when a labeled flag of the same tactic overlaps
  it in time. Both sides are counted separately, so one moment split across
  two lines is not punished twice.
- A personal detail counts as covered only when the bleeps cover at least
  80% of it. Half a phone number is still a phone number.

If a second person labels the same call, they are scored against the
reference too. That shows how well two people agree, which is the realistic
ceiling for any spotter.

`evaluate.py` also reads each bait's `review_log.json` to report how many
drafts people kept and how long reviewing took.

### The report

[`report.py`](../src/baitreel/report.py) turns the result into three things
in `~/Baitreel/eval/`:

- `report.html`: one page with no scripts that loads nothing from the
  internet.
- `charts/*.svg`: each chart as its own file.
- `scores.json`: every number in the report.

The report names no one. Calls are numbered, people are "Labeler A", and
quotes are masked by Baitreel's redactions and by every detail anyone marked
by hand.

The results published so far are in [EVALUATION.md](EVALUATION.md).

## Supporting modules

| Module | What it does |
|---|---|
| [`audio.py`](../src/baitreel/audio.py) | Decoding with ffmpeg, the bleep, the whistle, loudness and silences |
| [`workspace.py`](../src/baitreel/workspace.py) | Where files live, and loading and saving them |
| [`demo/`](../src/baitreel/demo/__init__.py) | Reads the scripted demo call aloud with synthetic voices. Only the script is in the repository |
| [`scripts/check_repo_hygiene.py`](../scripts/check_repo_hygiene.py) | Fails if the repository holds recordings, rendered media or secrets |

## The four promises, and where they are kept

Each promise is enforced in code and checked by tests. If you change one of
these places, run the tests named beside it and read them first.

| Promise | Code that enforces it | Tests that check it |
|---|---|---|
| **A human approves everything** | `review.run` refuses to run without a keyboard. `Room.keep` needs a finished play-through of the exact file (`playgate.PlayGate`). `publish.publish` needs a named approver and is only called from those two places. `pipeline.py` and `web/jobs.py` never approve. | [`tests/test_publish_and_review.py`](../tests/test_publish_and_review.py): `test_review_refuses_to_approve_without_a_person_at_a_keyboard`, `test_publish_refuses_without_a_named_approver`. [`tests/test_room.py`](../tests/test_room.py): `test_keep_is_refused_until_the_clip_has_been_played_through`, `test_keep_needs_a_name_a_rendered_clip_and_a_clean_leak_check`, `test_a_play_through_of_an_older_render_does_not_count`. [`tests/test_playgate.py`](../tests/test_playgate.py): `test_dragging_the_playhead_to_the_end_does_not_unlock`, `test_muted_or_sped_up_playing_does_not_count`. [`tests/test_web.py`](../tests/test_web.py): `test_keep_is_refused_over_the_wire_without_a_play_through`. |
| **It protects privacy** | `redact.find_redactions` and `redact.apply_edits` decide what is hidden. `redact.masked_text` is the only form of the transcript a model sees. `audio.bleep` throws the original sound away. `spot/local.py` refuses servers on other machines and cloud-hosted models. `leakcheck.py` listens to the finished clip, and a clip with findings cannot be kept. `LocalOnly` in `web/__init__.py` keeps the page on this computer. `scripts/check_repo_hygiene.py` keeps recordings and secrets out of the repository. | [`tests/test_redact.py`](../tests/test_redact.py): `test_personal_details_are_masked`, `test_a_name_found_once_is_masked_everywhere`, `test_a_hand_made_redaction_never_shrinks_an_automatic_one`. [`tests/test_spot.py`](../tests/test_spot.py): `test_prompt_shows_the_model_only_masked_text`, `test_local_spotter_refuses_a_server_on_another_machine`, `test_local_spotter_refuses_cloud_hosted_models`. [`tests/test_draft.py`](../tests/test_draft.py): `test_the_spec_never_contains_redacted_words`. [`tests/test_audio_and_lines.py`](../tests/test_audio_and_lines.py): `test_bleep_replaces_the_original_sound_completely`. [`tests/test_publish_and_review.py`](../tests/test_publish_and_review.py): `test_a_kit_never_contains_the_redacted_details`. [`tests/test_leakcheck.py`](../tests/test_leakcheck.py): `test_a_detail_redacted_elsewhere_in_the_call_is_found_when_heard_again`, `test_findings_block_until_a_named_person_dismisses_them`. [`tests/test_room.py`](../tests/test_room.py): `test_a_keeper_that_would_now_leak_is_taken_back_and_its_kit_removed`. [`tests/test_web.py`](../tests/test_web.py): `test_only_the_page_with_the_token_and_the_right_host_is_answered`, `test_the_page_loads_nothing_from_anywhere_else`. [`tests/test_evaluate.py`](../tests/test_evaluate.py): `test_the_report_never_contains_personal_details`, `test_a_spotter_never_reads_a_word_a_person_bleeped_by_hand`. [`tests/test_labels.py`](../tests/test_labels.py): `test_label_files_hold_times_not_words`. [`tests/test_hygiene.py`](../tests/test_hygiene.py): `test_this_repository_is_clean`. |
| **It respects creators** | `intake.register` takes a local file and refuses a blank credit or a rights statement with no name. `cli._register` asks for both. There is no code that downloads a recording. `draft.assemble` gives every clip a `credit` beat and puts the credit in the clip spec. `publish.py` writes the credit and the rights statement into the kit. | [`tests/test_draft.py`](../tests/test_draft.py): `test_a_draft_has_five_beats_in_order_with_no_gaps`. [`tests/test_publish_and_review.py`](../tests/test_publish_and_review.py): `test_publish_writes_a_complete_kit`. [`tests/test_intake.py`](../tests/test_intake.py): `test_no_credit_or_no_named_person_means_no_bait`, `test_only_a_file_on_this_computer_can_be_registered`. |
| **It is accurate and kind** | `fieldguide.problems` rejects a card with blaming words, a counter-move over the word limit, or no `https` source. `spot.validate` and the answer schema in `spot/local.py` let a model choose only Field Guide tactics. `draft.assemble` copies the counter-move from the card word for word, and `Room.edit` accepts a card's id, never free text. `review.describe` warns when a clip uses a draft card. | [`tests/test_fieldguide.py`](../tests/test_fieldguide.py): `test_guide_loads_and_every_card_is_valid`, `test_unkind_language_is_rejected`, `test_overlong_advice_is_rejected`, `test_every_card_has_sourced_readable_advice`. [`tests/test_spot.py`](../tests/test_spot.py): `test_validate_drops_invented_tactics_and_lines`. [`tests/test_room.py`](../tests/test_room.py): `test_the_advice_always_comes_from_a_field_guide_card`. [`tests/test_windows.py`](../tests/test_windows.py): `test_changing_the_card_changes_the_advice_and_the_highlights`. |

If a change seems to need breaking one of these promises, stop and open an
issue before writing the code.
