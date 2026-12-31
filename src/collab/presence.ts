/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * Who else is on a board, and where: the shapes a board exchanges with the
 * room it is given. The room itself (the websocket, the presence store) is
 * `@datalayer/loro-sync`'s: `joinRoom({ kind: 'board', … })` answers a
 * `BoardRoom`. A board names only what it uses of it, so a board that is
 * the person's alone is in a room too, one that goes nowhere
 * (`localBoardRoom`): the same code draws and changes both.
 *
 * @module collab/presence
 */

import { LoroDoc } from 'loro-crdt';
import type { BoardSpec } from '../types';
import { BoardBinding } from './binding';

/** Where a person is on a board: the card they have open, by its id. */
export type BoardSelection = { card: string };

/** Somebody else in the room, as the room tells it: one entry per person, whatever their tabs. */
export type RoomCollaborator = {
  id: string;
  name: string;
  color: string;
  avatarUrl?: string;
  peerIds: readonly (string | number | bigint)[];
  /** What they published: a `BoardSelection` in a board's room. */
  selection: unknown;
  focused: boolean;
};

/** The presence of a room: this person's, published; the others', read and followed. */
export type BoardRoomPresence = {
  /** Throttled by the room: the last value always goes out. */
  setLocal(value: { selection?: BoardSelection | null; focused?: boolean }): void;
  peers(): RoomCollaborator[];
  subscribe(listener: () => void): () => void;
};

/** What a room says went wrong; `fatal` when it stopped for good (refused, no token, another kind). */
export type BoardRoomError = { code: string; message: string; fatal: boolean };

/**
 * A room a board is edited in: what a board uses of a `Room` of
 * `@datalayer/loro-sync`. `synced` and `readOnly` are the room's word at the
 * moment they are read, and `on` tells when they change.
 */
export type BoardRoom = {
  readonly doc: LoroDoc;
  readonly presence: BoardRoomPresence;
  /** The room holds what the server holds, and the server what the room holds. */
  readonly synced: boolean;
  /** The person may read the board, not change it. */
  readonly readOnly: boolean;
  on(event: 'synced' | 'readOnly', listener: (value: boolean) => void): () => void;
  on(event: 'error', listener: (error: BoardRoomError) => void): () => void;
  close(): void;
};

/** Who the person here is, for the others: the same for every tab and device of one person. */
export type BoardUser = { id: string; name: string; color: string; avatarUrl?: string };

/** A token, or how to ask for one when the room connects again. */
export type BoardRoomToken = string | (() => string | Promise<string>);

/**
 * What it takes to join a board's room: `joinRoom`'s options without the
 * kind (a board), the seed (the board is seeded by its binding) and the
 * document (the room's own). `url` is the base: the room is at
 * `<url>/board/<id>?token=`.
 */
export type BoardRoomOptions = {
  url: string;
  id: string;
  token?: BoardRoomToken;
  user: BoardUser;
  /** What the host already knows of its access. The server has the last word. */
  readOnly?: boolean;
  /** Connect at once. Default true. */
  connect?: boolean;
};

/**
 * The one thing a board is given to be edited with others: a room the host
 * joined (and closes), or what it takes to join one (joined when the board
 * mounts, left when it goes).
 */
export type BoardCollaborationSource = BoardRoom | BoardRoomOptions;

/**
 * Somebody else on a board, ready for the `Collaborators` component of
 * `@datalayer/primer-addons`: `detail` says the card they have open.
 */
export type BoardCollaborator = {
  id: string;
  name: string;
  color: string;
  avatarUrl?: string;
  focused: boolean;
  /** The title of the card they have open; empty while they have none. */
  detail: string;
  /** The id of the card they have open, when it is still on the board. */
  card?: string;
};

/** Whether `source` is a room already joined, rather than what it takes to join one. */
export const isBoardRoom = (source: BoardCollaborationSource): source is BoardRoom =>
  typeof (source as BoardRoom).on === 'function' && 'doc' in source;

/** Whether what a peer published is a place on a board. */
export const isBoardSelection = (value: unknown): value is BoardSelection =>
  value !== null && typeof value === 'object' && typeof (value as BoardSelection).card === 'string';

const NOBODY: RoomCollaborator[] = [];

/**
 * A room that goes nowhere: the board of one person, in their own document.
 * Always in step, nobody else in it. `spec` is the board it starts with;
 * `readOnly` makes it a board that is only read.
 */
export const localBoardRoom = (options: { spec?: BoardSpec; doc?: LoroDoc; readOnly?: boolean } = {}): BoardRoom => {
  const doc = options.doc ?? new LoroDoc();
  if (options.spec) {
    const binding = new BoardBinding(doc);
    if (!binding.seeded) {
      binding.seed(options.spec);
    }
    binding.dispose();
  }
  return {
    doc,
    presence: {
      setLocal: () => undefined,
      peers: () => NOBODY,
      subscribe: () => () => undefined,
    },
    synced: true,
    readOnly: options.readOnly === true,
    on: () => () => undefined,
    close: () => undefined,
  };
};
