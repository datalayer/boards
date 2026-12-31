/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * A board in a room: the binding of its document, its history, and the
 * presence of the people on it, as one object a view subscribes to.
 *
 * One per room, shared by whatever shows the board (the editor, the plugin's
 * store, an agent's tools): `boardCollaborationOf(room)`.
 *
 * It follows the room: a room is joined before the server said whether it
 * may be written (`readOnly`) and before its board arrived (`synced`), so
 * the session is told both and says them in its state.
 *
 * Two things change here and they are kept apart, so that each redraws only
 * what shows it: the board (`state()`) and the people (`collaborators()`,
 * `onCard()`). Each answers the same object until it changes, which is what
 * `useSyncExternalStore` needs to leave alone a view that shows the other.
 *
 * @module collab/session
 */

import type { BoardSpec } from '../types';
import { BoardBinding } from './binding';
import { isBoardSelection, type BoardCollaborator, type BoardRoom } from './presence';

/** The origins of the room's own commits (its `meta`): never a step of the person's undo. */
const ROOM_ORIGIN_PREFIX = 'sync-';

/** What a board's room is at one moment. The same object until something of it changes. */
export type BoardCollaborationState = {
  /** The board, or `undefined` while the room holds none yet. */
  spec?: BoardSpec;
  canUndo: boolean;
  canRedo: boolean;
  /** The room holds what the server holds. False while it joins, and while the connection is lost. */
  synced: boolean;
  /** The person may read the board, not change it. */
  readOnly: boolean;
  /** Why the room stopped for good (refused, another kind), when it did. */
  problem?: string;
};

const NOBODY: readonly BoardCollaborator[] = Object.freeze([]);

export class BoardCollaboration {
  readonly room: BoardRoom;
  /** The board's document: every change of the board is one of its methods, or an operation of `operations`. */
  readonly binding: BoardBinding;
  readonly #listeners = new Set<() => void>();
  readonly #unsubscribe: (() => void)[] = [];
  #state: BoardCollaborationState;
  #people: readonly BoardCollaborator[] = NOBODY;
  #onCard = new Map<string, readonly BoardCollaborator[]>();
  #problem?: string;
  /** The board an empty room starts from, until the room has one. */
  #offered?: BoardSpec;
  #published?: string;
  #card: string | null = null;
  #focused = true;
  #holders = 0;
  #disposed = false;

  constructor(room: BoardRoom) {
    this.room = room;
    this.binding = new BoardBinding(room.doc, {
      readOnly: room.readOnly,
      // Told of every change of the document, the person's own included.
      onChange: () => this.#changed(false),
      undoExcludeOriginPrefixes: [ROOM_ORIGIN_PREFIX],
    });
    this.#state = this.#read();
    this.#place(this.#collaborators(NOBODY));
    this.#unsubscribe.push(
      room.presence.subscribe(() => this.#changed(true)),
      room.on('readOnly', () => {
        this.binding.readOnly = room.readOnly;
        this.#seedIfDue();
        this.#changed(false);
      }),
      room.on('synced', () => {
        // At once: the less time an empty room stays empty, the less often two people seed it.
        this.#seedIfDue();
        this.#changed(false);
      }),
      room.on('error', error => {
        if (error.fatal) {
          this.#problem = error.message;
          this.#changed(false);
        }
      }),
    );
  }

  get readOnly(): boolean {
    return this.binding.readOnly;
  }

  /** What the room is now: the same object until it changes. */
  state(): BoardCollaborationState {
    return this.#state;
  }

  /** Told when the board or the people changed. An arrow: handed as it is to `useSyncExternalStore`. */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** The others on the board. The same array until one of them changes. */
  readonly collaborators = (): readonly BoardCollaborator[] => this.#people;

  /** The others who have the card open. The same array until one of them comes, goes or changes. */
  readonly onCard = (card: string): readonly BoardCollaborator[] => this.#onCard.get(card) ?? NOBODY;

  /**
   * The board an empty room starts from. The first person in seeds the room:
   * now when the room is synced, holds no board and may be written; else at
   * the moment it becomes so. Never in a room that has a board, nor before
   * the sync, when an empty document only means nothing arrived yet. Two
   * people who arrive in the same instant may both seed: the room then keeps
   * one board, the same for everybody (see `binding.ts`).
   */
  seed(spec: BoardSpec): void {
    if (this.binding.seeded) {
      return;
    }
    this.#offered = spec;
    this.#seedIfDue();
  }

  undo(): void {
    if (this.binding.canUndo()) {
      this.binding.undo();
      this.#changed(false);
    }
  }

  redo(): void {
    if (this.binding.canRedo()) {
      this.binding.redo();
      this.#changed(false);
    }
  }

  /** The card the person here has open, or none. Published only when it changes; the room throttles what goes out. */
  select(card: string | null): void {
    this.#card = card;
    this.#publish();
  }

  /** Whether the person here is looking at the board. */
  focus(focused: boolean): void {
    this.#focused = focused;
    this.#publish();
  }

  /** One more holder of the room's session. */
  retain(): void {
    this.#holders += 1;
  }

  /** A holder left: the session ends with its last one, unless it is taken again at once. */
  release(): void {
    this.#holders -= 1;
    if (this.#holders <= 0) {
      setTimeout(() => {
        if (this.#holders <= 0) {
          this.dispose();
        }
      }, 0);
    }
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.binding.dispose();
    this.#unsubscribe.forEach(unsubscribe => unsubscribe());
    this.#listeners.clear();
    if (sessions.get(this.room) === this) {
      sessions.delete(this.room);
    }
  }

  /** Seed the room with the board it was offered, when it is the moment to. */
  #seedIfDue(): void {
    if (this.#disposed || !this.#offered) {
      return;
    }
    if (this.binding.seeded) {
      this.#offered = undefined;
      return;
    }
    if (!this.room.synced || this.readOnly) {
      return;
    }
    const offered = this.#offered;
    this.#offered = undefined;
    this.binding.seed(offered);
    this.#changed(false);
  }

  #publish(): void {
    const key = `${this.#focused ? 1 : 0}|${this.#card ?? ''}`;
    if (key === this.#published) {
      return;
    }
    this.#published = key;
    this.room.presence.setLocal({ selection: this.#card ? { card: this.#card } : null, focused: this.#focused });
  }

  #collaborators(previous: readonly BoardCollaborator[]): readonly BoardCollaborator[] {
    const peers = this.room.presence.peers();
    if (peers.length === 0) {
      return NOBODY;
    }
    const cards = this.#state?.spec?.cards ?? [];
    let same = peers.length === previous.length;
    const rows = peers.map((peer, at) => {
      const selected = isBoardSelection(peer.selection) ? peer.selection.card : undefined;
      const card = selected ? cards.find(each => each.id === selected) : undefined;
      const detail = card?.title ?? '';
      const was = previous[at];
      if (
        was &&
        was.id === peer.id &&
        was.name === peer.name &&
        was.color === peer.color &&
        was.avatarUrl === peer.avatarUrl &&
        was.focused === peer.focused &&
        was.card === card?.id &&
        was.detail === detail
      ) {
        return was;
      }
      same = false;
      const row: BoardCollaborator = { id: peer.id, name: peer.name, color: peer.color, focused: peer.focused, detail };
      if (peer.avatarUrl) {
        row.avatarUrl = peer.avatarUrl;
      }
      if (card) {
        row.card = card.id;
      }
      return row;
    });
    return same ? previous : rows;
  }

  /** The people, by the card each has open. A card whose people did not change keeps its array. */
  #place(people: readonly BoardCollaborator[]): void {
    const onCard = new Map<string, readonly BoardCollaborator[]>();
    for (const each of people) {
      if (each.card) {
        onCard.set(each.card, [...(onCard.get(each.card) ?? []), each]);
      }
    }
    for (const [card, there] of onCard) {
      const was = this.#onCard.get(card);
      if (was && was.length === there.length && was.every((each, at) => each === there[at])) {
        onCard.set(card, was);
      }
    }
    this.#people = people;
    this.#onCard = onCard;
  }

  #read(): BoardCollaborationState {
    const state: BoardCollaborationState = {
      spec: this.binding.seeded ? this.binding.read() : undefined,
      canUndo: this.binding.canUndo(),
      canRedo: this.binding.canRedo(),
      synced: this.room.synced,
      readOnly: this.binding.readOnly,
    };
    if (this.#problem) {
      state.problem = this.#problem;
    }
    return state;
  }

  /** Something may have changed: a new state when the board has, the people placed again when they have, and the listeners told. */
  #changed(people: boolean): void {
    if (this.#disposed) {
      return;
    }
    const was = this.#state;
    const next = this.#read();
    const board =
      next.spec !== was.spec ||
      next.canUndo !== was.canUndo ||
      next.canRedo !== was.canRedo ||
      next.synced !== was.synced ||
      next.readOnly !== was.readOnly ||
      next.problem !== was.problem;
    if (board) {
      this.#state = next;
    }
    // The others are said by the title of their card: a board whose cards changed places them again.
    let moved = false;
    if (people || next.spec?.cards !== was.spec?.cards) {
      const rows = this.#collaborators(this.#people);
      if (rows !== this.#people) {
        this.#place(rows);
        moved = true;
      }
    }
    if (!board && !moved) {
      return;
    }
    for (const listener of [...this.#listeners]) {
      listener();
    }
  }
}

const sessions = new WeakMap<BoardRoom, BoardCollaboration>();

/** The session of a room: the one every view of the board shares, made on first ask. */
export const boardCollaborationOf = (room: BoardRoom): BoardCollaboration => {
  let session = sessions.get(room);
  if (!session) {
    session = new BoardCollaboration(room);
    sessions.set(room, session);
  }
  return session;
};
