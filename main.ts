//  =====================================================================
//   HARDWARE SPRITE-COST BENCHMARK v5  (branch "hardware-bench-v5")
// 
//   This branch REPLACES the game with a synthetic benchmark. It does not use any game code.
//   Delete the branch afterwards; master still has the real game. (engine_step.ts and pxt.json are the same as in v4.)
// 
//   It runs 13 modes by itself (4 s warm-up + 10 s measuring each, about 3 minutes) and then shows ONE summary screen.
//   Don't touch anything while it runs. The background colour changes per mode. Press A during a run to skip a mode.
//   The physics max step is 16 (engine_step.ts, default). A on the summary screen still toggles to step 4 and back, but you only NEED the step-16 summary.
// 
//   Summary columns:  mode | average frame ms / worst frame ms | your update code in ms | objects alive (sprites + custom bullets/shots) | gc ms
//   "gc" = how long ONE forced full garbage collection took at the end of that mode (control.gc()). If it is big (10+ ms)
//   while many objects are alive, garbage collection is a likely culprit for the unexplained engine time in v4.
// 
//   What v4 left open: ghost shots + enemies cost ~17 ms that is not my code and not the grid (en+gnoh 56 vs enemy14 33), and it grew with
//   sprite count (fullopt 91, fo+b60 158). v5 tests why, and whether bullets/shots that are NOT sprites avoid it.
//   Numbers to compare with (v4, step 16): enemy14 33, en+gnoh 56, en+ghs2 61, bull60 93, bull60g 47, fullopt 91, fo+b60 158.
// 
//    0 none     no sprites at all
//    1 base     HUD + player + skin
//    2 e14nov   14 enemies steering with float maths, NO overlap handlers registered (nothing is in the collision grid)
//    3 nov+gn   e14nov + ghost shots (wrapper objects), still NO overlap handlers   -> is the extra ~17 ms about the grid/handlers? (compare 2 vs 3, and 3 vs v4 en+gnoh 56)
//    --- from here on the overlap handlers are registered (they cannot be unregistered, so modes 2 and 3 must come first) ---
//    4 stat+g   14 STATIONARY enemies + ghost shots, no hit test                   -> does enemy movement matter? (compare with v4 en+gnoh 56)
//    5 lazy+g   14 enemies that get their velocity only when a leg starts (no per-frame float maths, no per-frame x/y reads) + ghost shots
//    6 csh+en   14 float-steering enemies + shots that are NOT sprites (flat arrays, drawn by one renderable) + lean hit test   (compare with v4 en+ghs2 61)
//    7 c60      60 bullets that are NOT sprites + manual test against the player   (compare with v4 bull60g 47, bull60 93)
//    8 c120     120 non-sprite bullets
//    9 fo+c60   fullopt design (ghost sprite shots + lean hit test, ghost lasers, float enemies) with 60 NON-sprite bullets   (v4 fo+b60 was 158)
//   10 fcust    like 9 but the shots are non-sprite too (only enemies, 2 orbs and 2 lasers are sprites)
//   11 fc+120   like 10 with 120 non-sprite bullets
//   12 fopt9    v4 fullopt again (9 ghost sprite bullets) as an anchor: should be ~91 like in v4
// 
//   Non-sprite objects: positions are plain integers in 1/16 px, velocities in px/s, moved with integer maths only (no floats, so no garbage),
//   and drawn by ONE scene.create_renderable handler with image.draw_transparent_image. They ignore camera shake (the benchmark never shakes).
//  =====================================================================
let NAMES = ["none", "base", "e14nov", "nov+gn", "stat+g", "lazy+g", "csh+en", "c60", "c120", "fo+c60", "fcust", "fc+120", "fopt9"]
//  per mode: [base, shots, hit, lasers, enemies, nBullets, bulletKind, overlaps]
//  shots: 0 none, 1 ghost sprites with wrapper objects (as v4), 2 non-sprite shots.  hit: 0 none, 2 lean hit test (for whichever shot kind).
//  lasers: 0 none, 2 ghost sprites + manual test.  enemies: 0 none, 1 float steering every frame (v4), 2 stationary, 3 lazy (velocity once per leg).
//  nBullets / bulletKind: 1 = ghost sprites + manual test (v4 style), 2 = non-sprite.  overlaps: 1 = register the overlap handlers.
let FLAGS = [[0, 0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 1, 0, 0, 0], [1, 1, 0, 0, 1, 0, 0, 0], [1, 1, 0, 0, 2, 0, 0, 1], [1, 1, 0, 0, 3, 0, 0, 1], [1, 2, 2, 0, 1, 0, 0, 1], [1, 0, 0, 0, 0, 60, 2, 1], [1, 0, 0, 0, 0, 120, 2, 1], [1, 1, 2, 2, 1, 60, 2, 1], [1, 2, 2, 2, 1, 60, 2, 1], [1, 2, 2, 2, 1, 120, 2, 1], [1, 1, 2, 2, 1, 9, 1, 1]]
let WARM = 4000
let MEASURE = 10000
let POOL = 48
class BenchShot {
    xVel: number
    yVel: number
    maxSpeed: number
    sprite: Sprite
    constructor(ghost: boolean) {
        this.xVel = 0
        this.yVel = 0
        this.maxSpeed = 250
        this.sprite = sprites.create(assets.image`marisaShotImage2`, 2)
        sprites.setDataNumber(this.sprite, "damage", 12)
        this.sprite.z = -10
        if (ghost) {
            this.sprite.setFlag(SpriteFlag.GhostThroughSprites, true)
        }
        
    }
    
    public setAngle(angle: number) {
        if (angle < 0) {
            angle += 360
        }
        
        let rad = angle * Math.PI / 180
        this.xVel = Math.sin(rad) * this.maxSpeed
        this.yVel = Math.cos(rad) * this.maxSpeed
        this.sprite.setVelocity(this.xVel, this.yVel)
    }
    
}

class Bench {
    mode: number
    phase: number
    modeStart: number
    lastT: number
    lastFrame: number
    gapSum: number
    gapCount: number
    gapMax: number
    codeSum: number
    codeCount: number
    lastSpawn: number
    interval: number
    hits: number
    ovlDone: boolean
    rendDone: boolean
    base: Sprite[]
    lasers: Sprite[]
    enemies: Sprite[]
    misc: Sprite[]
    wp: number[]
    box: number[]
    legEnd: any[]
    wraps: BenchShot[]
    cn: number
    bx: number[]
    by: number[]
    bvy: number[]
    custShots: number
    sNext: number
    scx: number[]
    scy: number[]
    scvx: number[]
    scvy: number[]
    sact: number[]
    ballImg: Image
    shotImg: Image
    ang: number[]
    vx: any[]
    vy: any[]
    ivx: number[]
    ivy: number[]
    rAvg: any[]
    rMax: any[]
    rCode: number[]
    rN: any[]
    rGc: number[]
    constructor() {
        let r: number;
        this.mode = -1
        this.phase = 0
        this.modeStart = 0
        this.lastT = -1
        this.lastFrame = 0
        this.gapSum = 0
        this.gapCount = 0
        this.gapMax = 0
        this.codeSum = 0
        this.codeCount = 0
        this.lastSpawn = 0
        this.interval = 80
        this.hits = 0
        this.ovlDone = false
        this.rendDone = false
        this.base = []
        this.lasers = []
        this.enemies = []
        this.misc = []
        this.wp = []
        this.box = []
        this.legEnd = []
        this.wraps = []
        //  non-sprite bullets (1/16 px integers)
        this.cn = 0
        this.bx = []
        this.by = []
        this.bvy = []
        //  non-sprite shots (pool of POOL slots)
        this.custShots = 0
        this.sNext = 0
        this.scx = []
        this.scy = []
        this.scvx = []
        this.scvy = []
        this.sact = []
        this.ballImg = assets.image`redBall`
        this.shotImg = assets.image`marisaShotImage2`
        this.ang = [189, 185, 180, 175, 171]
        this.vx = []
        this.vy = []
        this.ivx = []
        this.ivy = []
        this.rAvg = []
        this.rMax = []
        this.rCode = []
        this.rN = []
        this.rGc = []
        for (let a of this.ang) {
            r = a * Math.PI / 180
            this.vx.push(Math.sin(r) * 250)
            this.vy.push(Math.cos(r) * 250)
            this.ivx.push(Math.round(Math.sin(r) * 250))
            this.ivy.push(Math.round(Math.cos(r) * 250))
        }
    }
    
}

let B = new Bench()
let WPX = [20, 100, 100, 20]
let WPY = [20, 20, 80, 80]
function clearKind(k: number) {
    while (sprites.allOfKind(k).length > 0) {
        sprites.destroy(sprites.allOfKind(k)[0])
    }
}

function clearAll() {
    for (let k of [2, 3, 4, 5, 99]) {
        clearKind(k)
    }
    B.lasers = []
    B.enemies = []
    B.misc = []
    B.wp = []
    B.box = []
    B.legEnd = []
    B.wraps = []
    B.cn = 0
    B.custShots = 0
}

function createBase() {
    let hud = sprites.create(assets.image`hudBackground`, 999)
    hud.z = 999
    hud.setPosition(140, 60)
    let plyr = sprites.create(assets.image`hitboxImage`, 0)
    plyr.setPosition(60, 100)
    let skin = sprites.create(assets.tile`marisa`, 97)
    skin.setPosition(60, 100)
    B.base.push(hud)
    B.base.push(plyr)
    B.base.push(skin)
}

//  ---------- ghost sprite shots (same as v4) ----------
function spawnTick(kind: number, ghost: boolean) {
    let w: BenchShot;
    let c: BenchShot;
    let now = game.runtime()
    if (now - B.lastSpawn >= B.interval) {
        B.lastSpawn = now
        for (let k = 0; k < 5; k++) {
            w = new BenchShot(ghost)
            w.sprite.setPosition(60, 92)
            w.setAngle(B.ang[k])
            B.wraps.push(w)
        }
    }
    
    for (let i = B.wraps.length - 1; i > -1; i += -1) {
        c = B.wraps[i]
        if (c.sprite.x < -15 || c.sprite.x > 145 || c.sprite.y < -15 || c.sprite.y > 135) {
            sprites.destroy(c.sprite)
            B.wraps.removeAt(i)
        }
        
    }
}

function makeLasers(ghost: boolean) {
    let orb: Sprite;
    let las: Sprite;
    for (let xx of [48, 72]) {
        orb = sprites.create(assets.image`miniHakkero`, 99)
        orb.setPosition(xx, 100)
        orb.z = -10
        las = sprites.create(assets.image`marisaLaser`, 5)
        las.setPosition(xx, 40)
        las.z = -10
        if (ghost) {
            las.setFlag(SpriteFlag.GhostThroughSprites, true)
        }
        
        B.lasers.push(orb)
        B.lasers.push(las)
    }
}

//  ---------- enemies ----------
function makeEnemies() {
    let e: Sprite;
    for (let i = 0; i < 14; i++) {
        e = sprites.create(assets.tile`marisa`, 4)
        e.z = 10
        e.setPosition(10 + i * 8, 10 + i % 4 * 20)
        B.enemies.push(e)
        B.wp.push(i % 4)
        B.legEnd.push(0)
    }
    for (let j = 0; j < 56; j++) {
        B.box.push(0)
    }
}

function enemyTick() {
    let e: Sprite;
    let dx: number;
    let dy: number;
    let vx: number;
    let vy: number;
    //  v4 steering: float maths and set_velocity on every enemy, every frame
    for (let i = 0; i < B.enemies.length; i++) {
        e = B.enemies[i]
        dx = WPX[B.wp[i]] - e.x
        dy = WPY[B.wp[i]] - e.y
        if (Math.abs(dx) < 3 && Math.abs(dy) < 3) {
            B.wp[i] = (B.wp[i] + 1) % 4
        } else {
            if (Math.abs(dx) >= Math.abs(dy)) {
                vx = 30 * dx / Math.abs(dx)
                vy = vx * (dy / dx)
            } else {
                vy = 30 * dy / Math.abs(dy)
                vx = vy * (dx / dy)
            }
            
            e.setVelocity(vx, vy)
        }
        
    }
}

function steerTo(e: Sprite, i: number) {
    //  lazy steering: work out the velocity and the time the leg takes ONCE, when the leg starts
    let dx = WPX[B.wp[i]] - e.x
    let dy = WPY[B.wp[i]] - e.y
    let dist = Math.sqrt(dx * dx + dy * dy)
    if (dist < 1) {
        dist = 1
    }
    
    e.setVelocity(30 * dx / dist, 30 * dy / dist)
    B.legEnd[i] = game.runtime() + Math.floor(dist * 1000 / 30)
}

function startLazy() {
    for (let i = 0; i < B.enemies.length; i++) {
        steerTo(B.enemies[i], i)
    }
}

function enemyTickLazy() {
    //  per frame: one clock read and 14 integer comparisons, nothing else
    let now = game.runtime()
    for (let i = 0; i < B.enemies.length; i++) {
        if (now >= B.legEnd[i]) {
            B.wp[i] = (B.wp[i] + 1) % 4
            steerTo(B.enemies[i], i)
        }
        
    }
}

//  ---------- hit tests ----------
function hitTest2() {
    let x: number;
    let y: number;
    let j: number;
    //  v4 lean test for sprite shots: the +-3 / +-13 margins are added to the boxes once, the inner loop is a while loop with a local index.
    let bx = B.box
    let k = 0
    for (let e of B.enemies) {
        bx[k] = Math.floor(e.left) - 3
        bx[k + 1] = Math.floor(e.top) - 13
        bx[k + 2] = Math.floor(e.right) + 3
        bx[k + 3] = Math.floor(e.bottom) + 13
        k += 4
    }
    for (let c of B.wraps) {
        x = Math.floor(c.sprite.x)
        y = Math.floor(c.sprite.y)
        j = 0
        while (j < k) {
            if (x >= bx[j] && x <= bx[j + 2] && y >= bx[j + 1] && y <= bx[j + 3]) {
                B.hits += 1
            }
            
            j += 4
        }
    }
}

function hitTestCust() {
    let x: number;
    let y: number;
    let j: number;
    //  same test for non-sprite shots (integers only)
    let bx = B.box
    let k = 0
    for (let e of B.enemies) {
        bx[k] = Math.floor(e.left) - 3
        bx[k + 1] = Math.floor(e.top) - 13
        bx[k + 2] = Math.floor(e.right) + 3
        bx[k + 3] = Math.floor(e.bottom) + 13
        k += 4
    }
    let sx = B.scx
    let sy = B.scy
    let sa = B.sact
    let i = 0
    while (i < POOL) {
        if (sa[i] == 1) {
            x = Math.idiv(sx[i], 16)
            y = Math.idiv(sy[i], 16)
            j = 0
            while (j < k) {
                if (x >= bx[j] && x <= bx[j + 2] && y >= bx[j + 1] && y <= bx[j + 3]) {
                    B.hits += 1
                }
                
                j += 4
            }
        }
        
        i += 1
    }
}

function laserTest() {
    let ex: number;
    let ey: number;
    //  ghost lasers: test every enemy against the two laser columns by hand
    for (let e of B.enemies) {
        ex = Math.floor(e.x)
        ey = Math.floor(e.y)
        if (ex >= 36 && ex <= 60 || ex >= 60 && ex <= 84) {
            if (ey >= -20 && ey <= 100) {
                B.hits += 1
            }
            
        }
        
    }
}

//  ---------- ghost sprite bullets (v4) ----------
function makeBullets(n: number, ghost: boolean) {
    let b: Sprite;
    for (let i = 0; i < n; i++) {
        b = sprites.create(assets.image`redBall`, 3)
        b.setPosition(5 + i * 7 % 110, i * 13 % 120)
        b.setVelocity(0, 30 + i % 3 * 15)
        if (ghost) {
            b.setFlag(SpriteFlag.GhostThroughSprites, true)
        }
        
        B.misc.push(b)
    }
}

function tickBullets() {
    for (let b of B.misc) {
        if (b.y > 130) {
            b.y = -10
        }
        
    }
}

function bulletTest() {
    let bx: number;
    let by: number;
    //  ghost bullets: one test per bullet against the single player hitbox (player sits at 60,100)
    for (let b of B.misc) {
        bx = Math.floor(b.x)
        by = Math.floor(b.y)
        if (bx >= 57 && bx <= 63 && by >= 97 && by <= 103) {
            B.hits += 1
        }
        
    }
}

//  ---------- NON-sprite bullets and shots ----------
function makeCustomBullets(n: number) {
    B.bx = []
    B.by = []
    B.bvy = []
    for (let i = 0; i < n; i++) {
        B.bx.push((5 + i * 7 % 110) * 16)
        B.by.push(i * 13 % 120 * 16)
        B.bvy.push(30 + i % 3 * 15)
    }
    B.cn = n
}

function tickCustomBullets(dt: number) {
    let y: number;
    //  y moves by vy px/s * dt ms; in 1/16 px that is vy * dt * 16 / 1000 = vy * dt * 2 / 125
    let n = B.cn
    let by = B.by
    let vy = B.bvy
    let k = dt * 2
    let i = 0
    while (i < n) {
        y = by[i] + Math.idiv(vy[i] * k, 125)
        if (y > 2080) {
            y = -160
        }
        
        by[i] = y
        i += 1
    }
}

function customBulletTest() {
    //  player box x 57..63, y 97..103 px = 912..1008 and 1552..1648 in 1/16 px
    let n = B.cn
    let bx = B.bx
    let by = B.by
    let i = 0
    while (i < n) {
        if (bx[i] >= 912 && bx[i] <= 1008 && by[i] >= 1552 && by[i] <= 1648) {
            B.hits += 1
        }
        
        i += 1
    }
}

function makeShotPool() {
    B.scx = []
    B.scy = []
    B.scvx = []
    B.scvy = []
    B.sact = []
    for (let i = 0; i < POOL; i++) {
        B.scx.push(0)
        B.scy.push(0)
        B.scvx.push(0)
        B.scvy.push(0)
        B.sact.push(0)
    }
    B.sNext = 0
    B.custShots = 1
}

function customShotTick(dt: number) {
    let j: number;
    let tries: number;
    let x: number;
    let y: number;
    let now = game.runtime()
    if (now - B.lastSpawn >= B.interval) {
        B.lastSpawn = now
        for (let k = 0; k < 5; k++) {
            j = B.sNext
            tries = 0
            while (B.sact[j] == 1 && tries < POOL) {
                j = (j + 1) % POOL
                tries += 1
            }
            B.scx[j] = 60 * 16
            B.scy[j] = 92 * 16
            B.scvx[j] = B.ivx[k]
            B.scvy[j] = B.ivy[k]
            B.sact[j] = 1
            B.sNext = (j + 1) % POOL
        }
    }
    
    let kk = dt * 2
    let sx = B.scx
    let sy = B.scy
    let vx = B.scvx
    let vy = B.scvy
    let sa = B.sact
    let i = 0
    while (i < POOL) {
        if (sa[i] == 1) {
            x = sx[i] + Math.idiv(vx[i] * kk, 125)
            y = sy[i] + Math.idiv(vy[i] * kk, 125)
            if (x < -240 || x > 2320 || y < -240 || y > 2160) {
                sa[i] = 0
            } else {
                sx[i] = x
                sy[i] = y
            }
            
        }
        
        i += 1
    }
}

function ensureRenderable() {
    if (!B.rendDone) {
        scene.createRenderable(5, function drawCustom(target: Image, camera: scene.Camera) {
            let ball: Image;
            let n: number;
            let bx: number[];
            let by: number[];
            let i: number;
            let shot: Image;
            let sx: number[];
            let sy: number[];
            let sa: number[];
            ball = B.ballImg
            n = B.cn
            bx = B.bx
            by = B.by
            i = 0
            while (i < n) {
                target.drawTransparentImage(ball, Math.idiv(bx[i], 16) - 4, Math.idiv(by[i], 16) - 4)
                i += 1
            }
            if (B.custShots == 1) {
                shot = B.shotImg
                sx = B.scx
                sy = B.scy
                sa = B.sact
                i = 0
                while (i < POOL) {
                    if (sa[i] == 1) {
                        target.drawTransparentImage(shot, Math.idiv(sx[i], 16) - 4, Math.idiv(sy[i], 16) - 4)
                    }
                    
                    i += 1
                }
            }
            
        })
        B.rendDone = true
    }
    
}

//  ---------- mode handling ----------
function ovNoop(a: Sprite, b: Sprite) {
    
}

function registerOverlaps() {
    if (!B.ovlDone) {
        sprites.onOverlap(0, 3, ovNoop)
        sprites.onOverlap(4, 2, ovNoop)
        sprites.onOverlap(4, 5, ovNoop)
        sprites.onOverlap(0, 6, ovNoop)
        B.ovlDone = true
    }
    
}

function enterMode(m: number) {
    clearAll()
    B.mode = m
    B.modeStart = game.runtime()
    B.lastT = -1
    B.lastFrame = game.runtime()
    B.gapSum = 0
    B.gapCount = 0
    B.gapMax = 0
    B.codeSum = 0
    B.codeCount = 0
    B.lastSpawn = 0
    B.hits = 0
    let f = FLAGS[m]
    B.interval = 80
    scene.setBackgroundColor(m % 15 + 1)
    if (f[0] == 1 && B.base.length == 0) {
        createBase()
    }
    
    if (f[7] == 1) {
        registerOverlaps()
    }
    
    if (f[3] == 2) {
        makeLasers(true)
    }
    
    if (f[4] > 0) {
        makeEnemies()
    }
    
    if (f[4] == 3) {
        startLazy()
    }
    
    if (f[1] == 2) {
        makeShotPool()
        ensureRenderable()
    }
    
    if (f[5] > 0) {
        if (f[6] == 1) {
            makeBullets(f[5], true)
        } else {
            makeCustomBullets(f[5])
            ensureRenderable()
        }
        
    }
    
}

function tickMode(m: number, dt: number) {
    let f = FLAGS[m]
    if (f[1] == 1) {
        spawnTick(1, true)
    } else if (f[1] == 2) {
        customShotTick(dt)
    }
    
    if (f[4] == 1) {
        enemyTick()
    } else if (f[4] == 3) {
        enemyTickLazy()
    }
    
    if (f[5] > 0) {
        if (f[6] == 1) {
            tickBullets()
            bulletTest()
        } else {
            tickCustomBullets(dt)
            customBulletTest()
        }
        
    }
    
    if (f[2] == 2) {
        if (f[1] == 2) {
            hitTestCust()
        } else {
            hitTest2()
        }
        
    }
    
    if (f[3] == 2) {
        laserTest()
    }
    
}

function pad(text: string, n: number): string {
    while (text.length < n) {
        text = text + " "
    }
    return text
}

function currentStep(): number {
    if (settings.exists("bstep")) {
        return settings.readNumber("bstep")
    }
    
    return 16
}

function finishMode() {
    let avg = 0
    let code = 0
    if (B.gapCount > 0) {
        avg = Math.idiv(B.gapSum, B.gapCount * 1000)
    }
    
    if (B.codeCount > 0) {
        code = Math.idiv(B.codeSum, B.codeCount)
    }
    
    let alive = sprites.allOfKind(2).length + sprites.allOfKind(3).length + sprites.allOfKind(4).length + sprites.allOfKind(5).length + B.cn
    if (B.custShots == 1) {
        for (let s = 0; s < POOL; s++) {
            if (B.sact[s] == 1) {
                alive += 1
            }
            
        }
    }
    
    //  time ONE forced full garbage collection with this mode's objects still alive
    let gcStart = control.micros()
    control.gc()
    let gcMs = Math.idiv(control.micros() - gcStart, 1000)
    B.rAvg.push(avg)
    B.rMax.push(Math.idiv(B.gapMax, 1000))
    B.rCode.push(code)
    B.rN.push(alive)
    B.rGc.push(gcMs)
    if (B.mode + 1 < NAMES.length) {
        enterMode(B.mode + 1)
    } else {
        showSummary()
    }
    
}

function showSummary() {
    let codeStr: string;
    let gcv: number;
    let line: string;
    B.phase = 1
    clearAll()
    for (let s of B.base) {
        sprites.destroy(s)
    }
    B.base = []
    scene.setBackgroundColor(1)
    let summaryImg = image.create(160, 120)
    summaryImg.fill(1)
    summaryImg.printCenter(pad("mode", 7) + pad("avg/max", 8) + pad("code", 5) + pad("n", 4) + "gc", 1, 15, image.font5)
    for (let i = 0; i < NAMES.length; i++) {
        codeStr = "" + Math.idiv(B.rCode[i], 1000) + "." + ("" + Math.idiv(B.rCode[i] % 1000, 100))
        gcv = B.rGc[i]
        if (gcv > 99) {
            gcv = 99
        }
        
        line = pad(NAMES[i], 7) + pad("" + B.rAvg[i] + "/" + ("" + B.rMax[i]), 8) + pad(codeStr, 5) + pad("" + B.rN[i], 4) + ("" + gcv)
        summaryImg.printCenter(line, 8 + i * 7, 15, image.font5)
    }
    summaryImg.printCenter("gc = ms of one full collection", 103, 15, image.font5)
    summaryImg.printCenter("step " + ("" + currentStep()) + "   A = other step", 114, 15, image.font5)
    let box = sprites.create(summaryImg, 100)
    box.setPosition(80, 60)
    box.z = 1000
}

game.onUpdate(function benchUpdate() {
    let gap: number;
    let t1 = control.micros()
    if (B.phase != 0) {
        return
    }
    
    if (B.mode < 0) {
        enterMode(0)
        return
    }
    
    let now = game.runtime()
    let dt = now - B.lastFrame
    B.lastFrame = now
    if (dt > 100) {
        dt = 100
    }
    
    if (dt < 1) {
        dt = 1
    }
    
    tickMode(B.mode, dt)
    let t2 = control.micros()
    let elapsed = game.runtime() - B.modeStart
    if (elapsed >= WARM) {
        if (B.lastT >= 0) {
            gap = t1 - B.lastT
            if (gap >= 0) {
                B.gapSum += gap
                B.gapCount += 1
                if (gap > B.gapMax) {
                    B.gapMax = gap
                }
                
            }
            
        }
        
        B.lastT = t1
        B.codeSum += t2 - t1
        B.codeCount += 1
    }
    
    if (elapsed >= WARM + MEASURE) {
        finishMode()
    }
    
})
controller.A.onEvent(ControllerButtonEvent.Pressed, function onA() {
    if (B.phase == 1) {
        if (currentStep() == 16) {
            settings.writeNumber("bstep", 4)
        } else {
            settings.writeNumber("bstep", 16)
        }
        
        game.reset()
    } else {
        B.modeStart = game.runtime() - WARM - MEASURE
    }
    
})
