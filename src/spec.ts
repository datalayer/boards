/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The rules of a board, checked: the same ones `board.schema.json` writes,
 * and word for word the sentences `datalayer_boards` says, so that a file
 * refused by one package is refused by the other for the same reason.
 *
 * @module spec
 */

import schema from './board.schema.json';
import type { BoardSpec, CardSpec, ColumnSpec, CommentSpec } from './types';

/** The JSON Schema of a board: the file the Python package ships too. */
export const BOARD_SCHEMA: Record<string, unknown> = schema;

/** The extension of a board file. The file holds YAML. */
export const BOARD_SUFFIX = '.board';
/** What a board is sent as. */
export const BOARD_CONTENT_TYPE = 'application/yaml';

export const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export const TITLE_MAX = 200;
export const COLUMN_NAME_MAX = 100;
export const CARD_TITLE_MAX = 300;
export const LABEL_MAX = 50;
export const AUTHOR_MAX = 100;

const BOARD_KEYS = ['board', 'columns', 'cards'];
const META_KEYS = ['title', 'description'];
const COLUMN_KEYS = ['id', 'name'];
const CARD_KEYS = ['id', 'column', 'title', 'description', 'tags', 'assignees', 'comments'];
const COMMENT_KEYS = ['id', 'author', 'at', 'text'];

const ID_RULE = 'is a lowercase id: letters, digits, `-` and `_`, 64 at most.';

/** Text that is not a board: the message says why. */
export class InvalidBoard extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidBoard';
  }
}

type Obj = Record<string, unknown>;

const isObject = (value: unknown): value is Obj =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The length of a text as Python counts it: in code points. */
const lengthOf = (text: string): number => {
  let count = 0;
  for (const _ of text) {
    count += 1;
  }
  return count;
};

const isText = (value: unknown, most?: number): value is string =>
  typeof value === 'string' && value.length >= 1 && (most === undefined || lengthOf(value) <= most);

const isId = (value: unknown): value is string => typeof value === 'string' && ID_PATTERN.test(value);

const unknown = (issues: string[], value: Obj, known: string[], where: string): void => {
  for (const key of Object.keys(value)) {
    if (!known.includes(key)) {
      issues.push(`Unknown key \`${key}\` in ${where}.`);
    }
  }
};

const labelsIssue = (value: unknown): boolean =>
  !(Array.isArray(value) && value.every(each => isText(each, LABEL_MAX)) && new Set(value).size === value.length);

/** Why `data` is not a board, a sentence each, in the order of the file. Empty for a board. */
export const boardIssues = (data: unknown): string[] => {
  if (!isObject(data)) {
    return ['A board is a mapping with `board`, `columns` and `cards`.'];
  }
  const issues: string[] = [];
  unknown(issues, data, BOARD_KEYS, 'the board');

  const meta = data.board;
  if (!isObject(meta)) {
    issues.push('`board` is a mapping with a `title`.');
  } else {
    unknown(issues, meta, META_KEYS, '`board`');
    if (!isText(meta.title, TITLE_MAX)) {
      issues.push(`\`board.title\` is a text of 1 to ${TITLE_MAX} characters.`);
    }
    if ('description' in meta && typeof meta.description !== 'string') {
      issues.push('`board.description` is a text.');
    }
  }

  const columns = data.columns;
  const columnIds = new Set<string>();
  if (!Array.isArray(columns)) {
    issues.push('`columns` is a list.');
  } else {
    columns.forEach((column: unknown, at) => {
      const where = `\`columns[${at}]\``;
      if (!isObject(column)) {
        issues.push(`${where} is a mapping with \`id\` and \`name\`.`);
        return;
      }
      unknown(issues, column, COLUMN_KEYS, where);
      const id = column.id;
      if (!isId(id)) {
        issues.push(`\`columns[${at}].id\` ${ID_RULE}`);
      } else if (columnIds.has(id)) {
        issues.push(`\`columns[${at}].id\` repeats \`${id}\`: a column id is unique.`);
      } else {
        columnIds.add(id);
      }
      if (!isText(column.name, COLUMN_NAME_MAX)) {
        issues.push(`\`columns[${at}].name\` is a text of 1 to ${COLUMN_NAME_MAX} characters.`);
      }
    });
  }

  const cards = data.cards;
  if (!Array.isArray(cards)) {
    issues.push('`cards` is a list.');
    return issues;
  }
  const cardIds = new Set<string>();
  cards.forEach((card: unknown, at) => {
    const where = `\`cards[${at}]\``;
    if (!isObject(card)) {
      issues.push(`${where} is a mapping with \`id\`, \`column\` and \`title\`.`);
      return;
    }
    unknown(issues, card, CARD_KEYS, where);
    const id = card.id;
    if (!isId(id)) {
      issues.push(`\`cards[${at}].id\` ${ID_RULE}`);
    } else if (cardIds.has(id)) {
      issues.push(`\`cards[${at}].id\` repeats \`${id}\`: a card id is unique.`);
    } else {
      cardIds.add(id);
    }
    const column = card.column;
    if (!isId(column)) {
      issues.push(`\`cards[${at}].column\` ${ID_RULE}`);
    } else if (Array.isArray(columns) && !columnIds.has(column)) {
      issues.push(`\`cards[${at}].column\` names no column: \`${column}\`.`);
    }
    if (!isText(card.title, CARD_TITLE_MAX)) {
      issues.push(`\`cards[${at}].title\` is a text of 1 to ${CARD_TITLE_MAX} characters.`);
    }
    if ('description' in card && typeof card.description !== 'string') {
      issues.push(`\`cards[${at}].description\` is a text.`);
    }
    for (const key of ['tags', 'assignees']) {
      if (key in card && labelsIssue(card[key])) {
        issues.push(`\`cards[${at}].${key}\` is a list of distinct texts of 1 to ${LABEL_MAX} characters.`);
      }
    }
    if (!('comments' in card)) {
      return;
    }
    const comments = card.comments;
    if (!Array.isArray(comments)) {
      issues.push(`\`cards[${at}].comments\` is a list.`);
      return;
    }
    const commentIds = new Set<string>();
    comments.forEach((comment: unknown, index) => {
      const here = `\`cards[${at}].comments[${index}]\``;
      if (!isObject(comment)) {
        issues.push(`${here} is a mapping with \`id\`, \`author\`, \`at\` and \`text\`.`);
        return;
      }
      unknown(issues, comment, COMMENT_KEYS, here);
      const commentId = comment.id;
      if (!isId(commentId)) {
        issues.push(`\`cards[${at}].comments[${index}].id\` ${ID_RULE}`);
      } else if (commentIds.has(commentId)) {
        issues.push(
          `\`cards[${at}].comments[${index}].id\` repeats \`${commentId}\`: a comment id is unique in its card.`,
        );
      } else {
        commentIds.add(commentId);
      }
      if (!isText(comment.author, AUTHOR_MAX)) {
        issues.push(`\`cards[${at}].comments[${index}].author\` is a text of 1 to ${AUTHOR_MAX} characters.`);
      }
      if (!(typeof comment.at === 'string' && TIME_PATTERN.test(comment.at))) {
        issues.push(`\`cards[${at}].comments[${index}].at\` is a time as \`2026-01-31T09:30:00Z\`.`);
      }
      if (!isText(comment.text)) {
        issues.push(`\`cards[${at}].comments[${index}].text\` is a text.`);
      }
    });
  });
  return issues;
};

/** `data` when it is a board; `InvalidBoard` with the first reason otherwise. */
export const checkedBoard = (data: unknown): BoardSpec => {
  const issues = boardIssues(data);
  if (issues.length > 0) {
    throw new InvalidBoard(issues[0]);
  }
  return data as BoardSpec;
};

const commentAsWritten = ({ id, author, at, text }: CommentSpec): CommentSpec => ({ id, author, at, text });

const cardAsWritten = (card: CardSpec): CardSpec => {
  const out: CardSpec = { id: card.id, column: card.column, title: card.title };
  if (card.description) {
    out.description = card.description;
  }
  if (card.tags?.length) {
    out.tags = [...card.tags];
  }
  if (card.assignees?.length) {
    out.assignees = [...card.assignees];
  }
  if (card.comments?.length) {
    out.comments = card.comments.map(commentAsWritten);
  }
  return out;
};

/**
 * A board as it is written: its keys in their order, what is empty left out,
 * and the cards grouped by column, the columns in their order. The cards of
 * a column keep the order they had. What a board says does not change.
 */
export const normalizeBoard = (spec: BoardSpec): BoardSpec => {
  const board: BoardSpec['board'] = { title: spec.board.title };
  if (spec.board.description) {
    board.description = spec.board.description;
  }
  const columns: ColumnSpec[] = spec.columns.map(({ id, name }) => ({ id, name }));
  const place = new Map(columns.map((column, at) => [column.id, at]));
  const cards = spec.cards
    .map((card, at) => ({ card, at, column: place.get(card.column) ?? place.size }))
    .sort((a, b) => a.column - b.column || a.at - b.at)
    .map(({ card }) => cardAsWritten(card));
  return { board, columns, cards };
};

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';

const random = (length: number): string => {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (const byte of bytes) {
    out += DIGITS[byte % 36];
  }
  return out;
};

/** An id for something new: `card-1x9k2f0a`. */
export const newId = (prefix: string): string => `${prefix}-${random(8)}`;
export const newCardId = (): string => newId('card');
export const newCommentId = (): string => newId('m');

/** A text as an id: `In progress` is `in-progress`. Empty when nothing of it can be one. */
export const slugOf = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/^-+|-+$/g, '');

/** The id of a new column named `name`: its slug, numbered when taken. */
export const columnIdFor = (name: string, taken: ReadonlySet<string>): string => {
  const base = slugOf(name) || 'column';
  let candidate = base;
  for (let number = 2; taken.has(candidate); number += 1) {
    candidate = `${base}-${number}`;
  }
  return candidate;
};

/** This moment, as a comment's `at` says it: UTC, to the second. */
export const now = (): string => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

/** The columns a new board starts with. */
export const STARTER_COLUMNS: readonly ColumnSpec[] = [
  { id: 'todo', name: 'To do' },
  { id: 'doing', name: 'In progress' },
  { id: 'done', name: 'Done' },
];

/** A new board: three columns, no card. */
export const starterBoard = (title: string, description = ''): BoardSpec => ({
  board: description ? { title, description } : { title },
  columns: STARTER_COLUMNS.map(column => ({ ...column })),
  cards: [],
});
