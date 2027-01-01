import { q, one } from '../db.js';
import { config } from '../config.js';
import { isUserOnline } from '../realtime/io.js';

export interface PublicProfile {
  id: string;
  displayName: string;
  username: string | null;
  phone: string | null;
  about: string | null;
  avatarUrl: string | null;
  avatarThumbUrl: string | null;
  lastSeenAt: string | null;
  online?: boolean;
  isBusiness: boolean;
  verified: boolean;
  /** has Verda Plus (shown as a small crown) */
  plus: boolean;
  /** the symbol a Plus member chose instead of the crown */
  plusBadge: string | null;
  contactName: string | null;
  isContact: boolean;
  blocked: boolean; // viewer blocked this user
  deleted: boolean;
}

/** the symbols a Plus member can show next to the name (the crown is the default) */
export const PLUS_BADGES = ['crown', 'star', 'gem', 'heart', 'flame', 'bolt', 'clover', 'rocket'];

export const directKey = (a: string, b: string) => (a < b ? `${a}:${b}` : `${b}:${a}`);

type Vis = 'everyone' | 'contacts' | 'contacts_except' | 'nobody';

function allowed(setting: Vis, targetHasViewer: boolean, excluded: boolean) {
  switch (setting) {
    case 'everyone':
      return true;
    case 'contacts':
      return targetHasViewer;
    case 'contacts_except':
      return targetHasViewer && !excluded;
    default:
      return false;
  }
}

/** Batch-load profiles of `ids` as seen by `viewerId`, honouring privacy settings and blocks. */
export async function profilesFor(viewerId: string, ids: string[], opts: { withOnline?: boolean } = {}): Promise<Map<string, PublicProfile>> {
  const uniq = [...new Set(ids)].filter(Boolean);
  const out = new Map<string, PublicProfile>();
  if (!uniq.length) return out;
  const viewer = await one<{ last_seen: Vis }>(`SELECT last_seen FROM user_privacy WHERE user_id=$1`, [viewerId]);
  const viewerHidesLastSeen = viewer?.last_seen === 'nobody';
  const rows = await q(
    `SELECT u.id, u.phone, u.username, u.display_name, u.about, u.avatar_url, u.avatar_thumb_url, u.last_seen_at,
            u.is_business, u.verified, u.status, coalesce(u.plus_until > now(), false) AS plus, us.data->>'plusBadge' AS plus_badge,
            coalesce(p.last_seen,'everyone') AS v_last_seen, coalesce(p.online,'everyone') AS v_online,
            coalesce(p.profile_photo,'everyone') AS v_photo, coalesce(p.about,'everyone') AS v_about,
            EXISTS(SELECT 1 FROM contacts c WHERE c.owner_id=u.id AND c.contact_user_id=$1) AS has_viewer,
            (SELECT c.name FROM contacts c WHERE c.owner_id=$1 AND c.contact_user_id=u.id LIMIT 1) AS contact_name,
            coalesce((SELECT array_agg(pl.setting) FROM privacy_lists pl WHERE pl.user_id=u.id AND pl.target_id=$1), '{}') AS excl,
            EXISTS(SELECT 1 FROM blocks b WHERE b.blocker_id=u.id AND b.blocked_id=$1) AS blocked_viewer,
            EXISTS(SELECT 1 FROM blocks b WHERE b.blocker_id=$1 AND b.blocked_id=u.id) AS viewer_blocked,
            EXISTS(SELECT 1 FROM chats ch WHERE ch.direct_key = least(u.id::text,$1::text)||':'||greatest(u.id::text,$1::text)) AS has_direct
       FROM users u LEFT JOIN user_privacy p ON p.user_id=u.id LEFT JOIN user_settings us ON us.user_id=u.id
      WHERE u.id = ANY($2::uuid[])`,
    [viewerId, uniq],
  );
  for (const r of rows) {
    const self = r.id === viewerId;
    const deleted = r.status === 'deleting' || r.status === 'banned';
    const excl: string[] = r.excl ?? [];
    const blockedViewer: boolean = r.blocked_viewer;
    const can = (vis: Vis, key: string) => self || (!blockedViewer && !deleted && allowed(vis, r.has_viewer, excl.includes(key)));
    const lastSeenVisible = self || (!viewerHidesLastSeen && can(r.v_last_seen, 'last_seen'));
    out.set(r.id, {
      id: r.id,
      displayName: deleted ? 'Gelöschtes Konto' : r.display_name,
      username: deleted ? null : r.username,
      phone: self || r.has_viewer || r.contact_name !== null || r.has_direct ? r.phone : null,
      about: can(r.v_about, 'about') ? r.about : null,
      avatarUrl: can(r.v_photo, 'profile_photo') ? r.avatar_url : null,
      avatarThumbUrl: can(r.v_photo, 'profile_photo') ? r.avatar_thumb_url : null,
      lastSeenAt: lastSeenVisible && r.last_seen_at ? new Date(r.last_seen_at).toISOString() : null,
      isBusiness: r.is_business,
      verified: r.verified,
      plus: config.plus.enabled && !deleted && r.plus,
      plusBadge: config.plus.enabled && !deleted && r.plus && PLUS_BADGES.includes(r.plus_badge) ? r.plus_badge : null,
      contactName: r.contact_name,
      isContact: r.contact_name !== null,
      blocked: r.viewer_blocked,
      deleted,
    });
    if (opts.withOnline) {
      const onlineVisible = self || (!blockedViewer && (r.v_online === 'everyone' ? !deleted : lastSeenVisible));
      out.get(r.id)!.online = onlineVisible ? await isUserOnline(r.id) : undefined;
    }
  }
  return out;
}

export async function profileFor(viewerId: string, id: string, opts?: { withOnline?: boolean }) {
  return (await profilesFor(viewerId, [id], opts)).get(id);
}

export async function isBlockedEitherWay(a: string, b: string) {
  const r = await one(`SELECT 1 FROM blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1) LIMIT 1`, [a, b]);
  return !!r;
}

export async function hasBlocked(blocker: string, blocked: string) {
  return !!(await one(`SELECT 1 FROM blocks WHERE blocker_id=$1 AND blocked_id=$2`, [blocker, blocked]));
}

/** May `adder` add `target` to a group? (privacy setting groups_add) */
export async function canAddToGroup(adder: string, target: string) {
  const r = await one(
    `SELECT coalesce(p.groups_add,'everyone') AS v,
            EXISTS(SELECT 1 FROM contacts c WHERE c.owner_id=$2 AND c.contact_user_id=$1) AS has_adder,
            EXISTS(SELECT 1 FROM privacy_lists pl WHERE pl.user_id=$2 AND pl.setting='groups_add' AND pl.target_id=$1) AS excluded,
            EXISTS(SELECT 1 FROM blocks b WHERE b.blocker_id=$2 AND b.blocked_id=$1) AS blocked
       FROM users u LEFT JOIN user_privacy p ON p.user_id=u.id WHERE u.id=$2`,
    [adder, target],
  );
  if (!r || r.blocked) return false;
  return allowed(r.v, r.has_adder, r.excluded);
}
