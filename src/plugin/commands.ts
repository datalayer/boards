/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/** The ids of the plugin's commands, for a host that binds or lists them itself. */
export const BOARDS_COMMANDS = {
  list: 'boards.list',
  create: 'boards.new',
  remove: 'boards.delete',
  open: 'boards.open',
} as const;

/**
 * The plugin's data as commands: what an agent reads and changes boards
 * with. Each takes an argument and answers with a value; `agentTools.json`
 * names each as a tool (`boards_move_card` is `boards.moveCard`). The Python
 * package registers the same ids on a board's file.
 */
export const BOARDS_DATA_COMMANDS = {
  listBoards: 'boards.listBoards',
  getBoard: 'boards.getBoard',
  createBoard: 'boards.createBoard',
  updateBoard: 'boards.updateBoard',
  deleteBoard: 'boards.deleteBoard',
  getCard: 'boards.getCard',
  createCard: 'boards.createCard',
  updateCard: 'boards.updateCard',
  deleteCard: 'boards.deleteCard',
  moveCard: 'boards.moveCard',
  moveCardRight: 'boards.moveCardRight',
  moveCardLeft: 'boards.moveCardLeft',
  reorderCard: 'boards.reorderCard',
  setTags: 'boards.setTags',
  addComment: 'boards.addComment',
  addColumn: 'boards.addColumn',
  renameColumn: 'boards.renameColumn',
  moveColumn: 'boards.moveColumn',
  deleteColumn: 'boards.deleteColumn',
} as const;
