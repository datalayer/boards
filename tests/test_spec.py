# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""A board as data: the shared fixtures are read, refused and written as ``@datalayer/boards`` does."""

from __future__ import annotations

import json
from pathlib import Path

import jsonschema
import pytest
import yaml

from datalayer_boards import Board, InvalidBoard, board_issues, board_schema, dump_board, load_board, starter_board
from datalayer_boards.spec import _BoardLoader, column_id_for, new_card_id, normalize_board, slug_of

ROOT = Path(__file__).resolve().parents[1]
VALID = sorted((ROOT / "fixtures" / "valid").glob("*.board"))
INVALID = sorted((ROOT / "fixtures" / "invalid").glob("*.board"))
#: The fixtures written in the canonical form: reading then writing one gives its bytes back.
CANONICAL = {"launch.board", "minimal.board"}


def test_there_are_fixtures() -> None:
    assert len(VALID) >= 3 and len(INVALID) >= 10


@pytest.mark.parametrize("path", VALID, ids=lambda path: path.name)
def test_a_valid_fixture_is_read_and_survives_a_round_trip(path: Path) -> None:
    spec = load_board(path.read_bytes())
    assert board_issues(spec) == []
    assert load_board(dump_board(spec)) == normalize_board(spec)
    # Written twice, it says the same.
    assert dump_board(load_board(dump_board(spec))) == dump_board(spec)
    jsonschema.validate(spec, board_schema())
    if path.name in CANONICAL:
        assert dump_board(spec) == path.read_text(encoding="utf-8")


@pytest.mark.parametrize("path", INVALID, ids=lambda path: path.name)
def test_an_invalid_fixture_is_refused_with_its_sentence(path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    first = text.splitlines()[0]
    assert first.startswith("# issue: ")
    with pytest.raises(InvalidBoard) as refusal:
        load_board(text)
    assert str(refusal.value) == first.removeprefix("# issue: ")
    # The schema refuses it too.
    data = yaml.load(text, Loader=_BoardLoader)  # noqa: S506
    if path.name != "unknown-column.board" and path.name != "duplicate-column.board" and path.name != "duplicate-card.board":
        assert list(jsonschema.Draft202012Validator(board_schema()).iter_errors(data))


def test_the_schema_is_the_file_the_typescript_package_ships() -> None:
    assert board_schema() == json.loads((ROOT / "src" / "board.schema.json").read_text(encoding="utf-8"))
    jsonschema.Draft202012Validator.check_schema(board_schema())


def test_text_that_is_not_yaml_says_where() -> None:
    with pytest.raises(InvalidBoard, match=r"Not YAML \(line 3, column 1\): expected"):
        load_board("board:\n  title: [unclosed\n")
    with pytest.raises(InvalidBoard, match="UTF-8"):
        load_board(b"\xff\xfe")


def test_a_time_stays_the_text_it_is_written_as_and_yes_is_a_word() -> None:
    spec = load_board((ROOT / "fixtures" / "valid" / "quoted.board").read_bytes())
    assert spec["cards"][0]["comments"][0]["at"] == "2026-01-31T09:30:00+01:00"
    assert spec["cards"][0]["tags"] == ["on"]
    assert spec["columns"][1] == {"id": "2", "name": "true"}
    assert spec["board"]["title"] == "Yes: a board"


def test_the_written_form_groups_cards_by_column_and_drops_what_is_empty() -> None:
    spec = {
        "board": {"description": "", "title": "T"},
        "columns": [{"name": "A", "id": "a"}, {"name": "B", "id": "b"}],
        "cards": [
            {"id": "one", "column": "b", "title": "One", "tags": [], "comments": []},
            {"id": "two", "column": "a", "title": "Two", "description": ""},
            {"id": "three", "column": "b", "title": "Three"},
        ],
    }
    assert normalize_board(spec) == {
        "board": {"title": "T"},
        "columns": [{"id": "a", "name": "A"}, {"id": "b", "name": "B"}],
        "cards": [
            {"id": "two", "column": "a", "title": "Two"},
            {"id": "one", "column": "b", "title": "One"},
            {"id": "three", "column": "b", "title": "Three"},
        ],
    }
    assert list(normalize_board(spec)) == ["board", "columns", "cards"]


def test_every_issue_is_listed_in_the_order_of_the_file() -> None:
    issues = board_issues({"board": {}, "columns": [{"id": "A"}], "cards": [{"id": "x", "column": "a", "title": ""}], "extra": 1})
    assert issues == [
        "Unknown key `extra` in the board.",
        "`board.title` is a text of 1 to 200 characters.",
        "`columns[0].id` is a lowercase id: letters, digits, `-` and `_`, 64 at most.",
        "`columns[0].name` is a text of 1 to 100 characters.",
        "`cards[0].column` names no column: `a`.",
        "`cards[0].title` is a text of 1 to 300 characters.",
    ]


def test_the_models_type_a_board() -> None:
    board = Board.from_yaml((ROOT / "fixtures" / "valid" / "launch.board").read_bytes())
    assert board.board.title == "Product launch"
    assert [column.name for column in board.columns] == ["Backlog", "In progress", "Review", "Done"]
    assert [card.id for card in board.cards_of("backlog")] == ["card-pricing", "card-video"]
    assert board.cards[2].comments[0].author == "Grace"
    assert board.to_yaml() == (ROOT / "fixtures" / "valid" / "launch.board").read_text(encoding="utf-8")
    with pytest.raises(InvalidBoard):
        Board.from_spec({"board": {"title": "T"}, "columns": [], "cards": [{"id": "a", "column": "x", "title": "A"}]})


def test_ids_and_the_starter() -> None:
    assert slug_of("  In progress! ") == "in-progress"
    assert column_id_for("In progress", {"in-progress", "in-progress-2"}) == "in-progress-3"
    assert column_id_for("!!!", set()) == "column"
    assert new_card_id().startswith("card-") and new_card_id() != new_card_id()
    starter = starter_board("Plan", "Why")
    assert board_issues(starter) == []
    assert [column["name"] for column in starter["columns"]] == ["To do", "In progress", "Done"]
