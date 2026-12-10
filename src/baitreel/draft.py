"""Drafting: turn a flag into a clip in the Flag on the Play format.

A clip has five beats:

    play     the scammer's real line, with a little context before it
    flag     freeze, whistle, and a stamp that names the tactic
    replay   the key line again, with the manipulative words highlighted
    counter  what to do instead, copied from the Field Guide card
    credit   whose recording this is

This module only does arithmetic on the transcript. It touches no audio, so
it is fast and easy to test.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from .fieldguide import Tactic
from .models import (
    Bait,
    Beat,
    CaptionCard,
    ClipSpec,
    ClipWord,
    Draft,
    Flag,
    Preset,
    Redaction,
    Segment,
    Speaker,
    TacticCard,
    Transcript,
    Window,
    WordRef,
)
from .redact import masked_words

MAX_PLAY = 24.0  # seconds of the call before the freeze, context included
MAX_QUOTE = 16.0  # seconds of the key line that gets replayed
MIN_QUOTE = 0.8  # a replay shorter than this is not a line anyone can follow
MAX_CONTEXT_SEGMENTS = 3
LEAD_IN = 0.15  # breathing room before the first word
TAIL = 0.30  # and after the last
REPLAY_LEAD = 0.5


@dataclass(frozen=True)
class Pace:
    """How much a clip shows at once and how long it lingers. One per preset."""

    card_words: int  # most words shown on screen at once
    sentence_words: int  # a card this long ends at the end of a sentence
    flag_hold: float  # seconds the stamp stays up
    counter_base: float  # seconds to read the counter-move: a base...
    counter_per_word: float  # ...plus this much per word...
    counter_least: float  # ...but never less than this...
    counter_most: float  # ...or more than this
    credit_hold: float


PACES: dict[str, Pace] = {
    "standard": Pace(12, 5, 2.8, 2.5, 0.36, 5.5, 9.5, 2.8),
    # Bigger text holds fewer words, and slower readers need longer with each card.
    "large-print": Pace(7, 4, 3.6, 3.5, 0.50, 7.5, 14.0, 3.6),
}
FLAG_HOLD = PACES["standard"].flag_hold
CREDIT_HOLD = PACES["standard"].credit_hold
CARD_WORDS = PACES["standard"].card_words


def choose(flags: list[Flag], max_clips: int) -> list[Flag]:
    """Pick the flags worth drafting: the most teachable, covering different tactics first."""
    ranked = sorted(flags, key=lambda f: (-f.teachability, f.start))
    chosen: list[Flag] = []

    def overlaps(flag: Flag) -> bool:
        return any(flag.start < c.end and c.start < flag.end for c in chosen)

    for flag in ranked:  # first pass: one clip per tactic
        if (
            len(chosen) < max_clips
            and not overlaps(flag)
            and flag.tactic not in {c.tactic for c in chosen}
        ):
            chosen.append(flag)
    for flag in ranked:  # second pass: fill any remaining room
        if len(chosen) < max_clips and flag not in chosen and not overlaps(flag):
            chosen.append(flag)
    return sorted(chosen, key=lambda f: f.start)


def _plain(text: str) -> str:
    return re.sub(r"[^a-z0-9\[\]]+", "", text.lower())


def _mark_cues(words: list[ClipWord], cues: list[str]) -> None:
    """Mark the words that make up each cue phrase, so the stage can highlight them."""
    plain = [_plain(w.text) for w in words]
    for cue in cues:
        target = [p for p in (_plain(part) for part in cue.replace("-", " ").split()) if p]
        if not target:
            continue
        for i in range(len(plain) - len(target) + 1):
            if plain[i : i + len(target)] == target:
                for word in words[i : i + len(target)]:
                    word.cue = True


def _clip_words(segment: Segment, redactions: list[Redaction], offset: float) -> list[ClipWord]:
    """A segment's words with clip-relative timings. Redacted runs become one masked word."""
    mine = {r.first_word: r for r in redactions if r.segment == segment.id}
    out: list[ClipWord] = []
    index = 0
    for text, redacted in masked_words(segment, redactions):
        if redacted:
            run = mine[index]
            first, last = segment.words[run.first_word], segment.words[run.last_word]
            out.append(
                ClipWord(text=run.kind, start=first.start - offset, end=last.end - offset,
                         redacted=True)
            )  # fmt: skip
            index = run.last_word + 1
        else:
            word = segment.words[index]
            out.append(ClipWord(text=text, start=word.start - offset, end=word.end - offset))
            index += 1
    return out


def _cards(
    words: list[ClipWord], speaker: Speaker, in_quote: bool, pace: Pace = PACES["standard"]
) -> list[CaptionCard]:
    """Break a segment into cards small enough to read at a glance."""
    cards: list[CaptionCard] = []
    current: list[ClipWord] = []
    for position, word in enumerate(words):
        left = len(words) - position  # never strand one or two words on a card of their own
        if current and left >= 3:
            pause = word.start - current[-1].end
            sentence_end = current[-1].text[-1:] in ".?!"
            if (
                len(current) >= pace.card_words
                or (len(current) >= pace.sentence_words and sentence_end)
                or (len(current) >= 3 and pause > 0.7)
            ):
                cards.append(CaptionCard(speaker=speaker, in_quote=in_quote, words=current))
                current = []
        current.append(word)
    if current:
        cards.append(CaptionCard(speaker=speaker, in_quote=in_quote, words=current))
    return cards


class WindowError(ValueError):
    """A person asked for a clip window that cannot be made. The message is for them."""


def default_window(
    transcript: Transcript, flag: Flag, avoid: frozenset[int] = frozenset()
) -> Window:
    """The window Baitreel drafts by itself: the flagged line, with a little context before it.

    ``avoid`` holds the lines flagged for a *different* tactic. The context
    before the quote never reaches back into them, so a viewer asked to spot
    the red flag is not shown two different ones.
    """
    by_id = {s.id: s for s in transcript.segments}
    quote_segments = [by_id[i] for i in range(flag.first_segment, flag.last_segment + 1)]
    if quote_segments[-1].end - quote_segments[0].start > MAX_QUOTE:
        quote_segments = quote_segments[:1]
    quote_start = quote_segments[0].start
    quote_end = min(quote_segments[-1].end, quote_start + MAX_QUOTE)

    # Walk back for context, while it stays short and continuous.
    window = list(quote_segments)
    for _ in range(MAX_CONTEXT_SEGMENTS):
        before = by_id.get(window[0].id - 1)
        if (
            before is None
            or before.id in avoid
            or quote_end - before.start > MAX_PLAY
            or window[0].start - before.end > 4.0
        ):
            break
        window.insert(0, before)

    # The last word that is over before the quote runs out of time.
    last_segment = quote_segments[-1]
    last_word = max((i for i, w in enumerate(last_segment.words) if w.end <= quote_end), default=0)
    return Window(
        first=WordRef(segment=window[0].id, word=0),
        quote=WordRef(segment=quote_segments[0].id, word=0),
        last=WordRef(segment=last_segment.id, word=last_word),
    )


def _word(transcript_by_id: dict[int, Segment], ref: WordRef):
    segment = transcript_by_id.get(ref.segment)
    if segment is None or not 0 <= ref.word < len(segment.words):
        raise WindowError("That word is not in the transcript.")
    return segment.words[ref.word]


def _neighbours(transcript: Transcript, window: Window):
    """The word just before a window and the word just after it, if there are any."""
    flat = [(s.id, i, w) for s in transcript.segments for i, w in enumerate(s.words)]
    places = {(segment, i): n for n, (segment, i, _) in enumerate(flat)}
    first = places[(window.first.segment, window.first.word)]
    last = places[(window.last.segment, window.last.word)]
    before = flat[first - 1][2] if first > 0 else None
    after = flat[last + 1][2] if last + 1 < len(flat) else None
    return before, after


def snap(window: Window, redactions: list[Redaction]) -> Window:
    """Move a window's edges so none of them cuts a redacted run of words in two.

    A clip that started halfway through a phone number would bleep the half
    it plays, but the caption would lose its placeholder. Edges move outward
    to take in the whole run.
    """

    def run_at(ref: WordRef) -> Redaction | None:
        return next(
            (r for r in redactions
             if r.segment == ref.segment and r.first_word <= ref.word <= r.last_word),
            None,
        )  # fmt: skip

    first, quote, last = window.first, window.quote, window.last
    if run := run_at(first):
        first = WordRef(segment=first.segment, word=run.first_word)
    if run := run_at(quote):
        quote = WordRef(segment=quote.segment, word=run.first_word)
    if run := run_at(last):
        last = WordRef(segment=last.segment, word=run.last_word)
    return Window(first=first, quote=quote, last=last)


def assemble(
    bait: Bait,
    transcript: Transcript,
    redactions: list[Redaction],
    flag: Flag,
    tactic: Tactic,
    clip_id: str,
    window: Window,
    speakers: dict[int, Speaker] | None = None,
    limits: bool = True,
    preset: Preset = "standard",
) -> Draft:
    """Build the draft clip that plays a given window of the call.

    Raises ``WindowError`` if the window is out of order, or too long or too
    short. ``limits=False`` skips the length checks. They are there to keep
    a person's trims watchable, and must never stop a clip being rebuilt
    with a new redaction in it.
    """
    speakers = speakers or {}
    by_id = {s.id: s for s in transcript.segments}
    window = snap(window, redactions)
    first, quote, last = (_word(by_id, ref) for ref in (window.first, window.quote, window.last))
    order = [(ref.segment, ref.word) for ref in (window.first, window.quote, window.last)]
    if not order[0] <= order[1] <= order[2]:
        raise WindowError("The clip must start before the quote, and the quote before the end.")

    # A little air before the first word and after the last, but never so much
    # that the neighbouring word is heard: a trim in the middle of a sentence
    # must not play a word the captions do not show.
    before, after = _neighbours(transcript, window)
    play_start = max(first.start - LEAD_IN, 0.0)
    if before is not None:
        play_start = min(max(play_start, before.end), first.start)
    play_end = min(last.end + TAIL, transcript.duration)
    if after is not None:
        play_end = max(min(play_end, after.start), last.end)
    play_length = play_end - play_start
    quote_audio_start = max(quote.start - LEAD_IN, play_start)
    quote_length = play_end - quote_audio_start
    if limits and play_length > MAX_PLAY + LEAD_IN + TAIL:
        raise WindowError(f"The clip can play at most {MAX_PLAY:.0f} seconds of the call.")
    if limits and quote_length > MAX_QUOTE + LEAD_IN + TAIL:
        raise WindowError(f"The replayed line can be at most {MAX_QUOTE:.0f} seconds long.")
    if limits and quote_length < MIN_QUOTE:
        raise WindowError("The replayed line is too short to follow.")

    pace = PACES[preset]
    counter_words = len(tactic.counter_move.split())
    counter_hold = min(
        max(pace.counter_base + pace.counter_per_word * counter_words, pace.counter_least),
        pace.counter_most,
    )

    beats: list[Beat] = []
    clock = 0.0
    for name, length in (
        ("play", play_length),
        ("flag", pace.flag_hold),
        ("replay", REPLAY_LEAD + quote_length),
        ("counter", counter_hold),
        ("credit", pace.credit_hold),
    ):
        beats.append(Beat(name=name, start=round(clock, 3), end=round(clock + length, 3)))
        clock += length
    replay_beat = beats[2]

    cards: list[CaptionCard] = []
    replay_cards: list[CaptionCard] = []
    # In the replay the quote starts REPLAY_LEAD after the beat does.
    replay_offset = quote_audio_start - (replay_beat.start + REPLAY_LEAD)
    quote_from = quote.start - play_start - 1e-6  # clip time of the first quoted word
    for segment_id in range(window.first.segment, window.last.segment + 1):
        segment = by_id.get(segment_id)
        if segment is None:
            continue
        speaker = speakers.get(segment.id, segment.speaker)
        words = [
            w
            for w in _clip_words(segment, redactions, play_start)
            if w.start >= first.start - play_start - 1e-6 and w.end <= last.end - play_start + 1e-6
        ]
        context = [w for w in words if w.start < quote_from]
        quoted = [w for w in words if w.start >= quote_from]
        if context:
            cards += _cards(context, speaker, False, pace)
        if quoted:
            _mark_cues(quoted, flag.cues)
            again = [
                w.model_copy(update={"start": w.start + play_start - replay_offset,
                                     "end": w.end + play_start - replay_offset})
                for w in quoted
            ]  # fmt: skip
            replay_cards += _cards(again, speaker, True, pace)
            cards += _cards(quoted, speaker, True, pace)
    if not replay_cards:
        raise WindowError("There are no words to replay in that window.")

    spec = ClipSpec(
        id=clip_id,
        bait_id=bait.id,
        kind=bait.kind,
        credit=bait.credit,
        call_time=round(play_start, 2),
        call_duration=bait.duration,
        preset=preset,
        duration=round(clock, 3),
        beats=beats,
        cards=cards,
        replay_cards=replay_cards,
        tactic=TacticCard(
            id=tactic.id,
            name=tactic.name,
            plain_label=tactic.plain_label,
            counter_move=tactic.counter_move,
            source_title=tactic.source.title,
        ),
    )
    return Draft(
        spec=spec,
        flag=flag,
        play_start=round(play_start, 3),
        play_end=round(play_end, 3),
        quote_start=round(quote_audio_start, 3),
        quote_end=round(play_end, 3),
        redactions=[r for r in redactions if r.start < play_end and r.end > play_start],
        card_status=tactic.status,
        window=window,
    )


def build(
    bait: Bait,
    transcript: Transcript,
    redactions: list[Redaction],
    flag: Flag,
    tactic: Tactic,
    number: int,
    speakers: dict[int, Speaker] | None = None,
    avoid: frozenset[int] = frozenset(),
    preset: Preset = "standard",
) -> Draft:
    """Build the draft clip Baitreel proposes for one flag."""
    window = default_window(transcript, flag, avoid)
    clip_id = f"{number:02d}-{tactic.id}"
    # Baitreel's own window keeps within the limits by construction, and a
    # very short flagged line is still worth showing a person.
    return assemble(
        bait, transcript, redactions, flag, tactic, clip_id, window, speakers,
        limits=False, preset=preset,
    )  # fmt: skip


def window_of(draft: Draft, transcript: Transcript) -> Window:
    """A draft's window. Drafts made before windows were recorded get one worked out from their times."""
    if draft.window is not None:
        return draft.window

    words = [
        (WordRef(segment=segment.id, word=i), word)
        for segment in transcript.segments
        for i, word in enumerate(segment.words)
    ]
    if not words:
        raise WindowError("The transcript has no words.")

    def first_from(moment: float) -> WordRef:
        """The first word that starts at or after a moment."""
        return next((ref for ref, word in words if word.start >= moment - 1e-3), words[-1][0])

    # Old drafts showed every word that started before the play ran out.
    before_end = [ref for ref, word in words if word.start < draft.play_end]
    return Window(
        first=first_from(draft.play_start),
        quote=first_from(draft.quote_start),
        last=before_end[-1] if before_end else words[0][0],
    )


def rebuild(
    draft: Draft,
    bait: Bait,
    transcript: Transcript,
    redactions: list[Redaction],
    tactic: Tactic,
    window: Window | None = None,
    speakers: dict[int, Speaker] | None = None,
    limits: bool = True,
    preset: Preset | None = None,
) -> Draft:
    """The same catch again, with a new window, a different card, a different
    preset, or today's redactions.

    The clip keeps its id and its flag. If the card changed, the highlighted
    words are found again from the new card's cue patterns.
    """
    from .spot import cue_matches

    window = window or window_of(draft, transcript)
    flag = draft.flag
    if tactic.id != draft.spec.tactic.id:
        by_id = {s.id: s for s in transcript.segments}
        text = " ".join(
            masked
            for i in range(window.quote.segment, window.last.segment + 1)
            if i in by_id
            for masked, _ in masked_words(by_id[i], redactions)
        )
        flag = flag.model_copy(update={"cues": cue_matches(tactic, text)[:3]})
    if speakers is None:
        speakers = speakers_of(draft, transcript)
    fresh = assemble(
        bait, transcript, redactions, flag, tactic, draft.spec.id, window, speakers, limits,
        preset or draft.spec.preset,
    )  # fmt: skip
    fresh.edited = draft.edited
    return fresh


def speakers_of(draft: Draft, transcript: Transcript) -> dict[int, Speaker]:
    """The speaker tags a draft already carries, by transcript line.

    Tags were worked out when the clip was first drafted (or turned off by
    the person). Rebuilding a clip keeps whatever it had.
    """
    found: dict[int, Speaker] = {}
    for card in draft.spec.cards:
        if card.speaker == "unknown":
            continue
        moment = draft.play_start + card.words[0].start
        for segment in transcript.segments:
            if any(abs(w.start - moment) < 0.02 for w in segment.words):
                found[segment.id] = card.speaker
    return found


def in_window(draft: Draft, redactions: list[Redaction]) -> list[Redaction]:
    """The redactions, out of a call's, that fall inside what a draft plays."""
    return [r for r in redactions if r.start < draft.play_end and r.end > draft.play_start]


def covers_more(new: list[Redaction], old: list[Redaction]) -> bool:
    """Do the new redactions bleep any word the old ones left alone?"""
    covered = {(r.segment, i) for r in old for i in range(r.first_word, r.last_word + 1)}
    return any(
        (r.segment, i) not in covered for r in new for i in range(r.first_word, r.last_word + 1)
    )
