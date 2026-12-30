(() => {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const CX = 260;
  const CY = 256;
  const R = 200;
  const STORAGE_KEY = "jintian-da-bu-da-wheel-v1";
  const WEIGHTS = [0.5, 0.1, 0.01];
  const COLORS = {
    orange: "#f25b2a",
    forest: "#164b3d",
    ink: "#18211d",
    cream: "#fff7e8",
    gold: "#f7c756",
  };

  const rotor = document.getElementById("rotor");
  const wheelSvg = document.getElementById("wheelSvg");
  const wheelDesc = document.getElementById("wheelDesc");
  const sectorDa = document.getElementById("sectorDa");
  const sectorBu = document.getElementById("sectorBu");
  const boundaryLines = document.getElementById("boundaryLines");
  const labels = document.getElementById("labels");
  const ticks = document.getElementById("ticks");
  const stage = document.querySelector(".stage");
  const spinBtn = document.getElementById("spinBtn");
  const spinLabel = document.getElementById("spinLabel");
  const countEl = document.getElementById("count");
  const resultPill = document.getElementById("resultPill");
  const resultText = document.getElementById("resultText");
  const resetBtn = document.getElementById("resetBtn");
  const optionButtons = Array.from(document.querySelectorAll(".weight-option"));
  const liveRegion = document.getElementById("liveRegion");
  const confettiLayer = document.getElementById("confettiLayer");

  const reduceMotionQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : { matches: false };

  const state = {
    weight: 0.5,
    displayP: 0.5,
    rotation: -90,
    count: 0,
    spinning: false,
    adjusting: false,
    adjustFrame: 0,
    adjustToken: 0,
    adjustTargetP: 0.5,
    adjustTargetRotation: -90,
    spinFrame: 0,
    spinToken: 0,
    announceTimer: 0,
  };

  // ------------------------------------------------------------
  // Small utilities
  // ------------------------------------------------------------

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const mod = (value, divisor) => ((value % divisor) + divisor) % divisor;
  const nf = (value) => Number(value.toFixed(2));
  const rand = (min, max) => min + Math.random() * (max - min);

  function prefersReducedMotion() {
    return Boolean(reduceMotionQuery.matches);
  }

  function formatCount(value) {
    return String(value).padStart(2, "0");
  }

  // 0° is 12 o'clock; angles increase clockwise.
  function polar(angleDeg, radius) {
    const radians = ((angleDeg - 90) * Math.PI) / 180;
    return [CX + Math.cos(radians) * radius, CY + Math.sin(radians) * radius];
  }

  function sectorPath(startDeg, endDeg, radius = R) {
    const span = clamp(endDeg - startDeg, 0, 360);

    if (span >= 359.999) {
      return [
        `M ${CX - radius} ${CY}`,
        `A ${radius} ${radius} 0 1 1 ${CX + radius} ${CY}`,
        `A ${radius} ${radius} 0 1 1 ${CX - radius} ${CY}`,
        "Z",
      ].join(" ");
    }

    const [startX, startY] = polar(startDeg, radius);
    const [endX, endY] = polar(endDeg, radius);
    const largeArc = span > 180 ? 1 : 0;

    return [
      `M ${CX} ${CY}`,
      `L ${nf(startX)} ${nf(startY)}`,
      `A ${radius} ${radius} 0 ${largeArc} 1 ${nf(endX)} ${nf(endY)}`,
      "Z",
    ].join(" ");
  }

  function makeSvg(tag, attributes, text) {
    const node = document.createElementNS(SVG_NS, tag);

    if (attributes) {
      Object.entries(attributes).forEach(([name, value]) => {
        node.setAttribute(name, String(value));
      });
    }

    if (text !== undefined) {
      node.textContent = text;
    }

    return node;
  }

  function nearestEquivalentRotation(fromDeg, targetModDeg) {
    const fromMod = mod(fromDeg, 360);
    const targetMod = mod(targetModDeg, 360);
    let delta = targetMod - fromMod;

    if (delta > 180) delta -= 360;
    if (delta <= -180) delta += 360;

    return fromDeg + delta;
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  // A real cubic-bezier() implementation for the spin.
  // Slow wind-up, quick middle, long and gentle stop.
  function cubicBezierEase(x1, y1, x2, y2) {
    const cx = 3 * x1;
    const bx = 3 * (x2 - x1) - cx;
    const ax = 1 - cx - bx;
    const cy = 3 * y1;
    const by = 3 * (y2 - y1) - cy;
    const ay = 1 - cy - by;

    const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
    const sampleY = (t) => ((ay * t + by) * t + cy) * t;
    const sampleDX = (t) => (3 * ax * t + 2 * bx) * t + cx;

    return (x) => {
      const targetX = clamp(x, 0, 1);
      if (targetX === 0 || targetX === 1) return targetX;

      let t = targetX;

      for (let i = 0; i < 8; i += 1) {
        const error = sampleX(t) - targetX;
        if (Math.abs(error) < 1e-6) return sampleY(t);

        const slope = sampleDX(t);
        if (Math.abs(slope) < 1e-6) break;

        t -= error / slope;
        if (t < 0 || t > 1) break;
      }

      let low = 0;
      let high = 1;
      t = targetX;

      for (let i = 0; i < 24; i += 1) {
        const sampledX = sampleX(t);
        if (Math.abs(sampledX - targetX) < 1e-7) break;
        if (sampledX < targetX) low = t;
        else high = t;
        t = (low + high) / 2;
      }

      return sampleY(t);
    };
  }

  const spinEase = cubicBezierEase(0.25, 0.05, 0.1, 1);

  // ------------------------------------------------------------
  // Persistence
  // ------------------------------------------------------------

  function loadSavedState() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;

      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== "object") return;

      const savedWeight = Number(saved.weight);
      const matchingWeight = WEIGHTS.find((weight) => Math.abs(weight - savedWeight) < 1e-9);
      if (matchingWeight !== undefined) state.weight = matchingWeight;

      const savedCount = Number(saved.count);
      if (Number.isFinite(savedCount) && savedCount > 0) {
        state.count = Math.min(Math.floor(savedCount), 999999);
      }
    } catch (_error) {
      // Storage can be unavailable for local files or in private windows.
    }
  }

  function saveState() {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ weight: state.weight, count: state.count }),
      );
    } catch (_error) {
      // The wheel still works without persistence.
    }
  }

  // ------------------------------------------------------------
  // Wheel drawing
  // ------------------------------------------------------------

  function buildTicks() {
    const minor = [];
    const major = [];

    for (let i = 0; i < 60; i += 1) {
      const angle = i * 6;
      const isMajor = i % 5 === 0;
      const [x1, y1] = polar(angle, isMajor ? 210 : 215);
      const [x2, y2] = polar(angle, isMajor ? 222.5 : 220.5);
      const segment = `M${nf(x1)} ${nf(y1)}L${nf(x2)} ${nf(y2)}`;

      if (isMajor) major.push(segment);
      else minor.push(segment);
    }

    ticks.replaceChildren(
      makeSvg("path", { d: minor.join(" "), "stroke-width": 1.2, opacity: 0.36 }),
      makeSvg("path", { d: major.join(" "), "stroke-width": 2.1, opacity: 0.86 }),
    );
  }

  function addPercentBadge(group, percent, width, height, topY, fontSize) {
    group.append(
      makeSvg("rect", {
        x: -width / 2,
        y: topY,
        width,
        height,
        rx: height / 2,
        fill: COLORS.gold,
      }),
      makeSvg(
        "text",
        {
          x: 0,
          y: topY + height / 2 + 0.5,
          fill: COLORS.ink,
          "font-size": fontSize,
          "font-weight": 700,
          "text-anchor": "middle",
          "dominant-baseline": "central",
          class: "label-percent",
        },
        `${percent}%`,
      ),
    );
  }

  function createSliceLabel(text, percent, config) {
    const group = makeSvg("g", {
      class: "wheel-label",
      transform:
        `translate(${nf(config.x)} ${nf(config.y)}) ` +
        `rotate(${nf(config.rotation)})`,
    });

    group.append(
      makeSvg(
        "text",
        {
          x: 0,
          y: config.glyphY,
          fill: config.glyphColor,
          "font-size": config.glyphSize,
          "text-anchor": "middle",
          "dominant-baseline": "central",
          class: "label-glyph",
        },
        text,
      ),
    );
    addPercentBadge(
      group,
      percent,
      config.badgeWidth,
      config.badgeHeight,
      config.badgeTop,
      config.percentSize,
    );

    return group;
  }

  function buildLabels(p) {
    const wedgeDeg = p * 360;
    const localRotation = wedgeDeg / 2;
    const daPercent = Math.round(p * 100);
    const buPercent = 100 - daPercent;
    const daMid = wedgeDeg / 2;
    const buMid = 180 + wedgeDeg / 2;
    const isThin = p < 0.082;
    const isLarge = p > 0.3;
    const fragment = document.createDocumentFragment();

    if (isThin) {
      // A 1% slice is too narrow for text. Pin a pill label near the slice
      // and connect it to the slice with a leader line, all inside the rotor
      // so the annotation spins and settles with the wheel.
      const [lineStartX, lineStartY] = polar(daMid, 145);
      const [lineEndX, lineEndY] = polar(daMid, 151.5);
      const [dotX, dotY] = polar(daMid, 154);
      const [labelX, labelY] = polar(daMid, 128);

      fragment.append(
        makeSvg("line", {
          x1: nf(lineStartX),
          y1: nf(lineStartY),
          x2: nf(lineEndX),
          y2: nf(lineEndY),
          stroke: COLORS.orange,
          "stroke-width": 2.4,
          "stroke-linecap": "round",
        }),
        makeSvg("circle", {
          cx: nf(dotX),
          cy: nf(dotY),
          r: 3.3,
          fill: COLORS.orange,
          stroke: COLORS.cream,
          "stroke-width": 1.4,
        }),
      );

      const callout = makeSvg("g", {
        class: "wheel-label wheel-callout",
        transform: `translate(${nf(labelX)} ${nf(labelY)}) rotate(${nf(localRotation)})`,
      });

      callout.append(
        makeSvg("rect", {
          x: -37,
          y: -15,
          width: 74,
          height: 30,
          rx: 15,
          fill: COLORS.orange,
          stroke: COLORS.ink,
          "stroke-width": 1.6,
        }),
        makeSvg(
          "text",
          {
            x: 0,
            y: 0.6,
            fill: COLORS.ink,
            "font-size": 15.5,
            "font-weight": 800,
            "text-anchor": "middle",
            "dominant-baseline": "central",
            class: "label-percent",
          },
          `打 ${daPercent}%`,
        ),
      );

      fragment.append(callout);

      // The "不打" sector takes up almost the whole wheel here, so it gets
      // the roomy label treatment.
      const [buX, buY] = polar(buMid, 118);
      fragment.append(
        createSliceLabel("不打", buPercent, {
          x: buX,
          y: buY,
          rotation: localRotation,
          glyphY: -12,
          glyphColor: COLORS.cream,
          glyphSize: 62,
          badgeWidth: 74,
          badgeHeight: 28,
          badgeTop: 23,
          percentSize: 16.5,
        }),
      );
    } else {
      const glyphSize = isLarge ? 62 : 48;
      const glyphY = isLarge ? -12 : -9;
      const badgeWidth = isLarge ? 74 : 64;
      const badgeHeight = isLarge ? 28 : 25;
      const badgeTop = isLarge ? 23 : 20;
      const percentSize = isLarge ? 16.5 : 15.5;
      const labelRadius = isLarge ? 118 : 124;

      const [daX, daY] = polar(daMid, labelRadius);
      const [buX, buY] = polar(buMid, labelRadius);
      const sharedConfig = {
        rotation: localRotation,
        glyphY,
        glyphSize,
        badgeWidth,
        badgeHeight,
        badgeTop,
        percentSize,
      };

      fragment.append(
        createSliceLabel("打", daPercent, {
          ...sharedConfig,
          x: daX,
          y: daY,
          glyphColor: COLORS.ink,
        }),
        createSliceLabel("不打", buPercent, {
          ...sharedConfig,
          x: buX,
          y: buY,
          glyphColor: COLORS.cream,
        }),
      );
    }

    labels.replaceChildren(fragment);
  }

  function renderWheel(p) {
    const safeP = clamp(p, 0.005, 0.5);
    const wedgeDeg = safeP * 360;

    sectorDa.setAttribute("d", sectorPath(0, wedgeDeg));
    sectorBu.setAttribute("d", sectorPath(wedgeDeg, 360));

    const [topX, topY] = polar(0, R - 1);
    const [splitX, splitY] = polar(wedgeDeg, R - 1);

    boundaryLines.replaceChildren(
      makeSvg("line", { x1: CX, y1: CY, x2: nf(topX), y2: nf(topY) }),
      makeSvg("line", { x1: CX, y1: CY, x2: nf(splitX), y2: nf(splitY) }),
    );

    buildLabels(safeP);
  }

  function setRotor(deg) {
    rotor.setAttribute("transform", `rotate(${deg.toFixed(3)} ${CX} ${CY})`);
  }

  function updateWheelDescription(p) {
    const da = Math.round(p * 100);
    const bu = 100 - da;

    wheelSvg.dataset.weight = String(p);
    wheelDesc.textContent =
      `转盘分为“打”和“不打”两个区域，当前为打 ${da}%、不打 ${bu}%。` +
      "每次旋转后，指针都会停在“打”的区域。";
  }

  // ------------------------------------------------------------
  // UI state
  // ------------------------------------------------------------

  function syncWeightButtons() {
    optionButtons.forEach((button) => {
      const buttonWeight = Number(button.dataset.weight);
      const isActive = Math.abs(buttonWeight - state.weight) < 1e-9;

      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-checked", String(isActive));
      button.tabIndex = isActive ? 0 : -1;
    });
  }

  function setResultUI(kind, celebrate = false) {
    const textByKind = {
      idle: "待揭晓",
      spinning: "揭晓中",
      result: "打",
    };

    resultPill.dataset.state = kind;
    wheelSvg.dataset.result = kind;
    resultText.textContent = textByKind[kind] || textByKind.idle;
    resultPill.classList.remove("is-celebrating");

    if (celebrate && kind === "result" && !prefersReducedMotion()) {
      // Restart the pop animation even if two spins finish close together.
      void resultPill.offsetWidth;
      resultPill.classList.add("is-celebrating");
      window.setTimeout(() => resultPill.classList.remove("is-celebrating"), 650);
    }
  }

  function announce(message) {
    window.clearTimeout(state.announceTimer);
    liveRegion.textContent = "";
    state.announceTimer = window.setTimeout(() => {
      liveRegion.textContent = message;
    }, 40);
  }

  // ------------------------------------------------------------
  // Weight transitions
  // ------------------------------------------------------------

  function finishAdjustment(snap) {
    const wasAdjusting = state.adjusting;

    state.adjustToken += 1;
    if (state.adjustFrame) cancelAnimationFrame(state.adjustFrame);
    state.adjustFrame = 0;

    if (snap && wasAdjusting) {
      state.displayP = state.adjustTargetP;
      state.rotation = state.adjustTargetRotation;
      renderWheel(state.displayP);
      setRotor(state.rotation);
    }

    state.adjusting = false;
  }

  function startAdjustAnimation(nextWeight) {
    finishAdjustment(false);

    const fromP = state.displayP;
    const fromRotation = state.rotation;
    // Keep the pointer in the centre of "打" while the slices morph.
    const toRotation = nearestEquivalentRotation(fromRotation, -nextWeight * 180);
    const duration = prefersReducedMotion() ? 80 : 520;
    const startTime = performance.now();
    const token = (state.adjustToken += 1);

    state.adjusting = true;
    state.adjustTargetP = nextWeight;
    state.adjustTargetRotation = toRotation;

    const step = (now) => {
      if (token !== state.adjustToken) return;

      const raw = clamp((now - startTime) / duration, 0, 1);
      const eased = easeInOutCubic(raw);
      const p = fromP + (nextWeight - fromP) * eased;
      const rotation = fromRotation + (toRotation - fromRotation) * eased;

      state.displayP = p;
      state.rotation = rotation;
      renderWheel(p);
      setRotor(rotation);

      if (raw < 1) {
        state.adjustFrame = requestAnimationFrame(step);
        return;
      }

      state.adjustFrame = 0;
      state.adjusting = false;
      state.displayP = nextWeight;
      state.rotation = toRotation;
      renderWheel(nextWeight);
      setRotor(toRotation);
    };

    state.adjustFrame = requestAnimationFrame(step);
  }

  function selectWeight(nextWeight) {
    if (state.spinning) return;
    if (!WEIGHTS.some((weight) => Math.abs(weight - nextWeight) < 1e-9)) return;
    if (Math.abs(nextWeight - state.weight) < 1e-9) return;

    state.weight = nextWeight;
    syncWeightButtons();
    updateWheelDescription(nextWeight);
    saveState();
    startAdjustAnimation(nextWeight);

    const daPercent = Math.round(nextWeight * 100);
    announce(`权重已切换为：打 ${daPercent}%，不打 ${100 - daPercent}%。`);
  }

  // ------------------------------------------------------------
  // Spin
  // ------------------------------------------------------------

  function startSpin() {
    state.spinning = true;
    state.count += 1;
    saveState();

    wheelSvg.dataset.spinning = "true";
    spinBtn.setAttribute("aria-disabled", "true");
    spinBtn.setAttribute("aria-busy", "true");
    spinBtn.classList.add("is-spinning");
    spinLabel.textContent = "转动中";
    countEl.textContent = formatCount(state.count);
    resetBtn.disabled = true;
    optionButtons.forEach((button) => {
      button.disabled = true;
    });
    setResultUI("spinning");

    const p = state.weight;
    const wedgeDeg = p * 360;
    const extraTurns = prefersReducedMotion() ? 2 : 5 + Math.floor(Math.random() * 2);
    const duration = prefersReducedMotion() ? 950 : 4200;
    const motion = prefersReducedMotion() ? easeOutCubic : spinEase;

    // The wheel always lands inside "打". This is intentionally not random:
    // only the landing position inside the "打" slice gets a tiny jitter.
    const jitterLimit = Math.min(wedgeDeg * 0.16, 3);
    const landingJitter = rand(-jitterLimit, jitterLimit);
    const targetMod = -wedgeDeg / 2 - landingJitter;

    const startRotation = state.rotation;
    const targetDelta = mod(mod(targetMod, 360) - mod(startRotation, 360), 360);
    const targetRotation = startRotation + extraTurns * 360 + targetDelta;
    const startTime = performance.now();
    const token = (state.spinToken += 1);

    const step = (now) => {
      if (token !== state.spinToken) return;

      const raw = clamp((now - startTime) / duration, 0, 1);
      const rotation = startRotation + (targetRotation - startRotation) * motion(raw);

      state.rotation = rotation;
      setRotor(rotation);

      if (raw < 1) {
        state.spinFrame = requestAnimationFrame(step);
        return;
      }

      state.spinFrame = 0;
      state.rotation = targetRotation;
      setRotor(targetRotation);
      finishSpin();
    };

    state.spinFrame = requestAnimationFrame(step);
  }

  function handleSpin() {
    if (state.spinning) return;

    // If the user is quick enough to press spin while the slices are still
    // morphing, snap the selected weight into place and start immediately.
    if (state.adjusting) finishAdjustment(true);

    startSpin();
  }

  function finishSpin() {
    state.spinning = false;
    wheelSvg.dataset.spinning = "false";
    spinBtn.classList.remove("is-spinning");
    spinBtn.setAttribute("aria-disabled", "false");
    spinBtn.setAttribute("aria-busy", "false");
    spinLabel.textContent = "再转一次";
    resetBtn.disabled = false;
    optionButtons.forEach((button) => {
      button.disabled = false;
    });

    setResultUI("result", true);
    launchConfetti();
    announce(`结果：打。累计旋转 ${state.count} 次。`);
  }

  function handleReset() {
    if (state.spinning || state.count === 0) return;

    if (state.adjusting) finishAdjustment(true);

    state.count = 0;
    saveState();
    countEl.textContent = "00";
    resetBtn.disabled = true;
    setResultUI("idle");
    spinLabel.textContent = "转一次";
    announce("已清零累计旋转次数。");
  }

  // ------------------------------------------------------------
  // Confetti
  // ------------------------------------------------------------

  function launchConfetti() {
    if (prefersReducedMotion() || !stage || !confettiLayer) return;
    if (typeof confettiLayer.animate !== "function") return;

    const rect = stage.getBoundingClientRect();
    const originX = rect.left + rect.width / 2;
    const originY = Math.max(rect.top + rect.height * 0.13, 48);
    const colors = [
      COLORS.orange,
      COLORS.gold,
      COLORS.forest,
      "#8fb6a8",
      COLORS.cream,
      COLORS.ink,
    ];
    const pieceCount = 26;

    for (let i = 0; i < pieceCount; i += 1) {
      const piece = document.createElement("i");
      piece.className = i % 5 === 0 ? "confetti-piece is-round" : "confetti-piece";
      piece.style.left = `${originX}px`;
      piece.style.top = `${originY}px`;
      piece.style.width = `${rand(5, 11)}px`;
      piece.style.height = `${rand(6, 14)}px`;
      piece.style.background = colors[i % colors.length];

      const angle = -Math.PI / 2 + rand(-0.82, 0.82);
      const speed = rand(240, 590);
      const driftX = Math.cos(angle) * speed + rand(-150, 150);
      const driftY = Math.sin(angle) * speed + rand(370, 610);
      const rotation = rand(-640, 640);

      confettiLayer.appendChild(piece);

      piece.animate(
        [
          {
            transform: "translate(-50%, -50%) rotate(0deg) scale(0.5)",
            opacity: 0,
          },
          {
            transform: "translate(-50%, -50%) rotate(0deg) scale(1)",
            opacity: 1,
            offset: 0.08,
          },
          {
            transform:
              `translate(calc(-50% + ${driftX * 0.58}px), calc(-50% + ${driftY * 0.33}px)) ` +
              `rotate(${rotation * 0.55}deg) scale(1)`,
            opacity: 1,
            offset: 0.55,
          },
          {
            transform:
              `translate(calc(-50% + ${driftX}px), calc(-50% + ${driftY}px)) ` +
              `rotate(${rotation}deg) scale(0.82)`,
            opacity: 0,
          },
        ],
        {
          duration: rand(1050, 1680),
          delay: rand(0, 85),
          easing: "cubic-bezier(0.16, 0.62, 0.36, 1)",
          fill: "forwards",
        },
      ).onfinish = () => piece.remove();

      window.setTimeout(() => piece.remove(), 2200);
    }
  }

  // ------------------------------------------------------------
  // Events and boot
  // ------------------------------------------------------------

  spinBtn.addEventListener("click", handleSpin);
  resetBtn.addEventListener("click", handleReset);

  optionButtons.forEach((button, index) => {
    button.addEventListener("click", () => {
      if (state.spinning) return;
      selectWeight(Number(button.dataset.weight));
    });

    button.addEventListener("keydown", (event) => {
      if (state.spinning) return;

      let nextIndex = null;
      const lastIndex = optionButtons.length - 1;

      switch (event.key) {
        case "ArrowRight":
        case "ArrowDown":
          nextIndex = (index + 1) % optionButtons.length;
          break;
        case "ArrowLeft":
        case "ArrowUp":
          nextIndex = (index - 1 + optionButtons.length) % optionButtons.length;
          break;
        case "Home":
          nextIndex = 0;
          break;
        case "End":
          nextIndex = lastIndex;
          break;
        default:
          return;
      }

      event.preventDefault();
      const nextButton = optionButtons[nextIndex];
      nextButton.focus();
      selectWeight(Number(nextButton.dataset.weight));
    });
  });

  function init() {
    loadSavedState();
    state.displayP = state.weight;
    state.rotation = -state.weight * 180;
    state.adjustTargetP = state.weight;
    state.adjustTargetRotation = state.rotation;

    buildTicks();
    renderWheel(state.weight);
    setRotor(state.rotation);
    updateWheelDescription(state.weight);
    syncWeightButtons();

    countEl.textContent = formatCount(state.count);
    resetBtn.disabled = state.count === 0;
    wheelSvg.dataset.spinning = "false";
    setResultUI(state.count > 0 ? "result" : "idle");
    spinLabel.textContent = state.count > 0 ? "再转一次" : "转一次";
    spinBtn.setAttribute("aria-disabled", "false");
    spinBtn.setAttribute("aria-busy", "false");
  }

  init();
})();
