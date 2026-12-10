"""`baitreel eval` from labels to report, on a small made-up call."""

from datetime import UTC, datetime

from baitreel import evaluate, labels, report, workspace
from baitreel.labels import DetailMark, TacticLabel
from tests.conftest import make_transcript

LINES = (
    "Hello this is Officer Daniel Hart from the fraud department.",  # 0: the badge
    "Oh hello dear, let me turn down the radio.",  # 1
    "Do not tell anyone about this call, not even your family.",  # 2: the hush
    "My grandson Tobias lives nearby.",  # 3: a name the tool may miss
    "Go and buy four gift cards and read me the numbers on the back.",  # 4: gift cards
    "Call me back on 4 1 5 5 5 5 0 1 4 2.",  # 5: a number
)


def _setup(home, bait, finished=True):
    bait = bait.model_copy(update={"kind": "real"})
    folder = workspace.bait_dir(bait.id)
    workspace.save(folder / "bait.json", bait)
    transcript = make_transcript(*LINES)
    workspace.save(folder / "transcript.json", transcript)
    seg = transcript.segments
    mine = labels.open_labels(bait.id, "Sam Tester", transcript)
    mine.finished = finished
    mine.flags = [
        TacticLabel(tactic="the-badge", start=seg[0].start, end=seg[0].end),
        TacticLabel(tactic="the-hush", start=seg[2].start, end=seg[2].end),
        TacticLabel(tactic="the-gift-card-detour", start=seg[4].start, end=seg[4].end),
    ]
    words = {w.text.strip(".,"): w for s in seg for w in s.words}
    mine.details = [
        DetailMark(start=words["Daniel"].start, end=words["Hart"].end, kind="name"),
        DetailMark(start=words["Tobias"].start, end=words["Tobias"].end, kind="name"),
        DetailMark(start=seg[5].words[3].start, end=seg[5].words[-1].end, kind="number"),
    ]
    labels.save(mine)
    return bait, transcript


def test_unfinished_labels_are_not_scored(home, bait):
    bait, _ = _setup(home, bait, finished=False)
    reason = evaluate.gather(bait, models=[])
    assert isinstance(reason, str) and "finished" in reason


def test_scores_the_keyword_spotter_and_redaction(home, bait):
    bait, _ = _setup(home, bait)
    call = evaluate.gather(bait, models=[])
    assert not isinstance(call, str)
    result = evaluate.evaluate([call])

    (keywords,) = result.systems
    assert keywords.name == "keywords" and keywords.kind == "tool"
    assert keywords.overall.reference == 3
    assert keywords.overall.recall == 1.0  # the keyword cues cover all three scripted lines
    assert keywords.kappa is not None

    red = result.redaction.overall
    assert red.marked == 3
    assert red.covered + red.partly + red.missed == 3
    assert result.calls[0].reference == "Labeler A"  # people are not named in the report
    assert result.calls[0].blind


def test_the_report_never_contains_personal_details(home, bait):
    bait, _ = _setup(home, bait)
    call = evaluate.gather(bait, models=[])
    result = evaluate.evaluate([call])
    # Force a disagreement that quotes the line with the name and the number.
    result.examples.append(
        evaluate.Example(
            system=result.systems[0].key, call=1, at=0.0, tactic="the-badge", kind="missed",
            quote=evaluate._masked_quote(call, evaluate.Span("x", 0.0, 999.0),
                                         call.reference.details),
        )
    )  # fmt: skip
    path = report.write(result, home / "eval")
    page = path.read_text()
    for secret in ("Daniel", "Hart", "Tobias", "4 1 5", "Sam Tester", bait.title):
        assert secret not in page, secret
    assert (home / "eval" / "charts" / "spotters.svg").exists()
    assert (home / "eval" / "charts" / "redaction.svg").exists()
    assert "Labeler A" in page


def test_runs_are_reused_until_the_lines_change(home, bait):
    bait, _ = _setup(home, bait)
    first = evaluate.gather(bait, models=[]).runs
    again = evaluate.gather(bait, models=[]).runs
    assert [r.id for r in first] == [r.id for r in again]
    assert first[0].created_at == again[0].created_at


def test_a_second_labeler_is_scored_as_the_human_ceiling(home, bait):
    bait, transcript = _setup(home, bait)
    other = labels.open_labels(bait.id, "Alex", transcript)
    other.created_at = datetime.now(UTC)
    other.finished = True
    other.flags = [TacticLabel(tactic="the-hush", start=transcript.segments[2].start,
                               end=transcript.segments[2].end)]  # fmt: skip
    labels.save(other)
    result = evaluate.evaluate([evaluate.gather(bait, models=[])])
    human = next(s for s in result.systems if s.kind == "human")
    assert (human.overall.precision, human.overall.recall) == (1.0, 1 / 3)
    assert result.systems[0].kind == "human"  # people are listed first


def test_details_marked_by_someone_who_never_finished_are_still_masked(home, bait):
    bait, transcript = _setup(home, bait)
    radio = next(w for s in transcript.segments for w in s.words if w.text.startswith("radio"))
    other = labels.open_labels(bait.id, "Alex", transcript)  # stops without pressing Finish
    other.details = [DetailMark(start=radio.start, end=radio.end, kind="other")]
    labels.save(other)
    call = evaluate.gather(bait, models=[])
    assert not call.others  # unfinished labels are not scored...
    result = evaluate.evaluate([call])
    quote = evaluate._masked_quote(call, evaluate.Span("x", 0.0, 999.0), call.marks)
    assert "radio" not in quote  # ...but what they marked is never shown
    assert "radio" not in result.model_dump_json()


def test_a_marked_word_with_no_duration_is_masked(home, bait):
    bait, transcript = _setup(home, bait)
    call = evaluate.gather(bait, models=[])
    tobias = next(w for s in call.transcript.segments for w in s.words if w.text == "Tobias")
    tobias.end = tobias.start  # the speech model sometimes gives a word no length
    mark = DetailMark(start=tobias.start, end=tobias.start, kind="name")
    quote = evaluate._masked_quote(call, evaluate.Span("x", 0.0, 999.0), [mark])
    assert "Tobias" not in quote


def test_standalone_charts_use_plain_colors_and_other_files_are_left_alone(home, bait):
    bait, _ = _setup(home, bait)
    result = evaluate.evaluate([evaluate.gather(bait, models=[])])
    charts = home / "eval" / "charts"
    charts.mkdir(parents=True)
    (charts / "my-own-figure.svg").write_text("<svg/>")
    path = report.write(result, home / "eval")
    assert (charts / "my-own-figure.svg").exists()
    assert "var(" not in (charts / "spotters.svg").read_text()
    assert "var(--s1" in path.read_text()  # the page still switches colors for dark mode


def test_details_bleeped_by_hand_in_the_redaction_room_are_masked_in_quotes(home, bait):
    from baitreel.models import RedactionEdits
    from baitreel.redact import manual

    bait, transcript = _setup(home, bait)
    line = transcript.segments[1]  # "Oh hello dear, let me turn down the radio."
    edits = RedactionEdits(added=[manual(line, 7, 7, "address")])
    workspace.save(workspace.bait_dir(bait.id) / "redaction_edits.json", edits)
    call = evaluate.gather(bait, models=[])
    quote = evaluate._masked_quote(call, evaluate.Span("x", 0.0, 999.0), call.marks)
    assert "radio" not in quote


def test_a_spotter_never_reads_a_word_a_person_bleeped_by_hand(home, bait):
    from baitreel.models import RedactionEdits
    from baitreel.redact import manual

    bait, transcript = _setup(home, bait)
    line = transcript.segments[2]  # "Do not tell anyone about this call, not even your family."
    edits = RedactionEdits(added=[manual(line, 10, 10, "name")])  # "family."
    workspace.save(workspace.bait_dir(bait.id) / "redaction_edits.json", edits)
    call = evaluate.gather(bait, models=[])
    saved = "".join(p.read_text() for p in (workspace.bait_dir(bait.id) / "runs").glob("*.json"))
    assert "family" not in saved and "[name]" in saved
    # Scoring still measures the rules alone: the hand-made redaction is not the tool's work.
    assert all(r.source == "rule" for r in call.redactions)


def test_usefulness_counts_what_people_kept_and_how_long_it_took(home, bait):
    from baitreel import publish

    bait, _ = _setup(home, bait)
    call = evaluate.gather(bait, models=[])
    nothing = evaluate.evaluate([call])
    assert nothing.usefulness.decided == 0 and nothing.usefulness.kept_share is None
    assert "Nobody has kept or thrown back" in report.build(nothing)[0]

    publish.log_decision(bait.id, "01-the-badge", "throwback", 20.0, "web app")
    publish.log_decision(bait.id, "01-the-badge", "keeper", 40.0, "web app")  # reopened, then kept
    publish.log_decision(bait.id, "02-the-hush", "throwback", 60.0, "terminal")
    # Nothing counts until the clips on disk agree with the log.
    assert evaluate.evaluate([call]).usefulness.decided == 0
    _clip(bait, "01-the-badge", "keeper")
    _clip(bait, "02-the-hush", "throwback")
    use = evaluate.evaluate([call]).usefulness
    assert (use.decided, use.kept, use.thrown_back) == (2, 1, 1)
    assert use.kept_share == 0.5 and use.median_seconds == 40.0
    assert use.review_minutes == 2.0  # every decision's time counts, changed or not
    assert use.review_minutes_per_hour == 60.0  # two minutes of review for a two-minute call
    page = report.build(evaluate.evaluate([call]))[0]
    assert "Drafts kept" in page and "50%" in page

    # A keeper taken back (by a new redaction, say) is no longer a kept draft.
    _clip(bait, "01-the-badge", "draft")
    after = evaluate.evaluate([call]).usefulness
    assert (after.decided, after.kept, after.thrown_back) == (1, 0, 1)
    assert after.review_minutes == 2.0  # the time was still spent


def _clip(bait, clip_id: str, status: str) -> None:
    """Leave a clip on disk in a given state, as the review would."""
    from baitreel import draft
    from baitreel.fieldguide import guide
    from baitreel.models import Flag

    transcript = make_transcript(*LINES)
    line = transcript.segments[2]
    flag = Flag(id=f"x@{clip_id}", tactic="the-hush", first_segment=2, last_segment=2,
                start=line.start, end=line.end, quote="", spotter="test")  # fmt: skip
    item = draft.build(bait, transcript, [], flag, guide()["the-hush"], 1)
    item.spec.id, item.status = clip_id, status
    workspace.save(workspace.catch_dir(bait.id, clip_id) / "draft.json", item)
