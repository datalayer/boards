# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""A board as a Loro document: seeded, read back, and edited by two replicas that converge."""

from __future__ import annotations

from pathlib import Path

import pytest
from loro import ExportMode, LoroDoc

from datalayer_boards import board_doc, board_of, load_board, normalize_board, seed_board
from datalayer_boards.model import BOARD_TREE, board_root

ROOT = Path(__file__).resolve().parents[1]
VALID = sorted((ROOT / "fixtures" / "valid").glob("*.board"))


def sync(a: LoroDoc, b: LoroDoc) -> None:
    a.import_(b.export(ExportMode.Updates(a.oplog_vv)))
    b.import_(a.export(ExportMode.Updates(b.oplog_vv)))


def node(doc: LoroDoc, identifier: str):
    tree = doc.get_tree(BOARD_TREE)
    root = board_root(doc)
    for column in tree.children(root):
        if tree.get_meta(column).get("id").value == identifier:
            return column
        for card in tree.children(column):
            if tree.get_meta(card).get("id").value == identifier:
                return card
    raise KeyError(identifier)


@pytest.mark.parametrize("path", VALID, ids=lambda path: path.name)
def test_a_board_seeded_is_the_board_read(path: Path) -> None:
    spec = load_board(path.read_bytes())
    doc = board_doc(spec)
    assert board_of(doc) == normalize_board(spec)
    assert doc.get_map("meta").get_deep_value() == {"kind": "board", "schema": 1}
    # A snapshot carries it.
    other = LoroDoc()
    other.import_(doc.export(ExportMode.Snapshot()))
    assert board_of(other) == normalize_board(spec)


def test_an_empty_document_holds_no_board_and_a_board_is_seeded_once() -> None:
    doc = LoroDoc()
    assert board_of(doc) is None
    seed_board(doc, {"board": {"title": "T"}, "columns": [], "cards": []})
    with pytest.raises(ValueError, match="already holds a board"):
        seed_board(doc, {"board": {"title": "U"}, "columns": [], "cards": []})


def two_replicas() -> tuple[LoroDoc, LoroDoc]:
    spec = load_board((ROOT / "fixtures" / "valid" / "launch.board").read_bytes())
    a = board_doc(spec)
    b = LoroDoc()
    b.import_(a.export(ExportMode.Snapshot()))
    return a, b


def test_two_people_moving_the_same_card_end_with_it_in_one_place() -> None:
    a, b = two_replicas()
    a.get_tree(BOARD_TREE).mov_to(node(a, "card-sync"), 0, node(a, "review"))
    a.commit()
    b.get_tree(BOARD_TREE).mov_to(node(b, "card-sync"), 0, node(b, "done"))
    b.commit()
    sync(a, b)
    assert board_of(a) == board_of(b)
    places = [card["column"] for card in board_of(a)["cards"] if card["id"] == "card-sync"]
    assert len(places) == 1 and places[0] in ("review", "done")
    assert len(board_of(a)["cards"]) == 5


def test_comments_added_by_two_people_are_both_kept() -> None:
    a, b = two_replicas()
    for doc, author in ((a, "Ada"), (b, "Bob")):
        comments = doc.get_tree(BOARD_TREE).get_meta(node(doc, "card-docs")).get("comments").container
        comments.push({"id": f"m-{author.lower()}", "author": author, "at": "2026-03-03T08:00:00Z", "text": f"From {author}"})
        doc.commit()
    sync(a, b)
    assert board_of(a) == board_of(b)
    said = next(card for card in board_of(a)["cards"] if card["id"] == "card-docs")["comments"]
    assert sorted(comment["author"] for comment in said) == ["Ada", "Bob"]


def test_a_rename_and_a_move_made_apart_are_both_there() -> None:
    a, b = two_replicas()
    a.get_tree(BOARD_TREE).get_meta(node(a, "doing")).insert("name", "Doing")
    a.commit()
    tree = b.get_tree(BOARD_TREE)
    tree.mov_to(node(b, "card-pricing"), 1, node(b, "doing"))
    tree.get_meta(node(b, "card-video")).get("description").container.insert(0, "Soon. ")
    b.commit()
    sync(a, b)
    board = board_of(a)
    assert board == board_of(b)
    assert board["columns"][1] == {"id": "doing", "name": "Doing"}
    assert [card["id"] for card in board["cards"] if card["column"] == "doing"] == ["card-sync", "card-pricing"]
    assert next(card for card in board["cards"] if card["id"] == "card-video")["description"].startswith("Soon. Two minutes")


def test_two_seeds_of_one_room_leave_one_board() -> None:
    a = board_doc({"board": {"title": "A"}, "columns": [{"id": "x", "name": "X"}], "cards": []})
    b = board_doc({"board": {"title": "B"}, "columns": [{"id": "y", "name": "Y"}], "cards": []})
    sync(a, b)
    assert board_of(a) == board_of(b)
    assert board_of(a)["board"]["title"] in ("A", "B") and len(board_of(a)["columns"]) == 1
