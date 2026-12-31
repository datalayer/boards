# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""What is done to a board, on its plain data: each operation, and each refusal in a sentence."""

from __future__ import annotations

from pathlib import Path

import pytest

from datalayer_boards import BoardRefusal, board_issues, load_board
from datalayer_boards import ops

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def board() -> dict:
    return load_board((ROOT / "fixtures" / "valid" / "launch.board").read_bytes())


def titles(spec: dict, column: str) -> list[str]:
    return [card["title"] for card in ops.cards_of(spec, column)]


def test_a_card_is_created_at_the_bottom_or_where_told(board: dict) -> None:
    spec, card = ops.create_card(board, column="in progress", title=" Ship ", tags=["a", "a", " b "], card_id="card-ship")
    assert card == "card-ship" and board_issues(spec) == []
    assert titles(spec, "doing") == ["Sync rooms for boards", "Ship"]
    assert ops.find_card(spec, "card-ship")["tags"] == ["a", "b"]
    spec, _ = ops.create_card(spec, column="Backlog", title="First", position="top")
    spec, _ = ops.create_card(spec, column="backlog", title="Second", position=2)
    assert titles(spec, "backlog")[:3] == ["First", "Second", "Decide the pricing page"]
    # The board given is not changed.
    assert len(board["cards"]) == 5


def test_an_unknown_column_is_refused_with_the_names(board: dict) -> None:
    with pytest.raises(BoardRefusal) as refusal:
        ops.move_card(board, "card-docs", "Shipped")
    assert str(refusal.value) == 'There is no column "Shipped". The columns are: Backlog, In progress, Review, Done.'
    with pytest.raises(BoardRefusal, match=r"^Which column\? The columns are: Backlog"):
        ops.create_card(board, column="", title="x")


def test_a_card_is_found_by_id_or_by_a_title_one_card_has(board: dict) -> None:
    assert ops.find_card(board, "pick a NAME")["id"] == "card-name"
    spec, _ = ops.create_card(board, column="done", title="Pick a name", card_id="card-twin")
    with pytest.raises(BoardRefusal) as refusal:
        ops.find_card(spec, "Pick a name")
    assert str(refusal.value) == '"Pick a name" is the title of 2 cards: use an id (card-name, card-twin).'
    with pytest.raises(BoardRefusal, match='There is no card "nope".'):
        ops.find_card(board, "nope")


def test_a_card_moves_to_a_column_by_name_and_keeps_its_id_and_comments(board: dict) -> None:
    spec, card = ops.move_card(board, "Sync rooms for boards", "Review", "top")
    assert card == "card-sync"
    assert titles(spec, "review") == ["Sync rooms for boards", "Write the user guide"]
    assert titles(spec, "doing") == []
    assert len(ops.find_card(spec, "card-sync")["comments"]) == 2
    assert ops.card_place(spec, "card-sync") == {"id": "card-sync", "title": "Sync rooms for boards", "column": "Review", "position": 1}
    assert board_issues(spec) == []


def test_right_and_left_go_to_the_neighbour_and_stop_at_the_ends(board: dict) -> None:
    spec, _ = ops.move_card_right(board, "card-sync")
    assert titles(spec, "review") == ["Write the user guide", "Sync rooms for boards"]
    spec, _ = ops.move_card_left(spec, "card-sync")
    spec, _ = ops.move_card_left(spec, "card-sync")
    assert titles(spec, "backlog")[-1] == "Sync rooms for boards"
    with pytest.raises(BoardRefusal) as refusal:
        ops.move_card_left(spec, "card-sync")
    assert str(refusal.value) == (
        '"Sync rooms for boards" is in "Backlog", and there is no column on its left. '
        "The columns are: Backlog, In progress, Review, Done."
    )
    with pytest.raises(BoardRefusal, match='is in "Done", and there is no column on its right'):
        ops.move_card_right(board, "card-name")


def test_a_card_is_reordered_within_its_column(board: dict) -> None:
    spec, _ = ops.reorder_card(board, "card-video", "top")
    assert titles(spec, "backlog") == ["Record the demo video", "Decide the pricing page"]
    spec, _ = ops.reorder_card(spec, "card-video", 2)
    assert titles(spec, "backlog") == ["Decide the pricing page", "Record the demo video"]
    with pytest.raises(BoardRefusal, match="There is no position 5: its column has room for 2 at most."):
        ops.reorder_card(board, "card-video", 5)
    with pytest.raises(BoardRefusal, match="A position is `top`, `bottom` or a number from 1"):
        ops.reorder_card(board, "card-video", "middle")


def test_a_card_is_updated_tagged_commented_and_deleted(board: dict) -> None:
    spec, _ = ops.update_card(board, "card-video", title="Record it", description="", assignees=[])
    card = ops.find_card(spec, "card-video")
    assert card["title"] == "Record it" and "description" not in card and "assignees" not in card
    assert card["tags"] == ["marketing", "video"]
    with pytest.raises(BoardRefusal, match="Nothing to change"):
        ops.update_card(board, "card-video")
    spec, _ = ops.set_tags(board, "card-video", [])
    assert "tags" not in ops.find_card(spec, "card-video")
    spec, comment = ops.add_comment(board, "card-sync", " Done. ", "Ada", at="2026-03-03T08:00:00Z", comment_id="m-3")
    assert comment == "m-3"
    assert ops.find_card(spec, "card-sync")["comments"][-1] == {"id": "m-3", "author": "Ada", "at": "2026-03-03T08:00:00Z", "text": "Done."}
    assert board_issues(spec) == []
    spec, comment = ops.add_comment(board, "card-docs", "Hello", "Ada")
    assert board_issues(spec) == []
    with pytest.raises(BoardRefusal, match="A comment's `text` is a text, not empty."):
        ops.add_comment(board, "card-docs", "  ", "Ada")
    spec, _ = ops.delete_card(board, "card-sync")
    assert [card["id"] for card in spec["cards"]] == ["card-pricing", "card-video", "card-docs", "card-name"]


def test_columns_are_added_renamed_moved_and_deleted(board: dict) -> None:
    spec, column = ops.add_column(board, "In Progress?")
    assert column == "in-progress"
    spec, column = ops.add_column(spec, "Blocked", 2)
    assert [each["name"] for each in spec["columns"]][:3] == ["Backlog", "Blocked", "In progress"]
    with pytest.raises(BoardRefusal, match='There is already a column "review".'):
        ops.add_column(board, "review")
    spec, column = ops.rename_column(board, "In progress", "Doing")
    assert column == "doing" and titles(spec, "doing") == ["Sync rooms for boards"]
    spec, _ = ops.move_column(board, "Done", "first")
    assert [each["id"] for each in spec["columns"]] == ["done", "backlog", "doing", "review"]
    spec, _ = ops.move_column(spec, "Done", "right")
    assert [each["id"] for each in spec["columns"]] == ["backlog", "done", "doing", "review"]
    with pytest.raises(BoardRefusal, match='"Backlog" is already the first column.'):
        ops.move_column(board, "Backlog", "left")
    with pytest.raises(BoardRefusal) as refusal:
        ops.delete_column(board, "Backlog")
    assert str(refusal.value) == '"Backlog" holds 2 cards. Say where they go with `move_cards_to`, or pass `delete_cards: true`.'
    spec, _ = ops.delete_column(board, "Backlog", move_cards_to="Done")
    assert titles(spec, "done") == ["Pick a name", "Decide the pricing page", "Record the demo video"]
    assert board_issues(spec) == []
    spec, _ = ops.delete_column(board, "Backlog", delete_cards=True)
    assert len(spec["cards"]) == 3 and board_issues(spec) == []
    spec, _ = ops.add_column(board, "Empty")
    spec, _ = ops.delete_column(spec, "Empty")
    assert spec["columns"] == board["columns"]


def test_the_outline_is_compact_and_the_board_is_updated(board: dict) -> None:
    outline = ops.board_outline(board)
    assert outline["title"] == "Product launch"
    assert outline["columns"][1] == {
        "id": "doing",
        "name": "In progress",
        "cards": [{"id": "card-sync", "title": "Sync rooms for boards", "tags": ["engineering"], "assignees": ["Grace", "Linus"], "comments": 2}],
    }
    assert "description" not in str(outline["columns"])
    details = ops.card_details(board, "card-sync")
    assert details["column"] == "In progress" and details["position"] == 1 and len(details["comments"]) == 2
    spec = ops.update_board(board, title="Launch", description="")
    assert spec["board"] == {"title": "Launch"}
    with pytest.raises(BoardRefusal, match="Nothing to change"):
        ops.update_board(board)
