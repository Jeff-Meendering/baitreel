"""The arithmetic behind ``baitreel eval``. No files, no models: easy to test and to check by hand.

**Flags** are scored per tactic. A spotted flag is *correct* when a reference
flag of the same tactic overlaps it in time. A reference flag is *found* when
any spotted flag of the same tactic overlaps it. Two flags overlap when they
share ``MIN_OVERLAP`` seconds, or the whole of the shorter one if it is
briefer than that.

    precision = correct spotted flags / spotted flags
    recall    = found reference flags / reference flags
    F1        = the harmonic mean of the two

Counting both sides separately means a moment the tool splits across two
lines is not punished twice, and one long tool flag cannot claim credit for
a different tactic nearby.

**Agreement** is Cohen's kappa over transcript lines. Each line gets one
label from each side: the tactic whose flag covers most of it, or "none".
When a line carries more than one tactic, the two sides agree on it if they
share one. Kappa corrects the raw agreement for the agreement expected by
chance.

**Redaction** is scored against hand-marked personal details. A detail is
*covered* when bleeps cover at least ``COVERED`` of it, *partly covered*
when they touch it, and *missed* otherwise. Redaction recall counts only
covered details: half a phone number is still a phone number. A detail with
no length (one word the speech model gave no duration) is covered when a
bleep plays at that instant.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field

NONE = "none"
MIN_OVERLAP = 0.1  # seconds two flags must share to count as the same moment
COVERED = 0.8  # share of a personal detail the bleeps must cover


@dataclass(frozen=True)
class Span:
    """A tactic (or a personal detail) between two times in the call, in seconds."""

    label: str
    start: float
    end: float

    @property
    def length(self) -> float:
        return max(self.end - self.start, 0.0)


def overlap(a: Span, b: Span) -> float:
    return max(0.0, min(a.end, b.end) - max(a.start, b.start))


def _ratio(top: int, bottom: int) -> float | None:
    return top / bottom if bottom else None


@dataclass
class Tally:
    """Counts for one tactic (or all of them). Add tallies to pool calls together."""

    spotted: int = 0
    correct: int = 0
    reference: int = 0
    found: int = 0

    def __add__(self, other: Tally) -> Tally:
        return Tally(
            self.spotted + other.spotted,
            self.correct + other.correct,
            self.reference + other.reference,
            self.found + other.found,
        )

    @property
    def precision(self) -> float | None:
        return _ratio(self.correct, self.spotted)

    @property
    def recall(self) -> float | None:
        return _ratio(self.found, self.reference)

    @property
    def f1(self) -> float | None:
        """None only when there was nothing to spot and nothing was spotted.

        A tactic the spotter never found, or only raised false alarms for,
        scores 0: the worst result must not read as "no data".
        """
        if not self.spotted and not self.reference:
            return None
        p, r = self.precision or 0.0, self.recall or 0.0
        return 0.0 if p + r == 0 else 2 * p * r / (p + r)


@dataclass
class FlagScore:
    by_tactic: dict[str, Tally]
    false_alarms: list[Span] = field(default_factory=list)  # spotted, matching nothing
    misses: list[Span] = field(default_factory=list)  # reference flags nobody found

    @property
    def overall(self) -> Tally:
        return sum(self.by_tactic.values(), Tally())


def same_moment(a: Span, b: Span) -> bool:
    """Do two spans mark the same moment in the call?

    They must share ``MIN_OVERLAP`` seconds. A span shorter than that (one
    quick word, or a point in time) only has to sit inside the other.
    """
    needed = min(MIN_OVERLAP, a.length, b.length)
    if needed == 0:
        return a.start <= b.end and b.start <= a.end
    return overlap(a, b) >= needed - 1e-9


def _matches(span: Span, others: Iterable[Span]) -> bool:
    return any(o.label == span.label and same_moment(span, o) for o in others)


def score_flags(spotted: Sequence[Span], reference: Sequence[Span]) -> FlagScore:
    tactics = sorted({s.label for s in spotted} | {s.label for s in reference})
    result = FlagScore({t: Tally() for t in tactics})
    for span in spotted:
        tally = result.by_tactic[span.label]
        tally.spotted += 1
        if _matches(span, reference):
            tally.correct += 1
        else:
            result.false_alarms.append(span)
    for span in reference:
        tally = result.by_tactic[span.label]
        tally.reference += 1
        if _matches(span, spotted):
            tally.found += 1
        else:
            result.misses.append(span)
    return result


# --- Agreement ----------------------------------------------------------------


def line_tactics(
    spans: Sequence[Span], lines: Sequence[tuple[float, float]]
) -> list[dict[str, float]]:
    """For each transcript line, the tactics covering it and the seconds each shares with it.

    A flag covers a line when they share at least half of the shorter of the
    two, so a short label inside a long line still counts, and a long label
    only brushing a line's edge does not.
    """
    found: list[dict[str, float]] = []
    for start, end in lines:
        line = Span(NONE, start, end)
        here: dict[str, float] = {}
        for span in spans:
            shared = overlap(line, span)
            if shared > 0 and shared >= 0.5 * min(line.length, span.length):
                here[span.label] = max(here.get(span.label, 0.0), shared)
        found.append(here)
    return found


def _most(tactics: dict[str, float]) -> str:
    """The tactic covering most of a line; the alphabetically first on a tie."""
    return min(tactics, key=lambda t: (-tactics[t], t)) if tactics else NONE


def line_labels(spans: Sequence[Span], lines: Sequence[tuple[float, float]]) -> list[str]:
    """One label per transcript line: the tactic covering most of it, or "none"."""
    return [_most(tactics) for tactics in line_tactics(spans, lines)]


def paired_line_labels(
    a: Sequence[Span], b: Sequence[Span], lines: Sequence[tuple[float, float]]
) -> tuple[list[str], list[str]]:
    """One label per line for each of two sides, ready for ``cohens_kappa``.

    Kappa needs one label per line, but a line can carry two tactics. If the
    two sides share a tactic on a line they agree on it, so both get that
    label. Otherwise each side keeps the tactic covering most of the line.
    Without this, two sides that both heard the same two tactics in one line
    could be counted as disagreeing, depending only on how the names sort.
    """
    left: list[str] = []
    right: list[str] = []
    for mine, theirs in zip(line_tactics(a, lines), line_tactics(b, lines), strict=True):
        shared = {t: mine[t] + theirs[t] for t in mine if t in theirs}
        if shared:
            label = _most(shared)
            left.append(label)
            right.append(label)
        else:
            left.append(_most(mine))
            right.append(_most(theirs))
    return left, right


def observed_agreement(a: Sequence[str], b: Sequence[str]) -> float | None:
    if len(a) != len(b):
        raise ValueError("both sides must label the same lines")
    return _ratio(sum(x == y for x, y in zip(a, b, strict=True)), len(a))


def cohens_kappa(a: Sequence[str], b: Sequence[str]) -> float | None:
    """Cohen's kappa for two raters labeling the same items. None when it is undefined."""
    observed = observed_agreement(a, b)
    if observed is None:
        return None
    n = len(a)
    count_a, count_b = Counter(a), Counter(b)
    expected = sum(count_a[k] * count_b[k] for k in count_a) / (n * n)
    if expected >= 1.0:
        return None  # both sides used one label for everything: nothing to correct for
    return (observed - expected) / (1.0 - expected)


# --- Redaction ----------------------------------------------------------------


def coverage(detail: Span, bleeps: Sequence[Span]) -> float:
    """The share of a personal detail that the bleeps cover, from 0 to 1."""
    if detail.length == 0:
        # One word with no duration: covered if a bleep plays at that instant.
        return 1.0 if any(b.start <= detail.start <= b.end for b in bleeps) else 0.0
    pieces = sorted(
        (max(b.start, detail.start), min(b.end, detail.end)) for b in bleeps if overlap(b, detail)
    )
    covered, reach = 0.0, detail.start
    for start, end in pieces:
        start = max(start, reach)
        if end > start:
            covered += end - start
            reach = end
    return min(covered / detail.length, 1.0)


def outcome(share: float) -> str:
    if share >= COVERED:
        return "covered"
    return "partly" if share > 0 else "missed"


@dataclass
class RedactionTally:
    marked: int = 0
    covered: int = 0
    partly: int = 0
    missed: int = 0

    def __add__(self, other: RedactionTally) -> RedactionTally:
        return RedactionTally(
            self.marked + other.marked,
            self.covered + other.covered,
            self.partly + other.partly,
            self.missed + other.missed,
        )

    def add(self, result: str) -> None:
        self.marked += 1
        setattr(self, result, getattr(self, result) + 1)

    @property
    def recall(self) -> float | None:
        return _ratio(self.covered, self.marked)


def unmarked_bleeps(bleeps: Sequence[Span], details: Sequence[Span]) -> int:
    """Bleeps that touch no hand-marked detail. Baitreel errs this way on purpose."""
    return sum(1 for b in bleeps if not any(overlap(b, d) > 0 for d in details))
