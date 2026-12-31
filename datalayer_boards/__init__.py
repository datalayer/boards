# Copyright (c) 2022-2026 Datalayer, Inc.
#
# Datalayer License

"""Datalayer Boards: kanban boards described as data, served by one command."""

from .__version__ import __version__
from .api import build_boards_router
from .extension import BoardsPlugin, extension
from .host import APP_NAME, create_app, main, ui_directory
from .model import BOARD_KIND, BoardModel, board_doc, board_of, seed_board
from .ops import BoardRefusal
from .spec import (
    BOARD_CONTENT_TYPE,
    BOARD_SUFFIX,
    Board,
    BoardMeta,
    Card,
    Column,
    Comment,
    InvalidBoard,
    board_issues,
    board_schema,
    checked_board,
    dump_board,
    load_board,
    normalize_board,
    starter_board,
)
from .storage import BoardRecord, BoardStore

__all__ = [
    "APP_NAME",
    "BOARD_CONTENT_TYPE",
    "BOARD_KIND",
    "BoardModel",
    "BOARD_SUFFIX",
    "__version__",
    "Board",
    "BoardMeta",
    "BoardRecord",
    "BoardRefusal",
    "BoardStore",
    "BoardsPlugin",
    "Card",
    "Column",
    "Comment",
    "InvalidBoard",
    "board_doc",
    "board_issues",
    "board_of",
    "board_schema",
    "build_boards_router",
    "checked_board",
    "create_app",
    "dump_board",
    "extension",
    "load_board",
    "main",
    "normalize_board",
    "seed_board",
    "starter_board",
    "ui_directory",
]
