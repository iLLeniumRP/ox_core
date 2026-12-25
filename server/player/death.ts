import { DEATH_SYSTEM, DEBUG } from 'config';
import { OxPlayer } from './class';

/** Time until a dead player bleeds out and respawns at the nearest hospital (built-in death system). */
const BLEED_OUT_TIME = DEBUG ? 2000 : 15000;

const bleedOutTimers: Record<number, CitizenTimer> = {};
/** Players told to respawn at a hospital, whose next `ox:playerRevived` clears their death state. */
const bledOut = new Set<number>();

function ClearBleedOut(playerId: number) {
  clearTimeout(bleedOutTimers[playerId]);
  delete bleedOutTimers[playerId];
  bledOut.delete(playerId);
}

/** Clears a player's death state. */
export function RevivePlayer(playerId: number) {
  ClearBleedOut(playerId);
  Player(playerId).state.set('isDead', false, true);
}

onNet('ox:playerDeath', () => {
  const playerId = source;

  if (!OxPlayer.get(playerId)?.charId) return;

  Player(playerId).state.set('isDead', true, true);

  if (!DEATH_SYSTEM) return;

  ClearBleedOut(playerId);

  bleedOutTimers[playerId] = setTimeout(() => {
    delete bleedOutTimers[playerId];
    bledOut.add(playerId);
    emitNet('ox:bleedOut', playerId);
  }, BLEED_OUT_TIME);
});

// Clients report a revive after respawning at a hospital; it is only accepted once the server decided they bled out.
onNet('ox:playerRevived', () => {
  if (bledOut.has(source)) RevivePlayer(source);
});

on('ox:playerLogout', ClearBleedOut);

on('txAdmin:events:playerHealed', ({ target }: { target: number; author: string }) => {
  if (target !== -1) return RevivePlayer(target);

  const players = OxPlayer.getAll();

  for (const id in players) RevivePlayer(+id);
});
