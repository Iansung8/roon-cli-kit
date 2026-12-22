# Protocol and SDK

`roon-cli` talks to the Core over the protocol of Roon's own desktop app (`Sooloos.Broker.Remoting`, TCP port 9332).

The protocol is not documented by Roon Labs and can change with any update. The protocol work comes from
[arthursoares/roon-api-reverse-engineering](https://github.com/arthursoares/roon-api-reverse-engineering).

## SDK

`packages/sdk` is a thin fork of that project's TypeScript client, based on its release `v0.2.0`.
[UPSTREAM_DIFF.md](../packages/sdk/UPSTREAM_DIFF.md) lists every difference.

Only `packages/cli/src/adapters/roon` uses the SDK. The rest of the CLI works with durable ids and plain data:

| Folder | Role |
|---|---|
| `domain` | Contracts, validation, pairing and duplicate rules. No network, no files |
| `application` | The write engine and the actions, against the interfaces in `ports.ts` |
| `adapters/roon` | Connection, reading, writing, playback, discovery |
| `artifacts` | Run logs, snapshots, locks, CSV |
| `cli` | Commands, arguments, help and text output |

## Verification

| Level | Meaning |
|---|---|
| L0 | Offline tests only. The command is marked experimental in its help |
| L1 | Ran against a live Core, reading only |
| L2 | Changed a live Core, and the result was read back |

The tests ran on this Core:

| Roon build | Core | Date | Scope |
|---|---|---|---|
| 2.76 (build 1736) | Synology DSM 7 | 2026-12-22 | All commands: reading at level L1, changes and playback at level L2 |

Not tested yet: Cores with several profiles, Windows and macOS Cores, albums from TIDAL, KKBOX or nugs.net as the target of
`album add-to-library`, and grouped outputs.

### After a Roon update

1. Run the reading commands and compare the results with Roon.
2. Compare the declared methods of the new `Roon.Broker.Api.dll` with the SDK. Upstream PR
   [#29](https://github.com/arthursoares/roon-api-reverse-engineering/pull/29) contains a tool for this.
3. Try a change on a single album first.


## Behaviour worth knowing

- Object ids are valid for one connection. The Core drops all clients during a backup, so everything is looked up again afterwards.
- Some requests are never answered, for example removing a playlist entry or adding an album to the library. For
  these, reading back is the only confirmation.
- An album outside the library has an id too, but only its basic data can be read. It gets another id when it is added.
- The Core also accepts an edition id where an album id is expected, and answers with one library album of that edition.
- Storage settings reach a client only when it connects, and a change replaces the complete list of ignore patterns. Two
  clients that edit it within the same second can overwrite each other.
- Clearing metadata edits keeps the identification, and the album and position that a merge set.
- Roon recognizes files by their audio. Identical copies are imported once, and after one copy is deleted, the other may be
  attached to the track that belonged to the deleted one. Keep this in mind when you test with copies of your own files.
- Playlists synced from a streaming service accept a removal and silently ignore an insertion.
- Every album and track has an edit layer, edited or not. Only its values tell what was edited.
