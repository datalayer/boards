/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

import React from 'react';
import { createRoot } from 'react-dom/client';
import * as Reactor from '@datalayer/reactor';
import { setReactorSharedModules } from '@datalayer/reactor';
import * as ReactorReact from '@datalayer/reactor/react';
import { ThemedProvider, useThemeStore } from '@datalayer/primer-addons';
import {
  readPageAgentMcpServer,
  readPageAgentSandbox,
} from '@datalayer/agent-runtimes/lib/agents/plugins/page-agent/index.js';
import App, { type BoardsHostConfig } from './App';
import { readBoardsCollaboration } from './collaboration';
import './styles.css';

/**
 * What an extension installed beside the server may borrow from this shell.
 *
 * A module fetched at runtime is not in this bundle; publishing our React is
 * what keeps it from bringing a second one whose hooks throw.
 */
setReactorSharedModules({
  react: React,
  '@datalayer/reactor': Reactor,
  '@datalayer/reactor/react': ReactorReact,
});

const BACKEND_URL: string = __BOARDS_BACKEND_URL__ || window.location.origin;

/**
 * What the host was started with. Asked of the server before the first
 * render, because the reactor is built once, its plugins' configuration with
 * it. A server that has no answer means the defaults, not a broken page.
 */
async function hostConfig(): Promise<BoardsHostConfig> {
  let body: { ai_inference_url?: unknown; sandbox?: unknown; mcp_server?: unknown; collaboration?: unknown };
  try {
    const response = await fetch(`${BACKEND_URL}/config`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) {
      return {};
    }
    body = (await response.json()) as typeof body;
  } catch {
    return {};
  }
  return {
    aiInferenceUrl: typeof body.ai_inference_url === 'string' ? body.ai_inference_url : undefined,
    sandbox: readPageAgentSandbox(body.sandbox),
    mcpServer: readPageAgentMcpServer(body.mcp_server),
    collaboration: readBoardsCollaboration(body.collaboration),
  };
}

async function main() {
  const config = await hostConfig();
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ThemedProvider useStore={useThemeStore}>
        <App config={config} />
      </ThemedProvider>
    </React.StrictMode>,
  );
}

void main();
