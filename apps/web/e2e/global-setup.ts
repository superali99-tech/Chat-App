import net from 'node:net';

/**
 * Fresh rate limits for every local run: the tests sign in with fixed test numbers (e.g. the admin
 * +99900777000001), and the server allows only 5 SMS codes per number and hour. Only the dedicated
 * e2e Redis database is cleared, and nothing happens when the tests run against a deployment (E2E_BASE_URL).
 */
export default async function globalSetup() {
  if (process.env.E2E_BASE_URL) return;
  const url = new URL(process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/6');
  const db = url.pathname.replace(/^\//, '') || '0';
  if (db === '0') throw new Error('E2E_REDIS_URL must name a separate Redis database for the tests (e.g. redis://localhost:6379/6)');
  const cmd = (...args: string[]) => `*${args.length}\r\n${args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join('')}`;
  const auth = url.password ? cmd('AUTH', ...(url.username ? [decodeURIComponent(url.username)] : []), decodeURIComponent(url.password)) : '';
  const expectedOk = auth ? 3 : 2;
  await new Promise<void>((resolve, reject) => {
    const socket = net.connect(Number(url.port || 6379), url.hostname, () => socket.write(auth + cmd('SELECT', db) + cmd('FLUSHDB')));
    let reply = '';
    socket.setTimeout(5000, () => socket.destroy(new Error('Redis did not answer')));
    socket.on('data', (d) => {
      reply += d.toString();
      if (reply.startsWith('-') || reply.includes('\r\n-')) socket.destroy(new Error(`Redis: ${reply.trim()}`));
      else if ((reply.match(/\+OK\r\n/g) ?? []).length >= expectedOk) socket.end(() => resolve());
    });
    socket.on('error', reject);
  });
}
