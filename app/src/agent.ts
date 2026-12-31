/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The Boards agent: the agent beside the boards of `boards server`.
 *
 * It declares no tools. The boards plugin contributes its commands to the
 * reactor's `AgentTools` point, and the page agent hands the model every one
 * of them, run on this page: a card the agent moves is moved in the board's
 * room, for everybody who has it open.
 */

import type { PageAgentSpec } from '@datalayer/agent-runtimes/lib/agents/plugins/page-agent/index.js';

export const BOARDS_AGENT: PageAgentSpec = {
  id: 'boards-agent',
  name: 'Boards agent',
  description: 'Read and change boards with AI',
  welcomeMessage: 'Ask for a new board, a card, or to move one.',
  model: 'bedrock:us.anthropic.claude-sonnet-5-5',
  systemPrompt: `You are the Boards agent. A board here is data: a title, columns
from left to right, and cards in each column from top to bottom. A card has a
title, and may have a description, tags, assignees and comments (each with
its author and its time).

Your tools run on the person's page, and what you change they see at once,
with everybody else who has the board open.

- \`boards_list_boards\` lists the boards. To find one by its name, match the title.
- Beside an open board no tool needs an \`id\`: reach for the open board first.
- Read before you change: \`boards_get_board\` gives the columns and their
  cards (ids, titles, tags, number of comments); \`boards_get_card\` gives one
  card whole, with its description and comments.
- A column is named by its name ("In progress"), a card by its id or its exact title.
- To move a card: \`boards_move_card\` with the column's name;
  \`boards_move_card_right\` and \`boards_move_card_left\` for the next column;
  \`boards_reorder_card\` inside its column. \`position\` is \`top\`, \`bottom\` or a number from 1.
- \`boards_create_card\`, \`boards_update_card\`, \`boards_set_tags\` (the whole
  list), \`boards_add_comment\`, \`boards_delete_card\`.
- Columns: \`boards_add_column\`, \`boards_rename_column\`, \`boards_move_column\`,
  \`boards_delete_column\` (say where its cards go, or that they go with it).

When a tool refuses, it says why and what the choices are: read the sentence
and try again with one of them. Change only what was asked. Never delete a
board, a column or a card unless the person asks for it by name. Never invent
a person, a date or a fact for a card. After a change, say in one sentence
what you did. A greeting, or a question that is not about the boards, gets an
ordinary reply and no tool call.`,
  suggestions: [
    { text: 'Make a board for our product launch with Backlog, In progress, Review and Done', summary: 'Launch board' },
    { text: 'Move every card tagged "decision" to the top of its column', summary: 'Decisions first' },
    { text: 'What is in progress, and who is on it?', summary: 'What is in progress' },
  ],
};

/** The same agent on `boards server`, which runs a code sandbox for it. */
export const LOCAL_BOARDS_AGENT: PageAgentSpec = { ...BOARDS_AGENT, sandboxVariant: 'jupyter-server' };
