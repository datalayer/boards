/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * What is done to a board by name: each operation finds the column by its
 * name and the card by its id or title, checks what it is given, and makes
 * the one change in the board's document (`BoardBinding`), or refuses in a
 * sentence (`BoardRefusal`).
 *
 * The same operations, names and sentences as `datalayer_boards.ops`, which
 * runs them on a board's file where there is no room.
 *
 * @module operations
 */

import type { BoardBinding } from './collab/binding';
import {
  BoardRefusal,
  cardPlace,
  cardsOf,
  columnNames,
  findCard,
  findColumn,
  indexFor,
  labelsOf,
  textOf,
  type CardPlace,
} from './find';
import {
  AUTHOR_MAX,
  CARD_TITLE_MAX,
  COLUMN_NAME_MAX,
  LABEL_MAX,
  TITLE_MAX,
  columnIdFor,
  newCardId,
  newCommentId,
  now,
} from './spec';
import type { BoardSpec } from './types';

const descriptionOf = (value: unknown, what: string): string => {
  if (typeof value !== 'string') {
    throw new BoardRefusal(`${what} is a text.`);
  }
  return value;
};

const given = (value: unknown): boolean => value !== undefined && value !== null;

export type CreateCardInput = {
  column: unknown;
  title: unknown;
  description?: unknown;
  tags?: unknown;
  assignees?: unknown;
  position?: unknown;
};

/** A new card in a column, at the bottom unless a position says otherwise. Answers where it is. */
export const createCard = (board: BoardBinding, input: CreateCardInput): CardPlace => {
  const spec = board.read();
  const column = findColumn(spec, input.column);
  const id = newCardId();
  const title = textOf(input.title, "A card's `title`", CARD_TITLE_MAX);
  const description = given(input.description) ? descriptionOf(input.description, "A card's `description`") : undefined;
  const tags = given(input.tags) ? labelsOf(input.tags, 'tags', LABEL_MAX) : undefined;
  const assignees = given(input.assignees) ? labelsOf(input.assignees, 'assignees', LABEL_MAX) : undefined;
  const index = indexFor(input.position, cardsOf(spec, column.id).length, `"${column.name}" has room for`);
  board.createCard(column.id, { id, title, description, tags, assignees }, index);
  return cardPlace(board.read(), id);
};

export type UpdateCardInput = { title?: unknown; description?: unknown; tags?: unknown; assignees?: unknown };

/** Change what a card says; what is not given stays. An empty description, or an empty list, removes it. */
export const updateCard = (board: BoardBinding, card: unknown, input: UpdateCardInput): CardPlace => {
  const found = findCard(board.read(), card);
  if (!given(input.title) && !given(input.description) && !given(input.tags) && !given(input.assignees)) {
    throw new BoardRefusal('Nothing to change: pass `title`, `description`, `tags` or `assignees`.');
  }
  board.updateCard(found.id, {
    title: given(input.title) ? textOf(input.title, "A card's `title`", CARD_TITLE_MAX) : undefined,
    description: given(input.description) ? descriptionOf(input.description, "A card's `description`") : undefined,
    tags: given(input.tags) ? labelsOf(input.tags, 'tags', LABEL_MAX) : undefined,
    assignees: given(input.assignees) ? labelsOf(input.assignees, 'assignees', LABEL_MAX) : undefined,
  });
  return cardPlace(board.read(), found.id);
};

/** The whole list of a card's tags. Answers the card's id and its tags. */
export const setTags = (board: BoardBinding, card: unknown, tags: unknown): { card: string; tags: string[] } => {
  if (!given(tags)) {
    throw new BoardRefusal("Pass `tags`: the card's tags, all of them (an empty list removes them).");
  }
  const found = findCard(board.read(), card);
  const labels = labelsOf(tags, 'tags', LABEL_MAX);
  board.updateCard(found.id, { tags: labels });
  return { card: found.id, tags: labels };
};

export const deleteCard = (board: BoardBinding, card: unknown): string => {
  const found = findCard(board.read(), card);
  board.deleteCard(found.id);
  return found.id;
};

/** A card into a column, by the column's name: at the bottom unless a position says otherwise. */
export const moveCard = (board: BoardBinding, card: unknown, column: unknown, position?: unknown): CardPlace => {
  const spec = board.read();
  const found = findCard(spec, card);
  const target = findColumn(spec, column);
  const others = cardsOf(spec, target.id).filter(each => each.id !== found.id).length;
  board.moveCard(found.id, target.id, indexFor(position, others, `"${target.name}" has room for`));
  return cardPlace(board.read(), found.id);
};

const neighbour = (board: BoardBinding, card: unknown, step: 1 | -1): CardPlace => {
  const spec = board.read();
  const found = findCard(spec, card);
  const at = spec.columns.findIndex(column => column.id === found.column);
  const target = spec.columns[at + step];
  if (!target) {
    throw new BoardRefusal(
      `"${found.title}" is in "${spec.columns[at].name}", and there is no column on its ${step > 0 ? 'right' : 'left'}. ${columnNames(spec)}`,
    );
  }
  board.moveCard(found.id, target.id);
  return cardPlace(board.read(), found.id);
};

/** A card to the bottom of the column on the right of its own. */
export const moveCardRight = (board: BoardBinding, card: unknown): CardPlace => neighbour(board, card, 1);

/** A card to the bottom of the column on the left of its own. */
export const moveCardLeft = (board: BoardBinding, card: unknown): CardPlace => neighbour(board, card, -1);

/** A card to another position of its own column. */
export const reorderCard = (board: BoardBinding, card: unknown, position: unknown): CardPlace => {
  const spec = board.read();
  const found = findCard(spec, card);
  if (!given(position)) {
    throw new BoardRefusal('Where to? Pass `position`: `top`, `bottom` or a number from 1.');
  }
  const others = cardsOf(spec, found.column).length - 1;
  board.moveCard(found.id, found.column, indexFor(position, others, 'its column has room for'));
  return cardPlace(board.read(), found.id);
};

/** What somebody says on a card, after what was said before. */
export const addComment = (
  board: BoardBinding,
  card: unknown,
  text: unknown,
  author: unknown,
): { card: string; comment: string; comments: number } => {
  const found = findCard(board.read(), card);
  const comment = {
    id: newCommentId(),
    author: textOf(author, "A comment's `author`", AUTHOR_MAX),
    at: now(),
    text: textOf(text, "A comment's `text`"),
  };
  board.addComment(found.id, comment);
  return { card: found.id, comment: comment.id, comments: (found.comments?.length ?? 0) + 1 };
};

export type ColumnsAnswer = { column: string; columns: string[] };

const columnsAnswer = (spec: BoardSpec, column: string): ColumnsAnswer => ({
  column,
  columns: spec.columns.map(each => each.name),
});

const nameTaken = (spec: BoardSpec, name: string, except?: string): boolean =>
  spec.columns.some(each => each.name.toLowerCase() === name.toLowerCase() && each.id !== except);

/** A new column, on the right unless a position says otherwise. */
export const addColumn = (board: BoardBinding, name: unknown, position?: unknown): ColumnsAnswer => {
  const spec = board.read();
  const text = textOf(name, "A column's `name`", COLUMN_NAME_MAX);
  if (nameTaken(spec, text)) {
    throw new BoardRefusal(`There is already a column "${text}". ${columnNames(spec)}`);
  }
  const index = indexFor(position, spec.columns.length, 'the board has room for');
  const id = columnIdFor(text, new Set(spec.columns.map(each => each.id)));
  board.addColumn({ id, name: text }, index);
  return columnsAnswer(board.read(), id);
};

/** Another name for a column. Its id stays, and so do its cards. */
export const renameColumn = (board: BoardBinding, column: unknown, name: unknown): ColumnsAnswer => {
  const spec = board.read();
  const found = findColumn(spec, column);
  const text = textOf(name, "A column's `name`", COLUMN_NAME_MAX);
  if (nameTaken(spec, text, found.id)) {
    throw new BoardRefusal(`There is already a column "${text}". ${columnNames(spec)}`);
  }
  board.renameColumn(found.id, text);
  return columnsAnswer(board.read(), found.id);
};

/** A column to another place: `left` or `right` by one, `first`, `last`, or a number from 1. */
export const moveColumn = (board: BoardBinding, column: unknown, position: unknown): ColumnsAnswer => {
  const spec = board.read();
  const found = findColumn(spec, column);
  const at = spec.columns.findIndex(each => each.id === found.id);
  const others = spec.columns.length - 1;
  let index: number;
  if (position === 'left' || position === 'right') {
    index = at + (position === 'right' ? 1 : -1);
    if (index < 0 || index > others) {
      throw new BoardRefusal(`"${found.name}" is already the ${position === 'right' ? 'last' : 'first'} column.`);
    }
  } else if (!given(position)) {
    throw new BoardRefusal('Where to? Pass `position`: `left`, `right`, `first`, `last` or a number from 1.');
  } else {
    index = indexFor(position, others, 'the board has room for');
  }
  board.moveColumn(found.id, index);
  return columnsAnswer(board.read(), found.id);
};

/** Remove a column. Its cards go to another column (`moveCardsTo`), or go with it (`deleteCards`). */
export const deleteColumn = (
  board: BoardBinding,
  column: unknown,
  options: { moveCardsTo?: unknown; deleteCards?: boolean } = {},
): ColumnsAnswer => {
  const spec = board.read();
  const found = findColumn(spec, column);
  const held = cardsOf(spec, found.id).length;
  let target: string | undefined;
  if (held > 0) {
    if (given(options.moveCardsTo)) {
      target = findColumn(spec, options.moveCardsTo).id;
      if (target === found.id) {
        throw new BoardRefusal(`The cards of "${found.name}" cannot stay in the column that is removed.`);
      }
    } else if (options.deleteCards !== true) {
      throw new BoardRefusal(
        `"${found.name}" holds ${held} card${held === 1 ? '' : 's'}. Say where they go with \`move_cards_to\`, or pass \`delete_cards: true\`.`,
      );
    }
  }
  board.deleteColumn(found.id, target);
  return columnsAnswer(board.read(), found.id);
};

/** The board's title and description; what is not given stays. */
export const updateBoard = (board: BoardBinding, input: { title?: unknown; description?: unknown }): { title: string } => {
  if (!given(input.title) && !given(input.description)) {
    throw new BoardRefusal('Nothing to change: pass `title` or `description`.');
  }
  board.updateBoard({
    title: given(input.title) ? textOf(input.title, "A board's `title`", TITLE_MAX) : undefined,
    description: given(input.description) ? descriptionOf(input.description, "A board's `description`") : undefined,
  });
  return { title: board.read().board.title };
};
