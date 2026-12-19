(() => {
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  // UI Elements
  const hud = document.getElementById("hud");
  const scoreVal = document.getElementById("scoreVal");
  const bestVal = document.getElementById("bestVal");
  const multVal = document.getElementById("multVal");
  const chronoFill = document.getElementById("chronoFill");
  const sectorVal = document.getElementById("sectorVal");
  const rewindOverlay = document.getElementById("rewindOverlay");
  const muteBtn = document.getElementById("muteBtn");

  const startScreen = document.getElementById("startScreen");
  const startBest = document.getElementById("startBest");
  const startBtn = document.getElementById("startBtn");

  const gameOverScreen = document.getElementById("gameOverScreen");
  const finalScore = document.getElementById("finalScore");
  const finalBest = document.getElementById("finalBest");
  const finalTime = document.getElementById("finalTime");
  const finalGrazes = document.getElementById("finalGrazes");
  const restartBtn = document.getElementById("restartBtn");
  const mobileRewindBtn = document.getElementById("mobileRewindBtn");

  // Audio Synthesizer (Web Audio API - zero external files)
  let audioCtx = null;
  let muted = false;

  function initAudio() {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume();
    }
  }

  function playTone(freq, duration, type = "sine", volume = 0.08, slideTo = null) {
    if (muted || !audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), now + duration);
    }
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  muteBtn.addEventListener("click", () => {
    muted = !muted;
    muteBtn.textContent = muted ? "🔇" : "🔊";
  });

  // Sectors (Color palettes shift every 25 seconds)
  const SECTORS = [
    { name: "SECTOR 1 · CYBER CYAN", accent: "#00f0ff", danger: "#ff3366", bgTop: "#050914", bgBot: "#080f22" },
    { name: "SECTOR 2 · SOLAR AMBER", accent: "#ffb703", danger: "#ff2a54", bgTop: "#140b05", bgBot: "#211108" },
    { name: "SECTOR 3 · CRIMSON VOID", accent: "#ff4d6d", danger: "#ffd166", bgTop: "#14050a", bgBot: "#240712" },
    { name: "SECTOR 4 · HYPER VIOLET", accent: "#b366ff", danger: "#00f5d4", bgTop: "#0b0518", bgBot: "#150a2c" },
  ];

  // Resize handling
  let W = window.innerWidth;
  let H = window.innerHeight;

  function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
  }
  window.addEventListener("resize", resize);
  resize();

  // Persistent High Score & Ghost Death Marker
  const STORAGE_KEY_BEST = "chrono_drift_best_v1";
  const STORAGE_KEY_GHOST = "chrono_drift_ghost_v1";
  let bestScore = parseInt(localStorage.getItem(STORAGE_KEY_BEST) || "0", 10);
  let lastGhost = JSON.parse(localStorage.getItem(STORAGE_KEY_GHOST) || "null");
  startBest.textContent = bestScore;
  bestVal.textContent = bestScore;

  // Game State
  let mode = "menu"; // menu | playing | gameover
  let score = 0;
  let elapsed = 0;
  let speed = 340;
  let multiplier = 1;
  let grazeCount = 0;
  let grazeComboTimer = 0;
  let chrono = 100; // 0..100
  let isRewinding = false;
  let shake = 0;
  let spawnTimer = 0;
  let sectorIndex = 0;

  const player = {
    x: 140,
    y: H / 2,
    vy: 0,
    r: 12,
    trail: [],
  };

  let obstacles = [];
  let particles = [];
  let stars = [];
  let history = []; // Circular-like snapshot buffer for time rewind
  const MAX_HISTORY = 190; // ~3.1 seconds at 60fps

  function initStars() {
    stars = [];
    for (let i = 0; i < 85; i++) {
      stars.push({
        x: Math.random() * W,
        y: Math.random() * H,
        size: Math.random() * 2 + 0.6,
        speed: Math.random() * 0.7 + 0.25,
      });
    }
  }
  initStars();

  // Controls
  const keys = { up: false, down: false, rewind: false };
  let pointerActive = false;
  let pointerTargetY = H / 2;

  window.addEventListener("keydown", (e) => {
    if (["ArrowUp", "ArrowDown", "Space", " "].includes(e.key)) e.preventDefault();
    if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") keys.up = true;
    if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") keys.down = true;
    if (e.code === "Space") keys.rewind = true;
  });

  window.addEventListener("keyup", (e) => {
    if (e.key === "ArrowUp" || e.key === "w" || e.key === "W") keys.up = false;
    if (e.key === "ArrowDown" || e.key === "s" || e.key === "S") keys.down = false;
    if (e.code === "Space") keys.rewind = false;
  });

  canvas.addEventListener("pointerdown", (e) => {
    if (mode !== "playing") return;
    pointerActive = true;
    pointerTargetY = e.clientY;
  });

  canvas.addEventListener("pointermove", (e) => {
    if (pointerActive && mode === "playing") {
      pointerTargetY = e.clientY;
    }
  });

  window.addEventListener("pointerup", () => {
    pointerActive = false;
  });

  mobileRewindBtn.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    keys.rewind = true;
  });
  mobileRewindBtn.addEventListener("pointerup", () => (keys.rewind = false));
  mobileRewindBtn.addEventListener("pointercancel", () => (keys.rewind = false));

  // Helpers
  function spawnParticles(x, y, color, count = 12, speedScale = 1) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (Math.random() * 180 + 40) * speedScale;
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: Math.random() * 0.4 + 0.2,
        maxLife: 0.6,
        size: Math.random() * 3.5 + 1.5,
        color,
      });
    }
  }

  function spawnObstacle() {
    const roll = Math.random();
    if (roll < 0.55) {
      // Laser Gate with gap
      const gapHeight = Math.max(105, 195 - sectorIndex * 18 - Math.random() * 35);
      const margin = 70;
      const gapY = margin + Math.random() * (H - gapHeight - margin * 2);
      obstacles.push({
        type: "gate",
        x: W + 60,
        w: 22,
        gapY,
        gapH: gapHeight,
        grazed: false,
      });
    } else if (roll < 0.82) {
      // Drifting Neon Mine
      const r = 18 + Math.random() * 14;
      obstacles.push({
        type: "mine",
        x: W + 50,
        y: 60 + Math.random() * (H - 120),
        baseY: 0,
        r,
        amp: 30 + Math.random() * 55,
        freq: 1.5 + Math.random() * 2,
        phase: Math.random() * Math.PI * 2,
        grazed: false,
      });
      obstacles[obstacles.length - 1].baseY = obstacles[obstacles.length - 1].y;
    } else {
      // Sweeping Horizontal Bar
      const barW = 110 + Math.random() * 80;
      const barH = 18;
      obstacles.push({
        type: "bar",
        x: W + 80,
        y: 80 + Math.random() * (H - 160),
        w: barW,
        h: barH,
        grazed: false,
      });
    }
  }

  function startGame() {
    initAudio();
    mode = "playing";
    score = 0;
    elapsed = 0;
    speed = 340;
    multiplier = 1;
    grazeCount = 0;
    grazeComboTimer = 0;
    chrono = 100;
    isRewinding = false;
    shake = 0;
    spawnTimer = 0.6;
    sectorIndex = 0;

    player.x = Math.min(180, W * 0.22);
    player.y = H / 2;
    player.vy = 0;
    player.trail = [];

    obstacles = [];
    particles = [];
    history = [];

    startScreen.classList.add("hidden");
    gameOverScreen.classList.add("hidden");
    hud.classList.remove("hidden");
    mobileRewindBtn.classList.remove("hidden");
    rewindOverlay.classList.add("hidden");

    playTone(320, 0.22, "triangle", 0.08, 640);
  }

  function endGame() {
    mode = "gameover";
    isRewinding = false;
    rewindOverlay.classList.add("hidden");
    mobileRewindBtn.classList.add("hidden");
    shake = 18;

    const sector = SECTORS[sectorIndex];
    spawnParticles(player.x, player.y, sector.danger, 36, 1.5);
    playTone(180, 0.45, "sawtooth", 0.12, 42);

    const roundedScore = Math.floor(score);
    if (roundedScore > bestScore) {
      bestScore = roundedScore;
      localStorage.setItem(STORAGE_KEY_BEST, String(bestScore));
    }

    lastGhost = { score: roundedScore, yRatio: player.y / H };
    localStorage.setItem(STORAGE_KEY_GHOST, JSON.stringify(lastGhost));

    finalScore.textContent = roundedScore;
    finalBest.textContent = bestScore;
    finalTime.textContent = `${elapsed.toFixed(1)}s`;
    finalGrazes.textContent = grazeCount;
    bestVal.textContent = bestScore;
    startBest.textContent = bestScore;

    setTimeout(() => {
      gameOverScreen.classList.remove("hidden");
    }, 380);
  }

  startBtn.addEventListener("click", startGame);
  restartBtn.addEventListener("click", startGame);

  function saveSnapshot() {
    history.push({
      score,
      elapsed,
      speed,
      multiplier,
      playerY: player.y,
      playerTrail: player.trail.map((p) => ({ x: p.x, y: p.y })),
      obstacles: obstacles.map((o) => ({ ...o })),
    });
    if (history.length > MAX_HISTORY) {
      history.shift();
    }
  }

  function restoreSnapshot() {
    const snap = history.pop();
    if (!snap) return false;
    score = snap.score;
    elapsed = snap.elapsed;
    speed = snap.speed;
    multiplier = snap.multiplier;
    player.y = snap.playerY;
    player.trail = snap.playerTrail;
    obstacles = snap.obstacles;
    return true;
  }

  function checkCollisionAndGraze() {
    const px = player.x;
    const py = player.y;
    const pr = player.r - 2; // slightly forgiving hitbox
    const grazeDist = 30;
    const sector = SECTORS[sectorIndex];

    for (const o of obstacles) {
      if (o.type === "gate") {
        const hitX = px + pr > o.x && px - pr < o.x + o.w;
        const inGap = py - pr > o.gapY && py + pr < o.gapY + o.gapH;
        if (hitX && !inGap) return true;

        if (!o.grazed && px > o.x + o.w) {
          const distTop = Math.abs(py - o.gapY);
          const distBot = Math.abs(py - (o.gapY + o.gapH));
          if (distTop < grazeDist + 14 || distBot < grazeDist + 14) {
            triggerGraze(px, py, sector.accent);
            o.grazed = true;
          }
        }
      } else if (o.type === "mine") {
        const dx = px - o.x;
        const dy = py - o.y;
        const dist = Math.hypot(dx, dy);
        if (dist < pr + o.r) return true;
        if (!o.grazed && dist < pr + o.r + grazeDist) {
          triggerGraze(px, py, sector.accent);
          o.grazed = true;
        }
      } else if (o.type === "bar") {
        const hitX = px + pr > o.x && px - pr < o.x + o.w;
        const hitY = py + pr > o.y && py - pr < o.y + o.h;
        if (hitX && hitY) return true;

        const nearX = px + grazeDist > o.x && px - grazeDist < o.x + o.w;
        const nearY = py + grazeDist > o.y && py - grazeDist < o.y + o.h;
        if (!o.grazed && nearX && nearY) {
          triggerGraze(px, py, sector.accent);
          o.grazed = true;
        }
      }
    }
    return false;
  }

  function triggerGraze(x, y, color) {
    grazeCount++;
    multiplier = Math.min(8, multiplier + 1);
    grazeComboTimer = 4.0;
    chrono = Math.min(100, chrono + 14);
    score += 75 * multiplier;
    spawnParticles(x, y, color, 10, 0.9);
    playTone(540 + multiplier * 60, 0.12, "triangle", 0.07, 920);
  }

  // Main Update Loop
  function update(dt) {
    // Stars background always moves slightly for atmosphere
    const starMult = mode === "playing" ? (isRewinding ? -1.4 : speed / 260) : 0.4;
    for (const s of stars) {
      s.x -= s.speed * 110 * starMult * dt;
      if (s.x < 0) s.x += W;
      if (s.x > W) s.x -= W;
    }

    // Particles update
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }

    if (shake > 0) shake = Math.max(0, shake - dt * 45);
    if (mode !== "playing") return;

    // Handle Time Rewind
    if (keys.rewind && chrono > 1 && history.length > 0) {
      isRewinding = true;
      rewindOverlay.classList.remove("hidden");
      chrono = Math.max(0, chrono - 34 * dt);
      restoreSnapshot();
      if (Math.random() < 0.35) {
        playTone(260 + Math.random() * 140, 0.06, "sine", 0.04, 120);
      }
      updateHUD();
      return;
    } else {
      isRewinding = false;
      rewindOverlay.classList.add("hidden");
    }

    // Normal Forward Progression
    elapsed += dt;
    speed = Math.min(720, 340 + elapsed * 7.5);
    chrono = Math.min(100, chrono + 7.5 * dt);
    score += dt * 45 * multiplier;

    if (grazeComboTimer > 0) {
      grazeComboTimer -= dt;
      if (grazeComboTimer <= 0) multiplier = 1;
    }

    sectorIndex = Math.floor(elapsed / 25) % SECTORS.length;

    // Player movement
    const moveSpeed = 500;
    if (pointerActive) {
      const diff = pointerTargetY - player.y;
      player.y += diff * Math.min(1, dt * 14);
    } else {
      let dir = 0;
      if (keys.up) dir -= 1;
      if (keys.down) dir += 1;
      player.y += dir * moveSpeed * dt;
    }
    player.y = Math.max(player.r + 10, Math.min(H - player.r - 10, player.y));

    player.trail.push({ x: player.x, y: player.y });
    if (player.trail.length > 26) player.trail.shift();
    for (const t of player.trail) {
      t.x -= speed * dt * 0.45;
    }

    // Spawning
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnObstacle();
      spawnTimer = Math.max(0.68, 1.38 - elapsed * 0.012);
    }

    // Move obstacles
    for (let i = obstacles.length - 1; i >= 0; i--) {
      const o = obstacles[i];
      o.x -= speed * dt;
      if (o.type === "mine") {
        o.y = o.baseY + Math.sin(elapsed * o.freq + o.phase) * o.amp;
      }
      if (o.x < -220) obstacles.splice(i, 1);
    }

    // Save snapshot for rewind
    saveSnapshot();

    // Check collision
    if (checkCollisionAndGraze()) {
      endGame();
    }

    updateHUD();
  }

  function updateHUD() {
    const sector = SECTORS[sectorIndex];
    scoreVal.textContent = Math.floor(score);
    multVal.textContent = `x${multiplier}`;
    chronoFill.style.width = `${chrono}%`;
    sectorVal.textContent = sector.name;
    document.documentElement.style.setProperty("--accent", sector.accent);
  }

  // Rendering
  function draw() {
    const sector = SECTORS[sectorIndex];
    ctx.save();

    if (shake > 0) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }

    // Background Gradient
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, sector.bgTop);
    grad.addColorStop(1, sector.bgBot);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Perspective Grid Lines
    ctx.strokeStyle = isRewinding ? "rgba(0, 240, 255, 0.16)" : "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = 1;
    const gridSpacing = 64;
    const offsetX = ((elapsed * speed * 0.35) % gridSpacing);
    for (let x = -offsetX; x < W; x += gridSpacing) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y < H; y += gridSpacing) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // Starfield
    ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
    for (const s of stars) {
      ctx.fillRect(s.x, s.y, s.size, s.size);
    }

    // Faint Ghost Marker of Last Run
    if (mode === "playing" && lastGhost && lastGhost.score > 0) {
      const gy = lastGhost.yRatio * H;
      ctx.save();
      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(W, gy);
      ctx.stroke();
      ctx.restore();
    }

    // Obstacles
    for (const o of obstacles) {
      ctx.save();
      ctx.shadowBlur = 16;
      ctx.shadowColor = sector.danger;
      ctx.fillStyle = sector.danger;

      if (o.type === "gate") {
        ctx.fillRect(o.x, 0, o.w, o.gapY);
        ctx.fillRect(o.x, o.gapY + o.gapH, o.w, H - (o.gapY + o.gapH));
        // Inner hot core
        ctx.fillStyle = "rgba(255,255,255,0.65)";
        ctx.fillRect(o.x + o.w / 2 - 2, 0, 4, o.gapY);
        ctx.fillRect(o.x + o.w / 2 - 2, o.gapY + o.gapH, 4, H - (o.gapY + o.gapH));
      } else if (o.type === "mine") {
        ctx.beginPath();
        ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(o.x, o.y, o.r * 0.52, 0, Math.PI * 2);
        ctx.stroke();
      } else if (o.type === "bar") {
        ctx.fillRect(o.x, o.y, o.w, o.h);
        ctx.fillStyle = "rgba(255,255,255,0.5)";
        ctx.fillRect(o.x + 6, o.y + o.h / 2 - 2, o.w - 12, 4);
      }
      ctx.restore();
    }

    // Player Trail
    if (player.trail.length > 1) {
      ctx.save();
      ctx.lineCap = "round";
      for (let i = 1; i < player.trail.length; i++) {
        const alpha = i / player.trail.length;
        ctx.strokeStyle = isRewinding ? `rgba(255,255,255,${alpha * 0.7})` : `${sector.accent}`;
        ctx.globalAlpha = alpha * 0.65;
        ctx.lineWidth = alpha * 10;
        ctx.beginPath();
        ctx.moveTo(player.trail[i - 1].x, player.trail[i - 1].y);
        ctx.lineTo(player.trail[i].x, player.trail[i].y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Player Ship (Sleek Geometric Chevron)
    if (mode !== "gameover") {
      ctx.save();
      ctx.translate(player.x, player.y);
      ctx.shadowBlur = 22;
      ctx.shadowColor = isRewinding ? "#ffffff" : sector.accent;
      ctx.fillStyle = isRewinding ? "#ffffff" : sector.accent;
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(-14, -12);
      ctx.lineTo(-7, 0);
      ctx.lineTo(-14, 12);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#040710";
      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(-5, -4);
      ctx.lineTo(-5, 4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Particles
    for (const p of particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  // Loop
  let lastTime = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    update(dt);
    draw();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
})();