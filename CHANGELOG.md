<!--
  ~ Copyright (c) 2022-2026 Datalayer, Inc.
  ~
  ~ Datalayer License
-->

# Changelog

## 1.0.0

- The board format: `board`, `columns` and `cards` in a `.board` file (YAML), its JSON Schema, and the same checks with the same sentences in Python (`datalayer_boards`) and TypeScript (`@datalayer/boards`).
- A board as a Loro document (kind `board`): a card or a column moved is one operation, comments are appended, descriptions merge.
- `datalayer_boards`: `load_board`, `dump_board`, `board_issues`, the `Board` models, the operations of `datalayer_boards.ops`, a store of `.board` files, the `/boards` API, the rooms of the local server, and the `boards` command group (`server`, `new`, `check`, `ls`, `show`, `delete`, `about`).
- `@datalayer/boards`: the board, its columns and cards dragged across columns, the card's details with its comments, the people on the board, and the Reactor plugin.
- Twenty agent tools, from `boards_get_board` to `boards_move_card_right`, declared once and served by both packages.
