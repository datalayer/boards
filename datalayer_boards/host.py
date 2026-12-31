# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""The ``boards`` command: the boards API and its interface, one origin.

    pip install datalayer_boards
    boards server

The interface is the Rsbuild app in ``app/``, built into the wheel's
``share/`` — or, in a checkout, what ``npm run app:build`` last wrote to
``share/datalayer/reactor/apps/boards``. Point ``DATALAYER_BOARDS_DIR`` at a directory to choose where
boards are stored; ``~/.datalayer/boards`` otherwise.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from fastapi import FastAPI
from reactor import PluginPlatform, create_reactor_host, find_ui, mount_reactor_ui, serve
from reactor.sandbox import LocalCodeSandbox, include_code_sandbox_routes

from .api import build_boards_router
from .extension import BOARDS_PLUGIN_MANIFEST, BoardsPlugin
from .mcp import include_mcp_server
from .rooms import include_board_rooms
from .storage import BoardStore

#: This application's UI directory, under ``share/datalayer/reactor/apps``.
APP_NAME = "boards"


def ui_directory() -> Path | None:
    """The built interface: the wheel's ``share/``, or the checkout's."""
    return find_ui(__file__, APP_NAME)


def checkout_ui_directory() -> Path:
    """Where a checkout's build writes the interface, built or not."""
    return Path(__file__).resolve().parents[1] / "share" / "datalayer" / "reactor" / "apps" / APP_NAME


def create_app(
    *,
    with_ui: bool = True,
    boards_dir: str | os.PathLike[str] | None = None,
    state_dir: str | os.PathLike[str] | None = None,
    ai_inference_url: str | None = None,
    sandbox: LocalCodeSandbox | None = None,
    files_root: str | os.PathLike[str] | None = None,
    user_name: str | None = None,
    origin: str | None = None,
) -> FastAPI:
    """One platform with the boards plugin, the API under ``/boards``, the UI at ``/``.

    ``ai_inference_url`` is where the interface's agent reaches its model
    (``$DATALAYER_AI_INFERENCE_URL`` when unset; Datalayer's own beyond that),
    answered at ``GET /config``, which the interface reads before it builds
    its reactor.

    This is a product host, not the generic ``reactor`` host: it deliberately
    registers only Boards. Globally discovering every installed extension here
    made unrelated CMS and execution plugins start merely because they shared
    the Python environment.

    ``state_dir`` is where the store keeps its lock, its backups and the rooms
    of open boards (``$DATALAYER_BOARDS_STATE_DIR`` when unset, else the boards
    directory): elsewhere, the folder of boards holds board files only.

    ``files_root`` is the folder the agent's MCP server works in
    (:mod:`datalayer_boards.mcp`, at ``/mcp``): ``server`` gives the folder it
    runs in, as it gives the code sandbox. Without it, no MCP server. With
    ``origin`` too, the address this server answers at
    (``http://127.0.0.1:8798``), the MCP server also has the ``boards``
    toolset: the ``board_`` tools, which join a board's room on this server.

    An open board is edited with whoever else has it open: the server keeps a
    room for it (:mod:`datalayer_boards.rooms`), at the cloud's addresses.
    ``user_name`` is who the person at this server is for the others
    (``$DATALAYER_BOARDS_USER``, else the operating system's user).
    """
    # Even if a client calls `/plugins/frontend-extensions?refresh=true`, scan
    # an application-private empty group rather than the global extension
    # group shared by CMS, execution, and other installed products.
    platform = PluginPlatform(extension_group="datalayer.boards.extensions")
    plugin = BoardsPlugin(BoardStore(boards_dir, state_dir))
    platform.register_plugin(BOARDS_PLUGIN_MANIFEST, plugin)
    app = create_reactor_host(platform, title="Datalayer Boards", discover=False)
    # The rooms open boards are edited in, their door, and who the person is in them.
    collaboration = include_board_rooms(app, plugin.store, user_name)
    config = {
        "ai_inference_url": ai_inference_url or os.environ.get("DATALAYER_AI_INFERENCE_URL") or None,
        # The agent's code sandbox, started by `server` before it listens.
        "sandbox": sandbox.describe() if sandbox is not None else None,
        # The agent's MCP server, at `/mcp`: the file tools of `files_root`,
        # and the `boards` toolset on the rooms above.
        "mcp_server": include_mcp_server(app, Path(files_root), app.state.board_rooms, origin)
        if files_root is not None
        else None,
        "collaboration": collaboration,
    }
    app.state.boards_config = config

    @app.get("/config", tags=["boards"])
    def host_config() -> dict[str, Any]:
        """What this host was started with, for the interface."""
        return config

    if sandbox is not None:
        include_code_sandbox_routes(app, sandbox)

    ui = ui_directory() if with_ui else None
    # The router knows the interface's index so a board's address opens the
    # interface when a browser asks, and JSON otherwise.
    app.include_router(build_boards_router(plugin.store, ui / "index.html" if ui else None))
    # Last: this adds a catch-all, and every route above must win.
    if ui is not None:
        mount_reactor_ui(app, ui)
    return app


def main() -> None:
    """``boards`` before it had a command group; ``serve`` with the defaults."""
    serve(
        create_app,
        description="Serve Datalayer Boards: the boards API and its interface, from one origin.",
        default_port=8798,
    )
