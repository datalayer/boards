/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * What an AI agent may do with the boards plugin: its commands, as tools.
 *
 * Declared once, in `agentTools.json`, and contributed to the reactor's
 * `AgentTools` point, not written in any agent's own specification. Each
 * tool is a command this plugin registers, and each answers the agent with
 * what the command returned. A host that mounts the plugin reads the bundle
 * and hands the agent these tools, run on the page.
 *
 * The file is JSON so the Python half serves the same one: the build copies
 * it to `datalayer_boards/agent_tools.json`, and a test keeps the two equal.
 *
 * @module plugin/agentTools
 */

import { defineAgentTools } from '@datalayer/reactor';
import bundle from './agentTools.json';

export const BOARDS_AGENT_TOOLS = defineAgentTools(bundle as Parameters<typeof defineAgentTools>[0]);
