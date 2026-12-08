# =====================================================================
#  Bullet hell stage for the Calliope gamekit -- branch "perf-game"
#
#  One complete stage: title screen, ~70 s of fairy waves (3 enemy types), then the Gate Warden boss
#  (2 normal attacks + 2 spell cards), stage clear, saved high score. Power items raise the shot tier.
#  HOW IT WORKS: read GUIDE.md next to this file (frame loop, pools, units, stage script, boss, items).
#
#  Performance rules this file follows (measured on the device, NOTES.md section 7):
#   * NO sprites and NO overlap handlers. Everything is numbers in lists ("pools"), drawn by ONE renderable
#     (drawAll at the very bottom). The engine calls G.update() and then G.draw() once per frame.
#   * Positions are integers in 1/16 px (FP units). Velocities are FP per second. Moving: x += vx * dt // 1000.
#   * Pools: live objects sit at index 0 .. count-1; removing object i copies the LAST one into slot i.
#   * One game clock (self.now, at most +100 ms per frame) drives every timer.
#
#  HUD bottom (while SHOW_PERF = True): "avg/worst" frame ms, then "update+draw" ms of this file's code.
# =====================================================================

FP = 16                     # fixed point: 16 units = 1 pixel
STAGE_W = 120               # the stage is x 0..120, the HUD is x 120..160
SHOW_PERF = True
TITLE_TEXT = """Embodiment of Makecode Despair"""
# 3x5 digits 0-9 for the HUD score (3 pixels per row, 5 rows, read left to right, top to bottom)
DIGITS_3X5 = ["111101101101111", "010110010010111", "111001111100111", "111001111001111", "101101111001001",
              "111100111001111", "111100111101111", "111001010010010", "111101111101111", "111101111001111"]
CHAR_W = 6                  # image.font5 is 6 px per character (5 + 1 space)

# game states
ST_TITLE = 0
ST_PLAY = 1
ST_CLEAR = 2

# --- player ---
PLAYER_SPEED = 80           # px/s, halved while B (focus) is held
PLAYER_HIT = 1 * FP         # player hit box half-size; the bullet's own radius is added (BT_RAD)
GRAZE_R = 8 * FP            # graze box half-size (plus the bullet's radius)
GRAB_R = 8 * FP             # items are collected within 8 px
COLLECT_Y = 32 * FP         # above this line every item flies to the player
INVULN_MS = 3000            # i-frames after a hit
BOMB_MS = 6000              # bomb length (also the minimum time between bombs)
BOMB_DPS = 600              # bomb damage per second to everything inside the beam (boss takes half)
BEAM_HALF_W = 23 * FP       # the beam (masterSpark image, 47x120) reaches 23 px left and right of the player
BEAM_TOP = 126 * FP         # ... from 126 px above the player
BEAM_BOTTOM = 6 * FP        # ... to 6 px above the player
SHOT_MS = 83                # one volley every 83 ms
SHOT_SPEED = 250            # px/s
POWER_MAX = 128
DEATH_POWER_LOSS = 16

# shot tiers. Angle 180 = straight up. A tier starts at TIER_MIN_POWER power.
TIER_MIN_POWER = [0, 8, 32, 64, 96, 128]
TIER_ANGLES = [[180], [180], [183, 177], [185, 180, 175], [185, 180, 175], [189, 185, 180, 175, 171]]
TIER_DAMAGE = [[48], [32], [22, 22], [15, 20, 15], [15, 20, 15], [12, 15, 20, 15, 12]]
TIER_LASER = [0, 3, 3, 4, 5, 6]     # laser damage per 1/60 s, for each of the 2 lasers (0 = no lasers)
SHOT_HIT_Y = 12 * FP        # a shot hits when its centre is this close vertically (x: KIND_HIT / BOSS_HIT_X)
LASER_HIT_X = 11 * FP       # laser (6 px wide) touches an enemy within 3 + 8 px

# --- enemy bullet types: index into these lists ---
BT_BALL = 0                 # redBall 8x8
BT_PELLET = 1               # pellet 4x4
BT_ORB = 2                  # bigOrb 12x12
BT_RAD = [2, 1, 4]          # hit radius in px (added to PLAYER_HIT and GRAZE_R)
BT_HALF = [4, 2, 6]         # half the image size, for drawing

# --- enemy kinds: index into these lists ---
K_SMALL = 0
K_MID = 1
K_BIG = 2
KIND_HP = [60, 320, 900]
KIND_SCORE = [100, 500, 2000]
KIND_FIRE_MS = [0, 900, 1300]   # while waiting at a route point, fire again every this many ms (0 = never)
KIND_HIT = [8, 9, 10]       # px: a player shot hits within this distance (x)
KIND_BODY = [4, 5, 6]       # px: the player dies touching the enemy this close
KIND_HALF = [6, 7, 8]       # half the image size, for drawing

# --- item types ---
IT_STAR = 0                 # from bombs and cleared bullets: always flies to the player
IT_POWER = 1                # +1 power
IT_BIG = 2                  # +8 power
IT_POINT = 3                # 100..500 points (more the higher the player is)
ITEM_HALF = [2, 3, 4, 3]
ITEM_GRAVITY = 150 * FP     # FP per second per second
ITEM_FALL = 40 * FP         # top falling speed

# --- routes. point = [x, y, speed px/s to get there, wait ms after arriving, fire on arrival 1/0] ---
# The enemy starts on point 0. After the last point it keeps its velocity until it leaves the screen.
# A spawn adds an x offset to every point and can mirror the route (x becomes 120 - x).
ROUTES = [
    [[0, -10, 0, 0, 0], [0, 35, 60, 600, 1], [-30, -20, 50, 0, 0]],                     # 0 drop in, pause, leave up
    [[-10, 15, 0, 0, 0], [40, 30, 50, 0, 1], [80, 40, 50, 0, 1], [140, 50, 50, 0, 0]],   # 1 sweep across
    [[0, -12, 0, 0, 0], [0, 30, 40, 4000, 1], [0, -30, 30, 0, 0]],                      # 2 hover 4 s, leave up
    [[-10, 10, 0, 0, 0], [45, 55, 70, 0, 1], [130, 20, 70, 0, 0]],                      # 3 swoop down and out
    [[0, -10, 0, 0, 0], [0, 50, 35, 0, 1], [0, 140, 35, 0, 0]],                         # 4 fall straight through
]

# --- the stage script. One line = a group of enemies:
# [start ms, kind, route, mirror 1/0, x offset, how many, ms between them, x offset added per enemy]
STAGE = [
    [1500, K_SMALL, 0, 0, 20, 5, 350, 15],
    [4500, K_SMALL, 0, 1, 20, 5, 350, 15],
    [7500, K_SMALL, 1, 0, 0, 6, 400, 0],
    [9500, K_SMALL, 1, 1, 0, 6, 400, 0],
    [12500, K_MID, 2, 0, 30, 1, 0, 0],
    [12500, K_MID, 2, 1, 30, 1, 0, 0],
    [14000, K_SMALL, 4, 0, 10, 4, 500, 30],
    [19000, K_SMALL, 3, 0, 0, 6, 300, 0],
    [22000, K_SMALL, 3, 1, 0, 6, 300, 0],
    [25000, K_BIG, 2, 0, 60, 1, 0, 0],
    [26000, K_SMALL, 0, 0, 10, 4, 600, 12],
    [26300, K_SMALL, 0, 1, 10, 4, 600, 12],
    [32000, K_MID, 2, 0, 20, 3, 900, 40],
    [36000, K_SMALL, 1, 0, 0, 8, 300, 0],
    [37500, K_SMALL, 1, 1, 0, 8, 300, 0],
    [42000, K_BIG, 2, 0, 35, 1, 0, 0],
    [42000, K_BIG, 2, 1, 35, 1, 0, 0],
    [44000, K_SMALL, 4, 0, 5, 6, 400, 22],
    [50000, K_SMALL, 3, 0, 0, 5, 250, 0],
    [51500, K_SMALL, 3, 1, 0, 5, 250, 0],
    [53000, K_MID, 2, 0, 25, 1, 0, 0],
    [53000, K_MID, 2, 1, 25, 1, 0, 0],
    [54500, K_MID, 2, 0, 60, 1, 0, 0],
    [58000, K_SMALL, 0, 0, 15, 6, 250, 15],
    [59500, K_SMALL, 0, 1, 15, 6, 250, 15],
    [62000, K_SMALL, 1, 0, 0, 10, 250, 0],
]
BOSS_AT_MS = 68000          # the boss comes at this stage time, once no enemy is left

# --- boss ---
BOSS_NAME = "Hong Meiling"
PHASE_HP = [8000, 11000, 10000, 11000]
PHASE_MS = [35000, 40000, 35000, 45000]     # time limit of each phase
PHASE_SPELL = [0, 1, 0, 1]                  # 1 = spell card (name shown, capture bonus)
PHASE_NAME = ["", "Selaginella 9", "", "Vivid Chaotic Dance"]
PHASE_MOVES = [1, 0, 0, 1]                  # 1 = boss wanders around during this phase
SPELL_BONUS = 50000                         # + 1000 per second left
BOSS_HIT_X = 10 * FP
BOSS_HIT_Y = 14 * FP
BOSS_BODY = 6 * FP
# boss states
B_NONE = 0
B_ENTER = 1
B_FIGHT = 2
B_BREAK = 3
B_DEAD = 4

# --- pool sizes ---
MAX_BULLETS = 160
MAX_SHOTS = 48
MAX_ITEMS = 120
MAX_ENEMIES = 16

# --- objects leave the play area 16 px outside the stage ---
OUT_LO = -16 * FP
OUT_HI_X = (STAGE_W + 16) * FP
OUT_HI_Y = 136 * FP

# enemy movement states
MOVING = 0
WAITING = 1
LEAVING = 2


class Game:
    def __init__(self):
        # ---------------- clocks and perf counters ----------------
        self.now = 0                    # game clock (ms), at most +100 per frame, stops while paused
        self.lastReal = game.runtime()
        self.lastMicros = control.micros()
        self.frames = 0
        self.frameSum = 0
        self.frameMax = 0
        self.updSum = 0
        self.drawSum = 0
        self.perf1 = ""
        self.perf2 = ""

        # ---------------- game state ----------------
        self.state = ST_TITLE
        self.aWasDown = True            # A must be released before it counts as a new press
        self.stageStart = 0
        self.clearReal = 0
        self.bannerText = ""
        self.bannerText2 = ""
        self.bannerUntil = 0

        # ---------------- player ----------------
        self.px = 60 * FP
        self.py = 100 * FP
        self.focused = False
        self.tier = 0
        self.power = 0
        self.lives = 3
        self.bombs = 3
        self.lastHit = -INVULN_MS
        self.bombStart = -BOMB_MS
        self.nextShot = 0
        self.blockBomb = False

        # ---------------- score / HUD state ----------------
        self.highScore = 0
        if settings.exists("hiscore"):
            self.highScore = settings.read_number("hiscore")
        self.score = 0
        self.graze = 0
        self.kills = 0
        self.continues = 3
        self.hudChanged = True
        self.lastHud = -1000
        self.gameOverActive = False
        self.goYes = False
        self.goArmed = False

        # ---------------- lookup tables (worked out once) ----------------
        # sinT[a] = sin(a degrees) * 1024. cos(a) = sinT[(a + 90) % 360]
        self.sinT: List[number] = []
        for a in range(360):
            self.sinT.append(Math.round(Math.sin(a * Math.PI / 180) * 1024))
        self.tvx: List[List[number]] = []
        self.tvy: List[List[number]] = []
        for t in range(len(TIER_ANGLES)):
            rowx: List[number] = []
            rowy: List[number] = []
            for ang in TIER_ANGLES[t]:
                rowx.append(SHOT_SPEED * FP * self.sinT[ang] // 1024)
                rowy.append(SHOT_SPEED * FP * self.sinT[(ang + 90) % 360] // 1024)
            self.tvx.append(rowx)
            self.tvy.append(rowy)
        self.hitR: List[number] = []    # per bullet type: player hit distance, graze distance
        self.grazeR: List[number] = []
        for r in BT_RAD:
            self.hitR.append(PLAYER_HIT + r * FP)
            self.grazeR.append(GRAZE_R + r * FP)

        # ---------------- the stage script, expanded to one entry per enemy, sorted by time ----------------
        self.spT: List[number] = []
        self.spKind: List[number] = []
        self.spRoute: List[number] = []
        self.spOff: List[number] = []
        self.spMir: List[number] = []
        for g in STAGE:
            for c in range(g[5]):
                self.addSpawn(g[0] + c * g[6], g[1], g[2], g[4] + c * g[7], g[3])
        self.nextSpawn = 0

        # ---------------- enemy bullets pool ----------------
        self.bn = 0
        self.bx: List[number] = []
        self.by: List[number] = []
        self.bvx: List[number] = []
        self.bvy: List[number] = []
        self.btype: List[number] = []   # BT_BALL, BT_PELLET, BT_ORB
        self.bgr: List[number] = []     # 1 once the player grazed this bullet
        for i in range(MAX_BULLETS):
            self.bx.append(0)
            self.by.append(0)
            self.bvx.append(0)
            self.bvy.append(0)
            self.btype.append(0)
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

        # ---------------- items pool ----------------
        self.itn = 0
        self.ix: List[number] = []
        self.iy: List[number] = []
        self.ivy: List[number] = []     # falling speed (FP per second); unused while homing
        self.itype: List[number] = []   # IT_STAR, IT_POWER, IT_BIG, IT_POINT
        self.ihome: List[number] = []   # 1 = flies to the player
        for i in range(MAX_ITEMS):
            self.ix.append(0)
            self.iy.append(0)
            self.ivy.append(0)
            self.itype.append(0)
            self.ihome.append(0)

        # ---------------- enemies pool ----------------
        self.en = 0
        self.ex: List[number] = []
        self.ey: List[number] = []
        self.evx: List[number] = []
        self.evy: List[number] = []
        self.ehp: List[number] = []
        self.ekind: List[number] = []   # K_SMALL, K_MID, K_BIG
        self.eroute: List[number] = []  # index into ROUTES
        self.eoff: List[number] = []    # x offset (px) added to the route
        self.emir: List[number] = []    # 1 = route mirrored
        self.epoint: List[number] = []  # route point it is going to / waiting at
        self.estate: List[number] = []  # MOVING, WAITING, LEAVING
        self.etime: List[number] = []   # MOVING: when it arrives, WAITING: when the wait ends
        self.enext: List[number] = []   # WAITING: when it fires again
        for i in range(MAX_ENEMIES):
            self.ex.append(0)
            self.ey.append(0)
            self.evx.append(0)
            self.evy.append(0)
            self.ehp.append(0)
            self.ekind.append(0)
            self.eroute.append(0)
            self.eoff.append(0)
            self.emir.append(0)
            self.epoint.append(0)
            self.estate.append(0)
            self.etime.append(0)
            self.enext.append(0)

        # ---------------- boss (only ever one, so plain fields) ----------------
        self.bossState = B_NONE
        self.bossPhase = 0
        self.bossX = 0
        self.bossY = 0
        self.bossVX = 0
        self.bossVY = 0
        self.bossTX = 0                 # where it is flying to
        self.bossTY = 0
        self.bossMoveEnd = 0            # 0 = not moving
        self.bossHp = 0
        self.bossMaxHp = 1
        self.bossWait = 0               # ENTER/BREAK/DEAD: when that state ends
        self.bossWander = 0             # when it picks the next place to fly to
        self.phaseEnd = 0               # time limit of the current phase
        self.bossNext = 0               # pattern timers
        self.bossNext2 = 0
        self.bossAngle = 0
        self.bossFlip = 0
        self.bossDeadAt = 0
        self.spellOk = True             # no hit and no bomb during this spell card so far
        self.autoCollect = False        # after the boss dies every item flies to the player

        # ---------------- images (looked up once) ----------------
        self.bulletImgs: List[Image] = [assets.image("redBall"), assets.image("pellet"), assets.image("bigOrb")]
        self.enemyImgs: List[Image] = [assets.image("fairySmall"), assets.image("fairyMid"), assets.image("fairyBig")]
        self.itemImgs: List[Image] = [assets.image("starItem"), assets.image("powerItemSmall"),
                                      assets.image("powerItemBig"), assets.image("pointItem")]
        self.bossImg = assets.image("hongMeiling")           # 16x24
        self.shotImg = assets.image("marisaShotImage2")     # 8x8
        self.orbImg = assets.image("miniHakkero")           # 8x8
        self.laserImg = assets.image("marisaLaser")         # 6x120
        self.sparkImg = assets.image("masterSpark")         # 47x120, the bomb beam
        self.hitImg = assets.image("hitboxImage")           # 2x2
        self.skinImg = assets.tile("marisa")                # 16x16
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
        # small 3x5 digits for the score lines (see printScore), vivid blue like the other HUD numbers
        self.digitImgs: List[Image] = []
        for d in range(10):
            dimg = image.create(3, 5)
            pat = DIGITS_3X5[d]
            for k in range(15):
                if pat[k] == "1":
                    dimg.set_pixel(k % 3, k // 3, 10)
            self.digitImgs.append(dimg)

        # title screen: built once
        self.titleImg = image.create(160, 120)
        self.titleImg.fill(12)
        #self.titleImg.print_center(TITLE_TEXT, y=10, color=5, font=image.font8)
        self.titleImg.print_center("Embodiment of", y=10, color=5, font=image.font8)
        self.titleImg.print_center("Makecode Despair", y=18, color=5, font=image.font8)
        self.titleImg.print_center("one stage + boss", y=32, color=9, font=image.font5)
        self.titleImg.print_center("A: start", y=56, color=1, font=image.font8)
        self.titleImg.print_center("arrows: move", y=78, color=9, font=image.font5)
        self.titleImg.print_center("B: focus  A: bomb", y=86, color=9, font=image.font5)
        self.titleImg.print_center("shooting is automatic", y=94, color=9, font=image.font5)
        self.titleImg.print_center("High score " + str(self.highScore), y=108, color=1, font=image.font5)

    def addSpawn(self, t: int, kind: int, route: int, off: int, mir: int):
        # append, then slide it back until the list is sorted by time (insertion sort, runs once at start)
        self.spT.append(t)
        self.spKind.append(kind)
        self.spRoute.append(route)
        self.spOff.append(off)
        self.spMir.append(mir)
        j = len(self.spT) - 1
        while j > 0 and self.spT[j - 1] > t:
            self.spT[j] = self.spT[j - 1]
            self.spKind[j] = self.spKind[j - 1]
            self.spRoute[j] = self.spRoute[j - 1]
            self.spOff[j] = self.spOff[j - 1]
            self.spMir[j] = self.spMir[j - 1]
            j -= 1
        self.spT[j] = t
        self.spKind[j] = kind
        self.spRoute[j] = route
        self.spOff[j] = off
        self.spMir[j] = mir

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

        if self.state == ST_TITLE:
            if self.aTapped():
                self.startGame()
        elif self.state == ST_CLEAR:
            if self.aTapped() and real - self.clearReal > 1500:
                self.saveHighScore()
                game.reset()
        elif self.gameOverActive:
            self.gameOverInput()
        else:
            self.now += dt
            self.movePlayer(dt)
            self.bombInput()
            self.shoot()
            self.moveShots(dt)
            self.laserDamage(dt)
            self.bombDamage(dt)
            self.stageScript()
            self.moveEnemies(dt)
            self.updateBoss(dt)
            self.moveBullets(dt)
            self.moveItems(dt)
            if self.lives <= 0:
                self.startGameOver()

        # rebuild the HUD at most 10 times a second (it is a 40x120 image copy plus some prints)
        if self.hudChanged and real - self.lastHud >= 100:
            self.buildHud()
            self.lastHud = real

        self.perfCount(t0)

    def aTapped(self):
        # True only on the frame A goes down (holding A does not repeat)
        down = controller.A.is_pressed()
        tapped = down and not self.aWasDown
        self.aWasDown = down
        return tapped

    def startGame(self):
        self.state = ST_PLAY
        self.stageStart = self.now
        self.blockBomb = True           # A is still held from the title screen
        self.hudChanged = True
        self.setBanner("Stage 1", "Scarlet Border", 3000)

    def setBanner(self, line1: str, line2: str, ms: int):
        self.bannerText = line1
        self.bannerText2 = line2
        self.bannerUntil = self.now + ms

    def saveHighScore(self):
        if self.score > self.highScore:
            self.highScore = self.score
            settings.write_number("hiscore", self.score)

    def stageClear(self):
        self.bossState = B_NONE
        self.state = ST_CLEAR
        self.score += 20000 * self.lives
        self.saveHighScore()
        self.clearReal = game.runtime()
        self.aWasDown = True
        self.hudChanged = True

    # =================================================================
    #  stage script: spawn every enemy whose time has come, then the boss
    # =================================================================
    def stageScript(self):
        t = self.now - self.stageStart
        k = self.nextSpawn
        while k < len(self.spT) and self.spT[k] <= t:
            self.spawnEnemy(self.spKind[k], self.spRoute[k], self.spOff[k], self.spMir[k])
            k += 1
        self.nextSpawn = k
        if self.bossState == B_NONE and t >= BOSS_AT_MS and self.en == 0 and self.state == ST_PLAY:
            self.startBoss()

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

    def setPower(self, p: int):
        if p < 0:
            p = 0
        if p > POWER_MAX:
            p = POWER_MAX
        self.power = p
        t = 0
        for k in range(len(TIER_MIN_POWER)):
            if p >= TIER_MIN_POWER[k]:
                t = k
        self.tier = t
        self.hudChanged = True

    def bombInput(self):
        if not controller.A.is_pressed():
            self.blockBomb = False
            return
        if self.blockBomb or self.bombs <= 0 or self.now - self.bombStart < BOMB_MS:
            return
        self.bombs -= 1
        self.bombStart = self.now
        self.spellOk = False
        self.hudChanged = True
        self.clearBullets(True)

    def bombDamage(self, dt: int):
        if self.now - self.bombStart >= BOMB_MS:
            return
        # only what overlaps the beam is hurt: the beam box plus the target's own half size
        dmg = BOMB_DPS * dt // 1000
        px = self.px
        top = self.py - BEAM_TOP
        bottom = self.py - BEAM_BOTTOM
        j = 0
        while j < self.en:
            half = KIND_HALF[self.ekind[j]] * FP
            y = self.ey[j]
            if y >= 0 and y >= top - half and y <= bottom + half and abs(self.ex[j] - px) <= BEAM_HALF_W + half:
                self.ehp[j] -= dmg
            j += 1
        if self.bossState == B_FIGHT:
            y = self.bossY
            if y >= top - 12 * FP and y <= bottom + 12 * FP and abs(self.bossX - px) <= BEAM_HALF_W + 8 * FP:
                self.bossHp -= dmg // 2

    def playerHit(self):
        self.lives -= 1
        self.bombs = 3
        self.lastHit = self.now
        self.spellOk = False
        self.hudChanged = True
        scene.camera_shake(2, 300)
        self.clearBullets(False)        # give the player room to breathe
        if self.power > 0:
            # some of the lost power flies out of the player and can be caught again
            for k in range(4):
                self.dropItem(self.px, self.py - 8 * FP, IT_POWER)
        self.setPower(self.power - DEATH_POWER_LOSS)

    def invulnerable(self):
        return self.now - self.lastHit < INVULN_MS or self.now - self.bombStart < BOMB_MS

    # =================================================================
    #  player shots: move, leave the screen, hit enemies and the boss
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
        ek = self.ekind
        bossOn = self.bossState == B_FIGHT
        bxx = self.bossX
        byy = self.bossY
        i = 0
        while i < n:
            x = sx[i] + svx[i] * dt // 1000
            y = sy[i] + svy[i] * dt // 1000
            gone = y < OUT_LO or x < OUT_LO or x > OUT_HI_X
            if not gone:
                j = 0
                while j < ne:
                    if abs(y - ey[j]) <= SHOT_HIT_Y and abs(x - ex[j]) <= KIND_HIT[ek[j]] * FP and ehp[j] > 0:
                        ehp[j] -= sdmg[i]
                        gone = True
                        break
                    j += 1
                if not gone and bossOn and abs(x - bxx) <= BOSS_HIT_X and abs(y - byy) <= BOSS_HIT_Y:
                    self.bossHp -= sdmg[i]
                    gone = True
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
        # damage per 1/60 s, so dps = perFrame * 60. Here: dps * dt / 1000, rounded.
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
        if self.bossState == B_FIGHT and self.bossY >= top - 12 * FP and self.bossY <= bottom + 12 * FP:
            if abs(self.bossX - lx1) <= LASER_HIT_X:
                self.bossHp -= dmg
            if abs(self.bossX - lx2) <= LASER_HIT_X:
                self.bossHp -= dmg

    # =================================================================
    #  bullet patterns. Angles are whole degrees: 0 = down, 90 = right, 180 = up, 270 = left.
    # =================================================================
    def fire(self, x: int, y: int, angle: int, speed: int, kind: int):
        a = angle % 360
        if a < 0:
            a += 360
        s = speed * FP
        self.addBullet(x, y, s * self.sinT[a] // 1024, s * self.sinT[(a + 90) % 360] // 1024, kind)

    def aimAt(self, x: int, y: int):
        # angle from (x, y) to the player
        return Math.round(Math.atan2(self.px - x, self.py - y) * 180 / Math.PI)

    def ring(self, x: int, y: int, offset: int, count: int, speed: int, kind: int):
        for k in range(count):
            self.fire(x, y, offset + k * 360 // count, speed, kind)

    def fan(self, x: int, y: int, centre: int, count: int, spread: int, speed: int, kind: int):
        # count bullets, spread degrees apart, centred on the angle centre
        for k in range(count):
            self.fire(x, y, centre + (2 * k - (count - 1)) * spread // 2, speed, kind)

    # =================================================================
    #  enemies
    # =================================================================
    def spawnEnemy(self, kind: int, route: int, off: int, mir: int):
        i = self.en
        if i >= MAX_ENEMIES:
            return
        self.en = i + 1
        self.ekind[i] = kind
        self.eroute[i] = route
        self.eoff[i] = off
        self.emir[i] = mir
        self.ex[i] = self.routeX(i, 0)
        self.ey[i] = ROUTES[route][0][1] * FP
        self.evx[i] = 0
        self.evy[i] = 0
        self.ehp[i] = KIND_HP[kind]
        self.epoint[i] = 0
        self.enext[i] = 0
        self.startLeg(i)

    def routeX(self, i: int, p: int):
        # x of route point p for enemy i, with its offset and mirroring, in FP
        x = ROUTES[self.eroute[i]][p][0] + self.eoff[i]
        if self.emir[i] == 1:
            x = STAGE_W - x
        return x * FP

    def startLeg(self, i: int):
        # go to the next route point: work out the velocity and the arrival time ONCE
        pts = ROUTES[self.eroute[i]]
        p = self.epoint[i] + 1
        self.epoint[i] = p
        if p >= len(pts):
            self.estate[i] = LEAVING        # keep the last velocity until it leaves the screen
            return
        dx = self.routeX(i, p) - self.ex[i]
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
        pt = ROUTES[self.eroute[i]][self.epoint[i]]
        self.ex[i] = self.routeX(i, self.epoint[i])     # snap exactly onto the point
        self.ey[i] = pt[1] * FP
        if pt[4] == 1:
            self.enemyFire(i)
        if pt[3] > 0:
            self.estate[i] = WAITING
            self.etime[i] = self.now + pt[3]
            self.enext[i] = self.now + KIND_FIRE_MS[self.ekind[i]]
        else:
            self.startLeg(i)

    def enemyFire(self, i: int):
        x = self.ex[i]
        y = self.ey[i]
        k = self.ekind[i]
        if k == K_SMALL:
            self.fire(x, y, self.aimAt(x, y), 45, BT_PELLET)
        elif k == K_MID:
            self.fan(x, y, self.aimAt(x, y), 3, 15, 40, BT_PELLET)
        else:
            self.ring(x, y, randint(0, 359), 14, 32, BT_BALL)

    def moveEnemies(self, dt: int):
        now = self.now
        canHit = not self.invulnerable()
        i = 0
        while i < self.en:
            remove = False
            if self.ehp[i] <= 0:
                self.killEnemy(i)
                remove = True
            else:
                state = self.estate[i]
                if state == WAITING:
                    k = self.ekind[i]
                    if KIND_FIRE_MS[k] > 0 and now >= self.enext[i]:
                        self.enext[i] = now + KIND_FIRE_MS[k]
                        self.enemyFire(i)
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
                # touching an enemy hurts
                body = KIND_BODY[self.ekind[i]] * FP
                if canHit and abs(self.ex[i] - self.px) <= body and abs(self.ey[i] - self.py) <= body:
                    canHit = False
                    self.playerHit()
            if remove:
                self.removeEnemy(i)
            else:
                i += 1

    def killEnemy(self, i: int):
        x = self.ex[i]
        y = self.ey[i]
        k = self.ekind[i]
        self.score += KIND_SCORE[k]
        self.kills += 1
        self.hudChanged = True
        if k == K_SMALL:
            # every other small fairy drops power, the rest drop points
            if self.kills % 2 == 0:
                self.dropItem(x, y, IT_POWER)
            else:
                self.dropItem(x, y, IT_POINT)
        elif k == K_MID:
            for c in range(2):
                self.dropItem(x, y, IT_POWER)
                self.dropItem(x, y, IT_POINT)
        else:
            self.dropItem(x, y, IT_BIG)
            for c in range(3):
                self.dropItem(x, y, IT_POINT)

    def removeEnemy(self, i: int):
        n = self.en - 1
        self.en = n
        self.ex[i] = self.ex[n]
        self.ey[i] = self.ey[n]
        self.evx[i] = self.evx[n]
        self.evy[i] = self.evy[n]
        self.ehp[i] = self.ehp[n]
        self.ekind[i] = self.ekind[n]
        self.eroute[i] = self.eroute[n]
        self.eoff[i] = self.eoff[n]
        self.emir[i] = self.emir[n]
        self.epoint[i] = self.epoint[n]
        self.estate[i] = self.estate[n]
        self.etime[i] = self.etime[n]
        self.enext[i] = self.enext[n]

    # =================================================================
    #  boss
    # =================================================================
    def startBoss(self):
        self.bossState = B_ENTER
        self.bossPhase = 0
        self.bossX = 60 * FP
        self.bossY = -20 * FP
        self.bossMoveTo(60, 30, 1500)
        self.bossWait = self.now + 2500
        self.setBanner(BOSS_NAME, "", 2500)

    def bossMoveTo(self, x: int, y: int, ms: int):
        # fly to (x, y) px in ms milliseconds (velocity worked out once, like enemy route legs)
        self.bossTX = x * FP
        self.bossTY = y * FP
        self.bossVX = (self.bossTX - self.bossX) * 1000 // ms
        self.bossVY = (self.bossTY - self.bossY) * 1000 // ms
        self.bossMoveEnd = self.now + ms

    def updateBoss(self, dt: int):
        st = self.bossState
        if st == B_NONE:
            return
        now = self.now
        if self.bossMoveEnd > 0:
            if now >= self.bossMoveEnd:
                self.bossX = self.bossTX
                self.bossY = self.bossTY
                self.bossMoveEnd = 0
            else:
                self.bossX += self.bossVX * dt // 1000
                self.bossY += self.bossVY * dt // 1000
        if st == B_ENTER or st == B_BREAK:
            if now >= self.bossWait:
                self.startPhase(self.bossPhase)
        elif st == B_FIGHT:
            if self.bossHp <= 0:
                self.endPhase(True)
            elif now >= self.phaseEnd:
                self.endPhase(False)
            else:
                if PHASE_MOVES[self.bossPhase] == 1 and now >= self.bossWander:
                    self.bossWander = now + 3500
                    self.bossMoveTo(randint(30, 90), randint(18, 40), 1200)
                self.bossPattern()
                if not self.invulnerable() and abs(self.px - self.bossX) <= BOSS_BODY and abs(self.py - self.bossY) <= BOSS_BODY:
                    self.playerHit()
        elif st == B_DEAD:
            if now >= self.bossWait:
                self.stageClear()

    def startPhase(self, p: int):
        now = self.now
        self.bossState = B_FIGHT
        self.bossPhase = p
        self.bossHp = PHASE_HP[p]
        self.bossMaxHp = PHASE_HP[p]
        self.phaseEnd = now + PHASE_MS[p]
        self.bossNext = now + 1000
        self.bossNext2 = now + 1500
        self.bossAngle = 0
        self.bossFlip = 0
        self.bossWander = now + 2000
        self.spellOk = True
        if PHASE_SPELL[p] == 1:
            self.setBanner("Spell Card", PHASE_NAME[p], 2000)

    def endPhase(self, killed: bool):
        p = self.bossPhase
        now = self.now
        self.clearBullets(True)
        if PHASE_SPELL[p] == 1:
            if killed and self.spellOk:
                bonus = SPELL_BONUS + (self.phaseEnd - now) // 1000 * 1000
                self.score += bonus
                self.setBanner("Spell Bonus!", str(bonus), 2000)
            else:
                self.setBanner("Bonus Failed", "", 1500)
        if killed:
            for c in range(3):
                self.dropItem(self.bossX, self.bossY, IT_POWER)
            for c in range(5):
                self.dropItem(self.bossX, self.bossY, IT_POINT)
        if p + 1 >= len(PHASE_HP):
            self.bossState = B_DEAD
            self.bossDeadAt = now
            self.bossWait = now + 2500
            self.bossMoveEnd = 0
            self.autoCollect = True
            self.score += 100000
            scene.camera_shake(3, 600)
        else:
            self.bossState = B_BREAK
            self.bossPhase = p + 1
            self.bossWait = now + 1500
            self.bossMoveTo(60, 30, 1000)
        self.hudChanged = True

    def bossPattern(self):
        # one block per phase. bossNext / bossNext2 are two independent "fire again at" times.
        p = self.bossPhase
        now = self.now
        x = self.bossX
        y = self.bossY
        if p == 0:
            # rings of 16 balls (every other ring turned by 11 degrees) + aimed 5-way pellet fans
            if now >= self.bossNext:
                self.bossNext = now + 1500
                self.bossFlip = 1 - self.bossFlip
                self.ring(x, y, self.bossFlip * 11, 16, 35, BT_BALL)
            if now >= self.bossNext2:
                self.bossNext2 = now + 600
                self.fan(x, y, self.aimAt(x, y), 5, 12, 55, BT_PELLET)
        elif p == 1:
            # spell "Iron Bars": rows of pellets fall from the top with one gap near the player + slow aimed orbs
            if now >= self.bossNext:
                self.bossNext = now + 900
                gap = self.px // FP + randint(-20, 20)
                if gap < 14:
                    gap = 14
                if gap > 106:
                    gap = 106
                for k in range(15):
                    bx = 4 + k * 8
                    if abs(bx - gap) > 12:
                        self.addBullet(bx * FP, -4 * FP, 0, 32 * FP, BT_PELLET)
            if now >= self.bossNext2:
                self.bossNext2 = now + 2000
                self.fire(x, y, self.aimAt(x, y), 40, BT_ORB)
        elif p == 2:
            # triple spiral of balls + aimed 3-way pellets
            if now >= self.bossNext:
                self.bossNext = now + 110
                a = self.bossAngle
                for k in range(3):
                    self.fire(x, y, a + k * 120, 38, BT_BALL)
                self.bossAngle = (a + 13) % 360
            if now >= self.bossNext2:
                self.bossNext2 = now + 1800
                self.fan(x, y, self.aimAt(x, y), 3, 20, 50, BT_PELLET)
        else:
            # spell "Seven Locks": a turning ring of 18 balls, then a ring of 7 big orbs, + aimed 3-way pellets
            if now >= self.bossNext:
                self.bossNext = now + 700
                self.bossFlip = 1 - self.bossFlip
                if self.bossFlip == 1:
                    self.ring(x, y, self.bossAngle, 18, 30, BT_BALL)
                    self.bossAngle = (self.bossAngle + 7) % 360
                else:
                    self.ring(x, y, randint(0, 51), 7, 24, BT_ORB)
            if now >= self.bossNext2:
                self.bossNext2 = now + 1400
                self.fan(x, y, self.aimAt(x, y), 3, 15, 50, BT_PELLET)

    # =================================================================
    #  enemy bullets: move, leave the screen, hit / graze the player
    # =================================================================
    def addBullet(self, x: int, y: int, vx: int, vy: int, kind: int):
        n = self.bn
        if n < MAX_BULLETS:
            self.bx[n] = x
            self.by[n] = y
            self.bvx[n] = vx
            self.bvy[n] = vy
            self.btype[n] = kind
            self.bgr[n] = 0
            self.bn = n + 1

    def clearBullets(self, toStars: bool):
        if toStars:
            i = 0
            while i < self.bn:
                self.addItem(self.bx[i], self.by[i], IT_STAR, 0, 1)
                i += 1
        self.bn = 0

    def moveBullets(self, dt: int):
        if self.now - self.bombStart < BOMB_MS:
            self.clearBullets(True)         # bullets fired during a bomb turn into stars
            return
        n = self.bn
        bx = self.bx
        by = self.by
        bvx = self.bvx
        bvy = self.bvy
        bt = self.btype
        bgr = self.bgr
        hitR = self.hitR
        grazeR = self.grazeR
        px = self.px
        py = self.py
        canHit = not self.invulnerable()
        hit = False
        i = 0
        while i < n:
            x = bx[i] + bvx[i] * dt // 1000
            y = by[i] + bvy[i] * dt // 1000
            gone = x < OUT_LO or x > OUT_HI_X or y < OUT_LO or y > OUT_HI_Y
            if not gone:
                dx = abs(x - px)
                dy = abs(y - py)
                t = bt[i]
                if dx <= grazeR[t] and dy <= grazeR[t]:
                    if canHit and dx <= hitR[t] and dy <= hitR[t]:
                        hit = True
                        break                   # playerHit() below clears every bullet anyway
                    elif bgr[i] == 0:
                        bgr[i] = 1
                        self.graze += 1
                        self.score += 20
                        self.hudChanged = True
            if gone:
                n -= 1
                bx[i] = bx[n]
                by[i] = by[n]
                bvx[i] = bvx[n]
                bvy[i] = bvy[n]
                bt[i] = bt[n]
                bgr[i] = bgr[n]
            else:
                bx[i] = x
                by[i] = y
                i += 1
        self.bn = n
        if hit:
            self.playerHit()

    # =================================================================
    #  items: pop up, fall, or fly to the player (stars, above the line, after the boss)
    # =================================================================
    def addItem(self, x: int, y: int, kind: int, vy: int, home: int):
        n = self.itn
        if n < MAX_ITEMS:
            self.ix[n] = x
            self.iy[n] = y
            self.ivy[n] = vy
            self.itype[n] = kind
            self.ihome[n] = home
            self.itn = n + 1

    def dropItem(self, x: int, y: int, kind: int):
        # scatter a little and pop upwards first
        self.addItem(x + randint(-8, 8) * FP, y + randint(-4, 4) * FP, kind, 0 - randint(50, 80) * FP, 0)

    def collectItem(self, kind: int, home: int):
        if kind == IT_STAR:
            self.score += 10
        elif kind == IT_POINT:
            if home == 1:
                self.score += 500
            else:
                v = 500 - (self.py - COLLECT_Y) // FP * 5
                if v < 100:
                    v = 100
                self.score += v
        else:
            if self.power >= POWER_MAX:
                self.score += 100
            elif kind == IT_BIG:
                self.setPower(self.power + 8)
            else:
                self.setPower(self.power + 1)
            self.score += 10
        self.hudChanged = True

    def moveItems(self, dt: int):
        n = self.itn
        if n == 0:
            return
        ix = self.ix
        iy = self.iy
        ivy = self.ivy
        it = self.itype
        ih = self.ihome
        px = self.px
        py = self.py
        allHome = self.autoCollect or py < COLLECT_Y
        step = 200 * FP * dt // 1000
        i = 0
        while i < n:
            if allHome:
                ih[i] = 1
            got = False
            gone = False
            dx = px - ix[i]
            dy = py - iy[i]
            if ih[i] == 1:
                dist = abs(dx) + abs(dy)    # no square root needed for "fly roughly towards the player"
                if dist <= step or (abs(dx) <= GRAB_R and abs(dy) <= GRAB_R):
                    got = True
                else:
                    ix[i] = ix[i] + step * dx // dist
                    iy[i] = iy[i] + step * dy // dist
            else:
                vy = ivy[i] + ITEM_GRAVITY * dt // 1000
                if vy > ITEM_FALL:
                    vy = ITEM_FALL
                ivy[i] = vy
                iy[i] = iy[i] + vy * dt // 1000
                if abs(dx) <= GRAB_R and abs(dy) <= GRAB_R:
                    got = True
                elif iy[i] > OUT_HI_Y:
                    gone = True
            if got:
                self.collectItem(it[i], ih[i])
            if got or gone:
                n -= 1
                ix[i] = ix[n]
                iy[i] = iy[n]
                ivy[i] = ivy[n]
                it[i] = it[n]
                ih[i] = ih[n]
            else:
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
                self.saveHighScore()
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
    def printScore(self, h: Image, value: int, y: int):
        # The HUD's inner panel is only 32 px wide (x 4..35). font5 digits are 5 px wide in 6 px cells, so 6 digits
        # need 35 px and run into the border. The score uses the small 3x5 digits from DIGITS_3X5 instead:
        # 4 px per digit, so 6 digits = 23 px, 8 digits = 31 px. Centred in the panel.
        n = 1                               # how many digits
        v = value
        while v >= 10:
            v = v // 10
            n += 1
        x = 4 + (32 - (n * 4 - 1)) // 2 + (n - 1) * 4      # x of the LAST digit
        v = value
        for k in range(n):                  # right to left: ones, tens, ...
            h.draw_transparent_image(self.digitImgs[v % 10], x - k * 4, y)
            v = v // 10

    def buildHud(self):
        h = self.hudBase.clone()
        hi = self.highScore
        if self.score > hi:
            hi = self.score
        self.printScore(h, hi, 17)
        self.printScore(h, self.score, 29)
        for k in range(self.lives):
            h.draw_transparent_image(self.livesImg, 7 + k * 9, 42)
        for k in range(self.bombs):
            h.draw_transparent_image(self.bombsImg, 7 + k * 9, 60)
        h.fill_rect(6, 78, 28 * self.power // POWER_MAX, 8, 9)
        h.print_center(str(self.power if self.power < POWER_MAX else " max") + "  ", y=79, color=10, font=image.font5)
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
        if self.state == ST_TITLE:
            target.draw_image(self.titleImg, 0, 0)
            self.drawSum += control.micros() - t0
            return
        if self.gameOverActive:
            target.draw_image(self.goImg, 0, 0)
        else:
            self.drawStage(target, camera.draw_offset_x, camera.draw_offset_y)
            self.drawStageText(target)
        target.draw_image(self.hudImg, 120, 0)
        self.drawSum += control.micros() - t0

    def drawStage(self, target: Image, ox: int, oy: int):
        # camera shake moves the stage (not the HUD): ox / oy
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
        imgs = self.itemImgs
        xs = self.ix
        ys = self.iy
        ts = self.itype
        n = self.itn
        i = 0
        while i < n:
            t = ts[i]
            h = ITEM_HALF[t]
            target.draw_transparent_image(imgs[t], xs[i] // FP - h - ox, ys[i] // FP - h - oy)
            i += 1

        # enemies
        imgs = self.enemyImgs
        xs = self.ex
        ys = self.ey
        ts = self.ekind
        n = self.en
        i = 0
        while i < n:
            t = ts[i]
            h = KIND_HALF[t]
            target.draw_transparent_image(imgs[t], xs[i] // FP - h - ox, ys[i] // FP - h - oy)
            i += 1

        # boss (and its explosion)
        if self.bossState != B_NONE:
            bxx = self.bossX // FP - ox
            byy = self.bossY // FP - oy
            if self.bossState == B_DEAD:
                since = self.now - self.bossDeadAt
                if since < 500 and (since // 100) % 2 == 0:
                    target.draw_transparent_image(self.bossImg, bxx - 8, byy - 12)
                r = since // 12
                target.draw_circle(bxx, byy, r, 1)
                target.draw_circle(bxx, byy, r // 2, 5)
            else:
                target.draw_transparent_image(self.bossImg, bxx - 8, byy - 12)

        # bomb beam above the player: flickers in (first 300 ms) and out (last 600 ms), solid in between
        since = self.now - self.bombStart
        if since < BOMB_MS:
            if (since > 300 and since < BOMB_MS - 600) or (since // 60) % 2 == 0:
                target.draw_transparent_image(self.sparkImg, px - 23, py - 126)

        # player (blinks every 250 ms while invulnerable after a hit)
        since = self.now - self.lastHit
        if since >= INVULN_MS or (since // 250) % 2 == 1:
            target.draw_transparent_image(self.skinImg, px - 8, py - 8)

        # enemy bullets (on top, so they are always visible)
        imgs = self.bulletImgs
        xs = self.bx
        ys = self.by
        ts = self.btype
        n = self.bn
        i = 0
        while i < n:
            t = ts[i]
            h = BT_HALF[t]
            target.draw_transparent_image(imgs[t], xs[i] // FP - h - ox, ys[i] // FP - h - oy)
            i += 1

        # hitbox dot while focused
        if self.focused:
            target.draw_transparent_image(self.hitImg, px - 1, py - 1)

    def drawStageText(self, target: Image):
        # boss bar, timer and spell name; banners; stage clear. Text is printed straight onto the screen.
        if self.bossState == B_FIGHT:
            p = self.bossPhase
            target.fill_rect(2, 1, 116 * self.bossHp // self.bossMaxHp, 2, 1)
            for k in range(len(PHASE_HP) - 1 - p):
                target.fill_rect(2 + k * 5, 5, 3, 3, 12)     # one square per phase still to come
            secs = (self.phaseEnd - self.now + 999) // 1000
            target.print(str(secs), 106, 5, 12, image.font5)
            if PHASE_SPELL[p] == 1:
                name = PHASE_NAME[p]
                target.fill_rect(0, 11, 120, 8, 12)
                target.print(name, 118 - len(name) * CHAR_W, 12, 1, image.font5)
        if self.now < self.bannerUntil:
            target.fill_rect(0, 48, 120, 22, 12)
            target.print(self.bannerText, 60 - len(self.bannerText) * CHAR_W // 2, 51, 1, image.font5)
            target.print(self.bannerText2, 60 - len(self.bannerText2) * CHAR_W // 2, 61, 5, image.font5)
        if self.state == ST_CLEAR:
            target.fill_rect(0, 36, 120, 46, 12)
            target.print("Stage Clear!", 24, 41, 5, image.font8)
            target.print("Score " + str(self.score), 6, 56, 1, image.font5)
            target.print("A: back to title", 6, 70, 9, image.font5)


G = Game()


def onUpdate():
    G.update()


def drawAll(target: Image, camera: scene.Camera):
    G.draw(target, camera)


scene.set_background_color(6)
scene.create_renderable(0, drawAll)
game.on_update(onUpdate)
