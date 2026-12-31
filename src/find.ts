/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * Finding things in a board by what people call them, and answering in a
 * sentence when there is nothing by that name. A column is named by its name
 * (any case) or its id; a card by its id, or by its title when one card only
 * has it. A position is `top`, `bottom` or a number counted from 1.
 *
 * The sentences are word for word `datalayer_boards.ops`'s.
 *
 * @module find
 */

import type { BoardSpec, CardSpec, ColumnSpec } from './types';

/** An operation that cannot be done, in a sentence somebody can act on. */
export class BoardRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BoardRefusal';
  }
}

export const columnNames = (spec: BoardSpec): string => {
  const names = spec.columns.map(column => column.name).join(', ');
  return names ? `The columns are: ${names}.` : 'The board has no column yet.';
};

const fold = (text: string): string => text.toLowerCase();

/** The column called `name` (its name in any case, or its id), or a refusal that lists the names. */
export const findColumn = (spec: BoardSpec, name: unknown): ColumnSpec => {
  const wanted = typeof name === 'string' ? name.trim() : '';
  if (!wanted) {
    throw new BoardRefusal(`Which column? ${columnNames(spec)}`);
  }
  const found =
    spec.columns.find(column => column.id === wanted) ??
    spec.columns.find(column => fold(column.name) === fold(wanted));
  if (!found) {
    throw new BoardRefusal(`There is no column "${wanted}". ${columnNames(spec)}`);
  }
  return found;
};

/** The card with this id, or the one card with this title; a refusal otherwise. */
export const findCard = (spec: BoardSpec, card: unknown): CardSpec => {
  const wanted = typeof card === 'string' ? card.trim() : '';
  if (!wanted) {
    throw new BoardRefusal('Which card? Pass its id, or its title.');
  }
  const byId = spec.cards.find(each => each.id === wanted);
  if (byId) {
    return byId;
  }
  const titled = spec.cards.filter(each => fold(each.title) === fold(wanted));
  if (titled.length === 1) {
    return titled[0];
  }
  if (titled.length > 1) {
    throw new BoardRefusal(
      `"${wanted}" is the title of ${titled.length} cards: use an id (${titled.map(each => each.id).join(', ')}).`,
    );
  }
  throw new BoardRefusal(`There is no card "${wanted}".`);
};

/** The cards of a column, top to bottom. */
export const cardsOf = (spec: BoardSpec, column: string): CardSpec[] =>
  spec.cards.filter(card => card.column === column);

const said = (value: unknown): string => (typeof value === 'string' ? `'${value}'` : String(value));

/** The 0-based index a position names among `count` others (`count` itself is the end). */
export const indexFor = (position: unknown, count: number, what: string): number => {
  if (position === undefined || position === null || position === 'bottom' || position === 'last') {
    return count;
  }
  if (position === 'top' || position === 'first') {
    return 0;
  }
  if (typeof position !== 'number' || !Number.isInteger(position) || position < 1) {
    throw new BoardRefusal(`A position is \`top\`, \`bottom\` or a number from 1: ${said(position)} is none of them.`);
  }
  if (position > count + 1) {
    throw new BoardRefusal(`There is no position ${position}: ${what} ${count + 1} at most.`);
  }
  return position - 1;
};

/** A text argument, trimmed; a refusal when it is empty or too long. */
export const textOf = (value: unknown, what: string, most?: number): string => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new BoardRefusal(`${what} is a text, not empty.`);
  }
  const text = value.trim();
  if (most !== undefined && [...text].length > most) {
    throw new BoardRefusal(`${what} is ${most} characters at most.`);
  }
  return text;
};

/** A list of labels (tags, assignees): trimmed, each once. */
export const labelsOf = (value: unknown, what: string, most: number): string[] => {
  if (!Array.isArray(value) || !value.every(each => typeof each === 'string')) {
    throw new BoardRefusal(`\`${what}\` is a list of texts.`);
  }
  const out: string[] = [];
  for (const each of value as string[]) {
    const label = each.trim();
    if (!label || [...label].length > most) {
      throw new BoardRefusal(`Each of \`${what}\` is a text of 1 to ${most} characters.`);
    }
    if (!out.includes(label)) {
      out.push(label);
    }
  }
  return out;
};

/** Where a card is: its column's name, and its position from the top, from 1. */
export type CardPlace = { id: string; title: string; column: string; position: number };

export const cardPlace = (spec: BoardSpec, cardId: string): CardPlace => {
  const card = spec.cards.find(each => each.id === cardId) as CardSpec;
  const column = spec.columns.find(each => each.id === card.column) as ColumnSpec;
  const position = cardsOf(spec, column.id).findIndex(each => each.id === cardId) + 1;
  return { id: cardId, title: card.title, column: column.name, position };
};

export type CardOutline = { id: string; title: string; tags?: string[]; assignees?: string[]; comments?: number };
export type BoardOutline = {
  title: string;
  description?: string;
  columns: { id: string; name: string; cards: CardOutline[] }[];
};

/**
 * A board, compact: what an agent reads before it changes anything.
 * Descriptions and comments are left out (their count is said); `cardDetails`
 * has them.
 */
export const boardOutline = (spec: BoardSpec): BoardOutline => {
  const byColumn = new Map<string, CardOutline[]>(spec.columns.map(column => [column.id, []]));
  for (const card of spec.cards) {
    const row: CardOutline = { id: card.id, title: card.title };
    if (card.tags?.length) {
      row.tags = card.tags;
    }
    if (card.assignees?.length) {
      row.assignees = card.assignees;
    }
    if (card.comments?.length) {
      row.comments = card.comments.length;
    }
    byColumn.get(card.column)?.push(row);
  }
  const out: BoardOutline = { title: spec.board.title, columns: [] };
  if (spec.board.description) {
    out.description = spec.board.description;
  }
  out.columns = spec.columns.map(column => ({
    id: column.id,
    name: column.name,
    cards: byColumn.get(column.id) ?? [],
  }));
  return out;
};

/** One card, whole, with where it is. */
export const cardDetails = (spec: BoardSpec, card: unknown): CardSpec & Omit<CardPlace, 'id'> => {
  const found = findCard(spec, card);
  const { column, position } = cardPlace(spec, found.id);
  return { ...found, column, position };
};
