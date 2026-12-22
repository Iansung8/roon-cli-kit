# Differences from upstream

`packages/sdk` is a thin fork of `roon-internal-api` from
[arthursoares/roon-api-reverse-engineering](https://github.com/arthursoares/roon-api-reverse-engineering)
by Arthur Soares (MIT, see [LICENSE](LICENSE)).

- **Baseline:** tag `v0.2.0`, commit `8311e70`.
- **Imported paths:** `src/`, `tools/gen_client.ts`, `docs/reflist-audit.md`, `jest.config.js`, `tsconfig.json`.
- **Not imported:** `examples/`, `oracle/`, the other `tools/` scripts, the web app and the site.

Source files that are not listed below are byte-identical to the baseline. Each group can be dropped
when upstream ships an equivalent change. The tests of the changed files are extended as well
(`schema.test.ts`, `client.test.ts`, `encoding.test.ts`, `objects.test.ts`, and the new `index.test.ts`).

## 1. Album queries and edit info (upstream PR #27, head `aacea63`)

- `src/proto/objects.ts`: `ObjectGraph.decodeListReturnValue`, `decodeRefList`.
- `src/proto/client.ts`: `queryAlbums`, `listResult`, `waitObject`, `getAlbumById`; `searchAlbums` is rebuilt on
  `queryAlbums`, and its second parameter is now the number of albums to resolve;
  `EditField.edited` reflects the user's edit instead of `HasEditLayer`; `editAlbum({ clearTitle })`.

## 2. Structural library edits

- `tools/gen_client.ts`, `src/generated/struct-schemas.ts`: `LibraryEdit::Tracks` and
  `StorageEdit::IgnorePatterns` are length-prefixed; four more closed `Edit*` wrappers.
- `src/proto/serializer.ts`: `encodeStringDictList`, `decodeStringTupleList`.
- `src/proto/client.ts`: `mergeTracks`, `identifyAlbum`, `setPrimaryVersion`, `clearTrackEdits`,
  `editTrackTitles`, `matchFilesForAlbum`, `getMatchingEditions`, `getAlbumLiteRef`, `pairFilesWithEdition`.

The wire shapes come from official-client captures on Roon 2.73 (build 1696). Upstream issue #26
tracks whether they belong there.

## 3. Object updates that reset fields (upstream PR #40, branch `codex/pr-40-truncated-updates`, `c01d638`)

- `src/proto/objects.ts`: a complete `UPDATEOBJ` replaces the cached fields, so values that return
  to their default do not linger. A truncated update keeps the cached fields and only applies those that were read.

## 4. Options and exports

- `src/proto/client.ts`: `RoonClientOptions.requestTimeoutMs`.
- `src/index.ts`: exports the additions above and `exportPlayHistory` with its types.

## Packaging

- `package.json` is rewritten for this workspace. The unused `ws` dependency is gone.
- ESLint runs from the workspace root with the same rules as upstream's `.eslintrc.cjs`.
