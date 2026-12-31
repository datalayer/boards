/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The boards plugin's state: which boards there are, which one is open, and
 * the room it is open in.
 *
 * Module-level, like every Reactor plugin's store: no provider to mount, the
 * list, the view, the dialogs and the commands share it, and a command run
 * by an agent moves the same screen.
 *
 * An open board is always in a room (`BoardCollaboration`): the room of the
 * boards server it came from, where whoever else has it open edits it too
 * and the server writes its file; the room of its space, for a board opened
 * from the reader's spaces; or a room that goes nowhere, for a board that
 * only lives on this page. Every change, a person's or an agent's, is an
 * operation of that room's document.
 *
 * @module plugin/store
 */

import { useSyncExternalStore } from 'react';
import type { OpenArtifactRequest } from '@datalayer/reactor';
import type { BoardBinding } from '../collab/binding';
import { localBoardRoom, type BoardRoom, type BoardUser } from '../collab/presence';
import { boardRoomOptionsOf, joinBoardRoom, type BoardDoorAnswer } from '../collab/room';
import { boardCollaborationOf, type BoardCollaboration } from '../collab/session';
import type { SpaceBoardRooms } from '../collab/spaceRooms';
import { BoardRefusal } from '../find';
import { COLUMN_NAME_MAX, TITLE_MAX, checkedBoard, columnIdFor, normalizeBoard, starterBoard } from '../spec';
import { boardToYaml, parseBoardYaml } from '../specYaml';
import type { BoardSpec } from '../types';

/** A board in the list: enough to choose it and to address it. */
export type BoardEntry = {
  /** `collection/slug`, or `slug`. */
  id: string;
  title: string;
  description?: string;
  columns: number;
  cards: number;
  /** Where it is kept: a boards server, this page, or one of the reader's spaces. */
  source: 'server' | 'session' | 'space';
  /** The space it was opened from, for a person reading the list. */
  space?: string;
};

export type BoardsState = {
  entries: readonly BoardEntry[];
  /** The id of the open board, or none: the list is shown instead. */
  selected?: string;
  /** The room of the open board, once it is joined. */
  session?: BoardCollaboration;
  /** The card that is open on the open board. */
  openCard: string | null;
  /** Whether the "new board" dialog is on screen. */
  creating: boolean;
  /** The board the delete confirmation is open for, by id. */
  deleting?: string;
  /** The last thing that went wrong, for the list to show. */
  error?: string;
};

const ID_SEGMENT = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SPACE_COLLECTION = 'space';
const DEFAULT_USER: BoardUser = { id: 'local', name: 'Me', color: '#0969da' };
/** How long after the last change a board of a space without a room is written back. */
const WRITE_BACK_MS = 800;
/** How long a board may take to arrive from its room before a tool gives up. */
const READY_MS = 10_000;

let state: BoardsState = { entries: [], openCard: null, creating: false };
const listeners = new Set<() => void>();
let backendUrl: string | undefined;
let spaceRooms: SpaceBoardRooms | undefined;
let user: () => BoardUser = () => DEFAULT_USER;
/** The boards that live on this page, each in its room. */
const memory = new Map<string, BoardRoom>();
/** The boards opened from a space: how each is read, written, and joined. */
const spaces = new Map<string, { request: OpenArtifactRequest; door?: BoardDoorAnswer; text: boolean }>();
let current: { id: string; room: BoardRoom; owned: boolean; session: BoardCollaboration; stop: () => void } | undefined;
let turn = 0;

const set = (patch: Partial<BoardsState>): void => {
  state = { ...state, ...patch };
  listeners.forEach(listener => listener());
};

export const getBoardsState = (): BoardsState => state;
export const subscribeBoards = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const useBoardsState = (): BoardsState => useSyncExternalStore(subscribeBoards, getBoardsState, getBoardsState);

const sentence = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const entryOf = (id: string, spec: BoardSpec, source: BoardEntry['source'], space?: string): BoardEntry => ({
  id,
  title: spec.board.title,
  ...(spec.board.description ? { description: spec.board.description } : {}),
  columns: spec.columns.length,
  cards: spec.cards.length,
  source,
  ...(space ? { space } : {}),
});

const put = (entry: BoardEntry): void => {
  const others = state.entries.filter(each => each.id !== entry.id);
  set({ entries: [...others, entry].sort((a, b) => a.id.localeCompare(b.id)) });
};

/** The boards server the plugin lists, opens and creates boards on; none for a host that has none. */
export const configureBoardsBackend = (url: string | undefined): void => {
  backendUrl = url === undefined ? undefined : url.replace(/\/+$/, '');
};

/** What makes the boards of a space rooms (`datalayerBoardRooms` for the Datalayer spaces). */
export const configureSpaceBoardRooms = (rooms: SpaceBoardRooms | undefined): void => {
  spaceRooms = rooms;
};

/** Who the person here is in a room, read each time a board is opened. */
export const configureBoardsUser = (who: (() => BoardUser) | undefined): void => {
  user = who ?? (() => DEFAULT_USER);
};

/** Boards that live on this page: examples, or what a host hands in. Each gets its own room. */
export const registerBoards = (boards: readonly { id: string; spec: BoardSpec }[]): void => {
  for (const each of boards) {
    const spec = checkedBoard(each.spec);
    memory.set(each.id, localBoardRoom({ spec }));
    put(entryOf(each.id, spec, 'session'));
  }
};

const address = (path: string): string => {
  const base = backendUrl ?? '';
  const href = `${base}${path}`;
  return /^https?:\/\//.test(href) || typeof window === 'undefined' ? href : new URL(href, window.location.href).href;
};

const idPath = (id: string): string => id.split('/').map(encodeURIComponent).join('/');

const said = async (response: Response, what: string): Promise<Error> => {
  const body = (await response.json().catch(() => ({}))) as { detail?: unknown };
  return new Error(typeof body.detail === 'string' && body.detail ? body.detail : `${what} (${response.status}).`);
};

type ServerRecord = { id: string; spec: BoardSpec };

/** What the boards server has, pulled into the list. A server that is not there leaves a sentence. */
export const loadBoardsFromBackend = async (): Promise<void> => {
  if (backendUrl === undefined) {
    return;
  }
  try {
    const response = await fetch(address('/boards'), { headers: { Accept: 'application/json' } });
    if (!response.ok) {
      throw await said(response, 'The boards could not be listed');
    }
    const records = (await response.json()) as ServerRecord[];
    const kept = state.entries.filter(each => each.source !== 'server');
    set({
      entries: [...kept, ...records.map(each => entryOf(each.id, each.spec, 'server'))].sort((a, b) => a.id.localeCompare(b.id)),
      error: undefined,
    });
  } catch (error) {
    set({ error: sentence(error) });
  }
};

/** The room of a board, the board an empty room starts from, and whether the room is ours to close. */
const roomOf = async (id: string): Promise<{ room: BoardRoom; seed?: BoardSpec; owned: boolean }> => {
  const held = memory.get(id);
  if (held) {
    return { room: held, owned: false };
  }
  const space = spaces.get(id);
  if (space) {
    const read = await space.request.content.read();
    const spec = typeof read === 'string' ? parseBoardYaml(read) : checkedBoard(read);
    if (!space.door) {
      return { room: localBoardRoom({ spec, readOnly: !space.request.content.write }), owned: true };
    }
    const who = spaceRooms?.user();
    if (!who) {
      throw new Error('Sign in to open this board in its room.');
    }
    const rooms = spaceRooms as SpaceBoardRooms;
    let first: BoardDoorAnswer | undefined = space.door;
    const options = boardRoomOptionsOf(space.door, {
      id: space.request.id,
      user: who,
      // Asked again each time the room reconnects: a token may have expired.
      token: async () => {
        const answer = first ?? (await rooms.door(space.request.id));
        first = undefined;
        return answer.token;
      },
    });
    return { room: await joinBoardRoom(options), seed: spec, owned: true };
  }
  if (backendUrl === undefined) {
    throw new Error(`There is no board ${id}.`);
  }
  const door = address(`/api/spacer/v1/sync/board/${idPath(id)}`);
  const [board, answer] = await Promise.all([
    fetch(address(`/boards/${idPath(id)}`), { headers: { Accept: 'application/json' } }),
    fetch(door, { headers: { Accept: 'application/json' } }),
  ]);
  if (board.status === 404) {
    throw new Error(`There is no board ${id}.`);
  }
  if (!board.ok) {
    throw await said(board, `The board ${id} could not be read`);
  }
  if (!answer.ok) {
    throw await said(answer, `The room of ${id} could not be found`);
  }
  const spec = checkedBoard(((await board.json()) as ServerRecord).spec);
  let first: unknown | undefined = await answer.json();
  const who = user();
  const options = boardRoomOptionsOf(first, {
    id,
    user: who,
    door,
    // Asked again each time the room reconnects: a server started again gives another token.
    token: async () => {
      let said: unknown = first;
      first = undefined;
      if (said === undefined) {
        const again = await fetch(door, { headers: { Accept: 'application/json' } });
        if (!again.ok) {
          throw new Error(`The door of the board ${id} answered ${again.status}.`);
        }
        said = await again.json();
      }
      return boardRoomOptionsOf(said, { id, user: who, door }).token as string;
    },
  });
  return { room: await joinBoardRoom(options), seed: spec, owned: true };
};

const leave = (): void => {
  if (!current) {
    return;
  }
  const { room, owned, session, stop } = current;
  current = undefined;
  stop();
  session.release();
  if (owned) {
    // After the session let go of it: its last changes are sent first.
    setTimeout(() => room.close(), 0);
  }
};

/** The list follows the open board; a board of a space that has no room is written back to its space. */
const follow = (id: string, session: BoardCollaboration): (() => void) => {
  let last = session.state().spec;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const space = spaces.get(id);
  const write = space && !space.door ? space.request.content.write : undefined;
  const flush = (): void => {
    timer = undefined;
    const spec = session.state().spec;
    if (spec && write && space) {
      const board = normalizeBoard(spec);
      write(space.text ? boardToYaml(board) : board).catch(error => set({ error: `Not saved to its space: ${sentence(error)}` }));
    }
  };
  const stop = session.subscribe(() => {
    const spec = session.state().spec;
    if (!spec || spec === last) {
      return;
    }
    const first = last === undefined;
    last = spec;
    const entry = state.entries.find(each => each.id === id);
    if (entry) {
      put(entryOf(id, spec, entry.source, entry.space));
    }
    if (write && !first) {
      clearTimeout(timer);
      timer = setTimeout(flush, WRITE_BACK_MS);
    }
  });
  return () => {
    stop();
    if (timer !== undefined) {
      clearTimeout(timer);
      flush();
    }
  };
};

/** Open a board, and a card on it when one is named. Answers the session of its room. */
export const openBoard = async (id: string, card?: string): Promise<BoardCollaboration> => {
  if (current?.id === id) {
    if (card !== undefined) {
      set({ openCard: card });
    }
    return current.session;
  }
  const mine = ++turn;
  leave();
  set({ selected: id, session: undefined, openCard: card ?? null, error: undefined });
  try {
    const { room, seed, owned } = await roomOf(id);
    if (mine !== turn) {
      if (owned) {
        room.close();
      }
      throw new Error('Another board was opened meanwhile.');
    }
    const session = boardCollaborationOf(room);
    session.retain();
    if (seed) {
      session.seed(seed);
    }
    current = { id, room, owned, session, stop: follow(id, session) };
    set({ session });
    return session;
  } catch (error) {
    if (mine === turn) {
      set({ selected: undefined, session: undefined, error: sentence(error) });
    }
    throw error;
  }
};

/** Close the open board: the list is shown. */
export const closeBoard = (): void => {
  turn += 1;
  leave();
  set({ selected: undefined, session: undefined, openCard: null });
};

export const setOpenCard = (card: string | null): void => {
  if (state.openCard !== card) {
    set({ openCard: card });
  }
};

/** The board a session holds, once it arrived from its room. */
const ready = (session: BoardCollaboration): Promise<BoardBinding> =>
  new Promise((resolve, reject) => {
    if (session.state().spec) {
      resolve(session.binding);
      return;
    }
    const timer = setTimeout(() => {
      stop();
      reject(new Error(session.state().problem ?? 'The board did not arrive from its room.'));
    }, READY_MS);
    const stop = session.subscribe(() => {
      const now = session.state();
      if (now.spec || now.problem) {
        clearTimeout(timer);
        stop();
        if (now.spec) {
          resolve(session.binding);
        } else {
          reject(new Error(now.problem));
        }
      }
    });
  });

/**
 * The board a command works on: the one its argument names, else the open
 * one. A board that is not open is opened: what an agent reads or changes is
 * what the person sees.
 */
export const boardFor = async (argument: { id?: unknown } | undefined): Promise<{ id: string; board: BoardBinding }> => {
  const named = typeof argument?.id === 'string' && argument.id ? argument.id : undefined;
  const id = named ?? state.selected;
  if (!id) {
    throw new BoardRefusal('Which board? Open one, or pass its `id` as listed by boards_list_boards.');
  }
  if (!state.entries.some(each => each.id === id) && backendUrl === undefined) {
    throw new BoardRefusal(`There is no board ${id}.`);
  }
  return { id, board: await ready(await openBoard(id)) };
};

export type NewBoardInput = { slug?: unknown; title?: unknown; description?: unknown; columns?: unknown; collection?: unknown };

/** The board a new one starts as: the three starter columns, or the ones named. */
export const newBoardSpec = (input: NewBoardInput): BoardSpec => {
  if (typeof input.title !== 'string' || !input.title.trim()) {
    throw new BoardRefusal('A new board needs a `title`.');
  }
  const title = input.title.trim();
  if ([...title].length > TITLE_MAX) {
    throw new BoardRefusal(`A board's \`title\` is ${TITLE_MAX} characters at most.`);
  }
  const spec = starterBoard(title, typeof input.description === 'string' ? input.description : '');
  if (input.columns === undefined || input.columns === null) {
    return spec;
  }
  if (!Array.isArray(input.columns)) {
    throw new BoardRefusal('`columns` is a list of names.');
  }
  const columns: BoardSpec['columns'] = [];
  for (const each of input.columns) {
    if (typeof each !== 'string' || !each.trim()) {
      throw new BoardRefusal("A column's `name` is a text, not empty.");
    }
    const name = each.trim();
    if ([...name].length > COLUMN_NAME_MAX) {
      throw new BoardRefusal(`A column's \`name\` is ${COLUMN_NAME_MAX} characters at most.`);
    }
    if (columns.some(column => column.name.toLowerCase() === name.toLowerCase())) {
      throw new BoardRefusal(`There is already a column "${name}". The columns are: ${columns.map(column => column.name).join(', ')}.`);
    }
    columns.push({ id: columnIdFor(name, new Set(columns.map(column => column.id))), name });
  }
  return { ...spec, columns };
};

/** Make a board, list it, and open it. Answers its id. */
export const createBoard = async (input: NewBoardInput): Promise<string> => {
  const slug = typeof input.slug === 'string' ? input.slug : '';
  if (!slug) {
    throw new BoardRefusal('A new board needs a `slug`: the short name in its address.');
  }
  const collection = typeof input.collection === 'string' ? input.collection : '';
  if (!ID_SEGMENT.test(slug) || (collection && !ID_SEGMENT.test(collection))) {
    throw new BoardRefusal(`${slug} is not an address: lowercase letters, digits, \`-\`, \`_\` and \`.\`.`);
  }
  const spec = newBoardSpec(input);
  const id = collection ? `${collection}/${slug}` : slug;
  if (state.entries.some(each => each.id === id)) {
    throw new BoardRefusal(`There is a board ${id} already.`);
  }
  if (backendUrl === undefined) {
    memory.set(id, localBoardRoom({ spec }));
    put(entryOf(id, spec, 'session'));
  } else {
    const query = new URLSearchParams({ slug, ...(collection ? { collection } : {}) });
    const response = await fetch(address(`/boards?${query}`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/yaml', Accept: 'application/json' },
      body: boardToYaml(spec),
    });
    if (!response.ok) {
      throw await said(response, `The board ${id} could not be saved`);
    }
    put(entryOf(id, spec, 'server'));
  }
  set({ creating: false });
  await openBoard(id);
  return id;
};

/** Remove a board, now. Answers whether there was one. */
export const removeBoard = async (id: string): Promise<boolean> => {
  const entry = state.entries.find(each => each.id === id);
  if (!entry) {
    return false;
  }
  if (entry.source === 'server') {
    const response = await fetch(address(`/boards/${idPath(id)}`), { method: 'DELETE' });
    if (!response.ok && response.status !== 404) {
      throw await said(response, `The board ${id} could not be deleted`);
    }
  }
  if (state.selected === id) {
    closeBoard();
  }
  memory.delete(id);
  spaces.delete(id);
  set({ entries: state.entries.filter(each => each.id !== id), deleting: undefined });
  return true;
};

/**
 * Open a board of one of the reader's spaces. With the rooms of that space
 * (`configureSpaceBoardRooms`) it is edited in its room, with whoever else
 * has it open; without, it is edited here and written back to its space a
 * moment after each change, or only read when the space takes no change.
 */
export const openSpaceBoard = async (request: OpenArtifactRequest): Promise<string> => {
  const rooms = spaceRooms?.source === request.source ? spaceRooms : undefined;
  const [door, read] = await Promise.all([rooms ? rooms.door(request.id) : undefined, request.content.read()]);
  const spec = typeof read === 'string' ? parseBoardYaml(read) : checkedBoard(read);
  const id = `${SPACE_COLLECTION}/${request.id.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}`;
  spaces.set(id, { request, door, text: typeof read === 'string' });
  put(entryOf(id, spec, 'space', request.location?.name ?? request.location?.handle ?? 'Your space'));
  if (current?.id === id) {
    // Opened again: from what its space holds now.
    closeBoard();
  }
  await openBoard(id);
  return id;
};

export const beginNewBoard = (): void => set({ creating: true });
export const cancelNewBoard = (): void => set({ creating: false });
export const beginDelete = (id?: string): void => {
  const target = id ?? state.selected;
  if (target && state.entries.some(each => each.id === target)) {
    set({ deleting: target });
  }
};
export const cancelDelete = (): void => set({ deleting: undefined });
export const dismissBoardsError = (): void => set({ error: undefined });

/** Forget everything: for a test, and for a host that mounts the plugin again. */
export const resetBoards = (): void => {
  turn += 1;
  leave();
  memory.clear();
  spaces.clear();
  backendUrl = undefined;
  spaceRooms = undefined;
  user = () => DEFAULT_USER;
  state = { entries: [], openCard: null, creating: false };
  listeners.forEach(listener => listener());
};

/** Who the person here is: the author of the comments they write. */
export const currentBoardUser = (): BoardUser => user();
