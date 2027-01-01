<!--
  ~ Copyright (c) 2022-2026 Datalayer, Inc.
  ~
  ~ Datalayer License
-->

# Changelog

## 1.0.7

- A dragged card can be dropped on the whole height of the board: on a column's name, on *Add a card*, below the column, and between two columns, where the nearest one takes it. Only the cards' own area took it, a narrow strip in an empty column, and the card went back anywhere else.

## 1.0.6

- The lock of a folder of boards is no longer a file of the folder (`.boards.lock`): it is `~/.datalayer/locks/boards/<a name made from the folder's real path>.lock` (or under `DATALAYER_LOCKS_DIR`). Every process on a folder meets the same lock, whatever state directory it was given: 1.0.5 kept the lock in the state directory, so a server given one and a command given none wrote the same folder with no lock between them. The state directory keeps the backups and the rooms. A `.boards.lock` left in a folder by an earlier version is not used and can be deleted.

## 1.0.5

- A state directory: `boards server --state-dir <dir>`, or `DATALAYER_BOARDS_STATE_DIR` for every command, names where the store keeps its lock (`.boards.lock`), its backups (`.backups/`) and the rooms of open boards (`.rooms/`). They stay in the folder of boards when none is named, as before. With one, a folder of boards holds its `.board` files only. `BoardStore(directory, state_directory)` and `create_app(state_dir=...)` take it too.

## 1.0.4

- The board's header ends with undo and redo, then the people on the board, then what the host adds (`actions`: Share), all centred on its height: the people are just before the host's buttons, as in the deck's and the spreadsheet's headers. Undo and redo were between them, and the row was aligned to its top.

## 1.0.3

- `board_update`, `board_update_card`, `board_set_tags` and `board_rename_column` are writes, not destructive: only `board_delete_card` and `board_delete_column` remove something, and a host classes a tool by its hints.
- `board_show` draws a board in a conversation, on a host of MCP Apps (the `boards` toolset, on loro-sync 2.5.1). The tool names the page `ui://datalayer-boards/view.html` and answers a sentence and the columns with their cards; the page draws them, opens a card (its description, its comments) and reads the board again, each as one call of the tool asked of the host. Its drawing has no framework and joins no room (`datalayer_boards/view/`, built by `npm run build:view`, carried by the wheel): every text of the board is written as text, nothing is fetched, nothing is moved or edited there. `boards server` serves the page with the toolset.
- `BoardEditor` and `BoardView` take `actions`: what the host adds at the end of the board's header, its own buttons (Share, Save).
- `boards server` without a built interface says the folder it looked in (`share/datalayer/reactor/apps/boards`) and the command that fills it (`npm run app:build`).

## 1.0.2

The first release made by a tag: `@datalayer/boards` to npm and `datalayer_boards`, with its interface, to PyPI.

- The Reactor plugin (`@datalayer/boards/plugin`): the boards in a sidebar list and a main view, a new-board dialog, an opener for the boards of a space, and the twenty agent tools as commands that change the board in its room.
- The interface `boards server` serves, the Boards agent beside the board, travels in the wheel, with the container other Reactor hosts load the plugin from.
- `@datalayer/loro-sync` is an optional peer, 2.5.0 or later: a board that is one person's needs none of it; a host that opens boards in rooms installs it.
- Example boards (`@datalayer/boards/examples`).
- The `boards` MCP toolset (`datalayer_boards.toolset`, entry point `datalayer-boards` in `reactor.mcp.extensions`, on loro-sync 2.5.0): `board_read`, `board_read_card`, `board_update`, `board_create_card`, `board_update_card`, `board_delete_card`, `board_move_card`, `board_move_card_right`, `board_move_card_left`, `board_reorder_card`, `board_set_tags`, `board_add_comment`, `board_add_column`, `board_rename_column`, `board_move_column`, `board_delete_column`, with `board_list` and `board_get_presence`. The tools work in the board's room with the people who have it open; a comment is signed with the caller's name. `boards server` serves them on its own rooms at `/mcp?boards`.
- `BoardModel`: a board changed in place in its Loro document, with the checks and the sentences of `datalayer_boards.ops`. A card or a column moved is one tree move, a comment one element, a description is changed only where it differs.

## 1.0.1

`@datalayer/boards`, published by hand.

- The board, its columns and cards dragged across columns with the pointer or the keys, the card's details with its comments, the people on the board (`BoardEditor`, `BoardView`, `@datalayer/boards/collab`).

## 1.0.0

`datalayer_boards` alone, without the interface.

- The board format: `board`, `columns` and `cards` in a `.board` file (YAML), its JSON Schema, and the same checks with the same sentences in Python (`datalayer_boards`) and TypeScript (`@datalayer/boards`).
- A board as a Loro document (kind `board`): a card or a column moved is one operation, comments are appended, descriptions merge.
- `datalayer_boards`: `load_board`, `dump_board`, `board_issues`, the `Board` models, the operations of `datalayer_boards.ops`, a store of `.board` files, the `/boards` API, the rooms of the local server, and the `boards` command group (`server`, `new`, `check`, `ls`, `show`, `delete`, `about`).
- Twenty agent tools, from `boards_get_board` to `boards_move_card_right`, declared once and served by both packages.
