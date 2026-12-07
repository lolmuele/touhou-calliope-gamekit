# Guide: from `perf-game` to a playable game

This explains how the `perf-game` code works and suggests an order for turning it into a playable game.
It's for you to read next to `main.py`. It says **where** each piece goes and **why**; you write the code.
Code snippets here are short sketches to show the shape of something, not finished code.

**Two branches use this guide:**
- `perf-game`: the finished reference version. Sections 1-9 describe its `main.py`.
- `perf-rewrite`: the same file as a **skeleton** for you to write yourself. The frame loop, game clock, HUD, frame time numbers and
  the order of calls are already there; every other method is an empty stub marked `# INSERT CODE HERE` with what goes in it.
  Section 10 is the order to fill it in. To look at the finished version of one method while you're on `perf-rewrite`:
  `git show perf-game:main.py` (or switch the branch on GitHub).

Measured on the Calliope (2026-11-30): **~26 ms average, ~30 ms worst**. 26 ms is the device's floor (an empty screen costs the same),
so right now the game is basically free. Section 8 explains how to keep it that way.

Contents:
1. [Where is draw called? (how one frame runs)](#1-where-is-draw-called-how-one-frame-runs)
2. [Map of main.py](#2-map-of-mainpy)
3. [The one idea: numbers in lists instead of sprites](#3-the-one-idea-numbers-in-lists-instead-of-sprites)
4. [Units: FP, ms, and velocities](#4-units-fp-ms-and-velocities)
5. [What update() does each frame, and why in that order](#5-what-update-does-each-frame-and-why-in-that-order)
6. [Recipes: how to add things](#6-recipes-how-to-add-things)
7. [Roadmap to a playable version](#7-roadmap-to-a-playable-version)
8. [Staying fast](#8-staying-fast)
9. [Gotchas](#9-gotchas)
10. [Rewriting it yourself on `perf-rewrite`](#10-rewriting-it-yourself-on-perf-rewrite)

---

## 1. Where is draw called? (how one frame runs)

**Short answer: you never call it. The engine does.** These are the last three lines of `main.py`:

```python
scene.set_background_color(6)
scene.create_renderable(0, drawAll)   # "engine: every frame while drawing, call drawAll"
game.on_update(onUpdate)              # "engine: every frame before drawing, call onUpdate"
```

Both lines *register* a function. They don't run it. They hand it to the engine, and from then on the engine calls it once per frame, forever.

The engine's frame loop looks like this (order checked in the engine source, `scene.ts`):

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

So in every frame, **`update()` changes the numbers first, then `draw()` paints those numbers.** Neither one calls the other.

**What is a renderable?** In the engine it's basically an invisible "sprite" with no image of its own. When the engine reaches it in the z order,
it calls your function and passes it:
- `target`: the screen image (160x120). Anything you draw on it shows up this frame.
- `camera`: used only for screen shake (`camera.draw_offset_x/y`).

The screen is wiped and redrawn from scratch every frame, so `draw()` has to paint **everything** every time.
Nothing stays on the screen by itself.

**Why the tiny `onUpdate` / `drawAll` functions at the bottom instead of passing `G.update` directly?**
The engine wants a plain function with exact parameters. Methods that use `self` inside engine callbacks caused the "reading 'iface'" crash before
(NOTES.md section 2). So the plain functions just forward to the one global game object `G`. That's also why there's a global `G` at all.

---

## 2. Map of main.py

This is `perf-game`'s `main.py`. Line numbers are from today and will drift once you edit; the names won't.
`perf-rewrite` has the same methods in the same order (plus `shootRing`, `buildTitle`, `titleInput`), so the table works there too, without the line numbers.

| Where | What |
|---|---|
| top, constants (`FP`, `PLAYER_SPEED`, `TIER_*`, `ROUTES`, `MAX_*` ...) | All the tuning numbers. Change gameplay here first. |
| `class Game` → `__init__` (line 73) | Creates every list (the "pools"), loads every image once, prints the static HUD labels once. |
| `update` (212) | The frame's game logic. Calls everything below in a fixed order (section 5). |
| `movePlayer`, `shoot`, `bombInput`, `playerHit`, `invulnerable` | Player. |
| `moveShots`, `laserDamage` | Player shots and lasers, including hitting enemies. |
| `waves`, `spawnEnemy`, `startLeg`, `arrive`, `shootAimed`, `moveEnemies`, `removeEnemy` | Enemies: spawning, route following, firing, dying. |
| `addBullet`, `moveBullets` | Enemy bullets: moving, leaving the screen, hitting/grazing the player. |
| `addItem`, `moveItems` | Items (only stars today). |
| `startGameOver`, `gameOverInput`, `buildGameOver` | Game over / continue. |
| `buildHud`, `perfCount` | HUD image and the ms numbers. |
| `draw` (694) | Paints everything, back to front. |
| bottom: `G = Game()`, `onUpdate`, `drawAll`, the 3 registration lines | Wiring (section 1). |

---

## 3. The one idea: numbers in lists instead of sprites

A sprite is a big object: the engine moves it, sorts it, checks overlaps for it, and draws it, every frame. On the Calliope that's ~1 ms per sprite
once the frame is busy. An enemy bullet here is **five numbers** in five lists, ~0.07 ms. That gap is the whole reason this branch is fast.

### Pools (parallel lists)

Each kind of object has a set of lists of the same length, plus a count. Object number `i` is "column" `i` across all the lists:

```
          i = 0     1     2     3   ...  159      self.bn = 3  (bullets alive)
 self.bx  [ 960, 1100,  400,    0, ...]           x  (1/16 px)
 self.by  [ 320,  800, 1500,    0, ...]           y
 self.bvx [   0, -200,  310,    0, ...]           x velocity
 self.bvy [ 480,  440,  -90,    0, ...]           y velocity
 self.bgr [   0,    1,    0,    0, ...]           grazed yet?
            \______ alive ______/  \_ unused _/
```

Rules that make it work:
- **Live objects are always at 0 .. count-1.** Loops run `while i < n`. Slots after that are junk and are ignored.
- **Adding** writes into slot `count`, then `count += 1` (see `addBullet`). If the pool is full, the new object is skipped.
- **Removing** object `i` copies the *last* live object into slot `i` and does `count -= 1` (swap-remove). Nothing gets shifted.
  Inside a loop, after a removal you **don't** do `i += 1`: slot `i` now holds a different object that hasn't been processed yet.
- The lists are created once in `__init__` at full size and never grow or shrink during play, so no garbage is created.

The pools today: enemy bullets (`bx by bvx bvy bgr`, 160), player shots (`sx sy svx svy sdmg`, 48), items (`ix iy itype`, 160),
enemies (`ex ey evx evy ehp eroute epoint estate etime`, 12).

### Why the loops copy lists into local variables first

```python
bx = self.bx      # the SAME list, just a shorter name
...
bx[i] = x         # changes self.bx too
```

This doesn't copy the list. It's only a shortcut, so the loop doesn't look up `self.` thousands of times.
`n = self.bn` *is* a copy of the number, though, so the loop writes it back at the end (`self.bn = n`).

---

## 4. Units: FP, ms, and velocities

| Thing | Unit | Example |
|---|---|---|
| positions (`px`, `bx`, `ex` ...) | 1/16 pixel (`FP = 16`) | x = 60 px is stored as `60 * FP` = 960 |
| velocities (`bvx`, `evx` ...) | 1/16 pixel per **second** | 30 px/s is `30 * FP` = 480 |
| times (`now`, `etime`, `lastHit` ...) | milliseconds of the **game clock** | |
| `dt` | ms since last frame, max 100 | |

Moving is always `x = x + vx * dt // 1000`. Converting to screen pixels (only in `draw`) is `x // FP`.

Why 1/16 px: a slow bullet (30 px/s) moves less than one pixel per frame. With whole pixels it would round to 0 and never move.
With 1/16 px it moves 12 units = 0.75 px per frame. Whole numbers are also faster and make no garbage on the device.

**The game clock (`self.now`)** goes up by `dt` each frame, but never more than 100 ms per frame, and not at all during game over.
Use it for **every** gameplay timer (spawns, firing, waits, i-frames, bombs, boss timers). Don't use `game.runtime()` for gameplay:
if the game ever slows down, the clock slows with it and enemies won't pile up (that was issue 11 on master).

---

## 5. What update() does each frame, and why in that order

```
update()
  dt = time since last frame (max 100)
  if game over: only handle the menu (the stage is frozen)
  else:
    now += dt
    movePlayer      first, so everything below uses this frame's player position
    bombInput       before bullets move, so a bomb clears them this frame
    shoot           new shots...
    moveShots       ...move and hit enemies (enemy HP goes down)
    laserDamage     lasers hit enemies (enemy HP goes down)
    moveEnemies     dead enemies are removed HERE, after all damage; others follow their route and may fire
    waves           maybe spawn a new enemy
    moveBullets     move, leave the screen, graze / hit the player
    moveItems       fly to the player, collect
    lives <= 0?  -> startGameOver
  rebuild the HUD if something changed (max 10x per second)
  perf numbers
```

Then the engine calls `draw()`, which paints in this order (later = on top):
lasers + orbs → shots → items → player → enemies → enemy bullets → focus hitbox dot → HUD (or the game over image instead of the stage).

**When you add something, decide where it goes in this list.** Ask yourself: what does it need to have happened already this frame?
(Example: a boss that fires at the player should run after `movePlayer`, and before `moveBullets` if its bullets should move this frame.)

---

## 6. Recipes: how to add things

Each recipe lists **every place you'll touch**. Most bugs with pools come from forgetting one of them.

### 6.1 A new bullet pattern (ring, spread, spiral)
Only one new method, no new lists. A pattern is "call `addBullet` several times with different velocities":
```python
def shootRing(self, x, y, count, speed, offsetDeg):
    for k in range(count):
        a = (offsetDeg + k * 360 / count) * Math.PI / 180
        self.addBullet(x, y, Math.round(Math.sin(a) * speed * FP), Math.round(Math.cos(a) * speed * FP))
```
- Angle convention matches the shots: 0 = straight down, 180 = straight up.
- `sin`/`cos` are fine here because they run once per bullet when it's **created**, not every frame.
- Spiral = call a ring of 1-3 bullets every ~100 ms and add a little to `offsetDeg` each time.
- Aimed spread = take the angle to the player (`shootAimed` shows the maths) and fire at angle-15, angle, angle+15.

### 6.2 Different bullet looks (colours/sizes)
- `__init__`: a new list `self.btype` (fill to `MAX_BULLETS`), and a list of images, e.g. `self.bulletImgs = [redBall, blueBall, ...]`.
- `addBullet`: take a `kind` parameter and write `self.btype[n] = kind`.
- `moveBullets`: in the **swap-remove block** add `btype[i] = btype[n]`. ⚠ If you forget this, bullets swap colours when others disappear.
- `draw`: pick the image with `self.bulletImgs[bt[i]]`. If the sizes differ, also store a half-size per kind for the `- 4` offset and the hit radius.
- Bigger bullets usually get a bigger hit radius. Keep it smaller than the picture (EoSD hitboxes are much smaller than the art).

### 6.3 A new enemy type
Today every enemy is the same: 950 HP, the `marisa` tile, one aimed shot per flagged route point. To add types:
- `__init__`: a list `self.etype` (fill to `MAX_ENEMIES`) and a small table per type at the top of the file, e.g. `ENEMY_HP = [80, 380, 950]`,
  plus a list of images.
- `spawnEnemy(route, kind)`: store the type, set HP from the table.
- `removeEnemy`: copy `etype` too ⚠.
- `arrive`: instead of always `shootAimed`, use the route point's 5th value as a **pattern number** (0 = nothing, 1 = aimed, 2 = ring ...)
  and call the matching pattern from 6.1.
- `draw`: pick the image by type.
- New paths are just new entries in `ROUTES`. Point format: `[x, y, speed to get there, wait ms, pattern]`.

### 6.4 A stage script (instead of "one enemy every 1.2 s")
`waves()` is the placeholder. A real stage is a timeline:
```python
STAGE1 = [[1000, 0, 0], [1600, 1, 0], [2200, 0, 1], ...]   # [time ms, route, enemy type]
```
- `__init__`: `self.stageIndex = 0`, `self.stageStart = 0`.
- `waves()`: `while self.stageIndex < len(STAGE1) and self.now - self.stageStart >= STAGE1[self.stageIndex][0]:` spawn that one, `stageIndex += 1`.
- When the index reaches the end and no enemies are left → boss time (6.6).
- Because it uses the game clock, the stage plays the same at any frame rate.

### 6.5 Power items, and tier coming from power
1. Item kinds: 0 star (exists), 1 small power (+1), 2 big power (+10), 3 point. Images `powerItemSmall` and `powerItemBig` already exist; a point item image doesn't yet.
2. In `moveEnemies`, where it says `# killed (drops and score go here later)`: add score, and maybe call `addItem(ex, ey, kind)`. (EoSD: only every 3rd killed enemy drops; table 16 small / 15 point / 1 big.)
3. Real Touhou items **fall** (they pop up a little, then drop) and only fly to you when you bomb or are near the top of the screen. That needs 2 new item lists:
   `ivy` (fall speed) and `ihome` (1 = flying to the player). Stars from bombs start with `ihome = 1`, drops with 0. Remember the swap-remove copies ⚠.
4. In `moveItems`, collecting kind 1/2 adds to `self.power` (cap 128), then `self.tier = tierFromPower(self.power)`:
   0-7 → 0, 8-31 → 1, 32-63 → 2, 64-95 → 3, 96-126 → 4, 127+ → 5 (NOTES.md section 4). Set `hudChanged`.
5. Delete `TEST_TIER` and start at power 0. In EoSD you also lose power when you die (playerHit).

### 6.6 The smallest boss
A boss is just one special enemy. Separate fields are easier than squeezing it into the enemy pool:
`self.bossActive`, `bossX`, `bossY`, `bossHp`, `bossPhase`, `bossNextAttack`. Steps (from NOTES.md section 5):
1. Spawn it when the stage script is done. Move it with a tiny version of the route code, or just slide between 2-3 points.
2. One attack: every ~800 ms call `shootRing` (6.1) from its position.
3. Damage: in `moveShots` and `laserDamage`, also test against the boss box (same maths as for enemies).
   During a spell card divide non-bomb damage by 7 (minimum 1).
4. HP bar: in `draw`, `target.fill_rect(x, 2, width * bossHp // maxHp, 2, color)`. That's one rectangle, which is cheap.
5. Phases: a list of HP values. When `bossHp <= 0` and another phase exists: next phase, clear the bullets into stars
   (bombInput already shows how: loop the bullets, `addItem` each, `bn = 0`), and give the boss 1-2 s where it can't be hit.
6. Last phase empty → "Stage clear" (6.7).

### 6.7 Title screen, stage clear, and other "screens" (a state machine)
(On `perf-rewrite` this is already built in: `self.state`, `TITLE/PLAYING/GAMEOVER`, the split in `update` and `draw`, and one
`self.screenImg` for whichever screen is showing. You only write `buildTitle`, `titleInput` and later `CLEAR`.)

`gameOverActive` is already a mini version of this. Replace it with one number, `self.state`:
`TITLE`, `PLAYING`, `GAMEOVER`, `CLEAR` (constants at the top like `MOVING/WAITING/LEAVING`).
- `update`: `if state == TITLE: titleInput() elif state == PLAYING: (everything we have now) elif ...`
- `draw`: same split. Each non-playing screen is **one pre-built image** drawn with `target.draw_image(img, 0, 0)`, like `goImg`.
  Build those images **once**, when the state changes (like `buildGameOver`), never every frame.
- "Pause" can be another state that doesn't run gameplay but still draws the stage.

### 6.8 Saving the high score
`settings.read_number` / `settings.write_number` work on the device (benchmark v3 used them):
- start: `if settings.exists("hiscore"): self.highScore = settings.read_number("hiscore")`
- at game over or stage clear: if `score > highScore`, update and `settings.write_number("hiscore", ...)`.
  Write only at those moments, not every frame (it writes to flash memory).

### 6.9 Touching an enemy
EoSD kills you when you touch an enemy's body. It's a small loop over the enemies at the end of `moveEnemies`, against the player box,
using `invulnerable()` and `playerHit()` exactly like `moveBullets` does.

---

## 7. Roadmap to a playable version

Small steps, each one testable on its own (about 20-45 min each). After each step: compile, play it, look at the HUD numbers.

| # | Step | Uses | Done when |
|---|---|---|---|
| 1 | Read `update()` and `draw()` top to bottom with this guide open | 1-5 | you can say which function moves a bullet and which paints it |
| 2 | State machine with a simple title screen ("press A") | 6.7 | game starts from a title; game over goes back to the title |
| 3 | One ring pattern, used by the test enemy at one route point | 6.1, 6.3 | you see a ring |
| 4 | Enemy types (small/big fairy HP) + score on kill | 6.3 | kills give points |
| 5 | Drops + falling items + power → tier, remove `TEST_TIER` | 6.5 | you start weak and power up |
| 6 | Stage script with 3-4 routes | 6.4 | a fixed ~60 s stage that is the same every time |
| 7 | Smallest boss: one phase, one ring, HP bar | 6.6 | you can beat it |
| 8 | Stage clear + high score saved | 6.7, 6.8 | finishing shows a screen; high score survives a restart |
| 9 | Boss phases + spell /7 + bullet clear | 6.6 | 2-3 phases |
| 10 | Polish: enemy body collision, death power loss, sounds, art | 6.9 | ... it's a game :) |

After step 8 it's honestly "a short playable stage", which is what "playable version" usually means.

---

## 8. Staying fast

**Reading the HUD numbers:** line 1 = average/worst frame ms; line 2 = your `update` + `draw` ms (each averaged over 60 frames).
The device never goes below ~26 ms. **A good part of that is waiting, so your own work hides behind it** (rough guess from the benchmarks: up to ~15-20 ms of line 2), and line 1 only climbs once line 2 gets big.
Today line 2 is small, so there's a lot of room. Check after each roadmap step; if line 1 jumps, the last step did it.

| Cheap (do freely) | Expensive (avoid, or do once) |
|---|---|
| numbers in pool lists, integer maths | creating sprites (~1 ms each per frame) |
| `draw_transparent_image` of small images | `sprites.on_overlap` (puts those sprites in the collision grid: ~7-8 ms with 14 enemies) |
| `fill_rect` (HP bars, effects) | creating images (`image.create`, `.clone()`) every frame |
| `sin`/`cos`/`sqrt` once when something is **spawned** | `sin`/`cos`/`sqrt` per object **every frame** |
| rebuilding an image when something changes, throttled | printing text every frame (pre-print it onto an image) |
| 100+ bullets (~0.07 ms each) | console `print` on the device (very slow) |

If you ever need lots of something new (sparks, particles), make it a pool like the bullets, not sprites.

### 8.1 How the numbers are measured

All in `perfCount`, which runs at the very end of `update()`. `control.micros()` is a clock in microseconds (1000 µs = 1 ms).

```
 frame N                                        frame N+1
 |-- update --|-- draw --|-- engine, LCD, waiting --|-- update --| ...
 ^ t0                                               ^ next t0
 |<----------------------- frame gap ------------->|
```

| Number | What it is | Includes |
|---|---|---|
| line 1, left: **avg** | average gap between the starts of two `update()` calls, over 60 frames | everything: engine, your code, drawing, sending to the LCD, waiting |
| line 1, right: **worst** | the longest single gap in those 60 frames | one-off spikes: garbage collection (4-8 ms, NOTES.md section 2), a HUD rebuild frame, a bomb |
| line 2, left: **update** | average time from the start of `update()` to `perfCount` | all game logic **and** `buildHud` on the frames it runs |
| line 2, right: **draw** | average time inside `draw()` | all the drawing, including copying the HUD image |

Details that matter when you read them:
- All numbers are **rounded down** to whole ms: `0+0` means both are under 1 ms, `26/30` means an average of 26.0-26.9 ms.
- They refresh every 60 frames (about every 1.5 s at 26 ms), and appear at the next HUD rebuild (max 10 per second).
  After something changes on screen, wait for 2-3 refreshes before you read them.
- Line 2 can be several ms while line 1 doesn't move: that work is hidden in the ~26 ms floor (section 8). Line 1 is what you feel.
- **Only numbers from the Calliope count.** The browser simulator has its own ~20 ms floor and a fast CPU, so it tells you nothing about the device (NOTES.md section 2).

**Comparing two versions** (for example your rewrite against `perf-game`): use the same situations, in the same order, on the device:
1. just after start, nothing on screen (the floor),
2. ~10 s in: a few enemies, unfocused, lasers on,
3. the same but holding B (focus),
4. let bullets pile up for ~20 s without bombing, then
5. right after a bomb (lots of stars).

Write down (or photograph) line 1 and line 2 for each. If your version is more than 1-2 ms slower somewhere, compare that part of the code.

---

## 9. Gotchas

**Pool-specific (the ones that will bite):**
- ⚠ **New list in a pool = add it to that pool's swap-remove block.** Forgetting it makes objects swap properties when another one dies.
- ⚠ **Don't add to a pool while a loop over that same pool is running.** The loop has its own copy `n` and writes it back at the end,
  so whatever you added gets lost. Today nothing adds bullets inside `moveBullets`, or shots inside `moveShots`. Keep it that way:
  e.g. "bullets that split" should store a request and add the new bullets after the loop.
- After a swap-remove inside a loop, don't `i += 1`.
- `//` becomes `Math.idiv`, which rounds **toward zero** (-7 // 2 = -3, not Python's -4). Harmless for movement; remember it when you need exact floor maths.
- `draw` gets called even during game over. It has to work with whatever state `update` left behind.

**MakeCode Python (from NOTES.md section 2):**
- Declare every attribute in `__init__`. A missing one silently reads as 0/undefined instead of erroring.
- `List[number]`, never `List[int]`. Never name a variable `img` (clashes with MakeCode's built-in `img`).
- `range()` takes a number: `range(len(x))`.
- Engine callbacks: plain module-level functions with typed parameters, forwarding to `G` (section 1).
- `assets.image(...)` may return a shared image; `.clone()` it before drawing on it (the HUD and game over code do).

**Tooling:** Claude can now compile `main.py` locally with your exact MakeCode version, and run it in a headless simulator before you flash.
Ask for a compile check whenever MakeCode shows an error you don't understand, or before a long device test.

---

## 10. Rewriting it yourself on `perf-rewrite`

### 10.1 What's already there, and why you shouldn't need to touch it

| Part | Why it's done for you |
|---|---|
| constants at the top (+ `TITLE/PLAYING/GAMEOVER`) | they're tuning numbers and EoSD data, not logic |
| `__init__`: clocks, perf counters, `state`, `screenImg`, the HUD numbers (`score`, `lives`, `bombs`, `power`, `graze` ...), images, HUD base | the HUD and perf numbers need them to work from the first compile |
| `update()` | dt, the game clock, the state switch and the call order (section 5). The order *is* the design, so it's written; the methods it calls are yours |
| `buildHud`, `perfCount` | so you can see the frame time from the very first flash |
| `draw()`: timing, camera offset, the state switch, the HUD | the stage layers inside it are yours (one comment lists all 8 in order) |
| the bottom wiring | section 1 |

Every stub is an empty method (`pass`), so **the skeleton compiles as it is** (checked with the local compiler: pxt 13.1.24 / arcade 4.1.27;
not yet run in the simulator or on the Calliope). Flashed as is, it should show a tan stage, the HUD and the numbers. That empty frame is your baseline.

### 10.2 The order to fill it in

Each step compiles on its own and you can see the result. After each one: compile, play, look at the numbers.
`Ctrl+F` for `INSERT CODE HERE` finds every spot; each one lists what goes in it.

| # | What to write | Stubs / spots | Done when |
|---|---|---|---|
| 0 | nothing: flash the skeleton | - | you have the baseline numbers (expect ~26 avg, line 2 around `0+0`) |
| 1 | **all of `__init__`**: player fields, `tvx/tvy` tables, the four pools | the `INSERT` comments in `__init__` | it compiles. Doing all of it first means every later method can use any field |
| 2 | the player | `movePlayer`; in `draw`: player position, player image, hitbox dot | you move, B slows you down and shows the dot, you stop at the edges |
| 3 | shooting | `shoot`, `moveShots` (the enemy loop can stay empty for now: `ne` is 0 anyway), shots layer in `draw` | 5 shots in a fan (tier 5) that leave the top of the screen |
| 4 | enemies on their route | `waves`, `spawnEnemy`, `startLeg`, `arrive`, `moveEnemies`, `removeEnemy`, enemies layer | one enemy every 1.2 s, follows the route, waits, leaves. `shootAimed` is still empty, so no bullets yet |
| 5 | killing enemies | the enemy part of `moveShots`, then `laserDamage` and the lasers + orbs layer | shots disappear into enemies, enemies die; lasers make them die faster |
| 6 | enemy bullets | `addBullet`, `shootAimed`, `moveBullets`, bullets layer | aimed bullets; graze counts up on the HUD (`playerHit` is still empty, so you can't die yet) |
| 7 | getting hit | `playerHit`, `invulnerable`, the blink in the player layer | a hit costs a life, shakes the screen, you blink for 3 s and can't be hit |
| 8 | bombs and items | `addItem`, `moveItems`, `bombInput`, items layer | A turns all bullets into stars that fly to you; score goes up |
| 9 | game over | `startGameOver`, `gameOverInput`, `buildGameOver` (+ `goYes`, `goArmed` in `__init__`) | lose 3 lives -> continue menu works, "No" restarts |
| 10 | parity check | - | the same 5 situations as section 8.1 give the same numbers as `perf-game` (within 1-2 ms) |

After step 10 your file does everything `perf-game` does, and you wrote all of it. Then go on with section 7 from **step 2**
(on this branch the state switch already exists, so step 2 is just `buildTitle` + `titleInput` and starting in `TITLE`).

### 10.3 When something doesn't work

- **Something appears in the wrong place, or not at all:** FP vs pixels. Positions are FP everywhere except in `draw`, where you `// FP` once.
  A thing at `x = 60` instead of `60 * FP` sits in the top-left corner (60 FP = 3.75 px).
- **Objects swap places / speeds / damage when another one disappears:** a list is missing in a swap-remove block (section 9).
- **Objects vanish that shouldn't, or a loop never ends:** after a swap-remove you did `i += 1`, or you forgot `self.bn = n` (or `sn`, `itn`) after the loop,
  or you used the local `n` in `moveEnemies` (it has to use `self.en`, because `removeEnemy` changes it).
- **Nothing moves:** `dt` not passed in, or `vx * dt // 1000` written as `vx // 1000 * dt` (that's 0 for slow things).
- **Timers fire all at once, or never:** you used `game.runtime()` instead of `self.now`, or started a time field at 0 instead of `-INVULN_MS` / `-BOMB_MS`.
- **MakeCode compile error:** look at the line in the Problems panel; the usual suspects are in section 9 (a missing `List[number]` type on an empty list,
  a field used but not declared in `__init__`, a variable called `img`). Or ask for a local compile check.
- **Stuck on one method:** `git show perf-game:main.py`, find that one method, read it, close it, write yours.
