//  =====================================================================
//   Touhou (EoSD-style) for the Calliope gamekit -- REWRITE SKELETON (branch "perf-rewrite")
// 
//   This is the perf-game design (GUIDE.md) with the game logic taken out, so you can write it yourself.
// 
//   ALREADY DONE (don't need to touch):
//    * the wiring at the bottom: one renderable + one on_update (GUIDE.md section 1)
//    * dt and the game clock self.now (GUIDE.md section 4)
//    * the frame time numbers on the HUD (perfCount + buildHud, GUIDE.md section 8)
//    * the HUD panel itself (score, lives, bombs, power, graze read from the fields in __init__)
//    * the state switch in update() and draw() (PLAYING / TITLE / GAMEOVER, GUIDE.md section 6.7)
//    * the order update() calls things in (GUIDE.md section 5)
// 
//   YOUR PART: every place marked   # INSERT CODE HERE   (Ctrl+F for it). Each one says what goes there.
//   Every method already exists as an empty stub, so this file should compile and run as it is:
//   you get a tan stage, the HUD, and the frame time numbers. Write one stub at a time, compile, test.
//   Suggested order: GUIDE.md section 10.
// 
//   The finished perf-game version of every stub is on the perf-game branch (git show perf-game:main.py)
//   if you get stuck. Peek at one method, not the whole file.
// 
//   On-screen numbers (bottom of the HUD, while SHOW_PERF = True): line 1 is "avg/worst" frame ms over
//   the last 60 frames, line 2 is "update+draw" ms of this file's own code.
//  =====================================================================
let FP = 16
//  fixed point: 16 units = 1 pixel
let STAGE_W = 120
//  the stage is x 0..120, the HUD is x 120..160
let SHOW_PERF = true
//  --- player ---
let PLAYER_SPEED = 80
//  px/s, halved while B (focus) is held
let HIT_R = 3 * FP
//  player is hit when a bullet centre is within 3 px on both axes
let GRAZE_R = 9 * FP
//  ... and grazes it within 9 px
let GRAB_R = 8 * FP
//  items are collected within 8 px
let INVULN_MS = 3000
//  i-frames after a hit
let BOMB_MS = 6000
//  bomb length (also the minimum time between bombs)
let SHOT_MS = 83
//  one volley every 83 ms (EoSD: every 5 frames at 60 fps)
let SHOT_SPEED = 250
//  px/s
let TEST_TIER = 5
//  test value until power -> tier exists (roadmap step 5)
//  tier table (EoSD Marisa B, NOTES.md section 4). Angle 180 = straight up.
let TIER_ANGLES = [[180], [180], [183, 177], [185, 180, 175], [185, 180, 175], [189, 185, 180, 175, 171]]
let TIER_DAMAGE = [[48], [32], [22, 22], [15, 20, 15], [15, 20, 15], [12, 15, 20, 15, 12]]
let TIER_LASER = [0, 3, 3, 4, 5, 6]
//  laser damage per 1/60 s, for each of the 2 lasers (0 = no lasers)
//  --- enemies ---
let ENEMY_HP = 950
let ENEMY_BULLET_SPEED = 30
//  px/s
let WAVE_MS = 1200
//  one test enemy every 1.2 s
let SHOT_HIT_X = 10 * FP
//  player shot hits an enemy when its centre is within 10 px (x) / 12 px (y)
let SHOT_HIT_Y = 12 * FP
let LASER_HIT_X = 11 * FP
//  laser (6 px wide) touches an enemy (16 px wide) within 3 + 8 px
//  route point: [x, y, speed px/s to get there, wait ms after arriving, shoot on arrival 1/0]
//  the enemy starts at point 0 and keeps its last velocity after the last point until it leaves the screen.
let ROUTES = [[[60, -10, 30, 500, 1], [60, 25, 30, 2000, 1], [12, 30, 300, 800, 1], [78, 90, 90, 0, 1], [0, 0, 50, 0, 1]]]
//  --- pool sizes ---
let MAX_BULLETS = 160
let MAX_SHOTS = 48
let MAX_ITEMS = 160
let MAX_ENEMIES = 12
//  --- objects leave the play area 16 px outside the stage ---
let OUT_LO = -16 * FP
let OUT_HI_X = (STAGE_W + 16) * FP
let OUT_HI_Y = 136 * FP
//  enemy states
let MOVING = 0
let WAITING = 1
let LEAVING = 2
//  game states (GUIDE.md section 6.7). Add CLEAR = 3 at roadmap step 8.
let TITLE = 0
let PLAYING = 1
let GAMEOVER = 2
class Game {
    now: number
    lastReal: number
    lastMicros: number
    frames: number
    frameSum: number
    frameMax: number
    updSum: number
    drawSum: number
    perf1: string
    perf2: string
    state: number
    screenImg: Image
    highScore: number
    score: number
    graze: number
    continues: number
    lives: number
    bombs: number
    power: number
    hudChanged: boolean
    lastHud: number
    px: number
    py: number
    focused: boolean
    tier: number
    lastHit: number
    bombStart: number
    nextShot: number
    blockBomb: boolean
    ballImg: Image
    shotImg: Image
    starImg: Image
    orbImg: Image
    laserImg: Image
    hitImg: Image
    skinImg: Image
    enemyImg: Image
    livesImg: Image
    bombsImg: Image
    hudBase: Image
    hudImg: Image
    constructor() {
        //  ---------------- clocks and perf counters (done) ----------------
        this.now = 0
        //  game clock (ms), at most +100 per frame, only advances while PLAYING
        this.lastReal = game.runtime()
        this.lastMicros = control.micros()
        this.frames = 0
        this.frameSum = 0
        this.frameMax = 0
        this.updSum = 0
        this.drawSum = 0
        this.perf1 = ""
        this.perf2 = ""
        //  ---------------- game state (done) ----------------
        //  Starts in PLAYING so the empty skeleton shows the stage. Change it to TITLE once titleInput()
        //  and buildTitle() are written (roadmap step 2), and call self.buildTitle() right after this line.
        this.state = PLAYING
        this.screenImg = assets.image`gameOver`.clone()
        //  the full-screen picture for TITLE / GAMEOVER
        //  ---------------- score / HUD state (done: buildHud reads these) ----------------
        this.highScore = 0
        this.score = 0
        this.graze = 0
        this.continues = 3
        this.lives = 3
        this.bombs = 3
        this.power = 0
        this.hudChanged = true
        //  set this to True whenever one of the numbers above changes
        this.lastHud = -1000
        //  ---------------- player ----------------
        //  INSERT CODE HERE: the player fields. Positions in FP units (GUIDE.md section 4), times in game-clock ms.
        //    px, py        start at 60 * FP, 100 * FP
        //    focused       True while B is held (movePlayer sets it, draw and laserDamage read it)
        //    tier          TEST_TIER for now (later: from power, GUIDE.md 6.5)
        //    lastHit       when the player was last hit. Start at -INVULN_MS, so the game doesn't start with i-frames
        //    bombStart     when the last bomb started. Start at -BOMB_MS, same reason
        //    nextShot      game-clock time of the next volley, start at 0
        //    blockBomb     True = ignore A until it is released (after a continue, A is still held)
        //  (lives, bombs and power are already above, because the HUD reads them)
        this.px = 60 * FP
        this.py = 60 * FP
        this.focused = false
        this.tier = TEST_TIER
        this.lastHit = -INVULN_MS
        this.bombStart = -BOMB_MS
        this.nextShot = 0
        this.blockBomb = false
        //  ---------------- shot velocities per tier (worked out once) ----------------
        //  INSERT CODE HERE: two tables, self.tvx and self.tvy, both List[List[number]]:
        //    for every tier t, for every angle in TIER_ANGLES[t]: the shot's velocity in FP per second.
        //    r = angle * Math.PI / 180;  vx = Math.round(Math.sin(r) * SHOT_SPEED * FP);  vy = same with cos.
        //    sin/cos run here ONCE, never in shoot() (GUIDE.md section 8).
        //    MakeCode needs the type on empty lists:  self.tvx: List[List[number]] = []
        //  ---------------- pools (GUIDE.md section 3) ----------------
        //  Every pool = one count + parallel lists, created at FULL size here and never grown later.
        //  Fill each list with zeros in a loop:  for i in range(MAX_BULLETS): self.bx.append(0)
        //  Type every empty list:  self.bx: List[number] = []     (List[number], never List[int])
        // 
        //  INSERT CODE HERE: enemy bullets.  count self.bn = 0, size MAX_BULLETS
        //    bx, by      position (FP)
        //    bvx, bvy    velocity (FP per second)
        //    bgr         1 once the player grazed this bullet (so each bullet grazes only once)
        // 
        //  INSERT CODE HERE: player shots.  count self.sn = 0, size MAX_SHOTS
        //    sx, sy, svx, svy   like the bullets
        //    sdmg               damage this shot does (from TIER_DAMAGE)
        // 
        //  INSERT CODE HERE: items.  count self.itn = 0, size MAX_ITEMS
        //    ix, iy      position (FP)
        //    itype       0 = star (later: 1 small power, 2 big power, 3 point; GUIDE.md 6.5)
        // 
        //  INSERT CODE HERE: enemies.  count self.en = 0, size MAX_ENEMIES, plus self.nextWave = 0
        //    ex, ey, evx, evy   like the bullets
        //    ehp         hit points left
        //    eroute      which entry of ROUTES it follows
        //    epoint      the route point it is going to / waiting at
        //    estate      MOVING, WAITING or LEAVING
        //    etime       MOVING: when it arrives.  WAITING: when the wait ends.
        //  ---------------- images (looked up once, done) ----------------
        this.ballImg = assets.image`redBall`
        //  8x8   enemy bullet
        this.shotImg = assets.image`marisaShotImage2`
        //  8x8   player shot
        this.starImg = assets.image`starItem`
        //  5x5   star item
        this.orbImg = assets.image`miniHakkero`
        //  8x8   laser orb
        this.laserImg = assets.image`marisaLaser`
        //  6x120 laser
        this.hitImg = assets.image`hitboxImage`
        //  2x2   focus hitbox dot
        this.skinImg = assets.tile`marisa`
        //  16x16 player
        this.enemyImg = assets.tile`marisa`
        //  16x16 enemy (placeholder art)
        this.livesImg = assets.image`livesStar`
        this.bombsImg = assets.image`bombsStar`
        //  (powerItemSmall and powerItemBig also exist, for GUIDE.md 6.5)
        //  HUD: the labels never change, so they are printed once on a base image (done)
        this.hudBase = assets.image`hudBackground`.clone()
        if (!SHOW_PERF) {
            this.hudBase.printCenter("EOMD", 108, 4, image.font5)
        }
        
        this.hudBase.printCenter("HiSc", 10, 9, image.font5)
        this.hudBase.printCenter("Score", 23, 9, image.font5)
        this.hudBase.printCenter("Lives", 35, 9, image.font5)
        this.hudBase.printCenter("Bombs", 53, 9, image.font5)
        this.hudBase.printCenter("Power", 70, 9, image.font5)
        this.hudBase.printCenter("Graze", 88, 9, image.font5)
        this.hudImg = this.hudBase
    }
    
    //  =================================================================
    //   main update, called once per frame (done; the order is GUIDE.md section 5)
    //  =================================================================
    public update() {
        let t0 = control.micros()
        let real = game.runtime()
        let dt = real - this.lastReal
        this.lastReal = real
        if (dt > 100) {
            dt = 100
        }
        
        if (dt < 0) {
            dt = 0
        }
        
        if (this.state == PLAYING) {
            this.now += dt
            this.movePlayer(dt)
            this.bombInput()
            this.shoot()
            this.moveShots(dt)
            this.laserDamage(dt)
            this.moveEnemies(dt)
            this.waves()
            this.moveBullets(dt)
            this.moveItems(dt)
            if (this.lives <= 0) {
                this.startGameOver()
            }
            
        } else if (this.state == TITLE) {
            this.titleInput()
        } else if (this.state == GAMEOVER) {
            this.gameOverInput()
        }
        
        //  rebuild the HUD at most 10 times a second (it is a 40x120 image copy plus some prints)
        if (this.hudChanged && real - this.lastHud >= 100) {
            this.buildHud()
            this.lastHud = real
        }
        
        this.perfCount(t0)
    }
    
    //  =================================================================
    //   player
    //  =================================================================
    public movePlayer(dt: number) {
        //  INSERT CODE HERE: move the player.
        //    1. dx, dy = -1 / 0 / +1 from controller.left/right/up/down.is_pressed()
        //    2. self.focused = controller.B.is_pressed()
        //    3. speed = PLAYER_SPEED * FP, halved if focused;  step = speed * dt // 1000
        //    4. x = px + dx * step, y = py + dy * step, then clamp: x to 4..115 px, y to 6..114 px (times FP!)
        //    5. write them back to self.px / self.py
        //    Diagonal is faster than straight (no sqrt). EoSD does the same thing wrong, so that's fine.
        
    }
    
    public shoot() {
        //  INSERT CODE HERE: fire one volley every SHOT_MS, using the game clock.
        //    1. if self.now < self.nextShot: return
        //    2. self.nextShot += SHOT_MS, and if that is still < now, set it to now.
        //       (Adding instead of "nextShot = now + SHOT_MS" keeps the rate exact when frames are ~26-40 ms long.)
        //    3. take this tier's rows: vxs = self.tvx[self.tier], vys = self.tvy[self.tier], dmgs = TIER_DAMAGE[self.tier]
        //    4. for each k: add a shot at (px, py - 8 px) with vxs[k], vys[k], dmgs[k].
        //       "add" = write into slot self.sn, then self.sn += 1, but only if self.sn < MAX_SHOTS.
        
    }
    
    public bombInput() {
        //  INSERT CODE HERE: A = bomb.
        //    1. if A is NOT pressed: blockBomb = False, return
        //    2. return if blockBomb, or no bombs left, or the last bomb was less than BOMB_MS ago
        //    3. bombs -= 1, bombStart = now, hudChanged = True
        //    4. every enemy bullet becomes a star: for i in 0..bn-1: self.addItem(bx[i], by[i], 0); then bn = 0
        //       (This loops the bullets and adds ITEMS, a different pool, so it's fine. GUIDE.md section 9.)
        
    }
    
    public playerHit() {
        //  INSERT CODE HERE: lives -= 1, bombs = 3 (EoSD refills them), lastHit = now, hudChanged = True,
        //    and scene.camera_shake(2, 300) (draw() already shifts the stage by the camera offset for this).
        
    }
    
    public invulnerable(): boolean {
        //  INSERT CODE HERE: True while less than INVULN_MS since lastHit, OR less than BOMB_MS since bombStart.
        //    Both use self.now. Replace the line below.
        return false
    }
    
    //  =================================================================
    //   player shots: move, leave the screen, hit enemies
    //  =================================================================
    public moveShots(dt: number) {
        //  INSERT CODE HERE: the shots loop (the pattern every pool loop uses, GUIDE.md section 3).
        //    Before the loop: n = self.sn, and local names for the lists (sx = self.sx ...) and for ex, ey, ehp, ne = self.en.
        //    i = 0;  while i < n:
        //      x = sx[i] + svx[i] * dt // 1000   (same for y)
        //      gone = it left the screen: y < OUT_LO or x < OUT_LO or x > OUT_HI_X  (shots only go up)
        //      if not gone: loop the enemies j; the first one with abs(x - ex[j]) <= SHOT_HIT_X and
        //        abs(y - ey[j]) <= SHOT_HIT_Y and ehp[j] > 0  gets  ehp[j] -= sdmg[i], and gone = True, break.
        //        (ehp[j] > 0: a shot shouldn't vanish into an enemy that is already dead this frame.)
        //      if gone:  n -= 1, then copy slot n into slot i for ALL FIVE lists. Don't i += 1.
        //      else:     write x, y back, i += 1
        //    After the loop: self.sn = n
        //    Don't remove dead enemies here. moveEnemies does that, after all the damage (GUIDE.md section 5).
        
    }
    
    public laserDamage(dt: number) {
        //  INSERT CODE HERE: the 2 lasers damage every enemy they touch. No pool, no images: just maths.
        //    1. perFrame = TIER_LASER[self.tier]; if 0, return (tier 0 has no lasers)
        //    2. EoSD hits every 1/60 s, so per frame here:  dmg = (perFrame * 60 * dt + 500) // 1000   (+500 = round)
        //    3. geometry, must match what draw() paints:
        //         unfocused: orbs at px +- 12 px, laser from py - 120 px down to py
        //         focused:   orbs at px +-  5 px, laser from py - 130 px down to py - 10 px
        //       so: off, top, bottom = top + 120 px; lx1 = px - off, lx2 = px + off   (all in FP)
        //    4. for each enemy j: if ey[j] is between top - 8 px and bottom + 8 px:
        //         if abs(ex[j] - lx1) <= LASER_HIT_X: ehp[j] -= dmg;   same for lx2 (an enemy can take both)
        
    }
    
    //  =================================================================
    //   enemies
    //  =================================================================
    public waves() {
        //  INSERT CODE HERE: placeholder stage. If now >= nextWave: nextWave = now + WAVE_MS, spawnEnemy(0).
        //    Replaced by a stage script at roadmap step 6 (GUIDE.md 6.4).
        
    }
    
    public spawnEnemy(route: any) {
        //  INSERT CODE HERE: add one enemy at slot i = self.en (return if the pool is full).
        //    ex/ey = point 0 of ROUTES[route] times FP, evx/evy = 0, ehp = ENEMY_HP, eroute = route, epoint = 0,
        //    self.en = i + 1, then self.startLeg(i) (which heads for point 1).
        
    }
    
    public startLeg(i: any) {
        //  INSERT CODE HERE: send enemy i to its NEXT route point. Runs once per leg, so sqrt is fine here.
        //    1. p = epoint[i] + 1, store it.  If p >= number of points: estate = LEAVING, return
        //       (it keeps its last velocity and flies off the screen; moveEnemies removes it).
        //    2. dx, dy = target point (times FP) - current position;  dist = Math.sqrt(dx*dx + dy*dy), at least 1
        //    3. speed = point's speed * FP, at least 1
        //    4. evx = Math.round(speed * dx / dist), evy the same
        //    5. etime = now + Math.floor(dist * 1000 / speed)   (= when it will get there)
        //    6. estate = MOVING
        
    }
    
    public arrive(i: any) {
        //  INSERT CODE HERE: enemy i reached its route point (moveEnemies calls this when now >= etime).
        //    1. snap ex/ey exactly onto the point (moving with integer steps never lands exactly)
        //    2. if the point's 5th value is 1: self.shootAimed(i)   (later: a pattern number, GUIDE.md 6.3)
        //    3. if the point's wait (4th value) > 0: estate = WAITING, etime = now + wait
        //       else: self.startLeg(i) straight away
        
    }
    
    public shootAimed(i: any) {
        //  INSERT CODE HERE: one bullet from enemy i towards the player at ENEMY_BULLET_SPEED.
        //    dx, dy = player - enemy; dist = Math.sqrt(...); if dist < 1 shoot straight down (vx 0, vy = speed).
        //    else vx = Math.round(speed * dx / dist), vy the same;  self.addBullet(ex[i], ey[i], vx, vy)
        
    }
    
    public shootRing(x: any, y: any, count: any, speed: any, offsetDeg: any) {
        //  INSERT CODE HERE (roadmap step 3, not needed for the first version): GUIDE.md 6.1.
        //    count bullets spread evenly around a circle, speed in px/s. 0 degrees = straight down.
        
    }
    
    public moveEnemies(dt: number) {
        //  INSERT CODE HERE: the enemies loop. i = 0; while i < self.en:
        //    remove = False
        //    if ehp[i] <= 0: remove = True   (killed: score and drops go here later, GUIDE.md 6.5)
        //    elif WAITING:  if now >= etime[i]: startLeg(i)
        //    else (MOVING or LEAVING): move by evx/evy * dt // 1000, then
        //         MOVING:  if now >= etime[i]: arrive(i)
        //         LEAVING: remove = it is outside OUT_LO .. OUT_HI_X / OUT_HI_Y
        //    if remove: self.removeEnemy(i)  (and don't i += 1)   else: i += 1
        //    This loop uses self.en directly (not a local n), because removeEnemy changes it.
        //    Enemy touching the player (GUIDE.md 6.9) goes at the end of this method later.
        
    }
    
    public removeEnemy(i: any) {
        //  INSERT CODE HERE: swap-remove enemy i. self.en -= 1, then copy slot en into slot i
        //    for ALL NINE enemy lists (ex ey evx evy ehp eroute epoint estate etime).
        //    Every list you ever add to the enemy pool (etype ...) has to be added here too.
        
    }
    
    //  =================================================================
    //   enemy bullets: move, leave the screen, hit / graze the player
    //  =================================================================
    public addBullet(x: any, y: any, vx: any, vy: any) {
        //  INSERT CODE HERE: if bn < MAX_BULLETS: write slot bn (bgr = 0!), bn += 1. Full pool = bullet skipped.
        
    }
    
    public moveBullets(dt: number) {
        //  INSERT CODE HERE: the bullets loop. This is the hottest loop in the game (up to 160 per frame):
        //    use local names for everything, no self. inside the loop except playerHit / graze / hudChanged.
        //    0. if a bomb is running (now - bombStart < BOMB_MS): bn = 0 and return (bullets fired during a bomb vanish)
        //    1. before the loop: n = self.bn, local lists, px, py, canHit = not self.invulnerable()
        //    2. per bullet: move; gone = outside OUT_LO .. OUT_HI_X / OUT_HI_Y
        //       if not gone: dx = abs(x - px), dy = abs(y - py)
        //         if dx <= GRAZE_R and dy <= GRAZE_R:          (cheap test first: most bullets are far away)
        //           if canHit and dx <= HIT_R and dy <= HIT_R: gone = True, canHit = False, self.playerHit()
        //           elif bgr[i] == 0: bgr[i] = 1, graze += 1, hudChanged = True
        //       canHit = False after a hit, so two bullets in the same frame can't take 2 lives.
        //    3. gone: swap-remove (ALL FIVE lists), don't i += 1.  else: write back, i += 1
        //    4. self.bn = n
        //    Never call addBullet from inside this loop (GUIDE.md section 9).
        
    }
    
    //  =================================================================
    //   items
    //  =================================================================
    public addItem(x: any, y: any, kind: any) {
        //  INSERT CODE HERE: same as addBullet, for the item pool (ix, iy, itype, count itn).
        
    }
    
    public moveItems(dt: number) {
        //  INSERT CODE HERE: items fly to the player at 200 px/s and are collected within GRAB_R.
        //    step = 200 * FP * dt // 1000 (same for all items, work it out before the loop)
        //    per item: dx, dy = player - item;  dist = abs(dx) + abs(dy)   (no sqrt: "roughly towards" is enough)
        //      collected if dist <= step, or both abs(dx) and abs(dy) <= GRAB_R:
        //        star (itype 0): score += 5;  hudChanged = True;  swap-remove (3 lists), don't i += 1
        //      else: ix += step * dx // dist, iy the same; i += 1
        //    Falling items come later (GUIDE.md 6.5).
        
    }
    
    //  =================================================================
    //   screens: title and game over (GUIDE.md section 6.7)
    //   Each screen is ONE picture in self.screenImg, rebuilt only when something on it changes.
    //  =================================================================
    public buildTitle() {
        //  INSERT CODE HERE (roadmap step 2): build the title picture once.
        //    t = assets.image("gameOver").clone()  (or your own 160x120 image), print_center a title and "A = start",
        //    then self.screenImg = t.  Never name the variable img (MakeCode clash, GUIDE.md section 9).
        
    }
    
    public titleInput() {
        //  INSERT CODE HERE (roadmap step 2): when A is pressed: state = PLAYING, blockBomb = True
        //    (A is still held, so the first frame of play shouldn't bomb), hudChanged = True.
        
    }
    
    public startGameOver() {
        //  INSERT CODE HERE: state = GAMEOVER, goYes = (continues > 0), goArmed = False, buildGameOver().
        //    goYes / goArmed are new fields: declare them in __init__.
        //    goArmed: ignore A until it has been released once, so the bomb button that was held doesn't confirm.
        
    }
    
    public gameOverInput() {
        //  INSERT CODE HERE: the continue menu.
        //    A released -> goArmed = True
        //    up/down (only if continues > 0) switch goYes, and buildGameOver() again ONLY when it changed
        //    A pressed and goArmed:
        //      yes: continues -= 1, lives = 3, bombs = 3, lastHit = now (i-frames), bn = 0, blockBomb = True,
        //           state = PLAYING, hudChanged = True
        //      no:  game.reset()  (restarts the whole program, so back to the title)
        
    }
    
    public buildGameOver() {
        //  INSERT CODE HERE: build the game over picture into self.screenImg (start from assets.image("gameOver").clone()).
        //    "Game Over" (font12, colour 2), then either "Continue ?", "<n> Left", "> Yes <" / "No" (selected one colour 5)
        //    or "No continues" / "A = restart". Positions perf-game used: y = 10, 45, 55, 70, 80.
        
    }
    
    //  =================================================================
    //   HUD and perf numbers (done)
    //  =================================================================
    public buildHud() {
        let k: number;
        let h = this.hudBase.clone()
        h.printCenter("" + this.highScore, 17, 10, image.font5)
        h.printCenter("" + this.score, 29, 10, image.font5)
        for (k = 0; k < this.lives; k++) {
            h.drawTransparentImage(this.livesImg, 7 + k * 9, 42)
        }
        for (k = 0; k < this.bombs; k++) {
            h.drawTransparentImage(this.bombsImg, 7 + k * 9, 60)
        }
        h.fillRect(6, 78, Math.idiv(28 * this.power, 128), 8, 9)
        h.printCenter("" + (this.power < 128 ? this.power : " max") + "  ", 79, 10, image.font5)
        h.printCenter("" + this.graze, 95, 10, image.font5)
        if (SHOW_PERF) {
            h.printCenter(this.perf1, 101, 1, image.font5)
            h.printCenter(this.perf2, 108, 1, image.font5)
        }
        
        this.hudImg = h
        this.hudChanged = false
    }
    
    public perfCount(t0: number) {
        //  How this measures (GUIDE.md section 8.1):
        //    frame time = time between the START of the previous update() and the start of this one,
        //                 so it contains everything: engine, our update, our draw, sending to the LCD, waiting.
        //    update ms  = start of update() to here.    draw ms = summed up inside draw().
        let t1 = control.micros()
        let gap = t0 - this.lastMicros
        this.lastMicros = t0
        if (gap < 0) {
            gap = 0
        }
        
        this.frameSum += gap
        if (gap > this.frameMax) {
            this.frameMax = gap
        }
        
        this.updSum += t1 - t0
        this.frames += 1
        if (this.frames >= 60) {
            if (SHOW_PERF) {
                //  line 1: avg/worst frame ms.  line 2: update ms + draw ms (this file's own code)
                this.perf1 = "" + Math.idiv(this.frameSum, 60000) + "/" + ("" + Math.idiv(this.frameMax, 1000))
                this.perf2 = "" + Math.idiv(this.updSum, 60000) + "+" + ("" + Math.idiv(this.drawSum, 60000))
                this.hudChanged = true
            }
            
            this.frames = 0
            this.frameSum = 0
            this.frameMax = 0
            this.updSum = 0
            this.drawSum = 0
        }
        
    }
    
    //  =================================================================
    //   drawing: everything, once per frame, back to front (frame and HUD done, layers are yours)
    //  =================================================================
    public draw(target: Image, camera: scene.Camera) {
        let ox: number;
        let oy: number;
        let t0 = control.micros()
        if (this.state == PLAYING) {
            //  camera shake moves the stage (not the HUD): subtract these from every stage x / y
            ox = camera.drawOffsetX
            oy = camera.drawOffsetY
        } else {
            //  INSERT CODE HERE: the stage layers, in this order (later = on top). Screen pixel = FP value // FP.
            //    Every object image is drawn centred: x // FP - (half its width) - ox.
            //    Pool loops: local names, i = 0, while i < n: target.draw_transparent_image(...), i += 1
            // 
            //    1. player position in pixels: px = self.px // FP - ox, py = self.py // FP - oy
            //    2. lasers + orbs, only if TIER_LASER[self.tier] > 0 (same geometry as laserDamage):
            //         unfocused: off 12, laser top py - 120, orbs at y py.   focused: off 5, top py - 130, orbs at py - 10
            //         left laser:  target.draw_image(self.laserImg, px - off - 3, top)   (draw_image, not transparent:
            //         right laser: target.draw_image(self.laserImg, px + off - 3, top)    the laser has no see-through pixels)
            //         orbs:        target.draw_transparent_image(self.orbImg, px - off - 4, orbY - 4), and px + off - 4
            //    3. player shots     shotImg, half size 4
            //    4. items            starImg, half size 2
            //    5. player           skinImg at px - 8, py - 8. While invulnerable after a hit, blink:
            //                        since = now - lastHit; draw if since >= INVULN_MS or (since // 250) % 2 == 1
            //    6. enemies          enemyImg, half size 8
            //    7. enemy bullets    ballImg, half size 4  (on top so you can always see them)
            //    8. hitbox dot       hitImg at px - 1, py - 1, only while focused
            //  draw() also runs in the frame the game switches state: only read fields, never change them here.
            //  TITLE / GAMEOVER: one pre-built picture (buildTitle / buildGameOver), the stage is not drawn
            target.drawImage(this.screenImg, 0, 0)
        }
        
        target.drawImage(this.hudImg, 120, 0)
        this.drawSum += control.micros() - t0
    }
    
}

let G = new Game()
scene.setBackgroundColor(6)
scene.createRenderable(0, function drawAll(target: Image, camera: scene.Camera) {
    G.draw(target, camera)
})
game.onUpdate(function onUpdate() {
    G.update()
})
