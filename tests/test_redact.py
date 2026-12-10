"""Redaction is the privacy promise. These tests pin down what must be caught and what must not."""

import pytest

from baitreel.redact import find_redactions, masked_text

from .conftest import make_line


def redact(text: str, **options) -> str:
    """Redact one line without the spaCy model, so the rules are tested on their own."""
    line = make_line(0, 0.0, text)
    options.setdefault("use_names", False)
    return masked_text(line, find_redactions([line], **options))


@pytest.mark.parametrize(
    "text, expected",
    [
        ("call me on 415-555-0142 tomorrow", "call me on [number] tomorrow"),
        ("the number is four one five five five five zero one four two", "the number is [number]"),
        ("it says 4 7 1 9 2 0 on my phone", "it says [number] on my phone"),
        ("my card ends in 4421 okay", "my card ends in [number] okay"),
        ("oh four seven one nine is the code", "[number] is the code"),
        (
            "my number is fifty five fifty five zero one forty two okay",
            "my number is [number] okay",
        ),
        ("the card ends in forty four twenty one", "the card ends in [number]"),
        ("it is account nineteen eighty four seventy two", "it is account [number]"),
        ("the code is X 7 K 4 9 Q", "the code is [number]"),
        ("that is spelled S M I T H", "that is spelled [spelled]"),
        ("it is E-D-N-A", "it is [spelled]"),
        ("write to edna.p@example.com please", "write to [email] please"),
        ("go to secure-refund.com now", "go to [web] now"),
        ("visit refund help dot com now", "visit refund [web] now"),
        ("I live at 42 Maple Tree Lane in town", "I live at [address] in town"),
        ("I was born on March 3rd 1952 you see", "I was born on [date] you see"),
    ],
)
def test_personal_details_are_masked(text, expected):
    assert redact(text) == expected


@pytest.mark.parametrize(
    "text",
    [
        "you owe $1,500 in back taxes",
        "send 1,500 dollars today",
        "buy four gift cards for 500 dollars each",
        "it has been there since 1984",
        "call back before 5:30 today",
        "you have 10 minutes to decide",
        "press one to speak to an agent",
        "you have twenty four hours to respond",
        "call back before ten fifteen tomorrow",
        "send fifty five dollars today",
        "it has been there since nineteen eighty four",
        "buy twenty of them at fifty each",
        "I have a cat and I like it",
        "your refund is due by March 3rd",
    ],
)
def test_ordinary_numbers_and_words_are_left_alone(text):
    """Amounts, years, times and deadlines carry the lesson. They are not personal details."""
    assert redact(text) == text


def test_names_are_found_by_context():
    assert (
        redact("am I speaking with Mrs. Edna Pruitt today")
        == "am I speaking with Mrs. [name] today"
    )
    assert redact("hello my name is Daniel Hart okay") == "hello my name is [name] okay"


def test_a_name_found_once_is_masked_everywhere():
    first = make_line(0, 0.0, "her name is Margaret you know")
    second = make_line(1, 5.0, "well Margaret used to work there")
    found = find_redactions([first, second], use_names=False)
    assert masked_text(second, found) == "well [name] used to work there"


def test_organizations_are_not_treated_as_names():
    """Naming who is being impersonated is part of the lesson."""
    assert redact("hello this is Microsoft calling") == "hello this is Microsoft calling"
    assert redact("this is Amazon support") == "this is Amazon support"


def test_allow_list_keeps_persona_names():
    text = "oh yes this is Edna speaking"
    assert redact(text) == "oh yes this is [name] speaking"
    assert redact(text, allow=["Edna"]) == text


def test_redaction_times_cover_the_words_with_padding():
    line = make_line(0, 10.0, "the pin is 4 7 1 9 okay")
    (found,) = find_redactions([line], use_names=False)
    assert found.kind == "number"
    assert found.start < line.words[3].start
    assert found.end > line.words[6].end
    assert found.original == "4 7 1 9"


def test_name_finder_model_catches_a_name_without_context():
    line = make_line(0, 0.0, "Yesterday I had lunch with Margaret Dolan near the park.")
    assert "[name]" in masked_text(line, find_redactions([line], use_names=True))


# --- A person's corrections -----------------------------------------------------


def _call():
    from tests.conftest import make_transcript

    return make_transcript(
        "My grandson Tobias lives nearby",
        "Call me back on 4 1 5 5 5 5 0 1 4 2 please",
    )


def test_a_hand_made_redaction_is_padded_like_an_automatic_one():
    from baitreel.redact import PAD_AFTER, PAD_BEFORE, manual

    line = _call().segments[0]
    made = manual(line, 2, 2, "name")
    assert made.original == "Tobias" and made.source == "manual" and made.key == "0:2-2"
    assert made.start == pytest.approx(line.words[2].start - PAD_BEFORE)
    assert made.end == pytest.approx(line.words[2].end + PAD_AFTER)
    with pytest.raises(ValueError):
        manual(line, 3, 9, "name")


def test_edits_add_what_the_rules_missed_and_drop_only_what_a_person_removed():
    from baitreel.models import RedactionEdits
    from baitreel.redact import apply_edits, manual

    call = _call()
    found = find_redactions(call.segments, use_names=False)
    assert [r.kind for r in found] == ["number"]  # the rules miss the name without the model
    number = found[0]

    name = manual(call.segments[0], 2, 2, "name")
    both = apply_edits(found, RedactionEdits(added=[name]), call.segments)
    assert [(r.kind, r.source) for r in both] == [("name", "manual"), ("number", "rule")]

    removed = apply_edits(found, RedactionEdits(removed=[number.key]), call.segments)
    assert removed == []
    # A removal names exact words. If the rules find different words, it no longer applies.
    assert apply_edits(found, RedactionEdits(removed=["1:4-9"]), call.segments) == found
    assert apply_edits(found, None, call.segments) == found


def test_a_hand_made_redaction_never_shrinks_an_automatic_one():
    from baitreel.models import RedactionEdits
    from baitreel.redact import apply_edits, manual

    call = _call()
    found = find_redactions(call.segments, use_names=False)
    number = found[0]
    # A person marks only the first two digits, plus the word before them.
    partial = manual(call.segments[1], number.first_word - 1, number.first_word + 1, "number")
    (merged,) = apply_edits(found, RedactionEdits(added=[partial]), call.segments)
    assert merged.first_word == number.first_word - 1
    assert merged.last_word == number.last_word  # still covers every digit
    assert merged.source == "manual"


def test_a_hand_made_redaction_for_words_that_no_longer_exist_is_ignored():
    from baitreel.models import RedactionEdits
    from baitreel.redact import apply_edits, manual
    from tests.conftest import make_transcript

    call = _call()
    stale = manual(call.segments[0], 4, 4, "name")
    shorter = make_transcript("My grandson", "Call me back")
    assert apply_edits([], RedactionEdits(added=[stale]), shorter.segments) == []


def test_a_name_that_is_also_an_ordinary_word_is_still_a_name():
    """Field Guide cards say "you will" and "you may". People are called Will and May."""
    from baitreel.redact import ALSO_NAMES, _domain_words

    assert redact("hello my name is Will Parker") == "hello my name is [name]"
    assert redact("am I speaking with Mrs. May today") == ("am I speaking with Mrs. [name] today")
    assert not (_domain_words() & ALSO_NAMES)
    # Words that only describe scams are still never names.
    assert redact("this is Gift Card support") == "this is Gift Card support"
