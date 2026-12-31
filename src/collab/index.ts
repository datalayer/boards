/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * `@datalayer/boards/collab`: a board edited by several people at once, over
 * Loro. The binding of a board to a Loro document (its schema is written at
 * the top of `binding.ts`), the session of a room, the presence of the
 * people on it, and the hooks the views use.
 *
 * @module collab
 */

export {
  BOARD_KIND,
  BOARD_LOCAL_ORIGIN,
  BOARD_META,
  BOARD_SCHEMA_VERSION,
  BOARD_SEED_ORIGIN,
  BOARD_TREE,
  BoardBinding,
  type BoardBindingOptions,
  type CardPatch,
  type NewCard,
} from './binding';
export {
  isBoardRoom,
  isBoardSelection,
  localBoardRoom,
  type BoardCollaborationSource,
  type BoardCollaborator,
  type BoardRoom,
  type BoardRoomError,
  type BoardRoomOptions,
  type BoardRoomPresence,
  type BoardRoomToken,
  type BoardSelection,
  type BoardUser,
  type RoomCollaborator,
} from './presence';
export { BoardDoorRefusal, boardRoomOptionsOf, joinBoardRoom, type BoardDoorAnswer, type JoinedBoardRoom } from './room';
export {
  DATALAYER_SOURCE,
  datalayerBoardRoomDoorUrl,
  datalayerBoardRooms,
  type DatalayerRoomsSession,
  type SpaceBoardRooms,
} from './spaceRooms';
export { BoardCollaboration, boardCollaborationOf, type BoardCollaborationState } from './session';
export {
  BoardCollaborationContext,
  useBoardCollaboration,
  useBoardCollaborators,
  useBoardPresence,
  useBoardSession,
  useBoardSessionAround,
  useBoardSessionState,
  useCardCollaborators,
  useJoinedBoardRoom,
  useSessionCollaborators,
  type BoardCollaborationHandle,
} from './react';
export { BoardCollaborators, type BoardCollaboratorsProps } from './BoardCollaborators';
