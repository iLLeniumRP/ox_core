import './loading';
import './events';
import './commands';
import { OxPlayer } from './class';
import { BanUser, GetCharIdFromStateId, IsUserBanned, UnbanUser } from './db';

/**
 * Saves everyone once a minute, in one batch: what a crash of the server can cost.
 * Leaving, and a crash of the player's own game, save at once (playerDropped).
 */
setInterval(() => OxPlayer.saveAll(), 60000);

exports('GetCharIdFromStateId', GetCharIdFromStateId);
exports('BanUser', BanUser);
exports('IsUserBanned', IsUserBanned);
exports('UnbanUser', UnbanUser);
