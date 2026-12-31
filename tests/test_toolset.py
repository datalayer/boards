# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""The `boards` toolset against a room server over real WebSockets: what a tool
writes, a second client of the room sees."""

from __future__ import annotations

import asyncio
import socket
import tomllib
from pathlib import Path

import pytest
import uvicorn
from loro import ExportMode, LoroDoc
from loro_sync import MemoryStore, RoomClient, RoomServer
from loro_sync.mcp import Caller, DirectLocator, Rooms
from loro_sync.rooms import serve_websockets
from mcp.server.mcpserver.exceptions import ToolError
from reactor_mcp_server import build_host, parse_selection
from reactor_mcp_server.extensions import apps

from datalayer_boards import BoardModel, load_board
from datalayer_boards.__version__ import __version__
from datalayer_boards.host import create_app
from datalayer_boards.model import BOARD_TREE
from datalayer_boards.storage import BoardStore
from datalayer_boards.toolset import BoardsExtension

ROOT = Path(__file__).resolve().parents[1]
BOARD = {
    "board": {"title": "Launch", "description": "What ships."},
    "columns": [{"id": "todo", "name": "To do"}, {"id": "doing", "name": "In progress"}, {"id": "done", "name": "Done"}],
    "cards": [
        {"id": "name", "column": "todo", "title": "Pick a name", "tags": ["brand"]},
        {"id": "guide", "column": "todo", "title": "Write the guide", "description": "For users."},
        {"id": "rooms", "column": "doing", "title": "Sync rooms"},
    ],
}


class Served:
    """A room server, an MCP host on it, and who the next tool call is for."""

    def __init__(self, listener, server):
        self.listener = listener
        self.server = server
        self.url = f"ws://localhost:{listener.sockets[0].getsockname()[1]}"
        self.who = Caller(credential="editor", user_id="agent:ada", name="Ada's agent")
        self.saved = BOARD
        self.asked = []
        self.rooms = Rooms(locator=DirectLocator(self.url), caller=self.caller, seed=self.seed, open_timeout=3.0)
        self.extensions = [BoardsExtension(self.rooms), apps.extension()]
        self.host = build_host(self.extensions, name="toolset-test")
        self.mcp = self.host.build().server

    async def caller(self) -> Caller:
        return self.who

    async def seed(self, kind: str, room_id: str, caller: Caller):
        self.asked.append((kind, room_id, caller.credential))
        return self.saved

    async def call(self, tool: str, **arguments):
        result = await self.mcp.call_tool(tool, arguments)
        assert not result.is_error
        return result.structured_content

    async def refused(self, tool: str, **arguments) -> str:
        with pytest.raises(ToolError) as caught:
            await self.mcp.call_tool(tool, arguments)
        return str(caught.value)

    def client(self, room_id: str, token: str = "editor", doc=None) -> RoomClient:
        return RoomClient(self.url, "board", room_id, token=token, doc=doc, open_timeout=3.0)


async def admit(request):
    """`viewer` may only view; everybody else edits."""
    return "view" if request.token == "viewer" else "update"


@pytest.fixture
async def served():
    server = RoomServer(MemoryStore(), admit=admit, autosave_delay=0.05, idle_timeout=0.5)
    listener = await serve_websockets(server, "localhost", 0)
    served = Served(listener, server)
    yield served
    await served.rooms.sessions.close()
    listener.close()
    await server.shutdown()
    await listener.wait_closed()


async def until(condition, timeout=3.0):
    deadline = asyncio.get_running_loop().time() + timeout
    while not condition():
        if asyncio.get_running_loop().time() > deadline:
            raise AssertionError("Condition not met in time")
        await asyncio.sleep(0.005)


def titles(model: BoardModel) -> list[list]:
    board = model.to_dict()
    return [
        [column["name"], [card["title"] for card in board["cards"] if card["column"] == column["id"]]]
        for column in board["columns"]
    ]


# -- what is served


async def test_the_toolset_says_what_it_is(served):
    (toolset,) = served.host.declared_toolsets()
    assert toolset.name == "boards" and toolset.instructions
    extension = served.extensions[0]
    assert extension.manifest().name == "datalayer-boards" and extension.manifest().version == __version__
    tools = await served.mcp.list_tools()
    assert {tool.name for tool in tools} == {
        "board_read", "board_read_card", "board_update", "board_create_card", "board_update_card",
        "board_delete_card", "board_move_card", "board_move_card_right", "board_move_card_left",
        "board_reorder_card", "board_set_tags", "board_add_comment", "board_add_column",
        "board_rename_column", "board_move_column", "board_delete_column", "board_get_presence", "board_show",
    }
    for tool in tools:
        assert tool.title and tool.annotations.title == tool.title, tool.name
        assert "Returns" in tool.description, tool.name
        said = tool.annotations
        assert None not in (said.read_only_hint, said.destructive_hint, said.idempotent_hint), tool.name
        assert said.open_world_hint is False, tool.name
        assert "room_id" in tool.input_schema["required"], tool.name
        for name, argument in tool.input_schema["properties"].items():
            assert argument.get("description"), f"{tool.name}.{name}"
            # No tool takes a path, an address or a token; a comment's author is the caller.
            assert name not in {"path", "url", "token", "author"}, f"{tool.name}.{name}"
        reads = tool.name.split("_", 1)[1].startswith(("read", "list", "get", "show"))
        assert said.read_only_hint is reads, tool.name
    # Destructive is a tool that removes something. An edit that replaces a text is a write.
    assert sorted(tool.name for tool in tools if tool.annotations.destructive_hint) == ['board_delete_card', 'board_delete_column']


def test_the_entry_point_is_the_toolset():
    project = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]
    assert project["entry-points"]["reactor.mcp.extensions"] == {"datalayer-boards": "datalayer_boards.toolset:extension"}


async def test_a_catalogue_gives_the_toolset_its_list(served):
    async def catalogue(kind, caller, space):
        return [{"id": "a", "name": "First"}, {"id": "b", "name": "Second"}]

    rooms = Rooms(locator=DirectLocator(served.url), caller=served.caller, catalogue=catalogue)
    host = build_host([BoardsExtension(rooms), apps.extension()], name="listed")
    answer = (await host.build().server.call_tool("board_list", {"limit": 1})).structured_content
    assert answer == {"total": 2, "offset": 0, "boards": [{"id": "a", "name": "First"}]}
    host.stop()


# -- the tools


async def test_an_empty_room_is_seeded_once_from_the_saved_board(served):
    read = await served.call("board_read", room_id="b1", limit=2)
    assert read == {
        "title": "Launch",
        "description": "What ships.",
        "columns": [
            {"name": "To do", "id": "todo", "cards": 2},
            {"name": "In progress", "id": "doing", "cards": 1},
            {"name": "Done", "id": "done", "cards": 0},
        ],
        "total": 3,
        "cards": [
            {"id": "name", "column": "To do", "title": "Pick a name", "tags": ["brand"]},
            {"id": "guide", "column": "To do", "title": "Write the guide"},
        ],
        "next_offset": 2,
    }
    await served.call("board_move_card_right", room_id="b1", card="name")
    await served.call("board_read", room_id="b1")
    # Asked once: the room holds the board from then on.
    assert served.asked == [("board", "b1", "editor")]

    # The editor joins: it finds a board, so it seeds nothing, and reads the one board.
    async with served.client("b1") as editor:
        board = BoardModel(editor.doc)
        assert board.seeded and len(editor.doc.get_tree(BOARD_TREE).roots) == 1
        assert editor.doc.get_map("meta").get_value() == {"kind": "board", "schema": 1}
        assert titles(board) == [["To do", ["Write the guide"]], ["In progress", ["Sync rooms", "Pick a name"]], ["Done", []]]


async def test_board_tools_edit_what_a_second_client_sees(served):
    await served.call("board_read", room_id="k1")
    async with served.client("k1") as other:
        board = BoardModel(other.doc)

        added = await served.call(
            "board_create_card", room_id="k1", column="in progress", title="Ship", tags=["now"], position="top"
        )
        assert added["column"] == "In progress" and added["position"] == 1 and added["title"] == "Ship"
        ship = added["id"]
        assert await served.call("board_move_card", room_id="k1", card="guide", column="Done") == {
            "id": "guide", "title": "Write the guide", "column": "Done", "position": 1,
        }
        assert (await served.call("board_move_card_left", room_id="k1", card="guide"))["column"] == "In progress"
        assert (await served.call("board_move_card_right", room_id="k1", card="Pick a name"))["position"] == 4
        assert (await served.call("board_reorder_card", room_id="k1", card="name", position=2))["position"] == 2
        await until(lambda: titles(board) == [
            ["To do", []], ["In progress", ["Ship", "Pick a name", "Sync rooms", "Write the guide"]], ["Done", []],
        ])

        await served.call("board_update_card", room_id="k1", card=ship, title="Ship it", description="On Friday.")
        assert await served.call("board_set_tags", room_id="k1", card=ship, tags=["now", "team"]) == {
            "id": ship, "tags": ["now", "team"],
        }
        said = await served.call("board_add_comment", room_id="k1", card=ship, text="Ready when you are.")
        assert said["comments"] == 1 and said["comment"]["author"] == "Ada's agent" and said["comment"]["text"] == "Ready when you are."
        card = await served.call("board_read_card", room_id="k1", card=ship)
        assert card["title"] == "Ship it" and card["description"] == "On Friday." and card["column"] == "In progress"
        assert card["position"] == 1 and card["tags"] == ["now", "team"] and len(card["comments"]) == 1

        column = await served.call("board_add_column", room_id="k1", name="Later", position="first")
        assert column == {"id": "later", "name": "Later", "position": 1, "columns": ["Later", "To do", "In progress", "Done"]}
        assert (await served.call("board_rename_column", room_id="k1", column="later", name="Someday"))["name"] == "Someday"
        assert (await served.call("board_move_column", room_id="k1", column="Someday", position="last"))["position"] == 4
        gone = await served.call("board_delete_column", room_id="k1", column="In progress", move_cards_to="Done")
        assert gone == {"deleted": "In progress", "columns": ["To do", "Done", "Someday"], "total": 4}
        assert (await served.call("board_delete_card", room_id="k1", card="rooms"))["total"] == 3
        assert await served.call("board_update", room_id="k1", title="The launch", description="") == {
            "title": "The launch", "description": "",
        }
        await until(lambda: titles(board) == [
            ["To do", []], ["Done", ["Ship it", "Pick a name", "Write the guide"]], ["Someday", []],
        ] and board.to_dict()["board"] == {"title": "The launch"})

        # What cannot be done is said, and changes nothing.
        version = other.doc.oplog_vv.encode()
        assert 'There is no column "Nowhere". The columns are: To do, Done, Someday.' in await served.refused(
            "board_move_card", room_id="k1", card="name", column="Nowhere"
        )
        assert 'There is no card "nope".' in await served.refused("board_move_card_right", room_id="k1", card="nope")
        assert "holds 3 cards" in await served.refused("board_delete_column", room_id="k1", column="Done")
        await asyncio.sleep(0.05)
        assert other.doc.oplog_vv.encode() == version


async def test_a_card_moved_by_a_tool_is_one_small_update(served):
    served.saved = {
        **BOARD,
        "cards": [
            {"id": f"c{at}", "column": "todo", "title": f"Card {at}", "description": "What there is to do. " * 20}
            for at in range(300)
        ],
    }
    await served.call("board_read", room_id="m1")
    async with served.client("m1") as other:
        await until(lambda: BoardModel(other.doc).seeded)
        version = other.doc.oplog_vv
        ops = other.doc.len_ops
        await served.call("board_move_card", room_id="m1", card="c150", column="Done")
        await until(lambda: other.doc.len_ops > ops)
        assert other.doc.len_ops - ops == 1
        assert len(other.doc.export(ExportMode.Updates(version))) < 200


async def test_two_sessions_converge(served):
    await served.call("board_read", room_id="t1")
    async with served.client("t1") as person:
        board = BoardModel(person.doc, origin="person")
        await until(lambda: board.seeded)
        # A person and an agent move the same card, and both comment on it.
        board.move_card("name", "Done")
        board.add_comment("name", "Mine", "Grace")
        moving = served.call("board_move_card", room_id="t1", card="name", column="In progress", position="top")
        await asyncio.gather(person.flush(), moving)
        await served.call("board_add_comment", room_id="t1", card="name", text="The agent's")
        (session,) = served.rooms.sessions._sessions.values()
        await until(lambda: board.to_dict() == session.model.to_dict() and len(
            next(card for card in board.to_dict()["cards"] if card["id"] == "name")["comments"]
        ) == 2)
        assert sum(card["id"] == "name" for card in board.to_dict()["cards"]) == 1


async def test_a_view_only_room_reads_and_refuses_writes(served):
    await served.call("board_read", room_id="r1")
    async with served.client("r1") as owner:
        await until(lambda: BoardModel(owner.doc).seeded)
        await served.rooms.sessions.close()
        served.who = Caller(credential="viewer")
        assert (await served.call("board_read", room_id="r1"))["total"] == 3
        version = owner.doc.oplog_vv.encode()
        message = await served.refused("board_move_card_right", room_id="r1", card="name")
        assert "You may only view the board r1" in message and "nothing was changed" in message
        assert "You may only view" in await served.refused("board_add_comment", room_id="r1", card="name", text="Hi")
        await asyncio.sleep(0.05)
        assert owner.doc.oplog_vv.encode() == version
        assert (await served.call("board_get_presence", room_id="r1"))["access"] == "view"


async def test_a_view_only_caller_does_not_seed_an_empty_room(served):
    served.who = Caller(credential="viewer")
    message = await served.refused("board_read", room_id="v1")
    assert "room is empty" in message and served.asked == []


async def test_the_agent_shows_on_the_card_it_edits(served):
    await served.call("board_read", room_id="p1")
    async with served.client("p1") as other:
        await served.call("board_set_tags", room_id="p1", card="guide", tags=["docs"])
        await until(lambda: any(peer["selection"] == {"card": "guide"} for peer in other.peers().values()))


# -- `boards server`


def test_the_local_server_serves_the_toolset_to_whoever_asks_for_it(tmp_path: Path) -> None:
    app = create_app(with_ui=False, boards_dir=tmp_path / "store", files_root=tmp_path, origin="http://127.0.0.1:8798")
    host = app.state.mcp_host
    # The page's agent has the boards_ commands: by default it sees the file tools only.
    assert set(host.build().tool_names) == {"list_files", "read_file", "write_file"}
    assert app.state.boards_config["mcp_server"]["toolsets"] == ["files"]
    asked = host.build(parse_selection("boards"))
    assert asked.toolsets == {"files", "boards"}
    assert {"board_list", "board_read", "board_show", "board_move_card", "board_get_presence"} <= set(asked.tool_names)
    # Without the server's address there are no rooms to join: file tools only.
    bare = create_app(with_ui=False, boards_dir=tmp_path / "bare", files_root=tmp_path)
    assert [toolset.name for toolset in bare.state.mcp_host.declared_toolsets()] == ["files"]


async def test_a_board_file_is_edited_in_its_room_by_the_tools(tmp_path: Path) -> None:
    """The tools the Datalayer MCP server serves for a board of a space, on a
    `.board` file: the first call seeds the room from the file, an edit is one
    operation in the room, and the server writes the file from the room."""
    BoardStore(tmp_path / "store").put("local", "launch", BOARD)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    app = create_app(with_ui=False, boards_dir=tmp_path / "store", files_root=tmp_path, origin=f"http://127.0.0.1:{port}")
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error"))
    serving = asyncio.create_task(server.serve())
    try:
        while not server.started:
            await asyncio.sleep(0.01)
        mcp = app.state.mcp_host.build(parse_selection("boards")).server

        async def call(tool: str, **arguments):
            return (await mcp.call_tool(tool, arguments)).structured_content

        assert await call("board_list") == {
            "total": 1,
            "offset": 0,
            "boards": [{"id": "local/launch", "name": "Launch", "space": "local", "columns": 3, "cards": 3}],
        }
        assert (await call("board_read", room_id="local/launch"))["total"] == 3
        await call("board_move_card", room_id="local/launch", card="name", column="Done")
        await call("board_add_comment", room_id="local/launch", card="name", text="Done.")
        # One room, one socket, kept between the calls.
        rooms = app.state.board_rooms
        assert len(rooms.server.get_room("board", "local/launch").connections) == 1
        with pytest.raises(ToolError, match="No board local/nothing"):
            await mcp.call_tool("board_read", {"room_id": "local/nothing"})

        # The server writes the board file from the room, a moment after the edit.
        def written() -> dict:
            return load_board((tmp_path / "store" / "local" / "launch.board").read_bytes())

        def card() -> dict:
            return next(each for each in written()["cards"] if each["id"] == "name")

        deadline = asyncio.get_running_loop().time() + 10
        while not (card()["column"] == "done" and card().get("comments")):
            assert asyncio.get_running_loop().time() < deadline
            await asyncio.sleep(0.05)
        assert card()["comments"][0]["text"] == "Done."
    finally:
        server.should_exit = True
        await serving
