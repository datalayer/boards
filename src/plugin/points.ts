/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The contribution point the boards plugin joins.
 *
 * @module plugin/points
 */

import { defineContributionPoint } from '@datalayer/reactor';

/**
 * The reactor shell's view point, by id. `@datalayer/reactor-shell` declares
 * it as `reactor.shell.view`; points are keyed by id, so this plugin
 * contributes a "Boards" view to whichever shell is mounted without
 * depending on the shell package.
 */
export const ShellView = defineContributionPoint<{
  id: string;
  title: string;
  order?: number;
}>('reactor.shell.view');
