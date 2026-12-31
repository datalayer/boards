/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * A board, edited: alone, from the board it is given (`defaultValue`, told
 * of every change through `onChange`), or with others, in the room it is
 * given (`collaboration`: a room the host joined, or what it takes to join
 * one; `defaultValue` is then what an empty room starts from).
 *
 * @module components/BoardEditor
 */

import { useEffect, useMemo, useRef, type JSX, type ReactNode } from 'react';
import { Flash, Spinner, Text } from '@primer/react';
import { Box } from '@datalayer/primer-addons';
import { localBoardRoom, type BoardCollaborationSource } from '../collab/presence';
import { useBoardCollaboration } from '../collab/react';
import { normalizeBoard, starterBoard } from '../spec';
import type { BoardSpec } from '../types';
import { BoardView } from './BoardView';

export type BoardEditorProps = {
  /** The board to start from: the whole board when alone, the seed of an empty room with others. */
  defaultValue?: BoardSpec;
  /** Told the board after each change, in the form it is written in. */
  onChange?: (board: BoardSpec) => void;
  /** The room to edit the board in with others; absent, the board is the person's alone. */
  collaboration?: BoardCollaborationSource;
  /** The board is only read. With a room, the room has the last word. */
  readOnly?: boolean;
  /** Who writes the comments made here. */
  author?: string;
  openCard?: string | null;
  onOpenCard?: (card: string | null) => void;
  /** Draw the title, the people and the history above the columns. Default true. */
  header?: boolean;
  /** What the host adds at the end of the header: its own buttons (Share, Save). */
  actions?: ReactNode;
};

export const BoardEditor = ({
  defaultValue,
  onChange,
  collaboration,
  readOnly,
  author,
  openCard,
  onOpenCard,
  header,
  actions,
}: BoardEditorProps): JSX.Element => {
  const first = useRef(defaultValue);
  // Alone: a room that goes nowhere, made once, holding the board from the start.
  const own = useMemo(
    () => (collaboration ? undefined : localBoardRoom({ spec: first.current ?? starterBoard('Board'), readOnly })),
    [collaboration, readOnly],
  );
  const { session, spec, problem } = useBoardCollaboration(collaboration ?? own, {
    seed: collaboration ? defaultValue : undefined,
  });

  const told = useRef<BoardSpec | undefined>(undefined);
  const tell = useRef(onChange);
  tell.current = onChange;
  useEffect(() => {
    if (!spec) {
      return;
    }
    if (told.current !== undefined && told.current !== spec) {
      tell.current?.(normalizeBoard(spec));
    }
    told.current = spec;
  }, [spec]);

  if (problem && !spec) {
    return (
      <Box p={3}>
        <Flash variant="danger">{problem}</Flash>
      </Box>
    );
  }
  if (!session || !spec) {
    return (
      <Box display="flex" alignItems="center" gap={2} p={3} color="fg.muted" data-board-opening="">
        <Spinner size="small" />
        <Text sx={{ fontSize: 1 }}>Opening the board…</Text>
      </Box>
    );
  }
  return <BoardView session={session} author={author} openCard={openCard} onOpenCard={onOpenCard} header={header} actions={actions} />;
};

export default BoardEditor;
