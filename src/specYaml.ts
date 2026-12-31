/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * A board written as YAML, the way its file and the boards server hold it:
 * `board`, `columns`, `cards`, the cards grouped by column, text over several
 * lines as a literal block. Reading checks: text that is not a board is
 * refused with the reason.
 *
 * @module specYaml
 */

import { Document, Scalar, isScalar, parse, visit } from 'yaml';
import { InvalidBoard, checkedBoard, normalizeBoard } from './spec';
import type { BoardSpec } from './types';

/** A board as YAML, in its written form (`normalizeBoard`). */
export const boardToYaml = (spec: BoardSpec): string => {
  const document = new Document(normalizeBoard(spec));
  visit(document, {
    Scalar(_key, node) {
      if (isScalar(node) && typeof node.value === 'string' && node.value.includes('\n')) {
        node.type = Scalar.BLOCK_LITERAL;
      }
    },
  });
  return document.toString({ lineWidth: 0, indentSeq: true });
};

/** A board read from YAML and checked; `InvalidBoard` says why not. */
export const parseBoardYaml = (text: string): BoardSpec => {
  let data: unknown;
  try {
    // The core schema: a time stays the text it is written as, and only `true` and `false` are booleans.
    data = parse(text, { schema: 'core' });
  } catch (error) {
    const said = (error instanceof Error ? error.message : String(error)).split('\n')[0];
    throw new InvalidBoard(`Not YAML: ${said}`);
  }
  return checkedBoard(data);
};
