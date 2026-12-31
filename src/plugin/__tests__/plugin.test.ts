/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The boards plugin in a platform: every tool of its bundle is a command it
 * registers, and a command changes the board in its room.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildReactorFromPlugins } from '@datalayer/reactor';
import { boardExamples } from '../../examples';
import { boardIssues } from '../../spec';
import bundle from '../agentTools.json';
import { BOARDS_COMMANDS, BOARDS_DATA_COMMANDS } from '../commands';
import { BoardsPlugin, getBoardsState, registerBoards, resetBoards } from '../index';

type Tool = { name: string; command: string; parameters?: { properties: Record<string, unknown>; additionalProperties: boolean } };
const tools = (bundle as { commands: Tool[] }).commands;

let reactor: ReturnType<typeof buildReactorFromPlugins>;
const run = <T = Record<string, unknown>>(command: string, argument?: unknown): Promise<T> =>
  reactor.executeCommand(command, argument) as Promise<T>;

beforeEach(async () => {
  resetBoards();
  reactor = buildReactorFromPlugins([BoardsPlugin]);
  reactor.start();
  await reactor.whenReady();
  registerBoards(boardExamples);
});

afterEach(() => {
  resetBoards();
});

describe('the tools an agent is given', () => {
  it('are each a command the plugin registers', async () => {
    const ids = new Set<string>([...Object.values(BOARDS_COMMANDS), ...Object.values(BOARDS_DATA_COMMANDS)]);
    expect(tools.length).toBe(20);
    for (const tool of tools) {
      expect(ids.has(tool.command), tool.name).toBe(true);
      expect(tool.name).toMatch(/^boards_[a-z_]+$/);
      if (tool.parameters) {
        expect(tool.parameters.additionalProperties, tool.name).toBe(false);
      }
    }
    // Every data command is a tool: none is registered that an agent cannot name.
    const named = new Set(tools.map(tool => tool.command));
    for (const id of Object.values(BOARDS_DATA_COMMANDS)) {
      expect(named.has(id), id).toBe(true);
    }
  });

  it('are the ones the Python package serves', () => {
    const python = readFileSync(resolve(__dirname, '../../../datalayer_boards/agent_tools.json'), 'utf8');
    expect(JSON.parse(python)).toEqual(bundle);
  });

  it('ship examples that are boards', () => {
    for (const example of boardExamples) {
      expect(boardIssues(example.spec), example.id).toEqual([]);
    }
  });
});

describe('the commands', () => {
  it('list the boards', async () => {
    const boards = await run<{ id: string; cards: number }[]>(BOARDS_DATA_COMMANDS.listBoards);
    expect(boards.map(each => each.id)).toEqual(['examples/launch', 'examples/week']);
    expect(boards[0].cards).toBe(5);
  });

  it('ask which board when none is open, and open the one that is named', async () => {
    await expect(run(BOARDS_DATA_COMMANDS.getBoard)).rejects.toThrow(/Which board\?/);
    const board = await run<{ id: string; columns: { name: string }[] }>(BOARDS_DATA_COMMANDS.getBoard, { id: 'examples/launch' });
    expect(board.columns.map(each => each.name)).toEqual(['Backlog', 'In progress', 'Review', 'Done']);
    expect(getBoardsState().selected).toBe('examples/launch');
    await expect(run(BOARDS_DATA_COMMANDS.getBoard, { id: 'nowhere' })).rejects.toThrow('There is no board nowhere.');
  });

  it('move a card on the open board, by the name of the column, to the right and to the left', async () => {
    await run(BOARDS_COMMANDS.open, { id: 'examples/launch' });
    const binding = getBoardsState().session?.binding;
    const before = binding?.ops ?? 0;
    const moved = await run<{ card: { column: string; position: number } }>(BOARDS_DATA_COMMANDS.moveCard, {
      card: 'card-pricing',
      column: 'review',
      position: 'top',
    });
    expect(moved.card).toMatchObject({ column: 'Review', position: 1 });
    expect((binding?.ops ?? 0) - before).toBe(1);
    const right = await run<{ card: { column: string } }>(BOARDS_DATA_COMMANDS.moveCardRight, { card: 'card-pricing' });
    expect(right.card.column).toBe('Done');
    await expect(run(BOARDS_DATA_COMMANDS.moveCardRight, { card: 'card-pricing' })).rejects.toThrow(/no column on its right/);
    const left = await run<{ card: { column: string } }>(BOARDS_DATA_COMMANDS.moveCardLeft, { card: 'Decide the pricing page' });
    expect(left.card.column).toBe('Review');
    expect(getBoardsState().session?.state().spec?.cards.find(each => each.id === 'card-pricing')?.column).toBe('review');
  });

  it('create, change, tag, comment and delete a card', async () => {
    await run(BOARDS_COMMANDS.open, { id: 'examples/week' });
    const made = await run<{ card: { id: string; column: string; position: number } }>(BOARDS_DATA_COMMANDS.createCard, {
      column: 'To do',
      title: 'Write the notes',
      tags: ['writing'],
      position: 'top',
    });
    expect(made.card).toMatchObject({ column: 'To do', position: 1 });
    const id = made.card.id;
    await run(BOARDS_DATA_COMMANDS.updateCard, { card: id, description: 'For Friday.' });
    expect(await run(BOARDS_DATA_COMMANDS.setTags, { card: id, tags: ['writing', 'friday'] })).toMatchObject({
      tags: ['writing', 'friday'],
    });
    expect(await run(BOARDS_DATA_COMMANDS.addComment, { card: id, text: 'Started.' })).toMatchObject({ comments: 1 });
    const card = await run<{ description: string; comments: { author: string; text: string }[] }>(BOARDS_DATA_COMMANDS.getCard, { card: id });
    expect(card.description).toBe('For Friday.');
    expect(card.comments[0]).toMatchObject({ author: 'Agent', text: 'Started.' });
    expect(await run(BOARDS_DATA_COMMANDS.deleteCard, { card: id })).toMatchObject({ deleted: id });
    await expect(run(BOARDS_DATA_COMMANDS.getCard, { card: id })).rejects.toThrow(/There is no card/);
  });

  it('add, rename, move and delete a column', async () => {
    await run(BOARDS_COMMANDS.open, { id: 'examples/week' });
    expect(await run(BOARDS_DATA_COMMANDS.addColumn, { name: 'Blocked', position: 2 })).toMatchObject({
      columns: ['To do', 'Blocked', 'In progress', 'Done'],
    });
    expect(await run(BOARDS_DATA_COMMANDS.renameColumn, { column: 'Blocked', name: 'Waiting' })).toMatchObject({
      columns: ['To do', 'Waiting', 'In progress', 'Done'],
    });
    expect(await run(BOARDS_DATA_COMMANDS.moveColumn, { column: 'Waiting', position: 'last' })).toMatchObject({
      columns: ['To do', 'In progress', 'Done', 'Waiting'],
    });
    await expect(run(BOARDS_DATA_COMMANDS.deleteColumn, { column: 'To do' })).rejects.toThrow(/holds 2 cards/);
    expect(await run(BOARDS_DATA_COMMANDS.deleteColumn, { column: 'To do', move_cards_to: 'Waiting' })).toMatchObject({
      columns: ['In progress', 'Done', 'Waiting'],
    });
  });

  it('create a board with its columns, open it, and delete it', async () => {
    const made = await run<{ id: string; columns: { name: string }[] }>(BOARDS_DATA_COMMANDS.createBoard, {
      slug: 'hiring',
      title: 'Hiring',
      columns: ['Applied', 'Interview', 'Offer'],
    });
    expect(made.id).toBe('hiring');
    expect(made.columns.map(each => each.name)).toEqual(['Applied', 'Interview', 'Offer']);
    expect(getBoardsState().selected).toBe('hiring');
    await expect(run(BOARDS_DATA_COMMANDS.createBoard, { slug: 'hiring', title: 'Again' })).rejects.toThrow('There is a board hiring already.');
    await expect(run(BOARDS_DATA_COMMANDS.createBoard, { slug: 'Bad Slug', title: 'X' })).rejects.toThrow(/is not an address/);
    expect(await run(BOARDS_DATA_COMMANDS.updateBoard, { title: 'Hiring 2027' })).toMatchObject({ title: 'Hiring 2027' });
    expect(getBoardsState().entries.find(each => each.id === 'hiring')?.title).toBe('Hiring 2027');
    await expect(run(BOARDS_DATA_COMMANDS.deleteBoard)).rejects.toThrow(/Which board\?/);
    expect(await run(BOARDS_DATA_COMMANDS.deleteBoard, { id: 'hiring' })).toEqual({ ok: true, id: 'hiring' });
    expect(getBoardsState().selected).toBeUndefined();
  });

  it('open a board with one of its cards, and answer an error for one that is not there', async () => {
    expect(await run(BOARDS_COMMANDS.open, { id: 'examples/launch', card: 'card-sync' })).toEqual({ ok: true, id: 'examples/launch' });
    expect(getBoardsState().openCard).toBe('card-sync');
    expect(await run(BOARDS_COMMANDS.open, { id: 'nope' })).toMatchObject({ ok: false });
    expect(await run(BOARDS_COMMANDS.open)).toMatchObject({ ok: false });
  });
});
