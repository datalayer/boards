/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * `@datalayer/boards`: a board of columns and cards, described as data.
 *
 * The spec and its rules, the board in YAML, what is done to a board by
 * name, and the React components that draw one. A board edited by several
 * people is in `@datalayer/boards/collab`; the Reactor plugin in
 * `@datalayer/boards/plugin`.
 *
 * @module boards
 */

export type { BoardMeta, BoardSpec, CardSpec, ColumnSpec, CommentSpec, Position } from './types';
export {
  AUTHOR_MAX,
  BOARD_CONTENT_TYPE,
  BOARD_SCHEMA,
  BOARD_SUFFIX,
  CARD_TITLE_MAX,
  COLUMN_NAME_MAX,
  ID_PATTERN,
  InvalidBoard,
  LABEL_MAX,
  STARTER_COLUMNS,
  TIME_PATTERN,
  TITLE_MAX,
  boardIssues,
  checkedBoard,
  columnIdFor,
  newCardId,
  newCommentId,
  newId,
  normalizeBoard,
  now,
  slugOf,
  starterBoard,
} from './spec';
export { boardToYaml, parseBoardYaml } from './specYaml';
export {
  BoardRefusal,
  boardOutline,
  cardDetails,
  cardPlace,
  cardsOf,
  columnNames,
  findCard,
  findColumn,
  type BoardOutline,
  type CardOutline,
  type CardPlace,
} from './find';
export * as operations from './operations';
export { BoardEditor, type BoardEditorProps } from './components/BoardEditor';
export { BoardView, type BoardViewProps } from './components/BoardView';
export { BoardCard, type BoardCardProps } from './components/BoardCard';
export { BoardColumn, type BoardColumnProps } from './components/BoardColumn';
export { CardDialog, type CardDialogProps } from './components/CardDialog';
