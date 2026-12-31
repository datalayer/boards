/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The drawing of a board's page (`ui://datalayer-boards/view.html`): what
 * `scripts/view.mjs` bundles into `datalayer_boards/view/view.js`, the one
 * script the page runs beside the frame's own.
 *
 * The columns left to right, each with its cards, as `board_show` answered
 * them; a card pressed is shown open, with its description and its comments.
 * No framework and no room: nothing is moved or edited here. A card opened
 * and a fresh read are one call of the tool each, asked of the host. Every
 * text of the board is written as text: a description in Markdown is shown
 * as it was typed.
 *
 * @module view
 */

import type { DatalayerView, ViewHost } from './host.js';

/** A card on the board. */
export type ShownCard = {
  id: string;
  title: string;
  /** The start of its description. */
  excerpt?: string;
  /** The description goes on. */
  more?: boolean;
  tags?: string[];
  assignees?: string[];
  /** How many comments it has. */
  comments?: number;
};

/** A card shown open. */
export type OpenCard = {
  id: string;
  title: string;
  /** Its column's name, and its position from the top, from 1. */
  column: string;
  position: number;
  description?: string;
  tags?: string[];
  assignees?: string[];
  comments?: { id: string; author: string; at: string; text: string }[];
};

/** What `board_show` answers, for this page. */
export type BoardShownData = {
  title: string;
  description?: string;
  /** The columns, left to right: `total` cards, the first of them in `cards`. */
  columns: { id: string; name: string; total: number; cards: ShownCard[] }[];
  /** The cards of the board. */
  total: number;
  /** The card shown open, when one was asked. */
  card?: OpenCard;
  query: { room_id: string; card?: string; max_cards?: number };
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const made = document.createElement(tag);
  if (className) made.className = className;
  if (text != null) made.textContent = text;
  return made;
};

const button = (label: string, disabled: boolean, press: () => void): HTMLButtonElement => {
  const made = el('button', undefined, label);
  made.type = 'button';
  made.disabled = disabled;
  made.addEventListener('click', press);
  return made;
};

/** The tags and the people of a card, as small labels. */
const labels = (card: { tags?: string[]; assignees?: string[] }): HTMLElement | null => {
  if (!card.tags?.length && !card.assignees?.length) return null;
  const row = el('div', 'dla-board-labels');
  for (const tag of card.tags ?? []) row.append(el('span', 'dla-board-tag', tag));
  for (const person of card.assignees ?? []) row.append(el('span', 'dla-board-person', person));
  return row;
};

/** When a comment was said, in the reader's own words for a date; as written when it is no date. */
const when = (at: string): string => {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? at : date.toLocaleString();
};

const cardOnBoard = (card: ShownCard, host: ViewHost): HTMLElement => {
  // A card is opened by a call of the tool: without calls it is only shown.
  const box = host.calls ? el('button', 'dla-board-card') : el('div', 'dla-board-card');
  if (box instanceof HTMLButtonElement) {
    box.type = 'button';
    box.disabled = host.busy;
    box.addEventListener('click', () => void host.show({ card: card.id }));
  }
  box.append(el('div', 'dla-board-title', card.title));
  if (card.excerpt) box.append(el('div', 'dla-board-excerpt', card.more ? `${card.excerpt}…` : card.excerpt));
  const marks = labels(card);
  if (marks) box.append(marks);
  if (card.comments) {
    box.append(el('div', 'dla-dim dla-board-count', card.comments === 1 ? '1 comment' : `${card.comments} comments`));
  }
  return box;
};

const openCard = (card: OpenCard): HTMLElement => {
  const box = el('div', 'dla-board-open');
  box.append(el('h2', undefined, card.title));
  box.append(el('div', 'dla-dim', `In ${card.column}, card ${card.position} from the top`));
  const marks = labels(card);
  if (marks) box.append(marks);
  if (card.description) box.append(el('div', 'dla-board-text', card.description));
  for (const comment of card.comments ?? []) {
    const said = el('div', 'dla-board-comment');
    said.append(el('div', 'dla-dim', `${comment.author}, ${when(comment.at)}`), el('div', 'dla-board-text', comment.text));
    box.append(said);
  }
  return box;
};

const render = (root: HTMLElement, data: BoardShownData, host: ViewHost): void => {
  const bar = el('div', 'dla-bar');
  bar.append(el('h1', undefined, data.title), el('span', 'dla-grow'));
  bar.append(el('span', 'dla-dim', data.total === 1 ? '1 card' : `${data.total} cards`));
  if (host.calls) {
    if (data.card) bar.append(button('Back to the board', host.busy, () => void host.show({ card: null })));
    bar.append(button('Refresh', host.busy, () => void host.show()));
  }
  const parts: HTMLElement[] = [bar];
  if (data.card) {
    parts.push(openCard(data.card));
  } else {
    if (data.description) parts.push(el('div', 'dla-dim dla-board-about', data.description));
    const columns = el('div', 'dla-board');
    for (const column of data.columns) {
      const lane = el('section', 'dla-board-column');
      const head = el('div', 'dla-board-head');
      head.append(el('h2', undefined, column.name), el('span', 'dla-dim', String(column.total)));
      lane.append(head);
      for (const card of column.cards) lane.append(cardOnBoard(card, host));
      if (column.cards.length < column.total) {
        lane.append(el('div', 'dla-dim dla-board-count', `${column.total - column.cards.length} more below`));
      }
      columns.append(lane);
    }
    parts.push(columns);
  }
  root.replaceChildren(...parts);
};

const view: DatalayerView<BoardShownData> = { render };

window.datalayerView = view as DatalayerView<never>;
