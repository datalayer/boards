/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The Boards shell: the reactor shell plugin, the boards plugin, the Boards
 * agent, the reader's Datalayer spaces, and the two plugins every Reactor
 * host is better with, the manager and the palette.
 *
 * The layout is three slots: `header` for the shell's view selector and the
 * appearance menu, `sidebar` for the list of boards, `main` for the open
 * board. `root` is rendered once for plugins that position themselves: the
 * palette, the dialogs, the agent's chat.
 *
 * The example boards are registered here so a fresh `boards server` has
 * something to show; what the server holds is pulled in by the plugin and
 * shown beside them. A board of the server is edited in its room, with
 * whoever else has it open, and the server writes its file.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { buildReactorFromPlugins, configurePlugin } from '@datalayer/reactor';
import { ReactorSlot, useReactor } from '@datalayer/reactor/react';
import { Box } from '@datalayer/primer-addons';
import { AppearancePlugin, ScrollbarPlugin, ThemePlugin } from '@datalayer/primer-addons/lib/reactor';
import { ShellPlugin } from '@datalayer/reactor-shell';
import { PluginsManagerPlugin } from '@datalayer/reactor-manager';
import { CommandsPlugin } from '@datalayer/reactor-commands';
import { SpacesPlugin } from '@datalayer/agent-runtimes/lib/agents/plugins/spaces';
import {
  PageAgentPlugin,
  type PageAgentMcpServer,
  type PageAgentSandbox,
} from '@datalayer/agent-runtimes/lib/agents/plugins/page-agent/index.js';
import { boardExamples } from '@datalayer/boards/examples';
import { BoardsPlugin, closeBoard, openBoard, registerBoards, useBoardsState } from '@datalayer/boards/plugin';
import { LOCAL_BOARDS_AGENT } from './agent';
import { localBoardUser, type BoardsCollaborationConfig } from './collaboration';
import { DATALAYER_BOARD_ROOMS } from './datalayerRooms';

const BACKEND_URL: string = __BOARDS_BACKEND_URL__ || window.location.origin;
const BOARDS_ROUTE = '/boards';

/** What the server was started with, as `main.tsx` read it from `/config`. */
export type BoardsHostConfig = {
  /** The inference service the agent reaches the model at. */
  aiInferenceUrl?: string;
  /** The code sandbox `boards server` runs for the agent. */
  sandbox?: PageAgentSandbox;
  /** The MCP server `boards server` serves the agent at `/mcp`. */
  mcpServer?: PageAgentMcpServer;
  /** The rooms `boards server` keeps for its boards, and who the person is in them. */
  collaboration?: BoardsCollaborationConfig;
};

/** The board the address names: `/boards/<id>`, or none. */
const boardInAddress = (): string | undefined => {
  const path = window.location.pathname.replace(/\/+$/, '');
  if (!path.startsWith(`${BOARDS_ROUTE}/`)) {
    return undefined;
  }
  return path.slice(BOARDS_ROUTE.length + 1).split('/').map(decodeURIComponent).join('/') || undefined;
};

const pathOf = (id: string | undefined): string =>
  id ? `${BOARDS_ROUTE}/${id.split('/').map(encodeURIComponent).join('/')}` : '/';

/**
 * The address bar and the open board, kept in step, both ways: the address
 * of a board opens it (at load, once the list has it, and on back and
 * forward), and opening a board puts its address in the bar, so what is in
 * the bar is a link to what is on screen.
 */
function useAddressBar(): void {
  const { entries, selected } = useBoardsState();
  const resolved = useRef(false);
  const wrote = useRef(false);

  const apply = useCallback((): void => {
    const id = boardInAddress();
    if (id) {
      resolved.current = true;
      void openBoard(id).catch(() => undefined);
    } else if (wrote.current) {
      closeBoard();
    }
  }, []);

  useEffect(() => {
    // Once the list has the board the address names: the server's arrive after the first paint.
    const id = boardInAddress();
    if (!resolved.current && id && entries.some(each => each.id === id)) {
      apply();
    }
  }, [apply, entries]);

  useEffect(() => {
    window.addEventListener('popstate', apply);
    return () => window.removeEventListener('popstate', apply);
  }, [apply]);

  useEffect(() => {
    if (!selected && !wrote.current) {
      // Quiet until something was opened from here: a deep link is still waiting for its board.
      return;
    }
    wrote.current = true;
    const next = pathOf(selected) + window.location.search;
    if (window.location.pathname + window.location.search !== next) {
      window.history.pushState(window.history.state, '', next);
    }
  }, [selected]);
}

function createReactor(config: BoardsHostConfig) {
  registerBoards(boardExamples);
  const identity = config.collaboration?.identity;
  return buildReactorFromPlugins([
    configurePlugin(ShellPlugin, { defaultView: 'boards', allowNone: false }),
    configurePlugin(BoardsPlugin, {
      backendUrl: BACKEND_URL,
      spaces: DATALAYER_BOARD_ROOMS,
      user: identity ? () => localBoardUser(identity) : undefined,
    }),
    configurePlugin(PageAgentPlugin, {
      agent: LOCAL_BOARDS_AGENT,
      inferenceUrl: config.aiInferenceUrl || __BOARDS_AI_INFERENCE_URL__ || undefined,
      sandbox: config.sandbox,
      mcpServer: config.mcpServer,
    }),
    SpacesPlugin,
    PluginsManagerPlugin,
    CommandsPlugin,
    ThemePlugin,
    ScrollbarPlugin,
    AppearancePlugin,
  ]);
}

export default function App({ config = {} }: { config?: BoardsHostConfig }) {
  const reactor = useMemo(() => createReactor(config), []);
  useReactor(reactor);
  useAddressBar();
  return (
    <>
      <ReactorSlot slot="root" />
      <Box
        as="header"
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 3,
          px: 3,
          py: 2,
          borderBottom: '1px solid',
          borderColor: 'border.default',
          bg: 'canvas.subtle',
        }}
      >
        <Box sx={{ fontWeight: 'bold' }}>Datalayer Boards</Box>
        <Box sx={{ flex: 1 }} />
        <ReactorSlot slot="header" />
      </Box>
      <Box sx={{ display: 'flex', flexDirection: ['column', 'column', 'row'], alignItems: 'stretch', height: ['auto', 'auto', 'calc(100dvh - 49px)'] }}>
        <Box
          as="aside"
          sx={{
            flex: ['0 0 auto', '0 0 auto', '0 0 280px'],
            minWidth: 0,
            borderRight: ['none', 'none', '1px solid'],
            borderBottom: ['1px solid', '1px solid', 'none'],
            borderColor: 'border.default',
            overflowY: ['visible', 'visible', 'auto'],
          }}
        >
          <ReactorSlot slot="sidebar" />
        </Box>
        <Box as="main" sx={{ flex: '1 1 auto', minWidth: 0, minHeight: 0, overflow: 'auto' }}>
          <ReactorSlot slot="main" />
        </Box>
        {/* Where the agent's chat docks when "Sidebar panel" is picked in its header: empty, and of no width, until then. */}
        <Box as="aside" data-page-agent-sidebar="" sx={{ flex: '0 0 auto', display: 'flex' }} />
      </Box>
    </>
  );
}
