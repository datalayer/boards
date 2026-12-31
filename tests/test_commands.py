# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""The plugin registers the board commands the agent tools name, and each does one thing to a board file."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest
from reactor import PluginPlatform

from datalayer_boards import BoardRefusal, BoardStore, board_issues, load_board
from datalayer_boards.commands import BOARDS_DATA_COMMANDS, BOARDS_SCREEN_COMMANDS
from datalayer_boards.extension import extension

ROOT = Path(__file__).resolve().parents[1]
BUNDLE = json.loads((ROOT / "src" / "plugin" / "agentTools.json").read_text(encoding="utf-8"))
ID = {"id": "team/launch"}


@pytest.fixture
def store(tmp_path: Path) -> BoardStore:
    store = BoardStore(tmp_path)
    store.put("team", "launch", load_board((ROOT / "fixtures" / "valid" / "launch.board").read_bytes()))
    return store


@pytest.fixture
def platform(store: BoardStore) -> PluginPlatform:
    [(manifest, plugin)] = extension(store).plugins
    platform = PluginPlatform()
    platform.register_plugin(manifest, plugin)
    return platform


def run(platform: PluginPlatform, command_id: str, argument=None):
    return asyncio.run(platform.execute_command(command_id, argument))


def titles(store: BoardStore, column: str) -> list[str]:
    return [card["title"] for card in store.get("team/launch").spec["cards"] if card["column"] == column]


def test_the_bundle_names_the_registered_commands_and_the_screen_ones(platform: PluginPlatform) -> None:
    registered = [entry["id"] for entry in platform.describe_commands()]
    assert registered == list(BOARDS_DATA_COMMANDS.values())
    declared = {command["command"] for command in BUNDLE["commands"]}
    assert declared - set(registered) == {"boards.open"}
    assert set(BOARDS_SCREEN_COMMANDS) >= declared - set(registered)
    assert set(registered) <= declared
    for entry in platform.describe_commands():
        assert entry["category"] == "Boards" and entry["name"] and entry["description"]


def test_every_tool_has_an_exact_schema() -> None:
    names = [command["name"] for command in BUNDLE["commands"]]
    assert len(names) == len(set(names)) == 20
    assert all(name.startswith("boards_") for name in names)
    for command in BUNDLE["commands"]:
        assert len(command["description"]) > 20
        parameters = command.get("parameters")
        if parameters is None:
            assert command["name"] == "boards_list_boards"
            continue
        assert parameters["type"] == "object" and parameters["additionalProperties"] is False
        assert set(parameters["required"]) <= set(parameters["properties"])
    by_name = {command["name"]: command for command in BUNDLE["commands"]}
    assert by_name["boards_move_card"]["parameters"]["required"] == ["card", "column"]
    assert by_name["boards_move_card_right"]["parameters"]["required"] == ["card"]
    assert by_name["boards_add_comment"]["parameters"]["required"] == ["card", "text"]


def test_the_python_half_serves_the_same_bundle(platform: PluginPlatform) -> None:
    [bundle] = platform.collect_agent_tools()
    assert bundle["id"] == "boards" and bundle["plugin"] == "@datalayer/boards"
    assert bundle["commands"] == BUNDLE["commands"]
    assert json.loads((ROOT / "datalayer_boards" / "agent_tools.json").read_text(encoding="utf-8")) == BUNDLE


def test_listing_reading_creating_and_deleting_a_board(platform: PluginPlatform, store: BoardStore) -> None:
    [summary] = run(platform, "boards.listBoards")
    assert (summary["id"], summary["title"], summary["columns"], summary["cards"]) == ("team/launch", "Product launch", 4, 5)
    read = run(platform, "boards.getBoard", ID)
    assert read["id"] == "team/launch" and [column["name"] for column in read["columns"]] == ["Backlog", "In progress", "Review", "Done"]
    assert read["columns"][1]["cards"][0]["comments"] == 2
    created = run(platform, "boards.createBoard", {"slug": "plan", "title": "Plan", "columns": ["Now", "Later"]})
    assert created["id"] == "plan" and [column["id"] for column in created["columns"]] == ["now", "later"]
    with pytest.raises(ValueError, match="There is a board plan already."):
        run(platform, "boards.createBoard", {"slug": "plan", "title": "Again"})
    default = run(platform, "boards.createBoard", '{"slug": "other", "title": "Other", "collection": "team"}')
    assert default["id"] == "team/other" and len(default["columns"]) == 3
    assert run(platform, "boards.updateBoard", {**ID, "title": "Launch"})["title"] == "Launch"
    assert run(platform, "boards.deleteBoard", {"id": "plan"}) == {"ok": True, "id": "plan"}
    with pytest.raises(ValueError, match="There is no board plan."):
        run(platform, "boards.getBoard", {"id": "plan"})
    with pytest.raises(ValueError, match="There is no open board on a server"):
        run(platform, "boards.getBoard")


def test_cards_are_created_moved_and_changed_by_column_name(platform: PluginPlatform, store: BoardStore) -> None:
    made = run(platform, "boards.createCard", {**ID, "column": "review", "title": "Proofread", "tags": ["docs"]})
    card = made["card"]["id"]
    assert made["card"] == {"id": card, "title": "Proofread", "column": "Review", "position": 2}
    moved = run(platform, "boards.moveCard", {**ID, "card": "Proofread", "column": "Done", "position": "top"})
    assert moved["card"] == {"id": card, "title": "Proofread", "column": "Done", "position": 1}
    with pytest.raises(BoardRefusal) as refusal:
        run(platform, "boards.moveCard", {**ID, "card": card, "column": "Shipped"})
    assert str(refusal.value) == 'There is no column "Shipped". The columns are: Backlog, In progress, Review, Done.'
    assert run(platform, "boards.moveCardLeft", {**ID, "card": card})["card"]["column"] == "Review"
    assert run(platform, "boards.moveCardRight", {**ID, "card": card})["card"]["column"] == "Done"
    with pytest.raises(BoardRefusal, match="there is no column on its right"):
        run(platform, "boards.moveCardRight", {**ID, "card": card})
    assert run(platform, "boards.reorderCard", {**ID, "card": card, "position": "top"})["card"]["position"] == 1
    assert titles(store, "done") == ["Proofread", "Pick a name"]
    run(platform, "boards.updateCard", {**ID, "card": card, "description": "Twice."})
    assert run(platform, "boards.setTags", {**ID, "card": card, "tags": ["docs", "last"]})["tags"] == ["docs", "last"]
    said = run(platform, "boards.addComment", {**ID, "card": card, "text": "Read once."})
    assert said["comments"] == 1
    whole = run(platform, "boards.getCard", {**ID, "card": card})
    assert whole["description"] == "Twice." and whole["comments"][0]["author"] == "Agent" and whole["column"] == "Done"
    assert run(platform, "boards.deleteCard", {**ID, "card": card})["deleted"] == card
    assert board_issues(store.get("team/launch").spec) == []


def test_columns_are_added_renamed_moved_and_deleted(platform: PluginPlatform, store: BoardStore) -> None:
    assert run(platform, "boards.addColumn", {**ID, "name": "Blocked", "position": 2})["columns"] == [
        "Backlog", "Blocked", "In progress", "Review", "Done",
    ]
    assert run(platform, "boards.renameColumn", {**ID, "column": "blocked", "name": "Waiting"})["column"] == "blocked"
    assert run(platform, "boards.moveColumn", {**ID, "column": "Waiting", "position": "last"})["columns"][-1] == "Waiting"
    with pytest.raises(BoardRefusal, match='"Backlog" holds 2 cards.'):
        run(platform, "boards.deleteColumn", {**ID, "column": "Backlog"})
    after = run(platform, "boards.deleteColumn", {**ID, "column": "Backlog", "move_cards_to": "Waiting"})
    assert after["columns"] == ["In progress", "Review", "Done", "Waiting"]
    assert titles(store, "blocked") == ["Decide the pricing page", "Record the demo video"]
    # A refusal writes nothing: the file is the one before it.
    before = store.get("team/launch").spec
    with pytest.raises(BoardRefusal):
        run(platform, "boards.addColumn", {**ID, "name": "Waiting"})
    assert store.get("team/launch").spec == before
