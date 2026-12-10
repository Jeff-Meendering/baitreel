"""Where Baitreel keeps its working files.

Everything lives under one home folder (``~/Baitreel`` unless ``BAITREEL_HOME``
is set), well away from any Git repository, so recordings and transcripts
cannot be committed by accident.

    ~/Baitreel/
      demo/                   the scripted demo call, once `baitreel demo` has read it aloud
      baits/<bait-id>/        working files for one recording
        bait.json             intake record, rights statement and credit
        transcript.json       local transcript with word timings
        redactions.json       personal details in force, for human checking
        redaction_edits.json  what a person added or removed in the Redaction Room
        allow.json            words the person chose to leave unredacted
        flags.json            tactics spotted
        speakers.json         who is speaking in the lines around each clip, if a model said
        listen.m4a            the recording in a form browsers play, made only if needed
        runs/<run-id>.json    every spotter run, kept for comparison
        labels/<labeler>.json hand-made labels, for scoring (times only, no words)
        catches/<clip-id>/    draft.json, audio.wav, clip.mp4 and leak.json for each draft
        review_log.json       keep and throw-back decisions, with how long each took
        waveform.json         the call's loudness, for the timeline
      exports/<bait-id>/...   publish kits for approved clips
      eval/                   the latest evaluation report
"""

from __future__ import annotations

import os
import threading
from pathlib import Path
from typing import TypeVar

from pydantic import BaseModel, TypeAdapter

T = TypeVar("T")


def home() -> Path:
    return Path(os.environ.get("BAITREEL_HOME", Path.home() / "Baitreel")).expanduser()


def bait_dir(bait_id: str) -> Path:
    return home() / "baits" / bait_id


def catch_dir(bait_id: str, clip_id: str) -> Path:
    return bait_dir(bait_id) / "catches" / clip_id


def export_dir(bait_id: str, clip_id: str) -> Path:
    return home() / "exports" / bait_id / clip_id


def save(path: Path, data: BaseModel | list) -> Path:
    """Write a model, or a list of models, as readable JSON."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(data, BaseModel):
        text = data.model_dump_json(indent=2)
    else:
        text = TypeAdapter(list[type(data[0])] if data else list).dump_json(data, indent=2).decode()
    write_text(path, text + "\n")
    return path


def write_text(path: Path, text: str) -> None:
    """Write a file in one step, so a reader never finds it half-written.

    The web app's page asks for progress while the render worker saves files.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    unfinished = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        unfinished.write_text(text, encoding="utf-8")
        unfinished.replace(path)
    finally:
        unfinished.unlink(missing_ok=True)


def load(path: Path, kind: type[T]) -> T:
    return TypeAdapter(kind).validate_json(path.read_text(encoding="utf-8"))
