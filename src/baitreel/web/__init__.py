"""The Cutting Room: review, edit and approve clips in a web page on this computer.

``baitreel open`` starts this server and opens the page. The page is a thin
view; the rules live in ``room.py``.

The server is for one person at one computer:

- It listens only on 127.0.0.1.
- Every address starts with a random token, made fresh each time the app
  starts, and the Host header must be this server's own. Another website
  open in the same browser cannot read the call or press Keep.
- Requests that change anything must be JSON and, if the browser says where
  they come from, must come from this page.

The page shows the transcript with its personal details visible, because a
person cannot check a redaction they cannot see. Nothing is sent anywhere
else: the page loads no outside scripts, fonts or images.
"""

from __future__ import annotations

import secrets
import socket
from pathlib import Path
from typing import Literal

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .. import leakcheck, workspace
from ..labeling import playable_audio
from ..models import Bait, Preset, RedactionKind, Window
from .room import NotFound, Refused, Room

STATIC = Path(__file__).parent / "static"
STAGE = Path(__file__).parent.parent / "stage"
NO_STORE = {"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"}


class LocalOnly:
    """Answers only this app's own page: right Host, right token, and JSON for changes."""

    def __init__(self, app, token: str, hosts: set[str]):
        self.app, self.token, self.hosts = app, token, hosts

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            return await self.app(scope, receive, send)
        if scope["type"] != "http":
            # The app has no use for anything else, and it would skip the checks below.
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 1008})
            return None
        headers = {k.decode("latin-1"): v.decode("latin-1") for k, v in scope["headers"]}
        prefix = f"/{self.token}/"
        path = scope["path"]
        if headers.get("host", "") not in self.hosts or not path.startswith(prefix):
            return await PlainTextResponse("Not found", 404, headers=NO_STORE)(scope, receive, send)
        if scope["method"] not in {"GET", "HEAD"}:
            origin = headers.get("origin")
            if origin is not None and origin.split("://", 1)[-1] not in self.hosts:
                return await PlainTextResponse("Forbidden", 403)(scope, receive, send)
            if not headers.get("content-type", "").startswith("application/json"):
                return await PlainTextResponse("Expected JSON", 415)(scope, receive, send)
        # The app is mounted under the token: the path keeps its prefix and
        # root_path names it, which is how ASGI apps are told where they live.
        inner = dict(scope)
        inner["root_path"] = scope.get("root_path", "") + prefix[:-1]
        return await self.app(inner, receive, send)


# --- What the page may send -------------------------------------------------------


class Edit(BaseModel):
    window: Window | None = None
    tactic: str | None = None
    preset: Preset | None = None


class NewCatch(BaseModel):
    flag: str | None = None
    window: Window | None = None
    tactic: str | None = None


class Position(BaseModel):
    clip: str = Field(min_length=64, max_length=64)  # the SHA-256 of the file the player loaded
    position: float = Field(ge=0)
    playing: bool
    audible: bool
    rate: float = 1.0


class Person(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class MaybePerson(BaseModel):
    name: str = Field(default="", max_length=120)


class NewRedaction(BaseModel):
    segment: int
    first_word: int
    last_word: int
    kind: RedactionKind


class RedactionChanges(BaseModel):
    add: list[NewRedaction] = Field(default_factory=list, max_length=200)
    remove: list[str] = Field(default_factory=list, max_length=200)
    restore: list[str] = Field(default_factory=list, max_length=200)
    check: list[str] = Field(default_factory=list, max_length=2000)
    uncheck: list[str] = Field(default_factory=list, max_length=2000)


def create_app(room: Room, on_quit=None) -> FastAPI:
    """The app itself, without the token and Host checks (see ``LocalOnly``)."""
    app = FastAPI(title="Baitreel", docs_url=None, redoc_url=None, openapi_url=None)

    @app.exception_handler(Refused)
    async def refused(_request, error: Refused):
        return JSONResponse({"error": str(error)}, error.status, headers=NO_STORE)

    @app.middleware("http")
    async def no_store(request, call_next):
        response = await call_next(request)
        if "/fonts/" not in request.url.path:  # the fonts never change and hold nothing private
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.get("/")
    def page():
        return FileResponse(STATIC / "index.html", media_type="text/html")

    @app.get("/api/home")
    def home():
        return room.home()

    @app.get("/api/baits/{bait_id}")
    def bait(bait_id: str):
        return room.detail(bait_id)

    @app.get("/api/baits/{bait_id}/progress")
    def progress(bait_id: str):
        return room.progress(bait_id)

    @app.get("/api/baits/{bait_id}/catches/{clip_id}")
    def catch(bait_id: str, clip_id: str):
        return room.catch(bait_id, clip_id)

    @app.post("/api/baits/{bait_id}/catches")
    def new_catch(bait_id: str, body: NewCatch):
        return room.draft_from(bait_id, body.flag, body.window, body.tactic)

    @app.put("/api/baits/{bait_id}/catches/{clip_id}")
    def edit(bait_id: str, clip_id: str, body: Edit):
        return room.edit(bait_id, clip_id, body.window, body.tactic, body.preset)

    @app.put("/api/baits/{bait_id}/redactions")
    def redactions(bait_id: str, body: RedactionChanges):
        return room.redact(
            bait_id,
            add=[item.model_dump() for item in body.add],
            remove=body.remove,
            restore=body.restore,
            check=body.check,
            uncheck=body.uncheck,
        )

    @app.post("/api/baits/{bait_id}/catches/{clip_id}/played")
    def played(bait_id: str, clip_id: str, body: Position):
        return room.played(
            bait_id, clip_id, body.clip, body.position, body.playing, body.audible, body.rate
        )

    @app.post("/api/baits/{bait_id}/catches/{clip_id}/keep")
    def keep(bait_id: str, clip_id: str, body: Person):
        return room.keep(bait_id, clip_id, body.name)

    @app.post("/api/baits/{bait_id}/catches/{clip_id}/{action}")
    def act(
        bait_id: str,
        clip_id: str,
        action: Literal["throwback", "reopen", "not-personal", "reveal", "retry"],
        body: MaybePerson,
    ):
        if action == "throwback":
            room.throw_back(bait_id, clip_id)
        elif action == "reopen":
            room.reopen(bait_id, clip_id)
        elif action == "not-personal":
            room.dismiss_leak(bait_id, clip_id, body.name)
        elif action == "retry":
            room.retry(bait_id, clip_id)
        else:
            room.reveal(bait_id, clip_id)
        return {"ok": True}

    @app.post("/api/quit")
    def quit_app():
        if on_quit is not None:
            on_quit()
        return {"ok": True}

    @app.get("/media/{bait_id}/{clip_id}/clip.mp4")
    def clip(bait_id: str, clip_id: str, v: str = ""):
        path = _inside(workspace.catch_dir(bait_id, clip_id) / "clip.mp4", "baits")
        # The address names one render. An address for an older render gets
        # nothing, so a page cannot quietly play a different file than it shows.
        if not v or not leakcheck.sha256(path).startswith(v):
            raise NotFound("That render of the clip is gone. Reload the clip.")
        return FileResponse(path, media_type="video/mp4", headers=NO_STORE)

    @app.get("/media/{bait_id}/recording")
    def recording(bait_id: str):
        record = _inside(workspace.bait_dir(bait_id) / "bait.json", "baits")
        path, kind = playable_audio(workspace.load(record, Bait))
        if not path.is_file():
            raise NotFound("The recording is no longer where it was.")
        return FileResponse(path, media_type=kind, headers=NO_STORE)

    app.mount("/fonts", StaticFiles(directory=STAGE / "fonts"), name="fonts")
    app.mount("/stage", StaticFiles(directory=STAGE), name="stage")
    app.mount("/", StaticFiles(directory=STATIC), name="static")
    return app


def _inside(path: Path, area: str) -> Path:
    """Refuse any address that points outside Baitreel's own working folder."""
    root = (workspace.home() / area).resolve()
    resolved = path.resolve()
    if root not in resolved.parents or not resolved.is_file():
        raise NotFound("There is nothing at that address.")
    return resolved


class Server:
    """The Cutting Room, listening on this computer only."""

    def __init__(self, port: int = 0):
        import uvicorn

        self.token = secrets.token_urlsafe(16)
        self._socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._socket.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._socket.bind(("127.0.0.1", port))
        self.port = self._socket.getsockname()[1]
        self.room = Room()
        hosts = {f"127.0.0.1:{self.port}", f"localhost:{self.port}"}
        app = LocalOnly(create_app(self.room, on_quit=self.stop), self.token, hosts)
        config = uvicorn.Config(app, log_level="warning", access_log=False, lifespan="off")
        self._server = uvicorn.Server(config)

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.port}/{self.token}/"

    def serve(self) -> None:
        """Serve until the person quits from the page or presses Ctrl+C."""
        try:
            self._server.run(sockets=[self._socket])
        finally:
            self.room.close()

    def stop(self) -> None:
        self._server.should_exit = True
