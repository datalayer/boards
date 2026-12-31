/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * What the Module Federation container exposes as `./plugin`: the boards
 * plugin, for any Reactor host that loads the container the wheel carries
 * (`share/datalayer/reactor/extensions/boards/remoteEntry.js`).
 */

export { BoardsPlugin, BOARDS_COMMANDS, BOARDS_DATA_COMMANDS, BOARDS_PLUGIN_NAME } from '@datalayer/boards/plugin';
export { default } from '@datalayer/boards/plugin';
