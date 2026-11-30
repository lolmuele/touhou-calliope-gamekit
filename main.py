# =====================================================================
#  Touhou (EoSD-style) for the Calliope gamekit -- PERFORMANCE BUILD (branch "perf-game")
#
#  Same game as master (same enemy, route, tiers, lasers, bombs, stars, HUD, game over), rebuilt around what the
#  hardware benchmarks proved (NOTES.md section 7):
#
#   * There are NO sprites and NO overlap handlers. Everything (player, shots, lasers, enemies, enemy bullets,
#     items, HUD, game over screen) is plain numbers in lists, drawn by ONE renderable (drawAll at the bottom).
#     Sprites cost ~1 ms each per frame on the device once the frame is busy, overlap handlers ~7-8 ms on their own;
#     non-sprite bullets cost ~0.07 ms each (benchmark v5).
#   * Positions are integers in 1/16 px ("FP" units) so all per-frame maths is integer maths.
#     Velocities are in 1/16 px per second. Moving: x += vx * dt // 1000.
#   * Every object list is a "pool" with a count: live objects are always at index 0 .. count-1. Removing object i
#     copies the LAST live object into slot i (swap-remove), so nothing is ever created or deleted while playing.
#   * Collisions are simple box tests written by hand (abs(dx) <= r and abs(dy) <= r).
#   * One game clock (self.now) that advances at most 100 ms per frame is used for every timer (firing, spawning,
#     routes, bombs, invulnerability), so the game slows down evenly instead of enemies piling up.
#   * Enemies compute their velocity once per route leg (no per-frame float maths).
#
#  On-screen numbers (bottom of the HUD, in place of "EOMD", while SHOW_PERF = True): line 1 is "avg/worst" frame ms
#  over the last 60 frames, line 2 is "update+draw" ms of this file's own code. Set SHOW_PERF = False to get "EOMD" back.
# =====================================================================

FP = 16                     # fixed point: 16 units = 1 pixel
STAGE_W = 120               # the stage is x 0..120, the HUD is x 120..160
SHOW_PERF = True

# --- player ---
PLAYER_SPEED = 80           # px/s, halved while B (focus) is held
HIT_R = 3 * FP              # player is hit when a bullet centre is within 3 px on both axes
GRAZE_R = 9 * FP            # ... and grazes it within 9 px
GRAB_R = 8 * FP             # items are collected within 8 px
INVULN_MS = 3000            # i-frames after a hit
BOMB_MS = 6000              # bomb length (also the minimum time between bombs). One constant for everything.
SHOT_MS = 83                # one volley every 83 ms (EoSD: every 5 frames at 60 fps)
SHOT_SPEED = 250            # px/s
TEST_TIER = 5               # test value, like master (should come from power later)

# tier table (EoSD Marisa B, NOTES.md section 4). Angle 180 = straight up.
TIER_ANGLES = [[180], [180], [183, 177], [185, 180, 175], [185, 180, 175], [189, 185, 180, 175, 171]]
TIER_DAMAGE = [[48], [32], [22, 22], [15, 20, 15], [15, 20, 15], [12, 15, 20, 15, 12]]
TIER_LASER = [0, 3, 3, 4, 5, 6]     # laser damage per 1/60 s, for each of the 2 lasers (0 = no lasers)

# --- enemies ---
ENEMY_HP = 950
ENEMY_BULLET_SPEED = 30     # px/s
WAVE_MS = 1200              # one test enemy every 1.2 s
SHOT_HIT_X = 10 * FP        # player shot hits an enemy when its centre is within 10 px (x) / 12 px (y)
SHOT_HIT_Y = 12 * FP
LASER_HIT_X = 11 * FP       # laser (6 px wide) touches an enemy (16 px wide) within 3 + 8 px
# route point: [x, y, speed px/s to get there, wait ms after arriving, shoot on arrival 1/0]
# the enemy starts at point 0 and keeps its last velocity after the last point until it leaves the screen.
ROUTES = [[[60, -10, 30, 500, 1], [60, 25, 30, 2000, 1], [12, 30, 300, 800, 1], [78, 90, 90, 0, 1], [0, 0, 50, 0, 1]]]

# --- pool sizes ---
MAX_BULLETS = 160
MAX_SHOTS = 48
MAX_ITEMS = 160
MAX_ENEMIES = 12

# --- objects leave the play area 16 px outside the stage ---
OUT_LO = -16 * FP
OUT_HI_X = (STAGE_W + 16) * FP
OUT_HI_Y = 136 * FP

# enemy states
MOVING = 0
WAITING = 1
LEAVING = 2


class Game:
    def __init__(self):
        # ---------------- clocks and perf counters ----------------
        self.now = 0                    # game clock (ms), at most +100 per frame
        self.lastReal = game.runtime()
        self.lastMicros = control.micros()
        self.frames = 0
        self.frameSum = 0
        self.frameMax = 0
        self.updSum = 0
        self.drawSum = 0
        self.perf1 = ""
        self.perf2 = ""

        # ---------------- player ----------------
        self.px = 60 * FP
        self.py = 100 * FP
        self.focused = False
        self.tier = TEST_TIER
        self.power = 0
        self.lives = 3
        self.bombs = 3
        self.lastHit = -INVULN_MS
        self.bombStart = -BOMB_MS
        self.nextShot = 0
        self.blockBomb = False

        # ---------------- score / HUD state ----------------
        self.highScore = 0
        self.score = 0
        self.graze = 0
        self.continues = 3
        self.hudChanged = True
        self.lastHud = -1000
        self.gameOverActive = False
        self.goYes = False
        self.goArmed = False

        # ---------------- shot velocities per tier (worked out once) ----------------
        self.tvx: List[List[number]] = []
        self.tvy: List[List[number]] = []
        for t in range(len(TIER_ANGLES)):
            rowx: List[number] = []
            rowy: List[number] = []
            for a in TIER_ANGLES[t]:
                r = a * Math.PI / 180
                rowx.append(Math.round(Math.sin(r) * SHOT_SPEED * FP))
                rowy.append(Math.round(Math.cos(r) * SHOT_SPEED * FP))
            self.tvx.append(rowx)
            self.tvy.append(rowy)

        # ---------------- enemy bullets pool ----------------
        self.bn = 0
        self.bx: List[number] = []
        self.by: List[number] = []
        self.bvx: List[number] = []
        self.bvy: List[number] = []
        self.bgr: List[number] = []     # 1 once the player grazed this bullet
        for i in range(MAX_BULLETS):
            self.bx.append(0)
            self.by.append(0)
            self.bvx.append(0)
            self.bvy.append(0)
            self.bgr.append(0)

        # ---------------- player shots pool ----------------
        self.sn = 0
        self.sx: List[number] = []
        self.sy: List[number] = []
        self.svx: List[number] = []
        self.svy: List[number] = []
        self.sdmg: List[number] = []
        for i in range(MAX_SHOTS):
            self.sx.append(0)
            self.sy.append(0)
            self.svx.append(0)
            self.svy.append(0)
            self.sdmg.append(0)

        # ---------------- items pool (0 = star; power/point items later) ----------------
        self.itn = 0
        self.ix: List[number] = []
        self.iy: List[number] = []
        self.itype: List[number] = []
        for i in range(MAX_ITEMS):
            self.ix.append(0)
            self.iy.append(0)
            self.itype.append(0)

        # ---------------- enemies pool ----------------
        self.en = 0
        self.nextWave = 0
        self.ex: List[number] = []
        self.ey: List[number] = []
        self.evx: List[number] = []
        self.evy: List[number] = []
        self.ehp: List[number] = []
        self.eroute: List[number] = []  # index into ROUTES
        self.epoint: List[number] = []  # route point it is going to / waiting at
        self.estate: List[number] = []  # MOVING, WAITING, LEAVING
        self.etime: List[number] = []   # MOVING: when it arrives, WAITING: when the wait ends
        for i in range(MAX_ENEMIES):
            self.ex.append(0)
            self.ey.append(0)
            self.evx.append(0)
            self.evy.append(0)
            self.ehp.append(0)
            self.eroute.append(0)
            self.epoint.append(0)
            self.estate.append(0)
            self.etime.append(0)

        # ---------------- images (looked up once) ----------------
        self.ballImg = assets.image("redBall")              # 8x8
        self.shotImg = assets.image("marisaShotImage2")     # 8x8
        self.starImg = assets.image("starItem")             # 5x5
        self.orbImg = assets.image("miniHakkero")           # 8x8
        self.laserImg = assets.image("marisaLaser")         # 6x120
        self.hitImg = assets.image("hitboxImage")           # 2x2
        self.skinImg = assets.tile("marisa")                # 16x16
        self.enemyImg = assets.tile("marisa")               # 16x16
        self.livesImg = assets.image("livesStar")
        self.bombsImg = assets.image("bombsStar")

        # HUD: the labels never change, so they are printed once on a base image
        self.hudBase = assets.image("hudBackground").clone()
        if not SHOW_PERF:
            self.hudBase.print_center("EOMD", y=108, color=4, font=image.font5)
        self.hudBase.print_center("HiSc", y=10, color=9, font=image.font5)
        self.hudBase.print_center("Score", y=23, color=9, font=image.font5)
        self.hudBase.print_center("Lives", y=35, color=9, font=image.font5)
        self.hudBase.print_center("Bombs", y=53, color=9, font=image.font5)
        self.hudBase.print_center("Power", y=70, color=9, font=image.font5)
        self.hudBase.print_center("Graze", y=88, color=9, font=image.font5)
        self.hudImg = self.hudBase
        self.goImg = assets.image("gameOver").clone()

    # =================================================================
    #  main update, called once per frame
    # =================================================================
    def update(self):
        t0 = control.micros()
        real = game.runtime()
        dt = real - self.lastReal
        self.lastReal = real
        if dt > 100:
            dt = 100
        if dt < 0:
            dt = 0

        if self.gameOverActive:
            self.gameOverInput()
        else:
            self.now += dt
            self.movePlayer(dt)
            self.bombInput()
            self.shoot()
            self.moveShots(dt)
            self.laserDamage(dt)
            self.moveEnemies(dt)
            self.waves()
            self.moveBullets(dt)
            self.moveItems(dt)
            if self.lives <= 0:
                self.startGameOver()

        # rebuild the HUD at most 10 times a second (it is a 40x120 image copy plus some prints)
        if self.hudChanged and real - self.lastHud >= 100:
            self.buildHud()
            self.lastHud = real

        self.perfCount(t0)

    # =================================================================
    #  player
    # =================================================================
    def movePlayer(self, dt: int):
        dx = 0
        dy = 0
        if controller.up.is_pressed():
            dy -= 1
        if controller.down.is_pressed():
            dy += 1
        if controller.left.is_pressed():
            dx -= 1
        if controller.right.is_pressed():
            dx += 1
        self.focused = controller.B.is_pressed()
        speed = PLAYER_SPEED * FP
        if self.focused:
            speed = speed // 2
        step = speed * dt // 1000
        x = self.px + dx * step
        y = self.py + dy * step
        if x < 4 * FP:
            x = 4 * FP
        if x > 115 * FP:
            x = 115 * FP
        if y < 6 * FP:
            y = 6 * FP
        if y > 114 * FP:
            y = 114 * FP
        self.px = x
        self.py = y

    def shoot(self):
        if self.now < self.nextShot:
            return
        # add to the time instead of setting it to now, so the average rate stays exact at 40 ms frames
        self.nextShot += SHOT_MS
        if self.nextShot < self.now:
            self.nextShot = self.now
        vxs = self.tvx[self.tier]
        vys = self.tvy[self.tier]
        dmgs = TIER_DAMAGE[self.tier]
        x = self.px
        y = self.py - 8 * FP
        for k in range(len(vxs)):
            n = self.sn
            if n < MAX_SHOTS:
                self.sx[n] = x
                self.sy[n] = y
                self.svx[n] = vxs[k]
                self.svy[n] = vys[k]
                self.sdmg[n] = dmgs[k]
                self.sn = n + 1

    def bombInput(self):
        if not controller.A.is_pressed():
            self.blockBomb = False
            return
        if self.blockBomb or self.bombs <= 0 or self.now - self.bombStart < BOMB_MS:
            return
        self.bombs -= 1
        self.bombStart = self.now
        self.hudChanged = True
        # every enemy bullet becomes a star that flies to the player
        i = 0
        while i < self.bn:
            self.addItem(self.bx[i], self.by[i], 0)
            i += 1
        self.bn = 0

    def playerHit(self):
        self.lives -= 1
        self.bombs = 3          # this is how EoSD works
        self.lastHit = self.now
        self.hudChanged = True
        scene.camera_shake(2, 300)

    def invulnerable(self):
        return self.now - self.lastHit < INVULN_MS or self.now - self.bombStart < BOMB_MS

    # =================================================================
    #  player shots: move, leave the screen, hit enemies
    # =================================================================
    def moveShots(self, dt: int):
        n = self.sn
        sx = self.sx
        sy = self.sy
        svx = self.svx
        svy = self.svy
        sdmg = self.sdmg
        ne = self.en
        ex = self.ex
        ey = self.ey
        ehp = self.ehp
        i = 0
        while i < n:
            x = sx[i] + svx[i] * dt // 1000
            y = sy[i] + svy[i] * dt // 1000
            gone = y < OUT_LO or x < OUT_LO or x > OUT_HI_X
            if not gone:
                j = 0
                while j < ne:
                    if abs(x - ex[j]) <= SHOT_HIT_X and abs(y - ey[j]) <= SHOT_HIT_Y and ehp[j] > 0:
                        ehp[j] -= sdmg[i]
                        gone = True
                        break
                    j += 1
            if gone:
                # swap-remove: the last shot moves into slot i and is handled next
                n -= 1
                sx[i] = sx[n]
                sy[i] = sy[n]
                svx[i] = svx[n]
                svy[i] = svy[n]
                sdmg[i] = sdmg[n]
            else:
                sx[i] = x
                sy[i] = y
                i += 1
        self.sn = n

    def laserDamage(self, dt: int):
        # unfocused: orbs at +-12 px, lasers from py-120 to py.  focused: orbs at +-5 px, lasers from py-130 to py-10
        perFrame = TIER_LASER[self.tier]
        if perFrame == 0:
            return
        # EoSD applies the laser damage every 1/60 s, so dps = perFrame * 60. Here: dps * dt / 1000, rounded.
        dmg = (perFrame * 60 * dt + 500) // 1000
        if self.focused:
            off = 5 * FP
            top = self.py - 130 * FP
        else:
            off = 12 * FP
            top = self.py - 120 * FP
        bottom = top + 120 * FP
        lx1 = self.px - off
        lx2 = self.px + off
        ex = self.ex
        ey = self.ey
        ehp = self.ehp
        j = 0
        while j < self.en:
            y = ey[j]
            if y >= top - 8 * FP and y <= bottom + 8 * FP:
                if abs(ex[j] - lx1) <= LASER_HIT_X:
                    ehp[j] -= dmg
                if abs(ex[j] - lx2) <= LASER_HIT_X:
                    ehp[j] -= dmg
            j += 1

    # =================================================================
    #  enemies
    # =================================================================
    def waves(self):
        if self.now >= self.nextWave:
            self.nextWave = self.now + WAVE_MS
            self.spawnEnemy(0)

    def spawnEnemy(self, route: int):
        i = self.en
        if i >= MAX_ENEMIES:
            return
        pts = ROUTES[route]
        self.en = i + 1
        self.ex[i] = pts[0][0] * FP
        self.ey[i] = pts[0][1] * FP
        self.evx[i] = 0
        self.evy[i] = 0
        self.ehp[i] = ENEMY_HP
        self.eroute[i] = route
        self.epoint[i] = 0
        self.startLeg(i)

    def startLeg(self, i: int):
        # go to the next route point: work out the velocity and the arrival time ONCE
        pts = ROUTES[self.eroute[i]]
        p = self.epoint[i] + 1
        self.epoint[i] = p
        if p >= len(pts):
            self.estate[i] = LEAVING        # keep the last velocity until it leaves the screen
            return
        dx = pts[p][0] * FP - self.ex[i]
        dy = pts[p][1] * FP - self.ey[i]
        dist = Math.sqrt(dx * dx + dy * dy)
        if dist < 1:
            dist = 1
        speed = pts[p][2] * FP
        if speed < 1:
            speed = 1
        self.evx[i] = Math.round(speed * dx / dist)
        self.evy[i] = Math.round(speed * dy / dist)
        self.etime[i] = self.now + Math.floor(dist * 1000 / speed)
        self.estate[i] = MOVING

    def arrive(self, i: int):
        pts = ROUTES[self.eroute[i]]
        pt = pts[self.epoint[i]]
        self.ex[i] = pt[0] * FP             # snap exactly onto the point
        self.ey[i] = pt[1] * FP
        if pt[4] == 1:
            self.shootAimed(i)
        if pt[3] > 0:
            self.estate[i] = WAITING
            self.etime[i] = self.now + pt[3]
        else:
            self.startLeg(i)

    def shootAimed(self, i: int):
        dx = self.px - self.ex[i]
        dy = self.py - self.ey[i]
        dist = Math.sqrt(dx * dx + dy * dy)
        if dist < 1:
            self.addBullet(self.ex[i], self.ey[i], 0, ENEMY_BULLET_SPEED * FP)
        else:
            speed = ENEMY_BULLET_SPEED * FP
            self.addBullet(self.ex[i], self.ey[i], Math.round(speed * dx / dist), Math.round(speed * dy / dist))

    def moveEnemies(self, dt: int):
        now = self.now
        i = 0
        while i < self.en:
            remove = False
            if self.ehp[i] <= 0:
                remove = True               # killed (drops and score go here later)
            else:
                state = self.estate[i]
                if state == WAITING:
                    if now >= self.etime[i]:
                        self.startLeg(i)
                else:
                    self.ex[i] += self.evx[i] * dt // 1000
                    self.ey[i] += self.evy[i] * dt // 1000
                    if state == MOVING:
                        if now >= self.etime[i]:
                            self.arrive(i)
                    else:
                        x = self.ex[i]
                        y = self.ey[i]
                        remove = x < OUT_LO or x > OUT_HI_X or y < OUT_LO or y > OUT_HI_Y
            if remove:
                self.removeEnemy(i)
            else:
                i += 1

    def removeEnemy(self, i: int):
        n = self.en - 1
        self.en = n
        self.ex[i] = self.ex[n]
        self.ey[i] = self.ey[n]
        self.evx[i] = self.evx[n]
        self.evy[i] = self.evy[n]
        self.ehp[i] = self.ehp[n]
        self.eroute[i] = self.eroute[n]
        self.epoint[i] = self.epoint[n]
        self.estate[i] = self.estate[n]
        self.etime[i] = self.etime[n]

    # =================================================================
    #  enemy bullets: move, leave the screen, hit / graze the player
    # =================================================================
    def addBullet(self, x: int, y: int, vx: int, vy: int):
        n = self.bn
        if n < MAX_BULLETS:
            self.bx[n] = x
            self.by[n] = y
            self.bvx[n] = vx
            self.bvy[n] = vy
            self.bgr[n] = 0
            self.bn = n + 1

    def moveBullets(self, dt: int):
        if self.now - self.bombStart < BOMB_MS:
            self.bn = 0                     # bullets fired during a bomb vanish
            return
        n = self.bn
        bx = self.bx
        by = self.by
        bvx = self.bvx
        bvy = self.bvy
        bgr = self.bgr
        px = self.px
        py = self.py
        canHit = not self.invulnerable()
        i = 0
        while i < n:
            x = bx[i] + bvx[i] * dt // 1000
            y = by[i] + bvy[i] * dt // 1000
            gone = x < OUT_LO or x > OUT_HI_X or y < OUT_LO or y > OUT_HI_Y
            if not gone:
                dx = abs(x - px)
                dy = abs(y - py)
                if dx <= GRAZE_R and dy <= GRAZE_R:
                    if canHit and dx <= HIT_R and dy <= HIT_R:
                        gone = True
                        canHit = False
                        self.playerHit()
                    elif bgr[i] == 0:
                        bgr[i] = 1
                        self.graze += 1
                        self.hudChanged = True
            if gone:
                n -= 1
                bx[i] = bx[n]
                by[i] = by[n]
                bvx[i] = bvx[n]
                bvy[i] = bvy[n]
                bgr[i] = bgr[n]
            else:
                bx[i] = x
                by[i] = y
                i += 1
        self.bn = n

    # =================================================================
    #  items: fly to the player at 200 px/s, collected within GRAB_R
    # =================================================================
    def addItem(self, x: int, y: int, kind: int):
        n = self.itn
        if n < MAX_ITEMS:
            self.ix[n] = x
            self.iy[n] = y
            self.itype[n] = kind
            self.itn = n + 1

    def moveItems(self, dt: int):
        n = self.itn
        if n == 0:
            return
        ix = self.ix
        iy = self.iy
        it = self.itype
        px = self.px
        py = self.py
        step = 200 * FP * dt // 1000
        i = 0
        while i < n:
            dx = px - ix[i]
            dy = py - iy[i]
            dist = abs(dx) + abs(dy)        # no square root needed for "fly roughly towards the player"
            if dist <= step or (abs(dx) <= GRAB_R and abs(dy) <= GRAB_R):
                if it[i] == 0:
                    self.score += 5
                self.hudChanged = True
                n -= 1
                ix[i] = ix[n]
                iy[i] = iy[n]
                it[i] = it[n]
            else:
                ix[i] = ix[i] + step * dx // dist
                iy[i] = iy[i] + step * dy // dist
                i += 1
        self.itn = n

    # =================================================================
    #  game over / continue
    # =================================================================
    def startGameOver(self):
        self.gameOverActive = True
        self.goYes = self.continues > 0
        self.goArmed = False                # wait until A is released, so a held bomb button doesn't confirm
        self.buildGameOver()

    def gameOverInput(self):
        a = controller.A.is_pressed()
        if not a:
            self.goArmed = True
        if self.continues > 0:
            if controller.up.is_pressed() and not self.goYes:
                self.goYes = True
                self.buildGameOver()
            elif controller.down.is_pressed() and self.goYes:
                self.goYes = False
                self.buildGameOver()
        if a and self.goArmed:
            if self.goYes and self.continues > 0:
                self.continues -= 1
                self.lives = 3
                self.bombs = 3
                self.lastHit = self.now     # i-frames after continuing
                self.bn = 0
                self.blockBomb = True       # A is still held: don't bomb right away
                self.gameOverActive = False
                self.hudChanged = True
            else:
                game.reset()

    def buildGameOver(self):
        img2 = assets.image("gameOver").clone()
        img2.print_center("Game Over", y=10, color=2, font=image.font12)
        if self.continues > 0:
            img2.print_center("Continue ?", y=45, color=1, font=image.font8)
            img2.print_center(str(self.continues) + " Left", y=55, color=1, font=image.font8)
            if self.goYes:
                img2.print_center("> Yes <", y=70, color=5, font=image.font8)
                img2.print_center("No", y=80, color=2, font=image.font8)
            else:
                img2.print_center("Yes", y=70, color=2, font=image.font8)
                img2.print_center("> No <", y=80, color=5, font=image.font8)
        else:
            img2.print_center("No continues", y=55, color=1, font=image.font8)
            img2.print_center("A = restart", y=75, color=5, font=image.font8)
        self.goImg = img2

    # =================================================================
    #  HUD and perf numbers
    # =================================================================
    def buildHud(self):
        h = self.hudBase.clone()
        h.print_center(str(self.highScore), y=17, color=10, font=image.font5)
        h.print_center(str(self.score), y=29, color=10, font=image.font5)
        for k in range(self.lives):
            h.draw_transparent_image(self.livesImg, 7 + k * 9, 42)
        for k in range(self.bombs):
            h.draw_transparent_image(self.bombsImg, 7 + k * 9, 60)
        h.fill_rect(6, 78, 28 * self.power // 128, 8, 9)
        h.print_center(str(self.power if self.power < 128 else " max") + "  ", y=79, color=10, font=image.font5)
        h.print_center(str(self.graze), y=95, color=10, font=image.font5)
        if SHOW_PERF:
            h.print_center(self.perf1, y=101, color=1, font=image.font5)
            h.print_center(self.perf2, y=108, color=1, font=image.font5)
        self.hudImg = h
        self.hudChanged = False

    def perfCount(self, t0: int):
        t1 = control.micros()
        gap = t0 - self.lastMicros
        self.lastMicros = t0
        if gap < 0:
            gap = 0
        self.frameSum += gap
        if gap > self.frameMax:
            self.frameMax = gap
        self.updSum += t1 - t0
        self.frames += 1
        if self.frames >= 60:
            if SHOW_PERF:
                # line 1: avg/worst frame ms.  line 2: update ms + draw ms (this file's own code)
                self.perf1 = str(self.frameSum // 60000) + "/" + str(self.frameMax // 1000)
                self.perf2 = str(self.updSum // 60000) + "+" + str(self.drawSum // 60000)
                self.hudChanged = True
            self.frames = 0
            self.frameSum = 0
            self.frameMax = 0
            self.updSum = 0
            self.drawSum = 0

    # =================================================================
    #  drawing: everything, once per frame, in this order (back to front)
    # =================================================================
    def draw(self, target: Image, camera: scene.Camera):
        t0 = control.micros()
        if self.gameOverActive:
            target.draw_image(self.goImg, 0, 0)
        else:
            # camera shake moves the stage (not the HUD)
            ox = camera.draw_offset_x
            oy = camera.draw_offset_y
            px = self.px // FP - ox
            py = self.py // FP - oy

            # lasers and orbs
            if TIER_LASER[self.tier] > 0:
                if self.focused:
                    off = 5
                    top = py - 130
                    oyy = py - 10
                else:
                    off = 12
                    top = py - 120
                    oyy = py
                target.draw_image(self.laserImg, px - off - 3, top)
                target.draw_image(self.laserImg, px + off - 3, top)
                target.draw_transparent_image(self.orbImg, px - off - 4, oyy - 4)
                target.draw_transparent_image(self.orbImg, px + off - 4, oyy - 4)

            # player shots
            img2 = self.shotImg
            xs = self.sx
            ys = self.sy
            n = self.sn
            i = 0
            while i < n:
                target.draw_transparent_image(img2, xs[i] // FP - 4 - ox, ys[i] // FP - 4 - oy)
                i += 1

            # items
            img2 = self.starImg
            xs = self.ix
            ys = self.iy
            n = self.itn
            i = 0
            while i < n:
                target.draw_transparent_image(img2, xs[i] // FP - 2 - ox, ys[i] // FP - 2 - oy)
                i += 1

            # player (blinks every 250 ms while invulnerable after a hit)
            since = self.now - self.lastHit
            if since >= INVULN_MS or (since // 250) % 2 == 1:
                target.draw_transparent_image(self.skinImg, px - 8, py - 8)

            # enemies
            img2 = self.enemyImg
            xs = self.ex
            ys = self.ey
            n = self.en
            i = 0
            while i < n:
                target.draw_transparent_image(img2, xs[i] // FP - 8 - ox, ys[i] // FP - 8 - oy)
                i += 1

            # enemy bullets (on top, so they are always visible)
            img2 = self.ballImg
            xs = self.bx
            ys = self.by
            n = self.bn
            i = 0
            while i < n:
                target.draw_transparent_image(img2, xs[i] // FP - 4 - ox, ys[i] // FP - 4 - oy)
                i += 1

            # hitbox dot while focused
            if self.focused:
                target.draw_transparent_image(self.hitImg, px - 1, py - 1)

        target.draw_image(self.hudImg, 120, 0)
        self.drawSum += control.micros() - t0


G = Game()


def onUpdate():
    G.update()


def drawAll(target: Image, camera: scene.Camera):
    G.draw(target, camera)


scene.set_background_color(6)
scene.create_renderable(0, drawAll)
game.on_update(onUpdate)
