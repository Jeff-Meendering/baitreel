# Changelog

What changed in each release of Baitreel, newest first.

## 0.1.0

The first release. Everything runs on your own computer, and nothing is
published without a person approving it.

### What it does

- **One command turns a recording into draft clips.** `baitreel cut`
  transcribes a call on your computer, redacts personal details, spots scam
  tactics from the Field Guide, drafts a clip for the most teachable ones
  and renders each as a vertical video in the Flag on the Play format.
- **The Cutting Room.** `baitreel open` shows the whole call as a timeline
  with a flag at each tactic, and a queue of draft clips to play, trim,
  re-label, keep or throw back. It runs in your browser and talks only to
  your own computer.
- **The Redaction Room.** Every bleeped detail is listed for checking. You
  can remove one that is not personal, or bleep something the tool missed.
- **The leak check.** Every finished clip is transcribed again and scanned
  for personal details before it can be approved.
- **A person approves everything.** Keep unlocks only after the whole clip
  has been played, at normal speed, with the sound on. Each kept clip
  becomes a publish kit: the video, caption text, credits and an approval
  record.
- **Large print.** `--large-print`, or a switch in the Cutting Room, makes
  a clip with bigger text, fewer words on screen at once and a slower pace,
  for older viewers and small screens.
- **Measuring it.** `baitreel label` is a blind labeling page, and
  `baitreel eval` scores Baitreel against the labels: precision, recall and
  F1 per tactic, Cohen's kappa, redaction recall, and how many drafts a
  reviewer kept.
- **The Field Guide.** Eleven tactic cards, each with advice taken from a
  cited consumer-protection source. The advice on a clip always comes word
  for word from a card.
- **A scripted demo call**, read aloud by synthetic voices, so anyone can
  try all of this without a real recording: `baitreel demo`.

### Known limits

- **Every Field Guide card is still a draft.** No reviewer has yet checked
  each card's advice against its source. Clips say so in their approval
  record.
- **It has only been measured on the scripted demo call.** See
  [docs/EVALUATION.md](docs/EVALUATION.md). Nobody knows yet how well it
  does on real calls.
- **Redaction can miss a detail the speech model mishears**, and the leak
  check listens through the same model. Listening to the whole clip is the
  last safeguard.
- English only. Speaker tags are a model's guess from the text. The
  play-through check trusts your browser.
- Nobody has tested whether these clips change what viewers do.
