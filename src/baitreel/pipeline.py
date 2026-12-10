"""The pipeline: recording in, draft clips out.

    transcribe -> redact -> spot flags -> draft clips -> render

Each stage saves its result in the bait's working folder. Running the
pipeline again reuses whatever is already there, so a second run after
changing one option is quick. Nothing here approves or exports a clip: that
takes a person, in ``review.py``.
"""

from __future__ import annotations

import json
import shutil
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from . import draft as drafting
from . import leakcheck, redact, render, spot, workspace
from .fieldguide import guide
from .models import (
    Bait,
    Draft,
    Flag,
    LeakReport,
    Preset,
    Redaction,
    RedactionEdits,
    Speaker,
    Transcript,
)
from .spot import Line, local
from .transcribe import DEFAULT_MODEL, transcribe

# Called as report(stage, fraction_done, note). The command line turns these
# into progress bars; tests can ignore them.
Report = Callable[[str, float, str], None]

SPEAKER_WINDOW = 8  # lines of conversation shown to the model before a flag


def _quiet(_stage: str, _done: float, _note: str = "") -> None:
    pass


@dataclass
class Result:
    bait: Bait
    transcript: Transcript
    redactions: list[Redaction]
    flags: list[Flag]
    spotter: str
    drafts: list[Draft]
    leaks: dict[str, LeakReport]  # by clip id, for the clips that were checked


def load_allow(bait_id: str) -> list[str]:
    """The words the person chose to leave unredacted when the bait was last cut."""
    path = workspace.bait_dir(bait_id) / "allow.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else []


def load_edits(bait_id: str) -> RedactionEdits:
    """What a person changed in the Redaction Room, if anything."""
    path = workspace.bait_dir(bait_id) / "redaction_edits.json"
    return workspace.load(path, RedactionEdits) if path.exists() else RedactionEdits()


def redactions_for(
    bait_id: str, transcript: Transcript, allow: list[str] | None
) -> list[Redaction]:
    """The redactions in force for a bait: the rules' findings, corrected by a person."""
    found = redact.find_redactions(transcript.segments, allow)
    return redact.apply_edits(found, load_edits(bait_id), transcript.segments)


def lines_for_model(transcript: Transcript, redactions: list[Redaction]) -> list[Line]:
    """The transcript as a model may see it: personal details masked."""
    return [
        Line(s.id, s.start, s.end, redact.masked_text(s, redactions)) for s in transcript.segments
    ]


def transcript_for(
    bait: Bait, speech_model: str = DEFAULT_MODEL, fresh: bool = False, report: Report = _quiet
) -> Transcript:
    """The bait's transcript, made on this computer the first time it is needed."""
    path = workspace.bait_dir(bait.id) / "transcript.json"
    if path.exists() and not fresh:
        transcript = workspace.load(path, Transcript)
    else:
        report("Transcribing", 0.0, f"speech model {speech_model}, on this computer")
        transcript = transcribe(
            Path(bait.source_path), speech_model, lambda p: report("Transcribing", p, "")
        )
        workspace.save(path, transcript)
        # Hand-made redactions point at words by position. A new transcript
        # has new positions, so they no longer mean anything.
        (path.parent / "redaction_edits.json").unlink(missing_ok=True)
    report("Transcribing", 1.0, f"{len(transcript.segments)} lines")
    return transcript


def run(
    bait: Bait,
    *,
    spotter: str = "auto",
    speech_model: str = DEFAULT_MODEL,
    allow: list[str] | None = None,
    max_clips: int = 4,
    speaker_labels: bool = True,
    preset: Preset | None = None,
    fresh: bool = False,
    report: Report = _quiet,
) -> Result:
    """Run every stage for one bait. ``preset=None`` leaves each clip's preset as it is
    (standard for new ones); naming a preset applies it to every clip still waiting."""
    folder = workspace.bait_dir(bait.id)
    recording = Path(bait.source_path)
    cards = guide()

    # 1. Transcribe, on this computer.
    transcript = transcript_for(bait, speech_model, fresh, report)

    # 2. Redact. Cheap, so always recomputed: the allow list may have changed.
    # The allow list is saved so `baitreel eval` can redo redaction the same way.
    (folder / "allow.json").write_text(json.dumps(sorted(allow or [])) + "\n")
    redactions = redactions_for(bait.id, transcript, allow)
    workspace.save(folder / "redactions.json", redactions)
    report("Redacting", 1.0, f"{len(redactions)} personal details masked")

    # 3. Spot flags. The model only ever sees the masked lines.
    lines = lines_for_model(transcript, redactions)
    report("Spotting flags", 0.0, f"spotter: {spotter}")
    spotted = spot.run(
        folder, lines, cards, spotter, fresh=fresh,
        on_progress=lambda p: report("Spotting flags", p, ""),
    )  # fmt: skip
    flags, spotter, spotter_name = spotted.flags, spotted.spotter, spotted.name
    workspace.save(folder / "flags.json", flags)
    report("Spotting flags", 1.0, f"{len(flags)} flags, spotter: {spotter_name}")

    # 4. Draft clips for the most teachable flags.
    chosen = drafting.choose(flags, max_clips)
    speakers = _speakers(folder, lines, chosen, spotter, fresh, report, speaker_labels)
    # A clip keeps the text size it already has, unless this run names one.
    sizes = {} if fresh else {old.spec.id: old.spec.preset for old in load_drafts(bait.id)}
    drafts: list[Draft] = []
    for n, flag in enumerate(chosen):
        avoid = frozenset(
            line
            for other in flags
            if other.tactic != flag.tactic
            for line in range(other.first_segment, other.last_segment + 1)
        )
        try:
            drafts.append(
                drafting.build(
                    bait,
                    transcript,
                    redactions,
                    flag,
                    cards[flag.tactic],
                    n + 1,
                    speakers,
                    avoid,
                    preset or sizes.get(f"{n + 1:02d}-{flag.tactic}", "standard"),
                )  # fmt: skip
            )
        except drafting.WindowError as error:
            report("Drafting", 1.0, f"skipped one flag: {error}")

    # A draft a person edited is theirs: keep their window and card, and only
    # bring its redactions up to date. Drafts they made by hand stay too.
    wanted = {item.spec.id: n for n, item in enumerate(drafts)}
    for old in [] if fresh else load_drafts(bait.id):
        if not old.edited or old.status == "keeper":
            continue
        card = cards.get(old.spec.tactic.id)
        if card is None:
            continue
        try:
            mine = drafting.rebuild(old, bait, transcript, redactions, card, preset=preset)
        except drafting.WindowError:
            continue  # the transcript changed under it; fall back to Baitreel's own draft
        mine.status = old.status
        if old.spec.id in wanted:
            drafts[wanted[old.spec.id]] = mine
        else:
            wanted[old.spec.id] = len(drafts)
            drafts.append(mine)

    # A keeper is a clip a person approved. It stays exactly as it is, whether
    # or not this run drafted the same clip again, unless it would now play a
    # detail that has since been redacted. Then it is taken back: its publish
    # kit is removed and it is rebuilt, rendered and checked like a new draft.
    for old in load_drafts(bait.id):
        if old.status != "keeper":
            continue
        if not drafting.covers_more(drafting.in_window(old, redactions), old.redactions):
            if old.spec.id in wanted:
                drafts[wanted[old.spec.id]] = old
            continue
        shutil.rmtree(workspace.export_dir(bait.id, old.spec.id), ignore_errors=True)
        report("Keepers", 1.0, f"{old.spec.id} taken back: it needs a new redaction")
        card = cards.get(old.spec.tactic.id)
        try:
            if card is None:
                raise drafting.WindowError("its card is gone")
            again = drafting.rebuild(old, bait, transcript, redactions, card, limits=False)
        except drafting.WindowError:
            if old.spec.id not in wanted:  # nothing to put in its place: out of the queue
                old.status, old.stage = "throwback", ""
                workspace.save(workspace.catch_dir(bait.id, old.spec.id) / "draft.json", old)
            continue
        if old.spec.id in wanted:
            drafts[wanted[old.spec.id]] = again
        else:
            wanted[old.spec.id] = len(drafts)
            drafts.append(again)

    # Clear out drafts from an earlier run that this run did not choose again.
    # Keepers stay: a person approved those.
    for old in load_drafts(bait.id):
        if old.spec.id not in wanted and old.status != "keeper":
            shutil.rmtree(workspace.catch_dir(bait.id, old.spec.id))

    # 5. Render, skipping any clip whose draft has not changed.
    if drafts:
        with render.Renderer() as renderer:
            for n, item in enumerate(drafts):
                catch = workspace.catch_dir(bait.id, item.spec.id)
                label = f"Rendering clip {n + 1} of {len(drafts)}"
                saved = catch / "draft.json"
                if saved.exists() and (catch / "clip.mp4").exists():
                    before = workspace.load(saved, Draft)
                    if not fresh and _same_picture(before, item):
                        drafts[n] = before  # keeps its keeper or throwback status
                        report(label, 1.0, "unchanged")
                        continue
                    if before.status == "throwback":
                        # A person threw this one back. It is brought up to date
                        # but stays out of the queue, and is only rendered if
                        # they put it back.
                        item.status, item.stage = "throwback", ""
                        workspace.save(saved, item)
                        report(label, 1.0, "thrown back")
                        continue
                    if before.status == "keeper":
                        mine = drafting.in_window(before, redactions)
                        if not drafting.covers_more(mine, before.redactions):
                            # A person approved this clip, and nothing new needs
                            # bleeping in it. It stays exactly as they kept it.
                            drafts[n] = before
                            report(label, 1.0, "kept as approved")
                            continue
                        # It would now play a detail that has since been
                        # redacted: take it back, kit and all, and redo it.
                        shutil.rmtree(
                            workspace.export_dir(bait.id, item.spec.id), ignore_errors=True
                        )
                        report(label, 0.0, "taken back: it needs a new redaction")
                render.render_draft(
                    renderer, recording, item, catch, lambda p, label=label: report(label, p, "")
                )
                workspace.save(saved, item)
                report(label, 1.0, item.spec.tactic.name)

    # 6. Leak check: listen to each finished clip again and scan what is heard.
    leaks: dict[str, LeakReport] = {}
    waiting = [item for item in drafts if item.status == "draft"]
    for n, item in enumerate(waiting):
        report("Leak check", n / len(waiting), f"clip {n + 1} of {len(waiting)}")
        leaks[item.spec.id] = leakcheck.check(
            bait.id, item.spec.id, redactions, allow, transcript.model
        )
    if waiting:
        found = sum(1 for leak in leaks.values() if leak.findings)
        report("Leak check", 1.0, f"{found} clip(s) need a look" if found else "nothing heard")
    return Result(bait, transcript, redactions, flags, spotter_name, drafts, leaks)


def _same_picture(before: Draft, after: Draft) -> bool:
    """Would these two drafts render the same clip?"""
    a = before.spec.model_copy(update={"envelope": []})
    b = after.spec.model_copy(update={"envelope": []})
    return (
        a == b
        and before.redactions == after.redactions
        and before.stage == render.stage_fingerprint()
    )


def is_current(bait_id: str, draft: Draft) -> bool:
    """Is the clip on disk the one this draft describes, drawn by today's stage page?"""
    clip = workspace.catch_dir(bait_id, draft.spec.id) / "clip.mp4"
    return clip.exists() and draft.stage == render.stage_fingerprint()


def _speakers(
    folder: Path,
    lines: list[Line],
    chosen: list[Flag],
    spotter: str,
    fresh: bool,
    report: Report,
    wanted_at_all: bool = True,
) -> dict[int, Speaker]:
    """Ask the local model who is speaking in the lines around each chosen flag."""
    if spotter != "local" or not chosen or not wanted_at_all:
        return {}
    path = folder / "speakers.json"
    known: dict[int, Speaker] = {}
    if path.exists() and not fresh:
        known = {int(k): v for k, v in workspace.load(path, dict[str, Speaker]).items()}
    by_id = {line.id: line for line in lines}
    for n, flag in enumerate(chosen):
        wanted = [
            by_id[i]
            # A wide window: the model labels a line far better when it can
            # see the back-and-forth around it.
            for i in range(flag.first_segment - SPEAKER_WINDOW, flag.last_segment + 3)
            if i in by_id
        ]
        if any(line.id not in known for line in wanted):
            report("Working out who is speaking", n / len(chosen), "")
            known.update(local.label_speakers(wanted))
    path.write_text(json.dumps({str(k): known[k] for k in sorted(known)}, indent=2) + "\n")
    report("Working out who is speaking", 1.0, "")
    return known


def load_drafts(bait_id: str) -> list[Draft]:
    folder = workspace.bait_dir(bait_id) / "catches"
    return [workspace.load(p, Draft) for p in sorted(folder.glob("*/draft.json"))]


def leak_for(bait_id: str, clip_id: str) -> LeakReport:
    """The leak report for a rendered clip, checking it now if it has not been checked."""
    folder = workspace.bait_dir(bait_id)
    transcript = workspace.load(folder / "transcript.json", Transcript)
    allow = load_allow(bait_id)
    redactions = redactions_for(bait_id, transcript, allow)
    return leakcheck.check(bait_id, clip_id, redactions, allow, transcript.model)
