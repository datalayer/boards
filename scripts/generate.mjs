/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * Give the Python half what the two packages share.
 *
 * `src/board.schema.json` is the one JSON Schema of a board, and
 * `src/plugin/agentTools.json` the one declaration of what an agent may do
 * with the boards plugin. The Python package cannot import from `src/`, so
 * the build copies both into it, verbatim; a test fails when they differ.
 */

import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const copies = [
  ['src/board.schema.json', 'datalayer_boards/board.schema.json'],
  ['src/plugin/agentTools.json', 'datalayer_boards/agent_tools.json'],
];
for (const [from, to] of copies) {
  const target = resolve(root, to);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(resolve(root, from), target);
  console.log(`${from} → ${to}`);
}
