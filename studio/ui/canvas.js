/**
 * Fisch Studio — Noir Guitar Live White Strings Canvas & SFX Engine
 * Projects 6 steel strings directly onto guitar_bg.jpg using exact CSS
 * `background-size: cover; background-position: right center` geometry so
 * strings stay pixel-locked across every window size and parallax offset.
 */
(function () {
  const canvas = document.getElementById("bgCanvas");
  const ctx = canvas.getContext("2d", { alpha: true });

  // Natural image size and exact string endpoints measured from guitar_bg.jpg
  const IMG_W = 1344;
  const IMG_H = 756;
  const STRING_LINES = [
    { u1: 0.6565, v1: 0.788, u2: 0.9711, v2: -0.02, width: 1.75, alpha: 0.24, freq: 30 },
    { u1: 0.6683, v1: 0.795, u2: 0.9802, v2: -0.02, width: 1.45, alpha: 0.22, freq: 38 },
    { u1: 0.6799, v1: 0.802, u2: 0.9903, v2: -0.02, width: 1.25, alpha: 0.20, freq: 46 },
    { u1: 0.6939, v1: 0.809, u2: 0.9987, v2: -0.02, width: 1.05, alpha: 0.19, freq: 54 },
    { u1: 0.7063, v1: 0.816, u2: 1.0069, v2: -0.02, width: 0.88, alpha: 0.18, freq: 62 },
    { u1: 0.7183, v1: 0.823, u2: 1.0173, v2: -0.02, width: 0.72, alpha: 0.17, freq: 70 },
  ];

  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const state = {
    w: 1020,
    h: 640,
    dpr: 1,
    accent: "#ffffff",
    accent2: "#a1a1aa",
    animMode: reducedMotion ? "static" : "full", // full | minimal | static
    bgEffect: "strings", // strings | rain | particles | wave | none
    parallax: 0.45,
    fishing: false,
    hasCustomWallpaper: false,
    mx: 0.5,
    my: 0.5,
    smx: 0.5,
    smy: 0.5,
    lastMx: -1,
    lastMy: -1,
    time: 0,
    hidden: false,
    strings: [],
    sparks: [],
    ambient: [],
  };

  function seedAmbient() {
    state.ambient = [];
    for (let i = 0; i < 64; i++) {
      state.ambient.push({
        x: Math.random(),
        y: Math.random(),
        spd: 0.25 + Math.random() * 0.75,
        len: 10 + Math.random() * 18,
        r: 0.8 + Math.random() * 1.9,
        alpha: 0.08 + Math.random() * 0.22,
        drift: (Math.random() - 0.5) * 0.04,
      });
    }
  }

  function hexToRgb(hex) {
    const clean = String(hex || "#ffffff").replace("#", "").trim();
    const full = clean.length === 3
      ? clean.split("").map((c) => c + c).join("")
      : clean.padEnd(6, "0").slice(0, 6);
    const n = parseInt(full, 16);
    const safe = Number.isFinite(n) ? n : 0xffffff;
    return { r: (safe >> 16) & 255, g: (safe >> 8) & 255, b: safe & 255 };
  }

  function buildStrings() {
    state.strings = STRING_LINES.map((def, idx) => ({
      idx,
      ...def,
      amp: 0,
      phase: idx * 0.7,
      lastPluck: 0,
    }));
  }

  function resize() {
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    state.w = window.innerWidth;
    state.h = window.innerHeight;
    canvas.width = Math.round(state.w * state.dpr);
    canvas.height = Math.round(state.h * state.dpr);
    canvas.style.width = state.w + "px";
    canvas.style.height = state.h + "px";
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
  }

  // Exact mapping from guitar_bg.jpg (u,v) -> viewport (x,y) matching #wallpaperLayer
  // (#wallpaperLayer has inset: -3%, background-size: cover, background-position: right center, scale(1.04))
  function getTransformMetrics() {
    const px = (state.smx - 0.5) * -14 * state.parallax;
    const py = (state.smy - 0.5) * -9 * state.parallax;
    const elW = state.w * 1.06;
    const elH = state.h * 1.06;
    const imgAspect = IMG_W / IMG_H;
    const elAspect = elW / elH;

    let renderW, renderH;
    if (elAspect > imgAspect) {
      renderW = elW;
      renderH = elW / imgAspect;
    } else {
      renderH = elH;
      renderW = elH * imgAspect;
    }

    // background-position: right center inside #wallpaperLayer
    const offsetX = elW - renderW;
    const offsetY = (elH - renderH) * 0.5;
    // #wallpaperLayer sits at (-0.03*w, -0.03*h) scaled by 1.04 around viewport center
    const scale = 1.04;
    const cx = state.w * 0.5;
    const cy = state.h * 0.5;
    const baseLeft = -state.w * 0.03;
    const baseTop = -state.h * 0.03;

    return {
      px,
      py,
      map(u, v) {
        const lx = baseLeft + offsetX + u * renderW;
        const ly = baseTop + offsetY + v * renderH;
        return {
          x: cx + (lx - cx) * scale + px,
          y: cy + (ly - cy) * scale + py,
        };
      },
    };
  }

  function getStringEndpoints(s, metrics) {
    const p1 = metrics.map(s.u1, s.v1);
    const p2 = metrics.map(s.u2, s.v2);
    return { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y };
  }

  function spawnSparks(x, y, count = 8) {
    if (state.hasCustomWallpaper || state.animMode !== "full") return;
    const col = hexToRgb(state.accent);
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 18 + Math.random() * 68;
      state.sparks.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.4,
        r: 0.8 + Math.random() * 1.2,
        color: `${col.r},${col.g},${col.b}`,
      });
    }
    if (state.sparks.length > 60) state.sparks.splice(0, state.sparks.length - 60);
  }

  function strum(power = 9, staggerMs = 36) {
    if (state.animMode === "static") return;
    const mult = state.animMode === "minimal" ? 0.45 : 1.0;
    const metrics = getTransformMetrics();
    state.strings.forEach((s, i) => {
      setTimeout(() => {
        s.amp = Math.max(s.amp, (power - i * 0.45) * mult);
        s.phase = 0;
        if (i === 2) {
          const ep = getStringEndpoints(s, metrics);
          spawnSparks((ep.x1 + ep.x2) * 0.5, (ep.y1 + ep.y2) * 0.55, 8);
        }
      }, i * staggerMs);
    });
  }

  let lastTs = performance.now();

  function frame(now) {
    requestAnimationFrame(frame);
    if (state.hidden) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    state.time += dt;

    const ease = Math.min(1, dt * 6);
    state.smx += (state.mx - state.smx) * ease;
    state.smy += (state.my - state.smy) * ease;

    const metrics = getTransformMetrics();

    const wp = document.getElementById("wallpaperLayer");
    if (wp) {
      wp.style.transform = `translate3d(${metrics.px.toFixed(2)}px, ${metrics.py.toFixed(2)}px, 0) scale(1.04)`;
    }

    ctx.clearRect(0, 0, state.w, state.h);

    if (state.animMode === "static" || state.bgEffect === "none") return;

    const c = hexToRgb(state.accent);
    const densMult = state.animMode === "minimal" ? 0.5 : 1.0;

    // Extra customizable ambient effects (work over both guitar and custom wallpapers!)
    if (state.bgEffect === "rain") {
      const count = Math.floor(state.ambient.length * densMult);
      ctx.lineWidth = 1;
      for (let i = 0; i < count; i++) {
        const p = state.ambient[i];
        p.y += dt * (0.48 + p.spd * 0.62) * (state.fishing ? 1.35 : 1);
        p.x += dt * 0.055;
        if (p.y > 1.08) { p.y = -0.08; p.x = Math.random(); }
        if (p.x > 1.05) p.x -= 1.1;
        const rx = p.x * state.w;
        const ry = p.y * state.h;
        ctx.strokeStyle = `rgba(${c.r},${c.g},${c.b},${(p.alpha * 0.85).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx + p.len * 0.16, ry + p.len);
        ctx.stroke();
      }
      return;
    }

    if (state.bgEffect === "particles") {
      const count = Math.floor(42 * densMult);
      for (let i = 0; i < count; i++) {
        const p = state.ambient[i];
        p.y -= dt * (0.02 + p.spd * 0.045);
        p.x += dt * (p.drift + Math.sin(state.time * 0.8 + i) * 0.008);
        if (p.y < -0.05) { p.y = 1.05; p.x = Math.random(); }
        if (p.x < -0.05) p.x = 1.05;
        if (p.x > 1.05) p.x = -0.05;
        const a = p.alpha * (0.65 + 0.35 * Math.sin(state.time * 1.6 + i));
        ctx.fillStyle = `rgba(${c.r},${c.g},${c.b},${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x * state.w, p.y * state.h, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    if (state.bgEffect === "wave") {
      const lines = state.animMode === "minimal" ? 2 : 4;
      for (let l = 0; l < lines; l++) {
        ctx.beginPath();
        const baseY = state.h * (0.58 + l * 0.085);
        const amp = (state.fishing ? 18 : 9) + l * 4;
        const spd = 0.85 + l * 0.25;
        for (let x = 0; x <= state.w; x += 18) {
          const y = baseY + Math.sin(x * 0.0055 + state.time * spd + l * 1.3) * amp
            + Math.cos(x * 0.0028 - state.time * 0.6 + l) * (amp * 0.45);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = `rgba(${c.r},${c.g},${c.b},${(0.08 + (lines - l) * 0.045).toFixed(3)})`;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
      return;
    }

    // Default: pixel-locked guitar strings (only on built-in guitar wallpaper)
    if (state.hasCustomWallpaper) return;

    for (const s of state.strings) {
      const { x1, y1, x2, y2 } = getStringEndpoints(s, metrics);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;

      const idleAmp = state.fishing ? 1.45 : (state.animMode === "minimal" ? 0.18 : 0.35);
      const idle = idleAmp * Math.sin(state.time * (1.35 + s.idx * 0.22) + s.idx * 1.1);

      s.phase += dt * s.freq;
      s.amp *= Math.pow(0.11, dt);
      if (s.amp < 0.04) s.amp = 0;

      // Fundamental + subtle 2nd harmonic shimmer on active pluck
      const vib = s.amp * (Math.sin(s.phase) + 0.18 * Math.sin(s.phase * 2.02)) + idle;
      const energy = Math.min(1, s.amp / 10);

      const cx = (x1 + x2) * 0.5 + nx * vib;
      const cy = (y1 + y2) * 0.5 + ny * vib;

      // Soft silver outer halo only when plucked or fishing
      const haloAlpha = energy * 0.30 + (state.fishing ? 0.05 : 0);
      if (haloAlpha > 0.015) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(cx, cy, x2, y2);
        ctx.strokeStyle = `rgba(${c.r},${c.g},${c.b},${haloAlpha})`;
        ctx.lineWidth = s.width + 4.5;
        ctx.stroke();
      }

      // Crisp metallic core string
      const coreAlpha = Math.min(0.95, s.alpha + energy * 0.65 + (state.fishing ? 0.09 : 0));
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(cx, cy, x2, y2);
      ctx.strokeStyle = `rgba(${c.r},${c.g},${c.b},${coreAlpha})`;
      ctx.lineWidth = s.width;
      ctx.stroke();
    }

    // Subtle monochrome resonance sparks
    for (let i = state.sparks.length - 1; i >= 0; i--) {
      const p = state.sparks[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        state.sparks.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.pow(0.22, dt);
      p.vy *= Math.pow(0.22, dt);
      const a = (1 - p.life / p.maxLife) * 0.62;
      ctx.fillStyle = `rgba(${p.color},${a})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Pluck individual string accurately when cursor crosses it
  window.addEventListener("mousemove", (e) => {
    const curX = e.clientX;
    const curY = e.clientY;
    state.mx = curX / Math.max(1, state.w);
    state.my = curY / Math.max(1, state.h);

    if (state.animMode === "full" && !state.hasCustomWallpaper && state.lastMx >= 0) {
      const now = performance.now();
      const speed = Math.min(11, Math.hypot(curX - state.lastMx, curY - state.lastMy) * 0.34);
      if (speed > 1.8) {
        const metrics = getTransformMetrics();
        for (const s of state.strings) {
          if (now - s.lastPluck < 200) continue;
          const { x1, y1, x2, y2 } = getStringEndpoints(s, metrics);
          const denom = y2 - y1;
          if (Math.abs(denom) < 1) continue;
          const t = (curY - y1) / denom;
          if (t < 0 || t > 1) continue;
          const pt = (state.lastMy - y1) / denom;
          const sx = x1 + (x2 - x1) * t;
          const psx = x1 + (x2 - x1) * pt;
          if ((state.lastMx <= psx && curX >= sx) || (state.lastMx >= psx && curX <= sx)) {
            s.amp = Math.max(s.amp, Math.max(4.5, speed));
            s.phase = 0;
            s.lastPluck = now;
            spawnSparks(sx, curY, 3);
          }
        }
      }
    }
    state.lastMx = curX;
    state.lastMy = curY;
  });

  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", () => {
    state.hidden = document.visibilityState !== "visible";
    lastTs = performance.now();
  });

  window.GuitarFX = {
    configure(opts = {}) {
      if (opts.accent) state.accent = opts.accent;
      if (opts.accent2) state.accent2 = opts.accent2;
      if (typeof opts.parallax === "number") state.parallax = opts.parallax;
      if (typeof opts.fishing === "boolean") state.fishing = opts.fishing;
      if (typeof opts.hasCustomWallpaper === "boolean") state.hasCustomWallpaper = opts.hasCustomWallpaper;
      if (opts.animMode) state.animMode = opts.animMode;
      if (opts.bgEffect) state.bgEffect = opts.bgEffect;
    },
    strum,
  };

  // Web Audio API SFX Engine (default: muted electric guitar Em9 natural harmonic)
  let audioCtx = null;
  function getCtx() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  window.FischSFX = {
    play(preset = "guitar-harmonic", volume = 0.7, customUrl = "") {
      if (preset === "mute" || volume <= 0) return;
      if (preset === "custom" && customUrl) {
        try {
          const a = new Audio(customUrl);
          a.volume = Math.max(0, Math.min(1, volume));
          a.play().catch(() => {});
        } catch (e) {}
        return;
      }
      try {
        const ac = getCtx();
        const now = ac.currentTime;
        const master = ac.createGain();
        master.gain.setValueAtTime(volume * 0.40, now);
        master.connect(ac.destination);

        if (preset === "guitar-harmonic") {
          [329.63, 493.88, 659.25, 739.99].forEach((freq, idx) => {
            const t0 = now + idx * 0.032;
            const osc = ac.createOscillator();
            const flt = ac.createBiquadFilter();
            const g = ac.createGain();
            osc.type = "sawtooth";
            osc.frequency.setValueAtTime(freq, t0);
            flt.type = "lowpass";
            flt.frequency.setValueAtTime(3200, t0);
            flt.frequency.exponentialRampToValueAtTime(480, t0 + 0.52);
            g.gain.setValueAtTime(0.001, t0);
            g.gain.linearRampToValueAtTime(0.22, t0 + 0.008);
            g.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.92 - idx * 0.08);
            osc.connect(flt).connect(g).connect(master);
            osc.start(t0);
            osc.stop(t0 + 0.98);
          });
        } else if (preset === "soft-chime") {
          [587.33, 880, 1174.66].forEach((f, idx) => {
            const osc = ac.createOscillator();
            const g = ac.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(f, now + idx * 0.045);
            g.gain.setValueAtTime(0.001, now + idx * 0.045);
            g.gain.linearRampToValueAtTime(0.30, now + idx * 0.045 + 0.015);
            g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.045 + 0.42);
            osc.connect(g).connect(master);
            osc.start(now + idx * 0.045);
            osc.stop(now + idx * 0.045 + 0.45);
          });
        } else if (preset === "crystal-bell") {
          [1046.5, 2093, 3135.96].forEach((f, idx) => {
            const osc = ac.createOscillator();
            const g = ac.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(f, now);
            g.gain.setValueAtTime(0.32 / (idx + 1), now);
            g.gain.exponentialRampToValueAtTime(0.001, now + 0.55 - idx * 0.12);
            osc.connect(g).connect(master);
            osc.start(now);
            osc.stop(now + 0.58);
          });
        } else if (preset === "osu-normal") {
          const osc = ac.createOscillator();
          const g = ac.createGain();
          osc.type = "triangle";
          osc.frequency.setValueAtTime(320, now);
          osc.frequency.exponentialRampToValueAtTime(92, now + 0.09);
          g.gain.setValueAtTime(0.85, now);
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
          osc.connect(g).connect(master);
          osc.start(now);
          osc.stop(now + 0.15);
        } else if (preset === "rare-fanfare") {
          [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, idx) => {
            const t0 = now + idx * 0.055;
            const osc = ac.createOscillator();
            const g = ac.createGain();
            osc.type = "triangle";
            osc.frequency.setValueAtTime(f, t0);
            g.gain.setValueAtTime(0.001, t0);
            g.gain.linearRampToValueAtTime(0.28, t0 + 0.015);
            g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.65);
            osc.connect(g).connect(master);
            osc.start(t0);
            osc.stop(t0 + 0.68);
          });
        } else if (preset === "goal-chord") {
          [392.0, 493.88, 587.33, 783.99].forEach((f) => {
            const osc = ac.createOscillator();
            const g = ac.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(f, now);
            g.gain.setValueAtTime(0.001, now);
            g.gain.linearRampToValueAtTime(0.22, now + 0.04);
            g.gain.exponentialRampToValueAtTime(0.001, now + 1.05);
            osc.connect(g).connect(master);
            osc.start(now);
            osc.stop(now + 1.1);
          });
        }
      } catch (e) {}
    },
  };

  buildStrings();
  seedAmbient();
  resize();
  requestAnimationFrame(frame);
})();
