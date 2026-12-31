/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * What a board uses of `@datalayer/loro-sync`: one function, `joinRoom`.
 *
 * The package is an optional peer (2.5.0 or later, the first that knows the
 * kind `board`): a board that is the person's alone needs none of it, and a
 * host that opens boards in rooms installs it. Declared here so that this
 * package builds and is tested without it; `room.ts` gives the room its
 * shape (`BoardRoom`).
 */
declare module '@datalayer/loro-sync' {
  export function joinRoom(options: Record<string, unknown>): unknown;
}
