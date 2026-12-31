/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LoroDoc } from 'loro-crdt';
import { describe, expect, it } from 'vitest';
import { normalizeBoard } from '../../spec';
import { parseBoardYaml } from '../../specYaml';
import type { BoardSpec } from '../../types';
import { BOARD_KIND, BOARD_META, BOARD_SCHEMA_VERSION, BoardBinding } from '../binding';

const launch = (): BoardSpec =>
  parseBoardYaml(readFileSync(resolve(__dirname, '../../../fixtures/valid/launch.board'), 'utf8'));

const seeded = (): BoardBinding => {
  const board = new BoardBinding(new LoroDoc());
  board.seed(launch());
  return board;
};

/** Another person's copy of the same room. */
const copyOf = (board: BoardBinding): BoardBinding => {
  const doc = new LoroDoc();
  doc.import(board.doc.export({ mode: 'snapshot' }));
  return new BoardBinding(doc);
};

/** Everything each wrote reaches the other. */
const sync = (a: BoardBinding, b: BoardBinding): void => {
  const fromA = a.doc.export({ mode: 'update', from: b.doc.version() });
  const fromB = b.doc.export({ mode: 'update', from: a.doc.version() });
  b.doc.import(fromA);
  a.doc.import(fromB);
};

/** How many operations a change costs. */
const cost = (board: BoardBinding, change: () => void): number => {
  const before = board.ops;
  change();
  return board.ops - before;
};

const columnOf = (board: BoardBinding, card: string): string | undefined =>
  board.read().cards.find(each => each.id === card)?.column;

const idsIn = (board: BoardBinding, column: string): string[] =>
  board
    .read()
    .cards.filter(each => each.column === column)
    .map(each => each.id);

describe('a board in a Loro document', () => {
  it('is not seeded when the document is empty', () => {
    const board = new BoardBinding(new LoroDoc());
    expect(board.seeded).toBe(false);
  });

  it('reads back the board it was seeded with', () => {
    const board = seeded();
    expect(board.seeded).toBe(true);
    expect(normalizeBoard(board.read())).toEqual(launch());
    expect(board.doc.getMap(BOARD_META).toJSON()).toEqual({ kind: BOARD_KIND, schema: BOARD_SCHEMA_VERSION });
  });

  it('is read the same by somebody who joins later', () => {
    expect(normalizeBoard(copyOf(seeded()).read())).toEqual(launch());
  });

  it('answers the same board until something changes, and shares what did not', () => {
    const board = seeded();
    const first = board.read();
    expect(board.read()).toBe(first);
    board.updateCard('card-video', { title: 'Record the video' });
    const second = board.read();
    expect(second).not.toBe(first);
    const same = (id: string): boolean =>
      first.cards.find(each => each.id === id) === second.cards.find(each => each.id === id);
    expect(same('card-video')).toBe(false);
    expect(same('card-sync')).toBe(true);
    expect(same('card-pricing')).toBe(true);
    expect(second.columns[0]).toBe(first.columns[0]);
  });

  it('tells of every change', () => {
    let told = 0;
    const doc = new LoroDoc();
    const board = new BoardBinding(doc, { onChange: () => (told += 1) });
    board.seed(launch());
    const before = told;
    board.moveCard('card-video', 'done');
    expect(told).toBeGreaterThan(before);
  });
});

describe('what a change costs', () => {
  it('a card moved to another column is one operation', () => {
    const board = seeded();
    expect(cost(board, () => board.moveCard('card-pricing', 'done'))).toBe(1);
    expect(columnOf(board, 'card-pricing')).toBe('done');
    expect(idsIn(board, 'done').at(-1)).toBe('card-pricing');
  });

  it('a card moved to the top of its column is one operation', () => {
    const board = seeded();
    const column = columnOf(board, 'card-video') as string;
    const before = idsIn(board, column);
    expect(before.length).toBeGreaterThan(1);
    const last = before.at(-1) as string;
    expect(cost(board, () => board.moveCard(last, column, 0))).toBe(1);
    expect(idsIn(board, column)).toEqual([last, ...before.slice(0, -1)]);
  });

  it('a card moved to a given place lands there', () => {
    const board = seeded();
    board.moveCard('card-name', 'backlog', 1);
    expect(idsIn(board, 'backlog')[1]).toBe('card-name');
  });

  it('a column moved with its cards is one operation', () => {
    const board = seeded();
    expect(cost(board, () => board.moveColumn('done', 0))).toBe(1);
    expect(board.read().columns.map(each => each.id)).toEqual(['done', 'backlog', 'doing', 'review']);
    expect(normalizeBoard(board.read()).cards.length).toBe(launch().cards.length);
  });

  it('a comment added is one operation', () => {
    const board = seeded();
    const change = (): void =>
      board.addComment('card-video', { id: 'm-9', author: 'Ada', at: '2026-03-01T10:00:00Z', text: 'Done.' });
    expect(cost(board, change)).toBe(1);
    expect(board.read().cards.find(each => each.id === 'card-video')?.comments?.at(-1)?.author).toBe('Ada');
  });

  it('a title, a name and the tags are one operation each', () => {
    const board = seeded();
    expect(cost(board, () => board.updateCard('card-video', { title: 'Film' }))).toBe(1);
    expect(cost(board, () => board.updateCard('card-video', { tags: ['a', 'b'] }))).toBe(1);
    expect(cost(board, () => board.renameColumn('doing', 'Now'))).toBe(1);
    expect(board.read().columns.find(each => each.id === 'doing')?.name).toBe('Now');
  });

  it('a change that changes nothing costs nothing', () => {
    const board = seeded();
    const card = board.read().cards.find(each => each.id === 'card-video');
    expect(cost(board, () => board.updateCard('card-video', { title: card?.title }))).toBe(0);
  });

  it('a card deleted is one operation, and a column deleted takes its cards', () => {
    const board = seeded();
    expect(cost(board, () => board.deleteCard('card-video'))).toBe(1);
    expect(columnOf(board, 'card-video')).toBeUndefined();
    const held = idsIn(board, 'backlog');
    board.deleteColumn('backlog');
    expect(board.read().columns.map(each => each.id)).not.toContain('backlog');
    for (const id of held) {
      expect(columnOf(board, id)).toBeUndefined();
    }
  });

  it('a column deleted may hand its cards to another', () => {
    const board = seeded();
    const held = idsIn(board, 'backlog');
    const there = idsIn(board, 'done');
    board.deleteColumn('backlog', 'done');
    expect(idsIn(board, 'done')).toEqual([...there, ...held]);
  });
});

describe('the cards and the columns', () => {
  it('a card is created where it is asked', () => {
    const board = seeded();
    board.createCard('review', { id: 'card-new', title: 'New', description: 'Two\nlines', tags: ['x'] }, 0);
    expect(idsIn(board, 'review')[0]).toBe('card-new');
    expect(board.read().cards.find(each => each.id === 'card-new')).toEqual({
      id: 'card-new',
      column: 'review',
      title: 'New',
      description: 'Two\nlines',
      tags: ['x'],
    });
  });

  it('refuses a second card of the same id, and an unknown column', () => {
    const board = seeded();
    expect(() => board.createCard('done', { id: 'card-video', title: 'Again' })).toThrow();
    expect(() => board.createCard('nowhere', { id: 'card-x', title: 'X' })).toThrow();
    expect(() => board.moveCard('card-video', 'nowhere')).toThrow();
  });

  it('an empty description or list removes it', () => {
    const board = seeded();
    board.updateCard('card-sync', { description: '', tags: [], assignees: [] });
    const card = normalizeBoard(board.read()).cards.find(each => each.id === 'card-sync');
    expect(card?.description).toBeUndefined();
    expect(card?.tags).toBeUndefined();
    expect(card?.assignees).toBeUndefined();
    expect(card?.comments?.length).toBe(2);
  });

  it('a comment is deleted', () => {
    const board = seeded();
    board.deleteComment('card-sync', 'm-1');
    expect(board.read().cards.find(each => each.id === 'card-sync')?.comments?.map(each => each.id)).toEqual(['m-2']);
  });

  it('a column is added and the board renamed', () => {
    const board = seeded();
    board.addColumn({ id: 'blocked', name: 'Blocked' }, 1);
    board.updateBoard({ title: 'Launch 2', description: 'Second try' });
    expect(board.read().columns.map(each => each.id)).toEqual(['backlog', 'blocked', 'doing', 'review', 'done']);
    expect(board.read().board).toEqual({ title: 'Launch 2', description: 'Second try' });
  });

  it('somebody who may only read changes nothing', () => {
    const board = copyOf(seeded());
    board.readOnly = true;
    expect(() => board.moveCard('card-video', 'done')).toThrow();
    expect(() => board.addComment('card-video', { id: 'm-9', author: 'A', at: '2026-03-01T10:00:00Z', text: 't' })).toThrow();
  });

  it('undoes and redoes a move', () => {
    const board = seeded();
    const from = columnOf(board, 'card-pricing');
    board.moveCard('card-pricing', 'done');
    expect(board.canUndo()).toBe(true);
    board.undo();
    expect(columnOf(board, 'card-pricing')).toBe(from);
    board.redo();
    expect(columnOf(board, 'card-pricing')).toBe('done');
  });
});

describe('two people on one board', () => {
  it('who move the same card end with it in one place', () => {
    const a = seeded();
    const b = copyOf(a);
    a.moveCard('card-pricing', 'done');
    b.moveCard('card-pricing', 'review', 0);
    sync(a, b);
    expect(a.read()).toEqual(b.read());
    expect(a.read().cards.filter(each => each.id === 'card-pricing').length).toBe(1);
    expect(['done', 'review']).toContain(columnOf(a, 'card-pricing'));
  });

  it('who comment on the same card both keep both comments', () => {
    const a = seeded();
    const b = copyOf(a);
    a.addComment('card-video', { id: 'm-a', author: 'Ada', at: '2026-03-01T10:00:00Z', text: 'From Ada' });
    b.addComment('card-video', { id: 'm-b', author: 'Bob', at: '2026-03-01T10:00:01Z', text: 'From Bob' });
    sync(a, b);
    const ids = a.read().cards.find(each => each.id === 'card-video')?.comments?.map(each => each.id);
    expect(ids?.slice().sort()).toEqual(['m-a', 'm-b']);
    expect(a.read()).toEqual(b.read());
  });

  it('one renames a column while the other moves a card into it', () => {
    const a = seeded();
    const b = copyOf(a);
    a.renameColumn('review', 'In review');
    b.moveCard('card-pricing', 'review');
    sync(a, b);
    expect(a.read()).toEqual(b.read());
    expect(a.read().columns.find(each => each.id === 'review')?.name).toBe('In review');
    expect(columnOf(a, 'card-pricing')).toBe('review');
  });

  it('who type in one description both keep their words', () => {
    const a = seeded();
    a.updateCard('card-video', { description: 'Record the demo.' });
    const b = copyOf(a);
    a.updateCard('card-video', { description: 'First: Record the demo.' });
    b.updateCard('card-video', { description: 'Record the demo. Then cut it.' });
    sync(a, b);
    expect(a.read().cards.find(each => each.id === 'card-video')?.description).toBe(
      'First: Record the demo. Then cut it.',
    );
    expect(a.read()).toEqual(b.read());
  });

  it('one deletes a column while the other moves a card into it: the card goes with the column', () => {
    const a = seeded();
    const b = copyOf(a);
    a.deleteColumn('review');
    b.moveCard('card-pricing', 'review');
    sync(a, b);
    expect(a.read()).toEqual(b.read());
    expect(columnOf(a, 'card-pricing')).toBeUndefined();
  });

  it('who both seed an empty room read one board', () => {
    const a = new BoardBinding(new LoroDoc());
    const b = new BoardBinding(new LoroDoc());
    a.seed(launch());
    b.seed(launch());
    sync(a, b);
    expect(a.read()).toEqual(b.read());
    expect(normalizeBoard(a.read())).toEqual(launch());
    a.moveCard('card-pricing', 'done');
    sync(a, b);
    expect(columnOf(b, 'card-pricing')).toBe('done');
    expect(a.read()).toEqual(b.read());
  });

  it('a change of one reaches the view of the other', () => {
    const a = seeded();
    let told = 0;
    const doc = new LoroDoc();
    doc.import(a.doc.export({ mode: 'snapshot' }));
    const b = new BoardBinding(doc, { onChange: () => (told += 1) });
    const before = b.read();
    a.moveCard('card-video', 'done');
    sync(a, b);
    expect(told).toBeGreaterThan(0);
    expect(b.read()).not.toBe(before);
    expect(columnOf(b, 'card-video')).toBe('done');
  });
});
