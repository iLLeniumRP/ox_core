import { ClassInterface } from 'classInterface';
import {
  AddCharacterLicense,
  CreateCharacter,
  DeleteCharacter,
  GetCharacterLicenses,
  GetCharacterMetadata,
  GetCharacters,
  IsStateIdAvailable,
  RemoveCharacterLicense,
  SaveCharacterData,
  UpdateCharacterLicense,
} from './db';
import { getRandomChar, getRandomInt, sleep } from '@overextended/ox_lib';
import { GetGroup, GetGroupsByType } from 'groups';
import { GeneratePhoneNumber } from 'bridge/npwd';
import { Statuses } from './status';
import { RevivePlayer } from './death';
import { addPrincipal, removePrincipal } from '@overextended/ox_lib/server';
import {
  AddCharacterGroup,
  GetCharacterGroups,
  RemoveCharacterGroup,
  UpdateCharacterGroup,
  SetActiveGroup,
} from 'groups/db';
import { PayAccountInvoice } from 'accounts';
import type { Character, Dict, NewCharacter, PlayerMetadata, OxGroup, CharacterLicense, BanDetails } from 'types';
import { GetGroupPermissions } from '../../common';
import { Licenses } from './license';
import { CHARACTER_SLOTS } from 'config';
import locales from '../../common/locales';

const MIN_DATE_OF_BIRTH = Date.UTC(1900, 0, 1);

/**
 * Validates new character data (usually sent by the client) against the characters table, returning it with trimmed
 * names, or undefined if it is invalid.
 */
function ParseNewCharacter(input: NewCharacter): NewCharacter | undefined {
  if (typeof input !== 'object' || input === null) return;

  const { firstName, lastName, gender, date } = input as Partial<Record<keyof NewCharacter, unknown>>;

  if (typeof firstName !== 'string' || typeof lastName !== 'string' || typeof gender !== 'string') return;

  const data = { firstName: firstName.trim(), lastName: lastName.trim(), gender, date: Number(date) };

  if (!data.firstName || data.firstName.length > 50 || !data.lastName || data.lastName.length > 50) return;

  if (!data.gender || data.gender.length > 10) return;

  if (!Number.isFinite(data.date) || data.date < MIN_DATE_OF_BIRTH || data.date > Date.now()) return;

  return data;
}

export class OxPlayer extends ClassInterface {
  source: number | string = 0;
  userId: number = 0;
  charId?: number;
  stateId?: string;
  username: string = '';
  identifier: string = '';
  ped: number = 0;
  #characters: Character[];
  #metadata: Dict<any>;
  #statuses: Dict<number>;
  #groups: Dict<number>;
  #licenses: Dict<CharacterLicense>;
  /** A character is being loaded: `charId` is set once everything about it is known. */
  #loading = false;
  /** The active character is being logged out. */
  #leaving = false;

  protected static members: Dict<OxPlayer> = {};
  protected static keys: Dict<Dict<OxPlayer>> = {
    userId: {},
    charId: {},
  };

  /** Get an instance of OxPlayer with the matching playerId. */
  static get(id: string | number) {
    return this.members[id];
  }

  /** Get an instance of OxPlayer with the matching userId. */
  static getFromUserId(id: number) {
    return this.keys.userId[id];
  }

  /** Get an instance of OxPlayer with the matching charId. */
  static getFromCharId(id: number) {
    return this.keys.charId[id];
  }

  static formatBanReason(ban: BanDetails) {
    const unbanTime = ban.unban_at ? new Date(ban.unban_at) : null;
    let timeRemainingMessage;

    if (unbanTime) {
      const timeRemaining = +unbanTime - Date.now();
      const hours = Math.floor(timeRemaining / (1000 * 60 * 60));
      const minutes = Math.floor((timeRemaining % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((timeRemaining % (1000 * 60)) / 1000);

      timeRemainingMessage = locales('ban_expires_in', hours, minutes, seconds);
    } else timeRemainingMessage = locales('ban_indefinite');

    return locales('ban_notice', new Date(ban.banned_at).toLocaleString(), ban.reason, timeRemainingMessage);
  }

  /** Compares player fields and metadata to a filter, returning the player if all values match. */
  private filter(criteria: Dict<any>) {
    const { groups, ...filter } = criteria;

    if (groups && !this.getGroup(groups)) return;

    for (const key in filter) {
      const value = filter[key];

      if (this[key as keyof OxPlayer] !== value && this.#metadata[key] !== value) return;
    }

    return this;
  }

  /** Get an instance of OxPlayer with that matches the filter. */
  static getFromFilter(filter: Dict<any>) {
    for (const id in this.members) {
      const player = this.members[id].filter(filter);
      if (player) return player;
    }
  }

  /** Gets all instances of OxPlayer, optionally comparing against a filter. */
  static getAll(filter?: Dict<any>, asArray?: false): Dict<OxPlayer>;
  static getAll(filter?: Dict<any>, asArray?: true): OxPlayer[];
  static getAll(filter?: Dict<any>, asArray = false): Dict<OxPlayer> | OxPlayer[] {
    if (!filter) return asArray ? Object.values(this.members) : this.members;

    const obj: Dict<OxPlayer> = {};

    for (const id in this.members) {
      const player = this.members[id].filter(filter);
      if (player) obj[id] = player;
    }

    return asArray ? Object.values(obj) : obj;
  }

  /** Saves all players to the database, and optionally kicks them from the server. */
  static saveAll(kickWithReason?: string) {
    const parameters = [];

    for (const id in this.members) {
      const player = this.members[id];

      if (player.charId) {
        parameters.push(player.#getSaveData());
      }

      if (kickWithReason) {
        if (player.charId) emit('ox:playerLogout', player.source, player.userId, player.charId);

        delete player.charId;
        DropPlayer(player.source as string, kickWithReason);
      }
    }

    DEV: console.info(`Saving ${parameters.length} players to the database.`);

    if (parameters.length > 0) {
      SaveCharacterData(parameters, true);
      emit('ox:savedPlayers', parameters.length);
    }
  }

  /** Applies status ticks to all players with an active character. */
  static tickStatuses() {
    for (const id in this.members) {
      const player = this.members[id];

      if (player.charId) player.#tickStatuses();
    }
  }

  constructor(source: number) {
    super();
    this.source = source;
    this.#characters = [];
    this.#metadata = {};
    this.#statuses = {};
    this.#groups = {};
    this.#licenses = {};
  }

  /** Triggers an event on the player's client. */
  emit(eventName: string, ...args: any[]) {
    emitNet(eventName, this.source, ...args);
  }

  /** Stores a value in the active character's metadata. */
  set<K extends string>(
    key: K | keyof PlayerMetadata,
    value: K extends keyof PlayerMetadata ? PlayerMetadata[K] : any,
    replicated?: boolean,
  ): void;
  set(key: string, value: any, replicated?: boolean) {
    this.#metadata[key] = value;

    if (replicated) this.emit('ox:setPlayerData', key, value);
  }

  /** Gets a value stored in active character's metadata. */
  get<K extends string>(key: K | keyof PlayerMetadata): K extends keyof PlayerMetadata ? PlayerMetadata[K] : any {
    return this.#metadata[key];
  }

  async payInvoice(invoiceId: number) {
    if (!this.charId) return;
    return await PayAccountInvoice(invoiceId, this.charId);
  }

  setActiveGroup(groupName?: string, temp?: boolean) {
    if (!this.charId || (groupName && !(groupName in this.#groups))) return false;

    const currentActiveGroup = this.get('activeGroup');

    if (currentActiveGroup) {
      GlobalState[`${currentActiveGroup}:activeCount`] -= 1;

      const group = GetGroup(currentActiveGroup);
      group.activePlayers.delete(+this.source);
    }

    if (groupName) {
      GlobalState[`${groupName}:activeCount`] += 1;

      const group = GetGroup(groupName);
      group.activePlayers.add(+this.source);
    }

    SetActiveGroup(this.charId, temp ? undefined : groupName);
    this.set('activeGroup', groupName, true);
    emit('ox:setActiveGroup', this.source, groupName, currentActiveGroup);

    return true;
  }

  /** Sets the active character's grade in a group. If the grade is 0 they will be removed from the group. */
  async setGroup(groupName: string, grade = 0, force = false) {
    if (!this.charId) return false;

    const group = GetGroup(groupName);

    if (!group) return console.warn(`Failed to set OxPlayer<${this.userId}> ${groupName}:${grade} (invalid group)`);

    const currentGrade = this.#groups[groupName];

    if (currentGrade === grade) return;

    if (!grade) {
      if (!currentGrade) return;
      if (!force && !(await RemoveCharacterGroup(this.charId, group.name))) return;

      this.#removeGroup(group, currentGrade, true);

      if (this.get('activeGroup') === groupName) this.set('activeGroup', undefined, true);
    } else {
      if (!group.grades[grade] && grade > 0)
        return console.warn(`Failed to set OxPlayer<${this.userId}> ${group.name}:${grade} (invalid grade)`);

      if (currentGrade) {
        if (!(await UpdateCharacterGroup(this.charId, group.name, grade))) return;

        this.#removeGroup(group, currentGrade, false);
        this.#addGroup(group, grade);
      } else {
        const relatedGroups = group.type && GetGroupsByType(group.type);

        if (
          relatedGroups &&
          relatedGroups.some((name) => {
            return name in this.#groups;
          })
        )
          return console.warn(
            `Failed to set OxPlayer<${this.userId}> ${group.name}:${grade} (already has group of type '${group.type}')`,
          );

        if (!(await AddCharacterGroup(this.charId, group.name, grade))) return;

        this.#addGroup(group, grade);
      }
    }

    emit('ox:setGroup', this.source, group.name, grade ? grade : null);
    this.emit('ox:setGroup', group.name, grade ? grade : null);

    return true;
  }

  /** Returns the current grade of a given group name, or the first matched name and grade in the filter. */
  getGroup(filter: string): number;
  getGroup(filter: string[] | Record<string, number>): [string, number] | [];
  getGroup(filter: string | string[] | Record<string, number>) {
    if (typeof filter === 'string') {
      return this.#groups[filter];
    }

    if (Array.isArray(filter)) {
      for (const name of filter) {
        const grade = this.#groups[name];
        if (grade) return [name, grade];
      }
    } else if (typeof filter === 'object') {
      for (const [name, requiredGrade] of Object.entries(filter)) {
        const grade = this.#groups[name];
        if (grade && (requiredGrade as number) <= grade) {
          return [name, grade];
        }
      }
    }
  }

  getGroupByType(type: string) {
    return this.getGroup(GetGroupsByType(type));
  }

  getGroups() {
    return this.#groups;
  }

  hasPermission(permission: string): boolean {
    const matchResult = permission.match(/^group\.([^.]+)\.(.*)/);
    const groupName = matchResult?.[1];
    permission = matchResult?.[2] ?? permission;

    if (groupName) {
      const grade = this.#groups[groupName];

      if (!grade) return false;

      const permissions = GetGroupPermissions(groupName);

      for (let g = grade; g > 0; g--) {
        const value = permissions[g] && permissions[g][permission];

        if (value !== undefined) return value;
      }
    }

    return false;
  }

  /** Clears the active character's death state. With the built-in death system the player gets up where they are. */
  revive() {
    if (!this.charId) return false;

    RevivePlayer(+this.source);

    return true;
  }

  /** Sets the value of a status. */
  setStatus(statusName: string, value = Statuses[statusName].default) {
    if (Statuses[statusName] === undefined) return;

    const newValue = value < 0 ? 0 : value > 100 ? 100 : Number.parseFloat(value.toPrecision(8));
    this.#statuses[statusName] = newValue;

    this.emit('ox:setPlayerStatus', statusName, newValue, true);

    return true;
  }

  /** Returns the current value of a status. */
  getStatus(statusName: string) {
    return this.#statuses[statusName];
  }

  /** Returns an object containing all status names and their values. */
  getStatuses() {
    return this.#statuses;
  }

  /** Increases the status's value by the given amount. */
  addStatus(statusName: string, value: number) {
    if (this.#statuses[statusName] === undefined) return;

    let newValue = this.#statuses[statusName] + value;
    newValue = newValue < 0 ? 0 : newValue > 100 ? 100 : Number.parseFloat(newValue.toPrecision(8));

    this.#statuses[statusName] = newValue;
    this.emit('ox:setPlayerStatus', statusName, newValue);

    return true;
  }

  /** Reduces the status's value by the given amount. */
  removeStatus(statusName: string, value: number) {
    if (this.#statuses[statusName] === undefined) return;

    let newValue = this.#statuses[statusName] - value;
    newValue = newValue < 0 ? 0 : newValue > 100 ? 100 : Number.parseFloat(newValue.toPrecision(8));

    this.#statuses[statusName] = newValue;
    this.emit('ox:setPlayerStatus', statusName, newValue);

    return true;
  }

  /** Applies each status's onTick to the active character and sends the new values to the client. */
  #tickStatuses() {
    for (const statusName in Statuses) {
      const onTick = Statuses[statusName].onTick;
      const value = this.#statuses[statusName];

      if (!onTick || value === undefined) continue;

      const newValue = value + onTick;
      this.#statuses[statusName] = newValue < 0 ? 0 : newValue > 100 ? 100 : Number.parseFloat(newValue.toPrecision(8));
    }

    this.emit('ox:updateStatuses', this.#statuses);
  }

  getLicense(licenseName: string) {
    return this.#licenses[licenseName];
  }

  getLicenses() {
    return this.#licenses;
  }

  async addLicense(licenseName: string) {
    if (!this.charId || this.#licenses[licenseName] || !Licenses[licenseName]) return false;

    const license = {
      issued: Date.now(),
    };

    if (!(await AddCharacterLicense(this.charId, licenseName, license))) return false;

    this.#licenses[licenseName] = license;

    emit('ox:licenseAdded', this.source, licenseName);
    this.emit('ox:licenseAdded', licenseName);

    return true;
  }

  async removeLicense(licenseName: string) {
    if (!this.charId || !(await RemoveCharacterLicense(this.charId, licenseName))) return false;

    delete this.#licenses[licenseName];

    emit('ox:licenseRemoved', this.source, licenseName);
    this.emit('ox:licenseRemoved', licenseName);

    return true;
  }

  async updateLicense(licenseName: string, key: string, value: any) {
    if (!this.charId) return false;

    const license = this.#licenses[licenseName];

    if (!license || key === 'issued') return false;

    if (!(await UpdateCharacterLicense(this.charId, licenseName, key, value))) return false;

    value == null ? delete license[key] : (license[key] = value);

    return true;
  }

  /** Returns an array of values to be saved in the database. */
  #getSaveData() {
    return [
      ...GetEntityCoords(this.ped),
      GetEntityHeading(this.ped),
      Player(this.source).state.isDead || false,
      GetEntityHealth(this.ped),
      GetPedArmour(this.ped),
      JSON.stringify(this.#statuses || {}),
      this.charId,
    ];
  }

  /** Adds the active character to the group and sets permissions. */
  #addGroup(group: string | OxGroup, grade: number) {
    const groupName = typeof group === 'string' ? group : group.name;
    group = GetGroup(groupName);

    if (!group) return console.warn(`Failed to add group '${groupName}' to OxPlayer<${this.userId}> (invalid group)`);

    addPrincipal(this.source as string, `${group.principal}:${grade}`);
    DEV: console.info(`Added OxPlayer<${this.userId}> to group '${group.name}' as grade ${grade}.`);

    this.#groups[group.name] = grade;
    GlobalState[`${group.name}:count`] += 1;
  }

  /** Removes the active character from the group and sets permissions. */
  #removeGroup(group: string | OxGroup, grade: number, canRemoveActiveCount = false) {
    const groupName = typeof group === 'string' ? group : group.name;
    group = GetGroup(groupName);

    if (!group)
      return console.warn(`Failed to remove group '${groupName}' from OxPlayer<${this.userId}> (invalid group)`);

    removePrincipal(this.source as string, `${group.principal}:${grade}`);
    DEV: console.info(`Removed OxPlayer<${this.userId}> from group '${group.name}'.`);

    delete this.#groups[group.name];
    GlobalState[`${group.name}:count`] -= 1;

    if (canRemoveActiveCount && group.name === this.get('activeGroup')) {
      GlobalState[`${group.name}:activeCount`] -= 1;
      group.activePlayers.delete(+this.source);
    }
  }

  /** Saves the active character to the database. */
  save() {
    if (this.charId) return SaveCharacterData(this.#getSaveData());
  }

  /** Adds the player to the player registry and starts character selection. */
  async setAsJoined() {
    if (!OxPlayer.getFromUserId(this.userId)) {
      OxPlayer.add(this.source, this);
      Player(this.source).state.set('userId', this.userId, true);
    }

    DEV: console.info(`Starting character selection for OxPlayer<${this.userId}>`);

    this.emit('ox:startCharacterSelect', this.userId, await this.#getCharacters());
  }

  /**
   * Returns an array of all characters owned by the player, excluding soft-deleted characters. Without it there is no
   * character selection, so it is read again until the database answers or the player left.
   */
  async #getCharacters() {
    while (true) {
      try {
        this.#characters = await GetCharacters(this.userId);
        return this.#characters;
      } catch (e) {
        if (OxPlayer.get(this.source) !== this) return [];

        console.error(`Failed to read the characters of OxPlayer<${this.userId}>, trying again: ${e}`);
        await sleep(2000);
      }
    }
  }

  /**
   * Clears data for the active character. If the player is still connected then transition them to character selection.
   * @param dropped If the player has been dropped from the server.
   * @param save If character data should be saved to the database (defaults to true).
   */
  async logout(save = true, dropped = false) {
    if (!this.charId || this.#leaving) return;

    this.#leaving = true;

    for (const name in this.#groups) this.#removeGroup(name, this.#groups[name], true);

    emit('ox:playerLogout', this.source, this.userId, this.charId);

    try {
      if (save) await this.save();
    } catch (e) {
      // The character is gone for every resource by now: staying here would leave the player without any.
      console.error(`Failed to save character ${this.charId} of OxPlayer<${this.userId}>: ${e}`);
    }

    this.#metadata = {};
    this.#statuses = {};
    this.#licenses = {};
    this.#leaving = false;

    // Also when they dropped while the character was saved.
    if (dropped || OxPlayer.get(this.source) !== this) return;

    delete OxPlayer.keys.charId[this.charId];
    delete this.charId;

    this.emit('ox:startCharacterSelect', this.userId, await this.#getCharacters());
  }

  /** Creates a stateId for a newly created character. */
  async #generateStateId() {
    const arr = [];

    while (true) {
      for (let i = 0; i < 2; i++) arr[i] = getRandomChar();
      for (let i = 2; i < 6; i++) arr[i] = getRandomInt();

      const stateId = arr.join('');

      if (await IsStateIdAvailable(stateId)) return stateId;
    }
  }

  /** Registers a new character for the player. */
  async createCharacter(input: NewCharacter) {
    if (this.charId || this.#characters.length >= CHARACTER_SLOTS) return;

    const data = ParseNewCharacter(input);

    if (!data) return console.warn(`Failed to create character for OxPlayer<${this.userId}> (invalid character data)`);

    const stateId = await this.#generateStateId();
    const phoneNumber = await GeneratePhoneNumber();

    const character: Character = {
      firstName: data.firstName,
      lastName: data.lastName,
      stateId: stateId,
      charId: await CreateCharacter(
        this.userId,
        stateId,
        data.firstName,
        data.lastName,
        data.gender,
        data.date,
        phoneNumber,
      ),
      isNew: true,
      gender: data.gender,
    };

    this.#characters.push(character);
    emit('ox:createdCharacter', this.source, this.userId, character.charId);

    return this.#characters.length - 1;
  }

  /** Returns the current index for a character with the given charId. */
  #getCharacterSlotFromId(charId: number) {
    if (this.charId) return -1;

    return this.#characters.findIndex((character) => {
      return character.charId === charId;
    });
  }

  /** Loads and sets the player's active character. */
  async setActiveCharacter(data: number | NewCharacter) {
    if (this.charId || this.#loading) return;

    this.#loading = true;

    try {
      return await this.#loadCharacter(data);
    } finally {
      this.#loading = false;
    }
  }

  async #loadCharacter(data: number | NewCharacter) {
    const characterSlot =
      typeof data === 'object' ? await this.createCharacter(data) : this.#getCharacterSlotFromId(data);

    if (characterSlot == null || characterSlot < 0) return;

    const character = this.#characters[characterSlot];

    const metadata = await GetCharacterMetadata(character.charId);

    if (!metadata) return;

    const statuses = metadata.statuses || {};
    const { isDead, gender, dateOfBirth, phoneNumber, health, armour } = metadata;
    const groups = await GetCharacterGroups(character.charId);
    const licenses = await GetCharacterLicenses(character.charId);
    const activeGroup = groups.find((group) => group.isActive)?.name;

    // They left while it was read.
    if (OxPlayer.get(this.source) !== this) return;

    this.#characters.length = 0;
    this.charId = character.charId;
    this.stateId = character.stateId;
    this.ped = GetPlayerPed(this.source as string);

    character.health = isDead ? 0 : health;
    character.armour = armour;

    groups.forEach(({ name, grade }) => this.#addGroup(name, grade));
    licenses.forEach(({ name, data }) => (this.#licenses[name] = data));

    for (const name in Statuses) this.setStatus(name, statuses[name]);

    this.emit('ox:setActiveCharacter', character, this.#groups);

    // Values stored in metadata and synced to client.
    this.set('name', `${character.firstName} ${character.lastName}`, true);
    this.set('firstName', character.firstName, true);
    this.set('lastName', character.lastName, true);
    this.set('gender', gender, true);
    this.set('dateOfBirth', dateOfBirth, true);
    this.set('phoneNumber', phoneNumber, true);
    this.set('activeGroup', activeGroup, true);

    if (activeGroup) {
      GlobalState[`${activeGroup}:activeCount`] += 1;

      const group = GetGroup(activeGroup);
      group.activePlayers.add(+this.source);
    }

    DEV: console.info(`Restored OxPlayer<${this.userId}> previous active group: ${activeGroup}`);

    OxPlayer.keys.charId[character.charId] = this;

    /**
     * @todo Player metadata can ideally be handled with statebags, but requires security features.
     * Rejection of client-set values is a must-have.
     * "Private" states only visible to the owner would be :chefskiss:
     * https://github.com/citizenfx/fivem/pull/2257 - state bag filters
     * https://github.com/citizenfx/fivem/pull/2257 - state bag write policies
     */
    const state = Player(this.source).state;
    state.set('isDead', isDead === 1, true);

    DEV: console.info(`OxPlayer<${this.userId}> loaded character ${this.get('name')} (${this.charId})`);

    emit('ox:playerLoaded', this.source, this.userId, character.charId);

    return character;
  }

  /** Deletes a character with the given charId if it's owned by the player. */
  async deleteCharacter(charId: number) {
    const isActive = this.charId === charId;

    if ((this.charId && !isActive) || this.#loading) return;

    const characterSlot = isActive ? 0 : this.#getCharacterSlotFromId(charId);

    if (characterSlot === -1) return;

    if (await DeleteCharacter(charId)) {
      if (isActive) this.logout(false);
      else this.#characters.splice(characterSlot, 1);

      emit('ox:deletedCharacter', this.source, this.userId, charId);

      DEV: console.info(`Deleted character ${charId} for OxPlayer<${this.userId}>`);
      return true;
    }
  }
}

OxPlayer.init();

exports('SaveAllPlayers', (arg: any) => OxPlayer.saveAll(arg));
exports('GetPlayerFromUserId', (arg: any) => OxPlayer.getFromUserId(arg));
exports('GetPlayerFromCharId', (arg: any) => OxPlayer.getFromCharId(arg));
exports('GetPlayerFromFilter', (arg: any) => OxPlayer.getFromFilter(arg));
exports('GetPlayers', (arg: any) => OxPlayer.getAll(arg, true));
