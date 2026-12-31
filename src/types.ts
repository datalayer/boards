/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * A board as data: what a `.board` file says.
 *
 * Order is the order written: the columns left to right as they are listed,
 * the cards of one column top to bottom as they are listed. Ids are stable:
 * a column and a card keep theirs when they are renamed or moved.
 *
 * @module types
 */

/** What somebody said on a card, and when. */
export type CommentSpec = {
  id: string;
  author: string;
  /** The moment, as `2026-01-31T09:30:00Z`. */
  at: string;
  text: string;
};

/** A card: in one column, with what it is about and what was said on it. */
export type CardSpec = {
  id: string;
  /** The id of the column it is in. */
  column: string;
  title: string;
  description?: string;
  tags?: string[];
  assignees?: string[];
  comments?: CommentSpec[];
};

/** A column of the board. */
export type ColumnSpec = {
  id: string;
  name: string;
};

/** What the board is. */
export type BoardMeta = {
  title: string;
  description?: string;
};

/** A board. */
export type BoardSpec = {
  board: BoardMeta;
  columns: ColumnSpec[];
  cards: CardSpec[];
};

/** Where a card goes among others: the top, the bottom, or a place counted from 1. */
export type Position = 'top' | 'bottom' | 'first' | 'last' | number;
