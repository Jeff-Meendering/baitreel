"""Shared helpers. Tests never need a real recording: they build small made-up transcripts."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest

from baitreel import draft, leakcheck, render, workspace
from baitreel.fieldguide import guide
from baitreel.models import (
    Bait,
    Draft,
    Flag,
    LeakReport,
    Rights,
    Segment,
    Transcript,
    Word,
)
from baitreel.playgate import PlayGate
from baitreel.redact import find_redactions


def make_line(line_id: int, start: float, text: str, pace: float = 0.3) -> Segment:
    """A transcript line whose words are evenly spaced, ``pace`` seconds apart."""
    words = [
        Word(
            text=word, start=round(start + i * pace, 3), end=round(start + i * pace + pace * 0.8, 3)
        )
        for i, word in enumerate(text.split())
    ]
    return Segment(id=line_id, start=words[0].start, end=words[-1].end, words=words)


def make_transcript(*texts: str, gap: float = 0.6) -> Transcript:
    """A transcript with one line per text, separated by short pauses."""
    lines: list[Segment] = []
    clock = 0.2
    for text in texts:
        lines.append(make_line(len(lines), clock, text))
        clock = lines[-1].end + gap
    return Transcript(model="test", language="en", duration=clock, segments=lines)


@pytest.fixture
def home(tmp_path, monkeypatch):
    """Point Baitreel's working folder at a temporary directory."""
    monkeypatch.setenv("BAITREEL_HOME", str(tmp_path / "home"))
    return tmp_path / "home"


@pytest.fixture
def bait() -> Bait:
    now = datetime(2026, 11, 16, tzinfo=UTC)
    return Bait(
        id="test-bait-12345678",
        title="Test bait",
        kind="scripted-demo",
        credit="Test Channel",
        source_path="/nowhere/test.wav",
        source_name="test.wav",
        source_sha256="0" * 64,
        duration=120.0,
        rights=Rights(attested_by="Tester", statement="Test statement.", attested_at=now),
        created_at=now,
    )


# --- The Cutting Room -----------------------------------------------------------

ROOM_LINES = (
    "Hello dear who is this calling so early",
    "Should I call my neighbor on 555 0142 first",
    "No ma'am do not tell anyone about this call",
    "My grandson Tobias lives nearby you know",
    "Now move your savings into a secure government account",
)


class NoJobs:
    """Stands in for the render queue: remembers what was asked for and renders nothing."""

    def __init__(self):
        self.asked: list[tuple[str, str]] = []
        self.failures: set[tuple[str, str]] = set()

    def submit(self, bait_id, clip_id):
        self.asked.append((bait_id, clip_id))

    def state(self, bait_id, clip_id):
        return {"state": "idle", "progress": 0.0, "error": ""}

    def failed(self, bait_id, clip_id):
        return (bait_id, clip_id) in self.failures

    def busy(self):
        return False

    def close(self):
        pass


def pretend_rendered(bait_id: str, clip_id: str, findings=(), take: int = 1) -> LeakReport:
    """Leave a stand-in clip on disk, marked as rendered and leak-checked."""
    folder = workspace.catch_dir(bait_id, clip_id)
    item = workspace.load(folder / "draft.json", Draft)
    (folder / "clip.mp4").write_bytes(f"a stand-in for {clip_id}, take {take}".encode())
    item.stage = render.stage_fingerprint()
    workspace.save(folder / "draft.json", item)
    from baitreel import pipeline

    transcript = workspace.load(workspace.bait_dir(bait_id) / "transcript.json", Transcript)
    allow = pipeline.load_allow(bait_id)
    report = LeakReport(
        clip_sha256=leakcheck.sha256(folder / "clip.mp4"), speech_model="test",
        checked_at=datetime.now(UTC), findings=list(findings),
        # What the speech model "heard": nothing personal. The fingerprint says
        # the scan looked for everything redacted in the call as it is now.
        heard=make_transcript("do not tell anyone about this call"),
        looked_for=leakcheck.looking_for(
            pipeline.redactions_for(bait_id, transcript, allow), allow
        ),
    )  # fmt: skip
    workspace.save(leakcheck.report_path(bait_id, clip_id), report)
    return report


@pytest.fixture
def room(home, bait, monkeypatch):
    """A bait with two flags and one rendered, checked draft."""
    monkeypatch.setattr("baitreel.web.room.Room.waveform", lambda self, bait: [])
    bait = bait.model_copy(update={"kind": "real"})
    folder = workspace.bait_dir(bait.id)
    workspace.save(folder / "bait.json", bait)
    call = make_transcript(*ROOM_LINES)
    workspace.save(folder / "transcript.json", call)
    (folder / "allow.json").write_text("[]")
    flags = [
        Flag(id="the-hush@2", tactic="the-hush", first_segment=2, last_segment=2,
             start=call.segments[2].start, end=call.segments[2].end,
             quote=call.segments[2].text, cues=["do not tell anyone"], spotter="test"),
        Flag(id="the-safe-account@4", tactic="the-safe-account", first_segment=4, last_segment=4,
             start=call.segments[4].start, end=call.segments[4].end,
             quote=call.segments[4].text, spotter="test"),
    ]  # fmt: skip
    workspace.save(folder / "flags.json", flags)
    redactions = find_redactions(call.segments)
    item = draft.build(bait, call, redactions, flags[0], guide()["the-hush"], 1)
    workspace.save(workspace.catch_dir(bait.id, item.spec.id) / "draft.json", item)
    pretend_rendered(bait.id, item.spec.id)
    from baitreel.web.room import Room

    room = Room(jobs=NoJobs())
    room.bait_id, room.clip_id = bait.id, item.spec.id
    return room


def play_through(room, clip_id=None) -> None:
    """Stand in for a person who has played the clip: put a finished gate where one would be.

    The product has no way to do this. The gate is only ever filled by a
    player reporting its position in real time (see test_playgate.py).
    """
    clip_id = clip_id or room.clip_id
    report = leakcheck.saved(room.bait_id, clip_id)
    gate = PlayGate(report.clip_sha256, 10.0)
    gate.watched = 10.0
    room._gates[(room.bait_id, clip_id)] = gate
