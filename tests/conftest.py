# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""What draws a board in a conversation (``datalayer_boards/view/``) is built by
``npm run build:view``, and a wheel carries it. A checkout that has not built
it tests the toolset with a stand-in drawing; ``test_view.py`` tests the built
one, and requires it where ``DATALAYER_BOARDS_VIEW_BUILT`` is set (the release,
which builds it first)."""

import os
from importlib import resources

import pytest

from datalayer_boards.toolset import BoardsExtension

VIEW_BUILT = (resources.files("datalayer_boards") / "view" / "view.js").is_file()
VIEW_REQUIRED = bool(os.environ.get("DATALAYER_BOARDS_VIEW_BUILT"))

STAND_IN = "window.datalayerView = { render(root, data) { root.textContent = JSON.stringify(data); } };"


@pytest.fixture(autouse=True)
def board_view(monkeypatch):
    if not VIEW_BUILT and not VIEW_REQUIRED:
        monkeypatch.setattr(BoardsExtension, "view_source", lambda self: (STAND_IN, ""))


@pytest.fixture(autouse=True)
def locks_of_the_test(tmp_path_factory, monkeypatch):
    """The locks of the folders a test writes are kept with the test, not in the person's home."""
    monkeypatch.setenv("DATALAYER_LOCKS_DIR", str(tmp_path_factory.mktemp("locks")))
