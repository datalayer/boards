/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The rooms of the boards of a space: what a host gives the boards plugin
 * (`spaces`) for a board opened from the reader's spaces to be edited in its
 * room, with whoever else has it open, and the Datalayer one.
 *
 * A board of a Datalayer space has a `board` room on Spacer, behind the door
 * the Datalayer editor asks: `GET <spacer>/api/spacer/v1/sync/board/<board uid>`
 * as the person signed in, answered as every door answers
 * (`boardRoomOptionsOf` reads it). Somebody the board is shared with to view
 * joins read-only; somebody who may update it joins as an editor; anybody
 * else is refused, said.
 *
 * What it costs: nothing until a board of a space is opened; then one call
 * per connection (and one more by the room at each reconnection).
 *
 * Nothing of a room is loaded here.
 *
 * @module collab/spaceRooms
 */

import type { BoardUser } from './presence';
import { BoardDoorRefusal, boardRoomOptionsOf, type BoardDoorAnswer } from './room';

/** What a host gives the boards plugin for the boards of a space to be rooms. */
export type SpaceBoardRooms = {
  /** Whose artifacts these rooms are: the `source` of an artifact handed to the opener. */
  source: string;
  /** The door of a board's room, by the board's id in its space: its answer, the endpoint an address. */
  door: (artifact: string) => Promise<BoardDoorAnswer>;
  /** Who the person signed in is in a room, read when a board opens; none: nobody is. */
  user: () => BoardUser | undefined;
};

/** The source of the Datalayer spaces, as the spaces plugin names it. */
export const DATALAYER_SOURCE = 'datalayer';

/** The Datalayer session a host reads its rooms with, each read when a door is asked. */
export type DatalayerRoomsSession = {
  /** Spacer's origin. */
  spacerUrl: () => string | undefined;
  /** The token of the person signed in. */
  token: () => string | undefined;
  /** Who they are in a room. */
  user: () => BoardUser | undefined;
  /** Told when Spacer says the session has ended (401). */
  signedOut?: () => void;
};

/** The door of a board's room on Spacer. */
export const datalayerBoardRoomDoorUrl = (spacerUrl: string, artifact: string): string =>
  `${spacerUrl.replace(/\/+$/, '')}/api/spacer/v1/sync/board/${encodeURIComponent(artifact)}`;

/** What a refusal of Spacer's door means, in a sentence. */
const refusalOf = (status: number, said: string): BoardDoorRefusal => {
  switch (status) {
    case 401:
      return new BoardDoorRefusal('Your Datalayer session has ended: sign in again to open this board.', 401);
    case 403:
      return new BoardDoorRefusal('This board is not shared with you: its room is open to who may view or update it.', 403);
    case 404:
      return new BoardDoorRefusal('This board is no longer in its space, or has no room to be edited in.', 404);
    default:
      return new BoardDoorRefusal(`The room of this board was refused (${status})${said ? `: ${said}` : '.'}`, status);
  }
};

/**
 * The rooms of the boards of the Datalayer spaces, for the person the session
 * says is signed in. A door that refuses rejects with a `BoardDoorRefusal`
 * saying why; one that cannot be reached, or that answers no board room,
 * says so.
 */
export const datalayerBoardRooms = (session: DatalayerRoomsSession): SpaceBoardRooms => ({
  source: DATALAYER_SOURCE,
  user: session.user,
  door: async artifact => {
    const token = session.token()?.trim();
    if (!token) {
      throw new BoardDoorRefusal('Sign in to Datalayer to open this board in its room.', 401);
    }
    const spacerUrl = session.spacerUrl()?.trim();
    if (!spacerUrl) {
      throw new Error('This page was given no address for the Datalayer spaces: the room of this board cannot be found.');
    }
    const address = datalayerBoardRoomDoorUrl(spacerUrl, artifact);
    let response: Response;
    try {
      response = await fetch(address, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
    } catch (error) {
      throw new Error(`The room of this board cannot be reached: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!response.ok) {
      const said = (await response.json().catch(() => ({}))) as { detail?: unknown; message?: unknown };
      if (response.status === 401) {
        session.signedOut?.();
      }
      throw refusalOf(response.status, String(said.detail ?? said.message ?? ''));
    }
    const answer = (await response.json().catch(() => null)) as Partial<BoardDoorAnswer> | null;
    // Checked as every door's answer is: a board's, with an access and a token, its endpoint an address.
    const { url, token: roomToken, readOnly } = boardRoomOptionsOf(answer, {
      id: artifact,
      user: { id: '', name: '', color: '' },
      door: address,
    });
    return { endpoint: url, kind: 'board', token: roomToken as string, access: readOnly ? 'view' : 'update' };
  },
});
