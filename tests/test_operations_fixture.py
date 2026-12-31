# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""The operations both packages run: `fixtures/operations.json` says, for each, what the
launch board looks like after it, or the sentence it is refused in. `@datalayer/boards`
replays the same file on a board in a Loro document."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from datalayer_boards import BoardRefusal, load_board
from datalayer_boards import ops

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / "fixtures" / "operations.json"

OPERATIONS = {
    "create_card": lambda spec, a: ops.create_card(spec, **a)[0],
    "update_card": lambda spec, a: ops.update_card(spec, **a)[0],
    "set_tags": lambda spec, a: ops.set_tags(spec, a.get("card"), a.get("tags"))[0],
    "delete_card": lambda spec, a: ops.delete_card(spec, a.get("card"))[0],
    "move_card": lambda spec, a: ops.move_card(spec, a.get("card"), a.get("column"), a.get("position"))[0],
    "move_card_right": lambda spec, a: ops.move_card_right(spec, a.get("card"))[0],
    "move_card_left": lambda spec, a: ops.move_card_left(spec, a.get("card"))[0],
    "reorder_card": lambda spec, a: ops.reorder_card(spec, a.get("card"), a.get("position"))[0],
    "add_comment": lambda spec, a: ops.add_comment(spec, a.get("card"), a.get("text"), a.get("author"))[0],
    "add_column": lambda spec, a: ops.add_column(spec, a.get("name"), a.get("position"))[0],
    "rename_column": lambda spec, a: ops.rename_column(spec, a.get("column"), a.get("name"))[0],
    "move_column": lambda spec, a: ops.move_column(spec, a.get("column"), a.get("position"))[0],
    "delete_column": lambda spec, a: ops.delete_column(
        spec, a.get("column"), move_cards_to=a.get("move_cards_to"), delete_cards=a.get("delete_cards", False)
    )[0],
    "update_board": lambda spec, a: ops.update_board(spec, **a),
}


def launch() -> dict[str, Any]:
    return load_board((ROOT / "fixtures" / "valid" / "launch.board").read_bytes())


def looks(spec: dict[str, Any]) -> dict[str, Any]:
    """A board, said without its ids: its title, and under each column's name its cards' titles."""
    return {
        "title": spec["board"]["title"],
        "columns": [[column["name"], [card["title"] for card in ops.cards_of(spec, column["id"])]] for column in spec["columns"]],
    }


def outcome(op: str, args: dict[str, Any]) -> dict[str, Any]:
    try:
        return {"board": looks(OPERATIONS[op](launch(), dict(args)))}
    except BoardRefusal as refusal:
        return {"refused": str(refusal)}


CASES = json.loads(FIXTURE.read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES, ids=[f"{case['op']}-{at}" for at, case in enumerate(CASES)])
def test_an_operation_ends_as_the_fixture_says(case: dict[str, Any]) -> None:
    said = outcome(case["op"], case["args"])
    assert said == {key: case[key] for key in ("board", "refused") if key in case}


def test_the_fixture_holds_both_outcomes_of_every_operation() -> None:
    for op in OPERATIONS:
        kinds = {("refused" in case) for case in CASES if case["op"] == op}
        assert kinds == {True, False}, op
