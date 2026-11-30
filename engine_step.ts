// engine_step.ts
// Runs before main.py (it is listed first in pxt.json).
// The perf-game build has no sprites, so the physics engine has nothing to do and this changes nothing today.
// It is here so that any sprite added later (a boss HP bar, items, ...) gets the proven max step of 16 px
// instead of the default 4 (benchmark v3: 229 ms -> 47 ms in the crowded case). Must run before any sprite exists.
game.currentScene().physicsEngine = new ArcadePhysicsEngine(500, 2, 16)
