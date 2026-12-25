/* Loading and leaving a character while the database fails or the player goes. Run: bun test ./.github/illenium/tests/player.test.ts */
import { beforeEach, expect, mock, test } from 'bun:test';

const g = globalThis as Record<string, any>;
const emitted: any[][] = [];
const clientEvents: any[][] = [];
const saved: any[][] = [];
const bags = new Map<number, Record<string, any>>();
const people: Record<number, { statuses?: Record<string, number>; licenses: { name: string; data: any }[] }> = {
  1: { statuses: { hunger: 80 }, licenses: [{ name: 'weapon', data: { issued: 1 } }] },
  2: { licenses: [] },
};
const list = () => [1, 2].map((charId) => ({ charId, stateId: `S${charId}`, firstName: 'A', lastName: 'B', gender: 'male' }));

let metadata: (charId: number) => Promise<any>;
let save: () => Promise<void>;
let characters: () => Promise<any[]>;

Object.assign(g, {
  exports: () => undefined,
  on: () => undefined,
  emit: (...args: any[]) => emitted.push(args),
  emitNet: (...args: any[]) => clientEvents.push(args),
  GetConvar: (_: string, value: string) => value,
  GetConvarInt: (_: string, value: number) => value,
  GetConvarBool: (_: string, value: boolean) => value,
  GetPlayerPed: () => 1,
  GetEntityCoords: () => [0, 0, 0],
  GetEntityHeading: () => 0,
  GetEntityHealth: () => 200,
  GetPedArmour: () => 0,
  DropPlayer: () => undefined,
  SetConvar: () => undefined,
  GlobalState: {},
  Player: (source: number) => {
    const values = bags.get(source) ?? {};
    bags.set(source, values);
    return { state: { get isDead() { return values.isDead; }, set: (key: string, value: any) => void (values[key] = value) } };
  },
});

mock.module('@overextended/ox_lib', () => ({ getRandomChar: () => 'A', getRandomInt: () => 1, sleep: async () => undefined }));
mock.module('@overextended/ox_lib/server', () => ({ addPrincipal: () => undefined, removePrincipal: () => undefined }));
mock.module('groups', () => ({ GetGroup: () => undefined, GetGroupsByType: () => [] }));
mock.module('groups/db', () => ({ AddCharacterGroup: 0, GetCharacterGroups: async () => [], RemoveCharacterGroup: 0, UpdateCharacterGroup: 0, SetActiveGroup: 0 }));
mock.module('accounts', () => ({ PayAccountInvoice: 0 }));
mock.module('bridge/npwd', () => ({ GeneratePhoneNumber: async () => '1' }));
mock.module('../../../server/player/death', () => ({ RevivePlayer: () => undefined }));
mock.module('../../../server/player/status', () => ({ Statuses: { hunger: { default: 0, onTick: 0 } } }));
mock.module('../../../server/player/license', () => ({ Licenses: {} }));
mock.module('../../../common', () => ({ GetGroupPermissions: () => ({}) }));
mock.module('../../../common/locales', () => ({ default: () => '' }));
mock.module('../../../server/player/db', () => ({
  AddCharacterLicense: 0,
  CreateCharacter: 0,
  DeleteCharacter: async () => true,
  GetCharacterLicenses: async (charId: number) => people[charId].licenses,
  GetCharacterMetadata: (charId: number) => metadata(charId),
  GetCharacters: () => characters(),
  IsStateIdAvailable: async () => true,
  RemoveCharacterLicense: 0,
  SaveCharacterData: async (values: any[]) => {
    await save();
    saved.push(values);
  },
  UpdateCharacterLicense: 0,
}));

const { OxPlayer } = await import('../../../server/player/class');

let source = 0;
/** A player in the character selection. */
async function join() {
  const player = new OxPlayer(++source);
  player.userId = 100 + source;
  await player.setAsJoined();
  return player;
}
const names = () => emitted.map(([name]) => name);
/** What ox_core's playerDropped handler does. */
async function drop(player: InstanceType<typeof OxPlayer>) {
  await player.logout(true, true);
  OxPlayer.remove(player.source);
}

beforeEach(() => {
  for (const player of OxPlayer.getAll(undefined, true)) OxPlayer.remove(player.source);
  for (const events of [emitted, clientEvents, saved]) events.length = 0;
  metadata = async (charId) => ({ statuses: people[charId].statuses, isDead: 0, health: 200, armour: 0 });
  save = async () => undefined;
  characters = async () => list();
});

test('the next character has neither the licences nor the statuses of the one before', async () => {
  const player = await join();
  await player.setActiveCharacter(1);
  expect([Object.keys(player.getLicenses()), player.getStatus('hunger')]).toEqual([['weapon'], 80]);
  await player.logout();
  await player.setActiveCharacter(2);
  expect([Object.keys(player.getLicenses()), player.getStatus('hunger')]).toEqual([[], 0]);
});

test('a character that could not be read can be chosen again', async () => {
  const player = await join();
  const read = metadata;
  metadata = async () => {
    throw new Error('database gone');
  };
  await expect(player.setActiveCharacter(1)).rejects.toThrow('database gone');
  expect(player.charId).toBeUndefined();
  metadata = read;
  expect((await player.setActiveCharacter(1))?.charId).toBe(1);
});

test('who leaves while their character loads saves nothing over it and is not loaded afterwards', async () => {
  const player = await join();
  const read = metadata;
  let answer = () => undefined as void;
  metadata = async (charId) => {
    await new Promise<void>((resolve) => (answer = resolve));
    return read(charId);
  };
  const loading = player.setActiveCharacter(1);
  OxPlayer.saveAll();
  await drop(player);
  answer();
  expect(await loading).toBeUndefined();
  expect([saved, names(), OxPlayer.getFromCharId(1)]).toEqual([[], [], undefined]);
});

test('two choices at once load one character', async () => {
  const player = await join();
  const both = await Promise.all([player.setActiveCharacter(1), player.setActiveCharacter(2)]);
  expect(both.map((character) => character?.charId)).toEqual([1, undefined]);
});

test('a save that fails does not keep the player out of the selection', async () => {
  const player = await join();
  await player.setActiveCharacter(1);
  clientEvents.length = 0;
  save = async () => {
    throw new Error('database gone');
  };
  await player.logout();
  expect([player.charId, clientEvents.at(-1)?.[0]]).toEqual([undefined, 'ox:startCharacterSelect']);
});

test('who drops while they log out leaves once', async () => {
  const player = await join();
  await player.setActiveCharacter(1);
  let done = () => undefined as void;
  save = () => new Promise<void>((resolve) => (done = resolve));
  const leaving = player.logout();
  await drop(player);
  done();
  await leaving;
  expect(names().filter((name) => name === 'ox:playerLogout')).toHaveLength(1);
});

test('everybody kicked at the end of the server leaves like anybody else', async () => {
  const player = await join();
  await player.setActiveCharacter(1);
  OxPlayer.saveAll('restart');
  expect(emitted).toContainEqual(['ox:playerLogout', player.source, player.userId, 1]);
});

test('a character list that could not be read is read again: the selection opens', async () => {
  let tries = 0;
  characters = async () => {
    if (++tries < 3) throw new Error('database gone');
    return list();
  };
  const player = await join().catch(() => undefined);
  expect([tries, clientEvents.at(-1)?.[0]]).toEqual([3, 'ox:startCharacterSelect']);
  expect((await player?.setActiveCharacter(1))?.charId).toBe(1);
});
