"""Cutting a call again: a person's edits survive, and every waiting clip is leak-checked."""

from datetime import UTC, datetime

import pytest

from baitreel import draft, pipeline, publish, workspace
from baitreel.fieldguide import guide
from baitreel.models import LeakFinding, LeakReport, RedactionEdits, Window
from baitreel.redact import manual

from .conftest import make_transcript

GUIDE = guide()
LINES = (
    "Hello dear who is this calling so early",
    "No ma'am do not tell anyone about this call",
    "Now move your savings into a secure government account today",
)


class NoRenderer:
    def __enter__(self):
        return self

    def __exit__(self, *_):
        pass


@pytest.fixture
def cut(home, bait, monkeypatch):
    """Run the pipeline on a made-up transcript, with rendering and listening stubbed out."""
    checked: list[str] = []

    def fake_render(_renderer, _recording, item, folder, on_progress=None):
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "clip.mp4").write_bytes(item.spec.model_dump_json().encode())
        item.stage = pipeline.render.stage_fingerprint()

    def fake_check(bait_id, clip_id, redactions, allow=None, speech_model=None):
        checked.append(clip_id)
        return LeakReport(clip_sha256="x", speech_model="test", checked_at=datetime.now(UTC))

    monkeypatch.setattr(pipeline.render, "Renderer", NoRenderer)
    monkeypatch.setattr(pipeline.render, "render_draft", fake_render)
    monkeypatch.setattr(pipeline.leakcheck, "check", fake_check)
    monkeypatch.setattr(pipeline, "transcribe", lambda *_a, **_k: make_transcript(*LINES))
    workspace.save(workspace.bait_dir(bait.id) / "transcript.json", make_transcript(*LINES))

    def run(**options):
        checked.clear()
        return pipeline.run(bait, spotter="keywords", **options), list(checked)

    return run


def test_every_waiting_clip_is_leak_checked(cut):
    result, checked = cut()
    assert checked == [d.spec.id for d in result.drafts] != []
    assert set(result.leaks) == set(checked)


def test_a_trimmed_draft_keeps_its_trim_when_the_call_is_cut_again(cut, bait):
    result, _ = cut()
    hush = next(d for d in result.drafts if d.spec.tactic.id == "the-hush")
    transcript = workspace.load(
        workspace.bait_dir(bait.id) / "transcript.json", pipeline.Transcript
    )
    window = Window.model_validate(
        {"first": {"segment": 1, "word": 2}, "quote": {"segment": 1, "word": 2},
         "last": {"segment": 1, "word": 5}}
    )  # fmt: skip
    mine = draft.rebuild(hush, bait, transcript, result.redactions, GUIDE["the-hush"], window)
    mine.edited = True
    workspace.save(workspace.catch_dir(bait.id, mine.spec.id) / "draft.json", mine)

    again, _ = cut()
    kept = next(d for d in again.drafts if d.spec.id == mine.spec.id)
    assert kept.edited and kept.window == window
    assert [w.text for c in kept.spec.replay_cards for w in c.words] == [
        "do",
        "not",
        "tell",
        "anyone",
    ]

    fresh, _ = cut(fresh=True)  # starting over really does start over
    assert not next(d for d in fresh.drafts if d.spec.id == mine.spec.id).edited


def test_a_hand_made_redaction_is_used_everywhere_and_dropped_on_a_new_transcript(cut, bait):
    folder = workspace.bait_dir(bait.id)
    transcript = workspace.load(folder / "transcript.json", pipeline.Transcript)
    edits = RedactionEdits(added=[manual(transcript.segments[1], 1, 1, "name")])
    workspace.save(folder / "redaction_edits.json", edits)

    result, _ = cut()
    assert [(r.original, r.source) for r in result.redactions] == [("ma'am", "manual")]
    hush = next(d for d in result.drafts if d.spec.tactic.id == "the-hush")
    assert "ma'am" not in hush.spec.model_dump_json()
    # The spotter only ever reads the masked lines.
    lines = pipeline.lines_for_model(transcript, result.redactions)
    assert "ma'am" not in lines[1].text and "[name]" in lines[1].text

    # Positions in a new transcript mean something else, so the edits do not carry over.
    (folder / "transcript.json").unlink()
    pipeline.transcript_for(bait)
    assert not (folder / "redaction_edits.json").exists()


def test_the_passport_records_the_leak_check_and_hand_edits(home, bait):
    call = make_transcript(*LINES)
    by_hand = manual(call.segments[1], 1, 1, "name")
    flag = pipeline.Flag(
        id="the-hush@1", tactic="the-hush", first_segment=1, last_segment=1,
        start=call.segments[1].start, end=call.segments[1].end, quote="", spotter="test",
    )  # fmt: skip
    item = draft.build(bait, call, [by_hand], flag, GUIDE["the-hush"], 1)
    item.edited = True
    folder = workspace.catch_dir(bait.id, item.spec.id)
    folder.mkdir(parents=True)
    (folder / "clip.mp4").write_bytes(b"a stand-in")
    sha = pipeline.leakcheck.sha256(folder / "clip.mp4")
    finding = LeakFinding(kind="name", at=1.0, heard="x", reason="sounds like a personal detail")
    dismissed = LeakReport(
        clip_sha256=sha, speech_model="test", checked_at=datetime.now(UTC),
        findings=[finding], dismissed_by="Jo Reviewer",
    )  # fmt: skip
    kit = publish.publish(bait, item, GUIDE["the-hush"], "Jo Reviewer", dismissed, "web app")
    passport = (kit / "passport.json").read_text()
    for expected in (
        '"leak_check": "dismissed"', '"leak_findings_dismissed": 1',
        '"redactions_added_by_hand": 1', '"edited_by_hand": true', '"approved_in": "web app"',
    ):  # fmt: skip
        assert expected in passport
    assert '"heard"' not in passport and "ma'am" not in passport  # what was heard stays local

    stale = dismissed.model_copy(update={"clip_sha256": "0" * 64})
    with pytest.raises(publish.NotReady, match="changed after"):
        publish.publish(bait, item, GUIDE["the-hush"], "Jo Reviewer", stale)


def test_a_keeper_stays_exactly_as_approved_when_the_call_is_cut_again(cut, bait):
    result, _ = cut()
    hush = next(d for d in result.drafts if d.spec.tactic.id == "the-hush")
    folder = workspace.catch_dir(bait.id, hush.spec.id)
    kept = workspace.load(folder / "draft.json", type(hush))
    kept.status = "keeper"
    workspace.save(folder / "draft.json", kept)
    kit = workspace.export_dir(bait.id, hush.spec.id)
    kit.mkdir(parents=True)
    (kit / "clip.mp4").write_bytes(b"approved")

    # Cut again with a persona name allowed: nothing new needs bleeping in the keeper.
    again, checked = cut(allow=["Edna"])
    same = next(d for d in again.drafts if d.spec.id == hush.spec.id)
    assert same.status == "keeper" and same == kept
    assert hush.spec.id not in checked and kit.exists()

    # A redaction added since would play in the keeper: it is taken back and redone.
    transcript = workspace.load(
        workspace.bait_dir(bait.id) / "transcript.json", pipeline.Transcript
    )
    edits = RedactionEdits(added=[manual(transcript.segments[1], 1, 1, "name")])
    workspace.save(workspace.bait_dir(bait.id) / "redaction_edits.json", edits)
    after, checked = cut(allow=["Edna"])
    redone = next(d for d in after.drafts if d.spec.id == hush.spec.id)
    assert redone.status == "draft" and not kit.exists()
    assert hush.spec.id in checked and "ma'am" not in redone.spec.model_dump_json()


def test_a_flag_that_cannot_be_drafted_is_skipped_not_fatal(cut, monkeypatch):
    real = draft.build

    def picky(bait, transcript, redactions, flag, *args, **kwargs):
        if flag.tactic == "the-hush":
            raise draft.WindowError("no words to replay")
        return real(bait, transcript, redactions, flag, *args, **kwargs)

    monkeypatch.setattr(pipeline.drafting, "build", picky)
    result, _ = cut()
    assert result.drafts and all(d.spec.tactic.id != "the-hush" for d in result.drafts)


def test_asking_for_large_print_applies_it_to_every_waiting_clip(cut):
    first, _ = cut()
    assert {d.spec.preset for d in first.drafts} == {"standard"}
    large, _ = cut(preset="large-print")
    assert {d.spec.preset for d in large.drafts} == {"large-print"}
    # Not asking leaves each clip as it is.
    again, _ = cut()
    assert {d.spec.preset for d in again.drafts} == {"large-print"}
    back, _ = cut(preset="standard")
    assert {d.spec.preset for d in back.drafts} == {"standard"}


def test_a_keeper_the_run_did_not_draft_again_is_still_checked_for_new_redactions(cut, bait):
    """A hand-made keeper is not one of the pipeline's own drafts, but it must not leak either."""
    result, _ = cut()
    transcript = workspace.load(
        workspace.bait_dir(bait.id) / "transcript.json", pipeline.Transcript
    )
    hush = next(d for d in result.drafts if d.spec.tactic.id == "the-hush")
    own = hush.model_copy(deep=True)
    own.spec.id = "09-the-hush"  # as if drafted by hand in the Cutting Room, then kept
    own.status, own.edited = "keeper", True
    folder = workspace.catch_dir(bait.id, own.spec.id)
    folder.mkdir(parents=True)
    (folder / "clip.mp4").write_bytes(b"approved")
    workspace.save(folder / "draft.json", own)
    kit = workspace.export_dir(bait.id, own.spec.id)
    kit.mkdir(parents=True)
    (kit / "clip.mp4").write_bytes(b"approved")

    again, _ = cut()
    assert kit.exists()  # nothing changed: it is left exactly as approved
    assert workspace.load(folder / "draft.json", type(own)).status == "keeper"
    assert own.spec.id not in [d.spec.id for d in again.drafts]

    edits = RedactionEdits(added=[manual(transcript.segments[1], 1, 1, "name")])
    workspace.save(workspace.bait_dir(bait.id) / "redaction_edits.json", edits)
    after, checked = cut()
    redone = next(d for d in after.drafts if d.spec.id == own.spec.id)
    assert redone.status == "draft" and redone.edited and not kit.exists()
    assert own.spec.id in checked and "ma'am" not in redone.spec.model_dump_json()


def test_a_thrown_back_clip_stays_thrown_back_when_its_picture_changes(cut, bait):
    result, _ = cut()
    hush = next(d for d in result.drafts if d.spec.tactic.id == "the-hush")
    path = workspace.catch_dir(bait.id, hush.spec.id) / "draft.json"
    thrown = workspace.load(path, type(hush))
    thrown.status = "throwback"
    workspace.save(path, thrown)

    large, checked = cut(preset="large-print")
    same = next(d for d in large.drafts if d.spec.id == hush.spec.id)
    assert same.status == "throwback" and same.spec.preset == "large-print"
    assert same.stage == "" and hush.spec.id not in checked  # not rendered, not back in the queue
    assert workspace.load(path, type(hush)).status == "throwback"
