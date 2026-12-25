import type { Character, Dict, OxStatus, CharacterLicense, OxLicense, BanDetails } from 'types';
import { CHARACTER_SLOTS } from '../../common/config';
import { db } from '../db';
import { OxPlayer } from './class';

export function GetUserIdFromIdentifier(identifier: string, offset?: number) {
  return db.column<number>('SELECT userId FROM users WHERE license2 = ? LIMIT ?, 1', [identifier, offset || 0]);
}

export function CreateUser(username: string, { license2, steam, fivem, discord }: Dict<string>) {
  return db.insert('INSERT INTO users (username, license2, steam, fivem, discord) VALUES (?, ?, ?, ?, ?)', [
    username,
    license2,
    steam,
    fivem,
    discord,
  ]);
}

export async function IsStateIdAvailable(stateId: string) {
  return !(await db.exists('SELECT 1 FROM characters WHERE stateId = ?', [stateId]));
}

export function CreateCharacter(
  userId: number,
  stateId: string,
  firstName: string,
  lastName: string,
  gender: string,
  date: number,
  phoneNumber?: number,
) {
  return db.insert(
    'INSERT INTO characters (userId, stateId, firstName, lastName, gender, dateOfBirth, phoneNumber) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [userId, stateId, firstName, lastName, gender, new Date(Number(date)), phoneNumber],
  );
}

export function GetCharacters(userId: number) {
  return db.execute<Character>(
    'SELECT charId, stateId, firstName, lastName, gender, x, y, z, heading, DATE_FORMAT(lastPlayed, "%d/%m/%Y") AS lastPlayed FROM characters WHERE userId = ? AND deleted IS NULL LIMIT ?',
    [userId, CHARACTER_SLOTS],
  );
}

export function SaveCharacterData(values: any[] | any[][], batch?: boolean) {
  const query =
    'UPDATE characters SET x = ?, y = ?, z = ?, heading = ?, isDead = ?, lastPlayed = CURRENT_TIMESTAMP(), health = ?, armour = ?, statuses = ? WHERE charId = ?';

  return batch ? db.batch(query, values) : db.update(query, values);
}

export async function DeleteCharacter(charId: number) {
  return (await db.update('UPDATE characters SET deleted = curdate() WHERE charId = ?', [charId])) === 1;
}

export function GetCharacterMetadata(charId: number) {
  return db.row<{
    isDead: number;
    gender: string;
    dateOfBirth: string;
    phoneNumber: string;
    health: number;
    armour: number;
    statuses: Dict<number>;
  }>(
    'SELECT isDead, gender, DATE_FORMAT(dateOfBirth, "%d/%m/%Y") AS dateOfBirth, phoneNumber, health, armour, statuses FROM characters WHERE charId = ?',
    [charId],
  );
}

export function GetStatuses() {
  return db.query<OxStatus>('SELECT name, `default`, onTick FROM ox_statuses');
}

export function GetLicenses() {
  return db.query<Dict<OxLicense>>('SELECT name, label FROM ox_licenses');
}

export function GetLicense(name: string) {
  return db.row<OxLicense>('SELECT name, label FROM ox_licenses WHERE name = ?', [name]);
}

export function GetCharacterLicenses(charId: number) {
  return db.query<{ name: string; data: CharacterLicense }>(
    'SELECT name, data FROM character_licenses WHERE charId = ?',
    [charId],
  );
}

export function AddCharacterLicense(charId: number, name: string, data: CharacterLicense) {
  return db.update('INSERT INTO character_licenses (charId, name, data) VALUES (?, ?, ?)', [
    charId,
    name,
    JSON.stringify(data),
  ]);
}

export function RemoveCharacterLicense(charId: number, name: string) {
  return db.update('DELETE FROM character_licenses WHERE charId = ? AND name = ?', [charId, name]);
}

export function UpdateCharacterLicense(charId: number, name: string, key: string, value: any) {
  const params = [`$.${key}`, name, charId];

  if (value == null)
    return db.update('UPDATE character_licenses SET data = JSON_REMOVE(data, ?) WHERE name = ? AND charId = ?', params);

  params.splice(1, 0, value);

  return db.update('UPDATE character_licenses SET data = JSON_SET(data, ?, ?) WHERE name = ? AND charId = ?', params);
}

export function GetCharIdFromStateId(stateId: string) {
  return db.column<number>('SELECT charId FROM characters WHERE stateId = ?', [stateId]);
}

export async function UpdateUserTokens(userId: number, tokens: string[]) {
  if (tokens.length === 0) return;

  const parameters = tokens.map((token) => [userId, token]);

  await db.batch('INSERT IGNORE INTO user_tokens (userId, token) VALUES (?, ?)', parameters);
}

/** Identifiers stored in `users` that also identify a banned player. */
const banIdentifiers = ['discord', 'fivem', 'steam'] as const;

/**
 * Returns the active ban that applies to a connecting player: a ban on the user itself, or on another user that
 * shares one of the player's hardware tokens or its discord/fivem/steam identifier. Expired bans that match are removed.
 */
export async function IsUserBanned(
  userId: number,
  tokens: string[] = [],
  identifiers: Dict<string | undefined> = {},
): Promise<BanDetails | undefined> {
  const matchers: { reason: string; sql: string; params: unknown[] }[] = [
    { reason: 'userId', sql: 'bu.userId = ?', params: [userId] },
  ];

  if (tokens.length > 0)
    matchers.push({
      reason: 'token',
      sql: `EXISTS (SELECT 1 FROM user_tokens ut WHERE ut.userId = bu.userId AND ut.token IN (${tokens.map(() => '?').join(', ')}))`,
      params: tokens,
    });

  for (const column of banIdentifiers) {
    const value = identifiers[column];
    if (value) matchers.push({ reason: column, sql: `u.${column} = ?`, params: [value] });
  }

  const bans = await db.query<BanDetails & { expired: number; [match: `match${number}`]: number }>(
    `SELECT bu.userId, bu.reason, bu.banned_at, bu.unban_at,
            (bu.unban_at IS NOT NULL AND bu.unban_at <= NOW()) AS expired,
            ${matchers.map((matcher, index) => `(${matcher.sql}) AS match${index}`).join(', ')}
       FROM banned_users bu
       JOIN users u ON u.userId = bu.userId
      WHERE ${matchers.map((matcher) => `(${matcher.sql})`).join(' OR ')}`,
    [...matchers.flatMap((matcher) => matcher.params), ...matchers.flatMap((matcher) => matcher.params)],
  );

  const expired = bans.filter((ban) => ban.expired).map((ban) => ban.userId);

  if (expired.length > 0)
    await db.update(
      `DELETE FROM banned_users WHERE userId IN (${expired.map(() => '?').join(', ')}) AND unban_at IS NOT NULL AND unban_at <= NOW()`,
      expired,
    );

  const active = bans.filter((ban) => !ban.expired);
  const ban = active.find((ban) => ban.userId === userId) ?? active[0];

  if (!ban) return;

  if (ban.userId !== userId) {
    const reasons = matchers.filter((_, index) => ban[`match${index}`]).map((matcher) => matcher.reason);
    console.warn(
      `User ${userId || '(new)'} is covered by the ban on user ${ban.userId} (matched by ${reasons.join(', ')})`,
    );
  }

  return { userId: ban.userId, reason: ban.reason, banned_at: ban.banned_at, unban_at: ban.unban_at };
}

/**
 * Bans a user, or replaces their current ban. Without `hours` (or with 0) the ban is permanent (`unban_at` NULL).
 */
export async function BanUser(userId: number, reason?: string, hours?: number) {
  await db.update(
    `INSERT INTO banned_users (userId, banned_at, unban_at, reason)
       VALUES (?, NOW(), ${hours ? 'DATE_ADD(NOW(), INTERVAL ? HOUR)' : 'NULL'}, ?)
       ON DUPLICATE KEY UPDATE banned_at = VALUES(banned_at), unban_at = VALUES(unban_at), reason = VALUES(reason)`,
    hours ? [userId, hours, reason] : [userId, reason],
  );

  const playerId = OxPlayer.getFromUserId(userId)?.source as string;

  if (playerId) {
    const banned_at = Date.now();
    const unban_at = hours ? banned_at + hours * 60 * 60 * 1000 : undefined;

    DropPlayer(playerId, OxPlayer.formatBanReason({ userId, banned_at, unban_at, reason }));
  }

  return true;
}

export async function UnbanUser(userId: number) {
  const success = await db.update('DELETE FROM banned_users WHERE userId = ?', [userId]);

  return success;
}
