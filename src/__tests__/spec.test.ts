/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BOARD_SCHEMA,
  ID_PATTERN,
  InvalidBoard,
  boardIssues,
  checkedBoard,
  columnIdFor,
  newCardId,
  newCommentId,
  normalizeBoard,
  now,
  slugOf,
  starterBoard,
  TIME_PATTERN,
} from '../spec';
import { boardToYaml, parseBoardYaml } from '../specYaml';

const fixtures = resolve(__dirname, '../../fixtures');
const read = (path: string): string => readFileSync(resolve(fixtures, path), 'utf8');

describe('the fixtures both packages read', () => {
  for (const name of ['launch.board', 'minimal.board']) {
    it(`${name} is written back byte for byte`, () => {
      const text = read(`valid/${name}`);
      expect(boardToYaml(parseBoardYaml(text))).toBe(text);
    });
  }

  it('a board written by hand is read, and written in the one form', () => {
    const board = parseBoardYaml(read('valid/quoted.board'));
    const text = boardToYaml(board);
    expect(parseBoardYaml(text)).toEqual(board);
    expect(boardToYaml(parseBoardYaml(text))).toBe(text);
  });

  for (const name of readdirSync(resolve(fixtures, 'invalid'))) {
    it(`${name} is refused in the sentence the Python package says`, () => {
      const text = read(`invalid/${name}`);
      const said = /^# issue: (.*)$/m.exec(text)?.[1];
      expect(said).toBeTruthy();
      let error: unknown;
      try {
        parseBoardYaml(text);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(InvalidBoard);
      expect((error as Error).message).toContain(said as string);
    });
  }
});

describe('the launch board', () => {
  const board = parseBoardYaml(read('valid/launch.board'));

  it('keeps a time as the text it is written as', () => {
    const card = board.cards.find(each => each.id === 'card-sync');
    expect(card?.comments?.map(each => each.author)).toEqual(['Grace', 'Linus']);
    expect(typeof card?.comments?.[0].at).toBe('string');
    expect(card?.comments?.[0].at).toMatch(TIME_PATTERN);
  });

  it('has its columns in the order of the file', () => {
    expect(board.columns.map(each => each.id)).toEqual(['backlog', 'doing', 'review', 'done']);
  });
});

describe('the rules', () => {
  it('a starter board is a valid board', () => {
    expect(boardIssues(starterBoard('Roadmap'))).toEqual([]);
    expect(starterBoard('Roadmap').columns.map(each => each.name)).toEqual(['To do', 'In progress', 'Done']);
  });

  it('says every issue, not the first one', () => {
    const issues = boardIssues({ board: {}, columns: [{ id: 'A', name: '' }], cards: 'none' });
    expect(issues.length).toBeGreaterThanOrEqual(3);
  });

  it('refuses in one error what is not a board', () => {
    expect(() => checkedBoard([])).toThrow(InvalidBoard);
  });

  it('writes the cards column after column, and leaves out what is empty', () => {
    const board = normalizeBoard({
      board: { title: 'T', description: '' },
      columns: [
        { id: 'a', name: 'A' },
        { id: 'b', name: 'B' },
      ],
      cards: [
        { id: 'c2', column: 'b', title: 'two', tags: [] },
        { id: 'c1', column: 'a', title: 'one', description: '', comments: [] },
      ],
    });
    expect(board).toEqual({
      board: { title: 'T' },
      columns: [
        { id: 'a', name: 'A' },
        { id: 'b', name: 'B' },
      ],
      cards: [
        { id: 'c1', column: 'a', title: 'one' },
        { id: 'c2', column: 'b', title: 'two' },
      ],
    });
  });

  it('makes ids the rules accept', () => {
    expect(newCardId()).toMatch(ID_PATTERN);
    expect(newCommentId()).toMatch(ID_PATTERN);
    expect(newCardId()).not.toBe(newCardId());
    expect(slugOf('In progress!')).toBe('in-progress');
    expect(columnIdFor('In progress', new Set(['in-progress']))).toBe('in-progress-2');
    expect(now()).toMatch(TIME_PATTERN);
  });

  it('ships the schema of the file', () => {
    expect((BOARD_SCHEMA as { required: string[] }).required).toEqual(['board', 'columns', 'cards']);
  });
});

describe('text that is not a board', () => {
  it('is refused when it is not YAML', () => {
    expect(() => parseBoardYaml('board: [\n')).toThrow(InvalidBoard);
  });

  it('keeps yes, no and a date as texts', () => {
    const board = parseBoardYaml(
      'board:\n  title: yes\ncolumns:\n  - id: todo\n    name: 2026-01-02\ncards:\n  - id: c\n    column: todo\n    title: no\n',
    );
    expect(board.board.title).toBe('yes');
    expect(board.columns[0].name).toBe('2026-01-02');
    expect(board.cards[0].title).toBe('no');
  });
});
