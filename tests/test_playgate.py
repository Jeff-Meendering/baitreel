"""The play-through gate: Keep unlocks only after the whole clip has been played."""

from baitreel.playgate import PlayGate


class Clock:
    def __init__(self):
        self.now = 100.0

    def __call__(self) -> float:
        return self.now


def play(gate: PlayGate, clock: Clock, start: float, end: float, audible: bool = True) -> None:
    """Report once a second while playing from ``start`` to ``end`` in real time."""
    position = start
    gate.report(position, playing=True, audible=audible)
    while position < end:
        step = min(1.0, end - position)
        clock.now += step
        position += step
        gate.report(position, playing=True, audible=audible)


def gate_for(seconds: float = 30.0) -> tuple[PlayGate, Clock]:
    clock = Clock()
    return PlayGate("sha", seconds, clock=clock), clock


def test_playing_the_whole_clip_unlocks():
    gate, clock = gate_for()
    play(gate, clock, 0.0, 15.0)
    assert not gate.complete and 14.0 < gate.watched <= 15.0
    play(gate, clock, 15.0, 30.0)
    assert gate.complete and gate.remaining == 0


def test_dragging_the_playhead_to_the_end_does_not_unlock():
    gate, clock = gate_for()
    gate.report(0.0, playing=True, audible=True)
    clock.now += 1
    gate.report(29.5, playing=True, audible=True)
    clock.now += 1
    gate.report(30.0, playing=True, audible=True)
    assert gate.watched == 0 and not gate.complete


def test_skipping_ahead_leaves_a_gap_that_still_has_to_be_played():
    gate, clock = gate_for()
    play(gate, clock, 0.0, 10.0)
    play(gate, clock, 20.0, 30.0)  # jumped over 10 to 20
    assert gate.watched <= 10.0 and not gate.complete
    play(gate, clock, 8.0, 30.0)  # went back and played through
    assert gate.complete


def test_playing_a_part_again_is_fine():
    gate, clock = gate_for()
    play(gate, clock, 0.0, 12.0)
    play(gate, clock, 3.0, 30.0)
    assert gate.complete


def test_muted_or_sped_up_playing_does_not_count():
    gate, clock = gate_for()
    play(gate, clock, 0.0, 30.0, audible=False)
    assert gate.watched == 0
    gate, clock = gate_for()
    position = 0.0
    gate.report(position, playing=True, audible=True, rate=2.0)
    for _ in range(15):
        clock.now += 1
        position += 2
        gate.report(position, playing=True, audible=True, rate=2.0)
    assert gate.watched == 0


def test_progress_never_runs_ahead_of_real_time():
    gate, clock = gate_for()
    position = 0.0
    gate.report(position, playing=True, audible=True)
    # A player that claims 1.7 seconds of clip for every second that passes.
    for _ in range(18):
        clock.now += 1
        position += 1.7
        gate.report(position, playing=True, audible=True)
    assert position > 30 and not gate.complete
    assert gate.watched <= 18 + 0.75


def test_a_long_silence_between_reports_starts_a_new_stretch():
    gate, clock = gate_for()
    play(gate, clock, 0.0, 5.0)
    clock.now += 60  # the tab was asleep
    gate.report(29.0, playing=True, audible=True)
    assert gate.watched <= 5.0


def test_pausing_and_resuming_keeps_what_was_played():
    gate, clock = gate_for()
    play(gate, clock, 0.0, 10.0)
    gate.report(10.0, playing=False, audible=True)
    clock.now += 120
    play(gate, clock, 10.0, 30.0)
    assert gate.complete


def test_reports_fired_in_a_burst_after_a_wait_earn_almost_nothing():
    gate, clock = gate_for()
    gate.report(0.0, playing=False, audible=True)
    clock.now += 40  # sit paused for longer than the clip
    position = 0.0
    for _ in range(40):
        clock.now += 0.01
        position += 0.75
        gate.report(position, playing=True, audible=True)
    assert not gate.complete and gate.watched < 2.0


def test_nudging_the_playhead_between_short_plays_does_not_add_up():
    gate, clock = gate_for()
    position = 0.0
    for _ in range(40):
        gate.report(position, playing=True, audible=True)
        clock.now += 0.05
        position += 0.05
        gate.report(position, playing=True, audible=True)
        gate.report(position, playing=False, audible=True)  # pause
        clock.now += 1.0
        position += 0.74  # drag a little further along
    assert not gate.complete
    assert gate.watched <= gate.played + 0.75 and gate.played < 3.0


def test_a_clip_takes_as_long_to_play_as_it_is():
    gate, clock = gate_for()
    began = clock.now
    position = 0.0
    gate.report(position, playing=False, audible=True)
    clock.now += 30  # an earlier pause buys nothing
    gate.report(position, playing=True, audible=True)
    resumed = clock.now
    while not gate.complete and clock.now - resumed < 60:
        clock.now += 1
        position = min(position + 1.75, 30.0)  # nudging forward while it plays
        gate.report(position, playing=True, audible=True)
    assert clock.now - resumed >= 30 - 0.6 - 0.75 or not gate.complete
    assert began < resumed


def test_a_clip_with_no_length_is_never_complete():
    gate, _ = gate_for(0.0)
    assert not gate.complete


def test_a_pause_report_closes_the_stretch_that_was_playing():
    gate, clock = gate_for()
    gate.report(0.0, playing=True, audible=True)
    clock.now += 3
    gate.report(3.0, playing=False, audible=True)  # "paused at 3 s" is the first news since 0
    assert gate.watched == 3.0
    clock.now += 50
    gate.report(3.0, playing=True, audible=True)
    clock.now += 2
    gate.report(5.0, playing=True, audible=False)  # "muted at 5 s": what came before was heard
    assert gate.watched == 5.0
    clock.now += 2
    gate.report(7.0, playing=True, audible=True)  # two seconds on mute
    assert gate.watched == 5.0
