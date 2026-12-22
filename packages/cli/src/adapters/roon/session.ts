import { CoreIdentity, CoreSession, CoreWriter } from '../../application/ports';
import { CliError } from '../../domain/errors';
import { ConnectionOptions, RoonConnection } from './connection';
import { asHex, member } from './decode';
import { discoverCores } from './discovery';
import { RoonPlayback } from './playback';
import { RoonReader } from './reader';
import { RoonWriter } from './writer';

const IDENTITY_WAIT_MS = 800;

export class RoonSession implements CoreSession {
  readonly playback: RoonPlayback;

  private constructor(private readonly conn: RoonConnection, readonly identity: CoreIdentity) {
    this.playback = new RoonPlayback(conn);
  }

  get reader(): RoonReader {
    return new RoonReader(this.conn.link);
  }

  /** Connect and take the identity from the Core itself. Its version is only announced by discovery. */
  static async open(options: ConnectionOptions): Promise<RoonSession> {
    const conn = new RoonConnection(options);
    const [answers] = await Promise.all([
      // Discovery needs UDP, which may be blocked while the TCP port is reachable.
      discoverCores({ waitMs: IDENTITY_WAIT_MS, host: options.host }).catch(() => []),
      conn.open(),
    ]);
    const coreId = asHex(member(conn.link.client.graph.findByType('Broker').at(0), 'BrokerId'));
    if (coreId === null) {
      conn.close();
      throw new CliError('incomplete_response', 'The Core did not identify itself.');
    }
    const build = answers.find((a) => a.brokerId === coreId)?.version ?? null;
    return new RoonSession(conn, { coreId, build });
  }

  writer(onDispatch: () => void): CoreWriter {
    return new RoonWriter(this.conn, onDispatch);
  }

  reconnect(): Promise<void> {
    return this.conn.open();
  }

  close(): void {
    this.conn.close();
  }
}
