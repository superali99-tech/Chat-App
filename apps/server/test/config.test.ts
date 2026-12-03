/**
 * Which client IP the server sees behind reverse proxies (TRUST_PROXY). The rate limits for SMS codes,
 * guest calls and sessions use it, so a client must not be able to choose it with X-Forwarded-For.
 */
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { parseTrustProxy } from '../src/config.js';

async function ipFor(trust: string, remoteAddress: string, xff?: string) {
  const app = Fastify({ trustProxy: parseTrustProxy(trust) });
  app.get('/', async (req) => req.ip);
  const r = await app.inject({ method: 'GET', url: '/', remoteAddress, headers: xff ? { 'x-forwarded-for': xff } : {} });
  await app.close();
  return r.body;
}

describe('TRUST_PROXY', () => {
  it('parses off, on and address lists', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('0')).toBe(false);
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('1')).toBe(true);
    expect(parseTrustProxy('127.0.0.1, 10.0.0.0/8')).toEqual(['127.0.0.1', '10.0.0.0/8']);
    expect(parseTrustProxy('Loopback,UniqueLocal')).toEqual(['loopback', 'uniquelocal']);
  });

  it('ignores X-Forwarded-For when the server is reached directly', async () => {
    expect(await ipFor('false', '203.0.113.5', '1.2.3.4')).toBe('203.0.113.5');
  });

  it('one local proxy: a forged X-Forwarded-For entry is not used', async () => {
    expect(await ipFor('127.0.0.1', '127.0.0.1', '1.2.3.4, 203.0.113.5')).toBe('203.0.113.5');
  });

  it('proxies in the Docker network (Caddy → nginx → server)', async () => {
    const trust = 'loopback,linklocal,uniquelocal';
    expect(await ipFor(trust, '172.18.0.3', '203.0.113.5, 172.18.0.4')).toBe('203.0.113.5');
    expect(await ipFor(trust, '172.18.0.3', '1.2.3.4, 203.0.113.5, 172.18.0.4')).toBe('203.0.113.5');
    // a public address talking to the server directly is never a trusted proxy
    expect(await ipFor(trust, '198.51.100.7', '1.2.3.4')).toBe('198.51.100.7');
  });
});
