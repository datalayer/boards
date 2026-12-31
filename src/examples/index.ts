/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * Boards to start from, and to show what a board is.
 *
 * @module examples
 */

import type { BoardSpec } from '../types';

export type BoardExample = { id: string; spec: BoardSpec };

/** A product launch, half way: four columns, a few cards, two people talking on one. */
export const launchBoard: BoardSpec = {
  board: { title: 'Launch', description: 'What stands between us and the launch.' },
  columns: [
    { id: 'backlog', name: 'Backlog' },
    { id: 'doing', name: 'In progress' },
    { id: 'review', name: 'Review' },
    { id: 'done', name: 'Done' },
  ],
  cards: [
    { id: 'card-pricing', column: 'backlog', title: 'Decide the pricing page', tags: ['decision'], assignees: ['Ada'] },
    { id: 'card-video', column: 'backlog', title: 'Record the demo video', tags: ['marketing'] },
    {
      id: 'card-sync',
      column: 'doing',
      title: 'Rooms for boards',
      description: 'A card moved by one person moves for everybody.',
      tags: ['engineering', 'sync'],
      assignees: ['Grace', 'Linus'],
      comments: [
        { id: 'm-1', author: 'Grace', at: '2026-03-02T09:15:00Z', text: 'A move is one operation, whatever the size of the board.' },
        { id: 'm-2', author: 'Linus', at: '2026-03-02T10:40:00Z', text: 'Two people moving the same card end with it in one place.' },
      ],
    },
    { id: 'card-docs', column: 'review', title: 'Write the page for end users', tags: ['docs'], assignees: ['Ada'] },
    { id: 'card-name', column: 'done', title: 'Pick a name', tags: ['decision'] },
  ],
};

/** A week of one person: the three columns a new board starts with. */
export const weekBoard: BoardSpec = {
  board: { title: 'This week' },
  columns: [
    { id: 'todo', name: 'To do' },
    { id: 'doing', name: 'In progress' },
    { id: 'done', name: 'Done' },
  ],
  cards: [
    { id: 'card-inbox', column: 'todo', title: 'Empty the inbox' },
    { id: 'card-review', column: 'todo', title: 'Review the open pull requests', tags: ['code'] },
    { id: 'card-plan', column: 'doing', title: 'Plan the next sprint', tags: ['planning'] },
    { id: 'card-release', column: 'done', title: 'Ship the release', tags: ['code'] },
  ],
};

export const boardExamples: readonly BoardExample[] = [
  { id: 'examples/launch', spec: launchBoard },
  { id: 'examples/week', spec: weekBoard },
];
