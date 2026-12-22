import { Action } from '../../domain/contracts';
import { JsonValue } from '../../domain/json';
import { Clock, CoreReader, CoreSession, CoreWriter, RpcOutcome } from '../ports';

export type SendContext = {
  session: CoreSession;
  writer: CoreWriter;
  clock: Clock;
  /** Mark that a request left this machine; `writer` does it by itself. */
  dispatched(): void;
  /** Number of requests sent for this action so far. */
  requests(): number;
  /** Record an intermediate state that a later failure would leave behind. */
  checkpoint(after: JsonValue): void;
};

/**
 * Result of the requests of one action. `leftover` states what a failed multi-step action left behind;
 * without it the executor compares the state itself.
 */
export type SendResult = RpcOutcome & { leftover?: 'nothing' | 'partial' | 'unknown'; message?: string; after?: JsonValue };

export type VerifyResult = {
  verification: 'verified' | 'queued' | 'unverified' | 'mismatch';
  after: JsonValue;
  /** The way back, when it needs an id that the change created. Null when it would take back somebody else's change as well. */
  inverse?: Action | null;
  /** The Core accepted the request but everything is as it was, because that already was what the action asks for. */
  unchanged?: boolean;
};

/** An action whose targets were read and checked. It becomes stale when the session reconnects. */
export type PreparedAction = {
  before: JsonValue;
  /** False when the Core already is in the requested state. */
  changes: boolean;
  inverse: Action | null;
  warnings: string[];
  /**
   * Exactly what the action would touch, from the state it was prepared against. The engine prepares every action again
   * right before it runs and refuses it when this differs from the check of the whole run.
   */
  effect: JsonValue;
  /**
   * What this action depends on and what it changes, as names from `touch`. This only serves to refuse a plan early whose
   * later actions depend on earlier ones; `effect` is what guarantees that nothing unexpected is changed.
   */
  reads: string[];
  writes: string[];
  send(ctx: SendContext): Promise<SendResult>;
  verify(session: CoreSession): Promise<VerifyResult>;
};

export type Prepare<A> = (reader: CoreReader, action: A) => Promise<PreparedAction>;
export type ActionOf<T extends Action['type']> = Extract<Action, { type: T }>;

export const touch = {
  /** Which tracks an album has, and whether it exists. */
  members: (albumId: string) => `the tracks of album ${albumId}`,
  versions: (albumId: string) => `the versions of album ${albumId}`,
  favorite: (albumId: string) => `the favorite of album ${albumId}`,
  identity: (albumId: string) => `the identification of album ${albumId}`,
  /** Which recordings the library has and which version of them is shown; decides what replaceWithLibrary finds. */
  recordings: 'the recordings and versions of the library',
  placement: (trackId: string) => `the album of track ${trackId}`,
  title: (trackId: string) => `the title of track ${trackId}`,
  playlist: (playlistId: string) => `playlist ${playlistId}`,
  playlistName: (path: readonly string[]) => `the playlist name ${path.join('/')}`,
  pattern: (locationId: string, pattern: string) => `ignore pattern ${pattern} of ${locationId}`,
};

export const verified = (ok: boolean, after: JsonValue): VerifyResult => ({ verification: ok ? 'verified' : 'mismatch', after });
