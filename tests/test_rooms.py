# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""The rooms of the local boards server: the door, two people on one board, and the board file.

The people here are ``loro-sync``'s Python clients on a server listening on a
port of its own. They edit a board the way ``@datalayer/boards`` does (the
schema at the top of ``datalayer_boards/model.py``): the server only reads it.
"""

from __future__ import annotations

import asyncio
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any, Awaitable, Callable

import pytest
import uvicorn
from fastapi.testclient import TestClient
from loro import LoroDoc
from loro_sync.client import RoomClient, RoomRefused

from datalayer_boards import BoardStore, board_of, create_app, load_board, seed_board
from datalayer_boards.model import BOARD_KIND, BOARD_TREE, board_root
from datalayer_boards.storage import StoreBusy, directory_lock, lock_path
from datalayer_boards.rooms import IDENTITY_COLORS, SYNC_PREFIX, BoardRoomStore, local_identity

ROOT = Path(__file__).resolve().parents[1]
SPEC = load_board((ROOT / "fixtures" / "valid" / "launch.board").read_bytes())
ADA = {"id": "ada", "name": "Ada", "color": "#8250df"}
BOB = {"id": "bob", "name": "Bob", "color": "#1f6feb"}


def node(doc: LoroDoc, identifier: str) -> Any:
    tree = doc.get_tree(BOARD_TREE)
    for column in tree.children(board_root(doc)):
        if tree.get_meta(column).get("id").value == identifier:
            return column
        for card in tree.children(column):
            if tree.get_meta(card).get("id").value == identifier:
                return card
    raise KeyError(identifier)


def cards_in(doc: LoroDoc, column: str) -> list[str]:
    return [card["id"] for card in board_of(doc)["cards"] if card["column"] == column]


class Running:
    """The boards server, listening on a port of its own for as long as the block lasts."""

    def __init__(self, directory: Path, state: Path | None = None) -> None:
        self.app = create_app(with_ui=False, boards_dir=directory, state_dir=state, user_name="Ada")
        self.server = uvicorn.Server(uvicorn.Config(self.app, host="127.0.0.1", port=0, log_level="warning"))
        self.thread = threading.Thread(target=self.server.run, daemon=True)

    def __enter__(self) -> "Running":
        self.thread.start()
        deadline = time.monotonic() + 10
        while not self.server.started:
            assert time.monotonic() < deadline, "the server did not start"
            time.sleep(0.02)
        port = self.server.servers[0].sockets[0].getsockname()[1]
        self.rooms = f"ws://127.0.0.1:{port}{SYNC_PREFIX}/ws"
        self.token = self.app.state.board_rooms.token
        return self

    def __exit__(self, *exc: Any) -> None:
        # Stopping saves every room: the application's lifespan ends.
        self.server.should_exit = True
        self.thread.join(15)
        assert not self.thread.is_alive(), "the server did not stop"

    def client(self, user: dict[str, str], token: str | None = None) -> RoomClient:
        return RoomClient(self.rooms, BOARD_KIND, "team/launch", token=token or self.token, user=user, reconnect=False)


async def until(condition: Callable[[], Any], what: str, timeout: float = 10.0) -> None:
    deadline = time.monotonic() + timeout
    while not condition():
        assert time.monotonic() < deadline, f"never: {what}"
        await asyncio.sleep(0.02)


def run(scenario: Callable[[], Awaitable[None]]) -> None:
    asyncio.run(scenario())


def test_the_door_answers_what_the_cloud_answers(tmp_path: Path) -> None:
    BoardStore(tmp_path).put("team", "launch", SPEC)
    api = TestClient(create_app(with_ui=False, boards_dir=tmp_path, user_name="Ada"))
    door = api.get(f"{SYNC_PREFIX}/board/team/launch")
    assert door.status_code == 200
    assert door.json() == {
        "endpoint": f"{SYNC_PREFIX}/ws",
        "kind": "board",
        "token": api.app.state.board_rooms.token,
        "access": "update",
    }
    assert api.get(f"{SYNC_PREFIX}/board/team/nothing").status_code == 404
    assert api.get(f"{SYNC_PREFIX}/board/../etc/passwd").status_code in (400, 404)
    said = api.get("/config").json()["collaboration"]
    assert said["door"] == SYNC_PREFIX and said["identity"]["name"] == "Ada"


def test_who_the_person_is(monkeypatch: pytest.MonkeyPatch) -> None:
    ada = local_identity("Ada")
    assert ada["id"] == "local:Ada" and ada["name"] == "Ada" and ada["color"] in IDENTITY_COLORS
    assert local_identity("Ada") == ada
    monkeypatch.setenv("DATALAYER_BOARDS_USER", "Grace")
    assert local_identity()["name"] == "Grace"


def test_two_people_edit_one_board_and_the_file_follows(tmp_path: Path) -> None:
    boards = BoardStore(tmp_path)
    boards.put("team", "launch", SPEC)

    async def scenario() -> None:
        with Running(tmp_path) as server:
            ada = server.client(ADA)
            await ada.connect(timeout=10)
            await ada.wait_synced(timeout=10)
            # The server seeds nothing: the first person in does.
            assert board_of(ada.doc) is None
            seed_board(ada.doc, SPEC)

            bob = server.client(BOB)
            await bob.connect(timeout=10)
            await bob.wait_synced(timeout=10)
            await until(lambda: board_of(bob.doc) == SPEC, "the board arrived")

            # A move across columns: one operation.
            before = bob.doc.len_ops
            bob.doc.get_tree(BOARD_TREE).mov_to(node(bob.doc, "card-sync"), 0, node(bob.doc, "review"))
            bob.commit()
            assert bob.doc.len_ops - before == 1
            await until(lambda: cards_in(ada.doc, "review") == ["card-sync", "card-docs"], "the move crossed")

            # A comment: one element appended.
            comments = ada.doc.get_tree(BOARD_TREE).get_meta(node(ada.doc, "card-docs")).get("comments").container
            comments.push({"id": "m-9", "author": "Ada", "at": "2026-03-03T08:00:00Z", "text": "Read it."})
            ada.commit()
            await until(
                lambda: next(c for c in board_of(bob.doc)["cards"] if c["id"] == "card-docs").get("comments"),
                "the comment crossed",
            )

            # Presence: the card each is on, told to the other.
            ada.set_presence({"card": "card-docs"})
            await until(lambda: len(bob.peers()) == 1, "presence crossed")
            (seen,) = bob.peers().values()
            assert seen["user"] == ADA and seen["kind"] == "board" and seen["selection"] == {"card": "card-docs"}

            # The board file follows the room, written by the server.
            await until(lambda: boards.get("team/launch").spec == board_of(ada.doc), "the file followed")
            await ada.close()
            await bob.close()

        after = boards.get("team/launch").spec
        assert [card["id"] for card in after["cards"] if card["column"] == "review"] == ["card-sync", "card-docs"]
        assert (tmp_path / ".rooms" / "board" / "team" / "launch.loro").is_file()
        assert [record.id for record in boards.list()] == ["team/launch"]

        # A server started again holds the room: nobody seeds it twice.
        with Running(tmp_path) as server:
            again = server.client(ADA)
            await again.connect(timeout=10)
            await again.wait_synced(timeout=10)
            assert board_of(again.doc) == after
            await again.close()

        # The file changed while nobody had the board open: the file wins, the room starts empty.
        changed = {**after, "board": {"title": "Rewritten"}}
        boards.put("team", "launch", changed)
        with Running(tmp_path) as server:
            fresh = server.client(ADA)
            await fresh.connect(timeout=10)
            await fresh.wait_synced(timeout=10)
            assert board_of(fresh.doc) is None
            await fresh.close()
        assert boards.get("team/launch").spec == changed

    run(scenario)


def test_a_state_directory_leaves_the_folder_with_its_board_files_only(tmp_path: Path) -> None:
    folder, state = tmp_path / "boards", tmp_path / "state"
    boards = BoardStore(folder, state)
    boards.put("team", "launch", SPEC)

    async def scenario() -> None:
        with Running(folder, state) as server:
            ada = server.client(ADA)
            await ada.connect(timeout=10)
            await ada.wait_synced(timeout=10)
            seed_board(ada.doc, SPEC)
            comments = ada.doc.get_tree(BOARD_TREE).get_meta(node(ada.doc, "card-docs")).get("comments").container
            comments.push({"id": "m-9", "author": "Ada", "at": "2026-03-03T08:00:00Z", "text": "Read it."})
            ada.commit()
            await until(lambda: boards.get("team/launch").spec == board_of(ada.doc), "the file followed")
            await ada.close()

    run(scenario)
    assert any(card.get("comments") for card in boards.get("team/launch").spec["cards"])
    # A replacement is backed up, in the state directory too.
    boards.put("team", "launch", SPEC)
    # The folder holds the board, and nothing the store or the rooms keep.
    assert sorted(path.relative_to(folder).as_posix() for path in folder.rglob("*")) == ["team", "team/launch.board"]
    assert (state / ".rooms" / "board" / "team" / "launch.loro").is_file()
    # The lock is in neither: one place of the person's own, for every process on the folder.
    assert lock_path(folder).is_file() and folder not in lock_path(folder).parents
    assert not (state / ".boards.lock").exists()
    assert lock_path(folder) == lock_path(tmp_path / "state" / ".." / "boards")
    assert boards.backups("team/launch") and all(state in backup.parents for backup in boards.backups("team/launch"))


def test_a_process_given_a_state_directory_and_one_given_none_wait_for_each_other(tmp_path: Path) -> None:
    folder, state = tmp_path / "boards", tmp_path / "state"
    folder.mkdir()
    holder = subprocess.Popen(
        [
            sys.executable,
            "-c",
            "import sys, time; from datalayer_boards.storage import BoardStore\n"
            "with BoardStore(sys.argv[1], sys.argv[2]).locked():\n    print('held', flush=True); time.sleep(5)",
            str(folder),
            str(state),
        ],
        stdout=subprocess.PIPE,
        text=True,
        env={**os.environ, "PYTHONPATH": str(Path(__file__).resolve().parents[1])},
    )
    try:
        assert holder.stdout is not None and holder.stdout.readline().strip() == "held"
        started = time.monotonic()
        with pytest.raises(StoreBusy):
            # The same folder, reached by another path and with no state directory.
            with directory_lock(tmp_path / "state" / ".." / "boards", timeout=0.3):
                pass
        assert time.monotonic() - started < 2
    finally:
        holder.kill()
        holder.wait()
    # Nothing was written in the folder for the lock.
    assert list(folder.iterdir()) == []


def test_the_state_directory_is_named_by_the_environment(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    assert BoardStore(tmp_path).state_directory == tmp_path
    monkeypatch.setenv("DATALAYER_BOARDS_STATE_DIR", str(tmp_path / "state"))
    assert BoardStore(tmp_path).state_directory == tmp_path / "state"
    assert BoardStore(tmp_path, tmp_path / "other").state_directory == tmp_path / "other"


def test_a_room_is_a_boards_and_asks_for_the_servers_token(tmp_path: Path) -> None:
    BoardStore(tmp_path).put("team", "launch", SPEC)

    async def scenario() -> None:
        with Running(tmp_path) as server:
            with pytest.raises(RoomRefused):
                await server.client(ADA, token="not-the-token").connect(timeout=10)
            nowhere = RoomClient(server.rooms, BOARD_KIND, "team/nothing", token=server.token, reconnect=False)
            with pytest.raises(RoomRefused):
                await nowhere.connect(timeout=10)

    run(scenario)


def test_the_store_keeps_the_snapshot_and_the_file_together(tmp_path: Path) -> None:
    boards = BoardStore(tmp_path)
    boards.put("team", "launch", SPEC)
    store = BoardRoomStore(boards)
    gone: list[str] = []
    store.on_gone = gone.append

    async def scenario() -> None:
        assert await store.load_snapshot(BOARD_KIND, "team/launch") is None
        assert await store.load_canonical(BOARD_KIND, "team/launch") is None
        await store.save_snapshot(BOARD_KIND, "team/launch", b"snapshot")
        assert await store.load_snapshot(BOARD_KIND, "team/launch") == b"snapshot"

        edited = {**SPEC, "board": {"title": "Edited"}}
        await store.save_canonical(BOARD_KIND, "team/launch", edited)
        assert boards.get("team/launch").spec == edited
        assert await store.load_snapshot(BOARD_KIND, "team/launch") == b"snapshot"

        # A room nobody seeded has no board to write.
        await store.save_canonical(BOARD_KIND, "team/launch", None)
        assert boards.get("team/launch").spec == edited

        # The file written by something else: kept aside when the room replaces it.
        boards.put("team", "launch", {**SPEC, "board": {"title": "Outside"}})
        assert await store.load_snapshot(BOARD_KIND, "team/launch") is None
        before = len(boards.backups("team/launch"))
        await store.save_canonical(BOARD_KIND, "team/launch", edited)
        assert boards.get("team/launch").spec == edited
        assert len(boards.backups("team/launch")) == before + 1
        assert "Outside" in boards.backups("team/launch")[-1].read_text(encoding="utf-8")

        # A deleted board is not brought back, and the room is told.
        boards.delete("team/launch")
        await store.save_canonical(BOARD_KIND, "team/launch", edited)
        assert gone == ["team/launch"]
        assert boards.list() == []

        with pytest.raises(ValueError):
            await store.save_snapshot(BOARD_KIND, "../escape", b"x")

    run(scenario)
