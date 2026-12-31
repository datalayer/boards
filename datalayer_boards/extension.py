# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""Boards as a Reactor extension: the API as a plugin, the UI as a frontend.

Installing ``datalayer_boards`` beside any Reactor host publishes this. The
Python plugin provides the ``/boards`` routes and registers the board commands —
the data half of the suite the browser plugin registers, under the same ids
(see :mod:`datalayer_boards.commands`); the frontend half is the built
``@datalayer/boards/plugin`` as a Module Federation container, when the app
build has produced one, so a shell that bootstraps its extensions gets the
Boards view, list and commands without importing the package.
"""

from __future__ import annotations

import json
from importlib import resources
from pathlib import Path

from reactor import (
    ExtensionManifest,
    FrontendExtension,
    FrontendPlugin,
    PluginManifest,
    ReactorExtension,
    find_extension_frontend,
)

from .__version__ import __version__
from .api import build_boards_router
from .commands import register_board_commands
from .storage import BoardStore

#: What an agent may do with the boards plugin — every command it registers,
#: data and screen alike — as the ``AgentTools`` bundle the TypeScript half
#: contributes to the reactor. The same file: the package's build copies
#: ``src/plugin/agentTools.json`` here, so the two halves cannot drift.
BOARDS_AGENT_TOOLS: dict = json.loads(
    resources.files(__package__).joinpath("agent_tools.json").read_text(encoding="utf-8")
)

BOARDS_PLUGIN_MANIFEST = PluginManifest(
    name="boards",
    version=__version__,
    display_name="Boards",
    description="Stores and serves kanban boards described as data.",
)


class BoardsPlugin:
    """The server side: a router over a directory of boards."""

    def __init__(self, store: BoardStore | None = None) -> None:
        self.store = store or BoardStore()

    def provide_routes(self) -> list[dict]:
        return [{"path": "/boards", "method": "GET", "summary": "List boards."}]

    def provide_slash_commands(self, commands) -> None:  # noqa: ANN001 — reactor's PluginCommands
        """The board commands, in the host's registry.

        The same ids the TypeScript plugin registers in a browser, so the one
        ``AgentTools`` bundle below describes both halves and a palette, a
        ``reactor commands run`` and an agent all reach the same command. The
        data commands only: ``boards.open`` shows a board on a screen this
        tier does not have (see :mod:`datalayer_boards.commands`).
        """
        register_board_commands(commands, self.store)

    def provide_agent_tools(self) -> list[dict]:
        """What an agent may do with the boards plugin — reading and writing
        boards as much as opening one — as the bundle the
        TypeScript plugin contributes to the reactor's ``AgentTools`` point,
        so a server-side agent runtime reads it from ``GET /plugins/agent-tools``.
        No agent specification names a board tool: they all arrive from here.
        """
        return [BOARDS_AGENT_TOOLS]

    def router(self):  # noqa: ANN201 — FastAPI's APIRouter, kept out of the import chain
        return build_boards_router(self.store)


#: The frontend, when the app has been built as a container into ``share/``.
_FRONTEND: Path | None = find_extension_frontend(__file__, "boards")


def extension(store: BoardStore | None = None) -> ReactorExtension:
    frontend = None
    if _FRONTEND is not None and (_FRONTEND / "remoteEntry.js").is_file():
        frontend = FrontendExtension(
            directory=_FRONTEND,
            entry="remoteEntry.js",
            api_version="v1",
            kind="federated",
            remote_name="datalayer_boards",
            module="./plugin",
            plugins=[
                FrontendPlugin(
                    name="@datalayer/boards",
                    version=__version__,
                    display_name="Boards",
                    description="List, open and create boards.",
                    octicon="project",
                    required_backend_plugins=["boards"],
                ),
            ],
        )
    return ReactorExtension(
        manifest=ExtensionManifest(
            name="boards",
            version=__version__,
            display_name="Boards",
            description="Kanban boards described as data.",
            octicon="project",
            emoji="🗂️",
        ),
        plugins=[(BOARDS_PLUGIN_MANIFEST, BoardsPlugin(store))],
        frontend=frontend,
    )
