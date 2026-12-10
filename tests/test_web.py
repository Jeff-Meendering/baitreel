"""The Cutting Room's server: it answers only its own page, and the page cannot bend the rules."""

import pytest
from starlette.testclient import TestClient

from baitreel import workspace
from baitreel.web import STATIC, LocalOnly, create_app

TOKEN = "a-token-made-fresh-each-start"


@pytest.fixture
def page(room):
    quits = []
    app = LocalOnly(create_app(room, on_quit=lambda: quits.append(True)), TOKEN, {"testserver"})
    client = TestClient(app, base_url=f"http://testserver/{TOKEN}/")
    client.room, client.quits = room, quits
    return client


def test_only_the_page_with_the_token_and_the_right_host_is_answered(page):
    assert page.get("api/home").status_code == 200
    assert page.get("http://testserver/api/home").status_code == 404
    assert page.get("http://testserver/wrong-token/api/home").status_code == 404
    # A website that points its own name at 127.0.0.1 still sends its own Host header.
    assert page.get("api/home", headers={"Host": "evil.example"}).status_code == 404


def test_changes_must_be_json_from_this_page(page):
    # A plain form post, which any website can make a browser send.
    form = page.post("api/quit", content=b"x=1", headers={"Content-Type": "text/plain"})
    assert form.status_code == 415
    foreign = page.post("api/quit", json={}, headers={"Origin": "https://evil.example"})
    assert foreign.status_code == 403
    assert page.quits == []
    own = page.post("api/quit", json={}, headers={"Origin": "http://testserver"})
    assert own.status_code == 200 and page.quits == [True]


def test_the_page_and_its_fonts_are_served_and_nothing_is_cached(page):
    index = page.get("")
    assert index.status_code == 200 and index.headers["content-type"].startswith("text/html")
    assert index.headers["cache-control"] == "no-store"
    assert page.get("fonts/Anton-Regular.ttf").status_code == 200
    assert page.get("stage/index.html").status_code == 200
    assert (STATIC / "index.html").exists()


def test_the_page_loads_nothing_from_anywhere_else():
    for name in ("index.html", "app.js", "app.css"):
        path = STATIC / name
        if not path.exists():
            continue
        text = path.read_text(encoding="utf-8")
        for needle in ("http://", "https://", "//cdn", "@import url("):
            # The only web addresses allowed are text shown to the person, never loaded.
            for line in text.splitlines():
                if needle in line:
                    assert not any(
                        loader in line for loader in ("src=", "href=", "fetch(", "import(", "url(")
                    ), f"{name} loads something from outside: {line.strip()[:120]}"


def test_media_addresses_cannot_leave_the_working_folder(page):
    catch = page.get(f"api/baits/{page.room.bait_id}/catches/{page.room.clip_id}").json()
    clip = page.get(catch["clip"])
    assert clip.status_code == 200 and clip.content.startswith(b"a stand-in")
    part = page.get(catch["clip"], headers={"Range": "bytes=2-9"})
    assert part.status_code == 206 and part.content == clip.content[2:10]
    # The address names one render. Without it, or with an older one, there is nothing.
    bare = catch["clip"].split("?")[0]
    assert page.get(bare).status_code == 404
    assert page.get(bare + "?v=000000000000").status_code == 404
    for sneaky in ("media/..%2F..%2Fsecrets/x/clip.mp4", "media/%2e%2e/%2e%2e/clip.mp4"):
        assert page.get(sneaky + "?v=0").status_code == 404
    outside = workspace.home().parent / "elsewhere" / "x"
    outside.mkdir(parents=True)
    (outside / "clip.mp4").write_bytes(b"not ours")
    assert page.get("media/..%2F..%2Felsewhere/x/clip.mp4?v=0").status_code == 404


def test_ids_that_are_not_plain_names_never_reach_the_file_system(page, monkeypatch):
    opened = []
    monkeypatch.setattr("baitreel.web.room._open_folder", opened.append)
    for address in (
        "api/baits/%2e%2e/catches/%2e%2e/reveal",
        f"api/baits/{page.room.bait_id}/catches/%2e%2e/reveal",
        "api/baits/%2e%2e/catches/x/throwback",
    ):
        assert page.post(address, json={}).status_code == 404
    assert page.get("api/baits/%2e%2e").status_code == 404
    assert page.get("api/baits/%2e%2e/progress").status_code == 404
    # Only a keeper has a kit to show.
    reveal = f"api/baits/{page.room.bait_id}/catches/{page.room.clip_id}/reveal"
    assert page.post(reveal, json={}).status_code == 404
    assert opened == []


def test_keep_is_refused_over_the_wire_without_a_play_through(page):
    address = f"api/baits/{page.room.bait_id}/catches/{page.room.clip_id}"
    refused = page.post(f"{address}/keep", json={"name": "Jo Reviewer"})
    assert refused.status_code == 409 and "all the way through" in refused.json()["error"]
    # Claiming to be at the end is not playing the clip.
    report = {"clip": page.get(address).json()["clip_sha256"], "playing": True, "audible": True}
    page.post(f"{address}/played", json={**report, "position": 0})
    jumped = page.post(f"{address}/played", json={**report, "position": 500})
    assert jumped.json()["complete"] is False
    # A report must say which file was played, and it must be the one on disk.
    nameless = {"position": 1, "playing": True, "audible": True}
    assert page.post(f"{address}/played", json=nameless).status_code == 422
    stale = page.post(f"{address}/played", json={**report, "clip": "0" * 64, "position": 1})
    assert stale.status_code == 409 and "rendered again" in stale.json()["error"]
    assert page.post(f"{address}/keep", json={"name": "Jo Reviewer"}).status_code == 409
    assert page.post(f"{address}/keep", json={}).status_code == 422  # no name, no approval
    assert not workspace.export_dir(page.room.bait_id, page.room.clip_id).exists()
    # There is no other door: nothing in the API sets a clip's status to keeper.
    for attempt in (
        page.put(address, json={"status": "keeper"}),
        page.post(f"{address}/keeper", json={}),
        page.post(f"{address}/approve", json={"name": "Jo"}),
    ):
        assert attempt.status_code in {404, 405, 422} or attempt.json().get("status") == "draft"
    assert page.get(address).json()["status"] == "draft"


def test_edits_and_refusals_come_back_as_sentences(page):
    address = f"api/baits/{page.room.bait_id}/catches/{page.room.clip_id}"
    changed = page.put(address, json={"tactic": "the-scare"})
    assert changed.status_code == 200 and changed.json()["tactic"]["id"] == "the-scare"
    unknown = page.put(address, json={"tactic": "the-whisper"})
    assert unknown.status_code == 400 and "Field Guide" in unknown.json()["error"]
    missing = page.get(f"api/baits/{page.room.bait_id}/catches/99-nothing")
    assert missing.status_code == 404 and missing.json()["error"]
    bad_kind = page.put(
        f"api/baits/{page.room.bait_id}/redactions",
        json={"add": [{"segment": 0, "first_word": 0, "last_word": 0, "kind": "shoe size"}]},
    )
    assert bad_kind.status_code == 422
    progress = page.get(f"api/baits/{page.room.bait_id}/progress").json()
    assert [c["id"] for c in progress["catches"]] == [page.room.clip_id]


def test_throwing_back_and_reopening_over_the_wire(page):
    address = f"api/baits/{page.room.bait_id}/catches/{page.room.clip_id}"
    assert page.post(f"{address}/throwback", json={}).status_code == 200
    assert page.get(address).json()["status"] == "throwback"
    assert page.post(f"{address}/reopen", json={}).status_code == 200
    assert page.get(address).json()["status"] == "draft"
    assert page.post(f"{address}/explode", json={}).status_code == 422
