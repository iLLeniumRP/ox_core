import { OxPlayer } from 'player';
import { netEvent } from 'utils';
import type { Dict } from 'types';

netEvent('ox:updateStatuses', (statuses: Dict<number>) => {
  for (const name in statuses) OxPlayer.setStatus(name, statuses[name]);

  if (OxPlayer.isLoaded) emit('ox:statusTick', OxPlayer.getStatuses());
});
