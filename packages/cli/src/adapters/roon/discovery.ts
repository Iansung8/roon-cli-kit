import * as dgram from 'dgram';
import { randomUUID } from 'crypto';
import * as os from 'os';

/*
 * Core discovery (SOOD): a UDP query to multicast, broadcast and, when given, one host. The constants match
 * Roon's public node-roon-api.
 */
const MULTICAST = '239.255.90.90';
const PORT = 9003;
const CORE_SERVICE_ID = '00720724-5143-4a9b-abac-0e50cba674bb';

export type DiscoveredCore = { name: string | null; host: string; port: number; version: string | null; brokerId: string };

export function encodeQuery(properties: Record<string, string>): Buffer {
  const parts = [Buffer.from('SOOD'), Buffer.from([2]), Buffer.from('Q')];
  for (const [k, v] of Object.entries(properties)) {
    const key = Buffer.from(k, 'utf8');
    const value = Buffer.from(v, 'utf8');
    const length = Buffer.alloc(2);
    length.writeUInt16BE(value.length);
    parts.push(Buffer.from([key.length]), key, length, value);
  }
  return Buffer.concat(parts);
}

export function decodeMessage(b: Buffer): { type: string; properties: Record<string, string | null> } | null {
  if (b.length < 6 || b.toString('latin1', 0, 4) !== 'SOOD' || b[4] !== 2) return null;
  const properties: Record<string, string | null> = {};
  let i = 6;
  while (i < b.length) {
    const keyLength = b[i++];
    if (i + keyLength + 2 > b.length) return null;
    const key = b.toString('utf8', i, i + keyLength);
    i += keyLength;
    const length = b.readUInt16BE(i);
    i += 2;
    if (length === 0xffff) { properties[key] = null; continue; }
    if (i + length > b.length) return null;
    properties[key] = b.toString('utf8', i, i + length);
    i += length;
  }
  return { type: String.fromCharCode(b[5]), properties };
}

/** The broker id is the Core's unique_id in .NET GUID byte order: the first three groups are reversed. */
export function brokerIdFromUuid(uuid: string): string | null {
  const hex = uuid.replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) return null;
  const reverse = (s: string) => (s.match(/../g) ?? []).reverse().join('');
  return reverse(hex.slice(0, 8)) + reverse(hex.slice(8, 12)) + reverse(hex.slice(12, 16)) + hex.slice(16);
}

function broadcastAddresses(): string[] {
  const out = new Set<string>();
  for (const a of Object.values(os.networkInterfaces()).flatMap((x) => x ?? [])) {
    if (a.family !== 'IPv4' || a.internal) continue;
    const mask = a.netmask.split('.').map(Number);
    out.add(a.address.split('.').map((b, i) => Number(b) | (~mask[i] & 255)).join('.'));
  }
  return [...out];
}

/** Collect answers for `waitMs`. With `host`, only that machine is asked and the first answer ends the wait. */
export function discoverCores(options: { waitMs: number; host?: string }): Promise<DiscoveredCore[]> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const found = new Map<string, DiscoveredCore>();
    let timer: NodeJS.Timeout | undefined;
    let again: NodeJS.Timeout | undefined;
    const finish = () => { clearTimeout(timer); clearTimeout(again); socket.close(); resolve([...found.values()]); };
    socket.on('error', (e) => { clearTimeout(timer); clearTimeout(again); socket.close(); reject(e); });
    socket.on('message', (data, from) => {
      const m = decodeMessage(data);
      const brokerId = brokerIdFromUuid(m?.properties.unique_id ?? '');
      if (m?.type !== 'R' || m.properties.service_id !== CORE_SERVICE_ID || brokerId === null || found.has(brokerId)) return;
      found.set(brokerId, { name: m.properties.name ?? null, host: from.address, port: 9332, version: m.properties.display_version ?? null, brokerId });
      if (options.host !== undefined) finish();
    });
    socket.bind(0, () => {
      socket.setBroadcast(true);
      const query = encodeQuery({ query_service_id: CORE_SERVICE_ID, _tid: randomUUID() });
      const targets = options.host !== undefined ? [options.host] : [MULTICAST, ...broadcastAddresses(), '127.0.0.1'];
      // One unreachable interface must not hide the answers of the others.
      const ask = () => { for (const t of targets) socket.send(query, PORT, t, () => undefined); };
      ask();
      // UDP loses packets now and then.
      again = setTimeout(ask, options.waitMs / 3);
      timer = setTimeout(finish, options.waitMs);
    });
  });
}
