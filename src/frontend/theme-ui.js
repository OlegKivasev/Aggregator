const THEME_ENDPOINT = "/api/ui-preferences/theme";
const STORAGE_KEY = "aggregator-site-theme-v1";
const CHANNEL_NAME = "aggregator-site-theme-v1";
const VISIBILITY_RECHECK_MS = 60_000;
const SVG_NS = "http://www.w3.org/2000/svg";

const DEFAULT_STATE = Object.freeze({
  theme: "default",
  snow: true,
  garland: true,
  garlandBlinkIntensity: 70,
  garlandBlinkSpeed: 1.25,
  snowSpeed: 1,
  updatedAt: null,
});

function clampNumber(value, min, max, fallback) {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num * 100) / 100));
}

function formatMultiplier(value) {
  const fixed = Number.isInteger(value) ? value.toFixed(1) : String(value);
  return `${fixed.replace(".", ",")}×`;
}

function formatIntensity(value) {
  if (value <= 0) return "Без моргания";
  return `${Math.round(value)}%`;
}

const BULB_PALETTE = [
  { id: "gold", fill: "#ffca4f", core: "#fff3c4", glow: "#ffbf36" },
  { id: "berry", fill: "#e24b40", core: "#ffb8b1", glow: "#e6483d" },
  { id: "ice", fill: "#6bc1fa", core: "#d8f1ff", glow: "#5eb9f7" },
  { id: "pine", fill: "#2eaa7c", core: "#b8f2dc", glow: "#2aa376" },
  { id: "champagne", fill: "#ffe494", core: "#fff9e0", glow: "#ffd66b" },
];

function normalizeState(raw) {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_STATE };
  return {
    theme: raw.theme === "new-year" ? "new-year" : "default",
    snow: typeof raw.snow === "boolean" ? raw.snow : true,
    garland: typeof raw.garland === "boolean" ? raw.garland : true,
    garlandBlinkIntensity: Math.round(clampNumber(raw.garlandBlinkIntensity, 0, 100, DEFAULT_STATE.garlandBlinkIntensity)),
    garlandBlinkSpeed: clampNumber(raw.garlandBlinkSpeed, 0.25, 3, DEFAULT_STATE.garlandBlinkSpeed),
    snowSpeed: clampNumber(raw.snowSpeed, 0.25, 3, DEFAULT_STATE.snowSpeed),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
  };
}

function readCachedState() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return normalizeState(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeCachedState(state) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore private mode / quota errors.
  }
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, String(value));
  }
  return el;
}

function buildGarlandSvg(viewportWidth) {
  const width = Math.max(320, Math.round(viewportWidth || window.innerWidth || 1280));
  const compact = width <= 640;
  const height = compact ? 40 : 54;
  const targetSpan = compact ? 156 : 228;
  const arcs = Math.max(compact ? 2 : 4, Math.round(width / targetSpan));
  const span = width / arcs;
  const anchorY = 2;
  const baseSag = compact ? 13 : 19;
  const bulbScale = compact ? 0.78 : 1;
  const tPositions = compact ? [0.22, 0.5, 0.78] : [0.16, 0.39, 0.61, 0.84];

  const svg = svgEl("svg", {
    class: "ny-garland__svg",
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: "none",
    "aria-hidden": "true",
    focusable: "false",
  });

  // Soft radial glow gradients for bulbs (zero CSS blur filter cost).
  const defs = svgEl("defs");
  for (const tone of BULB_PALETTE) {
    const grad = svgEl("radialGradient", {
      id: `ny-glow-${tone.id}`,
      cx: "50%",
      cy: "50%",
      r: "50%",
    });
    grad.append(
      svgEl("stop", { offset: "0%", "stop-color": tone.glow, "stop-opacity": "0.52" }),
      svgEl("stop", { offset: "45%", "stop-color": tone.glow, "stop-opacity": "0.18" }),
      svgEl("stop", { offset: "100%", "stop-color": tone.glow, "stop-opacity": "0" }),
    );
    defs.append(grad);
  }
  svg.append(defs);

  const wireParts = [];
  const sprigsGroup = svgEl("g", { class: "ny-garland__sprigs" });
  const bulbsGroup = svgEl("g", { class: "ny-garland__bulbs" });

  let bulbIndex = 0;

  for (let i = 0; i < arcs; i += 1) {
    const x0 = i * span;
    const x1 = (i + 1) * span;
    const xm = (x0 + x1) / 2;
    const sag = baseSag + (i % 2 === 0 ? 0 : compact ? 2 : 3);
    const cy = anchorY + 2 * sag;

    wireParts.push(i === 0 ? `M ${x0.toFixed(1)} ${anchorY}` : "");
    wireParts.push(`Q ${xm.toFixed(1)} ${cy.toFixed(1)} ${x1.toFixed(1)} ${anchorY}`);

    // Subtle evergreen pine needle sprig at interior anchor knots.
    if (i > 0) {
      const sprig = svgEl("g", {
        transform: `translate(${x0.toFixed(1)}, ${anchorY})`,
        stroke: "#1d5243",
        "stroke-width": compact ? "1.1" : "1.35",
        "stroke-linecap": "round",
      });
      const len = compact ? 7.5 : 10.5;
      sprig.append(
        svgEl("line", { x1: 0, y1: 0, x2: -len * 0.9, y2: len * 0.42 }),
        svgEl("line", { x1: 0, y1: 0, x2: -len * 0.45, y2: len * 0.85 }),
        svgEl("line", { x1: 0, y1: 0, x2: len * 0.45, y2: len * 0.85 }),
        svgEl("line", { x1: 0, y1: 0, x2: len * 0.9, y2: len * 0.42 }),
      );
      if (i % 2 === 1) {
        sprig.append(svgEl("circle", { cx: 0, cy: compact ? 3.2 : 4.2, r: compact ? 1.5 : 1.9, fill: "#c93830", stroke: "none" }));
      }
      sprigsGroup.append(sprig);
    }

    for (const t of tPositions) {
      const omt = 1 - t;
      const bx = omt * omt * x0 + 2 * omt * t * xm + t * t * x1;
      const by = omt * omt * anchorY + 2 * omt * t * cy + t * t * anchorY;

      // Slight natural pendulum tilt along the catenary slope.
      const dx = 2 * omt * (xm - x0) + 2 * t * (x1 - xm);
      const dy = 2 * omt * (cy - anchorY) + 2 * t * (anchorY - cy);
      const slopeDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      const tilt = Math.max(-14, Math.min(14, slopeDeg * 0.38));

      const tone = BULB_PALETTE[bulbIndex % BULB_PALETTE.length];
      const phaseClass = `ny-bulb--p${bulbIndex % 5}`;
      bulbIndex += 1;

      const group = svgEl("g", {
        class: `ny-bulb ${phaseClass}`,
        transform: `translate(${bx.toFixed(1)}, ${by.toFixed(1)}) rotate(${tilt.toFixed(1)}) scale(${bulbScale})`,
      });

      // Soft warm ambient halo behind the glass bulb.
      group.append(svgEl("circle", {
        class: "ny-bulb__halo",
        cx: 0,
        cy: 9.2,
        r: 14,
        fill: `url(#ny-glow-${tone.id})`,
      }));

      // Tiny cord stem + socket cap + subtle brass ring.
      group.append(
        svgEl("line", { x1: 0, y1: -0.5, x2: 0, y2: 1.8, stroke: "#1f3a34", "stroke-width": 1.3 }),
        svgEl("rect", { x: -2.2, y: 1.4, width: 4.4, height: 2.7, rx: 0.9, fill: "#233632" }),
        svgEl("rect", { x: -1.9, y: 3.6, width: 3.8, height: 0.9, rx: 0.3, fill: "#b09052" }),
      );

      // Sculpted teardrop glass bulb + inner filament core + glass highlight.
      const glass = svgEl("g", { class: "ny-bulb__glass" });
      glass.append(
        svgEl("path", {
          d: "M -2.1 4.4 C -4.3 6.8 -4.4 11.1 0 13.7 C 4.4 11.1 4.3 6.8 2.1 4.4 Z",
          fill: tone.fill,
        }),
        svgEl("ellipse", {
          class: "ny-bulb__core",
          cx: 0,
          cy: 9.1,
          rx: 1.9,
          ry: 2.6,
          fill: tone.core,
        }),
        svgEl("ellipse", {
          cx: -1.35,
          cy: 8.1,
          rx: 0.72,
          ry: 1.75,
          transform: "rotate(-12 -1.35 8.1)",
          fill: "rgba(255,255,255,0.72)",
        }),
      );
      group.append(glass);
      bulbsGroup.append(group);
    }
  }

  const wire = svgEl("path", {
    d: wireParts.filter(Boolean).join(" "),
    fill: "none",
    stroke: "#1f3a34",
    "stroke-width": compact ? "1.6" : "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  });

  svg.append(wire, sprigsGroup, bulbsGroup);
  return svg;
}

class SnowController {
  constructor() {
    this.canvas = null;
    this.ctx = null;
    this.flakes = [];
    this.width = 0;
    this.height = 0;
    this.rafId = 0;
    this.lastTime = 0;
    this.elapsed = 0;
    this.speedMultiplier = 1;
    this.active = false;
    this.reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)") ?? null;
    this.tick = this.tick.bind(this);
  }

  setSpeed(multiplier) {
    this.speedMultiplier = clampNumber(multiplier, 0.25, 3, 1);
  }

  isMotionReduced() {
    return Boolean(this.reducedMotion?.matches);
  }

  enable() {
    if (this.active) {
      this.syncPlayback();
      return;
    }
    this.active = true;
    const canvas = document.createElement("canvas");
    canvas.className = "ny-snow-canvas";
    canvas.id = "ny-snow-canvas";
    canvas.setAttribute("aria-hidden", "true");
    document.body.prepend(canvas);
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.resize(true);
    this.syncPlayback();
  }

  disable() {
    this.active = false;
    this.stopLoop();
    if (this.canvas) {
      this.canvas.remove();
      this.canvas = null;
      this.ctx = null;
    }
    this.flakes = [];
  }

  resize(reseed = false) {
    if (!this.canvas || !this.ctx) return;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = width;
    this.height = height;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const targetCount = Math.min(74, Math.max(30, Math.round((width * height) / 20_000)));
    if (reseed || !this.flakes.length) {
      this.flakes = Array.from({ length: targetCount }, () => this.createFlake(true));
    } else if (this.flakes.length < targetCount) {
      while (this.flakes.length < targetCount) {
        this.flakes.push(this.createFlake(true));
      }
    } else if (this.flakes.length > targetCount) {
      this.flakes.length = targetCount;
    }

    if (this.isMotionReduced()) {
      this.ctx.clearRect(0, 0, this.width, this.height);
    }
  }

  createFlake(randomY) {
    const depthRoll = Math.random();
    const layer = depthRoll < 0.44 ? 0 : depthRoll < 0.82 ? 1 : 2;
    const r = layer === 0
      ? 1.45 + Math.random() * 0.9
      : layer === 1
        ? 2.35 + Math.random() * 1.15
        : 3.4 + Math.random() * 1.25;
    const vy = layer === 0
      ? 16 + Math.random() * 10
      : layer === 1
        ? 25 + Math.random() * 13
        : 34 + Math.random() * 15;
    return {
      x: Math.random() * this.width,
      y: randomY ? Math.random() * this.height : -10 - Math.random() * 24,
      r,
      vy,
      drift: (Math.random() - 0.5) * (layer === 0 ? 5 : 10),
      swayAmp: 7 + Math.random() * (layer === 2 ? 17 : 12),
      swayFreq: 0.45 + Math.random() * 0.55,
      phase: Math.random() * Math.PI * 2,
      alpha: layer === 0 ? 0.62 + Math.random() * 0.2 : layer === 1 ? 0.76 + Math.random() * 0.18 : 0.82 + Math.random() * 0.16,
      crystal: layer === 2 && Math.random() < 0.65,
    };
  }

  syncPlayback() {
    if (!this.active) {
      this.stopLoop();
      return;
    }
    if (document.hidden || this.isMotionReduced()) {
      this.stopLoop();
      if (this.isMotionReduced() && this.ctx) {
        this.ctx.clearRect(0, 0, this.width, this.height);
      }
      return;
    }
    if (!this.rafId) {
      this.lastTime = performance.now();
      this.rafId = window.requestAnimationFrame(this.tick);
    }
  }

  stopLoop() {
    if (this.rafId) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  tick(now) {
    if (!this.active || document.hidden || this.isMotionReduced()) {
      this.rafId = 0;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    const speed = this.speedMultiplier;
    const swayScale = Math.pow(speed, 0.6);
    this.elapsed += dt * swayScale;

    const breeze = Math.sin(this.elapsed * 0.32) * 8 * swayScale;
    const width = this.width;
    const height = this.height;

    for (const flake of this.flakes) {
      flake.y += flake.vy * speed * dt;
      flake.x += (flake.drift * swayScale + breeze + Math.sin(this.elapsed * flake.swayFreq + flake.phase) * flake.swayAmp * swayScale) * dt;
      if (flake.y > height + 12) {
        flake.y = -10;
        flake.x = Math.random() * width;
      }
      if (flake.x < -14) flake.x = width + 12;
      else if (flake.x > width + 14) flake.x = -12;
    }

    this.drawFrame();
    this.rafId = window.requestAnimationFrame(this.tick);
  }

  drawFrame() {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, this.width, this.height);

    for (const flake of this.flakes) {
      ctx.beginPath();
      ctx.arc(flake.x, flake.y, flake.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${flake.alpha.toFixed(2)})`;
      ctx.fill();
      ctx.lineWidth = 0.85;
      ctx.strokeStyle = `rgba(116, 162, 206, ${(flake.alpha * 0.5).toFixed(2)})`;
      ctx.stroke();

      if (flake.crystal) {
        const arm = flake.r * 1.45;
        ctx.beginPath();
        for (let k = 0; k < 3; k += 1) {
          const angle = (k * Math.PI) / 3 + this.elapsed * 0.25 + flake.phase;
          const dx = Math.cos(angle) * arm;
          const dy = Math.sin(angle) * arm;
          ctx.moveTo(flake.x - dx, flake.y - dy);
          ctx.lineTo(flake.x + dx, flake.y + dy);
        }
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = `rgba(154, 198, 232, ${(flake.alpha * 0.66).toFixed(2)})`;
        ctx.stroke();
      }
    }
  }
}

class GarlandController {
  constructor() {
    this.container = null;
    this.lastWidth = 0;
  }

  enable() {
    if (!this.container) {
      const container = document.createElement("div");
      container.className = "ny-garland";
      container.id = "ny-garland";
      container.setAttribute("aria-hidden", "true");
      document.body.prepend(container);
      this.container = container;
      this.render(true);
      return;
    }
    this.render(false);
  }

  disable() {
    if (this.container) {
      this.container.remove();
      this.container = null;
      this.lastWidth = 0;
    }
  }

  render(force = false) {
    if (!this.container) return;
    const width = Math.max(320, Math.round(window.innerWidth));
    if (!force && Math.abs(width - this.lastWidth) < 24) return;
    this.lastWidth = width;
    this.container.replaceChildren(buildGarlandSvg(width));
  }
}

function createThemeController() {
  const snow = new SnowController();
  const garland = new GarlandController();
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(CHANNEL_NAME) : null;

  let state = readCachedState() ?? { ...DEFAULT_STATE };
  let confirmedState = { ...state };
  let lastEtag = null;
  let lastFetchAt = 0;
  let saveSeq = 0;
  let saveDebounceTimer = 0;
  let resizeTimer = 0;

  const radioDefault = document.querySelector("#site-theme-default");
  const radioNewYear = document.querySelector("#site-theme-new-year");
  const garlandToggle = document.querySelector("#appearance-garland-toggle");
  const snowToggle = document.querySelector("#appearance-snow-toggle");
  const garlandGroup = document.querySelector("#appearance-garland-group");
  const snowGroup = document.querySelector("#appearance-snow-group");
  const garlandIntensityInput = document.querySelector("#appearance-garland-intensity");
  const garlandIntensityOutput = document.querySelector("#appearance-garland-intensity-value");
  const garlandSpeedInput = document.querySelector("#appearance-garland-speed");
  const garlandSpeedOutput = document.querySelector("#appearance-garland-speed-value");
  const snowSpeedInput = document.querySelector("#appearance-snow-speed");
  const snowSpeedOutput = document.querySelector("#appearance-snow-speed-value");
  const effectsCard = document.querySelector("#appearance-ny-effects");
  const feedbackEl = document.querySelector("#appearance-feedback");
  const navBadge = document.querySelector("#settings-badge-appearance");
  const faviconLink = document.querySelector("#app-favicon");

  const setFeedback = (message, status = "") => {
    if (!feedbackEl) return;
    feedbackEl.textContent = message;
    if (status) feedbackEl.dataset.state = status;
    else delete feedbackEl.dataset.state;
  };

  const syncControls = () => {
    const isNewYear = state.theme === "new-year";
    const garlandControlsDisabled = !isNewYear || !state.garland;
    const snowControlsDisabled = !isNewYear || !state.snow;

    if (radioDefault) radioDefault.checked = !isNewYear;
    if (radioNewYear) radioNewYear.checked = isNewYear;
    if (garlandToggle) {
      garlandToggle.checked = state.garland;
      garlandToggle.disabled = !isNewYear;
    }
    if (snowToggle) {
      snowToggle.checked = state.snow;
      snowToggle.disabled = !isNewYear;
    }
    if (garlandGroup) {
      garlandGroup.dataset.disabled = String(!isNewYear);
      garlandGroup.dataset.controlsDisabled = String(garlandControlsDisabled);
    }
    if (snowGroup) {
      snowGroup.dataset.disabled = String(!isNewYear);
      snowGroup.dataset.controlsDisabled = String(snowControlsDisabled);
    }
    if (garlandIntensityInput) {
      garlandIntensityInput.value = String(state.garlandBlinkIntensity);
      garlandIntensityInput.disabled = garlandControlsDisabled;
    }
    if (garlandIntensityOutput) {
      garlandIntensityOutput.textContent = formatIntensity(state.garlandBlinkIntensity);
    }
    if (garlandSpeedInput) {
      garlandSpeedInput.value = String(state.garlandBlinkSpeed);
      garlandSpeedInput.disabled = garlandControlsDisabled || state.garlandBlinkIntensity <= 0;
    }
    if (garlandSpeedOutput) {
      garlandSpeedOutput.textContent = formatMultiplier(state.garlandBlinkSpeed);
    }
    if (snowSpeedInput) {
      snowSpeedInput.value = String(state.snowSpeed);
      snowSpeedInput.disabled = snowControlsDisabled;
    }
    if (snowSpeedOutput) {
      snowSpeedOutput.textContent = formatMultiplier(state.snowSpeed);
    }
    if (effectsCard) {
      effectsCard.dataset.disabled = String(!isNewYear);
    }
    if (navBadge) {
      navBadge.hidden = !isNewYear;
    }
  };

  const applyEffectParams = () => {
    const root = document.documentElement;
    const intensityRatio = state.garlandBlinkIntensity / 100;
    const bulbDim = (1 - intensityRatio * 0.88).toFixed(3);
    const corePeak = (0.5 + intensityRatio * 0.45).toFixed(3);
    const coreDim = Math.max(0, 0.48 - intensityRatio * 0.48).toFixed(3);
    const haloPeak = (0.72 + intensityRatio * 0.28).toFixed(3);
    const haloDim = Math.max(0.02, 0.72 - intensityRatio * 0.7).toFixed(3);

    root.style.setProperty("--ny-bulb-dim", bulbDim);
    root.style.setProperty("--ny-core-peak", corePeak);
    root.style.setProperty("--ny-core-dim", coreDim);
    root.style.setProperty("--ny-halo-peak", haloPeak);
    root.style.setProperty("--ny-halo-dim", haloDim);
    root.style.setProperty("--ny-blink-speed", String(state.garlandBlinkSpeed));
    root.dataset.nyBlink = state.garlandBlinkIntensity > 0 ? "on" : "off";

    snow.setSpeed(state.snowSpeed);
  };

  const applyTheme = (nextState, { cache = true } = {}) => {
    state = normalizeState(nextState);
    const root = document.documentElement;
    const isNewYear = state.theme === "new-year";
    if (isNewYear) {
      root.dataset.theme = "new-year";
      root.dataset.nyGarland = state.garland ? "on" : "off";
      root.dataset.nySnow = state.snow ? "on" : "off";
    } else {
      delete root.dataset.theme;
      delete root.dataset.nyGarland;
      delete root.dataset.nySnow;
      delete root.dataset.nyBlink;
    }
    if (faviconLink) {
      const targetHref = isNewYear ? "/favicon-ny.svg" : "/favicon.svg";
      if (faviconLink.getAttribute("href") !== targetHref) {
        faviconLink.setAttribute("href", targetHref);
      }
    }
    root.dataset.nyPaused = document.hidden ? "true" : "false";

    applyEffectParams();

    if (isNewYear && state.garland) garland.enable();
    else garland.disable();

    if (isNewYear && state.snow) snow.enable();
    else snow.disable();

    if (cache) writeCachedState(state);
    syncControls();
  };

  const fetchThemeFromServer = async () => {
    lastFetchAt = Date.now();
    try {
      const headers = lastEtag ? { "If-None-Match": lastEtag } : {};
      const response = await fetch(THEME_ENDPOINT, {
        cache: "no-store",
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 304) return;
      if (!response.ok) return;
      const etag = response.headers.get("ETag");
      if (etag) lastEtag = etag;
      const payload = await response.json().catch(() => null);
      if (!payload || typeof payload !== "object" || (payload.theme !== "default" && payload.theme !== "new-year")) {
        return;
      }
      const next = normalizeState(payload);
      confirmedState = { ...next };
      applyTheme(next);
    } catch {
      // Keep current visual theme silently if network is temporarily unreachable.
    }
  };

  const persistTheme = async (nextDraft) => {
    window.clearTimeout(saveDebounceTimer);
    const seq = ++saveSeq;
    const normalized = normalizeState(nextDraft);
    applyTheme(normalized);
    setFeedback("Сохраняем оформление…");

    try {
      const response = await fetch(THEME_ENDPOINT, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          theme: normalized.theme,
          snow: normalized.snow,
          garland: normalized.garland,
          garlandBlinkIntensity: normalized.garlandBlinkIntensity,
          garlandBlinkSpeed: normalized.garlandBlinkSpeed,
          snowSpeed: normalized.snowSpeed,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (seq !== saveSeq) return;
      if (!response.ok) {
        const errPayload = await response.json().catch(() => null);
        throw new Error(typeof errPayload?.message === "string" ? errPayload.message : "Не удалось сохранить оформление.");
      }
      const saved = normalizeState(await response.json());
      confirmedState = { ...saved };
      lastEtag = null;
      lastFetchAt = Date.now();
      applyTheme(saved);
      channel?.postMessage({ type: "theme-updated", state: saved });
      setFeedback(
        saved.theme === "new-year"
          ? "Новогодняя тема включена для всех сотрудников."
          : "Обычное оформление включено для всех сотрудников.",
        "success",
      );
    } catch (error) {
      if (seq !== saveSeq) return;
      applyTheme(confirmedState);
      setFeedback(error instanceof Error ? error.message : "Не удалось сохранить оформление.");
    }
  };

  // Bind appearance settings controls.
  const onThemeRadioChange = (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.checked) return;
    void persistTheme({ ...state, theme: input.value === "new-year" ? "new-year" : "default" });
  };

  radioDefault?.addEventListener("change", onThemeRadioChange);
  radioNewYear?.addEventListener("change", onThemeRadioChange);

  garlandToggle?.addEventListener("change", () => {
    void persistTheme({ ...state, garland: garlandToggle.checked });
  });

  snowToggle?.addEventListener("change", () => {
    void persistTheme({ ...state, snow: snowToggle.checked });
  });

  const scheduleSliderPersist = (draft) => {
    window.clearTimeout(saveDebounceTimer);
    saveDebounceTimer = window.setTimeout(() => {
      void persistTheme(draft);
    }, 120);
  };

  const previewSliderChange = (patch) => {
    state = normalizeState({ ...state, ...patch });
    applyEffectParams();
    syncControls();
  };

  garlandIntensityInput?.addEventListener("input", () => {
    previewSliderChange({ garlandBlinkIntensity: Number(garlandIntensityInput.value) });
  });
  garlandIntensityInput?.addEventListener("change", () => {
    scheduleSliderPersist({ ...state, garlandBlinkIntensity: Number(garlandIntensityInput.value) });
  });

  garlandSpeedInput?.addEventListener("input", () => {
    previewSliderChange({ garlandBlinkSpeed: Number(garlandSpeedInput.value) });
  });
  garlandSpeedInput?.addEventListener("change", () => {
    scheduleSliderPersist({ ...state, garlandBlinkSpeed: Number(garlandSpeedInput.value) });
  });

  snowSpeedInput?.addEventListener("input", () => {
    previewSliderChange({ snowSpeed: Number(snowSpeedInput.value) });
  });
  snowSpeedInput?.addEventListener("change", () => {
    scheduleSliderPersist({ ...state, snowSpeed: Number(snowSpeedInput.value) });
  });

  // Pause animations when tab is hidden; check server updates when tab becomes visible again.
  document.addEventListener("visibilitychange", () => {
    document.documentElement.dataset.nyPaused = document.hidden ? "true" : "false";
    snow.syncPlayback();
    if (!document.hidden && Date.now() - lastFetchAt >= VISIBILITY_RECHECK_MS) {
      void fetchThemeFromServer();
    }
  });

  // React to system reduced-motion preference changes.
  snow.reducedMotion?.addEventListener?.("change", () => {
    snow.syncPlayback();
  });

  // Debounced resize handler for responsive garland arcs and snow canvas dimensions.
  window.addEventListener("resize", () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      garland.render(false);
      snow.resize(false);
    }, 150);
  });

  // Instant sync across open tabs in the same browser.
  channel?.addEventListener("message", (event) => {
    if (event.data?.type !== "theme-updated" || !event.data.state) return;
    const incoming = normalizeState(event.data.state);
    confirmedState = { ...incoming };
    lastEtag = null;
    applyTheme(incoming);
  });

  // Apply cached state immediately to avoid flash, then verify with authoritative server state.
  applyTheme(state, { cache: false });
  void fetchThemeFromServer();

  return {
    getState: () => ({ ...state }),
    refresh: fetchThemeFromServer,
  };
}

window.aggregatorTheme = createThemeController();
