# Evaluation results

How well does Baitreel spot scam tactics and hide personal details? This
page holds the published numbers. They come from `baitreel eval`, which is
described in the [README](../README.md#measure-it-a-second-opinion). The
method is in [VISION.md](../VISION.md#9-measuring-it) and the arithmetic is
in [`scoring.py`](../src/baitreel/scoring.py).

> **Read this first.** The only result so far is from the scripted demo
> call. It is a smoke test that shows the measuring works. It is **not** a
> measure of how Baitreel does on real scam calls. That needs a real
> recording labeled by a person, and the table for it below is still empty.

## The scripted demo call

| | |
|---|---|
| Call | "Edna and the sourdough starter", scripted, synthetic voices, 2.4 minutes, 30 transcript lines |
| Answer key | Written into the script itself: 10 tactic moments, 4 personal details |
| Baitreel version | 0.1.0 |
| Speech model | faster-whisper `small.en` |
| Measured on | December 10, 2026 |

### Spotting tactics

| Spotter | Flags | Precision | Recall | F1 | Kappa |
|---|---|---|---|---|---|
| Keywords (rules `431f8de5`) | 16 | 88% | 100% | 93% | 0.91 |
| Local model (Gemma 4 12B), **measured on an earlier version** | not kept | 91% | 100% | 95% | 0.90 |

![Precision, recall and F1 for the keyword spotter on the demo call](images/eval-spotters.svg)

- **Precision** is the share of flags that were right: 14 of 16 for the
  keyword spotter.
- **Recall** is the share of labeled moments that were found: 10 of 10.
- **Kappa** compares the two sides line by line and corrects for agreement
  by chance. 1 is perfect, 0 is chance.

The keyword spotter's two false alarms are worth knowing about:

- The scambaiter repeats the scammer's words back: "Gift cards? For the
  bank?" The keyword spotter cannot tell who is speaking, so it flags the
  echo as The Gift Card Detour.
- The caller says "we do not have time" on the same line as the gift card
  demand. The script's answer key gives each line one tactic, so the extra
  Ticking Clock flag counts as wrong, though a person might well agree
  with it.

The local model's row was measured when Milestone 2 was first built, before
the scoring fixes that followed, and has not been run again since. The two
rows are therefore not strictly comparable. It is here so the number is not
lost, and should be replaced the next time someone runs
`baitreel eval --model gemma4:12b`.

By tactic, for the keyword spotter:

![F1 per tactic for the keyword spotter on the demo call](images/eval-tactics.svg)

| Tactic | Precision | Recall |
|---|---|---|
| The Badge | 100% | 100% |
| The Code Grab | 100% | 100% |
| The Gift Card Detour | 67% | 100% |
| The Hush | 100% | 100% |
| The Leash | 100% | 100% |
| The Remote Hand | 100% | 100% |
| The Safe Account | 100% | 100% |
| The Scare | 100% | 100% |
| The Ticking Clock | 50% | 100% |

### Hiding personal details

| Hand-marked details | Fully bleeped | Partly | Missed | Redaction recall |
|---|---|---|---|---|
| 4 (2 names, 2 numbers) | 4 | 0 | 0 | 100% |

![Redaction outcomes by kind of detail on the demo call](images/eval-redaction.svg)

Baitreel also placed 5 bleeps on words the answer key did not mark as
personal, such as "Mum". That is by design: redaction errs toward bleeping
too much, and over-bleeping is reported but not counted against it.

### Is it useful?

Not measured. The report can show what share of drafts a person kept and
how long reviewing took, but nobody has kept or thrown back a clip from this
call yet.

### Why this is only a smoke test

- **The script was written by the people who wrote the rules.** The lines
  were composed with the Field Guide open, so the keyword cues fit them far
  better than they will fit a real caller.
- **The voices are synthetic and clear.** A real call has accents, cross
  talk, bad lines and hold music. Speech recognition is much worse on those,
  and redaction depends on it.
- **It is one short call.** Ten moments and four details are too few for
  any of these percentages to mean much.

## Real calls

No real call has been scored yet.

| Call | Minutes | Labeled by | Blind | Spotter | Precision | Recall | F1 | Kappa | Redaction recall | Drafts kept |
|---|---|---|---|---|---|---|---|---|---|---|
| | | | | | | | | | | |

To add one, label a recording you have the right to use *before* cutting
it, so Baitreel's answers cannot sway you:

```bash
uv run baitreel label path/to/recording.mp3 --credit "Your Channel Name"
```

```bash
uv run baitreel open path/to/recording.mp3 --credit "Your Channel Name"
```

```bash
uv run baitreel eval
```

Review the clips in the Cutting Room between the second and third commands
and the report will include the usefulness numbers too. Then copy the
numbers from `~/Baitreel/eval/scores.json` into the table above. The report
names no call and no person, and its quotes are masked, but read it before
you share any of it. If a second person labels the same call, the report
also shows how well two people agree, which is the realistic ceiling for any
spotter.
