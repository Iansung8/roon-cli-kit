import { CallResult, RoonClient, RoonObject, isRef, makeApi } from '@roon-cli-kit/sdk';
import { RequestTimeout } from '../../application/ports';
import { CliError, PreconditionError, messageOf } from '../../domain/errors';

/** An object id together with the connection it belongs to. */
export type SessionRef = { readonly generation: number; readonly oid: bigint };

export type ConnectionOptions = { host: string; brokerId: string; requestTimeoutMs: number; profileId: string | null };

const RETRY_DELAYS_MS = [0, 2000, 5000];
/** Handshake answer of a Core that has another broker id than the one asked for. */
const REFUSED = /unexpected handshake reply 0x81/;

/**
 * One connection to a Core. Object ids are only valid on the connection that delivered them, so everything that turns
 * an id into an object is bound to it: work that is still running after a reconnect fails instead of reading a
 * different object with the same number.
 */
export class Link {
  readonly api: ReturnType<typeof makeApi>;

  constructor(readonly client: RoonClient, private readonly generation: number, readonly profileId: string | null) {
    this.api = makeApi(client);
  }

  ref(oid: bigint): SessionRef {
    return { generation: this.generation, oid };
  }

  oid(ref: SessionRef): bigint {
    if (ref.generation !== this.generation) throw new CliError('stale_reference', 'An object id from an earlier connection was used; resolve the object again.');
    return ref.oid;
  }

  /** Await a call and turn the SDK's local timeout into RequestTimeout, because the Core may still act on it. */
  async request(call: Promise<CallResult>): Promise<CallResult> {
    try {
      return await call;
    } catch (error) {
      if (/timed out/.test(messageOf(error))) throw new RequestTimeout(messageOf(error));
      throw error;
    }
  }

  /** Object behind a reference once its fields arrived; undefined when nothing came in time. */
  async load(ref: unknown, ms = 3000): Promise<RoonObject | undefined> {
    const o = await this.client.waitObject(ref, ms);
    return o && Object.keys(o.fields).length ? o : undefined;
  }

  /** Like load, but a reference whose object does not arrive is an error: a missing value must not look like an unset one. */
  async resolve(ref: unknown, what: string): Promise<RoonObject | undefined> {
    if (!isRef(ref)) return undefined;
    const o = await this.load(ref, 5000);
    if (!o) throw new CliError('incomplete_response', `The Core did not send ${what}.`);
    return o;
  }

  /** All objects of a type that the Core sends by itself. Leaving out one without content could hide the one that matters. */
  async listed(type: string, what: string): Promise<RoonObject[]> {
    const objects = await Promise.all(this.client.graph.findByType(type).map((o) => this.load({ $ref: o.oid }, 2000)));
    const complete = objects.filter((o) => o !== undefined);
    if (complete.length < objects.length) throw new CliError('incomplete_response', `The Core announced ${what} but did not send its data.`);
    return complete;
  }

  /** Decode a method result that is one object reference or inline struct. */
  value(result: CallResult): unknown {
    return this.client.graph.decodeReturnValue(Uint8Array.from(result.payload));
  }

  /** Load every item of a pushed list. A partially received list is an error, never a shorter list. */
  async items(listRef: unknown, what: string, ms = 10_000): Promise<RoonObject[]> {
    if (!isRef(listRef)) throw new CliError('incomplete_response', `The Core did not send the list of ${what}.`);
    const deadline = Date.now() + ms;
    let list = await this.load(listRef);
    for (;;) {
      // An object can be announced before its content. Without a count nothing is known about the list, not even that it is empty.
      const refs = (list?.fields.$items as unknown[] | undefined) ?? [];
      const count = list?.fields.$count;
      if (typeof count === 'number' && refs.length === count) {
        const objects = await Promise.all(refs.map((r) => this.load(r, Math.max(1000, deadline - Date.now()))));
        const missing = objects.filter((o) => o === undefined).length;
        if (missing) throw new CliError('incomplete_response', `${missing} of ${count} ${what} did not arrive.`);
        return objects.filter((o) => o !== undefined);
      }
      if (Date.now() > deadline) throw new CliError('incomplete_response', `Received ${refs.length} of ${typeof count === 'number' ? count : 'an unknown number of'} ${what}.`);
      await new Promise((r) => setTimeout(r, 50));
      list = this.client.graph.getObject(listRef.$ref);
    }
  }
}

/** Service objects that commands call. */
const SERVICES = ['Broker', 'Library', 'Playlists', 'Transport', 'Locations', 'Backups', 'Metadata'];
/** Objects that commands list and choose from. One that is only announced would be missing without notice. */
const LISTED = ['Endpoint', 'Profile', 'Location'];
const MIN_QUIET_MS = 400;
const MAX_SETTLE_MS = 5000;
const SETTLE_POLL_MS = 25;

/** Objects and members that have arrived. An object can be announced first and get its members later. */
const received = (client: Pick<RoonClient, 'graph'>): number => [...client.graph.objects.values()].reduce((n, o) => n + 1 + Object.keys(o.fields).length, 0);

/**
 * Wait for the state that the Core sends on its own after connecting: services, outputs, folders and profiles. It does not
 * say when it is done, so this waits until everything that commands rely on is there and nothing new has arrived for a while. A connection
 * that took long to open gets a longer while.
 */
export async function settled(client: Pick<RoonClient, 'graph'>, connectMs: number): Promise<void> {
  const quiet = Math.max(MIN_QUIET_MS, 2 * connectMs);
  const services = () => SERVICES.every((s) => client.graph.findByType(s).length > 0);
  const complete = () => services()
    && LISTED.every((s) => client.graph.findByType(s).every((o) => Object.keys(o.fields).length > 0));
  const start = Date.now();
  let count = received(client);
  let changed = start;
  while (Date.now() - start < MAX_SETTLE_MS) {
    await new Promise((r) => setTimeout(r, SETTLE_POLL_MS));
    const now = received(client);
    if (now !== count) {
      count = now;
      changed = Date.now();
    }
    if (Date.now() - changed >= quiet && complete()) return;
  }
  // The Core may be busy enough to never be quiet, for example while it imports files. An output or folder without data only
  // matters to the commands that choose one, see Link.listed.
  if (!services()) throw new CliError('incomplete_response', 'The Core did not send its state after connecting.');
}

/** Opens and replaces connections. */
export class RoonConnection {
  private current: Link | undefined;
  private generation = 0;

  constructor(private readonly options: ConnectionOptions, private readonly createClient: () => RoonClient = () => new RoonClient({
    host: options.host, serverBrokerId: Buffer.from(options.brokerId, 'hex'), requestTimeoutMs: options.requestTimeoutMs, settleMs: 0,
    ...(options.profileId === null ? {} : { profileSooid: Buffer.from(options.profileId, 'hex') }),
  }), private readonly settle = settled) {}

  get link(): Link {
    if (!this.current) throw new CliError('not_connected', 'Not connected to the Core.');
    return this.current;
  }

  async open(): Promise<void> {
    this.close();
    let last: unknown;
    for (const delay of RETRY_DELAYS_MS) {
      if (delay) await new Promise((r) => setTimeout(r, delay));
      const client = this.createClient();
      const start = Date.now();
      try {
        await client.connect();
        await this.settle(client, Date.now() - start);
        this.current = new Link(client, ++this.generation, this.options.profileId);
        return;
      } catch (error) {
        client.close();
        if (REFUSED.test(messageOf(error))) {
          throw new PreconditionError('core_mismatch', `The Core at ${this.options.host} does not have the configured broker id ${this.options.brokerId} (see "core discover").`);
        }
        last = error;
      }
    }
    throw new CliError('connection_failed', `Cannot connect to the Core at ${this.options.host}: ${messageOf(last)}`);
  }

  close(): void {
    this.current?.client.close();
    this.current = undefined;
  }
}
