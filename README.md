<!--
  ~ Copyright (c) 2022-2026 Datalayer, Inc.
  ~
  ~ Datalayer License
-->

[![Datalayer](https://images.datalayer.io/legacy/datalayer-25.svg)](https://datalayer.ai)

# 🗂️ Datalayer Boards

Kanban boards, described as data and edited together: columns, cards, tags,
assignees and comments in one YAML file, a React board with cards dragged
across columns, a [Loro](https://loro.dev) document that keeps everybody on
the same board, and the tools an agent moves cards with.

Two packages, one version:

| Package            | Registry | What it is                                                                                         |
| ------------------ | -------- | -------------------------------------------------------------------------------------------------- |
| `datalayer_boards` | PyPI     | The board format in Python, a store of `.board` files, the API, the rooms, the `boards` command    |
| `@datalayer/boards` | npm      | The board format in TypeScript, the Loro binding, the React components, the Reactor plugin and its agent tools |

## A board is a file

```yaml
board:
  title: Product launch
  description: What it takes to ship the spring release.
columns:
  - id: backlog
    name: Backlog
  - id: doing
    name: In progress
  - id: done
    name: Done
cards:
  - id: card-video
    column: backlog
    title: Record the demo video
    description: |-
      Two minutes, no voice-over.
      Show a card moving across the board.
    tags:
      - marketing
    assignees:
      - Ada
    comments:
      - id: m-1
        author: Grace
        at: 2026-03-02T09:30:00Z
        text: Use the launch board as the example.
```

- **Order is the order written.** Columns read left to right as listed; the
  cards of a column top to bottom as listed. There is no `order` number to
  keep in step.
- **Ids are stable.** A column and a card keep their id when renamed or moved.
  An id is lowercase letters, digits, `-` and `_`.
- **Nothing else is allowed.** An unknown key, a card in a column that does not
  exist, an id used twice: the file is refused, with a sentence that says
  where (`` `cards[0].column` names no column: `doing`. ``). Both packages say
  the same sentence for the same file.
- The rules are also a JSON Schema: `src/board.schema.json`
  (`board_schema()` in Python, `BOARD_SCHEMA` in TypeScript).

A file is always written the same way: `board`, `columns`, `cards`; the cards
grouped by column; what is empty left out.

## Installation

```bash
pip install datalayer_boards
datalayer boards server              # http://127.0.0.1:8798, opens the browser
datalayer boards server plan.board   # load a board file and open it directly
datalayer boards new plan.board      # a new board: three columns, no card (or `new team/plan` in the store)
datalayer boards check plan.board    # whether a file is a board; every reason it is not
datalayer boards ls
datalayer boards show team/plan
datalayer boards about
```

Installing the package adds a `boards` group to the Datalayer CLI through the
reactor's `datalayer.cli` entry-point group; `boards` is the same group on its
own. `server` runs the boards API (`/boards`, `.board` files on disk, under
`~/.datalayer/boards` or `--boards-dir`), the rooms boards are edited in, and
the interface: a [Reactor](https://reactor.datalayer.tech) application with
an agent beside the board. The agent gets a code sandbox (a Jupyter kernel in
the folder the command runs in; `--no-sandbox` to leave it out) and an MCP
server at `/mcp` with the file tools of that folder.

The store keeps backups (`.backups/`) and the rooms of open boards
(`.rooms/`) in the folder of boards, unless a state directory is named:
`boards server --state-dir <dir>`, or `DATALAYER_BOARDS_STATE_DIR` for every
command. With one, the folder holds its `.board` files and nothing else,
which suits a folder under version control.

Every write takes the folder's lock, so two processes on one folder (a
server, a command, an agent) wait for each other. The lock file is not in
the folder: it is in `~/.datalayer/locks/boards` (or under
`DATALAYER_LOCKS_DIR`), named from the folder's real path, so every process
meets the same one whatever state directory it was given.

An agent outside the page (a terminal, an editor) asks the same server for
the `boards` toolset, at `/mcp?boards`: `board_list`, `board_read`,
`board_read_card`, `board_create_card`, `board_update_card`,
`board_move_card`, `board_move_card_right`, `board_move_card_left`,
`board_reorder_card`, `board_set_tags`, `board_add_comment`, the column
tools and `board_get_presence`. They work in the board's room: what the
agent changes, the people who have the board open see at once, and the
server writes the `.board` file from the room. The toolset is the entry point
`datalayer-boards` of the group `reactor.mcp.extensions`
(`datalayer_boards.toolset`), so any `reactor_mcp_server` host serves it; the
Datalayer MCP server does, for the boards of a Space.

`board_show` draws the board in the conversation, where the agent's client is
a host of MCP Apps: the columns with their cards, a card opened with its
description and comments, a fresh read on *Refresh*. The page
(`ui://datalayer-boards/view.html`) is one document built by
`npm run build:view` into `datalayer_boards/view/` and carried by the wheel;
it fetches nothing, joins no room and writes every text of the board as
text. Nothing is edited there.

```bash
npm install @datalayer/boards
```

```tsx
import { BoardEditor } from '@datalayer/boards';
import { parseBoardYaml } from '@datalayer/boards';

<BoardEditor defaultValue={parseBoardYaml(text)} onChange={(board) => save(board)} />;
```

## In Python

```python
from datalayer_boards import Board, load_board, dump_board, board_issues
from datalayer_boards import ops

spec = load_board(open("plan.board", "rb").read())      # checked; InvalidBoard says why not
spec, card = ops.create_card(spec, column="Backlog", title="Write the guide", tags=["docs"])
spec, _ = ops.move_card(spec, card, "In progress")      # by the column's name
spec, _ = ops.move_card_right(spec, card)
open("plan.board", "w").write(dump_board(spec))

board = Board.from_spec(spec)                            # typed (pydantic)
board.cards_of("done")
```

Every operation of `datalayer_boards.ops` answers a new board and refuses in
a sentence (`BoardRefusal`): an unknown column lists the names
(`There is no column "Shipped". The columns are: Backlog, In progress, Done.`).

## Edited together

An open board is a Loro document, in a room of
[`loro-sync`](https://github.com/datalayer/loro-sync) (kind `board`):

- `meta`, a map: `{kind: 'board', schema: 1}`;
- `board`, a tree: the root is the board (`title`, `description`), its
  children the columns (`id`, `name`), a column's children its cards (`id`,
  `title`, `description` as text, `tags`, `assignees`, `comments` as a list).

So a card moved, within its column or across, is **one operation**, and so is
a column moved, a comment added, a rename, a change of tags. Two people who
move the same card end with it in one place; comments added by two people
are both kept; two people typing in one description merge. Nothing rewrites
the board: what travels is the operation, a few dozen bytes.

`datalayer_boards.model` (`seed_board`, `board_of`) and
`@datalayer/boards/collab` (`BoardBinding`) read and write the same schema.
The local server keeps a room per open board at the addresses Datalayer's
Spacer uses (`GET /api/spacer/v1/sync/board/{id}` is the door,
`/api/spacer/v1/sync/ws/board/{id}` the room) and writes the `.board` file
from the room a moment after each pause.

## The agent's tools

The plugin contributes one bundle (`src/plugin/agentTools.json`, served by
the Python half too) of twenty tools. A column is named by its name, a card
by its id or its title.

| Tool | What it does |
| --- | --- |
| `boards_list_boards` | Every board: id, title, columns, cards |
| `boards_get_board` | A board, compact: columns and the cards in each |
| `boards_create_board`, `boards_update_board`, `boards_delete_board` | A board, its title and description |
| `boards_get_card` | One card, with its description and comments |
| `boards_create_card`, `boards_update_card`, `boards_delete_card` | A card |
| `boards_move_card` | A card to a column, by the column's name |
| `boards_move_card_right`, `boards_move_card_left` | A card to the neighbour column |
| `boards_reorder_card` | A card up or down in its column |
| `boards_set_tags`, `boards_add_comment` | Tags, and a comment with its author and time |
| `boards_add_column`, `boards_rename_column`, `boards_move_column`, `boards_delete_column` | Columns |
| `boards_open_board` | Show a board on the person's screen |

On a page the tools run on the open board, each as one operation in its room;
on a server they change the board's file.

## Development

```bash
make install     # pip install -e ".[test]"
make test        # vitest and pytest
make typecheck
make build       # lib/, the interface and the container into share/
```

The shared fixtures (`fixtures/valid`, `fixtures/invalid`) are read by the
tests of both packages: a board one accepts, the other accepts; a file one
refuses, the other refuses with the same sentence.

See [RELEASE.md](RELEASE.md) for a release.
