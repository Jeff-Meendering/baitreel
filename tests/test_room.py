"""The Cutting Room's rules, without a browser: editing, redaction changes and the Keep gate."""

import json

import pytest

from baitreel import publish, workspace
from baitreel.fieldguide import guide
from baitreel.models import Draft, LeakFinding
from baitreel.web.room import NotFound, Refused

from .conftest import play_through, pretend_rendered

GUIDE = guide()


def catch_of(room, clip_id=None):
    detail = room.detail(room.bait_id)
    return next(c for c in detail["catches"] if c["id"] == (clip_id or room.clip_id))


# --- Reading --------------------------------------------------------------------


def test_the_page_is_told_about_flags_catches_and_redactions(room):
    detail = room.detail(room.bait_id)
    assert [f["catch"] for f in detail["flags"]] == [room.clip_id, None]
    assert [r["original"] for r in detail["redactions"]] == ["555 0142"]
    (catch,) = detail["catches"]
    assert catch["render"]["state"] == "ready" and catch["leak"]["state"] == "passed"
    assert catch["window"] == {
        "first": {"segment": 0, "word": 0},
        "quote": {"segment": 2, "word": 0},
        "last": {"segment": 2, "word": 8},
    }
    assert catch["redactions"] == ["1:6-7"]
    words = detail["lines"][1]["words"]
    assert [w["redaction"] for w in words[5:]] == [None, "1:6-7", "1:6-7", None]
    assert room.jobs.asked == []  # nothing is owed


def test_an_unknown_bait_or_clip_is_not_found(room):
    with pytest.raises(NotFound):
        room.detail("no-such-bait")
    with pytest.raises(NotFound):
        room.catch(room.bait_id, "99-nothing")


def test_opening_a_bait_queues_the_rendering_it_is_owed(room):
    folder = workspace.catch_dir(room.bait_id, room.clip_id)
    (folder / "leak.json").unlink()
    assert catch_of(room)["render"]["state"] == "waiting"
    assert room.jobs.asked == [(room.bait_id, room.clip_id)]
    room.jobs.failures.add((room.bait_id, room.clip_id))
    room.jobs.asked.clear()
    room.detail(room.bait_id)
    assert room.jobs.asked == []  # a failed render waits for the person to try again


# --- The Keep gate --------------------------------------------------------------


def test_keep_is_refused_until_the_clip_has_been_played_through(room):
    with pytest.raises(Refused, match="all the way through"):
        room.keep(room.bait_id, room.clip_id, "Jo Reviewer")
    # A player that jumps to the end has not played the clip.
    sha = catch_of(room)["clip_sha256"]
    room.played(room.bait_id, room.clip_id, sha, 0.0, playing=True, audible=True, rate=1.0)
    answer = room.played(
        room.bait_id, room.clip_id, sha, 999.0, playing=True, audible=True, rate=1.0
    )
    assert answer["complete"] is False
    with pytest.raises(Refused, match="all the way through"):
        room.keep(room.bait_id, room.clip_id, "Jo Reviewer")
    assert catch_of(room)["status"] == "draft"
    assert not workspace.export_dir(room.bait_id, room.clip_id).exists()


def test_keep_needs_a_name_a_rendered_clip_and_a_clean_leak_check(room):
    play_through(room)
    with pytest.raises(Refused, match="your name"):
        room.keep(room.bait_id, room.clip_id, "   ")

    finding = LeakFinding(kind="name", at=2.0, heard="Tobias",
                          reason="was redacted elsewhere in this call")  # fmt: skip
    pretend_rendered(room.bait_id, room.clip_id, [finding])
    play_through(room)
    with pytest.raises(Refused, match="leak check heard"):
        room.keep(room.bait_id, room.clip_id, "Jo Reviewer")

    folder = workspace.catch_dir(room.bait_id, room.clip_id)
    item = workspace.load(folder / "draft.json", Draft)
    item.stage = ""  # edited since it was rendered
    workspace.save(folder / "draft.json", item)
    with pytest.raises(Refused, match="still being rendered"):
        room.keep(room.bait_id, room.clip_id, "Jo Reviewer")
    assert not workspace.export_dir(room.bait_id, room.clip_id).exists()


def test_a_play_through_of_an_older_render_does_not_count(room):
    play_through(room)
    pretend_rendered(room.bait_id, room.clip_id, take=2)
    assert catch_of(room)["gate"] == {"watched": 0.0, "complete": False}
    with pytest.raises(Refused, match="all the way through"):
        room.keep(room.bait_id, room.clip_id, "Jo Reviewer")


def test_a_leak_finding_can_only_be_dismissed_by_a_named_person_who_has_listened(room):
    finding = LeakFinding(kind="name", at=2.0, heard="Tobias",
                          reason="sounds like a personal detail")  # fmt: skip
    pretend_rendered(room.bait_id, room.clip_id, [finding])
    with pytest.raises(Refused, match="listen"):
        room.dismiss_leak(room.bait_id, room.clip_id, "Jo Reviewer")
    play_through(room)
    with pytest.raises(Refused):
        room.dismiss_leak(room.bait_id, room.clip_id, " ")
    room.dismiss_leak(room.bait_id, room.clip_id, "Jo Reviewer")
    assert catch_of(room)["leak"] == {
        "state": "dismissed", "dismissed_by": "Jo Reviewer", "findings": [finding.model_dump()],
    }  # fmt: skip


def test_keeping_writes_the_kit_and_the_record_says_how_it_was_approved(room):
    play_through(room)
    kit = room.keep(room.bait_id, room.clip_id, "Jo Reviewer")["kit"]
    passport = json.loads(
        (workspace.export_dir(room.bait_id, room.clip_id) / "passport.json").read_text()
    )
    assert kit == str(workspace.export_dir(room.bait_id, room.clip_id))
    assert passport["approved_by"] == "Jo Reviewer"
    assert passport["approved_in"] == "web app"
    assert passport["leak_check"] == "passed"
    assert catch_of(room)["status"] == "keeper"
    log = json.loads((workspace.bait_dir(room.bait_id) / "review_log.json").read_text())
    assert [(e["clip_id"], e["decision"], e["where"]) for e in log] == [
        (room.clip_id, "keeper", "web app")
    ]
    with pytest.raises(Refused, match="not waiting"):
        room.keep(room.bait_id, room.clip_id, "Jo Reviewer")


def test_throwing_back_and_reopening(room):
    room.throw_back(room.bait_id, room.clip_id)
    assert catch_of(room)["status"] == "throwback"
    with pytest.raises(Refused):
        room.edit(room.bait_id, room.clip_id, tactic="the-scare")
    room.reopen(room.bait_id, room.clip_id)
    assert catch_of(room)["status"] == "draft"


def test_reopening_a_keeper_removes_its_kit(room):
    play_through(room)
    room.keep(room.bait_id, room.clip_id, "Jo Reviewer")
    room.reopen(room.bait_id, room.clip_id)
    assert catch_of(room)["status"] == "draft"
    assert not workspace.export_dir(room.bait_id, room.clip_id).exists()


# --- Editing --------------------------------------------------------------------


def test_a_trim_rebuilds_the_clip_and_voids_its_play_through(room):
    play_through(room)
    window = {"first": {"segment": 2, "word": 0}, "quote": {"segment": 2, "word": 2},
              "last": {"segment": 2, "word": 5}}  # fmt: skip
    from baitreel.models import Window

    edited = room.edit(room.bait_id, room.clip_id, window=Window.model_validate(window))
    assert edited["edited"] and edited["window"] == window
    assert edited["render"]["state"] == "waiting"
    assert room.jobs.asked == [(room.bait_id, room.clip_id)]
    with pytest.raises(Refused, match="still being rendered"):
        room.keep(room.bait_id, room.clip_id, "Jo Reviewer")
    pretend_rendered(room.bait_id, room.clip_id, take=2)
    with pytest.raises(Refused, match="all the way through"):  # the old play-through is void
        room.keep(room.bait_id, room.clip_id, "Jo Reviewer")


def test_a_bad_trim_or_an_unknown_card_is_refused_with_a_reason(room):
    from baitreel.models import Window

    backwards = Window.model_validate(
        {"first": {"segment": 2, "word": 5}, "quote": {"segment": 2, "word": 2},
         "last": {"segment": 2, "word": 8}}
    )  # fmt: skip
    with pytest.raises(Refused, match="start before the quote") as refusal:
        room.edit(room.bait_id, room.clip_id, window=backwards)
    assert refusal.value.status == 400
    with pytest.raises(Refused, match="not in the Field Guide"):
        room.edit(room.bait_id, room.clip_id, tactic="the-whisper")


def test_the_advice_always_comes_from_a_field_guide_card(room):
    edited = room.edit(room.bait_id, room.clip_id, tactic="the-scare")
    assert edited["tactic"]["counter_move"] == GUIDE["the-scare"].counter_move
    assert edited["spec"]["tactic"]["counter_move"] == GUIDE["the-scare"].counter_move


def test_a_clip_can_be_drafted_from_a_flag_or_from_words_a_person_picked(room):
    from baitreel.models import Window

    made = room.draft_from(room.bait_id, flag_id="the-safe-account@4")
    assert made["id"] == "02-the-safe-account" and made["edited"]
    assert room.draft_from(room.bait_id, flag_id="the-safe-account@4")["id"] == made["id"]
    window = Window.model_validate(
        {"first": {"segment": 0, "word": 0}, "quote": {"segment": 0, "word": 2},
         "last": {"segment": 0, "word": 7}}
    )  # fmt: skip
    own = room.draft_from(room.bait_id, window=window, tactic="the-badge")
    assert own["id"] == "03-the-badge" and own["flag"]["spotter"] == "person"
    with pytest.raises(Refused):
        room.draft_from(room.bait_id, window=window, tactic="not-a-card")
    with pytest.raises(NotFound):
        room.draft_from(room.bait_id, flag_id="the-hush@99")


# --- The Redaction Room ---------------------------------------------------------


def test_adding_a_redaction_rebuilds_every_clip_that_plays_it(room):
    result = room.redact(
        room.bait_id, add=[{"segment": 2, "first_word": 0, "last_word": 1, "kind": "name"}]
    )
    assert result == {"rebuilt": [room.clip_id], "taken_back": [], "set_aside": []}
    catch = catch_of(room)
    assert "2:0-1" in catch["redactions"]
    shown = [w["text"] for card in catch["spec"]["replay_cards"] for w in card["words"]]
    assert shown[0] == "name" and "ma'am" not in shown
    saved = workspace.load(workspace.bait_dir(room.bait_id) / "redactions.json", list)
    assert any(r["source"] == "manual" for r in saved)


def test_a_keeper_that_would_now_leak_is_taken_back_and_its_kit_removed(room):
    play_through(room)
    room.keep(room.bait_id, room.clip_id, "Jo Reviewer")
    kit = workspace.export_dir(room.bait_id, room.clip_id)
    assert kit.exists()
    result = room.redact(
        room.bait_id, add=[{"segment": 2, "first_word": 0, "last_word": 1, "kind": "name"}]
    )
    assert result["taken_back"] == [room.clip_id]
    assert not kit.exists()
    assert catch_of(room)["status"] == "draft"


def test_a_keeper_is_left_alone_when_a_redaction_is_only_removed(room):
    play_through(room)
    room.keep(room.bait_id, room.clip_id, "Jo Reviewer")
    result = room.redact(room.bait_id, remove=["1:6-7"])
    assert result == {"rebuilt": [], "taken_back": [], "set_aside": []}
    assert catch_of(room)["status"] == "keeper"
    assert workspace.export_dir(room.bait_id, room.clip_id).exists()


def test_a_removed_redaction_can_be_restored(room):
    room.redact(room.bait_id, remove=["1:6-7"])
    detail = room.detail(room.bait_id)
    assert detail["redactions"] == []
    assert [r["original"] for r in detail["removed"]] == ["555 0142"]
    assert catch_of(room)["redactions"] == []
    room.redact(room.bait_id, restore=["1:6-7"])
    assert catch_of(room)["redactions"] == ["1:6-7"]
    with pytest.raises(Refused):
        room.redact(room.bait_id, remove=["9:9-9"])


def test_a_hand_made_redaction_can_be_taken_back(room):
    room.redact(room.bait_id, add=[{"segment": 0, "first_word": 1, "last_word": 1, "kind": "name"}])
    assert "0:1-1" in [r["key"] for r in room.detail(room.bait_id)["redactions"]]
    room.redact(room.bait_id, remove=["0:1-1"])
    detail = room.detail(room.bait_id)
    assert "0:1-1" not in [r["key"] for r in detail["redactions"]]
    assert detail["removed"] == []  # it was never a rule's finding, so nothing is overruled


def test_checking_a_redaction_is_remembered(room):
    room.redact(room.bait_id, check=["1:6-7"])
    checked = {r["key"]: r["checked"] for r in room.detail(room.bait_id)["redactions"]}
    assert checked == {"1:6-7": True}
    room.redact(room.bait_id, uncheck=["1:6-7"])
    assert not any(r["checked"] for r in room.detail(room.bait_id)["redactions"])


def test_publish_refuses_a_clip_whose_leak_check_found_something(room, bait):
    finding = LeakFinding(kind="name", at=2.0, heard="Tobias",
                          reason="sounds like a personal detail")  # fmt: skip
    report = pretend_rendered(room.bait_id, room.clip_id, [finding])
    item = workspace.load(workspace.catch_dir(room.bait_id, room.clip_id) / "draft.json", Draft)
    real = workspace.load(workspace.bait_dir(room.bait_id) / "bait.json", type(bait))
    with pytest.raises(publish.NotReady):
        publish.publish(real, item, GUIDE["the-hush"], "Jo Reviewer", report)
    assert not workspace.export_dir(room.bait_id, room.clip_id).exists()


# --- Found by review ------------------------------------------------------------


def test_a_clip_that_was_not_rebuilt_is_still_scanned_again_for_the_new_detail(room):
    """A name bleeped by hand on one line must be looked for in clips of other lines."""
    from baitreel import leakcheck

    from .conftest import make_transcript

    # The clip (lines 0 to 2) was heard to say "tobias", which no rule knew to look for.
    path = leakcheck.report_path(room.bait_id, room.clip_id)
    report = workspace.load(path, type(leakcheck.saved(room.bait_id, room.clip_id)))
    report.heard = make_transcript("do not tell tobias about this call")
    workspace.save(path, report)
    play_through(room)

    # A person bleeps the name on line 3, which this clip does not play.
    result = room.redact(
        room.bait_id, add=[{"segment": 3, "first_word": 2, "last_word": 2, "kind": "name"}]
    )
    assert result["rebuilt"] == []
    leak = catch_of(room)["leak"]
    assert leak["state"] == "found" and leak["findings"][0]["heard"] == "tobias"
    with pytest.raises(Refused, match="leak check heard"):
        room.keep(room.bait_id, room.clip_id, "Jo Reviewer")


def test_a_clip_that_cannot_be_rebuilt_with_a_new_redaction_is_set_aside(room, monkeypatch):
    from baitreel import draft as drafting

    play_through(room)

    def cannot(*_args, **_kwargs):
        raise drafting.WindowError("no words to replay")

    monkeypatch.setattr(drafting, "rebuild", cannot)
    result = room.redact(
        room.bait_id, add=[{"segment": 2, "first_word": 0, "last_word": 1, "kind": "name"}]
    )
    assert result == {"rebuilt": [], "taken_back": [], "set_aside": [room.clip_id]}
    assert catch_of(room)["status"] == "throwback"
    with pytest.raises(Refused):
        room.keep(room.bait_id, room.clip_id, "Jo Reviewer")
    with pytest.raises(Refused, match="cannot be rebuilt"):
        room.reopen(room.bait_id, room.clip_id)
    assert catch_of(room)["status"] == "throwback"


def test_a_keeper_that_cannot_be_rebuilt_still_loses_its_kit(room, monkeypatch):
    from baitreel import draft as drafting

    play_through(room)
    room.keep(room.bait_id, room.clip_id, "Jo Reviewer")
    monkeypatch.setattr(
        drafting, "rebuild", lambda *a, **k: (_ for _ in ()).throw(drafting.WindowError("x"))
    )
    result = room.redact(
        room.bait_id, add=[{"segment": 2, "first_word": 0, "last_word": 1, "kind": "name"}]
    )
    assert result["taken_back"] == [room.clip_id] and result["set_aside"] == [room.clip_id]
    assert not workspace.export_dir(room.bait_id, room.clip_id).exists()


def test_keep_refuses_a_clip_that_is_out_of_date_with_the_calls_redactions(room):
    from baitreel.models import RedactionEdits
    from baitreel.redact import manual

    play_through(room)
    # The redactions change behind the room's back (another process, say).
    transcript = room.load(room.bait_id).transcript
    edits = RedactionEdits(added=[manual(transcript.segments[2], 0, 1, "name")])
    workspace.save(workspace.bait_dir(room.bait_id) / "redaction_edits.json", edits)
    with pytest.raises(Refused, match="redactions changed"):
        room.keep(room.bait_id, room.clip_id, "Jo Reviewer")
    assert not workspace.export_dir(room.bait_id, room.clip_id).exists()


def test_a_play_of_an_older_render_does_not_let_new_findings_be_dismissed(room):
    play_through(room)  # played the first render
    finding = LeakFinding(
        kind="name", at=2.0, heard="Tobias", reason="sounds like a personal detail"
    )
    pretend_rendered(room.bait_id, room.clip_id, [finding], take=2)  # rendered again elsewhere
    with pytest.raises(Refused, match="listen"):
        room.dismiss_leak(room.bait_id, room.clip_id, "Jo Reviewer")


def test_a_report_about_a_file_that_is_no_longer_on_disk_earns_nothing(room):
    old = catch_of(room)["clip_sha256"]
    pretend_rendered(room.bait_id, room.clip_id, take=2)
    with pytest.raises(Refused, match="rendered again"):
        room.played(room.bait_id, room.clip_id, old, 1.0, playing=True, audible=True, rate=1.0)
    assert catch_of(room)["gate"] == {"watched": 0.0, "complete": False}


def test_asking_for_a_clip_again_while_it_is_being_worked_on_is_not_lost():
    import threading

    from baitreel.web.jobs import Jobs

    jobs = Jobs(threading.RLock())
    started, release, passes = threading.Event(), threading.Event(), []

    def work(bait_id, clip_id):
        passes.append(clip_id)
        jobs._set((bait_id, clip_id), "checking")
        started.set()
        release.wait(5)

    jobs._work = work
    jobs.submit("bait", "01-clip")
    assert started.wait(5)
    jobs.submit("bait", "01-clip")  # an edit arrives while the clip is being checked
    release.set()
    jobs.close()
    assert passes == ["01-clip", "01-clip"]
    assert jobs.state("bait", "01-clip")["state"] == "idle"


def test_a_clip_can_be_switched_to_large_print_and_must_be_played_again(room):
    play_through(room)
    edited = room.edit(room.bait_id, room.clip_id, preset="large-print")
    assert edited["preset"] == "large-print" and edited["spec"]["preset"] == "large-print"
    assert edited["render"]["state"] == "waiting"
    assert room.jobs.asked == [(room.bait_id, room.clip_id)]
    pretend_rendered(room.bait_id, room.clip_id, take=2)
    with pytest.raises(Refused, match="all the way through"):
        room.keep(room.bait_id, room.clip_id, "Jo Reviewer")
    play_through(room)
    room.keep(room.bait_id, room.clip_id, "Jo Reviewer")
    passport = (workspace.export_dir(room.bait_id, room.clip_id) / "passport.json").read_text()
    assert '"preset": "large-print"' in passport


def test_changing_the_card_or_text_size_of_a_very_short_clip_is_not_a_trim(room):
    """Baitreel's own draft of a one-word line is shorter than a person's trim may be."""
    from baitreel import draft
    from baitreel.models import Flag, Transcript
    from baitreel.models import Window as W

    transcript = workspace.load(workspace.bait_dir(room.bait_id) / "transcript.json", Transcript)
    window = W.model_validate(
        {"first": {"segment": 4, "word": 0}, "quote": {"segment": 4, "word": 0},
         "last": {"segment": 4, "word": 0}}
    )  # fmt: skip
    line = transcript.segments[4]
    flag = Flag(id="the-scare@4", tactic="the-scare", first_segment=4, last_segment=4,
                start=line.start, end=line.end, quote="Now", spotter="test")  # fmt: skip
    short = draft.assemble(
        room.load(room.bait_id).bait, transcript, [], flag, GUIDE["the-scare"], "07-the-scare",
        window, limits=False,
    )  # fmt: skip
    workspace.save(workspace.catch_dir(room.bait_id, short.spec.id) / "draft.json", short)
    assert room.edit(room.bait_id, "07-the-scare", preset="large-print")["preset"] == "large-print"
    assert room.edit(room.bait_id, "07-the-scare", tactic="the-hush")["tactic"]["id"] == "the-hush"
    with pytest.raises(Refused, match="too short"):  # an actual trim is still held to the limit
        room.edit(room.bait_id, "07-the-scare", window=window)
