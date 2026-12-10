"""The leak check: listen to a finished clip again and look for personal details.

Redaction works from the transcript of the whole call. The leak check works
from the other end: it transcribes the rendered clip, the file that would be
published, and scans what it hears. This verifies the output, not the
intention.

It looks for two things:

- anything the redaction rules would redact if they met it fresh, and
- any word that was redacted somewhere else in the same call, such as a name
  that the speech model heard correctly once and missed the second time.

A clip with findings cannot be approved until a person either fixes the
redaction (the clip is rendered and checked again) or listens and says the
findings are not personal details. The check can miss things too: it hears
through the same speech model. The full listen is still the last safeguard.

What the check heard is saved next to the clip as ``leak.json``, so the clip
can be scanned again without listening again when the call's redactions
change. Like ``redactions.json`` it can hold personal details, so it stays
in the working folder and never goes into a publish kit.
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from datetime import UTC, datetime
from pathlib import Path

from . import redact, workspace
from .models import LeakFinding, LeakReport, Redaction, Transcript

NUMBER_WORDS = {
    "zero": "0", "oh": "0", "one": "1", "two": "2", "three": "3", "four": "4",
    "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9",
}  # fmt: skip
MIN_DIGITS = 4  # shorter runs of digits are too common to mean anything
MIN_LETTERS = 3


_hashes: dict[str, tuple[tuple[int, int], str]] = {}


def sha256(path: Path) -> str:
    """The file's SHA-256. Remembered until the file changes, since the web app asks often."""
    info = path.stat()
    stamp = (info.st_mtime_ns, info.st_size)
    cached = _hashes.get(str(path))
    if cached is not None and cached[0] == stamp:
        return cached[1]
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    _hashes[str(path)] = (stamp, digest.hexdigest())
    return digest.hexdigest()


def _fold(text: str) -> str:
    """Lowercase, with accents removed: "José" and "Jose" are the same word to a listener."""
    decomposed = unicodedata.normalize("NFKD", text.lower())
    return "".join(c for c in decomposed if not unicodedata.combining(c))


def _tokens(text: str) -> list[str]:
    """Lowercase words without accents, with number words and digit groups as single digits."""
    out: list[str] = []
    for word in re.findall(r"[^\W\d_]+|[0-9]", _fold(text)):
        out.append(NUMBER_WORDS.get(word, word))
    return out


def _is_digits(tokens: list[str]) -> bool:
    return all(t.isdigit() for t in tokens)


def known_details(redactions: list[Redaction], allow: list[str] | None = None) -> list[list[str]]:
    """What to listen for: each detail redacted anywhere in the call, as tokens.

    Names are searched for one word at a time, because a caller who gave a
    full name once often uses only the first name later. Numbers are
    searched for as the whole run of digits. Anything else is searched for
    as the whole phrase, unless every word of it is on the allow list.
    """
    allowed = {t for phrase in (allow or []) for t in _tokens(phrase)}
    wanted: list[list[str]] = []
    for redaction in redactions:
        tokens = _tokens(redaction.original)
        if not tokens:
            continue
        if _is_digits(tokens):
            if len(tokens) >= MIN_DIGITS:
                wanted.append(tokens)
        elif redaction.kind == "name":
            wanted += [[t] for t in tokens if len(t) >= MIN_LETTERS and t not in allowed]
        elif not all(t in allowed for t in tokens) and sum(len(t) for t in tokens) >= MIN_LETTERS:
            wanted.append(tokens)
    unique: list[list[str]] = []
    for item in wanted:
        if item not in unique:
            unique.append(item)
    return unique


def looking_for(bait_redactions: list[Redaction], allow: list[str] | None = None) -> str:
    """A fingerprint of what a scan looks for. It changes when the call's redactions do."""
    known = sorted(" ".join(item) for item in known_details(bait_redactions, allow))
    allowed = sorted({t for phrase in (allow or []) for t in _tokens(phrase)})
    return hashlib.sha256(json.dumps([known, allowed]).encode()).hexdigest()[:16]


def scan(
    heard: Transcript, bait_redactions: list[Redaction], allow: list[str] | None = None
) -> list[LeakFinding]:
    """Everything in a clip's own transcript that sounds like a personal detail."""
    findings: list[LeakFinding] = []
    words = [w for segment in heard.segments for w in segment.words]
    first_of = {}  # where each line's words start in ``words``
    count = 0
    for segment in heard.segments:
        first_of[segment.id] = count
        count += len(segment.words)

    # 1. What the redaction rules make of the clip, meeting it fresh.
    taken: set[int] = set()  # words already reported
    for found in redact.find_redactions(heard.segments, allow):
        start = first_of[found.segment]
        taken.update(range(start + found.first_word, start + found.last_word + 1))
        findings.append(
            LeakFinding(
                kind=found.kind, at=round(found.start, 1), heard=found.original,
                reason="sounds like a personal detail",
            )
        )  # fmt: skip

    # 2. Details redacted elsewhere in the call, heard here.
    stream: list[tuple[str, int]] = []  # (token, index of the word it came from)
    for index, word in enumerate(words):
        stream += [(token, index) for token in _tokens(word.text)]
    tokens = [token for token, _ in stream]
    for wanted in known_details(bait_redactions, allow):
        for i in range(len(tokens) - len(wanted) + 1):
            if tokens[i : i + len(wanted)] != wanted:
                continue
            first, last = stream[i][1], stream[i + len(wanted) - 1][1]
            if any(index in taken for index in range(first, last + 1)):
                continue  # these very words are already in a finding
            taken.update(range(first, last + 1))
            findings.append(
                LeakFinding(
                    kind="number" if _is_digits(wanted) else "name",
                    at=round(words[first].start, 1),
                    heard=" ".join(w.text for w in words[first : last + 1]),
                    reason="was redacted elsewhere in this call",
                )
            )

    # A clip plays its key line twice, so the same leak is usually heard twice.
    seen: set[tuple[str, str]] = set()
    unique: list[LeakFinding] = []
    for finding in sorted(findings, key=lambda f: f.at):
        key = (finding.kind, " ".join(_tokens(finding.heard)))
        if key not in seen:
            seen.add(key)
            unique.append(finding)
    return unique


def report_path(bait_id: str, clip_id: str) -> Path:
    return workspace.catch_dir(bait_id, clip_id) / "leak.json"


def saved(
    bait_id: str,
    clip_id: str,
    bait_redactions: list[Redaction] | None = None,
    allow: list[str] | None = None,
) -> LeakReport | None:
    """The leak report for the clip as it is on disk now, or None if it must be checked.

    Give the call's redactions and the report is also brought up to date
    with them: if they changed since the clip was scanned, what was heard is
    scanned again. New findings need a person again.
    """
    path = report_path(bait_id, clip_id)
    clip = workspace.catch_dir(bait_id, clip_id) / "clip.mp4"
    if not path.exists() or not clip.exists():
        return None
    report = workspace.load(path, LeakReport)
    if report.clip_sha256 != sha256(clip):
        return None
    if bait_redactions is None:
        return report
    wanted = looking_for(bait_redactions, allow)
    if report.looked_for == wanted:
        return report
    if report.heard is None:
        return None  # checked before transcripts were kept: listen again
    findings = scan(report.heard, bait_redactions, allow)
    if findings != report.findings:
        report.findings, report.dismissed_by = findings, ""
    report.looked_for = wanted
    workspace.save(path, report)
    return report


def check(
    bait_id: str,
    clip_id: str,
    bait_redactions: list[Redaction],
    allow: list[str] | None = None,
    speech_model: str | None = None,
) -> LeakReport:
    """Transcribe the rendered clip and scan it. An unchanged clip is not listened to twice."""
    from .transcribe import DEFAULT_MODEL, transcribe

    existing = saved(bait_id, clip_id, bait_redactions, allow)
    if existing is not None:
        return existing
    clip = workspace.catch_dir(bait_id, clip_id) / "clip.mp4"
    model = (speech_model or DEFAULT_MODEL).removeprefix("faster-whisper/")
    digest = sha256(clip)
    heard = transcribe(clip, model)
    report = LeakReport(
        clip_sha256=digest,
        speech_model=f"faster-whisper/{model}",
        checked_at=datetime.now(UTC),
        findings=scan(heard, bait_redactions, allow),
        heard=heard,
        looked_for=looking_for(bait_redactions, allow),
    )
    workspace.save(report_path(bait_id, clip_id), report)
    return report


def dismiss(bait_id: str, clip_id: str, person: str) -> LeakReport:
    """Record that a person listened and says the findings are not personal details."""
    if not person.strip():
        raise ValueError("Dismissing a leak check finding needs a named person.")
    report = saved(bait_id, clip_id)
    if report is None:
        raise ValueError("This clip has not been checked yet.")
    report.dismissed_by = person.strip()
    workspace.save(report_path(bait_id, clip_id), report)
    return report
