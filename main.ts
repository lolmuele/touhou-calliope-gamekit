//  =====================================================================
//   Bullet hell stage for the Calliope gamekit -- branch "perf-game"
// 
//   Three stages: title screen (pick the start stage), then per stage ~70 s of fairy waves and a boss
//   with normal attacks and spell cards; stage clear -> next stage (score, lives, bombs, power carry over);
//   all clear after stage 3. Saved high score. Power items raise the shot tier.
//   HOW IT WORKS: read GUIDE.md next to this file (frame loop, pools, units, stage script, boss, items).
// 
//   Performance rules this file follows (measured on the device, NOTES.md section 7):
//    * NO sprites and NO overlap handlers. Everything is numbers in lists ("pools"), drawn by ONE renderable
//      (drawAll at the very bottom). The engine calls G.update() and then G.draw() once per frame.
//    * Positions are integers in 1/16 px (FP units). Velocities are FP per second. Moving: x += vx * dt // 1000.
//    * Pools: live objects sit at index 0 .. count-1; removing object i copies the LAST one into slot i.
//    * One game clock (self.now, at most +100 ms per frame) drives every timer.
// 
//   HUD bottom (while SHOW_PERF = True): "avg/worst" frame ms, then "update+draw" ms of this file's code.
//  =====================================================================
let FP = 16
//  fixed point: 16 units = 1 pixel
let STAGE_W = 120
//  the stage is x 0..120, the HUD is x 120..160
let SHOW_PERF = true
let TITLE_1 = "Embodiment of"
let TITLE_2 = "MakeCode Despair"
//  3x5 digits 0-9 for the HUD score (3 pixels per row, 5 rows, read left to right, top to bottom)
let DIGITS_3X5 = ["111101101101111", "010110010010111", "111001111100111", "111001111001111", "101101111001001", "111100111001111", "111100111101111", "111001010010010", "111101111101111", "111101111001111"]
let CHAR_W = 6
//  image.font5 is 6 px per character (5 + 1 space)
//  game states
let ST_TITLE = 0
let ST_PLAY = 1
let ST_CLEAR = 2
//  --- player ---
let PLAYER_SPEED = 80
//  px/s, halved while B (focus) is held
let PLAYER_HIT = 1 * FP
//  player hit box half-size; the bullet's own radius is added (BT_RAD)
let GRAZE_R = 8 * FP
//  graze box half-size (plus the bullet's radius)
let GRAB_R = 8 * FP
//  items are collected within 8 px
let COLLECT_Y = 32 * FP
//  above this line every item flies to the player
let INVULN_MS = 3000
//  i-frames after a hit
let BOMB_MS = 6000
//  bomb length (also the minimum time between bombs)
let BOMB_DPS = 600
//  bomb damage per second to everything inside the beam (boss takes half)
let BEAM_HALF_W = 23 * FP
//  the beam (masterSpark image, 47x120) reaches 23 px left and right of the player
let BEAM_TOP = 126 * FP
//  ... from 126 px above the player
let BEAM_BOTTOM = 6 * FP
//  ... to 6 px above the player
let SHOT_MS = 83
//  one volley every 83 ms
let SHOT_SPEED = 250
//  px/s
let POWER_MAX = 128
let DEATH_POWER_LOSS = 16
//  shot tiers. Angle 180 = straight up. A tier starts at TIER_MIN_POWER power.
let TIER_MIN_POWER = [0, 8, 32, 64, 96, 128]
let TIER_ANGLES = [[180], [180], [183, 177], [185, 180, 175], [185, 180, 175], [189, 185, 180, 175, 171]]
let TIER_DAMAGE = [[48], [32], [22, 22], [15, 20, 15], [15, 20, 15], [12, 15, 20, 15, 12]]
let TIER_LASER = [0, 3, 3, 4, 5, 6]
//  laser damage per 1/60 s, for each of the 2 lasers (0 = no lasers)
let SHOT_HIT_Y = 12 * FP
//  a shot hits when its centre is this close vertically (x: KIND_HIT / BOSS_HIT_X)
let LASER_HIT_X = 11 * FP
//  laser (6 px wide) touches an enemy within 3 + 8 px
//  --- enemy bullet types: index into these lists ---
let BT_BALL = 0
//  redBall 8x8
let BT_PELLET = 1
//  pellet 4x4
let BT_ORB = 2
//  bigOrb 12x12
let BT_BLUE = 3
//  redBall recoloured vivid blue (made once at start, no extra asset)
let BT_STAR = 4
//  starBullet 7x7
let BT_RAD = [2, 1, 4, 2, 2]
//  hit radius in px (added to PLAYER_HIT and GRAZE_R)
let BT_HALF = [4, 2, 6, 4, 3]
//  half the image size, for drawing
//  --- enemy kinds: index into these lists ---
let K_SMALL = 0
let K_MID = 1
let K_BIG = 2
let K_WISP = 3
//  a little spirit that sprays a turning ring of pellets while it hovers
let KIND_HP = [60, 320, 900, 240]
//  stage 1 values; later stages multiply them by STAGE_HP_PCT
let KIND_SCORE = [100, 500, 2000, 300]
let KIND_FIRE_MS = [0, 900, 1300, 400]
//  while waiting at a route point, fire again every this many ms (0 = never)
let KIND_HIT = [8, 9, 10, 8]
//  px: a player shot hits within this distance (x)
let KIND_BODY = [4, 5, 6, 4]
//  px: the player dies touching the enemy this close
let KIND_HALF = [6, 7, 8, 5]
//  half the image size, for drawing
//  --- item types ---
let IT_STAR = 0
//  from bombs and cleared bullets: always flies to the player
let IT_POWER = 1
//  +1 power
let IT_BIG = 2
//  +8 power
let IT_POINT = 3
//  100..500 points (more the higher the player is)
let ITEM_HALF = [2, 3, 4, 3]
let ITEM_GRAVITY = 150 * FP
//  FP per second per second
let ITEM_FALL = 40 * FP
//  top falling speed
//  --- routes. point = [x, y, speed px/s to get there, wait ms after arriving, fire on arrival 1/0] ---
//  The enemy starts on point 0. After the last point it keeps its velocity until it leaves the screen.
//  A spawn adds an x offset to every point and can mirror the route (x becomes 120 - x).
let ROUTES = [[[0, -10, 0, 0, 0], [0, 35, 60, 600, 1], [-30, -20, 50, 0, 0]], [[-10, 15, 0, 0, 0], [40, 30, 50, 0, 1], [80, 40, 50, 0, 1], [140, 50, 50, 0, 0]], [[0, -12, 0, 0, 0], [0, 30, 40, 4000, 1], [0, -30, 30, 0, 0]], [[-10, 10, 0, 0, 0], [45, 55, 70, 0, 1], [130, 20, 70, 0, 0]], [[0, -10, 0, 0, 0], [0, 50, 35, 0, 1], [0, 140, 35, 0, 0]], [[0, -10, 0, 0, 0], [30, 30, 55, 0, 1], [0, 60, 55, 0, 1], [30, 90, 55, 0, 0], [0, 140, 55, 0, 0]], [[-10, 24, 0, 0, 0], [25, 24, 60, 3000, 1], [-20, 8, 60, 0, 0]], [[-10, -5, 0, 0, 0], [30, 22, 65, 0, 0], [60, 30, 65, 0, 1], [90, 22, 65, 0, 0], [130, -5, 65, 0, 0]], [[0, -10, 0, 0, 0], [0, 52, 70, 1500, 1], [0, -30, 40, 0, 0]]]
//  0 drop in, pause, leave up
//  1 sweep across
//  2 hover 4 s, leave up
//  3 swoop down and out
//  4 fall straight through
//  5 zigzag down
//  6 in from the side, hover 3 s, back out
//  7 arc across the top
//  8 dive in low, hover 1.5 s, retreat
//  --- the stage scripts. One line = a group of enemies:
//  [start ms, kind, route, mirror 1/0, x offset, how many, ms between them, x offset added per enemy]
let STAGE1 = [[1500, K_SMALL, 0, 0, 20, 5, 350, 15], [4500, K_SMALL, 0, 1, 20, 5, 350, 15], [7500, K_SMALL, 1, 0, 0, 6, 400, 0], [9500, K_SMALL, 1, 1, 0, 6, 400, 0], [12500, K_MID, 2, 0, 30, 1, 0, 0], [12500, K_MID, 2, 1, 30, 1, 0, 0], [14000, K_SMALL, 4, 0, 10, 4, 500, 30], [19000, K_SMALL, 3, 0, 0, 6, 300, 0], [22000, K_SMALL, 3, 1, 0, 6, 300, 0], [25000, K_BIG, 2, 0, 60, 1, 0, 0], [26000, K_SMALL, 0, 0, 10, 4, 600, 12], [26300, K_SMALL, 0, 1, 10, 4, 600, 12], [32000, K_MID, 2, 0, 20, 3, 900, 40], [36000, K_SMALL, 1, 0, 0, 8, 300, 0], [37500, K_SMALL, 1, 1, 0, 8, 300, 0], [42000, K_BIG, 2, 0, 35, 1, 0, 0], [42000, K_BIG, 2, 1, 35, 1, 0, 0], [44000, K_SMALL, 4, 0, 5, 6, 400, 22], [50000, K_SMALL, 3, 0, 0, 5, 250, 0], [51500, K_SMALL, 3, 1, 0, 5, 250, 0], [53000, K_MID, 2, 0, 25, 1, 0, 0], [53000, K_MID, 2, 1, 25, 1, 0, 0], [54500, K_MID, 2, 0, 60, 1, 0, 0], [58000, K_SMALL, 0, 0, 15, 6, 250, 15], [59500, K_SMALL, 0, 1, 15, 6, 250, 15], [62000, K_SMALL, 1, 0, 0, 10, 250, 0]]
let STAGE2 = [[1500, K_SMALL, 7, 0, 0, 7, 300, 0], [4500, K_SMALL, 7, 1, 0, 7, 300, 0], [8000, K_WISP, 2, 0, 30, 1, 0, 0], [8000, K_WISP, 2, 1, 30, 1, 0, 0], [11000, K_SMALL, 5, 0, 10, 4, 500, 20], [14000, K_SMALL, 5, 1, 10, 4, 500, 20], [17000, K_MID, 6, 0, 0, 1, 0, 0], [17000, K_MID, 6, 1, 0, 1, 0, 0], [20500, K_SMALL, 3, 0, 0, 6, 280, 0], [22000, K_SMALL, 3, 1, 0, 6, 280, 0], [25000, K_BIG, 2, 0, 60, 1, 0, 0], [26500, K_WISP, 8, 0, 20, 1, 0, 0], [26500, K_WISP, 8, 1, 20, 1, 0, 0], [31000, K_SMALL, 0, 0, 10, 6, 300, 18], [32500, K_SMALL, 0, 1, 10, 6, 300, 18], [36000, K_MID, 2, 0, 25, 3, 700, 35], [40000, K_SMALL, 7, 0, 0, 8, 250, 0], [41000, K_SMALL, 7, 1, 0, 8, 250, 0], [45000, K_BIG, 6, 0, 0, 1, 0, 0], [45000, K_BIG, 6, 1, 0, 1, 0, 0], [49500, K_WISP, 2, 0, 60, 1, 0, 0], [50500, K_SMALL, 4, 0, 8, 6, 350, 20], [55000, K_MID, 8, 0, 30, 1, 0, 0], [55000, K_MID, 8, 1, 30, 1, 0, 0], [58000, K_SMALL, 5, 0, 15, 5, 300, 15], [59000, K_SMALL, 5, 1, 15, 5, 300, 15], [62000, K_SMALL, 1, 0, 0, 10, 220, 0], [63000, K_WISP, 2, 0, 40, 1, 0, 0]]
let STAGE3 = [[1500, K_SMALL, 1, 0, 0, 8, 250, 0], [3500, K_SMALL, 1, 1, 0, 8, 250, 0], [6500, K_MID, 6, 0, 0, 1, 0, 0], [6500, K_MID, 6, 1, 0, 1, 0, 0], [9500, K_WISP, 2, 0, 20, 1, 0, 0], [9500, K_WISP, 2, 1, 20, 1, 0, 0], [10500, K_SMALL, 4, 0, 5, 6, 300, 22], [15000, K_SMALL, 7, 0, 0, 8, 220, 0], [16000, K_SMALL, 7, 1, 0, 8, 220, 0], [19500, K_BIG, 2, 0, 35, 1, 0, 0], [19500, K_BIG, 2, 1, 35, 1, 0, 0], [24500, K_SMALL, 5, 0, 10, 6, 300, 16], [25500, K_SMALL, 5, 1, 10, 6, 300, 16], [29000, K_WISP, 8, 0, 25, 2, 900, 30], [29000, K_WISP, 8, 1, 25, 2, 900, 30], [34000, K_MID, 2, 0, 20, 3, 600, 40], [38000, K_SMALL, 3, 0, 0, 7, 250, 0], [39000, K_SMALL, 3, 1, 0, 7, 250, 0], [42000, K_BIG, 6, 0, 0, 1, 0, 0], [42000, K_BIG, 6, 1, 0, 1, 0, 0], [46500, K_SMALL, 0, 0, 10, 8, 220, 12], [47500, K_SMALL, 0, 1, 10, 8, 220, 12], [51000, K_WISP, 2, 0, 60, 1, 0, 0], [52000, K_MID, 6, 0, 0, 2, 1500, 25], [52000, K_MID, 6, 1, 0, 2, 1500, 25], [57000, K_SMALL, 7, 0, 0, 10, 200, 0], [58000, K_SMALL, 7, 1, 0, 10, 200, 0], [61000, K_BIG, 2, 0, 60, 1, 0, 0], [62000, K_SMALL, 5, 0, 5, 6, 280, 18], [63000, K_SMALL, 5, 1, 5, 6, 280, 18], [66000, K_SMALL, 1, 0, 0, 10, 200, 0], [67000, K_SMALL, 1, 1, 0, 10, 200, 0]]
//  --- one entry per stage (stage 1 is index 0). To add a stage: add one entry to EVERY list below,
//      a new STAGEn script, a boss image (added to self.bossImgs in __init__), and a pattern function
//      called from bossPattern. GUIDE.md section 7b has the step-by-step.
let STAGES = [STAGE1, STAGE2, STAGE3]
let STAGE_NAMES = ["The Old Gate", "Lantern Bridge", "Observatory"]
let STAGE_BG = [6, 13, 9]
//  background colour: tan, skin, ice blue
let STAGE_BOSS_AT = [68000, 70000, 72000]
//  the boss comes at this stage time, once no enemy is left
let STAGE_HP_PCT = [100, 130, 160]
//  enemy HP in % of KIND_HP (you have more power later)
let STAGE_PRACTICE_POWER = [0, 48, 96]
//  power when STARTING at this stage from the title screen
//  --- bosses: one entry per stage; inside it, one entry per phase ---
let BOSS_NAMES = ["Kagiko Tozashi", "Akari Hibana", "Kanade Hoshiyomi"]
//  max 20 characters
let BOSS_SHORT = ["Kagiko", "Akari", "Kanade"]
//  shown next to the HP bar
let BOSS_TITLES = ["Lock of the Old Gate", "Night Bridge Lantern", "Reader of the Stars"]
let STAGE_MAGIC_COL = [4, 4, 8]
//  colour of the boss's magic circle: dark red, dark red, blue
let STAGE_SPELL_COL = [13, 1, 1]
//  colour of the rings behind a spell card: skin, white, white
let BOSS_PHASE_HP = [[8000, 11000, 10000, 11000], [8000, 10000, 10000, 11000], [10000, 13000, 11000, 13000, 16000]]
let BOSS_PHASE_MS = [[35000, 40000, 35000, 45000], [35000, 40000, 35000, 45000], [35000, 45000, 35000, 45000, 55000]]
//  time limit of each phase
let BOSS_PHASE_SPELL = [[0, 1, 0, 1], [0, 1, 0, 1], [0, 1, 0, 1, 1]]
//  1 = spell card (name shown, capture bonus)
let BOSS_PHASE_NAME = [["", "Key Sign \"Iron Bars\"", "", "Rust Sign \"Lockdown\""], ["", "Lamp Sign \"Embers\"", "", "Wick Sign \"Candles\""], ["", "Star Sign \"Comets\"", "", "Sky Sign \"Starfall\"", "\"Last Observation\""]]
//  max 20 characters
let BOSS_PHASE_MOVES = [[1, 0, 0, 1], [1, 1, 0, 0], [1, 0, 1, 0, 0]]
//  1 = boss wanders around during this phase
let SPELL_BONUS = 50000
//  + 1000 per second left
//  --- talk before each boss fight. A = next line. One list per stage.
//  DIALOGUE_WHO: 0 = the player speaks (your portrait, left), 1 = the boss (her portrait, right).
//  DIALOGUE_TEXT: 3 lines per box, max 16 characters each ("" = empty line).
let DIALOGUE_WHO = [[1, 0, 1, 0, 1], [1, 1, 0, 1], [1, 0, 1, 0, 1]]
let DIALOGUE_TEXT = [[["Halt! This gate", "has been locked", "for a century."], ["Then it's about", "time somebody", "opened it."], ["I AM the lock.", "Nobody opens me", "without a key."], ["I brought a key.", "It's very bright", "and very loud."], ["Hmph! Then rust", "where you stand!", ""]], [["Out so late? Let", "me light the way", "for you..."], ["...straight down", "into the river!", ""], ["Thanks, but I", "brought my own", "light tonight."], ["Then let's see", "whose flame", "burns longer!"]], [["The stars said a", "loud guest would", "visit tonight."], ["Did they say who", "wins, too?", ""], ["They said: stop", "asking. Dodge.", ""], ["Sounds like they", "don't know.", ""], ["Then I'll write", "the ending into", "the sky myself!"]]]
let BOSS_HIT_X = 10 * FP
let BOSS_HIT_Y = 14 * FP
let BOSS_BODY = 6 * FP
//  boss states
let B_NONE = 0
let B_ENTER = 1
let B_FIGHT = 2
let B_BREAK = 3
let B_DEAD = 4
let B_TALK = 5
//  dialogue before the first phase
//  --- pool sizes ---
let MAX_BULLETS = 160
let MAX_SHOTS = 48
let MAX_ITEMS = 120
let MAX_ENEMIES = 24
//  --- objects leave the play area 16 px outside the stage ---
let OUT_LO = -16 * FP
let OUT_HI_X = (STAGE_W + 16) * FP
let OUT_HI_Y = 136 * FP
//  enemy movement states
let MOVING = 0
let WAITING = 1
let LEAVING = 2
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
    aWasDown: boolean
    dirWasDown: boolean
    stage: number
    startStage: number
    stageStart: number
    clearReal: number
    bannerText: string
    bannerText2: string
    bannerUntil: number
    px: number
    py: number
    focused: boolean
    tier: number
    power: number
    lives: number
    bombs: number
    lastHit: number
    bombStart: number
    nextShot: number
    blockBomb: boolean
    highScore: number
    score: number
    graze: number
    kills: number
    continues: number
    hudChanged: boolean
    lastHud: number
    gameOverActive: boolean
    goYes: boolean
    goArmed: boolean
    sinT: number[]
    tvx: number[][]
    tvy: number[][]
    hitR: number[]
    grazeR: number[]
    spT: number[]
    spKind: number[]
    spRoute: number[]
    spOff: number[]
    spMir: number[]
    nextSpawn: number
    bn: number
    bx: number[]
    by: number[]
    bvx: number[]
    bvy: number[]
    btype: number[]
    bgr: number[]
    sn: number
    sx: number[]
    sy: number[]
    svx: number[]
    svy: number[]
    sdmg: number[]
    itn: number
    ix: number[]
    iy: number[]
    ivy: number[]
    itype: number[]
    ihome: number[]
    en: number
    ex: number[]
    ey: number[]
    evx: number[]
    evy: number[]
    ehp: number[]
    ekind: number[]
    eroute: number[]
    eoff: number[]
    emir: number[]
    epoint: number[]
    estate: number[]
    etime: number[]
    enext: number[]
    bossState: number
    bossPhase: number
    bossX: number
    bossY: number
    bossVX: number
    bossVY: number
    bossTX: number
    bossTY: number
    bossMoveEnd: number
    bossHp: number
    bossMaxHp: number
    bossWait: number
    bossWander: number
    phaseEnd: number
    bossNext: number
    bossNext2: number
    bossAngle: number
    bossFlip: number
    bossDeadAt: number
    talk: number
    spellOk: boolean
    autoCollect: boolean
    phHp: number[]
    phMs: number[]
    phSpell: number[]
    phName: string[]
    phMoves: number[]
    bulletImgs: Image[]
    enemyImgs: Image[]
    itemImgs: Image[]
    bossImgs: Image[]
    bossImg: Image
    shotImg: Image
    orbImg: Image
    laserImg: Image
    sparkImg: Image
    hitImg: Image
    skinImg: Image
    livesImg: Image
    bombsImg: Image
    hudBase: Image
    hudImg: Image
    goImg: Image
    digitImgs: Image[]
    titleImg: Image
    constructor() {
        let rowx: number[];
        let rowy: number[];
        let i: number;
        let dimg: Image;
        let pat: string;
        //  ---------------- clocks and perf counters ----------------
        this.now = 0
        //  game clock (ms), at most +100 per frame, stops while paused
        this.lastReal = game.runtime()
        this.lastMicros = control.micros()
        this.frames = 0
        this.frameSum = 0
        this.frameMax = 0
        this.updSum = 0
        this.drawSum = 0
        this.perf1 = ""
        this.perf2 = ""
        //  ---------------- game state ----------------
        this.state = ST_TITLE
        this.aWasDown = true
        //  A must be released before it counts as a new press
        this.dirWasDown = true
        //  same for left/right on the title screen
        this.stage = 0
        //  index into STAGES (0 = stage 1)
        this.startStage = 0
        //  picked on the title screen
        this.stageStart = 0
        this.clearReal = 0
        this.bannerText = ""
        this.bannerText2 = ""
        this.bannerUntil = 0
        //  ---------------- player ----------------
        this.px = 60 * FP
        this.py = 100 * FP
        this.focused = false
        this.tier = 0
        this.power = 0
        this.lives = 3
        this.bombs = 3
        this.lastHit = -INVULN_MS
        this.bombStart = -BOMB_MS
        this.nextShot = 0
        this.blockBomb = false
        //  ---------------- score / HUD state ----------------
        this.highScore = 0
        if (settings.exists("hiscore")) {
            this.highScore = settings.readNumber("hiscore")
        }
        
        this.score = 0
        this.graze = 0
        this.kills = 0
        this.continues = 3
        this.hudChanged = true
        this.lastHud = -1000
        this.gameOverActive = false
        this.goYes = false
        this.goArmed = false
        //  ---------------- lookup tables (worked out once) ----------------
        //  sinT[a] = sin(a degrees) * 1024. cos(a) = sinT[(a + 90) % 360]
        this.sinT = []
        for (let a = 0; a < 360; a++) {
            this.sinT.push(Math.round(Math.sin(a * Math.PI / 180) * 1024))
        }
        this.tvx = []
        this.tvy = []
        for (let t = 0; t < TIER_ANGLES.length; t++) {
            rowx = []
            rowy = []
            for (let ang of TIER_ANGLES[t]) {
                rowx.push(Math.idiv(SHOT_SPEED * FP * this.sinT[ang], 1024))
                rowy.push(Math.idiv(SHOT_SPEED * FP * this.sinT[(ang + 90) % 360], 1024))
            }
            this.tvx.push(rowx)
            this.tvy.push(rowy)
        }
        this.hitR = []
        //  per bullet type: player hit distance, graze distance
        this.grazeR = []
        for (let r of BT_RAD) {
            this.hitR.push(PLAYER_HIT + r * FP)
            this.grazeR.push(GRAZE_R + r * FP)
        }
        //  ---------------- the stage script, expanded to one entry per enemy, sorted by time ----------------
        //  (filled by loadStage when a stage starts)
        this.spT = []
        this.spKind = []
        this.spRoute = []
        this.spOff = []
        this.spMir = []
        this.nextSpawn = 0
        //  ---------------- enemy bullets pool ----------------
        this.bn = 0
        this.bx = []
        this.by = []
        this.bvx = []
        this.bvy = []
        this.btype = []
        //  BT_BALL, BT_PELLET, BT_ORB
        this.bgr = []
        //  1 once the player grazed this bullet
        for (i = 0; i < MAX_BULLETS; i++) {
            this.bx.push(0)
            this.by.push(0)
            this.bvx.push(0)
            this.bvy.push(0)
            this.btype.push(0)
            this.bgr.push(0)
        }
        //  ---------------- player shots pool ----------------
        this.sn = 0
        this.sx = []
        this.sy = []
        this.svx = []
        this.svy = []
        this.sdmg = []
        for (i = 0; i < MAX_SHOTS; i++) {
            this.sx.push(0)
            this.sy.push(0)
            this.svx.push(0)
            this.svy.push(0)
            this.sdmg.push(0)
        }
        //  ---------------- items pool ----------------
        this.itn = 0
        this.ix = []
        this.iy = []
        this.ivy = []
        //  falling speed (FP per second); unused while homing
        this.itype = []
        //  IT_STAR, IT_POWER, IT_BIG, IT_POINT
        this.ihome = []
        //  1 = flies to the player
        for (i = 0; i < MAX_ITEMS; i++) {
            this.ix.push(0)
            this.iy.push(0)
            this.ivy.push(0)
            this.itype.push(0)
            this.ihome.push(0)
        }
        //  ---------------- enemies pool ----------------
        this.en = 0
        this.ex = []
        this.ey = []
        this.evx = []
        this.evy = []
        this.ehp = []
        this.ekind = []
        //  K_SMALL, K_MID, K_BIG
        this.eroute = []
        //  index into ROUTES
        this.eoff = []
        //  x offset (px) added to the route
        this.emir = []
        //  1 = route mirrored
        this.epoint = []
        //  route point it is going to / waiting at
        this.estate = []
        //  MOVING, WAITING, LEAVING
        this.etime = []
        //  MOVING: when it arrives, WAITING: when the wait ends
        this.enext = []
        //  WAITING: when it fires again
        for (i = 0; i < MAX_ENEMIES; i++) {
            this.ex.push(0)
            this.ey.push(0)
            this.evx.push(0)
            this.evy.push(0)
            this.ehp.push(0)
            this.ekind.push(0)
            this.eroute.push(0)
            this.eoff.push(0)
            this.emir.push(0)
            this.epoint.push(0)
            this.estate.push(0)
            this.etime.push(0)
            this.enext.push(0)
        }
        //  ---------------- boss (only ever one, so plain fields) ----------------
        this.bossState = B_NONE
        this.bossPhase = 0
        this.bossX = 0
        this.bossY = 0
        this.bossVX = 0
        this.bossVY = 0
        this.bossTX = 0
        //  where it is flying to
        this.bossTY = 0
        this.bossMoveEnd = 0
        //  0 = not moving
        this.bossHp = 0
        this.bossMaxHp = 1
        this.bossWait = 0
        //  ENTER/BREAK/DEAD: when that state ends
        this.bossWander = 0
        //  when it picks the next place to fly to
        this.phaseEnd = 0
        //  time limit of the current phase
        this.bossNext = 0
        //  pattern timers
        this.bossNext2 = 0
        this.bossAngle = 0
        this.bossFlip = 0
        this.bossDeadAt = 0
        this.talk = 0
        //  B_TALK: which dialogue box is showing
        this.spellOk = true
        //  no hit and no bomb during this spell card so far
        this.autoCollect = false
        //  after the boss dies every item flies to the player
        //  this stage's boss tables (loadStage points them at the right row of BOSS_PHASE_...)
        this.phHp = BOSS_PHASE_HP[0]
        this.phMs = BOSS_PHASE_MS[0]
        this.phSpell = BOSS_PHASE_SPELL[0]
        this.phName = BOSS_PHASE_NAME[0]
        this.phMoves = BOSS_PHASE_MOVES[0]
        //  ---------------- images (looked up once) ----------------
        let blueBall = assets.image`redBall`.clone()
        blueBall.replace(2, 10)
        //  red #F4423F -> vivid blue #3F36E9
        this.bulletImgs = [assets.image`redBall`, assets.image`pellet`, assets.image`bigOrb`, blueBall, assets.image`starBullet`]
        this.enemyImgs = [assets.image`fairySmall`, assets.image`fairyMid`, assets.image`fairyBig`, assets.image`wisp`]
        this.itemImgs = [assets.image`starItem`, assets.image`powerItemSmall`, assets.image`powerItemBig`, assets.image`pointItem`]
        //  one boss image per stage, 16x24 each. assets.image() needs the name written out, not a variable.
        this.bossImgs = [assets.image`bossKagiko`, assets.image`bossAkari`, assets.image`bossKanade`]
        this.bossImg = this.bossImgs[0]
        this.shotImg = assets.image`marisaShotImage2`
        //  8x8
        this.orbImg = assets.image`miniHakkero`
        //  8x8
        this.laserImg = assets.image`marisaLaser`
        //  6x120
        this.sparkImg = assets.image`masterSpark`
        //  47x120, the bomb beam
        this.hitImg = assets.image`hitboxImage`
        //  2x2
        this.skinImg = assets.tile`marisa`
        //  16x16
        this.livesImg = assets.image`livesStar`
        this.bombsImg = assets.image`bombsStar`
        //  HUD: the labels never change, so they are printed once on a base image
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
        this.goImg = assets.image`gameOver`.clone()
        //  small 3x5 digits for the score lines (see printScore), vivid blue like the other HUD numbers
        this.digitImgs = []
        for (let d = 0; d < 10; d++) {
            dimg = image.create(3, 5)
            pat = DIGITS_3X5[d]
            for (let k = 0; k < 15; k++) {
                if (pat[k] == "1") {
                    dimg.setPixel(k % 3, Math.idiv(k, 3), 10)
                }
                
            }
            this.digitImgs.push(dimg)
        }
        //  title screen: rebuilt only when the start stage changes
        this.titleImg = image.create(160, 120)
        this.buildTitle()
    }
    
    public buildTitle() {
        let t = this.titleImg
        t.fill(12)
        t.printCenter(TITLE_1, 10, 5, image.font8)
        t.printCenter(TITLE_2, 21, 5, image.font8)
        t.printCenter("A: start", 40, 1, image.font8)
        let s = this.startStage
        t.printCenter("< Stage " + ("" + (s + 1)) + " >", 54, 1, image.font5)
        t.printCenter(STAGE_NAMES[s], 62, 9, image.font5)
        if (s > 0) {
            t.printCenter("(practice: power " + ("" + STAGE_PRACTICE_POWER[s]) + ")", 70, 6, image.font5)
        }
        
        t.printCenter("arrows: move", 80, 9, image.font5)
        t.printCenter("B: focus  A: bomb", 88, 9, image.font5)
        t.printCenter("shooting is automatic", 96, 9, image.font5)
        t.printCenter("High score " + ("" + this.highScore), 108, 1, image.font5)
    }
    
    public addSpawn(t: number, kind: number, route: number, off: number, mir: number) {
        //  append, then slide it back until the list is sorted by time (insertion sort, runs once at start)
        this.spT.push(t)
        this.spKind.push(kind)
        this.spRoute.push(route)
        this.spOff.push(off)
        this.spMir.push(mir)
        let j = this.spT.length - 1
        while (j > 0 && this.spT[j - 1] > t) {
            this.spT[j] = this.spT[j - 1]
            this.spKind[j] = this.spKind[j - 1]
            this.spRoute[j] = this.spRoute[j - 1]
            this.spOff[j] = this.spOff[j - 1]
            this.spMir[j] = this.spMir[j - 1]
            j -= 1
        }
        this.spT[j] = t
        this.spKind[j] = kind
        this.spRoute[j] = route
        this.spOff[j] = off
        this.spMir[j] = mir
    }
    
    //  =================================================================
    //   main update, called once per frame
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
        
        if (this.state == ST_TITLE) {
            this.titleInput()
            if (this.aTapped()) {
                this.startGame()
            }
            
        } else if (this.state == ST_CLEAR) {
            if (this.aTapped() && real - this.clearReal > 1500) {
                if (this.stage + 1 < STAGES.length) {
                    this.nextStage()
                } else {
                    this.saveHighScore()
                    game.reset()
                }
                
            }
            
        } else if (this.gameOverActive) {
            this.gameOverInput()
        } else {
            this.now += dt
            this.movePlayer(dt)
            this.bombInput()
            this.shoot()
            this.moveShots(dt)
            this.laserDamage(dt)
            this.bombDamage(dt)
            this.stageScript()
            this.moveEnemies(dt)
            this.updateBoss(dt)
            this.moveBullets(dt)
            this.moveItems(dt)
            if (this.lives <= 0) {
                this.startGameOver()
            }
            
        }
        
        //  rebuild the HUD at most 10 times a second (it is a 40x120 image copy plus some prints)
        if (this.hudChanged && real - this.lastHud >= 100) {
            this.buildHud()
            this.lastHud = real
        }
        
        this.perfCount(t0)
    }
    
    public aTapped() {
        //  True only on the frame A goes down (holding A does not repeat)
        let down = controller.A.isPressed()
        let tapped = down && !this.aWasDown
        this.aWasDown = down
        return tapped
    }
    
    public titleInput() {
        let s: number;
        //  left / right pick the start stage (one step per press)
        let left = controller.left.isPressed()
        let right = controller.right.isPressed()
        if ((left || right) && !this.dirWasDown) {
            s = this.startStage
            if (left && s > 0) {
                s -= 1
            }
            
            if (right && s < STAGES.length - 1) {
                s += 1
            }
            
            if (s != this.startStage) {
                this.startStage = s
                this.buildTitle()
            }
            
        }
        
        this.dirWasDown = left || right
    }
    
    public startGame() {
        this.state = ST_PLAY
        this.loadStage(this.startStage)
        if (this.startStage > 0) {
            this.setPower(STAGE_PRACTICE_POWER[this.startStage])
        }
        
    }
    
    public nextStage() {
        //  score, lives, bombs, power, graze and continues carry over
        this.state = ST_PLAY
        this.loadStage(this.stage + 1)
    }
    
    public loadStage(s: number) {
        //  everything a stage needs: its script, its boss, an empty screen
        this.stage = s
        this.stageStart = this.now
        this.spT = []
        this.spKind = []
        this.spRoute = []
        this.spOff = []
        this.spMir = []
        for (let g of STAGES[s]) {
            for (let c = 0; c < g[5]; c++) {
                this.addSpawn(g[0] + c * g[6], g[1], g[2], g[4] + c * g[7], g[3])
            }
        }
        this.nextSpawn = 0
        this.phHp = BOSS_PHASE_HP[s]
        this.phMs = BOSS_PHASE_MS[s]
        this.phSpell = BOSS_PHASE_SPELL[s]
        this.phName = BOSS_PHASE_NAME[s]
        this.phMoves = BOSS_PHASE_MOVES[s]
        this.bossImg = this.bossImgs[s]
        this.bossState = B_NONE
        this.autoCollect = false
        this.bn = 0
        this.sn = 0
        this.itn = 0
        this.en = 0
        this.px = 60 * FP
        this.py = 100 * FP
        this.blockBomb = true
        //  A is still held from the title / clear screen
        this.hudChanged = true
        scene.setBackgroundColor(STAGE_BG[s])
        this.setBanner("Stage " + ("" + (s + 1)), STAGE_NAMES[s], 3000)
    }
    
    public setBanner(line1: string, line2: string, ms: number) {
        this.bannerText = line1
        this.bannerText2 = line2
        this.bannerUntil = this.now + ms
    }
    
    public saveHighScore() {
        if (this.score > this.highScore) {
            this.highScore = this.score
            settings.writeNumber("hiscore", this.score)
        }
        
    }
    
    public stageClear() {
        this.bossState = B_NONE
        this.state = ST_CLEAR
        this.score += 20000 * this.lives
        this.saveHighScore()
        this.clearReal = game.runtime()
        this.aWasDown = true
        this.hudChanged = true
    }
    
    //  =================================================================
    //   stage script: spawn every enemy whose time has come, then the boss
    //  =================================================================
    public stageScript() {
        let t = this.now - this.stageStart
        let k = this.nextSpawn
        while (k < this.spT.length && this.spT[k] <= t) {
            this.spawnEnemy(this.spKind[k], this.spRoute[k], this.spOff[k], this.spMir[k])
            k += 1
        }
        this.nextSpawn = k
        if (this.bossState == B_NONE && t >= STAGE_BOSS_AT[this.stage] && this.en == 0 && this.state == ST_PLAY) {
            this.startBoss()
        }
        
    }
    
    //  =================================================================
    //   player
    //  =================================================================
    public movePlayer(dt: number) {
        let dx = 0
        let dy = 0
        if (controller.up.isPressed()) {
            dy -= 1
        }
        
        if (controller.down.isPressed()) {
            dy += 1
        }
        
        if (controller.left.isPressed()) {
            dx -= 1
        }
        
        if (controller.right.isPressed()) {
            dx += 1
        }
        
        this.focused = controller.B.isPressed()
        let speed = PLAYER_SPEED * FP
        if (this.focused) {
            speed = Math.idiv(speed, 2)
        }
        
        let step = Math.idiv(speed * dt, 1000)
        let x = this.px + dx * step
        let y = this.py + dy * step
        if (x < 4 * FP) {
            x = 4 * FP
        }
        
        if (x > 115 * FP) {
            x = 115 * FP
        }
        
        if (y < 6 * FP) {
            y = 6 * FP
        }
        
        if (y > 114 * FP) {
            y = 114 * FP
        }
        
        this.px = x
        this.py = y
    }
    
    public shoot() {
        let n: number;
        if (this.now < this.nextShot || this.bossState == B_TALK) {
            return
        }
        
        //  add to the time instead of setting it to now, so the average rate stays exact at 40 ms frames
        this.nextShot += SHOT_MS
        if (this.nextShot < this.now) {
            this.nextShot = this.now
        }
        
        let vxs = this.tvx[this.tier]
        let vys = this.tvy[this.tier]
        let dmgs = TIER_DAMAGE[this.tier]
        let x = this.px
        let y = this.py - 8 * FP
        for (let k = 0; k < vxs.length; k++) {
            n = this.sn
            if (n < MAX_SHOTS) {
                this.sx[n] = x
                this.sy[n] = y
                this.svx[n] = vxs[k]
                this.svy[n] = vys[k]
                this.sdmg[n] = dmgs[k]
                this.sn = n + 1
            }
            
        }
    }
    
    public setPower(p: number) {
        if (p < 0) {
            p = 0
        }
        
        if (p > POWER_MAX) {
            p = POWER_MAX
        }
        
        this.power = p
        let t = 0
        for (let k = 0; k < TIER_MIN_POWER.length; k++) {
            if (p >= TIER_MIN_POWER[k]) {
                t = k
            }
            
        }
        this.tier = t
        this.hudChanged = true
    }
    
    public bombInput() {
        if (this.bossState == B_TALK) {
            this.blockBomb = true
            //  A turns the pages; after the talk, release A before it can bomb
            return
        }
        
        if (!controller.A.isPressed()) {
            this.blockBomb = false
            return
        }
        
        if (this.blockBomb || this.bombs <= 0 || this.now - this.bombStart < BOMB_MS) {
            return
        }
        
        this.bombs -= 1
        this.bombStart = this.now
        this.spellOk = false
        this.hudChanged = true
        this.clearBullets(true)
    }
    
    public bombDamage(dt: number) {
        let half: number;
        let y: number;
        if (this.now - this.bombStart >= BOMB_MS) {
            return
        }
        
        //  only what overlaps the beam is hurt: the beam box plus the target's own half size
        let dmg = Math.idiv(BOMB_DPS * dt, 1000)
        let px = this.px
        let top = this.py - BEAM_TOP
        let bottom = this.py - BEAM_BOTTOM
        let j = 0
        while (j < this.en) {
            half = KIND_HALF[this.ekind[j]] * FP
            y = this.ey[j]
            if (y >= 0 && y >= top - half && y <= bottom + half && Math.abs(this.ex[j] - px) <= BEAM_HALF_W + half) {
                this.ehp[j] -= dmg
            }
            
            j += 1
        }
        if (this.bossState == B_FIGHT) {
            y = this.bossY
            if (y >= top - 12 * FP && y <= bottom + 12 * FP && Math.abs(this.bossX - px) <= BEAM_HALF_W + 8 * FP) {
                this.bossHp -= Math.idiv(dmg, 2)
            }
            
        }
        
    }
    
    public playerHit() {
        this.lives -= 1
        this.bombs = 3
        this.lastHit = this.now
        this.spellOk = false
        this.hudChanged = true
        scene.cameraShake(2, 300)
        this.clearBullets(false)
        //  give the player room to breathe
        if (this.power > 0) {
            //  some of the lost power flies out of the player and can be caught again
            for (let k = 0; k < 4; k++) {
                this.dropItem(this.px, this.py - 8 * FP, IT_POWER)
            }
        }
        
        this.setPower(this.power - DEATH_POWER_LOSS)
    }
    
    public invulnerable() {
        return this.now - this.lastHit < INVULN_MS || this.now - this.bombStart < BOMB_MS
    }
    
    //  =================================================================
    //   player shots: move, leave the screen, hit enemies and the boss
    //  =================================================================
    public moveShots(dt: number) {
        let x: number;
        let y: number;
        let gone: boolean;
        let j: number;
        let n = this.sn
        let sx = this.sx
        let sy = this.sy
        let svx = this.svx
        let svy = this.svy
        let sdmg = this.sdmg
        let ne = this.en
        let ex = this.ex
        let ey = this.ey
        let ehp = this.ehp
        let ek = this.ekind
        let bossOn = this.bossState == B_FIGHT
        let bxx = this.bossX
        let byy = this.bossY
        let i = 0
        while (i < n) {
            x = sx[i] + Math.idiv(svx[i] * dt, 1000)
            y = sy[i] + Math.idiv(svy[i] * dt, 1000)
            gone = y < OUT_LO || x < OUT_LO || x > OUT_HI_X
            if (!gone) {
                j = 0
                while (j < ne) {
                    if (Math.abs(y - ey[j]) <= SHOT_HIT_Y && Math.abs(x - ex[j]) <= KIND_HIT[ek[j]] * FP && ehp[j] > 0) {
                        ehp[j] -= sdmg[i]
                        gone = true
                        break
                    }
                    
                    j += 1
                }
                if (!gone && bossOn && Math.abs(x - bxx) <= BOSS_HIT_X && Math.abs(y - byy) <= BOSS_HIT_Y) {
                    this.bossHp -= sdmg[i]
                    gone = true
                }
                
            }
            
            if (gone) {
                //  swap-remove: the last shot moves into slot i and is handled next
                n -= 1
                sx[i] = sx[n]
                sy[i] = sy[n]
                svx[i] = svx[n]
                svy[i] = svy[n]
                sdmg[i] = sdmg[n]
            } else {
                sx[i] = x
                sy[i] = y
                i += 1
            }
            
        }
        this.sn = n
    }
    
    public laserDamage(dt: number) {
        let off: number;
        let top: number;
        let y: number;
        //  unfocused: orbs at +-12 px, lasers from py-120 to py.  focused: orbs at +-5 px, lasers from py-130 to py-10
        let perFrame = TIER_LASER[this.tier]
        if (perFrame == 0) {
            return
        }
        
        //  damage per 1/60 s, so dps = perFrame * 60. Here: dps * dt / 1000, rounded.
        let dmg = Math.idiv(perFrame * 60 * dt + 500, 1000)
        if (this.focused) {
            off = 5 * FP
            top = this.py - 130 * FP
        } else {
            off = 12 * FP
            top = this.py - 120 * FP
        }
        
        let bottom = top + 120 * FP
        let lx1 = this.px - off
        let lx2 = this.px + off
        let ex = this.ex
        let ey = this.ey
        let ehp = this.ehp
        let j = 0
        while (j < this.en) {
            y = ey[j]
            if (y >= top - 8 * FP && y <= bottom + 8 * FP) {
                if (Math.abs(ex[j] - lx1) <= LASER_HIT_X) {
                    ehp[j] -= dmg
                }
                
                if (Math.abs(ex[j] - lx2) <= LASER_HIT_X) {
                    ehp[j] -= dmg
                }
                
            }
            
            j += 1
        }
        if (this.bossState == B_FIGHT && this.bossY >= top - 12 * FP && this.bossY <= bottom + 12 * FP) {
            if (Math.abs(this.bossX - lx1) <= LASER_HIT_X) {
                this.bossHp -= dmg
            }
            
            if (Math.abs(this.bossX - lx2) <= LASER_HIT_X) {
                this.bossHp -= dmg
            }
            
        }
        
    }
    
    //  =================================================================
    //   bullet patterns. Angles are whole degrees: 0 = down, 90 = right, 180 = up, 270 = left.
    //  =================================================================
    public fire(x: number, y: number, angle: number, speed: number, kind: number) {
        let a = angle % 360
        if (a < 0) {
            a += 360
        }
        
        let s = speed * FP
        this.addBullet(x, y, Math.idiv(s * this.sinT[a], 1024), Math.idiv(s * this.sinT[(a + 90) % 360], 1024), kind)
    }
    
    public aimAt(x: number, y: number): number {
        //  angle from (x, y) to the player
        return Math.round(Math.atan2(this.px - x, this.py - y) * 180 / Math.PI)
    }
    
    public ring(x: number, y: number, offset: number, count: number, speed: number, kind: number) {
        for (let k = 0; k < count; k++) {
            this.fire(x, y, offset + Math.idiv(k * 360, count), speed, kind)
        }
    }
    
    public fan(x: number, y: number, centre: number, count: number, spread: number, speed: number, kind: number) {
        //  count bullets, spread degrees apart, centred on the angle centre
        for (let k = 0; k < count; k++) {
            this.fire(x, y, centre + Math.idiv((2 * k - (count - 1)) * spread, 2), speed, kind)
        }
    }
    
    //  =================================================================
    //   enemies
    //  =================================================================
    public spawnEnemy(kind: number, route: number, off: number, mir: number) {
        let i = this.en
        if (i >= MAX_ENEMIES) {
            return
        }
        
        this.en = i + 1
        this.ekind[i] = kind
        this.eroute[i] = route
        this.eoff[i] = off
        this.emir[i] = mir
        this.ex[i] = this.routeX(i, 0)
        this.ey[i] = ROUTES[route][0][1] * FP
        this.evx[i] = 0
        this.evy[i] = 0
        this.ehp[i] = Math.idiv(KIND_HP[kind] * STAGE_HP_PCT[this.stage], 100)
        this.epoint[i] = 0
        this.enext[i] = 0
        this.startLeg(i)
    }
    
    public routeX(i: number, p: number): number {
        //  x of route point p for enemy i, with its offset and mirroring, in FP
        let x = ROUTES[this.eroute[i]][p][0] + this.eoff[i]
        if (this.emir[i] == 1) {
            x = STAGE_W - x
        }
        
        return x * FP
    }
    
    public startLeg(i: number) {
        //  go to the next route point: work out the velocity and the arrival time ONCE
        let pts = ROUTES[this.eroute[i]]
        let p = this.epoint[i] + 1
        this.epoint[i] = p
        if (p >= pts.length) {
            this.estate[i] = LEAVING
            //  keep the last velocity until it leaves the screen
            return
        }
        
        let dx = this.routeX(i, p) - this.ex[i]
        let dy = pts[p][1] * FP - this.ey[i]
        let dist = Math.sqrt(dx * dx + dy * dy)
        if (dist < 1) {
            dist = 1
        }
        
        let speed = pts[p][2] * FP
        if (speed < 1) {
            speed = 1
        }
        
        this.evx[i] = Math.round(speed * dx / dist)
        this.evy[i] = Math.round(speed * dy / dist)
        this.etime[i] = this.now + Math.floor(dist * 1000 / speed)
        this.estate[i] = MOVING
    }
    
    public arrive(i: number) {
        let pt = ROUTES[this.eroute[i]][this.epoint[i]]
        this.ex[i] = this.routeX(i, this.epoint[i])
        //  snap exactly onto the point
        this.ey[i] = pt[1] * FP
        if (pt[4] == 1) {
            this.enemyFire(i)
        }
        
        if (pt[3] > 0) {
            this.estate[i] = WAITING
            this.etime[i] = this.now + pt[3]
            this.enext[i] = this.now + KIND_FIRE_MS[this.ekind[i]]
        } else {
            this.startLeg(i)
        }
        
    }
    
    public enemyFire(i: number) {
        let x = this.ex[i]
        let y = this.ey[i]
        let k = this.ekind[i]
        let s = this.stage
        //  later stages: more bullets, a bit faster
        if (k == K_SMALL) {
            if (s == 0) {
                this.fire(x, y, this.aimAt(x, y), 45, BT_PELLET)
            } else {
                this.fan(x, y, this.aimAt(x, y), 1 + s, 14, 45 + 4 * s, BT_PELLET)
            }
            
        } else if (k == K_MID) {
            this.fan(x, y, this.aimAt(x, y), 3 + 2 * s, 15 - 2 * s, 40 + 5 * s, BT_PELLET)
        } else if (k == K_BIG) {
            this.ring(x, y, randint(0, 359), 14 + 4 * s, 32 + 3 * s, BT_BALL)
        } else {
            //  wisp: a ring of 5 pellets that turns with the clock, so repeated bursts make a spiral
            this.ring(x, y, Math.idiv(this.now, 6) % 360, 5, 38 + 4 * s, BT_PELLET)
        }
        
    }
    
    public moveEnemies(dt: number) {
        let remove: boolean;
        let state: number;
        let k: number;
        let x: number;
        let y: number;
        let body: number;
        let now = this.now
        let canHit = !this.invulnerable()
        let i = 0
        while (i < this.en) {
            remove = false
            if (this.ehp[i] <= 0) {
                this.killEnemy(i)
                remove = true
            } else {
                state = this.estate[i]
                if (state == WAITING) {
                    k = this.ekind[i]
                    if (KIND_FIRE_MS[k] > 0 && now >= this.enext[i]) {
                        this.enext[i] = now + KIND_FIRE_MS[k]
                        this.enemyFire(i)
                    }
                    
                    if (now >= this.etime[i]) {
                        this.startLeg(i)
                    }
                    
                } else {
                    this.ex[i] += Math.idiv(this.evx[i] * dt, 1000)
                    this.ey[i] += Math.idiv(this.evy[i] * dt, 1000)
                    if (state == MOVING) {
                        if (now >= this.etime[i]) {
                            this.arrive(i)
                        }
                        
                    } else {
                        x = this.ex[i]
                        y = this.ey[i]
                        remove = x < OUT_LO || x > OUT_HI_X || y < OUT_LO || y > OUT_HI_Y
                    }
                    
                }
                
                //  touching an enemy hurts
                body = KIND_BODY[this.ekind[i]] * FP
                if (canHit && Math.abs(this.ex[i] - this.px) <= body && Math.abs(this.ey[i] - this.py) <= body) {
                    canHit = false
                    this.playerHit()
                }
                
            }
            
            if (remove) {
                this.removeEnemy(i)
            } else {
                i += 1
            }
            
        }
    }
    
    public killEnemy(i: number) {
        let c: number;
        let x = this.ex[i]
        let y = this.ey[i]
        let k = this.ekind[i]
        this.score += KIND_SCORE[k]
        this.kills += 1
        this.hudChanged = true
        if (k == K_SMALL) {
            //  every other small fairy drops power, the rest drop points
            if (this.kills % 2 == 0) {
                this.dropItem(x, y, IT_POWER)
            } else {
                this.dropItem(x, y, IT_POINT)
            }
            
        } else if (k == K_MID) {
            for (c = 0; c < 2; c++) {
                this.dropItem(x, y, IT_POWER)
                this.dropItem(x, y, IT_POINT)
            }
        } else if (k == K_WISP) {
            this.dropItem(x, y, IT_POWER)
            this.dropItem(x, y, IT_POINT)
        } else {
            this.dropItem(x, y, IT_BIG)
            for (c = 0; c < 3; c++) {
                this.dropItem(x, y, IT_POINT)
            }
        }
        
    }
    
    public removeEnemy(i: number) {
        let n = this.en - 1
        this.en = n
        this.ex[i] = this.ex[n]
        this.ey[i] = this.ey[n]
        this.evx[i] = this.evx[n]
        this.evy[i] = this.evy[n]
        this.ehp[i] = this.ehp[n]
        this.ekind[i] = this.ekind[n]
        this.eroute[i] = this.eroute[n]
        this.eoff[i] = this.eoff[n]
        this.emir[i] = this.emir[n]
        this.epoint[i] = this.epoint[n]
        this.estate[i] = this.estate[n]
        this.etime[i] = this.etime[n]
        this.enext[i] = this.enext[n]
    }
    
    //  =================================================================
    //   boss
    //  =================================================================
    public startBoss() {
        this.bossState = B_ENTER
        this.bossPhase = 0
        this.bossX = 60 * FP
        this.bossY = -20 * FP
        this.bossMoveTo(60, 30, 1500)
        this.bossWait = this.now + 1800
    }
    
    //  fly in, then talk
    public startTalk() {
        this.bossState = B_TALK
        this.talk = 0
        this.aWasDown = true
        //  A must be released and pressed again for each box
        this.clearBullets(true)
    }
    
    public bossMoveTo(x: number, y: number, ms: number) {
        //  fly to (x, y) px in ms milliseconds (velocity worked out once, like enemy route legs)
        this.bossTX = x * FP
        this.bossTY = y * FP
        this.bossVX = Math.idiv((this.bossTX - this.bossX) * 1000, ms)
        this.bossVY = Math.idiv((this.bossTY - this.bossY) * 1000, ms)
        this.bossMoveEnd = this.now + ms
    }
    
    public updateBoss(dt: number) {
        let st = this.bossState
        if (st == B_NONE) {
            return
        }
        
        let now = this.now
        if (this.bossMoveEnd > 0) {
            if (now >= this.bossMoveEnd) {
                this.bossX = this.bossTX
                this.bossY = this.bossTY
                this.bossMoveEnd = 0
            } else {
                this.bossX += Math.idiv(this.bossVX * dt, 1000)
                this.bossY += Math.idiv(this.bossVY * dt, 1000)
            }
            
        }
        
        if (st == B_ENTER) {
            if (now >= this.bossWait) {
                this.startTalk()
            }
            
        } else if (st == B_TALK) {
            if (this.aTapped()) {
                this.talk += 1
                if (this.talk >= DIALOGUE_WHO[this.stage].length) {
                    this.startPhase(0)
                    this.setBanner(BOSS_NAMES[this.stage], BOSS_TITLES[this.stage], 2500)
                }
                
            }
            
        } else if (st == B_BREAK) {
            if (now >= this.bossWait) {
                this.startPhase(this.bossPhase)
            }
            
        } else if (st == B_FIGHT) {
            if (this.bossHp <= 0) {
                this.endPhase(true)
            } else if (now >= this.phaseEnd) {
                this.endPhase(false)
            } else {
                if (this.phMoves[this.bossPhase] == 1 && now >= this.bossWander) {
                    this.bossWander = now + 3500
                    this.bossMoveTo(randint(30, 90), randint(18, 40), 1200)
                }
                
                this.bossPattern()
                if (!this.invulnerable() && Math.abs(this.px - this.bossX) <= BOSS_BODY && Math.abs(this.py - this.bossY) <= BOSS_BODY) {
                    this.playerHit()
                }
                
            }
            
        } else if (st == B_DEAD) {
            if (now >= this.bossWait) {
                this.stageClear()
            }
            
        }
        
    }
    
    public startPhase(p: number) {
        let now = this.now
        this.bossState = B_FIGHT
        this.bossPhase = p
        this.bossHp = this.phHp[p]
        this.bossMaxHp = this.phHp[p]
        this.phaseEnd = now + this.phMs[p]
        this.bossNext = now + 1000
        this.bossNext2 = now + 1500
        this.bossAngle = 0
        this.bossFlip = 0
        this.bossWander = now + 2000
        this.spellOk = now - this.bombStart >= BOMB_MS
        //  a bomb still running from before counts too
        if (this.phSpell[p] == 1) {
            this.setBanner("Spell Card Attack!!", this.phName[p], 2000)
        }
        
    }
    
    public endPhase(killed: boolean) {
        let bonus: any;
        let c: number;
        let p = this.bossPhase
        let now = this.now
        this.clearBullets(true)
        if (this.phSpell[p] == 1) {
            if (killed && this.spellOk) {
                bonus = SPELL_BONUS + Math.idiv(this.phaseEnd - now, 1000) * 1000
                this.score += bonus
                this.setBanner("Spell Card Bonus!", "" + bonus, 2000)
            } else {
                this.setBanner("Bonus Failed...", "", 1500)
            }
            
        }
        
        if (killed) {
            for (c = 0; c < 3; c++) {
                this.dropItem(this.bossX, this.bossY, IT_POWER)
            }
            for (c = 0; c < 5; c++) {
                this.dropItem(this.bossX, this.bossY, IT_POINT)
            }
        }
        
        if (p + 1 >= this.phHp.length) {
            this.bossState = B_DEAD
            this.bossDeadAt = now
            this.bossWait = now + 2500
            this.bossMoveEnd = 0
            this.autoCollect = true
            this.score += 100000
            scene.cameraShake(3, 600)
        } else {
            this.bossState = B_BREAK
            this.bossPhase = p + 1
            this.bossWait = now + 1500
            this.bossMoveTo(60, 30, 1000)
        }
        
        this.hudChanged = true
    }
    
    public bossPattern() {
        //  one pattern function per stage, one block per phase inside it.
        //  bossNext / bossNext2 are two independent "fire again at" times; bossAngle / bossFlip are their memory.
        if (this.stage == 0) {
            this.patternWarden(this.bossPhase, this.now, this.bossX, this.bossY)
        } else if (this.stage == 1) {
            this.patternLamp(this.bossPhase, this.now, this.bossX, this.bossY)
        } else {
            this.patternStar(this.bossPhase, this.now, this.bossX, this.bossY)
        }
        
    }
    
    //  ---------------- stage 1: Kagiko Tozashi, the lock ----------------
    public patternWarden(p: number, now: number, x: number, y: number) {
        let gap: number;
        let k: number;
        let bx: number;
        let a: number;
        if (p == 0) {
            //  rings of 16 balls (every other ring turned by 11 degrees) + aimed 5-way pellet fans
            if (now >= this.bossNext) {
                this.bossNext = now + 1500
                this.bossFlip = 1 - this.bossFlip
                this.ring(x, y, this.bossFlip * 11, 16, 35, this.bossFlip == 1 ? BT_BALL : BT_BLUE)
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 600
                this.fan(x, y, this.aimAt(x, y), 5, 12, 55, BT_PELLET)
            }
            
        } else if (p == 1) {
            //  spell "Iron Bars": rows of pellets fall from the top with one gap near the player + slow aimed orbs
            if (now >= this.bossNext) {
                this.bossNext = now + 900
                gap = Math.idiv(this.px, FP) + randint(-20, 20)
                if (gap < 14) {
                    gap = 14
                }
                
                if (gap > 106) {
                    gap = 106
                }
                
                for (k = 0; k < 15; k++) {
                    bx = 4 + k * 8
                    if (Math.abs(bx - gap) > 12) {
                        this.addBullet(bx * FP, -4 * FP, 0, 32 * FP, BT_PELLET)
                    }
                    
                }
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 2000
                this.fire(x, y, this.aimAt(x, y), 40, BT_ORB)
            }
            
        } else if (p == 2) {
            //  triple spiral of balls + aimed 3-way pellets
            if (now >= this.bossNext) {
                this.bossNext = now + 110
                a = this.bossAngle
                for (k = 0; k < 3; k++) {
                    this.fire(x, y, a + k * 120, 38, k == 1 ? BT_BALL : BT_BLUE)
                }
                this.bossAngle = (a + 13) % 360
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 1800
                this.fan(x, y, this.aimAt(x, y), 3, 20, 50, BT_PELLET)
            }
            
        } else {
            //  spell "Lockdown": a turning ring of 18 balls, then a ring of 7 big orbs, + aimed 3-way pellets
            if (now >= this.bossNext) {
                this.bossNext = now + 700
                this.bossFlip = 1 - this.bossFlip
                if (this.bossFlip == 1) {
                    this.ring(x, y, this.bossAngle, 18, 30, BT_BALL)
                    this.bossAngle = (this.bossAngle + 7) % 360
                } else {
                    this.ring(x, y, randint(0, 51), 7, 24, BT_ORB)
                }
                
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 1400
                this.fan(x, y, this.aimAt(x, y), 3, 15, 50, BT_PELLET)
            }
            
        }
        
    }
    
    //  ---------------- stage 2: Akari Hibana, the lantern ----------------
    public patternLamp(p: number, now: number, x: number, y: number) {
        let sway: number;
        let a: number;
        let gap: number;
        let sx: number;
        let vx: number;
        let yy: number;
        if (p == 0) {
            //  a 3-way fan that sways left and right like a swinging lantern + a ring of 12 balls every 2 s
            if (now >= this.bossNext) {
                this.bossNext = now + 250
                sway = Math.idiv(40 * this.sinT[this.bossAngle], 1024)
                this.bossAngle = (this.bossAngle + 15) % 360
                this.fan(x, y, sway, 3, 12, 50, BT_PELLET)
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 2000
                this.ring(x, y, randint(0, 29), 12, 30, BT_BLUE)
            }
            
        } else if (p == 1) {
            //  spell "Embers": balls drift down from random places at the top
            //  + an aimed 7-way pellet fan and a slow ring of 8 orbs, taking turns every 1.6 s
            if (now >= this.bossNext) {
                this.bossNext = now + 120
                this.addBullet(randint(4, 116) * FP, -4 * FP, randint(-8, 8) * FP, randint(35, 55) * FP, BT_BALL)
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 1600
                this.bossFlip = 1 - this.bossFlip
                if (this.bossFlip == 1) {
                    this.fan(x, y, this.aimAt(x, y), 7, 9, 45, BT_PELLET)
                } else {
                    this.ring(x, y, randint(0, 44), 8, 25, BT_ORB)
                }
                
            }
            
        } else if (p == 2) {
            //  two spirals turning opposite ways (balls one way, pellets the other) + an aimed orb
            if (now >= this.bossNext) {
                this.bossNext = now + 160
                a = this.bossAngle
                this.fire(x, y, a, 36, BT_BALL)
                this.fire(x, y, a + 180, 36, BT_BALL)
                this.fire(x, y, 0 - a, 44, BT_PELLET)
                this.fire(x, y, 180 - a, 44, BT_PELLET)
                this.bossAngle = (a + 11) % 360
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 2200
                this.fire(x, y, this.aimAt(x, y), 40, BT_ORB)
            }
            
        } else {
            //  spell "Candles": walls of pellets slide in from the left and right in turn, with a gap
            //  near the player's height (so you have to move up and down) + aimed 3-way balls
            if (now >= this.bossNext) {
                this.bossNext = now + 1100
                this.bossFlip = 1 - this.bossFlip
                gap = Math.idiv(this.py, FP) + randint(-12, 12)
                if (gap < 46) {
                    gap = 46
                }
                
                if (gap > 106) {
                    gap = 106
                }
                
                if (this.bossFlip == 1) {
                    sx = -4
                    vx = 34
                } else {
                    sx = STAGE_W + 4
                    vx = -34
                }
                
                for (let k = 0; k < 10; k++) {
                    yy = 40 + k * 8
                    if (Math.abs(yy - gap) > 11) {
                        this.addBullet(sx * FP, yy * FP, vx * FP, 0, BT_PELLET)
                    }
                    
                }
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 1300
                this.fan(x, y, this.aimAt(x, y), 3, 18, 42, BT_BALL)
            }
            
        }
        
    }
    
    //  ---------------- stage 3: Kanade Hoshiyomi, the stargazer ----------------
    public patternStar(p: number, now: number, x: number, y: number) {
        let a: number;
        let k: number;
        let ang: number;
        let cx: number;
        let cy: number;
        if (p == 0) {
            //  rings of 20 balls, alternately slow and fast + aimed 5-way pellet fans
            if (now >= this.bossNext) {
                this.bossNext = now + 1200
                this.bossFlip = 1 - this.bossFlip
                this.ring(x, y, randint(0, 17), 20, 28 + 14 * this.bossFlip, this.bossFlip == 1 ? BT_BALL : BT_BLUE)
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 700
                this.fan(x, y, this.aimAt(x, y), 5, 12, 55, BT_PELLET)
            }
            
        } else if (p == 1) {
            //  spell "Comets": two invisible comets circle the boss (22 px away) and shed pellets sideways,
            //  which draws two spiral arms + an aimed 3-way of orbs
            if (now >= this.bossNext) {
                this.bossNext = now + 90
                a = this.bossAngle
                for (k = 0; k < 2; k++) {
                    ang = (a + k * 180) % 360
                    cx = x + Math.idiv(22 * FP * this.sinT[ang], 1024)
                    cy = y + Math.idiv(22 * FP * this.sinT[(ang + 90) % 360], 1024)
                    this.fire(cx, cy, ang + 90, 34, BT_PELLET)
                }
                this.bossAngle = (a + 8) % 360
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 2400
                this.fan(x, y, this.aimAt(x, y), 3, 20, 35, BT_ORB)
            }
            
        } else if (p == 2) {
            //  a "flower": rings of 5 balls that turn, and change turning direction every 2 s + aimed 3-way
            if (now >= this.bossNext) {
                this.bossNext = now + 200
                this.ring(x, y, this.bossAngle, 5, 36, this.bossFlip == 1 ? BT_BALL : BT_BLUE)
                if (this.bossFlip == 1) {
                    this.bossAngle = (this.bossAngle + 7) % 360
                } else {
                    this.bossAngle = (this.bossAngle + 353) % 360
                }
                
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 2000
                this.bossFlip = 1 - this.bossFlip
                this.fan(x, y, this.aimAt(x, y), 3, 15, 50, BT_PELLET)
            }
            
        } else if (p == 3) {
            //  spell "Starfall": stars burst at random spots along the top into 3 falling pellets
            //  + a slow ring of 10 orbs from the boss every 2 s
            if (now >= this.bossNext) {
                this.bossNext = now + 260
                this.fan(randint(8, 112) * FP, -2 * FP, 0, 3, 25, 30, BT_STAR)
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 2000
                this.ring(x, y, randint(0, 35), 10, 24, BT_ORB)
            }
            
        } else {
            //  spell "Last Observation": a 3-arm spiral of balls + a ring of 16 pellets aimed at you every 2.6 s
            if (now >= this.bossNext) {
                this.bossNext = now + 140
                a = this.bossAngle
                for (k = 0; k < 3; k++) {
                    this.fire(x, y, a + k * 120, 34, BT_STAR)
                }
                this.bossAngle = (a + 11) % 360
            }
            
            if (now >= this.bossNext2) {
                this.bossNext2 = now + 2600
                this.ring(x, y, this.aimAt(x, y), 16, 48, BT_PELLET)
            }
            
        }
        
    }
    
    //  =================================================================
    //   enemy bullets: move, leave the screen, hit / graze the player
    //  =================================================================
    public addBullet(x: number, y: number, vx: number, vy: number, kind: number) {
        let n = this.bn
        if (n < MAX_BULLETS) {
            this.bx[n] = x
            this.by[n] = y
            this.bvx[n] = vx
            this.bvy[n] = vy
            this.btype[n] = kind
            this.bgr[n] = 0
            this.bn = n + 1
        }
        
    }
    
    public clearBullets(toStars: boolean) {
        let i: number;
        if (toStars) {
            i = 0
            while (i < this.bn) {
                this.addItem(this.bx[i], this.by[i], IT_STAR, 0, 1)
                i += 1
            }
        }
        
        this.bn = 0
    }
    
    public moveBullets(dt: number) {
        let x: number;
        let y: number;
        let gone: any;
        let dx: number;
        let dy: number;
        let t: number;
        if (this.now - this.bombStart < BOMB_MS) {
            this.clearBullets(true)
            //  bullets fired during a bomb turn into stars
            return
        }
        
        let n = this.bn
        let bx = this.bx
        let by = this.by
        let bvx = this.bvx
        let bvy = this.bvy
        let bt = this.btype
        let bgr = this.bgr
        let hitR = this.hitR
        let grazeR = this.grazeR
        let px = this.px
        let py = this.py
        let canHit = !this.invulnerable()
        let hit = false
        let i = 0
        while (i < n) {
            x = bx[i] + Math.idiv(bvx[i] * dt, 1000)
            y = by[i] + Math.idiv(bvy[i] * dt, 1000)
            gone = x < OUT_LO || x > OUT_HI_X || y < OUT_LO || y > OUT_HI_Y
            if (!gone) {
                dx = Math.abs(x - px)
                dy = Math.abs(y - py)
                t = bt[i]
                if (dx <= grazeR[t] && dy <= grazeR[t]) {
                    if (canHit && dx <= hitR[t] && dy <= hitR[t]) {
                        hit = true
                        break
                    } else if (bgr[i] == 0) {
                        //  playerHit() below clears every bullet anyway
                        bgr[i] = 1
                        this.graze += 1
                        this.score += 20
                        this.hudChanged = true
                    }
                    
                }
                
            }
            
            if (gone) {
                n -= 1
                bx[i] = bx[n]
                by[i] = by[n]
                bvx[i] = bvx[n]
                bvy[i] = bvy[n]
                bt[i] = bt[n]
                bgr[i] = bgr[n]
            } else {
                bx[i] = x
                by[i] = y
                i += 1
            }
            
        }
        this.bn = n
        if (hit) {
            this.playerHit()
        }
        
    }
    
    //  =================================================================
    //   items: pop up, fall, or fly to the player (stars, above the line, after the boss)
    //  =================================================================
    public addItem(x: number, y: number, kind: number, vy: number, home: number) {
        let n = this.itn
        if (n < MAX_ITEMS) {
            this.ix[n] = x
            this.iy[n] = y
            this.ivy[n] = vy
            this.itype[n] = kind
            this.ihome[n] = home
            this.itn = n + 1
        }
        
    }
    
    public dropItem(x: number, y: number, kind: number) {
        //  scatter a little and pop upwards first
        this.addItem(x + randint(-8, 8) * FP, y + randint(-4, 4) * FP, kind, 0 - randint(50, 80) * FP, 0)
    }
    
    public collectItem(kind: number, home: number) {
        let v: number;
        if (kind == IT_STAR) {
            this.score += 10
        } else if (kind == IT_POINT) {
            if (home == 1) {
                this.score += 500
            } else {
                v = 500 - Math.idiv(this.py - COLLECT_Y, FP) * 5
                if (v < 100) {
                    v = 100
                }
                
                this.score += v
            }
            
        } else {
            if (this.power >= POWER_MAX) {
                this.score += 100
            } else if (kind == IT_BIG) {
                this.setPower(this.power + 8)
            } else {
                this.setPower(this.power + 1)
            }
            
            this.score += 10
        }
        
        this.hudChanged = true
    }
    
    public moveItems(dt: number) {
        let got: boolean;
        let gone: boolean;
        let dx: number;
        let dy: number;
        let dist: number;
        let vy: number;
        let n = this.itn
        if (n == 0) {
            return
        }
        
        let ix = this.ix
        let iy = this.iy
        let ivy = this.ivy
        let it = this.itype
        let ih = this.ihome
        let px = this.px
        let py = this.py
        let allHome = this.autoCollect || py < COLLECT_Y
        let step = Math.idiv(200 * FP * dt, 1000)
        let i = 0
        while (i < n) {
            if (allHome) {
                ih[i] = 1
            }
            
            got = false
            gone = false
            dx = px - ix[i]
            dy = py - iy[i]
            if (ih[i] == 1) {
                dist = Math.abs(dx) + Math.abs(dy)
                //  no square root needed for "fly roughly towards the player"
                if (dist <= step || Math.abs(dx) <= GRAB_R && Math.abs(dy) <= GRAB_R) {
                    got = true
                } else {
                    ix[i] = ix[i] + Math.idiv(step * dx, dist)
                    iy[i] = iy[i] + Math.idiv(step * dy, dist)
                }
                
            } else {
                vy = ivy[i] + Math.idiv(ITEM_GRAVITY * dt, 1000)
                if (vy > ITEM_FALL) {
                    vy = ITEM_FALL
                }
                
                ivy[i] = vy
                iy[i] = iy[i] + Math.idiv(vy * dt, 1000)
                if (Math.abs(dx) <= GRAB_R && Math.abs(dy) <= GRAB_R) {
                    got = true
                } else if (iy[i] > OUT_HI_Y) {
                    gone = true
                }
                
            }
            
            if (got) {
                this.collectItem(it[i], ih[i])
            }
            
            if (got || gone) {
                n -= 1
                ix[i] = ix[n]
                iy[i] = iy[n]
                ivy[i] = ivy[n]
                it[i] = it[n]
                ih[i] = ih[n]
            } else {
                i += 1
            }
            
        }
        this.itn = n
    }
    
    //  =================================================================
    //   game over / continue
    //  =================================================================
    public startGameOver() {
        this.gameOverActive = true
        this.goYes = this.continues > 0
        this.goArmed = false
        //  wait until A is released, so a held bomb button doesn't confirm
        this.buildGameOver()
    }
    
    public gameOverInput() {
        let a = controller.A.isPressed()
        if (!a) {
            this.goArmed = true
        }
        
        if (this.continues > 0) {
            if (controller.up.isPressed() && !this.goYes) {
                this.goYes = true
                this.buildGameOver()
            } else if (controller.down.isPressed() && this.goYes) {
                this.goYes = false
                this.buildGameOver()
            }
            
        }
        
        if (a && this.goArmed) {
            if (this.goYes && this.continues > 0) {
                this.continues -= 1
                this.lives = 3
                this.bombs = 3
                this.lastHit = this.now
                //  i-frames after continuing
                this.bn = 0
                this.blockBomb = true
                //  A is still held: don't bomb right away
                this.gameOverActive = false
                this.hudChanged = true
            } else {
                this.saveHighScore()
                game.reset()
            }
            
        }
        
    }
    
    public buildGameOver() {
        let img2 = assets.image`gameOver`.clone()
        img2.printCenter("Game Over", 10, 2, image.font12)
        if (this.continues > 0) {
            img2.printCenter("Continue ?", 45, 1, image.font8)
            img2.printCenter("" + this.continues + " Left", 55, 1, image.font8)
            if (this.goYes) {
                img2.printCenter("> Yes <", 70, 5, image.font8)
                img2.printCenter("No", 80, 2, image.font8)
            } else {
                img2.printCenter("Yes", 70, 2, image.font8)
                img2.printCenter("> No <", 80, 5, image.font8)
            }
            
        } else {
            img2.printCenter("No continues", 55, 1, image.font8)
            img2.printCenter("A = restart", 75, 5, image.font8)
        }
        
        this.goImg = img2
    }
    
    //  =================================================================
    //   HUD and perf numbers
    //  =================================================================
    public printScore(h: Image, value: number, y: number) {
        //  The HUD's inner panel is only 32 px wide (x 4..35). font5 digits are 5 px wide in 6 px cells, so 6 digits
        //  need 35 px and run into the border. The score uses the small 3x5 digits from DIGITS_3X5 instead:
        //  4 px per digit, so 6 digits = 23 px, 8 digits = 31 px. Centred in the panel.
        let n = 1
        //  how many digits
        let v = value
        while (v >= 10) {
            v = Math.idiv(v, 10)
            n += 1
        }
        let x = 4 + Math.idiv(32 - (n * 4 - 1), 2) + (n - 1) * 4
        //  x of the LAST digit
        v = value
        for (let k = 0; k < n; k++) {
            //  right to left: ones, tens, ...
            h.drawTransparentImage(this.digitImgs[v % 10], x - k * 4, y)
            v = Math.idiv(v, 10)
        }
    }
    
    public buildHud() {
        let k: number;
        let h = this.hudBase.clone()
        let hi = this.highScore
        if (this.score > hi) {
            hi = this.score
        }
        
        this.printScore(h, hi, 17)
        this.printScore(h, this.score, 29)
        for (k = 0; k < this.lives; k++) {
            h.drawTransparentImage(this.livesImg, 7 + k * 9, 42)
        }
        for (k = 0; k < this.bombs; k++) {
            h.drawTransparentImage(this.bombsImg, 7 + k * 9, 60)
        }
        h.fillRect(6, 78, Math.idiv(28 * this.power, POWER_MAX), 8, 9)
        h.printCenter("" + (this.power < POWER_MAX ? this.power : " max") + "  ", 79, 10, image.font5)
        h.printCenter("" + this.graze, 95, 10, image.font5)
        if (SHOW_PERF) {
            h.printCenter(this.perf1, 101, 1, image.font5)
            h.printCenter(this.perf2, 108, 1, image.font5)
        }
        
        this.hudImg = h
        this.hudChanged = false
    }
    
    public perfCount(t0: number) {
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
    //   drawing: everything, once per frame, in this order (back to front)
    //  =================================================================
    public draw(target: Image, camera: scene.Camera) {
        let t0 = control.micros()
        if (this.state == ST_TITLE) {
            target.drawImage(this.titleImg, 0, 0)
            this.drawSum += control.micros() - t0
            return
        }
        
        if (this.gameOverActive) {
            target.drawImage(this.goImg, 0, 0)
        } else {
            this.drawStage(target, camera.drawOffsetX, camera.drawOffsetY)
            this.drawStageText(target)
        }
        
        target.drawImage(this.hudImg, 120, 0)
        this.drawSum += control.micros() - t0
    }
    
    public drawStage(target: Image, ox: number, oy: number) {
        let col: number;
        let cx: number;
        let cy: number;
        let r0: any;
        let off: number;
        let top: number;
        let oyy: number;
        let t: number;
        let h: number;
        let bxx: number;
        let byy: number;
        let since: number;
        let r: number;
        //  camera shake moves the stage (not the HUD): ox / oy
        let px = Math.idiv(this.px, FP) - ox
        let py = Math.idiv(this.py, FP) - oy
        let bossOn = this.bossState == B_FIGHT || this.bossState == B_TALK
        //  spell card background: rings that grow out of the boss (drawn first, behind everything)
        if (this.bossState == B_FIGHT && this.phSpell[this.bossPhase] == 1) {
            col = STAGE_SPELL_COL[this.stage]
            cx = Math.idiv(this.bossX, FP) - ox
            cy = Math.idiv(this.bossY, FP) - oy
            r0 = Math.idiv(this.now, 12) % 40
            for (let k = 0; k < 4; k++) {
                target.drawCircle(cx, cy, r0 + k * 40, col)
            }
        }
        
        //  lasers and orbs
        if (TIER_LASER[this.tier] > 0) {
            if (this.focused) {
                off = 5
                top = py - 130
                oyy = py - 10
            } else {
                off = 12
                top = py - 120
                oyy = py
            }
            
            target.drawImage(this.laserImg, px - off - 3, top)
            target.drawImage(this.laserImg, px + off - 3, top)
            target.drawTransparentImage(this.orbImg, px - off - 4, oyy - 4)
            target.drawTransparentImage(this.orbImg, px + off - 4, oyy - 4)
        }
        
        //  player shots
        let img2 = this.shotImg
        let xs = this.sx
        let ys = this.sy
        let n = this.sn
        let i = 0
        while (i < n) {
            target.drawTransparentImage(img2, Math.idiv(xs[i], FP) - 4 - ox, Math.idiv(ys[i], FP) - 4 - oy)
            i += 1
        }
        //  items
        let imgs = this.itemImgs
        xs = this.ix
        ys = this.iy
        let ts = this.itype
        n = this.itn
        i = 0
        while (i < n) {
            t = ts[i]
            h = ITEM_HALF[t]
            target.drawTransparentImage(imgs[t], Math.idiv(xs[i], FP) - h - ox, Math.idiv(ys[i], FP) - h - oy)
            i += 1
        }
        //  enemies
        imgs = this.enemyImgs
        xs = this.ex
        ys = this.ey
        ts = this.ekind
        n = this.en
        i = 0
        while (i < n) {
            t = ts[i]
            h = KIND_HALF[t]
            target.drawTransparentImage(imgs[t], Math.idiv(xs[i], FP) - h - ox, Math.idiv(ys[i], FP) - h - oy)
            i += 1
        }
        //  boss (and its explosion)
        if (this.bossState != B_NONE) {
            bxx = Math.idiv(this.bossX, FP) - ox
            byy = Math.idiv(this.bossY, FP) - oy
            if (this.bossState == B_DEAD) {
                since = this.now - this.bossDeadAt
                if (since < 500 && Math.idiv(since, 100) % 2 == 0) {
                    target.drawTransparentImage(this.bossImg, bxx - 8, byy - 12)
                }
                
                r = Math.idiv(since, 12)
                target.drawCircle(bxx, byy, r, 1)
                target.drawCircle(bxx, byy, Math.idiv(r, 2), 5)
            } else {
                if (bossOn) {
                    this.drawMagicCircle(target, bxx, byy)
                }
                
                target.drawTransparentImage(this.bossImg, bxx - 8, byy - 12)
            }
            
        }
        
        //  bomb beam above the player: flickers in (first 300 ms) and out (last 600 ms), solid in between
        since = this.now - this.bombStart
        if (since < BOMB_MS) {
            if (since > 300 && since < BOMB_MS - 600 || Math.idiv(since, 60) % 2 == 0) {
                target.drawTransparentImage(this.sparkImg, px - 23, py - 126)
            }
            
        }
        
        //  "ENEMY" marker at the bottom edge, under the boss (bullets are drawn over it)
        if (bossOn) {
            target.print("ENEMY", Math.idiv(this.bossX, FP) - ox - 15, 114, 4, image.font5)
        }
        
        //  player (blinks every 250 ms while invulnerable after a hit)
        since = this.now - this.lastHit
        if (since >= INVULN_MS || Math.idiv(since, 250) % 2 == 1) {
            target.drawTransparentImage(this.skinImg, px - 8, py - 8)
        }
        
        //  enemy bullets (on top, so they are always visible)
        imgs = this.bulletImgs
        xs = this.bx
        ys = this.by
        ts = this.btype
        n = this.bn
        i = 0
        while (i < n) {
            t = ts[i]
            h = BT_HALF[t]
            target.drawTransparentImage(imgs[t], Math.idiv(xs[i], FP) - h - ox, Math.idiv(ys[i], FP) - h - oy)
            i += 1
        }
        //  hitbox dot while focused
        if (this.focused) {
            target.drawTransparentImage(this.hitImg, px - 1, py - 1)
        }
        
    }
    
    public drawMagicCircle(target: Image, cx: number, cy: number) {
        let a1: number;
        let a2: number;
        //  a circle and a turning six-pointed star (6 lines between every second point of a hexagon)
        let col = STAGE_MAGIC_COL[this.stage]
        let r = 15
        target.drawCircle(cx, cy, r + 2, col)
        let a = Math.idiv(this.now, 15) % 360
        for (let k = 0; k < 6; k++) {
            a1 = (a + k * 60) % 360
            a2 = (a1 + 120) % 360
            target.drawLine(cx + Math.idiv(r * this.sinT[a1], 1024), cy + Math.idiv(r * this.sinT[(a1 + 90) % 360], 1024), cx + Math.idiv(r * this.sinT[a2], 1024), cy + Math.idiv(r * this.sinT[(a2 + 90) % 360], 1024), col)
        }
    }
    
    public drawStageText(target: Image) {
        let p: number;
        let short: string;
        let sx: any;
        let k: number;
        let secs: number;
        let name: string;
        let nx: number;
        let tx: number;
        let lines: string[];
        //  boss bar, timer and spell name; banners; stage clear. Text is printed straight onto the screen.
        if (this.bossState == B_FIGHT) {
            p = this.bossPhase
            target.fillRect(2, 1, Math.idiv(116 * this.bossHp, this.bossMaxHp), 2, 4)
            short = BOSS_SHORT[this.stage]
            target.print(short, 2, 5, 12, image.font5)
            sx = 4 + short.length * CHAR_W
            for (k = 0; k < this.phHp.length - 1 - p; k++) {
                //  one star per phase still to come
                target.drawTransparentImage(this.itemImgs[IT_STAR], sx + k * 6, 5)
            }
            secs = Math.idiv(this.phaseEnd - this.now + 999, 1000)
            target.print("" + secs, 106, 5, 12, image.font5)
            if (this.phSpell[p] == 1) {
                name = this.phName[p]
                target.fillRect(0, 11, 120, 8, 12)
                nx = 119 - name.length * CHAR_W
                if (nx < 0) {
                    nx = 0
                }
                
                target.print(name, nx, 12, 1, image.font5)
            }
            
        }
        
        if (this.bossState == B_TALK && this.talk < DIALOGUE_WHO[this.stage].length) {
            //  dialogue box: portrait on the speaker's side, 3 lines of text
            target.fillRect(0, 80, 120, 38, 12)
            target.drawRect(0, 80, 120, 38, 9)
            if (DIALOGUE_WHO[this.stage][this.talk] == 0) {
                target.drawTransparentImage(this.skinImg, 3, 87)
                tx = 22
            } else {
                target.drawTransparentImage(this.bossImg, 100, 86)
                tx = 4
            }
            
            lines = DIALOGUE_TEXT[this.stage][this.talk]
            for (k = 0; k < 3; k++) {
                target.print(lines[k], tx, 85 + k * 9, 1, image.font5)
            }
            target.print("A", 113, 110, 6, image.font5)
        }
        
        if (this.now < this.bannerUntil) {
            target.fillRect(0, 48, 120, 22, 12)
            target.print(this.bannerText, 60 - Math.idiv(this.bannerText.length * CHAR_W, 2), 51, 1, image.font5)
            target.print(this.bannerText2, 60 - Math.idiv(this.bannerText2.length * CHAR_W, 2), 61, 5, image.font5)
        }
        
        if (this.state == ST_CLEAR) {
            target.fillRect(0, 36, 120, 46, 12)
            if (this.stage + 1 < STAGES.length) {
                target.print("Stage Clear!", 12, 41, 5, image.font8)
                target.print("Score " + ("" + this.score), 6, 56, 1, image.font5)
                target.print("A: next stage", 6, 70, 9, image.font5)
            } else {
                target.print("All Clear!", 20, 41, 5, image.font8)
                target.print("Score " + ("" + this.score), 6, 56, 1, image.font5)
                target.print("A: back to title", 6, 70, 9, image.font5)
            }
            
        }
        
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
