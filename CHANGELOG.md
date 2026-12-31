<!--
  ~ Copyright (c) 2022-2026 Datalayer, Inc.
  ~
  ~ Datalayer License
-->

# Changelog

## 1.0.2

The first release made by a tag: `@datalayer/boards` to npm and `datalayer_boards`, with its interface, to PyPI.

- The Reactor plugin (`@datalayer/boards/plugin`): the boards in a sidebar list and a main view, a new-board dialog, an opener for the boards of a space, and the twenty agent tools as commands that change the board in its room.
- The interface `boards server` serves, the Boards agent beside the board, travels in the wheel, with the container other Reactor hosts load the plugin from.
- `@datalayer/loro-sync` is an optional peer, 2.5.0 or later: a board that is one person's needs none of it; a host that opens boards in rooms installs it.
- Example boards (`@datalayer/boards/examples`).

## 1.0.1

`@datalayer/boards`, published by hand.

- The board, its columns and cards dragged across columns with the pointer or the keys, the card's details with its comments, the people on the board (`BoardEditor`, `BoardView`, `@datalayer/boards/collab`).

## 1.0.0

`datalayer_boards` alone, without the interface.

- The board format: `board`, `columns` and `cards` in a `.board` file (YAML), its JSON Schema, and the same checks with the same sentences in Python (`datalayer_boards`) and TypeScript (`@datalayer/boards`).
- A board as a Loro document (kind `board`): a card or a column moved is one operation, comments are appended, descriptions merge.
- `datalayer_boards`: `load_board`, `dump_board`, `board_issues`, the `Board` models, the operations of `datalayer_boards.ops`, a store of `.board` files, the `/boards` API, the rooms of the local server, and the `boards` command group (`server`, `new`, `check`, `ls`, `show`, `delete`, `about`).
- Twenty agent tools, from `boards_get_board` to `boards_move_card_right`, declared once and served by both packages.
