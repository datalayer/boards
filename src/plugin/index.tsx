/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * `@datalayer/boards/plugin`: boards in any Reactor shell.
 *
 * The plugin adds three things to a host built on `@datalayer/reactor`:
 *
 * - **a list** of the boards, in the sidebar slot, with a "New board" button;
 * - **a view** that shows the open board (the same `BoardView` every host
 *   draws) in the main slot, and joins the shell's view selector as
 *   "Boards";
 * - **commands**: show the list, start a new board, open one; and the
 *   boards' data as commands too (read a board, create, move and change
 *   cards, comment, add and move columns), each answering with a value.
 *   What an agent may call is declared as one `AgentTools` bundle, by this
 *   plugin: no agent's own specification names a board tool.
 *
 * And it opens the boards of the reader's spaces: it contributes an opener
 * for `board` artifacts to the reactor's `ArtifactOpeners` point. With
 * `spaces` configured such a board is edited in its room on the space's
 * service, with whoever else has it open.
 *
 * Every command changes the board in its room, as one small operation: a
 * card moved by an agent moves on the screen of everybody who has the board
 * open, at once.
 *
 * @module plugin
 */

import type { JSX } from 'react';
import {
  AgentTools,
  ArtifactOpeners,
  contribution,
  definePlugin,
  type ArtifactOpener,
} from '@datalayer/reactor';
import type { ReactorReactOutput } from '@datalayer/reactor/react';
import type { BoardUser } from '../collab/presence';
import type { SpaceBoardRooms } from '../collab/spaceRooms';
import { boardOutline, cardDetails, type BoardOutline, type CardPlace } from '../find';
import * as operations from '../operations';
import { BOARDS_AGENT_TOOLS } from './agentTools';
import { BoardDialogs } from './BoardDialogs';
import { BoardList } from './BoardList';
import { BoardsView } from './BoardsView';
import { BOARDS_COMMANDS, BOARDS_DATA_COMMANDS } from './commands';
import { ShellView } from './points';
import {
  beginDelete,
  beginNewBoard,
  boardFor,
  closeBoard,
  configureBoardsBackend,
  configureBoardsUser,
  configureSpaceBoardRooms,
  createBoard,
  getBoardsState,
  loadBoardsFromBackend,
  openBoard,
  openSpaceBoard,
  removeBoard,
  type BoardEntry,
  type NewBoardInput,
} from './store';

export const BOARDS_PLUGIN_NAME = '@datalayer/boards';

/** Who writes a comment when the command names nobody: the agent, not the person at the screen. */
export const DEFAULT_AUTHOR = 'Agent';

type Argument = Record<string, unknown> | undefined;
type Done<T> = { ok: true; board: string } & T;

/** A board in a list, as the Python package answers it. */
const summary = (entry: BoardEntry): Record<string, unknown> => ({
  id: entry.id,
  title: entry.title,
  description: entry.description ?? null,
  columns: entry.columns,
  cards: entry.cards,
  source: entry.source,
});

/** The boards of a space, opened here: see `openSpaceBoard`. */
export const BOARDS_ARTIFACT_OPENER: ArtifactOpener = {
  types: ['board'],
  label: 'Open in Boards',
  octicon: 'project',
  open: async request => {
    await openSpaceBoard(request);
  },
};

export type BoardsPluginConfig = {
  /** Where the list renders. */
  listSlot: string;
  /** Its place among that slot's components; lower first. */
  listOrder: number;
  /** Where the open board renders. */
  slot: string;
  /** Where the dialogs mount; a slot the host renders once, at the root. */
  dialogSlot: string;
  /** The boards server (`boards server`) serving `/boards` and the rooms; '' for the page's own origin; none for a host without one. */
  backendUrl?: string;
  /** What makes the boards of a space rooms (`datalayerBoardRooms` for the Datalayer spaces). */
  spaces?: SpaceBoardRooms;
  /** Who the person here is in a room, and on the comments they write. */
  user?: () => BoardUser;
  /** Whether to contribute a "Boards" view to the shell's selector. */
  shellView: boolean;
  /** Its place in the selector. */
  shellViewOrder: number;
  /** Keystrokes. Empty disables one. */
  keybindings: Record<keyof typeof BOARDS_COMMANDS, string>;
};

export const BoardsPlugin = definePlugin<BoardsPluginConfig, unknown, ReactorReactOutput>({
  name: BOARDS_PLUGIN_NAME,
  version: '1.0.0',
  displayName: 'Boards',
  description: 'Boards of columns and cards: list them, open one, move its cards, with the people who have it open.',
  octicon: 'project',
  emoji: '\u{1F4CB}',
  config: {
    listSlot: 'sidebar',
    listOrder: 0,
    slot: 'main',
    dialogSlot: 'root',
    backendUrl: undefined,
    shellView: true,
    shellViewOrder: 45,
    keybindings: {
      list: 'Mod+Shift+B',
      create: '',
      // Open and delete take an argument, which a keystroke cannot carry.
      open: '',
      remove: '',
    },
  },
  contributes: [
    contribution(AgentTools, BOARDS_AGENT_TOOLS, { id: 'boards' }),
    contribution(ArtifactOpeners, BOARDS_ARTIFACT_OPENER, { id: 'boards' }),
  ],
  register: ({ config, registerCommand }) => {
    /** A change of a card: done on the board the argument names, answered with where the card is. */
    const placed = (id: string, name: string, description: string, change: (board: Parameters<typeof operations.moveCard>[0], a: Record<string, unknown>) => CardPlace) =>
      registerCommand<Argument, Done<{ card: CardPlace }>>({
        id,
        name,
        description,
        category: 'Boards',
        execute: async argument => {
          const { id: board, board: binding } = await boardFor(argument);
          return { ok: true, board, card: change(binding, argument ?? {}) };
        },
      });
    /** A change of a column: answered with the columns, left to right. */
    const columned = (id: string, name: string, description: string, change: (board: Parameters<typeof operations.moveCard>[0], a: Record<string, unknown>) => operations.ColumnsAnswer) =>
      registerCommand<Argument, Done<operations.ColumnsAnswer>>({
        id,
        name,
        description,
        category: 'Boards',
        execute: async argument => {
          const { id: board, board: binding } = await boardFor(argument);
          return { ok: true, board, ...change(binding, argument ?? {}) };
        },
      });

    const undo = [
      registerCommand<void, { ok: true; boards: Record<string, unknown>[] }>({
        id: BOARDS_COMMANDS.list,
        name: 'Show the boards',
        description: 'Close the open board and show the list',
        category: 'Boards',
        emoji: '\u{1F4CB}',
        keybinding: config.keybindings.list || undefined,
        execute: () => {
          closeBoard();
          return { ok: true, boards: getBoardsState().entries.map(summary) };
        },
      }),
      registerCommand<void>({
        id: BOARDS_COMMANDS.create,
        name: 'New board',
        description: 'Start a board with three columns',
        category: 'Boards',
        keybinding: config.keybindings.create || undefined,
        execute: () => beginNewBoard(),
      }),
      registerCommand<{ id?: string } | undefined>({
        id: BOARDS_COMMANDS.remove,
        name: 'Delete the board',
        description: 'Remove the open board, or the one named, after asking',
        category: 'Boards',
        keybinding: config.keybindings.remove || undefined,
        execute: argument => beginDelete(argument?.id),
      }),
      registerCommand<{ id?: string; card?: string } | undefined, { ok: boolean; id?: string; error?: string }>({
        id: BOARDS_COMMANDS.open,
        name: 'Open a board',
        description: 'Show a board on the screen by id, optionally with one of its cards open',
        category: 'Boards',
        keybinding: config.keybindings.open || undefined,
        // Answers rather than throws: the palette calls this with nothing, and an agent reads `error` as readily.
        execute: async argument => {
          const id = typeof argument?.id === 'string' ? argument.id : '';
          if (!id) {
            return { ok: false, error: 'Which board? Pass its `id`, as listed by boards_list_boards.' };
          }
          try {
            await openBoard(id, typeof argument?.card === 'string' ? argument.card : undefined);
            return { ok: true, id };
          } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) };
          }
        },
      }),

      registerCommand<void, Record<string, unknown>[]>({
        id: BOARDS_DATA_COMMANDS.listBoards,
        name: 'List the boards',
        description: 'Every board: id, title, columns, cards',
        category: 'Boards',
        execute: () => getBoardsState().entries.map(summary),
      }),
      registerCommand<Argument, { id: string } & BoardOutline>({
        id: BOARDS_DATA_COMMANDS.getBoard,
        name: 'Read a board',
        description: "A board's columns and cards, compact",
        category: 'Boards',
        execute: async argument => {
          const { id, board } = await boardFor(argument);
          return { id, ...boardOutline(board.read()) };
        },
      }),
      registerCommand<NewBoardInput | undefined, { ok: true; id: string } & BoardOutline>({
        id: BOARDS_DATA_COMMANDS.createBoard,
        name: 'Create a board',
        description: 'A board under a slug, with a title',
        category: 'Boards',
        execute: async argument => {
          const id = await createBoard(argument ?? {});
          const { board } = await boardFor({ id });
          return { ok: true, id, ...boardOutline(board.read()) };
        },
      }),
      registerCommand<Argument, Done<{ title: string }>>({
        id: BOARDS_DATA_COMMANDS.updateBoard,
        name: 'Change a board',
        description: "A board's title or description",
        category: 'Boards',
        execute: async argument => {
          const { id, board } = await boardFor(argument);
          return { ok: true, board: id, ...operations.updateBoard(board, argument ?? {}) };
        },
      }),
      registerCommand<{ id?: string } | undefined, { ok: true; id: string }>({
        id: BOARDS_DATA_COMMANDS.deleteBoard,
        name: 'Delete a board now',
        description: 'Remove a board by id, without asking',
        category: 'Boards',
        execute: async argument => {
          const id = typeof argument?.id === 'string' ? argument.id : '';
          if (!id) {
            throw new Error('Which board? Pass its `id`, as listed by boards_list_boards: a board is not deleted by being the open one.');
          }
          if (!(await removeBoard(id))) {
            throw new Error(`There is no board ${id}.`);
          }
          return { ok: true, id };
        },
      }),
      registerCommand<Argument, ReturnType<typeof cardDetails>>({
        id: BOARDS_DATA_COMMANDS.getCard,
        name: 'Read a card',
        description: 'One card, with its description and comments',
        category: 'Boards',
        execute: async argument => cardDetails((await boardFor(argument)).board.read(), argument?.card),
      }),
      placed(BOARDS_DATA_COMMANDS.createCard, 'Add a card', "A card in a column, by the column's name", (board, a) =>
        operations.createCard(board, a as operations.CreateCardInput),
      ),
      placed(BOARDS_DATA_COMMANDS.updateCard, 'Change a card', "A card's title, description, tags or assignees", (board, a) =>
        operations.updateCard(board, a.card, a),
      ),
      registerCommand<Argument, Done<{ deleted: string }>>({
        id: BOARDS_DATA_COMMANDS.deleteCard,
        name: 'Remove a card',
        description: 'A card, with its comments',
        category: 'Boards',
        execute: async argument => {
          const { id, board } = await boardFor(argument);
          return { ok: true, board: id, deleted: operations.deleteCard(board, argument?.card) };
        },
      }),
      placed(BOARDS_DATA_COMMANDS.moveCard, 'Move a card', "A card to a column, by the column's name", (board, a) =>
        operations.moveCard(board, a.card, a.column, a.position),
      ),
      placed(BOARDS_DATA_COMMANDS.moveCardRight, 'Move a card right', 'A card to the column on the right', (board, a) =>
        operations.moveCardRight(board, a.card),
      ),
      placed(BOARDS_DATA_COMMANDS.moveCardLeft, 'Move a card left', 'A card to the column on the left', (board, a) =>
        operations.moveCardLeft(board, a.card),
      ),
      placed(BOARDS_DATA_COMMANDS.reorderCard, 'Reorder a card', 'A card up or down in its column', (board, a) =>
        operations.reorderCard(board, a.card, a.position),
      ),
      registerCommand<Argument, Done<{ card: string; tags: string[] }>>({
        id: BOARDS_DATA_COMMANDS.setTags,
        name: "Set a card's tags",
        description: "The whole list of a card's tags",
        category: 'Boards',
        execute: async argument => {
          const { id, board } = await boardFor(argument);
          return { ok: true, board: id, ...operations.setTags(board, argument?.card, argument?.tags) };
        },
      }),
      registerCommand<Argument, Done<{ card: string; comment: string; comments: number }>>({
        id: BOARDS_DATA_COMMANDS.addComment,
        name: 'Comment on a card',
        description: 'A comment, with its author and time',
        category: 'Boards',
        execute: async argument => {
          const { id, board } = await boardFor(argument);
          const author = argument?.author ?? DEFAULT_AUTHOR;
          return { ok: true, board: id, ...operations.addComment(board, argument?.card, argument?.text, author) };
        },
      }),
      columned(BOARDS_DATA_COMMANDS.addColumn, 'Add a column', 'A column, on the right unless told otherwise', (board, a) =>
        operations.addColumn(board, a.name, a.position),
      ),
      columned(BOARDS_DATA_COMMANDS.renameColumn, 'Rename a column', 'Another name for a column', (board, a) =>
        operations.renameColumn(board, a.column, a.name),
      ),
      columned(BOARDS_DATA_COMMANDS.moveColumn, 'Move a column', 'A column, with its cards', (board, a) =>
        operations.moveColumn(board, a.column, a.position),
      ),
      columned(BOARDS_DATA_COMMANDS.deleteColumn, 'Remove a column', 'A column; its cards moved or removed', (board, a) =>
        operations.deleteColumn(board, a.column, { moveCardsTo: a.move_cards_to, deleteCards: a.delete_cards === true }),
      ),
    ];
    return () => undo.forEach(fn => fn());
  },
  build: ({ config, contribute }) => {
    if (config.shellView) {
      contribute(ShellView, { id: 'boards', title: 'Boards', order: config.shellViewOrder }, { id: 'boards-view' });
    }
    // Configured here rather than in `register`: the platform builds every
    // startup plugin before it registers any, and the fetch below needs the address.
    configureBoardsBackend(config.backendUrl);
    configureSpaceBoardRooms(config.spaces);
    configureBoardsUser(config.user);
    // Unawaited: the list renders empty and fills, rather than the platform waiting on a server.
    void loadBoardsFromBackend();
    return {
      components: [
        { id: 'boards-list', slot: config.listSlot, order: config.listOrder, Component: BoardList as () => JSX.Element },
        { id: 'boards-view', slot: config.slot, Component: BoardsView as () => JSX.Element },
        { id: 'boards-dialogs', slot: config.dialogSlot, Component: BoardDialogs as () => JSX.Element | null },
      ],
    };
  },
});

export { ShellView } from './points';
export { BOARDS_COMMANDS, BOARDS_DATA_COMMANDS } from './commands';
export { BOARDS_AGENT_TOOLS } from './agentTools';
export { BoardList } from './BoardList';
export { BoardsView } from './BoardsView';
export { BoardDialogs, DeleteBoardDialog, NewBoardDialog } from './BoardDialogs';
export * from './store';
export default BoardsPlugin;
