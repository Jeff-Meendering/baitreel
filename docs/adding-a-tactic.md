# Adding or improving a Field Guide card

This guide is for anyone, including people who do not program. A Field Guide
card is a short text file. If you can edit a text file and follow a recipe,
you can write one.

## Why cards matter

The Field Guide is the catalogue of scam tactics Baitreel can name. Two
rules make it trustworthy:

1. Baitreel can only label a moment in a call with a tactic from the Field
   Guide. A model cannot invent a new one.
2. The advice on a clip is copied from the card, word for word. No model
   writes safety advice.

So the cards decide what Baitreel can teach, and how kindly it says it.
Improving a card improves every clip that uses it.

## What a card looks like

Each tactic is one file in
[`src/baitreel/fieldguide/tactics/`](../src/baitreel/fieldguide/tactics/).
The files are written in YAML, a simple format of `name: value` lines. Open
[`the-hush.yaml`](../src/baitreel/fieldguide/tactics/the-hush.yaml) next to
this guide and compare as you read.

| Field | What it is | Limit |
|---|---|---|
| `id` | The card's short id. Lowercase words joined by hyphens | Must match the file name |
| `name` | The memorable name, shown on the red stamp | 24 characters at most |
| `plain_label` | One plain line: what the scammer is doing | 64 characters at most |
| `description` | A sentence or two that explains the tactic | |
| `sounds_like` | Example lines a scammer might say | At least one |
| `cues` | Patterns that find the tactic in a transcript | Each must be a valid pattern |
| `why_it_works` | Why the tactic works on anyone | |
| `counter_move` | What to do instead. Shown on screen | 32 words at most |
| `source` | The published advice the counter-move relies on: a `title` and a `url` | The `url` must start with `https://` |
| `status` | `draft` or `reviewed` | Leave it as `draft` |

Three small things about YAML:

- **Spaces matter.** The lines under `sounds_like`, `cues` and `source` are
  indented with two spaces. Use spaces, not tabs.
- **`>` means "the text continues on the next lines".** It lets you wrap a
  long sentence, as the existing cards do for `description` and
  `counter_move`.
- **Quotes keep punctuation safe.** Put example lines in double quotes and
  cues in single quotes, as the existing cards do.

## Step 1. Decide whether it is a good tactic

A good tactic passes four tests.

**It is one manipulation move.** "Invents a deadline to rush you" is one
move. "Bank impersonation scam" is a whole scam made of several moves: a
claim of authority, a deadline, a demand for secrecy. Each of those gets its
own card. If your description needs the word "and" to join two different
tricks, it is probably two cards.

**You can hear it in what the caller says.** A spotter's flag covers one or
two lines of a call. So the move must show up in a sentence or two, such as
"Do not tell anyone about this call." A card about what the caller is
secretly thinking, or about something that happens off the call, cannot be
spotted.

**It is not already in the guide.** List the current cards with:

```bash
uv run baitreel guide
```

If your idea overlaps an existing card, improve that card instead. Two cards
that fit the same sentence make both of them less reliable.

**It is about the caller.** A card describes what the scammer does. It is
never about a mistake the person on the other end made.

## Step 2. Choose a memorable name

The name is a teaching tool. A person under pressure remembers "The Ticking
Clock" more easily than a paragraph of advice.

- Keep it to **24 characters or fewer**, spaces included. A longer name does
  not fit the stamp, and the card fails validation.
- The existing names are "The" plus a concrete picture: The Hush, The Leash,
  The Badge, The Ticking Clock. Follow that pattern.
- Name the trick, not the person. Avoid any name that pokes fun at the
  people it is used on.

The `id` is the name in lowercase with hyphens, and the file is the id plus
`.yaml`. "The Ticking Clock" has the id `the-ticking-clock` and lives in
`the-ticking-clock.yaml`.

Then write the `plain_label`: one plain line, **64 characters or fewer**,
that says what the scammer is doing. Start with a verb, and leave off the
full stop at the end. Baitreel adds one where it is needed.

```yaml
name: The Hush
plain_label: Tells you to keep the call secret
```

## Step 3. Describe it

`description` is a sentence or two. The local model reads it when it looks
for the tactic. People read it when they label a call by hand and when they
choose a card in the Cutting Room. Write it so that a stranger could tell
this tactic from its neighbours.

```yaml
description: >
  The caller tells you not to talk to family, friends or bank staff, or
  coaches you to lie if anyone asks what you are doing.
```

## Step 4. Write `sounds_like` examples

These are lines a scammer might say. Write two or three.

- **Write the scammer's side only.** These are the caller's words.
- **Make them up.** Do not copy a line from a real call, and never include a
  real name, number or address.
- **Do not put any person's name in an example**, not even an invented one.
  Baitreel treats the words used in a card's name, label, description and
  examples as "scam words", and never bleeps those words as names.
- **Cover different wordings.** Three examples that say the same thing in
  the same way teach less than three that differ.
- **Put the clearest first.** The local model is shown the first three.

At least one example must match one of your cues (see the next step). A
test checks this for every card.

```yaml
sounds_like:
  - "Do not tell anyone about this call."
  - "The bank employees are involved, so do not speak to them."
  - "If the cashier asks, say it is for your grandchildren."
```

## Step 5. Write `cues`

Cues are patterns that find the tactic in a transcript. They are used in two
ways:

- The **keyword spotter** flags a line when a cue matches it. This is the
  spotter Baitreel falls back on when no local model is installed.
- The matched words can be **highlighted** in the replay.

A cue is a "regular expression": a small pattern language for matching text.
You only need a few pieces of it. Every piece in this table is used by an
existing card.

| You write | It matches | Seen in |
|---|---|---|
| plain words | Exactly those words | `'stay with me'` in The Leash |
| `(a\|b\|c)` | Any one of the choices | `(keep\|stay)` in The Hush |
| `?` after a letter | That letter is optional | `cards?` matches "card" and "cards" in The Gift Card Detour |
| `?` after a group | The whole group is optional | `(the )?` in The Ticking Clock |
| `\w+` | Any one word | `the next \w+` in The Ticking Clock |
| `\d` | Any one digit | `\d[- ]digit` in The Code Grab |
| `[- ]` | A hyphen or a space | `one[- ]time` in The Code Grab |

Baitreel adds three things for you:

- **Capital letters do not matter.** `do not tell` also matches "Do not
  tell" and "DO NOT TELL".
- **A cue matches whole words only.** `urgent` does not match the middle of
  "insurgent".
- **A cue can match anywhere in a line.** You do not have to describe the
  whole sentence.

Two rules for writing them down:

- **Wrap every cue in single quotes.**
- **Write an apostrophe twice.** Inside single quotes, `don''t` means
  "don't".

### Worked example 1, from The Hush

```yaml
- '(do not|don''t|cannot|can''t|must not) (tell|speak|talk|mention|discuss|share|inform)'
```

Read it as two groups with a space between them.

1. `(do not|don''t|cannot|can''t|must not)` is one of five ways to forbid
   something.
2. `(tell|speak|talk|mention|discuss|share|inform)` is one of seven verbs
   about telling.

Together they match "do not tell", "can't mention", "must not discuss" and
32 other combinations. In the example line "Do not tell anyone about this
call." the cue matches the words "Do not tell".

It does not match "I did not tell my sister", because "did not" is not one
of the choices in the first group. That is on purpose: the cue looks for an
order, not for a report.

### Worked example 2, from The Ticking Clock

```yaml
- '(in|within) the next \w+ (minutes?|hours?)'
```

Piece by piece:

1. `(in|within)` is either word.
2. `the next` is exactly those words.
3. `\w+` is any one word. Here it stands for the number, so it covers
   "ten", "five" and "30".
4. `(minutes?|hours?)` is "minute", "minutes", "hour" or "hours". The `?`
   makes the "s" optional.

So it matches "in the next ten minutes" and "within the next 2 hours". It
does not match "in the next few business days", because "few business" is
two words and "days" is not one of the choices.

### Getting cues right

- **Too broad is worse than too narrow.** A cue like `'code'` on its own
  would flag every line that mentions any code. Tie the key word to the
  words around it, as The Code Grab does with
  `(read|tell|give) (me|us) (the|that|your) (code|number|pin|password)`.
- **Start from your examples.** Write a cue for each `sounds_like` line,
  then widen it with the other ways a caller might say the same thing.
- **Several simple cues beat one clever one.** They are easier to read and
  to fix.

## Step 6. Say why it works

`why_it_works` is one or two sentences on why the tactic works **on
anyone**. It is for readers of the Field Guide. Describe the pressure the
caller creates, not a weakness in the person.

```yaml
why_it_works: >
  The people around you are the ones most likely to recognize a scam. The
  caller needs to keep them away.
```

## Step 7. Write the `counter_move` from a source

This is the most important field. It is the advice the viewer sees on
screen, and it is copied into the suggested post text. People may act on it.

1. **Find published advice from a consumer-protection body**, such as the
   FTC, AARP, Action Fraud or Scamwatch. Search their site for the tactic.
2. **Read the page yourself, in your browser.** Do not rely on memory, on a
   summary, or on what the address looks like.
3. **Write what the page says, in 32 words or fewer.** You may shorten and
   simplify. You may not add advice that the page does not give.
4. **Link the page** in `source`, with its title and its `https` address.

Tips for the wording:

- Speak to the viewer: "Hang up.", "Never share a verification code."
- Say what to do, not only what to fear.
- Use short, common words. The viewer has a few seconds to read it.
- Wrap the title in double quotes. The existing cards start it with the
  organization and a colon, such as "FTC: ...".

```yaml
counter_move: >
  Anyone who tells you to keep a call secret is hiding something. Stop and
  tell someone you trust what is happening.
source:
  title: "FTC: How To Avoid a Scam"
  url: https://consumer.ftc.gov/articles/how-avoid-scam
```

If you cannot find a source for the advice, do not write the advice. Open a
"Field Guide card" issue and describe the tactic instead. Someone may know
where the advice is published.

## Step 8. Check the kindness rule

Anyone can be scammed. Shame keeps people from reporting it and from
warning others. So a card talks about what the scammer does, and never
about what the person "fell for".

A card **fails validation** if its name, plain label, description,
`why_it_works` or `counter_move` contains any of these:

- fell for
- fall for
- gullible
- stupid
- foolish
- naive
- dumb
- sucker
- should have known
- careless
- greedy
- easy target

The check looks for these letters anywhere, so "foolishly" and "naively"
fail too.

The list is a safety net, not the rule. The rule is the tone: write "the
caller invented a deadline", never "she fell for it".

Two lines from real cards show the tone to aim for. Each describes a
pressure that works on everybody:

- "Pressure crowds out careful thought." (The Ticking Clock)
- "We are taught to cooperate with banks and officials." (The Badge)

The check does not read your `sounds_like` examples, because those are the
scammer's words. A reviewer still reads them.

## Step 9. Leave `status: draft`

Every card stays `draft` until a maintainer has checked it against its
source. Do not set `reviewed` yourself, on a new card or on one you changed.
Baitreel tells the person reviewing a clip when its card is still a draft.

## Step 10. Run the two checks

If you have Baitreel installed (see [CONTRIBUTING.md](../CONTRIBUTING.md)),
run:

```bash
uv run baitreel guide --check
```

```bash
uv run pytest tests/test_fieldguide.py
```

The first validates every card. When all is well it prints a line like
"All 12 Field Guide cards are valid." When something is wrong it names the
file and the problem, for example:

- `name is longer than 24 characters and will not fit the stamp`
- `counter_move has 35 words; the limit is 32`
- `uses the phrase 'gullible', which blames the person, not the tactic`
- `file should be named the-ticking-clock.yaml`

The second runs the Field Guide's tests. The one newcomers meet most often
says `no sounds_like example of <your card> matches any of its cues`. Fix it
by adding a cue that matches one of your examples.

If you see a long error that mentions `yaml`, the file's punctuation or
indentation is off. Compare your file with an existing card, line by line.
A missing quote and a tab instead of spaces are the usual causes.

If you cannot install anything, you can still take part. Open a "Field
Guide card" issue with your idea, or edit the file on GitHub's website and
open a pull request there. The same checks run on every pull request.

## Step 11. Open a pull request

[CONTRIBUTING.md](../CONTRIBUTING.md) explains how. In the description,
say:

- what the tactic is, in a sentence,
- which page you read for the advice, and
- anything you were unsure about.

One card per pull request is easiest to review.

## What the reviewer will do

A maintainer will:

1. Open the source in a browser and read it.
2. Compare the `counter_move` with it. The card may say less than the page.
   It may not say more.
3. Read the whole card for tone, with the kindness rule in mind.
4. Check that the name is clear and the tactic does not overlap another
   card.
5. Run the checks.

Expect questions and small wording changes. That is normal, and it is not a
judgment of you. Advice that reaches the public gets read twice.

Only a maintainer changes `status` to `reviewed`, and only after reading
the card against its source.

## Improving an existing card

Small fixes are very welcome:

- a clearer `description` or `plain_label`,
- another `sounds_like` example,
- a cue for a wording the card misses, or a narrower cue where it raises
  false alarms,
- a better source for the advice.

The same steps apply. If you change the `counter_move`, say in the pull
request which words of the source support the new wording.

## License

The Field Guide is licensed under
[Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/),
so educators, libraries and other tools can reuse it with credit. See
[the license file](../src/baitreel/fieldguide/LICENSE). A card you
contribute is released under the same license.

The advice on each card is summarized from the source linked on that card.
Those sources remain the work of their publishers.

## A complete example

**This card is an illustration. It is not part of the Field Guide, and it
must not be copied into the `tactics/` folder as it is.** Its `source` is a
placeholder, and its advice has not been checked against any published
page. A real card needs the page you actually read.

It shows the shape of a finished card. Everything else about it passes the
checks: the lengths, the kindness rule, and examples that match the cues.

```yaml
id: the-lucky-winner
name: The Lucky Winner
plain_label: Says you won a prize, then asks for a fee
description: >
  The caller says you have won a prize, a lottery or a sweepstakes you never
  entered. Before you can collect it, you are told to pay a fee or taxes.
sounds_like:
  - "Congratulations, you have won the grand prize in our sweepstakes."
  - "You only need to pay a small processing fee to claim your winnings."
  - "Pay the taxes first and we will release the money today."
cues:
  - '(won|winner of|selected for|chosen for) (a|the|our) (\w+ )?(prize|lottery|sweepstakes|jackpot)'
  - '(processing|release|handling|delivery) fees?'
  - '(pay|send) (the|a) (fee|taxes) (first|up front|in advance)'
  - 'claim your (prize|winnings|reward)'
why_it_works: >
  Good news is exciting, and a small fee looks tiny next to a big prize. The
  prize does not exist. The fee is what the caller is after.
counter_move: >
  You do not pay to collect a real prize. If a caller asks for a fee, taxes
  or your bank details first, hang up.
source:
  title: "REPLACE ME: the title of the advice page you read"
  url: https://example.org/replace-with-the-page-you-read
status: draft
```

Reading it against the steps:

- **One move you can hear:** the caller announces a prize and asks for
  money first.
- **Name:** 16 characters.
- **Plain label:** 41 characters, starts with a verb, no full stop.
- **Examples:** three different wordings, the scammer's side only, no names.
- **Cues:** the first example matches the first cue ("won the grand
  prize"), the second matches two cues ("processing fee" and "claim your
  winnings"), and the third matches the third cue ("Pay the taxes first").
- **Counter-move:** 24 words, spoken to the viewer.
- **Kindness:** it describes the caller's trick. It says nothing about the
  person who answered.
