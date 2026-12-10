"""Intake: a recording is only registered with a credit and a named person's rights statement."""

import shutil
from pathlib import Path

import pytest

from baitreel import audio, intake, workspace
from baitreel.models import Bait

pytestmark = pytest.mark.skipif(not shutil.which("ffprobe"), reason="ffmpeg is not installed")


@pytest.fixture
def recording(tmp_path):
    return audio.write_wav(tmp_path / "My Call.wav", audio.tone(220, 2.0, 0.2))


def test_registering_records_the_credit_and_who_vouched_for_the_recording(home, recording):
    bait = intake.register(recording, "  Jo's Channel ", " Jo Baiter ")
    assert bait.credit == "Jo's Channel" and bait.kind == "real"
    assert bait.rights.attested_by == "Jo Baiter"
    assert bait.rights.statement == intake.RIGHTS_STATEMENT
    assert bait.id.startswith("my-call-") and bait.id.endswith(bait.source_sha256[:8])
    assert bait.duration == pytest.approx(2.0, abs=0.1)
    saved = workspace.load(workspace.bait_dir(bait.id) / "bait.json", Bait)
    assert saved == bait
    # The recording itself stays where it is: nothing is copied or uploaded.
    assert saved.source_path == str(recording.resolve())
    assert [p.name for p in workspace.bait_dir(bait.id).iterdir()] == ["bait.json"]


def test_no_credit_or_no_named_person_means_no_bait(home, recording):
    with pytest.raises(ValueError, match="credit"):
        intake.register(recording, "  ", "Jo Baiter")
    with pytest.raises(ValueError, match="named person"):
        intake.register(recording, "Jo's Channel", "")
    assert not (workspace.home() / "baits").exists()


def test_only_a_file_on_this_computer_can_be_registered(home, tmp_path):
    with pytest.raises(FileNotFoundError):
        intake.register(tmp_path / "missing.mp3", "Jo's Channel", "Jo Baiter")
    with pytest.raises(FileNotFoundError):
        # A link is not a file. There is no code anywhere that would fetch one.
        intake.register(Path("https://example.com/call.mp3"), "Jo's Channel", "Jo Baiter")


def test_registering_the_same_recording_again_gives_the_same_bait(home, recording):
    first = intake.register(recording, "Jo's Channel", "Jo Baiter")
    again = intake.register(recording, "Someone Else", "Another Person")
    assert again == first  # the first statement stands


def test_the_demo_call_is_marked_as_scripted(home, recording):
    bait = intake.register(recording, "Demo", "Baitreel", kind="scripted-demo", title="A demo")
    assert bait.kind == "scripted-demo" and bait.title == "A demo"
    assert bait.rights.statement == intake.DEMO_STATEMENT
