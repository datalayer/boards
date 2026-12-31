# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""The store of ``.board`` files and the API over it."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from datalayer_boards import BoardStore, InvalidBoard, create_app, dump_board, load_board
from datalayer_boards.storage import BoardNotFound, InvalidBoardId

ROOT = Path(__file__).resolve().parents[1]
LAUNCH = (ROOT / "fixtures" / "valid" / "launch.board").read_text(encoding="utf-8")
YAML = {"content-type": "application/yaml"}


def test_a_board_is_one_file_written_in_its_form(tmp_path: Path) -> None:
    store = BoardStore(tmp_path)
    record = store.put("team", "launch", load_board(LAUNCH))
    assert record.id == "team/launch"
    assert (tmp_path / "team" / "launch.board").read_text(encoding="utf-8") == LAUNCH
    assert store.get("team/launch").spec == load_board(LAUNCH)
    assert [each.id for each in store.list()] == ["team/launch"]
    store.put("", "solo", {"board": {"title": "Solo"}, "columns": [], "cards": []})
    assert [each.id for each in store.list()] == ["solo", "team/launch"]


def test_the_store_holds_boards_only(tmp_path: Path) -> None:
    store = BoardStore(tmp_path)
    with pytest.raises(InvalidBoard, match="`columns` is a list."):
        store.put("", "bad", {"board": {"title": "T"}, "cards": []})
    assert list(tmp_path.glob("*.board")) == []
    (tmp_path / "broken.board").write_text("- not a board\n", encoding="utf-8")
    assert store.list() == []
    with pytest.raises(InvalidBoard):
        store.get("broken")
    with pytest.raises(BoardNotFound):
        store.get("nothing")
    for escape in ("../etc", "a/b/c", "UPPER", ".hidden"):
        with pytest.raises(InvalidBoardId):
            store.get(escape)


def test_a_replaced_board_is_backed_up_and_a_deleted_one_too(tmp_path: Path) -> None:
    store = BoardStore(tmp_path)
    spec = load_board(LAUNCH)
    store.put("", "launch", spec)
    store.put("", "launch", {**spec, "board": {"title": "Second"}})
    assert len(store.backups("launch")) == 1
    store.delete("launch")
    assert len(store.backups("launch")) == 2
    assert store.list() == []
    with pytest.raises(BoardNotFound):
        store.delete("launch")


def test_the_api_reads_and_writes_boards_as_yaml(tmp_path: Path) -> None:
    client = TestClient(create_app(with_ui=False, boards_dir=tmp_path))
    created = client.post("/boards", params={"collection": "team", "slug": "launch"}, content=LAUNCH, headers=YAML)
    assert created.status_code == 201
    assert created.json()["id"] == "team/launch" and created.json()["spec"] == load_board(LAUNCH)
    assert [each["id"] for each in client.get("/boards").json()] == ["team/launch"]
    assert client.get("/boards/team/launch").json()["spec"]["board"]["title"] == "Product launch"

    changed = load_board(LAUNCH)
    changed["board"]["title"] = "Launch"
    replaced = client.put("/boards/team/launch", content=dump_board(changed), headers=YAML)
    assert replaced.status_code == 200 and replaced.json()["spec"]["board"]["title"] == "Launch"

    moved = client.put("/boards/team/launch", params={"slug": "spring"}, content=dump_board(changed), headers=YAML)
    assert moved.json()["id"] == "team/spring"
    assert client.get("/boards/team/launch").status_code == 404

    assert client.delete("/boards/team/spring").status_code == 204
    assert client.delete("/boards/team/spring").status_code == 404


def test_the_api_says_why_it_refuses(tmp_path: Path) -> None:
    client = TestClient(create_app(with_ui=False, boards_dir=tmp_path))
    not_yaml = client.post("/boards", params={"slug": "x"}, json={"board": {"title": "T"}})
    assert not_yaml.status_code == 415
    assert not_yaml.json()["detail"] == "A board is sent as YAML (Content-Type: application/yaml)."
    not_board = client.post("/boards", params={"slug": "x"}, content="board:\n  title: T\ncards: []\n", headers=YAML)
    assert not_board.status_code == 400 and not_board.json()["detail"] == "Not a board: `columns` is a list."
    no_slug = client.post("/boards", content=LAUNCH, headers=YAML)
    assert no_slug.status_code == 400
    assert client.post("/boards", params={"slug": "../x"}, content=LAUNCH, headers=YAML).status_code == 400
    assert client.put("/boards/nothing", content=LAUNCH, headers=YAML).status_code == 404
    (tmp_path / "broken.board").write_text("- not a board\n", encoding="utf-8")
    broken = client.get("/boards/broken")
    assert broken.status_code == 422 and "is not a board" in broken.json()["detail"]
