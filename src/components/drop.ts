/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * Where a card, or a column, that is dragged would land: plain arithmetic,
 * apart from the page.
 *
 * @module components/drop
 */

/** What is dragged: a card or a column, by its id. */
export type Dragged = { kind: 'card' | 'column'; id: string };

/** Where it would land: in a column (`column`, cards only) at a position among the others. */
export type DropPlace = { column?: string; index: number };

/**
 * The position a pointer names among items laid out one after the other:
 * `middles` are the middles of the items, the dragged one left out, along
 * the axis they are laid on. Before the first middle past the pointer, else
 * at the end.
 */
export const indexAt = (middles: readonly number[], pointer: number): number => {
  const at = middles.findIndex(middle => pointer < middle);
  return at < 0 ? middles.length : at;
};

/**
 * The item a pointer names among items laid out one after the other, each
 * from `start` to `end`: the one it is over, else the nearest one. -1 when
 * there are none.
 */
export const nearestAt = (spans: readonly { start: number; end: number }[], pointer: number): number => {
  let nearest = -1;
  let least = Infinity;
  spans.forEach(({ start, end }, at) => {
    const away = Math.max(start - pointer, pointer - end, 0);
    if (away < least) {
      nearest = at;
      least = away;
    }
  });
  return nearest;
};

/** The middles of the elements of `list` that match `selector`, `except` left out, along `axis`. */
export const middlesOf = (list: Element, selector: string, except: string | undefined, axis: 'x' | 'y'): number[] => {
  const middles: number[] = [];
  list.querySelectorAll(selector).forEach(each => {
    if (except !== undefined && each.getAttribute('data-board-id') === except) {
      return;
    }
    const box = each.getBoundingClientRect();
    middles.push(axis === 'y' ? box.top + box.height / 2 : box.left + box.width / 2);
  });
  return middles;
};

/**
 * Where a key moves a card: `Alt` with an arrow. Left and right go to the
 * next column, at the same height when it has that many cards; up and down
 * go one place in the column. `undefined` when there is nowhere to go.
 */
export const keyMove = (
  key: string,
  place: { column: number; index: number },
  counts: readonly number[],
): { column: number; index: number } | undefined => {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowRight': {
      const column = place.column + (key === 'ArrowRight' ? 1 : -1);
      if (column < 0 || column >= counts.length) {
        return undefined;
      }
      return { column, index: Math.min(place.index, counts[column]) };
    }
    case 'ArrowUp':
      return place.index > 0 ? { column: place.column, index: place.index - 1 } : undefined;
    case 'ArrowDown':
      return place.index < counts[place.column] - 1 ? { column: place.column, index: place.index + 1 } : undefined;
    default:
      return undefined;
  }
};

/** The card an arrow key goes to from another, to look at it: the next one that way, or none. */
export const keyFocus = (
  key: string,
  place: { column: number; index: number },
  counts: readonly number[],
): { column: number; index: number } | undefined => {
  switch (key) {
    case 'ArrowUp':
      return place.index > 0 ? { column: place.column, index: place.index - 1 } : undefined;
    case 'ArrowDown':
      return place.index < counts[place.column] - 1 ? { column: place.column, index: place.index + 1 } : undefined;
    case 'ArrowLeft':
    case 'ArrowRight': {
      const step = key === 'ArrowRight' ? 1 : -1;
      // The next column that has a card: an empty one is stepped over.
      for (let column = place.column + step; column >= 0 && column < counts.length; column += step) {
        if (counts[column] > 0) {
          return { column, index: Math.min(place.index, counts[column] - 1) };
        }
      }
      return undefined;
    }
    default:
      return undefined;
  }
};

const VARIANTS = ['accent', 'success', 'attention', 'severe', 'danger', 'done', 'sponsors'] as const;

/** The colour of a tag: always the same for the same word, one of Primer's label colours. */
export const tagVariant = (tag: string): (typeof VARIANTS)[number] => {
  let hash = 0;
  for (const letter of tag.toLowerCase()) {
    hash = (hash * 31 + (letter.codePointAt(0) ?? 0)) >>> 0;
  }
  return VARIANTS[hash % VARIANTS.length];
};

/** The one or two letters that stand for a person. */
export const initialsOf = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map(word => [...word][0]?.toUpperCase() ?? '').join('') || '?';
};
