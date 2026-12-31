/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * A board's room, in React: the seam between the views of a board and what
 * they are given to be edited with others (`collaboration`: a room the host
 * joined, or what it takes to join one).
 *
 * `@datalayer/loro-sync` is loaded when the first room is joined from here,
 * not before.
 *
 * What redraws: a hook that reads the board (`useBoardSessionState`) is not
 * redrawn when somebody moves, and one that reads people
 * (`useBoardCollaborators`, `useCardCollaborators`) is not redrawn when the
 * board changes, nor when somebody opens another card than the one it shows.
 *
 * @module collab/react
 */

import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { BoardSpec } from '../types';
import {
  isBoardRoom,
  type BoardCollaborationSource,
  type BoardCollaborator,
  type BoardRoom,
  type BoardRoomOptions,
} from './presence';
import { boardCollaborationOf, type BoardCollaboration, type BoardCollaborationState } from './session';

const NOTHING: BoardCollaborationState = Object.freeze({
  spec: undefined,
  canUndo: false,
  canRedo: false,
  synced: false,
  readOnly: true,
});
const NOBODY: readonly BoardCollaborator[] = Object.freeze([]);
const noSubscription = (): (() => void) => () => undefined;
const nothing = (): BoardCollaborationState => NOTHING;
const nobody = (): readonly BoardCollaborator[] => NOBODY;

/**
 * The room of `source`: the room itself when the host joined it; else the
 * room joined from here for as long as the component is mounted and the
 * address (`url`, `id`) stays the same, and closed after. One websocket per
 * address. `undefined` with no source, and until the room is joined.
 */
export const useJoinedBoardRoom = (source: BoardCollaborationSource | undefined): BoardRoom | undefined => {
  const given: BoardRoom | undefined = source && isBoardRoom(source) ? source : undefined;
  const options: BoardRoomOptions | undefined = source && !isBoardRoom(source) ? source : undefined;
  const latest = useRef(options);
  latest.current = options;
  const address = options ? `${options.url}\n${options.id}` : undefined;
  const [joined, setJoined] = useState<{ address: string; room: BoardRoom } | undefined>();
  const [failure, setFailure] = useState<unknown>();
  useEffect(() => {
    const wanted = latest.current;
    if (!address || !wanted) {
      return undefined;
    }
    let left = false;
    let room: BoardRoom | undefined;
    void import('./room')
      // Not connected until it is known the component stayed: a mount undone at once opens no socket.
      .then(({ joinBoardRoom }) => joinBoardRoom({ ...wanted, connect: false }))
      .then(
        made => {
          if (left) {
            made.close();
            return;
          }
          room = made;
          if (wanted.connect !== false) {
            made.connect();
          }
          setJoined({ address, room: made });
        },
        error => {
          if (!left) {
            setFailure(error);
          }
        },
      );
    return () => {
      left = true;
      room?.close();
    };
  }, [address]);
  if (failure) {
    throw failure;
  }
  return given ?? (joined && joined.address === address ? joined.room : undefined);
};

/** The session of `room`, held while the component is mounted; `undefined` with no room. */
export const useBoardSession = (room: BoardRoom | undefined): BoardCollaboration | undefined => {
  const [session, setSession] = useState<BoardCollaboration | undefined>();
  useEffect(() => {
    if (!room) {
      setSession(undefined);
      return undefined;
    }
    const held = boardCollaborationOf(room);
    held.retain();
    setSession(held);
    return () => held.release();
  }, [room]);
  return session && session.room === room ? session : undefined;
};

/** What a session's board is now, followed: the same object until it changes. Not redrawn when somebody moves. */
export const useBoardSessionState = (session: BoardCollaboration | undefined): BoardCollaborationState =>
  useSyncExternalStore<BoardCollaborationState>(
    session ? session.subscribe : noSubscription,
    session ? () => session.state() : nothing,
    nothing,
  );

/** A board held by a room: the session every change goes through, and what it is now. */
export type BoardCollaborationHandle = BoardCollaborationState & {
  /** The room. `undefined` until it is joined. */
  room?: BoardRoom;
  /** The session: its `binding` is what changes the board. `undefined` until the room is joined. */
  session?: BoardCollaboration;
};

/**
 * The board of a room, live: `source` is a room the host joined, or what it
 * takes to join one (joined here, for as long as the component is mounted).
 * `seed` is the board an empty room starts from (the one the host loaded):
 * written once the room is synced and still holds none, by whoever may
 * write.
 */
export const useBoardCollaboration = (
  source: BoardCollaborationSource | undefined,
  options: { seed?: BoardSpec } = {},
): BoardCollaborationHandle => {
  const room = useJoinedBoardRoom(source);
  const session = useBoardSession(room);
  const state = useBoardSessionState(session);
  const { seed } = options;
  useEffect(() => {
    if (session && seed) {
      // Kept by the session until the room is synced, and dropped if a board arrives first.
      session.seed(seed);
    }
  }, [session, seed]);
  return session ? { ...state, room, session } : state;
};

/** The session of the board drawn around a component: `BoardView` provides it. */
export const BoardCollaborationContext = createContext<BoardCollaboration | undefined>(undefined);

/** The session of `room` when one is given, else the one of the board drawn around the component. */
export const useBoardSessionAround = (room?: BoardRoom): BoardCollaboration | undefined => {
  const around = useContext(BoardCollaborationContext);
  const own = useBoardSession(room);
  return room ? own : around;
};

/** The others of a session: the same array until one of them changes. */
export const useSessionCollaborators = (session: BoardCollaboration | undefined): readonly BoardCollaborator[] =>
  useSyncExternalStore<readonly BoardCollaborator[]>(
    session ? session.subscribe : noSubscription,
    session ? session.collaborators : nobody,
    nobody,
  );

/**
 * The others on a board, each with the card they have open (`detail`: its
 * title), ready for `Collaborators` of `@datalayer/primer-addons`. Inside a
 * `BoardView` it needs no argument; a host's header gives it the room.
 */
export const useBoardCollaborators = (room?: BoardRoom): readonly BoardCollaborator[] =>
  useSessionCollaborators(useBoardSessionAround(room));

/** The others who have `card` open: redrawn only when one of them comes, goes or changes. */
export const useCardCollaborators = (
  session: Pick<BoardCollaboration, 'subscribe' | 'onCard'> | undefined,
  card: string,
): readonly BoardCollaborator[] =>
  useSyncExternalStore<readonly BoardCollaborator[]>(
    session ? session.subscribe : noSubscription,
    session ? () => session.onCard(card) : nobody,
    nobody,
  );

/**
 * Publish where the person here is (the card they have open; whether the
 * window has the focus), only when it changes. It reads nobody: the view
 * that calls it is not redrawn when somebody moves.
 */
export const useBoardPresence = (session: BoardCollaboration | undefined, card: string | null): void => {
  useEffect(() => {
    session?.select(card);
  }, [session, card]);
  useEffect(() => {
    if (!session || typeof window === 'undefined') {
      return undefined;
    }
    const look = () => session.focus(document.visibilityState !== 'hidden' && document.hasFocus());
    look();
    window.addEventListener('focus', look);
    window.addEventListener('blur', look);
    document.addEventListener('visibilitychange', look);
    return () => {
      window.removeEventListener('focus', look);
      window.removeEventListener('blur', look);
      document.removeEventListener('visibilitychange', look);
    };
  }, [session]);
};
