"""The render queue: one worker that renders clips and leak-checks them, one at a time.

Rendering drives a headless browser and the leak check runs a speech model.
Both are heavy, so they never overlap: a single worker thread takes one clip
at a time, renders it if its picture is out of date, then listens to the
result. The page asks for progress and shows it.

The worker never approves anything. It only makes the file a person will play.
"""

from __future__ import annotations

import contextlib
import queue
import threading
from pathlib import Path

from .. import pipeline, render, workspace
from ..models import Bait, Draft

IDLE = {"state": "idle", "progress": 0.0, "error": ""}


class Jobs:
    def __init__(self, lock: threading.RLock):
        self._lock = lock  # shared with the Room: guards the draft files
        self._queue: queue.Queue[tuple[str, str] | None] = queue.Queue()
        self._states: dict[tuple[str, str], dict] = {}
        self._again: set[tuple[str, str]] = set()  # asked for again while being worked on
        self._stopping = threading.Event()
        self._thread: threading.Thread | None = None
        self._renderer: render.Renderer | None = None

    def submit(self, bait_id: str, clip_id: str) -> None:
        """Ask for a clip to be brought up to date. Asking twice is harmless."""
        key = (bait_id, clip_id)
        with self._lock:
            state = self._states.get(key, IDLE)["state"]
            if state == "queued":
                return  # it has not started, so it will pick up the latest draft
            if state in {"rendering", "checking"}:
                self._again.add(key)  # go round again when this pass is done
                return
            self._states[key] = {"state": "queued", "progress": 0.0, "error": ""}
            if self._thread is None or not self._thread.is_alive():
                self._thread = threading.Thread(
                    target=self._run, name="baitreel-render", daemon=True
                )
                self._thread.start()
        self._queue.put(key)

    def state(self, bait_id: str, clip_id: str) -> dict:
        return dict(self._states.get((bait_id, clip_id), IDLE))

    def failed(self, bait_id: str, clip_id: str) -> bool:
        return self._states.get((bait_id, clip_id), IDLE)["state"] == "failed"

    def busy(self) -> bool:
        return any(s["state"] in {"queued", "rendering", "checking"} for s in self._states.values())

    def close(self) -> None:
        """Stop after the clip being worked on. Clips still waiting are picked up next time."""
        self._stopping.set()
        if self._thread is not None:
            self._queue.put(None)
            self._thread.join(timeout=120)
            self._thread = None

    # --- The worker thread ------------------------------------------------------

    def _run(self) -> None:
        try:
            while (key := self._queue.get()) is not None and not self._stopping.is_set():
                try:
                    while True:
                        self._again.discard(key)
                        self._work(*key)
                        with self._lock:
                            if key not in self._again:
                                self._states[key] = dict(IDLE)
                                break
                except Exception as error:  # show it on the page instead of dying quietly
                    self._again.discard(key)
                    self._states[key] = {"state": "failed", "progress": 0.0, "error": str(error)}
                    self._drop_renderer()  # the browser may be what broke: start a new one
        finally:
            self._drop_renderer()

    def _drop_renderer(self) -> None:
        if self._renderer is not None:
            with contextlib.suppress(Exception):  # it may already be gone
                self._renderer.__exit__(None, None, None)
            self._renderer = None

    def _set(self, key: tuple[str, str], state: str, progress: float = 0.0) -> None:
        self._states[key] = {"state": state, "progress": round(progress, 3), "error": ""}

    def _work(self, bait_id: str, clip_id: str) -> None:
        key = (bait_id, clip_id)
        catch = workspace.catch_dir(bait_id, clip_id)
        path = catch / "draft.json"
        bait = workspace.load(workspace.bait_dir(bait_id) / "bait.json", Bait)
        for _attempt in range(5):
            with self._lock:
                if not path.exists():
                    return  # the clip was removed while it waited
                draft = workspace.load(path, Draft)
            if draft.status != "draft":
                return
            if pipeline.is_current(bait_id, draft):
                break
            self._set(key, "rendering")
            if self._renderer is None:
                self._renderer = render.Renderer().__enter__()
            render.render_draft(
                self._renderer, Path(bait.source_path), draft, catch,
                lambda p: self._set(key, "rendering", p),
            )  # fmt: skip
            with self._lock:
                latest = workspace.load(path, Draft)
                if _same_clip(latest, draft):
                    latest.spec.envelope = draft.spec.envelope
                    latest.stage = draft.stage
                    workspace.save(path, latest)
                    break
                # It was edited while it rendered. Go round again with the new draft.
        else:
            raise RuntimeError("The clip kept changing while it rendered. Try again.")
        self._set(key, "checking")
        pipeline.leak_for(bait_id, clip_id)


def _same_clip(a: Draft, b: Draft) -> bool:
    """Do two drafts describe the same picture and sound?"""
    return (
        a.spec.model_copy(update={"envelope": []}) == b.spec.model_copy(update={"envelope": []})
        and a.redactions == b.redactions
        and a.play_start == b.play_start
        and a.quote_start == b.quote_start
    )
