# How the game works (branch `perf-game`)

This explains the code in `main.py`: what happens in one frame, how the stage, enemies, items and boss work, and how to change them.
Read it next to `main.py`. You should be able to explain any part of the game to someone else after reading the matching section.

**What the game is right now:** three stages.
Title screen (left/right picks the start stage) → per stage about 70 s of fairy waves → a boss with normal attacks and spell cards → stage clear → A → next stage.
Score, lives, bombs and power carry over. After stage 3: "All Clear!" → back to the title.

| Stage | Name | Background | Boss | Phases |
|---|---|---|---|---|
| 1 | The Old Gate | tan `#AF9E88` (6) | Kagiko Tozashi, *Lock of the Old Gate* (a lock tsukumogami) | 4 (spells `Key Sign "Iron Bars"`, `Rust Sign "Lockdown"`) |
| 2 | Lantern Bridge | skin `#EDC1B9` (13) | Akari Hibana, *Night Bridge Lantern* (a paper-lantern youkai) | 4 (spells `Lamp Sign "Embers"`, `Wick Sign "Candles"`) |
| 3 | Observatory | ice blue `#B0C9F0` (9) | Kanade Hoshiyomi, *Reader of the Stars* | 5 (spells `Star Sign "Comets"`, `Sky Sign "Starfall"`, `"Last Observation"`) |

All three are original characters. Each boss fight starts with a short dialogue (A = next box), then her name and title,
then the phases. Touhou-style boss screen: name + one star per phase left next to the HP bar, the spell name in a strip,
a turning magic circle around her, rings behind spell cards, and an "ENEMY" marker at the bottom edge under her.

Power items raise your shot tier. Point items give score. You can graze, bomb and continue. The high score is saved on the device.
All the art except the player, the shots, the lasers, the HUD and the items you already had is **placeholder** (section 10 lists it), so redraw anything you like.

Contents:
1. [Where is draw called? (how one frame runs)](#1-where-is-draw-called-how-one-frame-runs)
2. [Map of main.py](#2-map-of-mainpy)
3. [The one idea: numbers in lists instead of sprites](#3-the-one-idea-numbers-in-lists-instead-of-sprites)
4. [Units: FP, ms, angles](#4-units-fp-ms-angles)
5. [Game states: title, playing, game over, clear](#5-game-states-title-playing-game-over-clear)
6. [What update() does each frame, and why in that order](#6-what-update-does-each-frame-and-why-in-that-order)
7. [The stage: script, routes, enemies](#7-the-stage-script-routes-enemies)
   - [7b. Stages: how the game moves between them, and how to add one](#7b-stages-how-the-game-moves-between-them-and-how-to-add-one)
8. [Bullets and patterns](#8-bullets-and-patterns)
9. [Player, power, items, bombs](#9-player-power-items-bombs)
10. [The boss](#10-the-boss)
11. [Art: which images, and how to replace them](#11-art-which-images-and-how-to-replace-them)
12. [How to change things (recipes)](#12-how-to-change-things-recipes)
13. [Staying fast](#13-staying-fast)
14. [Gotchas](#14-gotchas)

---

## 1. Where is draw called? (how one frame runs)

**You never call it. The engine does.** These are the last three lines of `main.py`:

```python
scene.set_background_color(6)
scene.create_renderable(0, drawAll)   # "engine: every frame while drawing, call drawAll"
game.on_update(onUpdate)              # "engine: every frame before drawing, call onUpdate"
```

Both lines *register* a function. They don't run it. They hand it to the engine, and from then on the engine calls it once per frame, forever.

```
 one frame (about every 26 ms on the Calliope)
 ┌───────────────────────────────────────────────────────────────────────────┐
 │ 1. read the buttons                                                       │
 │ 2. physics: move sprites, check overlaps   <- we have no sprites: nothing │
 │ 3. on_update handlers                      -> onUpdate() -> G.update()    │
 │ 4. render:                                                                │
 │      a. fill the screen with the background colour (6 = tan)              │
 │      b. draw every sprite AND every renderable, sorted by z               │
 │           our only one: the renderable  -> drawAll(screen, camera)        │
 │                                          -> G.draw(target, camera)        │
 │ 5. send the finished picture to the LCD                                   │
 └───────────────────────────────────────────────────────────────────────────┘
```

In every frame, **`update()` changes the numbers first, then `draw()` paints those numbers.** Neither one calls the other.

**What is a renderable?** In the engine it's an invisible "sprite" with no image of its own. When the engine reaches it in the z order,
it calls your function and passes it:
- `target`: the screen image (160x120). Anything drawn on it shows up this frame.
- `camera`: used only for screen shake (`camera.draw_offset_x/y`).

The screen is wiped and redrawn from scratch every frame, so `draw()` paints **everything** every time.

**Why the tiny `onUpdate` / `drawAll` functions at the bottom?** The engine wants plain functions with exact parameters.
Methods that use `self` inside engine callbacks crashed before ("reading 'iface'", NOTES.md section 2), so the plain functions just forward
to the one global game object `G`.

---

## 2. Map of main.py

The file goes from settings at the top, through the game logic, to drawing at the bottom. Line numbers drift; the names don't.

| Where | What |
|---|---|
| **top: constants** | Every tuning number: player speed, tiers, bullet types (`BT_*`), enemy kinds (`KIND_*`), items (`IT_*`), `ROUTES`, the stage scripts (`STAGE1`-`STAGE3`) and per-stage lists (`STAGE_*`), bosses (`BOSS_NAMES`, `BOSS_PHASE_*`), pool sizes. **Change gameplay here first.** |
| `Game.__init__` | Creates every list (the "pools"), the sine table, the expanded stage script, loads every image once, builds the HUD base and the title image once. |
| `buildTitle`, `titleInput` | Title screen and the start-stage choice. |
| `addSpawn` | Used by `loadStage`: turns a stage's groups into one sorted list of single spawns. |
| `update` | The frame's game logic. Calls everything below in a fixed order (section 6). |
| `aTapped`, `startGame`, `nextStage`, `loadStage`, `setBanner`, `saveHighScore`, `stageClear`, `stageScript` | Game flow (sections 5, 7). |
| `movePlayer`, `shoot`, `setPower`, `bombInput`, `bombDamage`, `playerHit`, `invulnerable` | Player (section 9). |
| `moveShots`, `laserDamage` | Player shots and lasers hitting enemies and the boss. |
| `fire`, `aimAt`, `ring`, `fan` | Bullet pattern building blocks (section 8). |
| `spawnEnemy`, `routeX`, `startLeg`, `arrive`, `enemyFire`, `moveEnemies`, `killEnemy`, `removeEnemy` | Enemies (section 7). |
| `startBoss`, `bossMoveTo`, `updateBoss`, `startPhase`, `endPhase`, `bossPattern`, `patternWarden`, `patternLamp`, `patternStar` | The boss (section 10). |
| `addBullet`, `clearBullets`, `moveBullets` | Enemy bullets: moving, leaving the screen, grazing and hitting the player. |
| `addItem`, `dropItem`, `collectItem`, `moveItems` | Items (section 9). |
| `startGameOver`, `gameOverInput`, `buildGameOver` | Game over / continue. |
| `buildHud`, `perfCount` | HUD image and the ms numbers. |
| `draw`, `drawStage`, `drawStageText` | Paints everything, back to front. |
| bottom: `G = Game()`, `onUpdate`, `drawAll`, the 3 registration lines | Wiring (section 1). |

---

## 3. The one idea: numbers in lists instead of sprites

A sprite is a big object: the engine moves it, sorts it, checks overlaps for it, and draws it, every frame. On the Calliope that's ~1 ms per sprite
once the frame is busy. An enemy bullet here is **six numbers** in six lists, ~0.07 ms. That gap is why this game runs at the device's floor
(measured ~26 ms average, ~30 ms worst, before the stage and boss were added; re-measure, see section 13).

### Pools (parallel lists)

Each kind of object has a set of lists of the same length, plus a count. Object number `i` is "column" `i` across all the lists:

```
            i = 0     1     2     3   ...  159      self.bn = 3  (bullets alive)
 self.bx    [ 960, 1100,  400,    0, ...]           x  (1/16 px)
 self.by    [ 320,  800, 1500,    0, ...]           y
 self.bvx   [   0, -200,  310,    0, ...]           x velocity
 self.bvy   [ 480,  440,  -90,    0, ...]           y velocity
 self.btype [   0,    1,    1,    0, ...]           look + hit size (BT_BALL, BT_PELLET, BT_ORB, ...)
 self.bgr   [   0,    1,    0,    0, ...]           grazed yet?
              \______ alive ______/  \_ unused _/
```

Rules that make it work:
- **Live objects are always at 0 .. count-1.** Loops run `while i < n`. Slots after that are junk and are ignored.
- **Adding** writes into slot `count`, then `count += 1` (see `addBullet`). If the pool is full, the new object is skipped.
- **Removing** object `i` copies the *last* live object into slot `i` and does `count -= 1` (swap-remove). Nothing gets shifted.
  Inside a loop, after a removal you **don't** do `i += 1`: slot `i` now holds a different object that hasn't been handled yet.
- The lists are created once in `__init__` at full size and never grow during play, so no garbage is made.

| Pool | Count | Lists | Size |
|---|---|---|---|
| enemy bullets | `bn` | `bx by bvx bvy btype bgr` | 160 |
| player shots | `sn` | `sx sy svx svy sdmg` | 48 |
| items | `itn` | `ix iy ivy itype ihome` | 120 |
| enemies | `en` | `ex ey evx evy ehp ekind eroute eoff emir epoint estate etime enext` | 16 |

The boss is **not** a pool: there's only ever one, so it's plain fields (`bossX`, `bossHp` ...).

**Why the loops copy lists into local variables first:** `bx = self.bx` doesn't copy the list. It's only a shorter name for the same list,
so the loop doesn't look up `self.` thousands of times. `n = self.bn` *is* a copy of the number, so the loop writes it back at the end (`self.bn = n`).

---

## 4. Units: FP, ms, angles

| Thing | Unit | Example |
|---|---|---|
| positions (`px`, `bx`, `ex`, `bossX` ...) | 1/16 pixel (`FP = 16`) | x = 60 px is stored as `60 * FP` = 960 |
| velocities (`bvx`, `evx` ...) | 1/16 pixel per **second** | 30 px/s is `30 * FP` = 480 |
| times (`now`, `etime`, `lastHit`, `phaseEnd` ...) | milliseconds of the **game clock** | |
| `dt` | ms since last frame, max 100 | |
| angles (patterns) | whole degrees: **0 = down, 90 = right, 180 = up, 270 = left** | `aimAt` gives the angle to the player |
| tables in the constants (`ROUTES`, speeds in patterns) | plain pixels and px/s | the code multiplies by `FP` |

Moving is always `x = x + vx * dt // 1000`. Converting to screen pixels (only in `draw`) is `x // FP`.

Why 1/16 px: a slow bullet (30 px/s) moves less than one pixel per frame. With whole pixels it would round to 0 and never move.

**The game clock (`self.now`)** goes up by `dt` each frame, never more than 100 ms per frame, and not at all on the title,
game over and clear screens. **Every** gameplay timer uses it (spawns, firing, route waits, i-frames, bombs, boss phases, banners).
The stage time is `now - stageStart`. If the game ever slows down, the clock slows with it, so the stage plays the same.

**Sine table:** `self.sinT[a]` is `sin(a degrees) * 1024`, worked out once at start for a = 0..359. `cos(a)` is `sinT[(a + 90) % 360]`.
So firing a bullet at an angle is two list reads and integer maths (see `fire`), no float maths per bullet.

---

## 5. Game states: title, playing, game over, clear

One number, `self.state`, says which screen is active. Game over is a flag inside "playing", because the stage stays frozen behind it.

```
           A                      boss's last phase ends               last stage
 ST_TITLE ───► ST_PLAY ──────────────────────────────► ST_CLEAR ──A──► game.reset() ─► ST_TITLE
                 ▲                                         │ not the last stage
                 └───────────── A: nextStage() ◄───────────┘
                 │  ▲
     lives = 0   │  │ "Yes" (continues left)
                 ▼  │
           gameOverActive ── "No" / no continues ──► game.reset()
```

- `update` and `draw` both start with "which state am I in?" and only run that state's code.
- **Title:** one image (`titleImg`, includes the saved high score), rebuilt by `buildTitle` only when left/right changes the start stage (`titleInput`).
  Starting at stage 2 or 3 is **practice**: you get `STAGE_PRACTICE_POWER` power instead of 0. `aTapped()` = true only on the frame A goes *down*,
  so holding A doesn't skip screens.
- **Back to the title** is `game.reset()`: it restarts the whole program, which is the simplest clean reset. The high score survives because it's in `settings`.
- **High score** is written (`saveHighScore`) at stage clear and when you choose "No" at game over. Never every frame: it writes to flash.
- **Banners** (`setBanner(line1, line2, ms)`): the dark strip in the middle of the stage ("Stage 1", the boss name and title, "Spell Card Attack!!" + its name, "Spell Card Bonus!").
  `drawStageText` shows it while `now < bannerUntil`.

---

## 6. What update() does each frame, and why in that order

```
update()
  dt = time since last frame (max 100)
  title?     -> wait for A
  clear?     -> wait for A (after 1.5 s)
  game over? -> only the continue menu (the stage is frozen)
  playing:
    now += dt
    movePlayer      first, so everything below uses this frame's player position
    bombInput       before bullets move, so a bomb clears them this frame
    shoot           new shots...
    moveShots       ...move and hit enemies / the boss (HP goes down)
    laserDamage     lasers hit enemies / the boss
    bombDamage      a running bomb hurts everything on screen
    stageScript     spawn enemies whose time has come; start the boss
    moveEnemies     dead enemies are removed HERE (after all damage this frame) and drop items;
                    the others follow their route and fire
    updateBoss      boss moves, fires, changes phase
    moveBullets     move, leave the screen, graze / hit the player
    moveItems       fall or fly to the player, get collected
    lives <= 0?  -> startGameOver
  rebuild the HUD if something changed (max 10x per second)
  perf numbers
```

Then the engine calls `draw()`, which paints in this order (later = on top):
lasers + orbs → shots → items → enemies → boss → bomb beam → player → enemy bullets → focus hitbox dot → boss bar / timer / spell name → banner → clear box → HUD.
Enemy bullets are drawn near the end on purpose: they must never hide behind anything.

**When you add something, decide where it goes in this list.** Ask: what must already have happened this frame?
Example: things that fire at the player run after `movePlayer` and before `moveBullets`.

---

## 7. The stage: script, routes, enemies

### The script (`STAGE1`, `STAGE2`, `STAGE3`)

Each stage is a list of enemy groups at the top of the file. One line:

```python
# [start ms, kind,    route, mirror, x offset, how many, ms between, x added each]
  [1500,     K_SMALL, 0,     0,      20,       5,        350,        15],
```
= "1.5 s into the stage, 5 small fairies fly route 0, one every 350 ms, the first at x offset 20 px, each one 15 px further right."

When a stage starts, `loadStage` expands every group into single spawns and sorts them by time (`addSpawn`).
Each frame `stageScript` spawns everything whose time has come (`nextSpawn` is the index of the next one).
When the stage time passes `STAGE_BOSS_AT[stage]` (68 / 70 / 72 s) **and** no enemy is left, the boss starts.

### Routes (`ROUTES`)

A route is a list of points `[x, y, speed px/s to get there, wait ms after arriving, fire on arrival 1/0]`:

```python
[[0, -10, 0, 0, 0], [0, 35, 60, 600, 1], [-30, -20, 50, 0, 0]],   # 0: drop in, pause, leave up
```
- The enemy starts on point 0, flies to each next point, and after the last one **keeps going** in the same direction until it's off screen (then it's removed).
- The spawn's **x offset** is added to every x, and **mirror** flips it (`x` becomes `120 - x`), so one route works from both sides.
  `routeX(i, p)` does both.
- **Lazy steering:** `startLeg` works out the velocity and the arrival time **once** per leg (with one square root), then `moveEnemies` only adds
  velocity each frame and checks the clock. `arrive` snaps the enemy exactly onto the point, fires if the point says so, and waits or starts the next leg.

| Route | Shape |
|---|---|
| 0 | drop in from the top, pause 0.6 s and fire, leave up and sideways |
| 1 | sweep across from one side, firing twice |
| 2 | come down, **hover 4 s** (mid and big fairies keep firing), leave up |
| 3 | swoop down to the middle and out the other side |
| 4 | fall straight through, firing once halfway |
| 5 | zigzag down the screen, firing twice |
| 6 | fly in from the side, **hover 3 s** at the edge, fly back out |
| 7 | arc across the top of the screen, firing at the middle |
| 8 | dive in low (y 52), hover 1.5 s, retreat upwards |

### Enemy kinds (`KIND_*` lists)

| Kind | HP | Score | Attack (`enemyFire`) | While hovering | Drops (`killEnemy`) |
|---|---|---|---|---|---|
| `K_SMALL` 12x12 | 60 | 100 | 1 aimed pellet | - | 1 item, alternating power / point |
| `K_MID` 14x14 | 320 | 500 | aimed 3-way pellet fan | fires every 0.9 s | 2 power + 2 point |
| `K_BIG` 16x16 | 900 | 2000 | ring of 14 balls | fires every 1.3 s | 1 big power + 3 point |
| `K_WISP` 10x10 | 240 | 300 | ring of 5 pellets that turns with the clock (spiral) | fires every 0.4 s | 1 power + 1 point |

The table shows stage 1. **Later stages are harder** (in `spawnEnemy` and `enemyFire`, using `self.stage` = 0, 1, 2):
HP is multiplied by `STAGE_HP_PCT` (100 / 130 / 160 %); small fairies fire a 2-way fan in stage 2 and a 3-way in stage 3;
mid fairies fire 3 / 5 / 7 pellets; big fairies fire rings of 14 / 18 / 22; everything gets a little faster.

Every list named `KIND_...` has one entry per kind, in the order small, mid, big, wisp. `KIND_HIT` is how close a shot must be (x) to hit it,
`KIND_BODY` how close you can get before touching it kills you.

**Dying:** shots, lasers and bombs only lower `ehp`. `moveEnemies` notices `ehp <= 0`, calls `killEnemy` (score + drops) and removes it.
Doing the removal in one place, after all the damage of the frame, keeps the pool simple.

## 7b. Stages: how the game moves between them, and how to add one

Everything that differs between stages is a list with **one entry per stage**, in the constants:
`STAGES` (the scripts), `STAGE_NAMES`, `STAGE_BG` (background colour), `STAGE_BOSS_AT`, `STAGE_HP_PCT`, `STAGE_PRACTICE_POWER`,
`BOSS_NAMES`, `BOSS_SHORT`, `BOSS_TITLES`, `STAGE_MAGIC_COL`, `STAGE_SPELL_COL`, the dialogue tables and the five `BOSS_PHASE_...` tables (each entry there is itself one list per phase, see section 10).

`self.stage` is the current stage (0 = stage 1). `loadStage(s)` sets everything up for stage `s`: expands its script, points
`self.phHp` / `phMs` / `phSpell` / `phName` / `phMoves` at that stage's boss tables, picks the boss image, empties the bullet, shot, item
and enemy pools, puts the player back at the bottom, sets the background colour and shows the "Stage N" banner.
It is called by `startGame` (from the title) and `nextStage` (A on the clear screen). Score, lives, bombs, power, graze and continues are
**not** touched, so they carry over. Continuing after a game over keeps you in the same stage.

**Adding stage 4** (about an hour if you copy an existing stage and change the numbers):
1. Write `STAGE4 = [...]` (copy `STAGE3` and edit it) and add it to `STAGES`.
2. Add one entry to **every** `STAGE_...` list (including `STAGE_MAGIC_COL` and `STAGE_SPELL_COL`), `BOSS_NAMES`, `BOSS_SHORT`, `BOSS_TITLES`,
   and one row to `DIALOGUE_WHO` and `DIALOGUE_TEXT` (same number of boxes in both).
3. Add one row to each `BOSS_PHASE_...` table. All five rows must have the **same number of phases**. Spell names: at most 19 characters.
4. Draw a 16x24 boss image in the Assets tab and add `assets.image("yourName")` to `self.bossImgs` in `__init__`
   (`assets.image` needs the name written out; a variable doesn't compile).
5. Write `patternYourBoss(self, p, now, x, y)` (copy `patternStar`, one `if p == ...` block per phase) and call it from `bossPattern`.
6. Optional: harder fairies. `enemyFire` already scales with `self.stage`, so stage 4 is automatically a bit harder.

---

## 8. Bullets and patterns

Three bullet types (`BT_*`), each with an image, a hit radius and a draw offset:

| Type | Image | Hit radius | Used by |
|---|---|---|---|
| `BT_BALL` | `redBall` 8x8 | 2 px | rings, spirals |
| `BT_PELLET` | `pellet` 4x4 | 1 px | aimed shots, fans, the bars |
| `BT_ORB` | `bigOrb` 12x12 | 4 px | slow big shots |
| `BT_BLUE` | `redBall` recoloured vivid blue `#3F36E9` | 2 px | second ball colour (two-colour rings and spirals) |
| `BT_STAR` | `starBullet` 7x7, yellow with a navy edge | 2 px | the stargazer's attacks |

`BT_BLUE` has no image of its own: `__init__` clones `redBall` and swaps colour 2 for 10 (`blueBall.replace(2, 10)`), once.
That's the cheap way to get more bullet colours: one clone + `replace` per colour at start, and one entry in each `BT_` list.

You are hit when a bullet's centre is within **1 px + its radius** on both axes (a small box around your centre, smaller than the picture,
like in Touhou). You graze it (+1 graze, +20 score, once per bullet) within **8 px + its radius**. Holding B shows the hitbox dot.

**Building blocks** (all in one place, all take angles in degrees and speeds in px/s):

| Function | Fires |
|---|---|
| `fire(x, y, angle, speed, type)` | one bullet |
| `aimAt(x, y)` | (returns) the angle from (x, y) to the player |
| `ring(x, y, offset, count, speed, type)` | `count` bullets evenly around a circle, turned by `offset` degrees |
| `fan(x, y, centre, count, spread, speed, type)` | `count` bullets `spread` degrees apart, centred on `centre` |

Examples from the code:
- aimed shot: `self.fire(x, y, self.aimAt(x, y), 45, BT_PELLET)`
- aimed 3-way: `self.fan(x, y, self.aimAt(x, y), 3, 15, 40, BT_PELLET)`
- spiral: every 110 ms fire 3 bullets at `a`, `a+120`, `a+240`, then `a += 13` (boss phase 2)
- a wall: `addBullet` directly with `vx = 0` along a row (boss phase 1, "Iron Bars")

---

## 9. Player, power, items, bombs

**Controls:** arrows move (80 px/s), **B** = focus (half speed, lasers close together, hitbox shown), **A** = bomb. Shooting is automatic.

**Power → tier:** `power` goes 0..128. `setPower` clamps it and picks the tier from `TIER_MIN_POWER = [0, 8, 32, 64, 96, 128]`
(power 0-7 → tier 0, 8-31 → tier 1, ...). The tier picks the shot spread, damage and laser strength from the `TIER_*` tables.
Tier 1+ adds the two lasers. Always change power through `setPower`, so the tier and HUD follow.

**Items** (`IT_*`):

| Item | Image | Effect |
|---|---|---|
| star | `starItem` | +10. Comes from bullets cleared by bombs and boss phase changes; always flies to you. |
| small power | `powerItemSmall` | +1 power (+100 score at max power) |
| big power | `powerItemBig` | +8 power |
| point | `pointItem` | 100-500 score: 500 at the top of the screen, less the lower you are when you catch it |

Drops **pop up and fall** (`ivy` = falling speed, gravity `ITEM_GRAVITY`, top speed `ITEM_FALL`) and are collected within 8 px.
**Move above the line at y = 32 px (`COLLECT_Y`) and every item on screen flies to you** (`ihome = 1`), and point items then count as 500.
After the boss dies everything flies to you too (`autoCollect`).

**Getting hit** (`playerHit`): -1 life, bombs refilled to 3, 3 s of i-frames (you blink), all bullets vanish, **-16 power**,
and 4 power items pop out of you so you can catch some back. Touching an enemy or the boss counts as a hit.

**Bomb** (A, needs a bomb, 6 s each): your `masterSpark` image (47x120) is drawn above the player for the whole bomb (`drawStage`; it flickers in for 300 ms and out for the last 600 ms). Every enemy bullet turns into a star, new bullets keep turning into stars while it lasts,
everything **inside the beam** takes 600 damage per second (the boss half that), and you can't be hit. "Inside" = the beam's box (`BEAM_HALF_W`, `BEAM_TOP`, `BEAM_BOTTOM`: 23 px left/right of you, from 126 px to 6 px above you) grown by the target's half size, see `bombDamage`. So aim it: stand under what you want to hit. Bullets are still cleared everywhere. Using a bomb during a spell card loses its bonus.

---

## 10. The boss

The boss is plain fields, not a pool, and a small **state machine** of its own (`bossState`):

```
 B_NONE ──boss time reached and no enemies──► B_ENTER (flies in, 1.8 s)
                                                 │
                                                 ▼
                                              B_TALK (dialogue; A = next box; no shooting, no bombs)
                                                 │ last box: name + title banner
                                                 ▼
                    ┌──────────────────────► B_FIGHT (phase p: pattern, HP bar, timer)
                    │                            │ HP ≤ 0 or time limit
                    │                            ▼
                    └── B_BREAK (1.5 s, ◄── endPhase: bullets → stars, items, spell bonus?
                        flies to centre)          │ it was the last phase
                                                  ▼
                                         B_DEAD (explosion 2.5 s) ──► stage clear
```

**Phases** are five tables at the top, with one row per stage and one entry per phase in each row: `BOSS_PHASE_HP`, `BOSS_PHASE_MS` (time limit),
`BOSS_PHASE_SPELL`, `BOSS_PHASE_NAME`, `BOSS_PHASE_MOVES`. `loadStage` points `self.phHp`, `self.phMs`, `self.phSpell`, `self.phName`, `self.phMoves`
at the current stage's row, and the boss code only ever reads those. `bossPattern` calls the stage's pattern function
(`patternWarden`, `patternLamp`, `patternStar`), which has one block per phase.

**Dialogue** is two tables per stage: `DIALOGUE_WHO` (0 = you speak, your portrait on the left; 1 = the boss, her portrait on the right)
and `DIALOGUE_TEXT` (3 lines per box, at most 16 characters each). Change the words freely; keep both lists the same length.
`startTalk` starts it, `updateBoss` turns the page on each A press (`aTapped`), `drawStageText` draws the box.

**Stage 1, Kagiko Tozashi** (`patternWarden`):

| # | Kind | HP | Time | Pattern |
|---|---|---|---|---|
| 0 | normal | 8000 | 35 s | rings of 16 balls every 1.5 s (every other one turned) + aimed 5-way pellet fans every 0.6 s. Wanders. |
| 1 | spell **Key Sign "Iron Bars"** | 11000 | 40 s | rows of pellets fall from the top every 0.9 s with one gap near you + a slow aimed big orb every 2 s. |
| 2 | normal | 10000 | 35 s | triple spiral of balls (3 every 110 ms, turning 13°) + aimed 3-way every 1.8 s. Stands still. |
| 3 | spell **Rust Sign "Lockdown"** | 11000 | 45 s | alternating: a turning ring of 18 balls / a ring of 7 big orbs, every 0.7 s + aimed 3-way every 1.4 s. Wanders. |

**Stage 2, Akari Hibana** (`patternLamp`):

| # | Kind | HP | Time | Pattern |
|---|---|---|---|---|
| 0 | normal | 8000 | 35 s | a 3-way pellet fan every 0.25 s whose direction sways left/right (a sine of `bossAngle`) + a ring of 12 balls every 2 s. Wanders. |
| 1 | spell **Lamp Sign "Embers"** | 10000 | 40 s | a ball drifts down from a random spot at the top every 0.12 s + every 1.6 s, alternately, an aimed 7-way pellet fan or a slow ring of 8 orbs. Wanders. |
| 2 | normal | 10000 | 35 s | two spirals turning opposite ways (balls one way, pellets the other, every 0.16 s) + an aimed orb every 2.2 s. Stands still. |
| 3 | spell **Wick Sign "Candles"** | 11000 | 45 s | every 1.1 s a wall of pellets slides in from the left, then the right, with a gap near **your height** (so you must move up/down) + aimed 3-way balls every 1.3 s. |

**Stage 3, Kanade Hoshiyomi** (`patternStar`, 5 phases):

| # | Kind | HP | Time | Pattern |
|---|---|---|---|---|
| 0 | normal | 10000 | 35 s | rings of 20 balls every 1.2 s, alternately slow and fast + aimed 5-way pellets every 0.7 s. Wanders. |
| 1 | spell **Star Sign "Comets"** | 13000 | 45 s | two invisible points circle the boss 22 px away and shed pellets sideways every 90 ms (two spiral arms) + aimed 3-way orbs every 2.4 s. |
| 2 | normal | 11000 | 35 s | rings of 5 balls every 0.2 s that turn, and flip turning direction every 2 s + aimed 3-way. Wanders. |
| 3 | spell **Sky Sign "Starfall"** | 13000 | 45 s | a "star" bursts into 3 falling star bullets at a random spot along the top every 0.26 s + a slow ring of 10 orbs every 2 s. |
| 4 | spell **"Last Observation"** | 16000 | 55 s | 3-arm spiral of star bullets (every 0.14 s) + a ring of 16 pellets aimed at you every 2.6 s. |

Simulator check (bot that only sweeps left/right while focused, full power): every phase of every boss ended before its time limit; the busiest moment
had ~81 enemy bullets alive (cap 160). How fast it runs on the Calliope is **not measured yet**.

- **Damage:** shots and lasers hit the boss box (`BOSS_HIT_X/Y`) only in `B_FIGHT`, so it can't be hurt while entering or between phases.
- **Time limit:** if `phaseEnd` passes, the phase ends anyway (no items, no spell bonus).
- **Spell bonus:** `spellOk` starts true at each phase (false if a bomb from the phase before is still running) and turns false when you're hit or bomb. Killing a spell card with `spellOk` still true gives
  50 000 + 1 000 per second left ("Spell Card Bonus!"), otherwise "Bonus Failed...".
- **On screen during a phase** (`drawStageText`): HP bar (dark red) at the very top, the boss's first name (`BOSS_SHORT`) and one star per phase still to come, seconds left at the top right,
  and for spell cards the name on a dark strip.
- **Movement:** `bossMoveTo(x, y, ms)` works like an enemy route leg: velocity once, then arrival time. In phases whose `BOSS_PHASE_MOVES` entry is 1
  it picks a random spot every 3.5 s.
- **Clear:** +100 000 for defeating the boss, +20 000 per life left at each stage's clear screen.

Two timers per phase (`bossNext`, `bossNext2`) let each phase run two attacks at different speeds. `bossAngle` and `bossFlip` are
"memory" for spirals and alternating attacks. All four are reset in `startPhase`.

---

## 11. Art: which images, and how to replace them

Images are in the **Assets** tab in MakeCode (and in `images.g.jres`). The code finds them **by name** with `assets.image("name")`, once in `__init__`.
To replace a placeholder, open it in the Assets tab and draw over it: **keep the same name and size** and nothing else needs to change.

| Name | Size | What | Status |
|---|---|---|---|
| `fairySmall`, `fairyMid`, `fairyBig` | 12x12, 14x14, 16x16 | enemies | placeholder |
| `wisp` | 10x10 | wisp enemy (stages 2-3) | placeholder |
| `bossKagiko`, `bossAkari`, `bossKanade` | 16x24 each | bosses of stage 1, 2, 3 (also their dialogue portraits) | placeholder |
| `starBullet` | 7x7 | star bullet | placeholder |
| `pellet` | 4x4 | small bullet | placeholder |
| `bigOrb` | 12x12 | big bullet | placeholder |
| `pointItem` | 6x6 | point item: a square like the power items, with a white "+" instead of the "P" (square, so it doesn't look like the round pellet bullet) | placeholder |
| `redBall`, `starItem`, `powerItemSmall`, `powerItemBig`, `livesStar`, `bombsStar`, `hudBackground`, `gameOver` | | yours | unchanged |
| `marisaShotImage2`, `marisaLaser`, `miniHakkero`, tile `marisa`, `hitboxImage`, `masterSpark` | | player, shots, lasers, bomb beam | yours, unchanged |

**If you change a size**, change the matching half-size number too, or the picture is drawn off-centre:
`KIND_HALF` (enemies), `BT_HALF` (bullets), `ITEM_HALF` (items), and `bossX // FP - 8, bossY // FP - 12` in `drawStage` (boss 16x24).
Hit sizes are separate on purpose (`KIND_HIT`, `KIND_BODY`, `BT_RAD`, `BOSS_HIT_X/Y`, `BOSS_BODY`), so bigger art doesn't make the game harder.

Placeholder colours use only palette slots: fairies have ice blue `#B0C9F0` (9) wings, a yellow `#E8DC14` (5) head of hair and
red `#F4423F` (2) / blue `#4745CB` (8) / magenta pink `#F350CA` (3) dresses for small / mid / big. The kinds also differ in **size**.
Kagiko has navy `#2B2B3A` (12) hair, a dark red `#A81818` (4) dress with white and a big yellow `#E8DC14` (5) key; Akari has salmon `#DB6B62` (14) hair,
a white and red `#F4423F` (2) kimono with a dark red (4) sash and a paper lantern; Kanade has periwinkle `#7776CE` (11) hair with a yellow star pin and a
navy (12) dress with yellow stars. The wisp is periwinkle `#7776CE` (11) and ice blue (9) with a white core. Pellets are vivid blue `#3F36E9` (10) with white; point items are vivid blue (10) with a blue `#4745CB` (8) edge and a white "+"; big orbs are magenta pink (3) with white.

---

## 12. How to change things (recipes)

Each recipe lists **every place to touch**. Most pool bugs come from forgetting one.

**Make a stage longer / different.** Edit its `STAGEn` lines (and its `STAGE_BOSS_AT` entry). Nothing else. Tip: lines don't need to be in time order.

**A whole new stage.** Section 7b.

**A new route.** Add a list to `ROUTES`; use its index in a `STAGEn` script. The first point is where it appears (put it off screen: y < 0 or x < 0 / > 120).

**A new enemy kind.** Add one entry to **every** `KIND_*` list, a constant like `K_SPINNER = 4`, an image in `enemyImgs` (in `__init__`),
its attack in `enemyFire` and its drops in `killEnemy`. No pool changes.

**A new attack for an existing enemy or the boss.** Only `enemyFire` / `bossPattern`. Build it from `fire`, `ring`, `fan`, `aimAt`.

**A new boss phase.** Add one entry to that boss's row in **each** `BOSS_PHASE_*` table and a block for it in that boss's pattern function. The HP bar, phase squares,
timer, spell name, bonus and stage clear all follow automatically.

**A new bullet type.** One entry in `BT_RAD` and `BT_HALF`, a constant `BT_...`, an image in `bulletImgs`. No pool changes.

**A new field per object** (example: bullets that speed up need an acceleration per bullet):
1. `__init__`: a new list filled to the pool size.
2. `addBullet` (or `addItem`, `spawnEnemy` ...): set it.
3. ⚠ **the swap-remove block** of that pool (`moveBullets`; `moveItems`; `removeEnemy`): copy it, or objects swap properties when another one dies.
4. The move loop: use it.

**A mid-boss.** Easiest: a new enemy kind with lots of HP and route 2 with a long wait, placed in a `STAGEn` script. A "real" mid-boss with phases
would reuse the boss code: add a set of phase tables for it and a flag for which one is active.

**Difficulty.** Bullet speeds and counts are the numbers inside `enemyFire` and `bossPattern` calls. Boss HP and time limits are `BOSS_PHASE_HP` / `BOSS_PHASE_MS`. Enemy HP per stage: `STAGE_HP_PCT`.

---

## 13. Staying fast

**Reading the HUD numbers** (bottom right, while `SHOW_PERF = True`): line 1 = average/worst frame ms; line 2 = this file's `update` + `draw` ms
(averaged over 60 frames). The device never goes below ~26 ms; a good part of that is waiting, so your own work hides behind it, and line 1 only climbs
once line 2 gets big. **Please photograph the HUD during the busiest moments:** stage 1 phase 2 (spiral) and "Lockdown", stage 3 "Starfall" and "Last Observation".

The design keeps the worst case bounded: at most 160 bullets, 48 shots, 120 items and 24 enemies (`MAX_*`). When a pool is full, new objects are skipped
(you'd see missing bullets, not a slowdown).

| Cheap (do freely) | Expensive (avoid, or do once) |
|---|---|
| numbers in pool lists, integer maths | creating sprites (~1 ms each per frame) |
| `draw_transparent_image` of small images | `sprites.on_overlap` (~7-8 ms with 14 enemies) |
| `fill_rect`, `draw_circle`, a few short `print`s on the screen | creating images (`image.create`, `.clone()`) every frame |
| `sin`/`cos`/`sqrt`/`atan2` once when something is **spawned** | `sin`/`cos`/`sqrt` per object **every frame** |
| rebuilding an image when something changes, throttled (HUD) | console `print` on the device (very slow) |

If you need lots of something new (sparks, particles), make it a pool like the bullets, not sprites.

---

## 14. Gotchas

**Pools:**
- ⚠ **New list in a pool = add it to that pool's swap-remove block.**
- ⚠ **Don't add to a pool while a loop over that same pool is running.** The loop has its own copy `n` and writes it back at the end,
  so whatever you added gets lost. That's why `moveBullets` only sets `hit = True` in its loop and calls `playerHit()` (which clears bullets) **after** it.
- After a swap-remove inside a loop, don't `i += 1`.
- `//` becomes `Math.idiv`, which rounds **toward zero** (-7 // 2 = -3, not Python's -4). Harmless for movement.
- `%` keeps the sign in MakeCode (-30 % 360 = -30), so `fire` adds 360 to negative angles.
- `draw` runs on every screen, also game over and clear. It must work with whatever `update` left behind.

**MakeCode Python (NOTES.md section 2):**
- Declare every attribute in `__init__`. A missing one silently reads as 0/undefined.
- `List[number]`, never `List[int]`. Never name a variable `img`.
- **Don't reuse a loop variable name for a `for x in list:` loop** if the same name was used earlier in the function (it gave
  "only a single variable may be used to iterate a collection"; that's why one loop uses `ang`).
- A list holds one type: numbers *or* strings *or* images. That's why the boss phases are several parallel lists, not one list of mixed rows.
- Engine callbacks: plain module-level functions with typed parameters, forwarding to `G` (section 1).

**Tooling:** Claude can compile `main.py` locally with your exact MakeCode version and run it in a headless simulator. Ask for a compile check
whenever MakeCode shows an error you don't understand, or before a long device test.
