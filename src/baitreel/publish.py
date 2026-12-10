"""The publish kit: what Baitreel hands over once a person approves a clip.

A kit is a folder, not a post. Baitreel has no upload feature and holds no
account credentials, so it cannot publish anything by itself.

    clip.mp4        the video
    caption.txt     suggested post text, including the credit and the advice source
    credits.txt     who made the recording and where the advice comes from
    passport.json   the approval record: who approved it, when, and what was checked
"""

from __future__ import annotations

import hashlib
import shutil
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

from . import __version__, workspace
from .fieldguide import Tactic
from .models import Bait, Draft, LeakReport, Passport, ReviewEvent

DEMO_NOTE = "Scripted demo call. Not a real recording."


def caption(bait: Bait, tactic: Tactic) -> str:
    lines = [
        f"Red flag: {tactic.name}. {tactic.plain_label}.",
        "",
        tactic.counter_move,
        "",
        f"Recording: {bait.credit}",
        f"Advice: {tactic.source.title} {tactic.source.url}",
        "",
        "#ScamAwareness #Scambaiting",
    ]
    if bait.kind == "scripted-demo":
        lines.insert(0, DEMO_NOTE)
    return "\n".join(lines) + "\n"


def credits(bait: Bait, tactic: Tactic) -> str:
    return (
        f"Recording: {bait.credit}\n"
        f"Used with permission, as stated by {bait.rights.attested_by} "
        f"on {bait.rights.attested_at:%Y-%m-%d}.\n"
        f"Advice: {tactic.source.title}\n{tactic.source.url}\n"
        "Fonts: Atkinson Hyperlegible and Anton (SIL Open Font License), "
        "Special Elite (Apache License 2.0).\n"
        "Made with Baitreel. https://github.com/Jeff-Meendering/baitreel\n"
    )


class NotReady(ValueError):
    """The clip may not be published yet. The message says why, for the person."""


def publish(
    bait: Bait,
    draft: Draft,
    tactic: Tactic,
    approved_by: str,
    leak: LeakReport | None = None,
    approved_in: str = "terminal",
) -> Path:
    """Write the publish kit for an approved clip. Returns the kit's folder.

    Only the two review paths call this (``review.py`` in the terminal and
    the web app's Keep button), and only after a person has played the clip
    and chosen to keep it. It refuses a clip whose leak check found
    something that nobody has looked at.
    """
    if not approved_by.strip():
        raise ValueError("A clip cannot be published without a named person approving it.")
    video = workspace.catch_dir(bait.id, draft.spec.id) / "clip.mp4"
    if leak is not None and not leak.clear:
        raise NotReady("The leak check heard something in this clip that nobody has looked at.")
    kit = workspace.export_dir(bait.id, draft.spec.id)
    kit.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(video, kit / "clip.mp4")
    # Hash the copy that ships, so the record describes exactly that file.
    shipped = hashlib.sha256((kit / "clip.mp4").read_bytes()).hexdigest()
    if leak is not None and leak.clip_sha256 != shipped:
        shutil.rmtree(kit)
        raise NotReady("The clip changed after its leak check.")
    (kit / "caption.txt").write_text(caption(bait, tactic), encoding="utf-8")
    (kit / "credits.txt").write_text(credits(bait, tactic), encoding="utf-8")
    passport = Passport(
        baitreel_version=__version__,
        clip_id=draft.spec.id,
        clip_sha256=shipped,
        bait_id=bait.id,
        source_kind=bait.kind,
        source_sha256=bait.source_sha256,
        credit=bait.credit,
        rights=bait.rights,
        tactic=tactic.id,
        field_guide_source=tactic.source.url,
        field_guide_card_status=tactic.status,
        spotter=draft.flag.spotter,
        redactions=dict(Counter(r.kind for r in draft.redactions)),
        redactions_added_by_hand=sum(r.source == "manual" for r in draft.redactions),
        leak_check=leak.state if leak is not None else "not run",
        leak_findings_dismissed=len(leak.findings) if leak is not None and leak.dismissed_by else 0,
        edited_by_hand=draft.edited,
        preset=draft.spec.preset,
        approved_in=approved_in,
        approved_by=approved_by.strip(),
        approved_at=datetime.now(UTC),
    )
    workspace.save(kit / "passport.json", passport)
    return kit


def log_decision(bait_id: str, clip_id: str, decision: str, seconds: float, where: str) -> None:
    """Note a keep or a throw back, and how long the person took, for the eval report.

    The log holds clip ids, decisions and times. No words from the call.
    """
    path = workspace.bait_dir(bait_id) / "review_log.json"
    events = workspace.load(path, list[ReviewEvent]) if path.exists() else []
    events.append(
        ReviewEvent(clip_id=clip_id, decision=decision, at=datetime.now(UTC),
                    seconds=round(max(seconds, 0.0), 1), where=where)
    )  # fmt: skip
    workspace.save(path, events)
