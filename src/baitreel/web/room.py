"""The Cutting Room's work: everything the web app can do, without any HTTP.

``Room`` reads and writes the same working folders the command line uses.
The web server in ``web/__init__.py`` is a thin layer over it, and tests
call it directly.

Three rules are enforced here, not in the page, so the page cannot get
them wrong:

- **Keep needs a person who played the clip.** ``keep`` checks the
  play-through gate for the exact file on disk. Nothing else unlocks it.
- **Keep needs a clean leak check**, or a named person saying what it heard
  is not a personal detail.
- **A redaction a person adds takes effect everywhere at once.** Every clip
  it touches is rebuilt, and a keeper that would now leak is taken back:
  its publish kit is removed and it returns to the queue.
"""

from __future__ import annotations

import json
import platform
import re
import shutil
import subprocess
import threading
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .. import __version__, audio, leakcheck, pipeline, publish, redact, workspace
from .. import draft as drafting
from ..fieldguide import Tactic, guide
from ..models import (
    Bait,
    Draft,
    Flag,
    Preset,
    Redaction,
    RedactionEdits,
    RedactionKind,
    Speaker,
    Transcript,
    Window,
)
from ..playgate import PlayGate
from ..spot import cue_matches
from .jobs import Jobs

WAVEFORM_BUCKETS = 1200
# Ids are made by Baitreel from letters, digits and hyphens. Anything else in
# an address (dots, slashes) is not an id, and must never reach the file system.
PLAIN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,119}")
REDACTION_KINDS: tuple[str, ...] = RedactionKind.__args__


class Refused(Exception):
    """The request cannot be done. The message is written for the person at the screen."""

    def __init__(self, message: str, status: int = 409):
        super().__init__(message)
        self.status = status


class NotFound(Refused):
    def __init__(self, message: str):
        super().__init__(message, 404)


@dataclass
class Loaded:
    """One bait and everything known about it."""

    bait: Bait
    transcript: Transcript
    allow: list[str]
    found: list[Redaction]  # what the rules found
    edits: RedactionEdits
    redactions: list[Redaction]  # what is in force
    flags: list[Flag]
    drafts: list[Draft]
    speakers: dict[int, Speaker]


def _open_folder(path: Path) -> None:
    system = platform.system()
    if system == "Darwin":
        subprocess.run(["open", str(path)], check=False)
    elif system == "Windows":
        subprocess.run(["explorer", str(path)], check=False)
    else:
        subprocess.run(["xdg-open", str(path)], check=False)


class Room:
    def __init__(self, jobs: Jobs | None = None):
        self.lock = threading.RLock()
        self.jobs = jobs or Jobs(self.lock)
        self._gates: dict[tuple[str, str], PlayGate] = {}
        self._first_played: dict[tuple[str, str], float] = {}
        self._found: dict[str, tuple[tuple, list[Redaction]]] = {}

    def close(self) -> None:
        self.jobs.close()

    # --- Reading ----------------------------------------------------------------

    def baits(self) -> list[Bait]:
        paths = sorted((workspace.home() / "baits").glob("*/bait.json"))
        found = [workspace.load(path, Bait) for path in paths]
        return sorted(found, key=lambda bait: bait.created_at, reverse=True)

    def _rule_redactions(self, bait_id: str, transcript: Transcript, allow: list[str]):
        """The rules' findings. Cached: the name finder is slow on a long call."""
        path = workspace.bait_dir(bait_id) / "transcript.json"
        stamp = (path.stat().st_mtime_ns, tuple(allow))
        cached = self._found.get(bait_id)
        if cached is None or cached[0] != stamp:
            cached = (stamp, redact.find_redactions(transcript.segments, allow))
            self._found[bait_id] = cached
        return cached[1]

    def load(self, bait_id: str) -> Loaded:
        folder = workspace.bait_dir(bait_id)
        if not PLAIN.fullmatch(bait_id) or not (folder / "bait.json").exists():
            raise NotFound("There is no bait with that id.")
        bait = workspace.load(folder / "bait.json", Bait)
        if not (folder / "transcript.json").exists():
            raise Refused(
                "This call has not been transcribed yet. Run `baitreel cut` on the recording first."
            )
        transcript = workspace.load(folder / "transcript.json", Transcript)
        allow = pipeline.load_allow(bait_id)
        found = self._rule_redactions(bait_id, transcript, allow)
        edits = pipeline.load_edits(bait_id)
        flags_path = folder / "flags.json"
        speakers_path = folder / "speakers.json"
        speakers: dict[int, Speaker] = {}
        if speakers_path.exists():
            speakers = {int(k): v for k, v in json.loads(speakers_path.read_text()).items()}
        return Loaded(
            bait=bait,
            transcript=transcript,
            allow=allow,
            found=found,
            edits=edits,
            redactions=redact.apply_edits(found, edits, transcript.segments),
            flags=workspace.load(flags_path, list[Flag]) if flags_path.exists() else [],
            drafts=pipeline.load_drafts(bait_id),
            speakers=speakers,
        )

    def _draft(self, bait_id: str, clip_id: str) -> Draft:
        if not (PLAIN.fullmatch(bait_id) and PLAIN.fullmatch(clip_id)):
            raise NotFound("There is no clip with that id.")
        path = workspace.catch_dir(bait_id, clip_id) / "draft.json"
        if not path.exists():
            raise NotFound("There is no clip with that id.")
        return workspace.load(path, Draft)

    def _save(self, bait_id: str, draft: Draft) -> None:
        workspace.save(workspace.catch_dir(bait_id, draft.spec.id) / "draft.json", draft)

    def waveform(self, bait: Bait) -> list[float]:
        """The whole call's loudness, for the timeline. Worked out once and saved."""
        path = workspace.bait_dir(bait.id) / "waveform.json"
        if path.exists():
            return json.loads(path.read_text())
        try:
            samples = audio.decode(Path(bait.source_path), rate=4000)
        except (subprocess.CalledProcessError, audio.MissingTool, OSError):
            return []
        size = max(len(samples) // WAVEFORM_BUCKETS, 1)
        count = len(samples) // size
        if count == 0:
            return []
        peaks = np.abs(samples[: count * size]).reshape(count, size).max(axis=1)
        top = float(peaks.max()) or 1.0
        wave = [round(float(v), 3) for v in np.sqrt(peaks / top)]
        workspace.write_text(path, json.dumps(wave))
        return wave

    # --- What the page is told --------------------------------------------------

    def home(self) -> dict:
        with self.lock:
            return self._home()

    def _home(self) -> dict:
        cards = guide()
        baits = []
        for bait in self.baits():
            statuses = [d.status for d in pipeline.load_drafts(bait.id)]
            folder = workspace.bait_dir(bait.id)
            baits.append(
                {
                    "id": bait.id,
                    "title": bait.title,
                    "kind": bait.kind,
                    "credit": bait.credit,
                    "duration": bait.duration,
                    "created_at": bait.created_at.isoformat(),
                    "ready": (folder / "transcript.json").exists(),
                    "drafts": statuses.count("draft"),
                    "keepers": statuses.count("keeper"),
                    "throwbacks": statuses.count("throwback"),
                }
            )
        return {
            "version": __version__,
            "home": str(workspace.home()),
            "baits": baits,
            "guide": {
                "cards": len(cards),
                "drafts": sum(card.status != "reviewed" for card in cards.values()),
            },
        }

    def _card(self, tactic: Tactic) -> dict:
        return {
            "id": tactic.id,
            "name": tactic.name,
            "plain_label": tactic.plain_label,
            "description": tactic.description,
            "counter_move": tactic.counter_move,
            "source_title": tactic.source.title,
            "source_url": tactic.source.url,
            "status": tactic.status,
        }

    def _catch(
        self, bait: Bait, draft: Draft, cards: dict[str, Tactic], transcript: Transcript
    ) -> dict:
        key = (bait.id, draft.spec.id)
        clip = workspace.catch_dir(bait.id, draft.spec.id) / "clip.mp4"
        current = pipeline.is_current(bait.id, draft)
        job = self.jobs.state(*key)
        leak = leakcheck.saved(bait.id, draft.spec.id) if current else None
        sha = leakcheck.sha256(clip) if clip.exists() else ""
        gate = self._gates.get(key)
        if gate is not None and gate.clip_sha256 != sha:
            gate = None
        try:
            window = drafting.window_of(draft, transcript).model_dump()
        except drafting.WindowError:
            window = None
        kit = workspace.export_dir(bait.id, draft.spec.id)
        card = cards.get(draft.spec.tactic.id)
        if job["state"] in {"queued", "rendering", "checking", "failed"}:
            render = job
        elif current and leak is not None:
            render = {"state": "ready", "progress": 1.0, "error": ""}
        else:
            render = {"state": "waiting", "progress": 0.0, "error": ""}
        return {
            "id": draft.spec.id,
            "status": draft.status,
            "edited": draft.edited,
            "preset": draft.spec.preset,
            "tactic": self._card(card)
            if card
            else {"id": draft.spec.tactic.id, "name": draft.spec.tactic.name},
            "card_status": card.status if card else draft.card_status,
            "duration": draft.spec.duration,
            "call_time": draft.spec.call_time,
            "play_start": draft.play_start,
            "play_end": draft.play_end,
            "quote_start": draft.quote_start,
            "window": window,
            "beats": [beat.model_dump() for beat in draft.spec.beats],
            "spec": draft.spec.model_dump(mode="json"),
            "flag": {
                "id": draft.flag.id,
                "tactic": draft.flag.tactic,
                "why": draft.flag.why,
                "spotter": draft.flag.spotter,
                "teachability": draft.flag.teachability,
            },
            "redactions": [r.key for r in draft.redactions],
            "render": render,
            "clip": f"media/{bait.id}/{draft.spec.id}/clip.mp4?v={sha[:12]}"
            if clip.exists()
            else "",
            # The player sends this back with every position report, so credit
            # for playing only ever goes to the file that was actually loaded.
            "clip_sha256": sha,
            "leak": {
                "state": leak.state if leak else "pending",
                "dismissed_by": leak.dismissed_by if leak else "",
                "findings": [f.model_dump() for f in leak.findings] if leak else [],
            },
            "gate": {
                "watched": round(gate.watched, 1) if gate else 0.0,
                "complete": bool(gate and gate.complete),
            },
            "kit": str(kit) if draft.status == "keeper" and kit.exists() else "",
        }

    def detail(self, bait_id: str) -> dict:
        """Everything the page shows for one bait. Also starts any rendering that is owed."""
        with self.lock:
            loaded = self.load(bait_id)
            self._catch_up(loaded)
            cards = guide()
            bait, transcript = loaded.bait, loaded.transcript
            by_word = {
                (r.segment, i): r.key
                for r in loaded.redactions
                for i in range(r.first_word, r.last_word + 1)
            }
            checked = set(loaded.edits.checked)
            in_catches: dict[str, list[str]] = {}
            for item in loaded.drafts:
                for r in item.redactions:
                    in_catches.setdefault(r.key, []).append(item.spec.id)
            drafted = {item.flag.id: item.spec.id for item in loaded.drafts}
            by_id = {s.id: s for s in transcript.segments}
            return {
                "bait": {
                    "id": bait.id,
                    "title": bait.title,
                    "kind": bait.kind,
                    "credit": bait.credit,
                    "duration": bait.duration,
                    # Offered as the approver's name. The demo was "attested" by
                    # Baitreel itself, which is not a person who can approve a clip.
                    "attested_by": bait.rights.attested_by if bait.kind == "real" else "",
                    "source_name": bait.source_name,
                },
                "lines": [
                    {
                        "id": s.id,
                        "start": s.start,
                        "end": s.end,
                        "speaker": loaded.speakers.get(s.id, s.speaker),
                        "words": [
                            {
                                "text": w.text,
                                "start": w.start,
                                "end": w.end,
                                "redaction": by_word.get((s.id, i)),
                            }
                            for i, w in enumerate(s.words)
                        ],
                    }
                    for s in transcript.segments
                ],  # fmt: skip
                "redactions": [
                    {
                        "key": r.key,
                        "segment": r.segment,
                        "first_word": r.first_word,
                        "last_word": r.last_word,
                        "kind": r.kind,
                        "start": r.start,
                        "end": r.end,
                        "original": r.original,
                        "source": r.source,
                        "checked": r.key in checked,
                        "catches": in_catches.get(r.key, []),
                    }
                    for r in loaded.redactions
                ],
                "removed": [
                    {"key": r.key, "kind": r.kind, "start": r.start, "original": r.original}
                    for r in loaded.found
                    if r.key in set(loaded.edits.removed)
                ],
                "flags": [
                    {
                        "id": flag.id,
                        "tactic": flag.tactic,
                        "start": flag.start,
                        "end": flag.end,
                        "teachability": flag.teachability,
                        "why": flag.why,
                        "spotter": flag.spotter,
                        # Masked with the redactions in force now, not when it was spotted.
                        "quote": " ".join(
                            redact.masked_text(by_id[i], loaded.redactions)
                            for i in range(flag.first_segment, flag.last_segment + 1)
                            if i in by_id
                        ),
                        "catch": drafted.get(flag.id),
                    }
                    for flag in loaded.flags
                ],
                "catches": [self._catch(bait, item, cards, transcript) for item in loaded.drafts],
                "tactics": [self._card(card) for card in cards.values()],
                "kinds": list(REDACTION_KINDS),
                "limits": {"max_play": drafting.MAX_PLAY, "max_quote": drafting.MAX_QUOTE},
                "waveform": self.waveform(bait),
            }

    def catch(self, bait_id: str, clip_id: str) -> dict:
        with self.lock:
            loaded = self.load(bait_id)
            return self._catch(
                loaded.bait, self._draft(bait_id, clip_id), guide(), loaded.transcript
            )

    def progress(self, bait_id: str) -> dict:
        """A light summary of every clip's state, for the page to ask for often."""
        with self.lock:
            if (
                not PLAIN.fullmatch(bait_id)
                or not (workspace.bait_dir(bait_id) / "bait.json").exists()
            ):
                raise NotFound("There is no bait with that id.")
            out = []
            for item in pipeline.load_drafts(bait_id):
                state = self.jobs.state(bait_id, item.spec.id)
                current = pipeline.is_current(bait_id, item)
                leak = leakcheck.saved(bait_id, item.spec.id) if current else None
                if state["state"] == "idle":
                    ready = current and leak is not None
                    state = {"state": "ready" if ready else "waiting",
                             "progress": 1.0 if ready else 0.0, "error": ""}  # fmt: skip
                out.append(
                    {"id": item.spec.id, "status": item.status, "render": state,
                     "leak": leak.state if leak else "pending"}
                )  # fmt: skip
            return {"catches": out, "busy": self.jobs.busy()}

    def _catch_up(self, loaded: Loaded) -> None:
        """Queue every waiting clip that is not rendered, or not leak-checked, yet."""
        for item in loaded.drafts:
            if item.status != "draft":
                continue
            if self.jobs.failed(loaded.bait.id, item.spec.id):
                continue  # the page shows the error and offers to try again
            current = pipeline.is_current(loaded.bait.id, item)
            if not current or leakcheck.saved(loaded.bait.id, item.spec.id) is None:
                self.jobs.submit(loaded.bait.id, item.spec.id)

    # --- Editing a clip ---------------------------------------------------------

    def _replace(self, loaded: Loaded, old: Draft, new: Draft) -> None:
        """Save a rebuilt draft. Its old render is out of date and its play-through is void."""
        new.status = old.status
        new.stage = ""
        self._save(loaded.bait.id, new)
        self._gates.pop((loaded.bait.id, new.spec.id), None)
        if new.status == "draft":
            self.jobs.submit(loaded.bait.id, new.spec.id)

    def edit(
        self,
        bait_id: str,
        clip_id: str,
        window: Window | None = None,
        tactic: str | None = None,
        preset: Preset | None = None,
    ) -> dict:
        """Trim a clip, give it a different Field Guide card, or change its text size."""
        with self.lock:
            loaded = self.load(bait_id)
            old = self._draft(bait_id, clip_id)
            if old.status != "draft":
                raise Refused("Put this clip back in the queue before changing it.")
            cards = guide()
            card = cards.get(tactic or old.spec.tactic.id)
            if card is None:
                raise Refused("That tactic is not in the Field Guide.", 400)
            speakers = drafting.speakers_of(old, loaded.transcript)
            if speakers:  # tags are on for this clip: lines it grows into get theirs too
                speakers = {**loaded.speakers, **speakers}
            try:
                # The length limits are for a person's trims. A clip that keeps
                # its window (Baitreel's own may be very short) is not held to them.
                new = drafting.rebuild(
                    old, loaded.bait, loaded.transcript, loaded.redactions, card, window, speakers,
                    limits=window is not None, preset=preset,
                )  # fmt: skip
            except drafting.WindowError as error:
                raise Refused(str(error), 400) from error
            new.edited = True
            self._replace(loaded, old, new)
            return self._catch(loaded.bait, new, cards, loaded.transcript)

    def draft_from(
        self,
        bait_id: str,
        flag_id: str | None = None,
        window: Window | None = None,
        tactic: str | None = None,
    ) -> dict:
        """Draft a new clip: from a flag on the timeline, or from words a person picked."""
        with self.lock:
            loaded = self.load(bait_id)
            cards = guide()
            numbers = [int(d.spec.id.split("-")[0]) for d in loaded.drafts]
            number = max(numbers, default=0) + 1
            try:
                if flag_id is not None:
                    flag = next((f for f in loaded.flags if f.id == flag_id), None)
                    if flag is None:
                        raise NotFound("That flag is not on this call.")
                    existing = next((d for d in loaded.drafts if d.flag.id == flag.id), None)
                    if existing is not None:
                        return self._catch(loaded.bait, existing, cards, loaded.transcript)
                    avoid = frozenset(
                        line
                        for other in loaded.flags
                        if other.tactic != flag.tactic
                        for line in range(other.first_segment, other.last_segment + 1)
                    )
                    new = drafting.build(
                        loaded.bait, loaded.transcript, loaded.redactions, flag,
                        cards[flag.tactic], number, loaded.speakers, avoid,
                    )  # fmt: skip
                else:
                    card = cards.get(tactic or "")
                    if card is None or window is None:
                        raise Refused("Pick the words and a Field Guide tactic.", 400)
                    flag = self._own_flag(loaded, window, card, number)
                    new = drafting.assemble(
                        loaded.bait, loaded.transcript, loaded.redactions, flag, card,
                        f"{number:02d}-{card.id}", window, loaded.speakers,
                    )  # fmt: skip
            except drafting.WindowError as error:
                raise Refused(str(error), 400) from error
            new.edited = True  # made by hand: cutting the call again leaves it alone
            self._save(bait_id, new)
            self.jobs.submit(bait_id, new.spec.id)
            return self._catch(loaded.bait, new, cards, loaded.transcript)

    def _own_flag(self, loaded: Loaded, window: Window, card: Tactic, number: int) -> Flag:
        """A flag for a moment the person found themselves."""
        by_id = {s.id: s for s in loaded.transcript.segments}
        first = by_id.get(window.quote.segment)
        last = by_id.get(window.last.segment)
        if first is None or last is None:
            raise drafting.WindowError("That word is not in the transcript.")
        quote = " ".join(
            redact.masked_text(by_id[i], loaded.redactions)
            for i in range(first.id, last.id + 1)
            if i in by_id
        )
        return Flag(
            id=f"{card.id}@person-{number}",
            tactic=card.id,
            first_segment=first.id,
            last_segment=last.id,
            start=first.start,
            end=last.end,
            quote=quote,
            cues=cue_matches(card, quote)[:3],
            why="Marked by a person.",
            teachability=3,
            spotter="person",
        )

    # --- The Redaction Room -----------------------------------------------------

    def redact(
        self,
        bait_id: str,
        add: list[dict] | None = None,
        remove: list[str] | None = None,
        restore: list[str] | None = None,
        check: list[str] | None = None,
        uncheck: list[str] | None = None,
    ) -> dict:
        """Change the redactions for a whole call, then bring every clip up to date.

        Returns which clips were rebuilt and which keepers were taken back.
        """
        with self.lock:
            loaded = self.load(bait_id)
            edits = loaded.edits.model_copy(deep=True)
            by_id = {s.id: s for s in loaded.transcript.segments}
            in_force = {r.key: r for r in loaded.redactions}

            for key in remove or []:
                target = in_force.get(key)
                if target is None:
                    raise Refused("That redaction is no longer there.", 400)

                def touches(r: Redaction, target: Redaction = target) -> bool:
                    return (
                        r.segment == target.segment
                        and r.first_word <= target.last_word
                        and r.last_word >= target.first_word
                    )

                # A hand-made redaction is taken back. A rule's finding is overruled.
                edits.added = [r for r in edits.added if not touches(r)]
                edits.removed = sorted(
                    {*edits.removed, *(r.key for r in loaded.found if touches(r))}
                )
                edits.checked = [k for k in edits.checked if k != key]
            for key in restore or []:
                edits.removed = [k for k in edits.removed if k != key]
            for item in add or []:
                segment = by_id.get(item["segment"])
                if segment is None:
                    raise Refused("That line is not in the transcript.", 400)
                try:
                    new = redact.manual(
                        segment, item["first_word"], item["last_word"], item["kind"]
                    )
                except ValueError as error:
                    raise Refused(str(error), 400) from error
                edits.added = [r for r in edits.added if r.key != new.key] + [new]
            edits.checked = sorted(({*edits.checked, *(check or [])}) - set(uncheck or []))

            workspace.save(workspace.bait_dir(bait_id) / "redaction_edits.json", edits)
            redactions = redact.apply_edits(loaded.found, edits, loaded.transcript.segments)
            workspace.save(workspace.bait_dir(bait_id) / "redactions.json", redactions)

            cards = guide()
            rebuilt: list[str] = []
            taken_back: list[str] = []
            set_aside: list[str] = []
            for old in loaded.drafts:
                mine = drafting.in_window(old, redactions)
                if mine == old.redactions:
                    continue
                if old.status == "keeper":
                    if not drafting.covers_more(mine, old.redactions):
                        continue  # it only bleeps more than it needs to; leave the approved clip
                    # The exported clip plays a detail that should have been bleeped.
                    shutil.rmtree(workspace.export_dir(bait_id, old.spec.id), ignore_errors=True)
                    old.status = "draft"
                    taken_back.append(old.spec.id)
                card = cards.get(old.spec.tactic.id)
                new = None
                if card is not None:
                    try:
                        # No length limits here: a clip that grows a little to take
                        # in a whole redacted run must still be rebuilt.
                        new = drafting.rebuild(
                            old, loaded.bait, loaded.transcript, redactions, card, limits=False
                        )
                    except drafting.WindowError:
                        new = None
                if new is None:
                    # It cannot be rebuilt, so it must not stay as it is: the old
                    # picture and sound would play the detail. Out of the queue it goes.
                    old.status, old.stage = "throwback", ""
                    self._save(bait_id, old)
                    self._gates.pop((bait_id, old.spec.id), None)
                    set_aside.append(old.spec.id)
                    continue
                self._replace(loaded, old, new)
                rebuilt.append(old.spec.id)

            # Clips that were not rebuilt may still say the detail out loud, if the
            # speech model missed it there. Scan what each one was heard to say again.
            for item in pipeline.load_drafts(bait_id):
                if item.spec.id in rebuilt or item.status != "draft":
                    continue
                if not pipeline.is_current(bait_id, item):
                    continue
                if leakcheck.saved(bait_id, item.spec.id, redactions, loaded.allow) is None:
                    self.jobs.submit(bait_id, item.spec.id)
            return {"rebuilt": rebuilt, "taken_back": taken_back, "set_aside": set_aside}

    # --- Playing, keeping, throwing back ---------------------------------------

    def _sha(self, bait_id: str, clip_id: str) -> str:
        return leakcheck.sha256(workspace.catch_dir(bait_id, clip_id) / "clip.mp4")

    def _ready(self, bait_id: str, draft: Draft, loaded: Loaded | None = None):
        """The leak report for a clip that is rendered, checked and not being redone.

        Given the loaded bait, the report is also made to agree with the
        redactions in force now.
        """
        if draft.status != "draft":
            raise Refused("This clip is not waiting for a decision.")
        busy = self.jobs.state(bait_id, draft.spec.id)["state"] in {
            "queued",
            "rendering",
            "checking",
        }
        if busy or not pipeline.is_current(bait_id, draft):
            raise Refused("This clip is still being rendered.")
        if loaded is None:
            leak = leakcheck.saved(bait_id, draft.spec.id)
        else:
            leak = leakcheck.saved(bait_id, draft.spec.id, loaded.redactions, loaded.allow)
        if leak is None:
            raise Refused("This clip is still being checked for leaks.")
        return leak

    def played(
        self,
        bait_id: str,
        clip_id: str,
        clip_sha256: str,
        position: float,
        playing: bool,
        audible: bool,
        rate: float,
    ) -> dict:
        """The player reports where it is in the file it loaded.

        Returns how much of the clip counts as played. A report about any
        file but the one on disk now is refused: a tab still showing an
        older render must not earn credit for the new one.
        """
        with self.lock:
            draft = self._draft(bait_id, clip_id)
            leak = self._ready(bait_id, draft)
            if clip_sha256 != leak.clip_sha256:
                raise Refused("This clip has been rendered again since it was loaded. Reload it.")
            key = (bait_id, clip_id)
            gate = self._gates.get(key)
            if gate is None or gate.clip_sha256 != leak.clip_sha256:
                gate = self._gates[key] = PlayGate(leak.clip_sha256, draft.spec.duration)
            if playing:
                self._first_played.setdefault(key, time.monotonic())
            gate.report(position, playing=playing, audible=audible, rate=rate)
            return {"watched": round(gate.watched, 1), "complete": gate.complete,
                    "remaining": round(gate.remaining, 1)}  # fmt: skip

    def _seconds(self, key: tuple[str, str]) -> float:
        began = self._first_played.pop(key, None)
        return time.monotonic() - began if began is not None else 0.0

    def keep(self, bait_id: str, clip_id: str, approver: str) -> dict:
        """Approve a clip and write its publish kit. Refuses unless a person has played it through."""
        with self.lock:
            if not approver.strip():
                raise Refused("Approving a clip needs your name, for the approval record.", 400)
            loaded = self.load(bait_id)
            draft = self._draft(bait_id, clip_id)
            if drafting.in_window(draft, loaded.redactions) != draft.redactions:
                raise Refused(
                    "The call's redactions changed after this clip was built. "
                    "Throw it back and draft it again from its flag."
                )
            leak = self._ready(bait_id, draft, loaded)
            if not leak.clear:
                raise Refused(
                    "The leak check heard something in this clip. Fix the redaction, or listen "
                    "and say it is not a personal detail."
                )
            key = (bait_id, clip_id)
            gate = self._gates.get(key)
            if gate is None or gate.clip_sha256 != leak.clip_sha256 or not gate.complete:
                raise Refused("Play the clip all the way through, with sound, before keeping it.")
            card = guide().get(draft.spec.tactic.id)
            if card is None:
                raise Refused("This clip's tactic is no longer in the Field Guide.")
            try:
                kit = publish.publish(loaded.bait, draft, card, approver, leak, "web app")
            except publish.NotReady as error:
                raise Refused(str(error)) from error
            draft.status = "keeper"
            self._save(bait_id, draft)
            publish.log_decision(bait_id, clip_id, "keeper", self._seconds(key), "web app")
            return {"kit": str(kit)}

    def throw_back(self, bait_id: str, clip_id: str) -> None:
        with self.lock:
            draft = self._draft(bait_id, clip_id)
            if draft.status != "draft":
                raise Refused("This clip is not waiting for a decision.")
            draft.status = "throwback"
            self._save(bait_id, draft)
            key = (bait_id, clip_id)
            publish.log_decision(bait_id, clip_id, "throwback", self._seconds(key), "web app")

    def reopen(self, bait_id: str, clip_id: str) -> None:
        """Put a thrown-back clip, or a keeper, back in the queue. A keeper's kit is removed."""
        with self.lock:
            draft = self._draft(bait_id, clip_id)
            if draft.status == "draft":
                return
            loaded = self.load(bait_id)
            if drafting.in_window(draft, loaded.redactions) != draft.redactions:
                # It was set aside because it could not be rebuilt with a new redaction.
                card = guide().get(draft.spec.tactic.id)
                try:
                    if card is None:
                        raise drafting.WindowError("no card")
                    rebuilt = drafting.rebuild(
                        draft, loaded.bait, loaded.transcript, loaded.redactions, card,
                        limits=False,
                    )  # fmt: skip
                except drafting.WindowError as error:
                    raise Refused(
                        "This clip cannot be rebuilt with the call's redactions as they are "
                        "now. Draft a new clip from its flag on the timeline instead."
                    ) from error
                rebuilt.status = draft.status
                draft = rebuilt
            if draft.status == "keeper":
                shutil.rmtree(workspace.export_dir(bait_id, clip_id), ignore_errors=True)
            draft.status = "draft"
            self._save(bait_id, draft)
            self._gates.pop((bait_id, clip_id), None)
            current = pipeline.is_current(bait_id, draft)
            if not current or leakcheck.saved(bait_id, clip_id) is None:
                self.jobs.submit(bait_id, clip_id)

    def dismiss_leak(self, bait_id: str, clip_id: str, person: str) -> None:
        """A named person says what the leak check heard is not a personal detail."""
        with self.lock:
            draft = self._draft(bait_id, clip_id)
            leak = self._ready(bait_id, draft, self.load(bait_id))
            gate = self._gates.get((bait_id, clip_id))
            if gate is None or gate.clip_sha256 != leak.clip_sha256 or gate.watched <= 0:
                raise Refused("Play the clip and listen for what the check heard first.")
            try:
                leakcheck.dismiss(bait_id, clip_id, person)
            except ValueError as error:
                raise Refused(str(error), 400) from error

    def reveal(self, bait_id: str, clip_id: str) -> None:
        """Show a keeper's publish kit in the file manager."""
        draft = self._draft(bait_id, clip_id)
        kit = workspace.export_dir(bait_id, draft.spec.id)
        if draft.status != "keeper" or not kit.is_dir():
            raise NotFound("That clip has no publish kit.")
        _open_folder(kit)

    def retry(self, bait_id: str, clip_id: str) -> None:
        """Try again to render and check a clip whose last attempt failed."""
        with self.lock:
            if self._draft(bait_id, clip_id).status == "draft":
                self.jobs.submit(bait_id, clip_id)
