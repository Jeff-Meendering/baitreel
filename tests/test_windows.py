"""Trimming: a clip plays whichever words a person points at, within limits."""

import pytest

from baitreel import draft
from baitreel.fieldguide import guide
from baitreel.models import Flag, Window, WordRef
from baitreel.redact import find_redactions

from .conftest import make_transcript

GUIDE = guide()


def window(first, quote, last) -> Window:
    return Window(
        first=WordRef(segment=first[0], word=first[1]),
        quote=WordRef(segment=quote[0], word=quote[1]),
        last=WordRef(segment=last[0], word=last[1]),
    )


@pytest.fixture
def call():
    return make_transcript(
        "Hello dear who is this calling so early",
        "Should I call my neighbor Margaret on 555 0142 first",
        "No ma'am do not tell anyone about this call",
        "Now move your savings into a secure government account",
    )


@pytest.fixture
def hush(call) -> Flag:
    line = call.segments[2]
    return Flag(
        id="the-hush@2", tactic="the-hush", first_segment=2, last_segment=2,
        start=line.start, end=line.end, quote=line.text, cues=["do not tell anyone"],
        spotter="test",
    )  # fmt: skip


def words(cards) -> list[str]:
    return [w.text for card in cards for w in card.words]


def test_the_draft_baitreel_proposes_records_its_window(bait, call, hush):
    item = draft.build(bait, call, [], hush, GUIDE["the-hush"], 1)
    assert item.window == window((0, 0), (2, 0), (2, 8))
    again = draft.assemble(bait, call, [], hush, GUIDE["the-hush"], "01-the-hush", item.window)
    assert again.spec == item.spec


def test_a_trimmed_clip_plays_only_the_words_inside_the_window(bait, call, hush):
    item = draft.build(bait, call, [], hush, GUIDE["the-hush"], 1)
    # Start at "do" in the quoted line and stop at "anyone".
    trimmed = draft.rebuild(item, bait, call, [], GUIDE["the-hush"], window((2, 2), (2, 2), (2, 5)))
    assert words(trimmed.spec.cards) == ["do", "not", "tell", "anyone"]
    assert words(trimmed.spec.replay_cards) == ["do", "not", "tell", "anyone"]
    assert trimmed.spec.id == item.spec.id  # the same catch, edited
    assert trimmed.spec.duration < item.spec.duration
    # The audio starts after "ma'am" has finished and stops before "about" begins,
    # so no word is heard that the captions do not show.
    line = call.segments[2].words
    assert line[1].end <= trimmed.play_start <= line[2].start
    assert line[5].end <= trimmed.play_end <= line[6].start


def test_the_quote_can_start_in_the_middle_of_a_line(bait, call, hush):
    item = draft.build(bait, call, [], hush, GUIDE["the-hush"], 1)
    edited = draft.rebuild(item, bait, call, [], GUIDE["the-hush"], window((2, 0), (2, 2), (2, 8)))
    context = [w.text for card in edited.spec.cards if not card.in_quote for w in card.words]
    assert context == ["No", "ma'am"]
    assert words(edited.spec.replay_cards)[0] == "do"
    assert [w.text for w in edited.spec.replay_cards[0].words if w.cue] == [
        "do", "not", "tell", "anyone",
    ]  # fmt: skip


@pytest.mark.parametrize(
    "bad, message",
    [
        (((2, 4), (2, 2), (2, 8)), "start before the quote"),
        (((2, 0), (2, 6), (2, 3)), "start before the quote"),
        (((2, 0), (2, 8), (2, 8)), "too short"),
        (((2, 0), (2, 0), (9, 0)), "not in the transcript"),
    ],
)
def test_impossible_windows_are_refused_with_a_reason(bait, call, hush, bad, message):
    with pytest.raises(draft.WindowError, match=message):
        draft.assemble(bait, call, [], hush, GUIDE["the-hush"], "01-the-hush", window(*bad))


def test_a_clip_cannot_play_more_of_the_call_than_the_limit(bait, hush):
    long_call = make_transcript(*["word " * 12] * 12)
    with pytest.raises(draft.WindowError, match="at most 24 seconds"):
        draft.assemble(
            bait, long_call, [], hush, GUIDE["the-hush"], "01-the-hush",
            window((0, 0), (11, 0), (11, 11)),
        )  # fmt: skip


def test_a_window_never_cuts_a_redacted_run_in_two(bait, call, hush):
    redactions = find_redactions(call.segments, use_names=False)  # "555 0142" in line 1
    (number,) = redactions
    assert (number.first_word, number.last_word) == (7, 8)
    # Ask to start on the second half of the phone number, and to end on its first half.
    start_inside = window((1, 8), (2, 0), (2, 8))
    snapped = draft.snap(start_inside, redactions)
    assert snapped.first == WordRef(segment=1, word=7)
    end_inside = draft.snap(window((1, 0), (1, 5), (1, 7)), redactions)
    assert end_inside.last == WordRef(segment=1, word=8)

    item = draft.assemble(bait, call, redactions, hush, GUIDE["the-hush"], "01-x", start_inside)
    shown = words(item.spec.cards)
    assert shown[0] == "number" and "555" not in shown and "0142" not in shown
    assert item.redactions == redactions  # so the whole run is bleeped in the audio


def test_changing_the_card_changes_the_advice_and_the_highlights(bait, call, hush):
    item = draft.build(bait, call, [], hush, GUIDE["the-hush"], 1)
    safe = GUIDE["the-safe-account"]
    moved = draft.rebuild(item, bait, call, [], safe, window((3, 0), (3, 0), (3, 8)))
    assert moved.spec.tactic.id == "the-safe-account"
    assert moved.spec.tactic.counter_move == safe.counter_move  # word for word from the card
    assert moved.spec.id == "01-the-hush"  # the catch keeps its name
    assert any(w.cue for card in moved.spec.replay_cards for w in card.words)


def test_a_draft_from_before_windows_were_recorded_gets_one_worked_out(bait, call, hush):
    item = draft.build(bait, call, [], hush, GUIDE["the-hush"], 1)
    old = item.model_copy(update={"window": None})
    assert draft.window_of(old, call) == item.window
    assert draft.rebuild(old, bait, call, [], GUIDE["the-hush"]).spec == item.spec


def test_speaker_tags_survive_a_rebuild(bait, call, hush):
    tagged = draft.build(
        bait, call, [], hush, GUIDE["the-hush"], 1, speakers={1: "target", 2: "scammer"}
    )
    again = draft.rebuild(tagged, bait, call, [], GUIDE["the-hush"])
    assert [c.speaker for c in again.spec.cards] == [c.speaker for c in tagged.spec.cards]


def test_a_very_short_flagged_line_is_still_drafted(bait):
    call = make_transcript("Hello dear who is this", "Hurry", "What was that")
    line = call.segments[1]
    flag = Flag(
        id="the-ticking-clock@1", tactic="the-ticking-clock", first_segment=1, last_segment=1,
        start=line.start, end=line.end, quote=line.text, spotter="test",
    )  # fmt: skip
    item = draft.build(bait, call, [], flag, GUIDE["the-ticking-clock"], 1)
    assert words(item.spec.replay_cards) == ["Hurry"]
    # A person's own trim is still held to the limit.
    with pytest.raises(draft.WindowError, match="too short"):
        draft.rebuild(
            item, bait, call, [], GUIDE["the-ticking-clock"], window((1, 0), (1, 0), (1, 0))
        )
    # Rebuilding for a new redaction is not: the clip must always be rebuilt.
    again = draft.rebuild(item, bait, call, [], GUIDE["the-ticking-clock"], limits=False)
    assert again.spec == item.spec


def test_an_old_draft_at_the_very_end_of_the_recording_keeps_its_last_word(bait):
    call = make_transcript("Hello dear", "Now move your savings into a secure account")
    call.duration = call.segments[-1].end + 0.05  # the recording stops right after the last word
    line = call.segments[1]
    flag = Flag(
        id="the-safe-account@1", tactic="the-safe-account", first_segment=1, last_segment=1,
        start=line.start, end=line.end, quote=line.text, spotter="test",
    )  # fmt: skip
    item = draft.build(bait, call, [], flag, GUIDE["the-safe-account"], 1)
    old = item.model_copy(update={"window": None})
    assert draft.window_of(old, call) == item.window
    assert (
        words(draft.rebuild(old, bait, call, [], GUIDE["the-safe-account"]).spec.replay_cards)[-1]
        == "account"
    )


# --- Large print ----------------------------------------------------------------


def test_large_print_shows_fewer_words_at_once_and_lingers_longer(bait):
    call = make_transcript(
        "Hello dear who is this calling so early in the morning today",
        "We have detected a suspicious charge on your account and you must act in the next "
        "ten minutes or it will be frozen for good",
    )
    line = call.segments[1]
    flag = Flag(
        id="the-ticking-clock@1", tactic="the-ticking-clock", first_segment=1, last_segment=1,
        start=line.start, end=line.end, quote=line.text, spotter="test",
    )  # fmt: skip
    card = GUIDE["the-ticking-clock"]
    standard = draft.build(bait, call, [], flag, card, 1)
    large = draft.build(bait, call, [], flag, card, 1, preset="large-print")

    assert standard.spec.preset == "standard" and large.spec.preset == "large-print"
    longest = max(len(c.words) for c in standard.spec.cards)
    assert 12 <= longest <= 14  # 12, plus up to 2 not left stranded on a card of their own
    assert max(len(c.words) for c in large.spec.cards) <= 9  # 7, likewise
    assert len(large.spec.cards) > len(standard.spec.cards)
    assert words(large.spec.cards) == words(standard.spec.cards)  # the same words, split smaller

    def beat(item, name):
        found = next(b for b in item.spec.beats if b.name == name)
        return found.end - found.start

    assert beat(large, "play") == beat(standard, "play")  # the recording is not slowed down
    for name in ("flag", "counter", "credit"):
        assert beat(large, name) > beat(standard, name)
    assert large.spec.tactic == standard.spec.tactic  # the advice is the same card

    # Rebuilding keeps the preset unless a new one is asked for.
    assert draft.rebuild(large, bait, call, [], card).spec == large.spec
    assert draft.rebuild(large, bait, call, [], card, preset="standard").spec == standard.spec
