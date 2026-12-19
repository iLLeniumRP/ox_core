# fix(death): respawn at the nearest hospital

Branch: `iLLeniumRP/ox_core:fix/nearest-hospital`. Based on upstream `main` at `72bc1e1`; rebased automatically by the fork's sync job.

## Problem
The nearest-hospital `reduce` in `client/death.ts:37-46` has no initial value, so the first hospital's distance is never measured. The tracked distance also starts at 1000 instead of infinity. As a result:
- any other hospital within 1000 units beats the first hospital, even when it is closer;
- when no hospital is within 1000 units, the result is the first hospital rather than the closest.

## Change
Seed the reduce with `hospitals[0]` and start the distance at infinity.

## Testing
Same reduce logic, run against `common/data/hospitals.json`:

| Death position | Before | After |
| --- | --- | --- |
| At hospital 0 (340.5, -1396.8) | hospital 2, 814 m away | hospital 0 |
| (3500, 6500) | hospital 0, 8505 m away | hospital 3, 3280 m away |
