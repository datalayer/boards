# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""Boards edited with others: the rooms of the local boards server.

An open board is edited in a room of ``loro-sync``: one WebSocket per person
and per board, a Loro document the server relays and keeps. The addresses are
the cloud's, so the interface takes one path whichever server it talks to:

- the door, ``GET /api/spacer/v1/sync/board/{id}``, answers where the room is
  and with which token: ``{endpoint, kind, token, access}``;
- the room, ``WS /api/spacer/v1/sync/ws/board/{id}?token=``.

The server does not seed a board's room: the first person in does, from the
board it read (the schema is written at the top of :mod:`datalayer_boards.model`, and of
``src/collab/binding.ts``). The server only reads that schema, to write the
board file.

**The board file and the room.** A board is its ``.board`` file: what ``boards
ls``, the API, the MCP tools, the exports and a text editor read. A room adds
two files beside it, under ``.rooms/board/`` in the boards directory:
``<slug>.loro``, the room's Loro snapshot (the history that lets a person
who was offline merge), and ``<slug>.json``, what the board file was when the
room last wrote it.

- While a board is open in a room, the server alone writes the board file,
  from the room, a moment after each pause in the editing and when the last
  person leaves. The interface writes nothing: its changes go into the room.
  The file is always a whole, readable board. A file changed by something else
  meanwhile is replaced by the room's board at its next change; what was
  replaced is kept in ``.backups``.
- When nobody has the board open, the file is the board. A room opened later
  starts from its snapshot only if the file still is what the room last
  wrote; a file changed since (by the CLI, a tool, an editor) wins: the
  snapshot is left aside and the first person in seeds the room from the
  file.
- A board deleted while its room is open is not brought back: the room is
  closed and says so.

**Who may join.** Whoever can reach the server. The door asks nobody who
they are and hands the server's token to whoever asks, as the rest of this
server's API answers anybody: the token only tells this server's rooms from
another's. ``boards server`` listens on ``127.0.0.1`` unless told otherwise,
so by default the people on a board are the browsers of this machine.
"""

from __future__ import annotations

import asyncio
import getpass
import hashlib
import json
import logging
import os
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator, Callable

from fastapi import APIRouter, FastAPI, HTTPException, WebSocket
from loro import LoroDoc
from loro_sync.kinds import KindHandler
from loro_sync.rooms import AdmissionRequest, LocalDirectoryStore, RoomServer, starlette_endpoint

from .model import BOARD_KIND, board_of
from .spec import InvalidBoard, board_issues
from .storage import BoardNotFound, BoardStore, InvalidBoardId, split_id

logger = logging.getLogger(__name__)

#: Where the door and the rooms are served: the cloud's addresses.
SYNC_PREFIX = "/api/spacer/v1/sync"
#: The folder of the boards directory the rooms are kept in. A ``.``-name is never a board's address.
ROOMS_DIR = ".rooms"
#: The close code of a room that stops for good (``loro-sync``: refused).
CLOSE_REFUSED = 4003

#: The colours a person may be given: readable on a light page and on a dark one.
IDENTITY_COLORS = (
    "#8250df",
    "#1f6feb",
    "#1a7f37",
    "#bf3989",
    "#bc4c00",
    "#0e8a8a",
    "#cf222e",
    "#9a6700",
)


def local_identity(name: str | None = None) -> dict[str, str]:
    """Who the person at this server is, for the others on a board.

    The name given (``boards server --name``, ``$DATALAYER_BOARDS_USER``), else
    the operating system's user. The colour is made from the name, so it is
    the same at every start. The interface adds the browser to the id, and
    makes the colour from both: two browsers on one server are two people.
    """
    chosen = (name or os.environ.get("DATALAYER_BOARDS_USER") or "").strip()
    if not chosen:
        try:
            chosen = getpass.getuser()
        except (KeyError, OSError):
            # No account for this process (a container's bare uid).
            chosen = "local"
    digest = hashlib.sha256(chosen.encode("utf-8")).digest()
    return {"id": f"local:{chosen}", "name": chosen, "color": IDENTITY_COLORS[digest[0] % len(IDENTITY_COLORS)]}


class BoardKindHandler(KindHandler):
    """A board's room: seeded by its first client, written to the board file by the server."""

    kind = BOARD_KIND
    seeds = False
    canonical = True

    def export_canonical(self, doc: LoroDoc) -> dict[str, Any] | None:
        spec = board_of(doc)
        if spec is not None and board_issues(spec):
            # A room that does not hold a board (written by something else): its file is left as it is.
            logger.warning("A room holds what is not a board, its file is not written: %s", board_issues(spec)[0])
            return None
        return spec


def _sha256(path: Path) -> str | None:
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()
    except FileNotFoundError:
        return None


class BoardRoomStore(LocalDirectoryStore):
    """Where the rooms of a boards directory are kept, and how a room writes its board file.

    A room's id is its board's (``collection/slug``, or ``slug``). Its snapshot
    is ``.rooms/board/<collection or ->/<slug>.loro``; beside it,
    ``<slug>.json`` records the board file as the room last wrote it (its
    SHA-256), which is how a file changed by something else is told.
    """

    def __init__(self, boards: BoardStore) -> None:
        super().__init__(boards.state_directory / ROOMS_DIR)
        self.boards = boards
        #: Told the id of a board found deleted while its room was being saved.
        self.on_gone: Callable[[str], None] | None = None

    def _path(self, kind: str, room_id: str, suffix: str) -> Path:
        if kind != BOARD_KIND:
            raise ValueError(f"Not a kind kept here: {kind!r}")
        # Checked as a board's address: no way out of the directory.
        collection, slug = split_id(room_id)
        return self.root / kind / (collection or "-") / f"{slug}{suffix}"

    def _recorded(self, room_id: str) -> str | None:
        raw = self._read(self._path(BOARD_KIND, room_id, ".json"))
        if raw is None:
            return None
        try:
            recorded = json.loads(raw).get("board_sha256")
        except (ValueError, AttributeError):
            return None
        return recorded if isinstance(recorded, str) else None

    def _record(self, room_id: str) -> None:
        digest = _sha256(self.boards._path(room_id))
        if digest is not None:
            self._write(
                self._path(BOARD_KIND, room_id, ".json"),
                json.dumps({"board_sha256": digest}).encode("utf-8"),
            )

    def _snapshot_if_current(self, room_id: str) -> bytes | None:
        snapshot = self._read(self._path(BOARD_KIND, room_id, ".loro"))
        if snapshot is None:
            return None
        current = _sha256(self.boards._path(room_id))
        if current is None or current != self._recorded(room_id):
            # The board was deleted, or its file is not what this room last wrote: the file wins.
            return None
        return snapshot

    def _save_snapshot(self, room_id: str, snapshot: bytes) -> None:
        self._write(self._path(BOARD_KIND, room_id, ".loro"), snapshot)
        if self._recorded(room_id) is None:
            # A room that has not written its board yet was seeded from the file as it is now.
            self._record(room_id)

    def _write_board(self, room_id: str, spec: dict[str, Any]) -> bool:
        """Write the room's board to its file. False when the board is gone."""
        collection, slug = split_id(room_id)
        with self.boards.locked():
            try:
                current = self.boards.get(room_id).spec
            except BoardNotFound:
                return False
            except InvalidBoard:
                # The file was made something else than a board meanwhile: the room's board replaces it.
                current = None
            if current != spec:
                path = self.boards._path(room_id)
                if _sha256(path) != self._recorded(room_id):
                    # Written by something else while the room was open: kept before it is replaced.
                    self.boards._backup(room_id, path, always=True)
                self.boards.put(collection, slug, spec)
            self._record(room_id)
        return True

    async def load_snapshot(self, kind: str, room_id: str) -> bytes | None:
        return await asyncio.to_thread(self._snapshot_if_current, room_id)

    async def save_snapshot(self, kind: str, room_id: str, snapshot: bytes) -> None:
        await asyncio.to_thread(self._save_snapshot, room_id, snapshot)

    async def load_canonical(self, kind: str, room_id: str) -> None:
        # The server does not seed a board: its first client does, from the board it read.
        return None

    async def save_canonical(self, kind: str, room_id: str, data: Any) -> None:
        if data is None:
            # Nobody seeded the room yet: there is no board to write.
            return
        written = await asyncio.to_thread(self._write_board, room_id, data)
        if not written and self.on_gone is not None:
            self.on_gone(room_id)


class BoardRooms:
    """The rooms of a boards directory: their server, their door, their token.

    ``autosave_delay`` is how long after a pause in the editing a room is
    saved, ``canonical_interval`` the least time between two writes of a board
    file while it is being edited (it is always written when the last person
    leaves), ``idle_timeout`` how long an empty room stays in memory.
    """

    def __init__(
        self,
        boards: BoardStore,
        *,
        autosave_delay: float = 1.0,
        canonical_interval: float = 2.0,
        idle_timeout: float = 10.0,
    ) -> None:
        self.boards = boards
        #: Tells this server's rooms from another's. Not a secret: the door hands it out.
        self.token = secrets.token_urlsafe(24)
        self.store = BoardRoomStore(boards)
        self.store.on_gone = self._gone
        self.server = RoomServer(
            self.store,
            admit=self._admit,
            handlers={BOARD_KIND: BoardKindHandler()},
            require_token=True,
            autosave_delay=autosave_delay,
            canonical_interval=canonical_interval,
            idle_timeout=idle_timeout,
        )

    def exists(self, identifier: str) -> bool:
        try:
            return self.boards._path(identifier).is_file()
        except InvalidBoardId:
            return False

    async def _admit(self, request: AdmissionRequest) -> str | None:
        if not secrets.compare_digest(request.token or "", self.token):
            return None
        # A room is a board's: there is none for a board that is not there.
        if not await asyncio.to_thread(self.exists, request.room_id):
            return None
        return "update"

    def _gone(self, identifier: str) -> None:
        """The board was deleted while its room was open: the room stops, for good, and is not saved."""
        logger.info("The board %s is gone: its room is closed", identifier)
        self.server._spawn(
            self.server.evict(BOARD_KIND, identifier, save=False, code=CLOSE_REFUSED, reason="board deleted")
        )

    def door(self, identifier: str) -> dict[str, str]:
        """What the door answers for a board: the cloud's answer, the room being on this server."""
        try:
            there = self.boards._path(identifier).is_file()
        except InvalidBoardId as error:
            raise HTTPException(status_code=400, detail=f"Not a board id: {error}") from error
        if not there:
            raise HTTPException(status_code=404, detail=f"No board {identifier}")
        # A path on this server: the client joins on the host it asked the door at,
        # whatever stands between the two (a proxy, another scheme).
        return {
            "endpoint": f"{SYNC_PREFIX}/ws",
            "kind": BOARD_KIND,
            "token": self.token,
            "access": "update",
        }

    async def shutdown(self) -> None:
        """Save every room and close its connections: clients reconnect to the next server."""
        await self.server.shutdown()


def build_sync_router(rooms: BoardRooms) -> APIRouter:
    """The door and the rooms, at the cloud's addresses."""
    router = APIRouter(prefix=SYNC_PREFIX, tags=["sync"])

    @router.get("/board/{identifier:path}")
    def door(identifier: str) -> dict[str, str]:
        """Where the room of a board is, and the token to join it with."""
        return rooms.door(identifier)

    @router.websocket("/ws/{kind}/{identifier:path}")
    async def room(websocket: WebSocket, kind: str, identifier: str, token: str | None = None) -> None:
        await starlette_endpoint(rooms.server, websocket, kind, identifier, token)

    return router


def include_board_rooms(app: FastAPI, boards: BoardStore, name: str | None = None) -> dict[str, Any]:
    """Serve the rooms of ``boards`` on ``app``; answers what ``/config`` says of them.

    The rooms are saved when the application stops. To be called before the
    interface's catch-all is mounted.
    """
    rooms = BoardRooms(boards)
    app.state.board_rooms = rooms
    app.include_router(build_sync_router(rooms))
    previous = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[Any]:
        async with previous(application) as state:
            try:
                yield state
            finally:
                await rooms.shutdown()

    app.router.lifespan_context = lifespan
    return {"door": SYNC_PREFIX, "identity": local_identity(name)}
