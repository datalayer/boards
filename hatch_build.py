# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""Build the JavaScript halves into ``share/`` when the wheel is built.

The wheel carries two things besides the Python package: the standalone
interface (``share/datalayer/reactor/apps/boards``) and the Module Federation
container that lets any Reactor host load the boards plugin
(``share/datalayer/reactor/extensions/boards``), and what draws a board in a
conversation (``datalayer_boards/view``, the page of ``board_show``). All are
``npm`` builds, and a wheel without them is a server with no face — so ``hatch build`` runs them
when they are missing, and only then: a checkout that ran ``make build`` first,
or a CI job that built the JavaScript in a step of its own, is not made to do
it twice. Set ``DATALAYER_BOARDS_SKIP_JS=1`` to build the wheel without either
(a Python-only development install, say).
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

from hatchling.builders.hooks.plugin.interface import BuildHookInterface

ROOT = Path(__file__).parent
APP = ROOT / "share" / "datalayer" / "reactor" / "apps" / "boards" / "index.html"
CONTAINER = ROOT / "share" / "datalayer" / "reactor" / "extensions" / "boards" / "remoteEntry.js"
# What draws a board in a conversation (`board_show`, MCP Apps): the toolset refuses to load without it.
VIEW = ROOT / "datalayer_boards" / "view" / "view.js"
HALVES = (("interface", APP), ("container", CONTAINER), ("conversation view", VIEW))


class JavaScriptBuildHook(BuildHookInterface):
    PLUGIN_NAME = "custom"

    def initialize(self, version: str, build_data: dict) -> None:  # noqa: ARG002
        # An editable install (`pip install -e .`) is a development checkout:
        # its JavaScript is built by `make`, when and if the developer wants it,
        # not by pip. Only a real wheel must carry the built halves.
        if version == "editable" or os.environ.get("DATALAYER_BOARDS_SKIP_JS"):
            return
        missing = [name for name, marker in HALVES if not marker.is_file()]
        if not missing:
            return
        npm = shutil.which("npm")
        if npm is None:
            raise RuntimeError(
                f"The wheel needs the built {' and '.join(missing)}, and npm is not "
                "on PATH to build them. Run `make build` first, or set DATALAYER_BOARDS_SKIP_JS=1."
            )
        workspace = ROOT.parent.parent.parent / "node_modules"
        if not (ROOT / "node_modules").is_dir() and not workspace.is_dir():
            subprocess.run([npm, "install"], cwd=ROOT, check=True)
        # The interface (app/) is a package of its own, never a workspace
        # member: nothing hoists its dependencies, and its bundler has to be
        # its own.
        if not (ROOT / "app" / "node_modules").is_dir():
            self.app.display_info("Installing app's dependencies ...")
            subprocess.run([npm, "install", "--no-audit", "--no-fund"], cwd=ROOT / "app", check=True)
        self.app.display_info(f"Building the {' and '.join(missing)} ...")
        subprocess.run([npm, "run", "build:all"], cwd=ROOT, check=True)
        for name, marker in HALVES:
            if not marker.is_file():
                raise RuntimeError(f"The {name} build finished but {marker} is not there.")
