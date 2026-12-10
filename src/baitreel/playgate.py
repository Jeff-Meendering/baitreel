"""The play-through gate: Keep unlocks only after the whole clip has been played.

Redaction depends on a speech model hearing names correctly, so a person
listening to the finished clip is the last safeguard. The web app's player
reports its position about once a second, and this gate decides whether
that adds up to having played the clip through:

- Progress counts only while the clip plays at normal speed with the sound
  on. Dragging the playhead to the end does not count.
- The clip can never count as played further than the time actually spent
  playing it. Thirty seconds of clip take thirty seconds, however the
  playhead is moved about.
- Playing a part again is fine. Skipping ahead is not: the gate remembers
  how far the clip has been played without a gap.
- The gate belongs to one rendered file. If the clip is rendered again, it
  must be played again.

The gate lives in memory in the running app. It is not saved, cannot be set
from the command line, and has no switch that opens it.
"""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass

SLACK = 0.75  # seconds of timing jitter forgiven, once, over the whole play-through
TAIL = 0.6  # players often stop a little short of the reported duration
LONGEST_GAP = 5.0  # a report that arrives later than this starts a new stretch


@dataclass
class PlayGate:
    """Tracks one person playing one rendered clip."""

    clip_sha256: str
    duration: float
    clock: Callable[[], float] = time.monotonic
    watched: float = 0.0  # the clip has been played, without a gap, from 0 to here
    played: float = 0.0  # seconds really spent playing, by the clock
    _position: float | None = None
    _at: float | None = None

    def report(self, position: float, *, playing: bool, audible: bool, rate: float = 1.0) -> None:
        """The player says where it is. Call about once a second."""
        now = self.clock()
        counts = playing and audible and abs(rate - 1.0) < 0.01
        # The stretch that just ended is judged by how it was being played, so a
        # report that says "paused here" or "muted here" still closes it properly.
        if self._position is not None and self._at is not None:
            elapsed = now - self._at
            moved = position - self._position
            # A steady step: the playhead moved forward about as far as time did.
            steady = 0 < moved <= elapsed + SLACK and elapsed <= LONGEST_GAP
            if steady:
                self.played += elapsed
                # The stretch just played extends what has been watched only if
                # it starts inside it, and never beyond the time really played.
                if self._position <= self.watched + SLACK:
                    reach = min(self._position + min(moved, elapsed), self.duration)
                    self.watched = max(self.watched, min(reach, self.played + SLACK))
        self._position = position if counts else None
        self._at = now if counts else None

    @property
    def complete(self) -> bool:
        return self.duration > 0 and self.watched >= self.duration - TAIL

    @property
    def remaining(self) -> float:
        return max(self.duration - TAIL - self.watched, 0.0)
