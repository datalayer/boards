# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""A board changed in place in its Loro document: `BoardModel` does what the
operations on plain data do (`fixtures/operations.json`), each as a small
change of the document."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from loro import ExportMode, LoroDoc

from datalayer_boards import BoardModel, BoardRefusal, board_doc, board_of, load_board, starter_board
from datalayer_boards.model import BOARD_TREE
from datalayer_boards.spec import board_issues

from .test_operations_fixture import looks

ROOT = Path(__file__).resolve().parents[1]
OPERATIONS = json.loads((ROOT / "fixtures" / "operations.json").read_text())

CALLS = {
    "create_card": lambda model, a: model.create_card(**a),
    "update_card": lambda model, a: model.update_card(**a),
    "set_tags": lambda model, a: model.set_tags(a.get("card"), a.get("tags")),
    "delete_card": lambda model, a: model.delete_card(a.get("card")),
    "move_card": lambda model, a: model.move_card(a.get("card"), a.get("column"), a.get("position")),
    "move_card_right": lambda model, a: model.move_card_right(a.get("card")),
    "move_card_left": lambda model, a: model.move_card_left(a.get("card")),
    "reorder_card": lambda model, a: model.reorder_card(a.get("card"), a.get("position")),
    "add_comment": lambda model, a: model.add_comment(a.get("card"), a.get("text"), a.get("author")),
    "add_column": lambda model, a: model.add_column(a.get("name"), a.get("position")),
    "rename_column": lambda model, a: model.rename_column(a.get("column"), a.get("name")),
    "move_column": lambda model, a: model.move_column(a.get("column"), a.get("position")),
    "delete_column": lambda model, a: model.delete_column(
        a.get("column"), move_cards_to=a.get("move_cards_to"), delete_cards=a.get("delete_cards", False)
    ),
    "update_board": lambda model, a: model.update_board(**a),
}


def launch() -> BoardModel:
    return BoardModel(board_doc(load_board((ROOT / "fixtures" / "valid" / "launch.board").read_bytes())))


def big(cards: int) -> dict[str, Any]:
    return {
        "board": {"title": "Big"},
        "columns": [{"id": "todo", "name": "To do"}, {"id": "done", "name": "Done"}],
        "cards": [
            {"id": f"c{at}", "column": "todo", "title": f"Card {at}", "description": "What there is to do. " * 20}
            for at in range(cards)
        ],
    }


@pytest.mark.parametrize("case", OPERATIONS, ids=lambda case: f"{case['op']}:{json.dumps(case['args'])[:60]}")
def test_the_model_does_what_the_operation_says(case: dict[str, Any]) -> None:
    model = launch()
    before = model.doc.oplog_vv.encode()
    try:
        CALLS[case["op"]](model, dict(case["args"]))
    except BoardRefusal as refusal:
        assert case.get("refused") == str(refusal)
        # A refusal is said before anything is written.
        model.doc.commit()
        assert model.doc.oplog_vv.encode() == before
        return
    assert "board" in case, f"expected the refusal: {case.get('refused')}"
    after = model.to_dict()
    assert looks(after) == case["board"]
    assert board_issues(after) == []


def changes(model: BoardModel, change) -> tuple[int, int]:
    """How many operations a change made, and the size of its update."""
    version = model.doc.oplog_vv
    ops_before = model.doc.len_ops
    change()
    return model.doc.len_ops - ops_before, len(model.doc.export(ExportMode.Updates(version)))


def test_a_card_moved_is_one_tree_move_whatever_the_size_of_the_board() -> None:
    sizes = []
    for cards in (10, 400):
        model = BoardModel(board_doc(big(cards)))
        made, size = changes(model, lambda: model.move_card("c3", "Done"))
        assert made == 1
        sizes.append(size)
        made, _ = changes(model, lambda: model.reorder_card("c5", "top"))
        assert made == 1
        made, _ = changes(model, lambda: model.move_column("Done", "first"))
        assert made == 1
        assert [card["id"] for card in model.to_dict()["cards"] if card["column"] == "done"] == ["c3"]
    assert abs(sizes[0] - sizes[1]) <= 8 and sizes[1] < 200


def test_a_comment_is_one_element_and_a_description_is_changed_where_it_differs() -> None:
    model = BoardModel(board_doc(big(50)))
    made, size = changes(model, lambda: model.add_comment("c1", "Looks good", "Ada"))
    assert made == 1 and size < 300
    text = "What there is to do. " * 20
    _, size = changes(model, lambda: model.update_card("c1", description=text + "And one more thing."))
    assert size < 150
    made, _ = changes(model, lambda: model.set_tags("c1", ["now", "now", " soon "]))
    assert made == 1
    card = next(each for each in model.to_dict()["cards"] if each["id"] == "c1")
    assert card["tags"] == ["now", "soon"] and card["description"].endswith("And one more thing.")
    assert [comment["author"] for comment in card["comments"]] == ["Ada"]


def sync(a: LoroDoc, b: LoroDoc) -> None:
    a.import_(b.export(ExportMode.Updates(a.oplog_vv)))
    b.import_(a.export(ExportMode.Updates(b.oplog_vv)))


def test_two_people_on_one_board_converge() -> None:
    first = BoardModel(board_doc(big(6)))
    second = BoardModel(LoroDoc())
    sync(first.doc, second.doc)
    # Both move the same card, comment on it and type in its description.
    first.move_card("c2", "Done")
    second.reorder_card("c2", "top")
    first.add_comment("c2", "Mine", "Ada")
    second.add_comment("c2", "Theirs", "Grace")
    first.update_card("c2", description="Start. " + "What there is to do. " * 20)
    second.update_card("c2", description="What there is to do. " * 20 + "End.")
    first.add_column("Later")
    second.move_card("c4", "Done")
    sync(first.doc, second.doc)
    assert first.to_dict() == second.to_dict()
    board = first.to_dict()
    card = next(each for each in board["cards"] if each["id"] == "c2")
    assert sorted(comment["text"] for comment in card["comments"]) == ["Mine", "Theirs"]
    assert card["description"].startswith("Start. ") and card["description"].endswith("End.")
    assert len(board["cards"]) == 6 and [column["name"] for column in board["columns"]][-1] == "Later"


def test_a_batch_is_one_commit_and_a_second_seed_is_repaired() -> None:
    model = BoardModel(LoroDoc(), origin="test")
    assert not model.seeded
    with pytest.raises(ValueError, match="no board yet"):
        model.to_dict()
    with pytest.raises(ValueError, match="Not a board"):
        model.seed({"board": {}})
    with model.batch():
        model.seed(starter_board("Plan"))
        model.create_card(column="To do", title="First")
    assert model.seeded and [card["title"] for card in model.to_dict()["cards"]] == ["First"]

    # Somebody else seeded the same room in the same instant: two roots, one board for both.
    other = BoardModel(board_doc(starter_board("Plan")))
    sync(model.doc, other.doc)
    assert len(model.doc.get_tree(BOARD_TREE).roots) == 2
    assert board_of(model.doc) == board_of(other.doc)
    assert model.repair() == 1 and model.repair() == 0
    sync(model.doc, other.doc)
    assert len(other.doc.get_tree(BOARD_TREE).roots) == 1 and other.repair() == 0
    assert model.to_dict() == other.to_dict()
