# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""The MCP server ``boards server`` gives the agent beside its page.

A reactor MCP server (``reactor_mcp_server``), at ``/mcp`` of the host's own
origin:

- the file tools of the folder the command runs in
  (:class:`~reactor_mcp_server.FilesExtension`: list, read and write, nothing
  outside that folder), and :class:`BoardsFilesNote`, Boards's word on them.
  The page reads where it is from ``/config`` and its agent calls the tools
  as its own;
- the ``boards`` toolset (:mod:`datalayer_boards.toolset`), on this server's
  own rooms (:func:`local_rooms`): the ``board_`` tools the Datalayer MCP
  server serves for a board of a space, here for a ``.board`` file. Asked for
  by name (``/mcp?boards``): the page's agent has the ``boards_`` commands,
  an agent outside the page (a terminal, an editor) asks for the toolset.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

from fastapi import HTTPException
from loro_sync.mcp import Caller, RoomLocation, RoomLocator, Rooms, RoomUnavailable
from reactor import PluginManifest
from reactor_mcp_server import (
    FilesExtension,
    McpExtension,
    describe_local_mcp_server,
    files_tool_note,
    include_local_mcp_server,
)
from reactor_mcp_server.extensions import apps

from .__version__ import __version__
from .rooms import BOARD_KIND, SYNC_PREFIX, BoardRooms
from .storage import BoardNotFound, InvalidBoardId
from .toolset import BoardsExtension

#: The name the MCP server says it has.
MCP_SERVER_NAME = "datalayer-boards"


class BoardsFilesNote(McpExtension):
    """What the files of the folder are to Boards: an extension of the file tools, no tool of its own."""

    def manifest(self) -> PluginManifest:
        return PluginManifest(
            name="boards-files",
            version=__version__,
            display_name="Boards files",
            description="What the file tools are for beside Boards.",
        )

    def toolsets(self) -> tuple[()]:
        return ()

    def tool_extensions(self):  # noqa: ANN201 — reactor_mcp_server's pairs
        return (
            files_tool_note("write_file", "Boards are not files here: create and change them with the boards_ tools. This writes the person's other files, such as notes, data or images a board can use."),
            files_tool_note("read_file", "A board is read with the boards_ tools; this reads the person's other files, such as notes or data to make a board from."),
        )


class LocalDoor(RoomLocator):
    """This server's own door, asked in the process: the room of a board is on
    this server, joined with the server's token."""

    def __init__(self, rooms: BoardRooms, origin: str) -> None:
        if not origin.startswith(("http://", "https://")):
            raise ValueError(f"The server's origin starts with http:// or https://, not {origin!r}")
        self.rooms = rooms
        # `ws` for `http`, `wss` for `https`.
        self.base_url = f"ws{origin.rstrip('/')[len('http'):]}{SYNC_PREFIX}/ws"

    async def locate(self, kind: str, room_id: str, credential: str | None) -> RoomLocation:
        if kind != BOARD_KIND:
            raise RoomUnavailable(f"This server keeps boards, not {kind}s.")
        try:
            answer = await asyncio.to_thread(self.rooms.door, room_id)
        except HTTPException as error:
            raise RoomUnavailable(f"{error.detail}.") from error
        return RoomLocation(self.base_url, answer["token"])


def local_rooms(rooms: BoardRooms, origin: str) -> Rooms:
    """Where the ``boards`` toolset finds its rooms on this server, and what
    it reads from the boards directory: the board file an empty room starts
    from, and the boards there are."""
    store = rooms.boards

    async def seed(kind: str, room_id: str, caller: Caller) -> dict[str, Any]:
        try:
            return (await asyncio.to_thread(store.get, room_id)).spec
        except (BoardNotFound, InvalidBoardId) as error:
            raise RoomUnavailable(f"No board {room_id}.") from error

    async def catalogue(kind: str, caller: Caller, space: str | None) -> list[dict[str, Any]]:
        return [
            {
                "id": record.id,
                "name": record.spec["board"]["title"],
                "space": record.collection,
                "columns": len(record.spec["columns"]),
                "cards": len(record.spec["cards"]),
            }
            for record in await asyncio.to_thread(store.list)
            if not space or record.collection == space
        ]

    return Rooms(locator=LocalDoor(rooms, origin), seed=seed, catalogue=catalogue, default=False)


def include_mcp_server(app: Any, root: Path, rooms: BoardRooms | None = None, origin: str | None = None) -> dict[str, Any]:
    """Serve the agent's MCP server on ``app`` for the files under ``root``; what ``/config`` says of it.

    With the server's ``rooms`` and its ``origin`` (``http://127.0.0.1:8798``),
    the ``boards`` toolset is served too, for whoever asks for it.
    """
    extensions: list[Any] = [FilesExtension(root), BoardsFilesNote()]
    if rooms is not None and origin:
        # `apps`: what serves the page of board_show to a host of MCP Apps.
        extensions.extend([BoardsExtension(local_rooms(rooms, origin)), apps.extension()])
    host = include_local_mcp_server(app, extensions, name=MCP_SERVER_NAME)
    return describe_local_mcp_server(host)
