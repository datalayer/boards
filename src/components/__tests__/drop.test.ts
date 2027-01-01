/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

import { describe, expect, it } from 'vitest';
import { indexAt, initialsOf, keyFocus, keyMove, nearestAt, tagVariant } from '../drop';

describe('where a dragged card lands', () => {
  it('before the first card whose middle is past the pointer', () => {
    expect(indexAt([50, 150, 250], 10)).toBe(0);
    expect(indexAt([50, 150, 250], 100)).toBe(1);
    expect(indexAt([50, 150, 250], 300)).toBe(3);
    expect(indexAt([], 300)).toBe(0);
  });
});

describe('which column a dragged card is for', () => {
  const columns = [
    { start: 0, end: 100 },
    { start: 120, end: 220 },
  ];
  it('the one under the pointer, else the nearest: between two columns, before the first, after the last', () => {
    expect(nearestAt(columns, 50)).toBe(0);
    expect(nearestAt(columns, 130)).toBe(1);
    expect(nearestAt(columns, 108)).toBe(0);
    expect(nearestAt(columns, 115)).toBe(1);
    expect(nearestAt(columns, -40)).toBe(0);
    expect(nearestAt(columns, 900)).toBe(1);
    expect(nearestAt([], 10)).toBe(-1);
  });
});

describe('where a key moves a card', () => {
  const counts = [2, 0, 3];
  it('to the next column, at the same height when it has that many cards', () => {
    expect(keyMove('ArrowRight', { column: 0, index: 1 }, counts)).toEqual({ column: 1, index: 0 });
    expect(keyMove('ArrowLeft', { column: 2, index: 2 }, counts)).toEqual({ column: 1, index: 0 });
    expect(keyMove('ArrowRight', { column: 2, index: 0 }, counts)).toBeUndefined();
    expect(keyMove('ArrowLeft', { column: 0, index: 0 }, counts)).toBeUndefined();
  });
  it('one place up or down its column', () => {
    expect(keyMove('ArrowUp', { column: 2, index: 1 }, counts)).toEqual({ column: 2, index: 0 });
    expect(keyMove('ArrowUp', { column: 2, index: 0 }, counts)).toBeUndefined();
    expect(keyMove('ArrowDown', { column: 2, index: 2 }, counts)).toBeUndefined();
    expect(keyMove('Enter', { column: 2, index: 2 }, counts)).toBeUndefined();
  });
  it('and looks at the next card, stepping over an empty column', () => {
    expect(keyFocus('ArrowRight', { column: 0, index: 1 }, counts)).toEqual({ column: 2, index: 1 });
    expect(keyFocus('ArrowLeft', { column: 2, index: 2 }, counts)).toEqual({ column: 0, index: 1 });
    expect(keyFocus('ArrowDown', { column: 0, index: 1 }, counts)).toBeUndefined();
  });
});

describe('how a tag and a person are drawn', () => {
  it('a tag has the same colour every time', () => {
    expect(tagVariant('urgent')).toBe(tagVariant('Urgent'));
  });
  it('a person is one or two letters', () => {
    expect(initialsOf('Grace Hopper')).toBe('GH');
    expect(initialsOf('ada')).toBe('A');
    expect(initialsOf('Jean de la Fontaine')).toBe('JF');
    expect(initialsOf(' ')).toBe('?');
  });
});
