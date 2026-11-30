//  =====================================================================
//   Touhou (EoSD-style) for the Calliope gamekit -- PERFORMANCE BUILD (branch "perf-game")
// 
//   Same game as master (same enemy, route, tiers, lasers, bombs, stars, HUD, game over), rebuilt around what the
//   hardware benchmarks proved (NOTES.md section 7):
// 
//    * There are NO sprites and NO overlap handlers. Everything (player, shots, lasers, enemies, enemy bullets,
//      items, HUD, game over screen) is plain numbers in lists, drawn by ONE renderable (drawAll at the bottom).
//      Sprites cost ~1 ms each per frame on the device once the frame is busy, overlap handlers ~7-8 ms on their own;
//      non-sprite bullets cost ~0.07 ms each (benchmark v5).
//    * Positions are integers in 1/16 px ("FP" units) so all per-frame maths is integer maths.
//      Velocities are in 1/16 px per second. Moving: x += vx * dt // 1000.
//    * Every object list is a "pool" with a count: live objects are always at index 0 .. count-1. Removing object i
//      copies the LAST live object into slot i (swap-remove), so nothing is ever created or deleted while playing.
//    * Collisions are simple box tests written by hand (abs(dx) <= r and abs(dy) <= r).
//    * One game clock (self.now) that advances at most 100 ms per frame is used for every timer (firing, spawning,
//      routes, bombs, invulnerability), so the game slows down evenly instead of enemies piling up.
//    * Enemies compute their velocity once per route leg (no per-frame float maths).
// 
//   On-screen numbers (bottom of the HUD, in place of "EOMD", while SHOW_PERF = True): line 1 is "avg/worst" frame ms
//   over the last 60 frames, line 2 is "update+draw" ms of this file's own code. Set SHOW_PERF = False to get "EOMD" back.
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
//  bomb length (also the minimum time between bombs). One constant for everything.
let SHOT_MS = 83
//  one volley every 83 ms (EoSD: every 5 frames at 60 fps)
let SHOT_SPEED = 250
//  px/s
let TEST_TIER = 5
//  test value, like master (should come from power later)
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
    continues: number
    hudChanged: boolean
    lastHud: number
    gameOverActive: boolean
    goYes: boolean
    goArmed: boolean
    tvx: number[][]
    tvy: number[][]
    bn: number
    bx: number[]
    by: number[]
    bvx: number[]
    bvy: number[]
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
    itype: number[]
    en: number
    nextWave: number
    ex: number[]
    ey: number[]
    evx: number[]
    evy: number[]
    ehp: number[]
    eroute: number[]
    epoint: number[]
    estate: number[]
    etime: number[]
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
    goImg: Image
    constructor() {
        let rowx: number[];
        let rowy: number[];
        let r: number;
        let i: number;
        //  ---------------- clocks and perf counters ----------------
        this.now = 0
        //  game clock (ms), at most +100 per frame
        this.lastReal = game.runtime()
        this.lastMicros = control.micros()
        this.frames = 0
        this.frameSum = 0
        this.frameMax = 0
        this.updSum = 0
        this.drawSum = 0
        this.perf1 = ""
        this.perf2 = ""
        //  ---------------- player ----------------
        this.px = 60 * FP
        this.py = 100 * FP
        this.focused = false
        this.tier = TEST_TIER
        this.power = 0
        this.lives = 3
        this.bombs = 3
        this.lastHit = -INVULN_MS
        this.bombStart = -BOMB_MS
        this.nextShot = 0
        this.blockBomb = false
        //  ---------------- score / HUD state ----------------
        this.highScore = 0
        this.score = 0
        this.graze = 0
        this.continues = 3
        this.hudChanged = true
        this.lastHud = -1000
        this.gameOverActive = false
        this.goYes = false
        this.goArmed = false
        //  ---------------- shot velocities per tier (worked out once) ----------------
        this.tvx = []
        this.tvy = []
        for (let t = 0; t < TIER_ANGLES.length; t++) {
            rowx = []
            rowy = []
            for (let a of TIER_ANGLES[t]) {
                r = a * Math.PI / 180
                rowx.push(Math.round(Math.sin(r) * SHOT_SPEED * FP))
                rowy.push(Math.round(Math.cos(r) * SHOT_SPEED * FP))
            }
            this.tvx.push(rowx)
            this.tvy.push(rowy)
        }
        //  ---------------- enemy bullets pool ----------------
        this.bn = 0
        this.bx = []
        this.by = []
        this.bvx = []
        this.bvy = []
        this.bgr = []
        //  1 once the player grazed this bullet
        for (i = 0; i < MAX_BULLETS; i++) {
            this.bx.push(0)
            this.by.push(0)
            this.bvx.push(0)
            this.bvy.push(0)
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
        //  ---------------- items pool (0 = star; power/point items later) ----------------
        this.itn = 0
        this.ix = []
        this.iy = []
        this.itype = []
        for (i = 0; i < MAX_ITEMS; i++) {
            this.ix.push(0)
            this.iy.push(0)
            this.itype.push(0)
        }
        //  ---------------- enemies pool ----------------
        this.en = 0
        this.nextWave = 0
        this.ex = []
        this.ey = []
        this.evx = []
        this.evy = []
        this.ehp = []
        this.eroute = []
        //  index into ROUTES
        this.epoint = []
        //  route point it is going to / waiting at
        this.estate = []
        //  MOVING, WAITING, LEAVING
        this.etime = []
        //  MOVING: when it arrives, WAITING: when the wait ends
        for (i = 0; i < MAX_ENEMIES; i++) {
            this.ex.push(0)
            this.ey.push(0)
            this.evx.push(0)
            this.evy.push(0)
            this.ehp.push(0)
            this.eroute.push(0)
            this.epoint.push(0)
            this.estate.push(0)
            this.etime.push(0)
        }
        //  ---------------- images (looked up once) ----------------
        this.ballImg = assets.image`redBall`
        //  8x8
        this.shotImg = assets.image`marisaShotImage2`
        //  8x8
        this.starImg = assets.image`starItem`
        //  5x5
        this.orbImg = assets.image`miniHakkero`
        //  8x8
        this.laserImg = assets.image`marisaLaser`
        //  6x120
        this.hitImg = assets.image`hitboxImage`
        //  2x2
        this.skinImg = assets.tile`marisa`
        //  16x16
        this.enemyImg = assets.tile`marisa`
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
        
        if (this.gameOverActive) {
            this.gameOverInput()
        } else {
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
        if (this.now < this.nextShot) {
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
    
    public bombInput() {
        if (!controller.A.isPressed()) {
            this.blockBomb = false
            return
        }
        
        if (this.blockBomb || this.bombs <= 0 || this.now - this.bombStart < BOMB_MS) {
            return
        }
        
        this.bombs -= 1
        this.bombStart = this.now
        this.hudChanged = true
        //  every enemy bullet becomes a star that flies to the player
        let i = 0
        while (i < this.bn) {
            this.addItem(this.bx[i], this.by[i], 0)
            i += 1
        }
        this.bn = 0
    }
    
    public playerHit() {
        this.lives -= 1
        this.bombs = 3
        //  this is how EoSD works
        this.lastHit = this.now
        this.hudChanged = true
        scene.cameraShake(2, 300)
    }
    
    public invulnerable() {
        return this.now - this.lastHit < INVULN_MS || this.now - this.bombStart < BOMB_MS
    }
    
    //  =================================================================
    //   player shots: move, leave the screen, hit enemies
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
        let i = 0
        while (i < n) {
            x = sx[i] + Math.idiv(svx[i] * dt, 1000)
            y = sy[i] + Math.idiv(svy[i] * dt, 1000)
            gone = y < OUT_LO || x < OUT_LO || x > OUT_HI_X
            if (!gone) {
                j = 0
                while (j < ne) {
                    if (Math.abs(x - ex[j]) <= SHOT_HIT_X && Math.abs(y - ey[j]) <= SHOT_HIT_Y && ehp[j] > 0) {
                        ehp[j] -= sdmg[i]
                        gone = true
                        break
                    }
                    
                    j += 1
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
        
        //  EoSD applies the laser damage every 1/60 s, so dps = perFrame * 60. Here: dps * dt / 1000, rounded.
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
    }
    
    //  =================================================================
    //   enemies
    //  =================================================================
    public waves() {
        if (this.now >= this.nextWave) {
            this.nextWave = this.now + WAVE_MS
            this.spawnEnemy(0)
        }
        
    }
    
    public spawnEnemy(route: number) {
        let i = this.en
        if (i >= MAX_ENEMIES) {
            return
        }
        
        let pts = ROUTES[route]
        this.en = i + 1
        this.ex[i] = pts[0][0] * FP
        this.ey[i] = pts[0][1] * FP
        this.evx[i] = 0
        this.evy[i] = 0
        this.ehp[i] = ENEMY_HP
        this.eroute[i] = route
        this.epoint[i] = 0
        this.startLeg(i)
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
        
        let dx = pts[p][0] * FP - this.ex[i]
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
        let pts = ROUTES[this.eroute[i]]
        let pt = pts[this.epoint[i]]
        this.ex[i] = pt[0] * FP
        //  snap exactly onto the point
        this.ey[i] = pt[1] * FP
        if (pt[4] == 1) {
            this.shootAimed(i)
        }
        
        if (pt[3] > 0) {
            this.estate[i] = WAITING
            this.etime[i] = this.now + pt[3]
        } else {
            this.startLeg(i)
        }
        
    }
    
    public shootAimed(i: number) {
        let speed: number;
        let dx = this.px - this.ex[i]
        let dy = this.py - this.ey[i]
        let dist = Math.sqrt(dx * dx + dy * dy)
        if (dist < 1) {
            this.addBullet(this.ex[i], this.ey[i], 0, ENEMY_BULLET_SPEED * FP)
        } else {
            speed = ENEMY_BULLET_SPEED * FP
            this.addBullet(this.ex[i], this.ey[i], Math.round(speed * dx / dist), Math.round(speed * dy / dist))
        }
        
    }
    
    public moveEnemies(dt: number) {
        let remove: boolean;
        let state: number;
        let x: number;
        let y: number;
        let now = this.now
        let i = 0
        while (i < this.en) {
            remove = false
            if (this.ehp[i] <= 0) {
                remove = true
            } else {
                //  killed (drops and score go here later)
                state = this.estate[i]
                if (state == WAITING) {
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
                
            }
            
            if (remove) {
                this.removeEnemy(i)
            } else {
                i += 1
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
        this.eroute[i] = this.eroute[n]
        this.epoint[i] = this.epoint[n]
        this.estate[i] = this.estate[n]
        this.etime[i] = this.etime[n]
    }
    
    //  =================================================================
    //   enemy bullets: move, leave the screen, hit / graze the player
    //  =================================================================
    public addBullet(x: number, y: number, vx: number, vy: number) {
        let n = this.bn
        if (n < MAX_BULLETS) {
            this.bx[n] = x
            this.by[n] = y
            this.bvx[n] = vx
            this.bvy[n] = vy
            this.bgr[n] = 0
            this.bn = n + 1
        }
        
    }
    
    public moveBullets(dt: number) {
        let x: number;
        let y: number;
        let gone: boolean;
        let dx: number;
        let dy: number;
        if (this.now - this.bombStart < BOMB_MS) {
            this.bn = 0
            //  bullets fired during a bomb vanish
            return
        }
        
        let n = this.bn
        let bx = this.bx
        let by = this.by
        let bvx = this.bvx
        let bvy = this.bvy
        let bgr = this.bgr
        let px = this.px
        let py = this.py
        let canHit = !this.invulnerable()
        let i = 0
        while (i < n) {
            x = bx[i] + Math.idiv(bvx[i] * dt, 1000)
            y = by[i] + Math.idiv(bvy[i] * dt, 1000)
            gone = x < OUT_LO || x > OUT_HI_X || y < OUT_LO || y > OUT_HI_Y
            if (!gone) {
                dx = Math.abs(x - px)
                dy = Math.abs(y - py)
                if (dx <= GRAZE_R && dy <= GRAZE_R) {
                    if (canHit && dx <= HIT_R && dy <= HIT_R) {
                        gone = true
                        canHit = false
                        this.playerHit()
                    } else if (bgr[i] == 0) {
                        bgr[i] = 1
                        this.graze += 1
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
                bgr[i] = bgr[n]
            } else {
                bx[i] = x
                by[i] = y
                i += 1
            }
            
        }
        this.bn = n
    }
    
    //  =================================================================
    //   items: fly to the player at 200 px/s, collected within GRAB_R
    //  =================================================================
    public addItem(x: number, y: number, kind: number) {
        let n = this.itn
        if (n < MAX_ITEMS) {
            this.ix[n] = x
            this.iy[n] = y
            this.itype[n] = kind
            this.itn = n + 1
        }
        
    }
    
    public moveItems(dt: number) {
        let dx: number;
        let dy: number;
        let dist: number;
        let n = this.itn
        if (n == 0) {
            return
        }
        
        let ix = this.ix
        let iy = this.iy
        let it = this.itype
        let px = this.px
        let py = this.py
        let step = Math.idiv(200 * FP * dt, 1000)
        let i = 0
        while (i < n) {
            dx = px - ix[i]
            dy = py - iy[i]
            dist = Math.abs(dx) + Math.abs(dy)
            //  no square root needed for "fly roughly towards the player"
            if (dist <= step || Math.abs(dx) <= GRAB_R && Math.abs(dy) <= GRAB_R) {
                if (it[i] == 0) {
                    this.score += 5
                }
                
                this.hudChanged = true
                n -= 1
                ix[i] = ix[n]
                iy[i] = iy[n]
                it[i] = it[n]
            } else {
                ix[i] = ix[i] + Math.idiv(step * dx, dist)
                iy[i] = iy[i] + Math.idiv(step * dy, dist)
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
        let ox: number;
        let oy: number;
        let px: number;
        let py: number;
        let off: number;
        let top: number;
        let oyy: number;
        let img2: Image;
        let xs: number[];
        let ys: number[];
        let n: number;
        let i: number;
        let since: number;
        let t0 = control.micros()
        if (this.gameOverActive) {
            target.drawImage(this.goImg, 0, 0)
        } else {
            //  camera shake moves the stage (not the HUD)
            ox = camera.drawOffsetX
            oy = camera.drawOffsetY
            px = Math.idiv(this.px, FP) - ox
            py = Math.idiv(this.py, FP) - oy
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
            img2 = this.shotImg
            xs = this.sx
            ys = this.sy
            n = this.sn
            i = 0
            while (i < n) {
                target.drawTransparentImage(img2, Math.idiv(xs[i], FP) - 4 - ox, Math.idiv(ys[i], FP) - 4 - oy)
                i += 1
            }
            //  items
            img2 = this.starImg
            xs = this.ix
            ys = this.iy
            n = this.itn
            i = 0
            while (i < n) {
                target.drawTransparentImage(img2, Math.idiv(xs[i], FP) - 2 - ox, Math.idiv(ys[i], FP) - 2 - oy)
                i += 1
            }
            //  player (blinks every 250 ms while invulnerable after a hit)
            since = this.now - this.lastHit
            if (since >= INVULN_MS || Math.idiv(since, 250) % 2 == 1) {
                target.drawTransparentImage(this.skinImg, px - 8, py - 8)
            }
            
            //  enemies
            img2 = this.enemyImg
            xs = this.ex
            ys = this.ey
            n = this.en
            i = 0
            while (i < n) {
                target.drawTransparentImage(img2, Math.idiv(xs[i], FP) - 8 - ox, Math.idiv(ys[i], FP) - 8 - oy)
                i += 1
            }
            //  enemy bullets (on top, so they are always visible)
            img2 = this.ballImg
            xs = this.bx
            ys = this.by
            n = this.bn
            i = 0
            while (i < n) {
                target.drawTransparentImage(img2, Math.idiv(xs[i], FP) - 4 - ox, Math.idiv(ys[i], FP) - 4 - oy)
                i += 1
            }
            //  hitbox dot while focused
            if (this.focused) {
                target.drawTransparentImage(this.hitImg, px - 1, py - 1)
            }
            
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
