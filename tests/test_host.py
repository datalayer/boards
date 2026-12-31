# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""The standalone host, the extension, the agent's MCP server and the command group."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

import pytest
import typer
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from datalayer_boards import BoardStore, __version__, create_app, load_board
from datalayer_boards.cli import app, plugin
from datalayer_boards.extension import extension
from datalayer_boards.rooms import local_identity

ROOT = Path(__file__).resolve().parents[1]
LAUNCH = ROOT / "fixtures" / "valid" / "launch.board"
runner = CliRunner()


def test_the_host_registers_boards_only_and_says_what_it_was_started_with(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.delenv("DATALAYER_AI_INFERENCE_URL", raising=False)
    application = create_app(with_ui=False, boards_dir=tmp_path, user_name="Ada")
    assert [record["name"] for record in application.state.reactor.list_plugins()] == ["boards"]
    client = TestClient(application)
    assert client.get("/config").json() == {
        "ai_inference_url": None,
        "sandbox": None,
        "mcp_server": None,
        "collaboration": {"door": "/api/spacer/v1/sync", "identity": local_identity("Ada")},
    }
    assert client.get("/plugins/frontend-extensions").json() == []
    plugin_ = application.state.reactor.implementation_of("boards")
    assert Path(plugin_.store.directory) == tmp_path
    explicit = TestClient(create_app(with_ui=False, boards_dir=tmp_path, ai_inference_url="https://other.example"))
    assert explicit.get("/config").json()["ai_inference_url"] == "https://other.example"


def test_the_extension_declares_the_backend_plugin() -> None:
    ext = extension()
    assert ext.name == "boards"
    [(manifest, backend)] = ext.plugins
    assert manifest.name == "boards" and manifest.version == __version__
    assert backend.router().prefix == "/boards"
    if ext.frontend is not None:
        assert ext.frontend.kind == "federated" and ext.frontend.remote_name == "datalayer_boards"


def test_the_agents_mcp_server_has_the_file_tools_of_its_folder(tmp_path: Path) -> None:
    folder = tmp_path / "folder"
    folder.mkdir()
    (folder / "notes.txt").write_text("hello", encoding="utf-8")
    application = create_app(with_ui=False, boards_dir=tmp_path / "store", files_root=folder)
    client = TestClient(application, base_url="http://127.0.0.1:8798")
    assert client.get("/config").json()["mcp_server"] == {
        "url": "/mcp",
        "name": "datalayer-boards",
        "toolsets": ["files"],
        "tools": ["list_files", "read_file", "write_file"],
    }
    server = application.state.mcp_host.build().server
    tools = {tool.name: tool for tool in asyncio.run(server.list_tools())}
    assert "boards_ tools" in tools["write_file"].description


def test_the_command_group_makes_checks_lists_shows_and_deletes(tmp_path: Path) -> None:
    store = tmp_path / "store"
    made = runner.invoke(app, ["new", "team/plan", "--title", "Plan", "--boards-dir", str(store)])
    assert made.exit_code == 0, made.output
    assert BoardStore(store).get("team/plan").spec["board"]["title"] == "Plan"
    again = runner.invoke(app, ["new", "team/plan", "--boards-dir", str(store)])
    assert again.exit_code == 1 and "already" in again.output

    file = tmp_path / "q3-plan.board"
    assert runner.invoke(app, ["new", str(file)]).exit_code == 0
    assert load_board(file.read_bytes())["board"]["title"] == "Q3 plan"
    assert runner.invoke(app, ["new", str(tmp_path / "x.yaml")]).exit_code == 1

    good = runner.invoke(app, ["check", str(LAUNCH)])
    assert good.exit_code == 0 and "4 column(s), 5 card(s)" in good.output
    bad = runner.invoke(app, ["check", str(ROOT / "fixtures" / "invalid" / "unknown-column.board")])
    assert bad.exit_code == 1 and "names no column" in bad.output

    listed = runner.invoke(app, ["ls", "--boards-dir", str(store), "--json"])
    assert [each["id"] for each in json.loads(listed.output)] == ["team/plan"]
    assert "team/plan" in runner.invoke(app, ["ls", "--boards-dir", str(store)]).output
    shown = runner.invoke(app, ["show", "team/plan", "--boards-dir", str(store)])
    assert shown.exit_code == 0 and "To do (0)" in shown.output
    assert runner.invoke(app, ["show", "nothing", "--boards-dir", str(store)]).exit_code == 1
    assert runner.invoke(app, ["delete", "team/plan", "--yes", "--boards-dir", str(store)]).exit_code == 0
    assert runner.invoke(app, ["delete", "team/plan", "--yes", "--boards-dir", str(store)]).exit_code == 1
    assert __version__ in runner.invoke(app, ["about"]).output


def test_the_group_joins_the_datalayer_cli() -> None:
    manifest, extension_ = plugin()
    assert manifest.name == "boards"
    host = typer.Typer()
    extension_.provide_cli(host)
    assert [group.name for group in host.registered_groups] == ["boards"]
    assert "server" in runner.invoke(host, ["boards", "--help"]).output


def test_the_server_says_where_the_interface_is_looked_for(monkeypatch: pytest.MonkeyPatch) -> None:
    import reactor.host

    from datalayer_boards import host as boards_host

    monkeypatch.setattr(boards_host, "ui_directory", lambda: None)
    monkeypatch.setattr(reactor.host, "run_reactor_host", lambda *given, **named: None)
    said = runner.invoke(app, ["server", "--no-open"]).output
    assert "The interface has not been built" in said
    assert str(boards_host.checkout_ui_directory()) in said.replace("\n", "")
    assert boards_host.checkout_ui_directory().parts[-5:] == ("share", "datalayer", "reactor", "apps", "boards")
