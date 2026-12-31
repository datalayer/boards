/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * Who the person is on the boards of this server.
 *
 * The server says it at `/config` (`collaboration.identity`: the operating
 * system's user, or `boards server --name`); `?as=<name>` in the address
 * replaces the name for this browser from then on. This browser is part of
 * who they are, so that two browsers on one server are two people, and two
 * tabs of one browser one person. Their colour is made from both.
 */

import { collaboratorColor } from '@datalayer/primer-addons';
import type { BoardUser } from '@datalayer/boards/collab';

/** What the server says of collaboration at `/config`. */
export type BoardsCollaborationConfig = {
  /** The door's path on this server: a board's is at `<door>/board/<id>`. */
  door: string;
  identity: { id: string; name: string };
};

/** Read what `/config` says of collaboration: nothing when the server serves none. */
export const readBoardsCollaboration = (value: unknown): BoardsCollaborationConfig | undefined => {
  if (value === null || value === undefined) {
    return undefined;
  }
  const { door, identity } = value as Partial<BoardsCollaborationConfig>;
  if (typeof door !== 'string' || !door.startsWith('/') || typeof identity?.id !== 'string' || typeof identity.name !== 'string') {
    throw new Error('The server describes a collaboration this page cannot read.');
  }
  return { door, identity: { id: identity.id, name: identity.name } };
};

const DEVICE_KEY = 'datalayer-boards-device';
const NAME_KEY = 'datalayer-boards-name';

/** The person here: the server's identity, this browser's, and the name they chose (`?as=`). */
export const localBoardUser = (identity: BoardsCollaborationConfig['identity']): BoardUser => {
  const storage = window.localStorage;
  let device = storage.getItem(DEVICE_KEY);
  if (!device) {
    device = Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => byte.toString(16).padStart(2, '0')).join('');
    storage.setItem(DEVICE_KEY, device);
  }
  const asked = new URLSearchParams(window.location.search).get('as')?.trim();
  if (asked) {
    storage.setItem(NAME_KEY, asked.slice(0, 64));
  }
  const id = `${identity.id}/${device}`;
  return { id, name: storage.getItem(NAME_KEY) || identity.name, color: collaboratorColor(id) };
};
