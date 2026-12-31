/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The rooms of the boards of the reader's Datalayer spaces, from the session
 * the spaces plugin and the agent sign in with (`@datalayer/core`'s IAM
 * state): its token asks Spacer's door, its configuration says where Spacer
 * is, and its user is who the reader is in a room, under the colour every
 * Datalayer editor gives them.
 *
 * Nothing is asked here: the stores are read when a board of a space is
 * opened, and not before.
 */

import { coreStore, iamStore } from '@datalayer/core/lib/state';
import { collaboratorColor } from '@datalayer/primer-addons';
import { datalayerBoardRooms, type BoardUser, type SpaceBoardRooms } from '@datalayer/boards/collab';

/** Who is signed in to Datalayer, as a room knows them; none when nobody is. */
export const datalayerRoomUser = (): BoardUser | undefined => {
  const { token, user } = iamStore.getState();
  const id = user?.uid ?? user?.id;
  if (!token || !user || !id) {
    return undefined;
  }
  return {
    id,
    name: user.displayName || user.handle || 'Someone',
    color: collaboratorColor(id),
    ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
  };
};

/** The rooms of the boards of the Datalayer spaces. */
export const DATALAYER_BOARD_ROOMS: SpaceBoardRooms = datalayerBoardRooms({
  spacerUrl: () => coreStore.getState().configuration?.spacerUrl,
  token: () => iamStore.getState().token,
  user: datalayerRoomUser,
  signedOut: () => iamStore.getState().logout(),
});
