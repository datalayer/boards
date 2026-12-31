/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * Datalayer License
 */

/**
 * The boards plugin as a Module Federation container, built straight into the
 * wheel's `share/`.
 *
 * `datalayer_boards/extension.py` publishes this as the frontend half of the
 * extension: a Reactor host that bootstraps its installed extensions loads
 * `remoteEntry.js`, asks the container for `./plugin`, and gets `BoardsPlugin`
 * — the same plugin the standalone app and the Agent mount by import. React,
 * the reactor and Primer are `shared` singletons, so the plugin runs on the
 * host's copies rather than bringing a second React along.
 *
 * `npm run extension:dev` serves the same container on :5193 with hot
 * updates; a running host swaps it in with
 * `updateFederatedRemote('datalayer_boards', 'http://localhost:5193/remoteEntry.js')`.
 */

import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
import { pluginModuleFederation } from '@module-federation/rsbuild-plugin';

const singleton = { singleton: true } as const;

export default defineConfig({
  // This config is invoked from the package root (`rsbuild -c extension/...`).
  // Anchor relative entries and output paths to the config directory.
  root: import.meta.dirname,
  plugins: [
    pluginReact(),
    pluginModuleFederation({
      name: 'datalayer_boards',
      // Named, because `datalayer_boards/extension.py` publishes exactly this
      // file as the container's entry; the plugin's default is a hashed
      // `static/js/datalayer_boards.<hash>.js` that nothing would find.
      filename: 'remoteEntry.js',
      exposes: { './plugin': './src/plugin.ts' },
      shared: {
        react: { singleton: true, requiredVersion: '^19.0.0' },
        'react-dom': { singleton: true, requiredVersion: '^19.0.0' },
        '@datalayer/reactor': singleton,
        '@datalayer/reactor/react': singleton,
        '@primer/react': singleton,
        '@primer/octicons-react': singleton,
        '@datalayer/primer-addons': singleton,
        'styled-components': singleton,
        // One Loro with the host: the document a room hands back is the
        // host's, and the board's binding must hold the same class.
        'loro-crdt': singleton,
        // An optional peer of the library, never bundled here: a host that
        // opens boards in rooms shares its own.
        '@datalayer/loro-sync': { singleton: true, import: false },
      },
      dts: false,
    }),
  ],
  source: { entry: { index: './src/plugin.ts' } },
  server: { port: 5193 },
  output: {
    assetPrefix: 'auto',
    cleanDistPath: true,
    distPath: { root: '../share/datalayer/reactor/extensions/boards' },
  },
});
