"""The leak check: what it makes of a finished clip's own transcript."""

from datetime import UTC, datetime

import pytest

from baitreel import leakcheck, workspace
from baitreel.models import LeakFinding, LeakReport
from baitreel.redact import find_redactions, manual

from .conftest import make_transcript

CALL = make_transcript(
    "Hello this is Officer Daniel Hart from the fraud department",
    "Call me back on 4 1 5 5 5 5 0 1 4 2 please",
    "I bank at the Thistlewick branch",
)
# What the call's redaction ended up covering: the rules' findings, plus a
# word no rule would know is personal, added by hand.
REDACTIONS = [
    *find_redactions(CALL.segments),
    manual(CALL.segments[2], 4, 4, "address"),
]


def heard(*lines: str):
    return make_transcript(*lines)


def test_a_clean_clip_has_no_findings():
    clip = heard("Do not tell anyone about this call", "Do not tell anyone about this call")
    assert leakcheck.scan(clip, REDACTIONS) == []


def test_a_bleeped_clip_is_clean_even_though_the_call_had_details():
    # The speech model hears nothing useful where the tone plays.
    clip = heard("Hello this is from the fraud department", "Call me back on please")
    assert leakcheck.scan(clip, REDACTIONS) == []


def test_a_number_that_was_not_bleeped_is_found():
    clip = heard("Call me back on 4 1 5 5 5 5 0 1 4 2 please")
    (finding,) = leakcheck.scan(clip, [])
    assert finding.kind == "number" and finding.reason == "sounds like a personal detail"
    assert "5 5 5" in finding.heard


def test_a_detail_redacted_elsewhere_in_the_call_is_found_when_heard_again():
    # "Thistlewick" was bleeped by hand once. No rule knows it, but it must not play anywhere.
    clip = heard("the thistlewick one is closer to my house")
    assert leakcheck.scan(clip, []) == []  # the rules alone hear nothing wrong
    (finding,) = leakcheck.scan(clip, REDACTIONS)
    assert finding.reason == "was redacted elsewhere in this call"
    assert finding.heard == "thistlewick"
    # A full name is searched for one word at a time: "Hart" alone is a leak too.
    assert [f.heard for f in leakcheck.scan(heard("is that you mister hart"), REDACTIONS)] == [
        "hart"
    ]


def test_a_known_number_is_found_however_the_speech_model_writes_it():
    clip = heard("my number is four one five five five five zero one four two")
    found = leakcheck.scan(clip, REDACTIONS)
    assert len(found) == 1 and found[0].kind == "number"


def test_the_same_leak_heard_in_the_play_and_the_replay_is_listed_once():
    clip = heard("the thistlewick one is closer", "the thistlewick one is closer")
    assert len(leakcheck.scan(clip, REDACTIONS)) == 1


def test_allowed_words_are_not_leaks():
    persona = [manual(make_transcript("I am Edna Pruitt").segments[0], 2, 3, "name")]
    clip = heard("Edna here who is this")
    assert leakcheck.scan(clip, persona, allow=["Edna"]) == []
    assert [f.heard for f in leakcheck.scan(clip, persona)] == ["Edna"]


def test_short_and_common_fragments_are_not_searched_for():
    assert leakcheck.known_details([manual(CALL.segments[1], 4, 5, "number")]) == []  # two digits
    names = leakcheck.known_details([manual(make_transcript("Dr Al Wu").segments[0], 0, 2, "name")])
    assert names == []  # every part is shorter than three letters


def _report(home, findings):
    folder = workspace.catch_dir("bait-1", "01-the-hush")
    folder.mkdir(parents=True)
    (folder / "clip.mp4").write_bytes(b"a rendered clip")
    report = LeakReport(
        clip_sha256=leakcheck.sha256(folder / "clip.mp4"), speech_model="test",
        checked_at=datetime.now(UTC), findings=findings,
    )  # fmt: skip
    workspace.save(leakcheck.report_path("bait-1", "01-the-hush"), report)
    return folder


def test_a_report_belongs_to_one_rendered_file(home):
    folder = _report(home, [])
    assert leakcheck.saved("bait-1", "01-the-hush").state == "passed"
    (folder / "clip.mp4").write_bytes(b"rendered again, differently")
    assert leakcheck.saved("bait-1", "01-the-hush") is None  # must be checked again


def test_findings_block_until_a_named_person_dismisses_them(home):
    finding = LeakFinding(
        kind="name", at=3.0, heard="Tobias", reason="was redacted elsewhere in this call"
    )
    _report(home, [finding])
    report = leakcheck.saved("bait-1", "01-the-hush")
    assert report.state == "found" and not report.clear
    with pytest.raises(ValueError, match="named person"):
        leakcheck.dismiss("bait-1", "01-the-hush", "  ")
    dismissed = leakcheck.dismiss("bait-1", "01-the-hush", "Jo Reviewer")
    assert dismissed.state == "dismissed" and dismissed.clear
    assert leakcheck.saved("bait-1", "01-the-hush").dismissed_by == "Jo Reviewer"


def test_a_name_next_to_a_number_is_not_hidden_behind_it():
    okonkwo = [manual(make_transcript("ask for Okonkwo there").segments[0], 2, 2, "address")]
    clip = heard("ask okonkwo 4 4 7 1 9 today")
    found = {(f.heard, f.reason) for f in leakcheck.scan(clip, okonkwo)}
    assert ("okonkwo", "was redacted elsewhere in this call") in found
    assert any(reason == "sounds like a personal detail" for _, reason in found)


def test_accents_do_not_hide_a_name():
    jose = [manual(make_transcript("my nephew José Müller").segments[0], 2, 3, "name")]
    assert leakcheck.known_details(jose) == [["jose"], ["muller"]]
    assert [f.heard for f in leakcheck.scan(heard("is jose there"), jose)] == ["jose"]
    assert [f.heard for f in leakcheck.scan(heard("is Müller there"), jose)] == ["Müller"]


def test_an_allowed_word_inside_a_phrase_does_not_make_it_unfindable():
    street = [manual(make_transcript("I live at 12 Edna Street").segments[0], 3, 5, "address")]
    assert leakcheck.known_details(street, allow=["Edna"]) == [["1", "2", "edna", "street"]]
    assert len(leakcheck.scan(heard("send it to 12 edna street"), street, allow=["Edna"])) == 1
    only_allowed = [manual(make_transcript("I am Edna").segments[0], 2, 2, "address")]
    assert leakcheck.known_details(only_allowed, allow=["Edna"]) == []


def test_a_saved_report_is_scanned_again_when_the_calls_redactions_change(home):
    folder = workspace.catch_dir("bait-1", "01-the-hush")
    folder.mkdir(parents=True)
    (folder / "clip.mp4").write_bytes(b"a rendered clip")
    said = heard("well okonkwo told me to hang up")
    report = LeakReport(
        clip_sha256=leakcheck.sha256(folder / "clip.mp4"), speech_model="test",
        checked_at=datetime.now(UTC), heard=said, looked_for=leakcheck.looking_for([]),
    )  # fmt: skip
    workspace.save(leakcheck.report_path("bait-1", "01-the-hush"), report)
    assert leakcheck.saved("bait-1", "01-the-hush", []).state == "passed"

    # A person bleeps the name elsewhere in the call. This clip was not rebuilt,
    # but it says the name too, and nobody has to listen again to know it.
    elsewhere = [manual(make_transcript("ask for Okonkwo there").segments[0], 2, 2, "address")]
    again = leakcheck.saved("bait-1", "01-the-hush", elsewhere)
    assert again.state == "found" and again.findings[0].heard == "okonkwo"
    assert leakcheck.saved("bait-1", "01-the-hush").state == "found"  # and it was saved

    # A dismissal covers what was heard then. New findings need a person again.
    leakcheck.dismiss("bait-1", "01-the-hush", "Jo Reviewer")
    more = [*elsewhere, manual(make_transcript("to hang up now").segments[0], 1, 2, "address")]
    assert leakcheck.saved("bait-1", "01-the-hush", more).state == "found"

    # A report from before transcripts were kept cannot be rescanned: listen again.
    report.heard, report.looked_for = None, ""
    workspace.save(leakcheck.report_path("bait-1", "01-the-hush"), report)
    assert leakcheck.saved("bait-1", "01-the-hush", elsewhere) is None
