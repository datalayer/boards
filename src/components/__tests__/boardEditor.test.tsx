/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The board on a page: what it draws, and what the keys, the pointer and
 * another person do to it.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LoroDoc } from 'loro-crdt';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BoardBinding } from '../../collab/binding';
import { localBoardRoom, type BoardRoom, type RoomCollaborator } from '../../collab/presence';
import { parseBoardYaml } from '../../specYaml';
import type { BoardSpec } from '../../types';
import { BoardEditor } from '../BoardEditor';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const launch = (): BoardSpec =>
  parseBoardYaml(readFileSync(resolve(__dirname, '../../../fixtures/valid/launch.board'), 'utf8'));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise(done => setTimeout(done, 0));
  });
};

const columnsDrawn = (): string[] =>
  Array.from(host.querySelectorAll('[data-board-column]')).map(each => each.getAttribute('data-board-id') ?? '');

const cardsIn = (column: string): string[] =>
  Array.from(host.querySelectorAll(`[data-board-column][data-board-id="${column}"] [data-board-card]`)).map(
    each => each.getAttribute('data-board-id') ?? '',
  );

const cardElement = (id: string): HTMLElement =>
  host.querySelector<HTMLElement>(`[data-board-card][data-board-id="${id}"]`) as HTMLElement;

const key = (element: HTMLElement, name: string, altKey = false): void => {
  act(() => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key: name, altKey, bubbles: true, cancelable: true }));
  });
};

describe('a board alone', () => {
  it('draws its title, its columns and their cards', async () => {
    act(() => root.render(createElement(BoardEditor, { defaultValue: launch() })));
    await settle();
    expect(host.querySelector('h2')?.textContent).toBe(launch().board.title);
    expect(columnsDrawn()).toEqual(['backlog', 'doing', 'review', 'done']);
    expect(cardsIn('backlog')).toEqual(['card-pricing', 'card-video']);
    expect(cardElement('card-sync').textContent).toContain('2');
  });

  it('draws what the host adds at the end of its header, and nothing without a header', async () => {
    const share = createElement('button', { 'data-host-share': '' }, 'Share');
    act(() => root.render(createElement(BoardEditor, { defaultValue: launch(), actions: share })));
    await settle();
    expect(host.querySelector('[data-board-actions] [data-host-share]')).not.toBeNull();
    act(() => root.render(createElement(BoardEditor, { defaultValue: launch(), actions: share, header: false })));
    await settle();
    expect(host.querySelector('[data-host-share]')).toBeNull();
  });

  it('moves a card with Alt and an arrow, keeps it focused, says it, and tells the host', async () => {
    const told: BoardSpec[] = [];
    act(() => root.render(createElement(BoardEditor, { defaultValue: launch(), onChange: board => told.push(board) })));
    await settle();
    cardElement('card-pricing').focus();
    key(cardElement('card-pricing'), 'ArrowRight', true);
    await settle();
    expect(cardsIn('backlog')).toEqual(['card-video']);
    expect(cardsIn('doing')[0]).toBe('card-pricing');
    expect(document.activeElement).toBe(cardElement('card-pricing'));
    expect(host.querySelector('[role="status"]')?.textContent).toContain('moved to In progress, position 1 of 2');
    expect(told.at(-1)?.cards.find(each => each.id === 'card-pricing')?.column).toBe('doing');
    key(cardElement('card-pricing'), 'ArrowDown', true);
    await settle();
    expect(cardsIn('doing')).toEqual(['card-sync', 'card-pricing']);
  });

  it('takes a dragged card anywhere on its height: below a column, on its name, between two', async () => {
    act(() => root.render(createElement(BoardEditor, { defaultValue: launch() })));
    await settle();
    // Four columns of 100, 20 apart; cards of 20 from 40 down.
    host.querySelectorAll('[data-board-column]').forEach((column, at) => {
      column.getBoundingClientRect = () => new DOMRect(at * 120, 0, 100, 200);
      column.querySelectorAll('[data-board-card]').forEach((card, row) => {
        card.getBoundingClientRect = () => new DOMRect(at * 120, 40 + row * 20, 100, 20);
      });
    });
    const fire = (target: Element, type: string, clientX = 0, clientY = 0): boolean => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
      Object.defineProperty(event, 'dataTransfer', { value: { setData: () => undefined } });
      act(() => {
        target.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };
    const board = host.querySelector('[data-board-columns]') as Element;
    const drag = (card: string, x: number, y: number): void => {
      fire(cardElement(card), 'dragstart');
      expect(fire(board, 'dragover', x, y)).toBe(true);
      expect(host.querySelectorAll('[data-board-drop-line]').length).toBe(1);
      fire(board, 'drop', x, y);
    };
    drag('card-pricing', 170, 900);
    await settle();
    expect(cardsIn('backlog')).toEqual(['card-video']);
    expect(cardsIn('doing')).toEqual(['card-sync', 'card-pricing']);
    drag('card-video', 170, 5);
    await settle();
    expect(cardsIn('doing')).toEqual(['card-video', 'card-sync', 'card-pricing']);
    drag('card-video', 106, 5);
    await settle();
    expect(cardsIn('backlog')).toEqual(['card-video']);
    expect(host.querySelector('[data-board-drop-line]')).toBeNull();
  });

  it('goes from card to card with the arrows', async () => {
    act(() => root.render(createElement(BoardEditor, { defaultValue: launch() })));
    await settle();
    cardElement('card-pricing').focus();
    key(cardElement('card-pricing'), 'ArrowDown');
    expect(document.activeElement).toBe(cardElement('card-video'));
    key(cardElement('card-video'), 'ArrowRight');
    expect(document.activeElement).toBe(cardElement('card-sync'));
  });

  it('opens a card with Enter, its comments with who wrote them', async () => {
    act(() => root.render(createElement(BoardEditor, { defaultValue: launch() })));
    await settle();
    key(cardElement('card-sync'), 'Enter');
    await settle();
    const dialog = document.querySelector('[data-board-card-dialog]');
    expect(dialog).toBeTruthy();
    const comments = Array.from(document.querySelectorAll('[data-board-comment]')).map(each => each.textContent ?? '');
    expect(comments.length).toBe(2);
    expect(comments[0]).toContain('Grace');
    expect(comments[1]).toContain('Linus');
  });

  it('a board that is only read offers nothing to change', async () => {
    act(() => root.render(createElement(BoardEditor, { defaultValue: launch(), readOnly: true })));
    await settle();
    expect(cardsIn('backlog')).toEqual(['card-pricing', 'card-video']);
    expect(cardElement('card-pricing').getAttribute('draggable')).toBe('false');
    expect(host.textContent).not.toContain('Add a card');
    cardElement('card-pricing').focus();
    key(cardElement('card-pricing'), 'ArrowRight', true);
    await settle();
    expect(cardsIn('backlog')).toEqual(['card-pricing', 'card-video']);
  });
});

/** A room on a document two people share, with the other person in it. */
const sharedRoom = (peers: () => RoomCollaborator[]): { room: BoardRoom; other: BoardBinding; arrive: () => void } => {
  const mine = new LoroDoc();
  const theirs = new LoroDoc();
  const other = new BoardBinding(theirs);
  other.seed(launch());
  mine.import(theirs.export({ mode: 'snapshot' }));
  const listeners = new Set<() => void>();
  const room: BoardRoom = {
    ...localBoardRoom({ doc: mine }),
    presence: {
      setLocal: () => undefined,
      peers,
      subscribe: listener => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
  return {
    room,
    other,
    arrive: () => {
      mine.import(theirs.export({ mode: 'update', from: mine.version() }));
      listeners.forEach(listener => listener());
    },
  };
};

describe('a board with somebody else', () => {
  it('shows what they move, and who has which card open', async () => {
    let peers: RoomCollaborator[] = [];
    const { room, other, arrive } = sharedRoom(() => peers);
    act(() => root.render(createElement(BoardEditor, { collaboration: room })));
    await settle();
    expect(cardsIn('backlog')).toEqual(['card-pricing', 'card-video']);
    other.moveCard('card-video', 'done', 0);
    peers = [
      { id: 'u-ada', name: 'Ada Lovelace', color: '#8250df', peerIds: ['1'], selection: { card: 'card-sync' }, focused: true },
    ];
    await act(async () => {
      arrive();
      await new Promise(done => setTimeout(done, 0));
    });
    expect(cardsIn('backlog')).toEqual(['card-pricing']);
    expect(cardsIn('done')[0]).toBe('card-video');
    expect(host.querySelector('[data-board-collaborators]')).toBeTruthy();
    expect(cardElement('card-sync').style.outline).toContain('2px solid');
    expect(cardElement('card-pricing').style.outline).toBe('');
  });

  it('ends its header with undo and redo, then the people, then what the host adds', async () => {
    const { room } = sharedRoom(() => []);
    const share = createElement('button', { 'data-host-share': '' }, 'Share');
    act(() => root.render(createElement(BoardEditor, { collaboration: room, actions: share })));
    await settle();
    const header = host.querySelector('[data-board-header]') as HTMLElement;
    const marks = ['data-board-history', 'data-board-collaborators', 'data-board-actions'];
    const order = Array.from(header.children)
      .map(child => marks.find(mark => child.hasAttribute(mark)))
      .filter(Boolean);
    expect(order).toEqual(marks);
    expect(header.lastElementChild?.hasAttribute('data-board-actions')).toBe(true);
  });
});
