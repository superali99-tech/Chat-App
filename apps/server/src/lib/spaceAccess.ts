import { one, q, type Queryable } from '../db.js';
import { forbidden, notFound } from './http.js';

export const spaceRoles = ['member', 'moderator', 'admin', 'owner'] as const;
export type SpaceRole = (typeof spaceRoles)[number];
export type SpaceKind = 'text' | 'announcement' | 'forum' | 'voice';
export type SpaceNotifications = 'all' | 'mentions' | 'muted';

export const roleLevel = (role: SpaceRole) => spaceRoles.indexOf(role);

export interface SpaceChannel {
  id: string;
  space_id: string;
  name: string;
  topic: string;
  category: string;
  kind: SpaceKind;
  staff_only: boolean;
  position: number;
}

export async function spaceAccess(id: string, userId: string, minimum: SpaceRole = 'member', client?: Queryable) {
  const member = await one<{ role: SpaceRole; notifications: SpaceNotifications }>(
    `SELECT role, notifications FROM space_members WHERE space_id=$1 AND user_id=$2`,
    [id, userId], client,
  );
  if (!member) throw notFound('space', 'Du bist kein Mitglied dieses Servers.');
  if (roleLevel(member.role) < roleLevel(minimum)) throw forbidden('space_role', 'Deine Rolle erlaubt diese Aktion nicht.');
  return member;
}

export async function channelAccess(id: string, userId: string, client?: Queryable, lock = false) {
  const channel = await one<SpaceChannel & { role: SpaceRole }>(
    `SELECT ch.*, sm.role FROM space_channels ch JOIN space_members sm ON sm.space_id=ch.space_id AND sm.user_id=$2
      WHERE ch.id=$1 AND (NOT ch.staff_only OR sm.role <> 'member') ${lock ? 'FOR UPDATE OF ch, sm' : ''}`,
    [id, userId], client,
  );
  if (!channel) throw notFound('space_channel', 'Dieser Kanal ist für dich nicht verfügbar.');
  return channel;
}

export async function channelAudience(id: string) {
  const rows = await q<{ user_id: string }>(
    `SELECT sm.user_id FROM space_channels ch JOIN space_members sm ON sm.space_id=ch.space_id
      JOIN users u ON u.id=sm.user_id AND u.status IN ('active','restricted')
      WHERE ch.id=$1 AND (NOT ch.staff_only OR sm.role <> 'member')`,
    [id],
  );
  return rows.map(({ user_id }) => user_id);
}
