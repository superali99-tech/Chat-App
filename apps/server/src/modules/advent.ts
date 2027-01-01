/**
 * The Advent calendar is over. Verda apps up to 1.6 still ask for it: they hear that it is closed and hide it.
 * What people received from it stays as it is (Plus days until they run out, stickers in chats); the doors they
 * opened are part of their data export (advent_doors).
 */
import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../lib/auth.js';

export default async function adventRoutes(app: FastifyInstance) {
  app.get('/advent', { preHandler: requireAuth, config: { summary: 'For apps up to 1.6: the Advent calendar, closed' } }, async () => ({
    season: null,
    today: null,
    openUpTo: 0,
    startsAt: null,
    until: null,
    plus: false,
    opened: [],
  }));
}
