/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LoroDoc } from 'loro-crdt';
import { describe, expect, it } from 'vitest';
import { BoardBinding } from '../collab/binding';
import { BoardRefusal, cardsOf } from '../find';
import * as operations from '../operations';
import { boardIssues, normalizeBoard } from '../spec';
import { parseBoardYaml } from '../specYaml';
import type { BoardSpec } from '../types';

const fixtures = resolve(__dirname, '../../fixtures');

type Args = Record<string, unknown>;
type Case = { op: string; args: Args; board?: unknown; refused?: string };

const CASES = JSON.parse(readFileSync(resolve(fixtures, 'operations.json'), 'utf8')) as Case[];

const launch = (): BoardBinding => {
  const board = new BoardBinding(new LoroDoc());
  board.seed(parseBoardYaml(readFileSync(resolve(fixtures, 'valid/launch.board'), 'utf8')));
  return board;
};

/** The operations by the names the fixture, and the Python package, give them. */
const RUN: Record<string, (board: BoardBinding, a: Args) => unknown> = {
  create_card: (board, a) => operations.createCard(board, a as operations.CreateCardInput),
  update_card: (board, a) => operations.updateCard(board, a.card, a),
  set_tags: (board, a) => operations.setTags(board, a.card, a.tags),
  delete_card: (board, a) => operations.deleteCard(board, a.card),
  move_card: (board, a) => operations.moveCard(board, a.card, a.column, a.position),
  move_card_right: (board, a) => operations.moveCardRight(board, a.card),
  move_card_left: (board, a) => operations.moveCardLeft(board, a.card),
  reorder_card: (board, a) => operations.reorderCard(board, a.card, a.position),
  add_comment: (board, a) => operations.addComment(board, a.card, a.text, a.author),
  add_column: (board, a) => operations.addColumn(board, a.name, a.position),
  rename_column: (board, a) => operations.renameColumn(board, a.column, a.name),
  move_column: (board, a) => operations.moveColumn(board, a.column, a.position),
  delete_column: (board, a) =>
    operations.deleteColumn(board, a.column, { moveCardsTo: a.move_cards_to, deleteCards: a.delete_cards === true }),
  update_board: (board, a) => operations.updateBoard(board, a),
};

/** A board, said without its ids, as the fixture says it. */
const looks = (spec: BoardSpec): unknown => ({
  title: spec.board.title,
  columns: spec.columns.map(column => [column.name, cardsOf(spec, column.id).map(card => card.title)]),
});

describe('the operations both packages run', () => {
  CASES.forEach((each, at) => {
    it(`${each.op} ${at}: ${each.refused ?? 'done'}`, () => {
      const board = launch();
      let refused: string | undefined;
      try {
        RUN[each.op](board, each.args);
      } catch (error) {
        if (!(error instanceof BoardRefusal)) {
          throw error;
        }
        refused = error.message;
      }
      if (each.refused !== undefined) {
        expect(refused).toBe(each.refused);
        return;
      }
      expect(refused).toBeUndefined();
      expect(looks(board.read())).toEqual(each.board);
      expect(boardIssues(normalizeBoard(board.read()))).toEqual([]);
    });
  });

  it('every operation of the fixture is run here', () => {
    expect([...new Set(CASES.map(each => each.op))].sort()).toEqual(Object.keys(RUN).sort());
  });
});

describe('what an operation answers', () => {
  it('a move says where the card is', () => {
    const board = launch();
    expect(operations.moveCard(board, 'Decide the pricing page', 'review', 'top')).toEqual({
      id: 'card-pricing',
      title: 'Decide the pricing page',
      column: 'Review',
      position: 1,
    });
  });

  it('a move by name is one operation of the document', () => {
    const board = launch();
    const before = board.ops;
    operations.moveCardRight(board, 'card-pricing');
    expect(board.ops - before).toBe(1);
  });

  it('a comment says how many the card has', () => {
    const board = launch();
    const said = operations.addComment(board, 'card-sync', 'Third.', 'Ada');
    expect(said.comments).toBe(3);
    const comment = board.read().cards.find(card => card.id === 'card-sync')?.comments?.at(-1);
    expect(comment).toMatchObject({ id: said.comment, author: 'Ada', text: 'Third.' });
  });

  it('a new column says the columns', () => {
    const board = launch();
    expect(operations.addColumn(board, 'Blocked', 2)).toEqual({
      column: 'blocked',
      columns: ['Backlog', 'Blocked', 'In progress', 'Review', 'Done'],
    });
  });
});
