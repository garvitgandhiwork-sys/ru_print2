"use client";

import { useEffect, useRef } from "react";

/* ─── Winter scene ──────────────────────────────────────────────────
   <WinterSky />   static backdrop (CSS gradient + one inline SVG)
   <SnowCap />     snow that piles up on the top edge of its parent card
   <SnowScene />   falling flakes, the ground drift, and rolling snowballs

   Snowballs fall by themselves at random. Tapping a card's snow, or any empty
   part of the page, rolls one too.

   Each cap has its own small canvas inside the card, so it scrolls with the
   card natively instead of chasing it from JS. Caps repaint only when their
   snow changes. The full-screen canvas never takes pointer events. */

const COL = 4; // px per snow column
const CAP_ABOVE = 16; // room for snow above the card edge
const CAP_BELOW = 16; // room to follow the card's rounded corners
const CAP_MAX = 12;
const CARD_RADIUS = 16;
const GROUND_MAX = 40;
const MAX_BALLS = 8;
const MAX_BALL_RADIUS = 24;
const GRAVITY = 1500;

type Cap = {
  canvas: HTMLCanvasElement;
  width: number;
  heights: Float32Array;
  dirty: boolean;
  left: number;
  top: number;
};

type Flake = {
  x: number;
  y: number;
  r: number;
  vy: number;
  phase: number;
  cap: Cap | null; // the card it will settle on; null = the ground
};

type Ball = {
  x: number; // relative to the cap while on one, otherwise viewport
  y: number;
  r: number;
  vx: number;
  vy: number;
  angle: number;
  travelled: number;
  cap: Cap | null;
};

type Puff = { x: number; y: number; vx: number; vy: number; r: number; life: number };

const caps = new Set<Cap>();
let rollFromCap: ((cap: Cap, clientX: number) => void) | null = null;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const pixelRatio = () => Math.min(window.devicePixelRatio || 1, 2);

/** Tallest snow a card can hold at x: tapers to nothing at the corners. */
const capLimit = (x: number, width: number) =>
  CAP_MAX * clamp((Math.min(x, width - x) - 3) / 22, 0, 1);

/** How far the rounded card edge sits below its top at x. */
const cornerDrop = (x: number, width: number) => {
  const d = Math.min(x, width - x);
  if (d >= CARD_RADIUS) return 0;
  const k = CARD_RADIUS - Math.max(d, 0);
  return CARD_RADIUS - Math.sqrt(CARD_RADIUS * CARD_RADIUS - k * k);
};

/** Drop `amount` of snow around x as a soft bump. */
function deposit(
  heights: Float32Array,
  x: number,
  amount: number,
  spread: number,
  limit: (x: number) => number,
) {
  const centre = Math.round(x / COL);
  for (let i = -spread; i <= spread; i++) {
    const c = centre + i;
    if (c < 0 || c >= heights.length) continue;
    const bump = (amount * (1 + Math.cos((Math.PI * i) / (spread + 1)))) / (2 * (spread + 1));
    heights[c] = Math.max(heights[c], Math.min(heights[c] + bump, limit(c * COL)));
  }
}

/** Scoop up snow under a ball, leaving a thin track. Returns what was taken. */
function scoop(heights: Float32Array, x: number, radius: number, leave: number) {
  let taken = 0;
  const from = Math.max(0, Math.floor((x - radius) / COL));
  const to = Math.min(heights.length - 1, Math.ceil((x + radius) / COL));
  for (let c = from; c <= to; c++) {
    const extra = heights[c] - leave;
    if (extra <= 0) continue;
    const bite = extra * 0.35;
    heights[c] -= bite;
    taken += bite * COL;
  }
  return taken;
}

/** Let steep edges slump so piles stay rounded. */
function settle(heights: Float32Array) {
  for (let c = 1; c < heights.length; c++) {
    const diff = heights[c] - heights[c - 1];
    if (Math.abs(diff) > 1.5) {
      const move = diff * 0.12;
      heights[c] -= move;
      heights[c - 1] += move;
    }
  }
}

function resizeCap(cap: Cap) {
  const width = cap.canvas.clientWidth;
  if (!width || width === cap.width) return;
  const dpr = pixelRatio();
  cap.canvas.width = Math.round(width * dpr);
  cap.canvas.height = Math.round((CAP_ABOVE + CAP_BELOW) * dpr);
  cap.width = width;
  cap.heights = new Float32Array(Math.ceil(width / COL) + 1);
  const seed = Math.random() * 10;
  for (let c = 0; c < cap.heights.length; c++) {
    const wave = 3.5 + Math.sin(c * 0.13 + seed) * 1.3 + Math.sin(c * 0.31 + seed) * 0.7;
    cap.heights[c] = Math.min(wave, capLimit(c * COL, width));
  }
  paintCap(cap);
}

function paintCap(cap: Cap) {
  cap.dirty = false;
  const ctx = cap.canvas.getContext("2d");
  if (!ctx || !cap.width) return;
  const { width, heights } = cap;
  const last = heights.length - 1;
  const dpr = pixelRatio();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, CAP_ABOVE + CAP_BELOW);

  ctx.beginPath();
  for (let c = 0; c <= last; c++) {
    const x = Math.min(c * COL, width);
    ctx.lineTo(x, CAP_ABOVE + cornerDrop(x, width) - heights[c]);
  }
  // wavy underside, so the snow hangs slightly over the card edge
  for (let c = last; c >= 0; c--) {
    const x = Math.min(c * COL, width);
    const lip = Math.min(heights[c] * 0.45, 3) * (0.8 + 0.4 * Math.sin(c * 0.55));
    ctx.lineTo(x, CAP_ABOVE + cornerDrop(x, width) + lip);
  }
  ctx.closePath();
  const fill = ctx.createLinearGradient(0, CAP_ABOVE - CAP_MAX, 0, CAP_ABOVE + 5);
  fill.addColorStop(0, "#ffffff");
  fill.addColorStop(0.6, "#f3f9ff");
  fill.addColorStop(1, "#b9d5ee");
  ctx.fillStyle = fill;
  ctx.fill();
}

export function SnowCap() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const capRef = useRef<Cap | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cap: Cap = {
      canvas,
      width: 0,
      heights: new Float32Array(0),
      dirty: false,
      left: 0,
      top: -9999,
    };
    capRef.current = cap;
    caps.add(cap);
    resizeCap(cap);
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => resizeCap(cap));
    observer?.observe(canvas);
    return () => {
      observer?.disconnect();
      caps.delete(cap);
    };
  }, []);

  return (
    <>
      <canvas ref={canvasRef} className="snow-cap" aria-hidden="true" />
      {/* Sits in the gap above the card, so opening a meal still works as before */}
      <div
        className="snow-cap-hit"
        aria-hidden="true"
        onClick={(e) => {
          e.stopPropagation();
          if (capRef.current) rollFromCap?.(capRef.current, e.clientX);
        }}
      />
    </>
  );
}

export function SnowScene() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let W = 0;
    let H = 0;
    let ground = new Float32Array(0);
    let flakes: Flake[] = [];
    let balls: Ball[] = [];
    let puffs: Puff[] = [];
    let quality = 1; // drops on phones that can't keep up
    let raf = 0;
    let last = 0;
    let tick = 0;
    let slowFrames = 0;
    let nextBall = 1.5; // seconds until a snowball falls by itself

    const groundAt = (x: number) => ground[clamp(Math.round(x / COL), 0, ground.length - 1)] || 0;
    const groundLimit = () => GROUND_MAX;

    const measureCaps = () => {
      caps.forEach((cap) => {
        const rect = cap.canvas.getBoundingClientRect();
        cap.left = rect.left;
        cap.top = rect.top + CAP_ABOVE;
      });
    };

    const resetFlake = (f: Flake, anywhere: boolean) => {
      f.r = 1 + Math.random() * 1.9;
      f.vy = 32 + f.r * 20 + Math.random() * 18;
      f.phase = Math.random() * Math.PI * 2;
      f.x = Math.random() * W;
      f.y = anywhere ? Math.random() * H : -6;
      f.cap = null;
      // Half the flakes are bound for a visible card, the rest for the ground
      if (!anywhere && Math.random() < 0.5) {
        const visible = Array.from(caps).filter((c) => c.top > 0 && c.top < H);
        const cap = visible[Math.floor(Math.random() * visible.length)];
        if (cap) {
          f.cap = cap;
          f.x = cap.left + Math.random() * cap.width;
        }
      }
    };

    const fitFlakes = () => {
      const count = Math.round(clamp((W * H) / 6500, 30, 110) * quality);
      while (flakes.length < count) {
        const f = { x: 0, y: 0, r: 1, vy: 0, phase: 0, cap: null } as Flake;
        resetFlake(f, true);
        flakes.push(f);
      }
      flakes.length = count;
    };

    const resize = () => {
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (!width || !height) return;
      if (width !== W) {
        ground = new Float32Array(Math.ceil(width / COL) + 1);
        for (let c = 0; c < ground.length; c++) {
          ground[c] = 13 + Math.sin(c * 0.06) * 5 + Math.sin(c * 0.17 + 2) * 2;
        }
      }
      W = width;
      H = height;
      const dpr = Math.min(pixelRatio(), 1.5);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fitFlakes();
      draw();
    };

    const burst = (x: number, y: number, r: number) => {
      const n = Math.round(6 + r * 0.6);
      for (let i = 0; i < n && puffs.length < 80; i++) {
        const a = Math.PI + Math.random() * Math.PI;
        const speed = 50 + Math.random() * 130;
        puffs.push({
          x,
          y,
          vx: Math.cos(a) * speed,
          vy: Math.sin(a) * speed,
          r: 1 + Math.random() * 2.5,
          life: 1,
        });
      }
    };

    const addBall = (ball: Ball) => {
      if (reducedMotion.matches) return;
      if (balls.length >= MAX_BALLS) balls.shift();
      balls.push(ball);
      start();
    };

    rollFromCap = (cap, clientX) => {
      measureCaps();
      const x = clamp(clientX - cap.left, 14, cap.width - 14);
      const dir = x < cap.width / 2 ? 1 : -1; // the long way, to gather more snow
      addBall({ x, y: 0, r: 5, vx: dir * 60, vy: 0, angle: 0, travelled: 0, cap });
    };

    /** A snowball nobody asked for: off a random card, or out of the sky. */
    const dropRandomBall = () => {
      const dir = Math.random() < 0.5 ? 1 : -1;
      const visible = Array.from(caps).filter((c) => c.width && c.top > 0 && c.top < H);
      if (visible.length && Math.random() < 0.5) {
        const cap = visible[Math.floor(Math.random() * visible.length)];
        const x = cap.width * (0.15 + Math.random() * 0.7);
        addBall({ x, y: 0, r: 4 + Math.random() * 3, vx: dir * 50, vy: 0, angle: 0, travelled: 0, cap });
      } else {
        const r = 6 + Math.random() * 9;
        const x = r + Math.random() * (W - r * 2);
        addBall({
          x, y: -r * 2, r, vx: dir * (20 + Math.random() * 70), vy: 0, angle: 0, travelled: 0, cap: null,
        });
      }
    };

    const onClick = (e: MouseEvent) => {
      const target = e.target as Element | null;
      // Real controls, cards and dialogs keep their taps to themselves
      if (!target?.closest || target.closest("button, a, input, textarea, .retro-card, .fixed, .cursor-pointer")) return;
      const dir = e.clientX < W / 2 ? 1 : -1;
      addBall({
        x: e.clientX, y: e.clientY, r: 8, vx: dir * 70, vy: 0, angle: 0, travelled: 0, cap: null,
      });
    };

    const grow = (ball: Ball, taken: number) => {
      ball.r = Math.min(MAX_BALL_RADIUS, Math.sqrt(ball.r * ball.r + taken * 0.5));
    };

    const stepBall = (b: Ball, dt: number): boolean => {
      if (b.cap) {
        const cap = b.cap;
        if (!caps.has(cap)) return false;
        b.vx += Math.sign(b.vx) * 230 * dt;
        b.x += b.vx * dt;
        b.angle += (b.vx * dt) / b.r;
        grow(b, scoop(cap.heights, b.x, b.r * 0.7, 0.6));
        cap.dirty = true;
        if (b.x < 0 || b.x > cap.width) {
          // over the edge: continue in viewport coordinates
          b.y = cap.top + cornerDrop(b.x, cap.width) - b.r;
          b.x += cap.left;
          b.vx *= 0.35;
          b.cap = null;
        }
        return true;
      }

      b.vy += GRAVITY * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += (b.vx * dt) / b.r;
      const floor = H - groundAt(b.x) - b.r * 0.8;
      if (b.y >= floor) {
        if (b.vy > 260) {
          burst(b.x, floor + b.r, b.r * 0.6);
          b.vy *= -0.22;
        } else {
          b.vy = 0;
        }
        b.y = floor;
        b.vx += Math.sign(b.vx || 1) * 150 * dt;
        b.travelled += Math.abs(b.vx) * dt;
        grow(b, scoop(ground, b.x, b.r * 0.8, 4));
      }

      const hitWall = (b.x < b.r && b.vx < 0) || (b.x > W - b.r && b.vx > 0);
      if (hitWall && b.y < floor - 1) {
        b.vx *= -0.5; // still in the air: nudge back on screen
        b.x = clamp(b.x, b.r, W - b.r);
      } else if (hitWall || b.travelled > 900) {
        // crumble, and give the snow back to the drift
        burst(b.x, b.y, b.r);
        deposit(ground, clamp(b.x, 0, W), (b.r * b.r * 2) / COL, Math.round(b.r / 2) + 4, groundLimit);
        return false;
      }
      return true;
    };

    const step = (dt: number, time: number) => {
      if (tick % 6 === 0) measureCaps();
      for (const f of flakes) {
        f.y += f.vy * dt;
        f.x += Math.sin(time * 0.0009 + f.phase) * 12 * dt;
        const cap = f.cap;
        if (cap && caps.has(cap)) {
          const x = f.x - cap.left;
          if (x < 0 || x > cap.width) {
            f.cap = null;
          } else {
            const surface = cap.top - (cap.heights[Math.round(x / COL)] || 0);
            if (f.y >= surface) {
              // scrolled past rather than landed: no snow, just recycle
              if (f.y - surface < 24) {
                deposit(cap.heights, x, f.r * 6, 5, (at) => capLimit(at, cap.width));
                cap.dirty = true;
              }
              resetFlake(f, false);
              continue;
            }
          }
        }
        if (f.y >= H - groundAt(f.x)) {
          deposit(ground, f.x, f.r * 6, 7, groundLimit);
          resetFlake(f, false);
        }
      }

      nextBall -= dt;
      if (nextBall <= 0) {
        nextBall = 1.5 + Math.random() * 4;
        if (balls.length < 4) dropRandomBall();
      }
      balls = balls.filter((b) => stepBall(b, dt));
      for (const p of puffs) {
        p.vy += 480 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt * 1.7;
      }
      puffs = puffs.filter((p) => p.life > 0);

      if (tick % 4 === 0) {
        settle(ground);
        caps.forEach((cap) => {
          if (!cap.dirty) return;
          settle(cap.heights);
          paintCap(cap);
        });
      }
      tick++;
    };

    const drawBall = (b: Ball) => {
      let { x, y } = b;
      if (b.cap) {
        // read live, so the ball stays on its card during a scroll
        const rect = b.cap.canvas.getBoundingClientRect();
        x += rect.left;
        y = rect.top + CAP_ABOVE + cornerDrop(b.x, b.cap.width) - b.r;
      }
      ctx.save();
      ctx.translate(x, y);
      const shade = ctx.createRadialGradient(-b.r * 0.35, -b.r * 0.4, b.r * 0.1, 0, 0, b.r);
      shade.addColorStop(0, "#ffffff");
      shade.addColorStop(0.6, "#e6f2fc");
      shade.addColorStop(1, "#9fc3e2");
      ctx.fillStyle = shade;
      ctx.beginPath();
      ctx.arc(0, 0, b.r, 0, Math.PI * 2);
      ctx.fill();
      // dents that turn with the ball make the roll readable
      ctx.rotate(b.angle);
      ctx.fillStyle = "rgba(112, 160, 204, 0.42)";
      ctx.beginPath();
      for (let i = 0; i < 3; i++) {
        const a = i * 2.2;
        const d = b.r * 0.52;
        const size = b.r * (0.2 - i * 0.03);
        ctx.moveTo(Math.cos(a) * d + size, Math.sin(a) * d);
        ctx.arc(Math.cos(a) * d, Math.sin(a) * d, size, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.restore();
    };

    function draw() {
      if (!ctx) return;
      ctx.clearRect(0, 0, W, H);

      // every flake in one path = one fill call
      ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
      ctx.beginPath();
      for (const f of flakes) {
        ctx.moveTo(f.x + f.r, f.y);
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      }
      ctx.fill();

      const fill = ctx.createLinearGradient(0, H - GROUND_MAX, 0, H);
      fill.addColorStop(0, "#ffffff");
      fill.addColorStop(1, "#cfe3f5");
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let c = 0; c < ground.length; c++) ctx.lineTo(c * COL, H - ground[c]);
      ctx.lineTo(W, H);
      ctx.fill();

      for (const b of balls) drawBall(b);
      ctx.fillStyle = "#ffffff";
      for (const p of puffs) {
        ctx.globalAlpha = p.life;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    const frame = (time: number) => {
      raf = requestAnimationFrame(frame);
      // Gentle snowfall needs only ~30fps; snowballs get the full rate
      const busy = balls.length > 0 || puffs.length > 0;
      const elapsed = time - last;
      if (!busy && elapsed < 30) return;
      last = time;

      // Can't hold ~22fps for a while? Use fewer flakes.
      slowFrames = elapsed > 45 && elapsed < 500 ? slowFrames + 1 : Math.max(0, slowFrames - 0.5);
      if (slowFrames > 25 && quality > 0.4) {
        quality -= 0.3;
        slowFrames = 0;
        fitFlakes();
      }
      step(Math.min(elapsed, 50) / 1000, time);
      draw();
    };

    function start() {
      if (raf || document.hidden || reducedMotion.matches) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const onVisibility = () => (document.hidden ? stop() : start());
    const onMotionChange = () => {
      if (reducedMotion.matches) {
        stop();
        flakes.length = 0;
        balls = [];
        puffs = [];
        draw();
      } else {
        fitFlakes();
        start();
      }
    };

    resize();
    measureCaps();
    onMotionChange();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVisibility);
    document.addEventListener("click", onClick);
    reducedMotion.addEventListener?.("change", onMotionChange);
    return () => {
      stop();
      rollFromCap = null;
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
      document.removeEventListener("click", onClick);
      reducedMotion.removeEventListener?.("change", onMotionChange);
    };
  }, []);

  return <canvas ref={canvasRef} className="snow-scene" aria-hidden="true" />;
}

/* Pine = three stacked triangles, drawn from its base. Wound the same way as
   the hills so the overlap fills instead of cutting a hole. */
const pine = (x: number, y: number, s: number) =>
  `M${x - 13 * s} ${y}l${8 * s} ${-15 * s}h${-4 * s}l${6 * s} ${-13 * s}h${-3 * s}l${6 * s} ${-14 * s}l${6 * s} ${14 * s}h${-3 * s}l${6 * s} ${13 * s}h${-4 * s}l${8 * s} ${15 * s}z`;

const FAR_PINES = [
  [24, 90, 0.7], [62, 85, 0.9], [118, 86, 0.6], [190, 101, 0.8], [236, 110, 0.6], [290, 116, 0.9], [352, 109, 0.7], [384, 100, 0.9],
].map(([x, y, s]) => pine(x, y, s)).join("");
const NEAR_PINES = [
  [70, 153, 1.4], [102, 155, 1], [132, 156, 1.2], [276, 151, 1.1], [312, 150, 1.5], [346, 147, 1.1],
].map(([x, y, s]) => pine(x, y, s)).join("");

export function WinterSky() {
  return (
    <div className="winter-sky" aria-hidden="true">
      <div className="winter-moon" />
      {/* The landscape repeats sideways, so any screen width is filled */}
      <svg viewBox="0 0 400 200">
        <defs>
          <g id="winter-hills">
            <path className="winter-far" d={`M0 90Q90 65 200 98T400 90V200H0Z${FAR_PINES}`} />
            <path className="winter-near" d={`M0 140Q100 158 200 152T400 140V200H0Z${NEAR_PINES}`} />
          </g>
        </defs>
        {[-800, -400, 0, 400, 800].map((x) => (
          <use key={x} href="#winter-hills" x={x} />
        ))}
      </svg>
    </div>
  );
}
