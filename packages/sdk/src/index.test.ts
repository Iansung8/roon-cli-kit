import { RoonClient, exportPlayHistory } from './index';

test('requestTimeoutMs reaches the remoting layer', async () => {
  const client = new RoonClient({ host: '192.0.2.10', serverBrokerId: Buffer.alloc(16), requestTimeoutMs: 20 });
  jest.spyOn(client.conn, 'send').mockImplementation(() => undefined);
  const started = Date.now();
  await expect(client.remoting.callMethod(1n, 'Test::Never()', Buffer.alloc(0))).rejects.toThrow('timed out');
  expect(Date.now() - started).toBeLessThan(5000);
});

test('play history export is part of the public entry point', () => {
  expect(typeof exportPlayHistory).toBe('function');
});
