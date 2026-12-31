<!--
  ~ Copyright (c) 2022-2026 Datalayer, Inc.
  ~
  ~ Datalayer License
-->

# Making a release

One tag releases both packages, with no stored token: PyPI and npm trust
`.github/workflows/release.yaml` through OIDC (trusted publishing).

| Package             | Registry | GitHub environment |
| ------------------- | -------- | ------------------ |
| `datalayer-boards`  | PyPI     | `pypi`             |
| `@datalayer/boards` | npm      | `npm`              |

`@datalayer/boards-app` is private: the interface it builds travels inside
the wheel (`share/datalayer/reactor/apps/boards`), with the container other
Reactor hosts load the plugin from (`share/datalayer/reactor/extensions/boards`).

Every package carries **one version**. It lives in
`datalayer_boards/__version__.py` (hatch reads it, and so does the plugin
manifest) and the two `package.json` files carry copies.
`dev/bump_version.py` moves all three together, or refuses:

```bash
make bump-patch    # 1.0.3 -> 1.0.4
make bump-minor    # 1.0.3 -> 1.1.0
make bump-major    # 1.0.3 -> 2.0.0
```

## Steps

1. `make bump-patch` (or minor, major), add a section to `CHANGELOG.md`, and
   push. CI (`ci.yaml`) type-checks, builds and tests both halves.

1. Tag the commit and push the tag:

   ```bash
   git checkout main && git pull
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

1. The `Release` workflow checks that the tag names the version every package
   carries and finds what is not published yet. Two jobs then build, each on
   its own, so that one that fails does not hold the other back:

   - `@datalayer/boards`: the reactor is built beside the checkout (the
     TypeScript configuration resolves `@datalayer/reactor` from `../reactor`,
     as in the Datalayer workspace), the package is type-checked, built and
     tested, packed, and published to npm.
   - `datalayer-boards`: the Python tests run, the interface and the container
     are built into `share/`, the wheel and sdist are built with them inside,
     and published to PyPI.

   A GitHub release with generated notes follows.

A tag that failed is not moved: the fix ships as the next patch. A package
already published at the tag's version is skipped, so running the workflow
again after a partial release publishes the rest.

The reactor checked out beside the repository is the release the package
floors on: `REACTOR_REF` in both workflows, to move with the floors in
`pyproject.toml` and `package.json`.

## What the packages need from others

- `@datalayer/loro-sync` 2.5.0 or later is an optional peer of
  `@datalayer/boards`: a host that opens boards in rooms installs it. The
  interface (`app/`) is such a host, so the wheel's build needs that version
  on npm.

## Trusted publishing

- PyPI project `datalayer-boards`: repository `datalayer/boards`, workflow
  `release.yaml`, environment `pypi`.
- npm package `@datalayer/boards`: repository `datalayer/boards`, workflow
  `release.yaml`, environment `npm`.
