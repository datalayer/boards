/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * Who else is on a board, in its header: the avatars of
 * `@datalayer/primer-addons`, each saying the card its person has open, and
 * a press on one opening that card. Beside them, that the board is read
 * only here, that the connection to the room is lost, or that the room
 * closed for good, when it is so.
 *
 * It follows the session by itself: the header around it is not redrawn
 * when somebody moves.
 *
 * @module collab/BoardCollaborators
 */

import { useMemo, type JSX } from 'react';
import { Label } from '@primer/react';
import { Box, Collaborators, type Collaborator } from '@datalayer/primer-addons';
import type { BoardRoom } from './presence';
import { useBoardSessionAround, useBoardSessionState, useSessionCollaborators } from './react';

export type BoardCollaboratorsProps = {
  /** The board's room; absent inside a `BoardView`, which is then the board around. */
  room?: BoardRoom;
  /** Open the card of this id: what a press on somebody does. */
  onGo?: (card: string) => void;
  /** How many avatars before the "+N" chip. */
  max?: number;
};

export const BoardCollaborators = ({ room, onGo, max }: BoardCollaboratorsProps): JSX.Element | null => {
  const session = useBoardSessionAround(room);
  const people = useSessionCollaborators(session);
  const { readOnly, synced, spec, problem } = useBoardSessionState(session);
  const rows = useMemo<Collaborator[]>(
    () =>
      people.map(each => ({
        id: each.id,
        name: each.name,
        color: each.color,
        avatarUrl: each.avatarUrl,
        focused: each.focused,
        detail: each.detail || undefined,
      })),
    [people],
  );
  if (!session) {
    return null;
  }
  const go = onGo
    ? (pressed: Collaborator) => {
        const card = people.find(each => each.id === pressed.id)?.card;
        if (card) {
          onGo(card);
        }
      }
    : undefined;
  // Joined and showing a board, but no longer in step with the server: what is changed is kept and sent when it is back.
  const offline = Boolean(spec) && !synced && !problem;
  return (
    <Box display="flex" alignItems="center" gap={2} data-board-collaborators="">
      {problem && (
        <Label variant="danger" data-board-room-problem="" title={problem}>
          Room closed
        </Label>
      )}
      {offline && (
        <Label variant="attention" data-board-offline="" title="Changes made here are kept and sent when the connection is back.">
          Offline
        </Label>
      )}
      {readOnly && Boolean(spec) && (
        <Label variant="secondary" data-board-read-only="" title="You may read this board, not change it.">
          Read only
        </Label>
      )}
      {rows.length > 0 && <Collaborators collaborators={rows} onSelect={go} max={max} aria-label="People on this board" />}
    </Box>
  );
};

export default BoardCollaborators;
