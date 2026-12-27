import { createLabels } from './knowledge-graph-labels.mjs';
import { dragNetwork } from './knowledge-graph-layout.mjs';

const clamp = (v, min, max) => Math.max(min, Math.min(v, max));
const kinds = ['project', 'engineering', 'topic', 'doc', 'plan', 'research', 'history'];
const hub = n => n.kind === 'project' || n.kind === 'engineering';
const weight = n => (hub(n) ? 300 : n.kind === 'topic' ? 150 : 0) + Math.min(100, n.degree);
const shortName = n => hub(n) ? n.title : n.title.replace(/^\d{4}-\d\d-\d\d[- ]/u, '').replace(/^(?:NiuSaaS|FlowDesk)\s*[·｜：-]\s*/iu, '');

function circle(ctx, x, y, radius, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fill();
}

function lines(ctx, edges, color, width, dashed, arrows) {
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dashed ? [4, 4] : []);
  // Large intersecting paths make Chromium rasterization stall on drag release.
  for (const { a, b } of edges) {
    ctx.beginPath();
    ctx.moveTo(a.sx, a.sy);
    ctx.lineTo(b.sx, b.sy);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  if (!arrows) return;
  ctx.beginPath();
  for (const { a, b } of edges) {
    const d = Math.hypot(a.sx - b.sx, a.sy - b.sy);
    if (d < a.r + b.r + 15) continue;
    const dx = (b.sx - a.sx) / d, dy = (b.sy - a.sy) / d;
    const x = b.sx - (b.r + 2) * dx, y = b.sy - (b.r + 2) * dy;
    ctx.moveTo(x, y);
    ctx.lineTo(x - dx * 6 + dy * 3, y - dy * 6 - dx * 3);
    ctx.lineTo(x - dx * 6 - dy * 3, y - dy * 6 + dx * 3);
    ctx.closePath();
  }
  ctx.fill();
}

// A single overscanned layer moves in the compositor during camera gestures.
// Re-rasterize at rest, or when the viewport is about to leave the cached area.
export function createScene(stage, handlers, signal) {
  const canvas = stage.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const layer = document.createElement('canvas');
  const ink = layer.getContext('2d');
  layer.className = 'kg-drag-layer';
  layer.style.opacity = '0';
  stage.append(layer);
  const captions = createLabels(stage, ctx, id => handlers.pick(id), signal);
  let previousFocus, fading;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let motion;
  const hint = stage.querySelector('.kg-tip');
  const on = (el, event, fn, opts) => el.addEventListener(event, fn, { signal, ...opts });
  const points = new Map(), contacts = new Map();
  let order = [], edges = [], pinned = new Map();
  let width = 0, height = 0, margin = 0, ratio = 1, base = 1, sceneMode, root;
  let glideFrame, lastTap, offscreenView, zoomGoal;
  let pan = { x: 0, y: 0, k: 1 }, image, dragging, pinch;
  let hovered, selected, paintFrame, settleTimer, auto = true, density = 1;
  const color = name => getComputedStyle(stage).getPropertyValue('--kg-' + name).trim();
  const palette = {};
  function theme() {
    if (motion) motion.refresh = true;
    for (const key of [...kinds, 'ink', 'sub', 'paper', 'line', 'bold', 'active', 'signal']) {
      palette[key] = color(key);
    }
    schedule();
  }
  function draw(ctx, nodes, connections, focus, near) {
    const normal = [], strong = [], clue = [], active = [], minor = [];
    const crowded = focus && focus.degree > 16;
    for (const e of connections) {
      if (sceneMode === 'impact' && e.kind !== 'source') clue.push(e);
      else if (focus && (e.a === focus || e.b === focus)) {
        const other = e.a === focus ? e.b : e.a;
        if (crowded && !hub(other) && other.kind !== 'topic' && !other.pending &&
            e.kind !== 'source' && e.kind !== 'rule') minor.push(e);
        else active.push(e);
      }
      else if (e.kind === 'component' || e.kind === 'source' || e.kind === 'rule') strong.push(e);
      else normal.push(e);
    }
    ctx.globalAlpha = focus ? 0.17 : order.length > 1000 ? 0.22 : order.length > 180 ? 0.62 : 0.85;
    lines(ctx, normal, palette.line, 1, false, false);
    lines(ctx, strong, palette.bold, 1.35, false, sceneMode === 'impact');
    ctx.globalAlpha = 0.26;
    lines(ctx, minor, palette[focus?.kind] || palette.active, 0.95, false, false);
    ctx.globalAlpha = 0.76;
    lines(ctx, clue, palette.sub, 1, true, true);
    ctx.globalAlpha = crowded ? 0.73 : 1;
    lines(ctx, active, crowded ? palette[focus.kind] : palette.active, crowded ? 1.25 : 1.5, false,
      !crowded || sceneMode === 'impact');
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i], { sx, sy, r } = n;
      if (sx < -margin - r || sx > width + margin + r || sy < -margin - r || sy > height + margin + r) continue;
      const c = palette[n.historical ? 'history' : n.kind];
      const muted = focus && !near.has(n);
      if (n === focus || n.id === root || hub(n) || n.kind === 'topic') {
        ctx.globalAlpha = muted ? 0.04 : n === focus ? 0.22 : 0.12;
        circle(ctx, sx, sy, r + (n === focus ? 8 : 5), c);
      }
      const subdued = !hub(n) && n.kind !== 'topic' && !n.pending && n !== focus;
      ctx.globalAlpha = muted ? 0.21 : subdued && (!focus || crowded) ? 0.78 : 1;
      if (n === focus || n.id === root) circle(ctx, sx, sy, r + 3, c);
      circle(ctx, sx, sy, r + (n === focus || n.id === root ? 1.6 : 0.9), palette.paper);
      circle(ctx, sx, sy, r, c);
      if (n.kind === 'topic' && r >= 3.2 && !pinned.has(n.id)) {
        circle(ctx, sx, sy, r * 0.28, palette.paper);
      }
      if (pinned.has(n.id)) circle(ctx, sx, sy, r * 0.42, palette.paper);
      if (n.contextOnly && n.id !== root) {
        circle(ctx, sx, sy, r * 0.65, palette.paper);
      }
      if (n.pending) {
        circle(ctx, sx + r * 0.8, sy - r * 0.8, 4.2, palette.paper);
        circle(ctx, sx + r * 0.8, sy - r * 0.8, 3.1, palette.signal);
      }
    }
    ctx.globalAlpha = 1;
  }
  function project(nodes, focus) {
    const factor = clamp(Math.sqrt(pan.k), 0.44, 1.55);
    for (const n of nodes) {
      n.sx = pan.x + n.x * pan.k;
      n.sy = pan.y + n.y * pan.k;
      const priority = hub(n) || n.kind === 'topic' || n.pending || n === focus;
      const min = n.kind === 'topic' ? 5.25 : hub(n) ? 5.75 : 2;
      n.r = Math.max(min, (n.size + (n === focus || n.id === root ? 2 : 0)) * factor *
        (priority ? 1 : clamp(0.58 + pan.k * 0.225, 0.66, 1)));
    }
  }
  function beginMotion(node) {
    const spring = dragNetwork(node, pinned, pan.k, reduced.matches, order);
    const dynamic = [], background = [];
    for (const edge of edges) {
      if (spring.moving.has(edge.a) || spring.moving.has(edge.b)) dynamic.push(edge);
      else background.push(edge);
    }
    motion = { ...spring, dynamic, background, near: new Set([node, ...node.neighbors]),
      front: order.filter(n => spring.moving.has(n)), back: order.filter(n => !spring.moving.has(n)),
      last: performance.now(), released: false, refresh: true };
  }
  function endMotion() {
    if (!motion) return;
    motion = undefined;
    schedule();
  }
  function paint(now) {
    paintFrame = 0;
    if (!width || !height || signal.aborted) return;
    const w = width + 2 * margin, h = height + 2 * margin;
    const scale = order.length > 1500 ? Math.min(1.25, ratio) : ratio;
    const cw = Math.round(w * scale), ch = Math.round(h * scale);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
      canvas.style.width = w + 'px';
      canvas.style.height = h + 'px';
      canvas.style.left = canvas.style.top = -margin + 'px';
    }
    if (!motion || motion.refresh) {
      const focus = motion?.handle || hovered || selected;
      const near = motion?.near || new Set(focus ? [focus, ...focus.neighbors] : []);
      project(order, focus);
      ctx.setTransform(scale, 0, 0, scale, margin * scale, margin * scale);
      ctx.clearRect(-margin, -margin, w, h);
      // A static background and a separate highlight let the compositor
      // fade emphasis without repainting thousands of edges on each frame.
      draw(ctx, motion?.back || order, motion?.background || edges, motion ? focus : null, near);
      captions.update(order, focus, near, width, height, pan, density);
      if (focus) {
        const lw = Math.round(width * scale), lh = Math.round(height * scale);
        if (layer.width !== lw || layer.height !== lh) {
          layer.width = lw;
          layer.height = lh;
          layer.style.width = width + 'px';
          layer.style.height = height + 'px';
        }
        if (!motion) {
          ink.setTransform(scale, 0, 0, scale, 0, 0);
          ink.clearRect(0, 0, width, height);
          draw(ink, order.filter(n => near.has(n)), edges.filter(e => e.a === focus || e.b === focus), focus, near);
        }
      }
      if (motion) motion.refresh = false;
      canvas.style.opacity = focus && !motion ? '0.22' : '1';
      layer.style.opacity = focus ? '1' : '0';
      if (previousFocus !== focus || motion) {
        fading?.cancel();
        if (previousFocus && focus && !motion && !reduced.matches) {
          fading = layer.animate?.([{ opacity: 0.42 }, { opacity: 1 }], { duration: 125, easing: 'ease-out' });
        }
      }
      previousFocus = focus;
      layer.style.transform = canvas.style.transform = 'none';
      image = { ...pan };
      handlers.scale(pan.k / base);
      captions.frame(pan, !!motion);
    }
    if (!motion) return;
    const active = motion.step(now - motion.last);
    motion.last = now;
    project(motion.front, motion.handle);
    ink.setTransform(scale, 0, 0, scale, 0, 0);
    ink.clearRect(0, 0, width, height);
    draw(ink, motion.front, motion.dynamic, motion.handle, motion.near);
    captions.frame(pan, true);
    if (active) schedule();
    else if (motion.released) {
      endMotion();
      handlers.save();
    }
  }
  function schedule() {
    if (!paintFrame && !signal.aborted) paintFrame = requestAnimationFrame(paint);
  }
  function settle() {
    clearTimeout(settleTimer);
    canvas.style.willChange = '';
    if (!image || image.k !== pan.k ||
        Math.abs(pan.x - image.x) > margin * 0.65 || Math.abs(pan.y - image.y) > margin * 0.65) schedule();
    handlers.save();
  }
  function move() {
    auto = false;
    hint.hidden = true;
    hover(undefined);
    endMotion();
    if (!image) return schedule();
    const scale = pan.k / image.k;
    const x = pan.x - scale * image.x + margin * (1 - scale);
    const y = pan.y - scale * image.y + margin * (1 - scale);
    canvas.style.willChange = 'transform';
    canvas.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + scale + ')';
    if (previousFocus) {
      layer.style.transform = 'translate3d(' + (pan.x - scale * image.x) + 'px,' +
        (pan.y - scale * image.y) + 'px,0) scale(' + scale + ')';
    }
    captions.frame(pan);
    if (x > margin || y > margin || x + (width + margin * 2) * scale < width + margin ||
      y + (height + margin * 2) * scale < height + margin || scale > 1.65) schedule();
    handlers.scale(pan.k / base);
    clearTimeout(settleTimer);
    settleTimer = setTimeout(settle, 135);
  }
  function glide(x, y, k, duration = 210) {
    cancelAnimationFrame(glideFrame);
    const origin = { ...pan };
    const start = performance.now();
    function animate(now) {
      const t = clamp((now - start) / duration, 0, 1);
      const f = 1 - (1 - t) ** 3;
      pan = { x: origin.x + (x - origin.x) * f, y: origin.y + (y - origin.y) * f, k: origin.k + (k - origin.k) * f };
      move();
      if (t < 1) glideFrame = requestAnimationFrame(animate);
      else { zoomGoal = undefined; settle(); }
    }
    if (reduced.matches) animate(start + duration);
    else glideFrame = requestAnimationFrame(animate);
  }
  function zoom(amount, x = width / 2, y = height / 2, smooth = false) {
    cancelAnimationFrame(glideFrame);
    const k = clamp((smooth && zoomGoal || pan.k) * amount, base * 0.35, Math.max(5, base * 6));
    if (smooth && !reduced.matches) {
      zoomGoal = k;
      glide(x - (x - pan.x) * k / pan.k, y - (y - pan.y) * k / pan.k, k, 155);
      return;
    }
    zoomGoal = undefined;
    pan.x = x - (x - pan.x) * k / pan.k;
    pan.y = y - (y - pan.y) * k / pan.k;
    pan.k = k;
    move();
  }
  function fit() {
    offscreenView = zoomGoal = undefined;
    clearTimeout(settleTimer);
    cancelAnimationFrame(glideFrame);
    endMotion();
    if (!order.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const { x, y } of order) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    base = Math.max(0.02, Math.min(root && order.length > 2 ? 2.55 : 1.9, Math.max(80, width - 122) / (x1 - x0 || 1),
      Math.max(80, height - 134) / (y1 - y0 || 1)));
    pan = { x: (width - base * (x0 + x1)) / 2, y: (height - base * (y0 + y1)) / 2, k: base };
    auto = true;
    schedule();
  }
  function resize() {
    if (motion) motion.refresh = true;
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    pan.x += (w - width) / 2;
    pan.y += (h - height) / 2;
    width = w;
    height = h;
    margin = Math.ceil(clamp(Math.max(w, h) * 0.16, 96, 240));
    ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(12000000 / ((w + margin * 2) * (h + margin * 2))));
    if (auto && !motion) fit();
    schedule();
  }
  function hit(x, y, radius = 7) {
    let nearest, best = Infinity;
    for (const p of order) {
      const dx = x - pan.x - p.x * pan.k, dy = y - pan.y - p.y * pan.k;
      const d = dx * dx + dy * dy;
      if (d < best && d < Math.max(radius, p.r + 3) ** 2) {
        nearest = p;
        best = d;
      }
    }
    return nearest;
  }
  function hover(node, caption = false) {
    if (hovered === node) return;
    hovered = node;
    hint.hidden = !node;
    stage.classList.toggle('kg-over', !!node);
    // The cached layer can still be translated after a short pan.
    const x = node && pan.x + node.x * pan.k, y = node && pan.y + node.y * pan.k;
    if (node && (!caption || captions.clipped(node)) && x > 0 && x < width && y > 0 && y < height) {
      hint.textContent = node.title + ' · ' + node.degree + ' 条关系';
      hint.style.left = clamp(x, hint.offsetWidth / 2 + 6, width - hint.offsetWidth / 2 - 6) + 'px';
      hint.style.top = (y < 85 ? y + 44 + hint.offsetHeight : y - node.r - 12) + 'px';
    } else hint.hidden = true;
    schedule();
  }
  const position = e => {
    const box = stage.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  function pair() {
    const [a, b] = contacts.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, length: Math.hypot(b.x - a.x, b.y - a.y) };
  }
  function releaseMotion(vx, vy, fixed) {
    motion.released = true;
    motion.release(vx, vy, fixed);
    schedule();
  }
  function coast(vx, vy) {
    const speed = Math.hypot(vx, vy);
    if (reduced.matches || speed < 85) return settle();
    const duration = 290;
    const scale = Math.min(0.085, 125 / speed);
    const origin = { ...pan };
    const start = performance.now();
    function tick(now) {
      const t = clamp((now - start) / duration, 0, 1);
      const d = scale * (1 - (1 - t) ** 3);
      pan.x = origin.x + vx * d;
      pan.y = origin.y + vy * d;
      move();
      if (t < 1) glideFrame = requestAnimationFrame(tick);
      else settle();
    }
    glideFrame = requestAnimationFrame(tick);
  }
  on(stage, 'pointerdown', e => {
    const caption = captions.fromTarget(e.target);
    if (e.button !== 0 || (!caption && e.target.closest('button, input, a, select'))) return;
    const p = position(e);
    cancelAnimationFrame(glideFrame);
    clearTimeout(settleTimer);
    zoomGoal = undefined;
    handlers.interrupt?.();
    // A second pointer takes over the *current* group pose, without snapping
    // the grabbed point back or leaving a simulation running behind the pinch.
    if (contacts.size && dragging?.node && pinned.has(dragging.node.id)) {
      const n = dragging.node;
      pinned.set(n.id, [n.x, n.y]);
    }
    endMotion();
    contacts.set(e.pointerId, p);
    stage.setPointerCapture(e.pointerId);
    stage.classList.add('kg-moving');
    hint.hidden = true;
    if (contacts.size > 1) {
      lastTap = undefined;
      pinch = pair();
      dragging = null;
      return;
    }
    const node = caption || hit(p.x, p.y, e.pointerType === 'touch' ? 15 : 7);
    dragging = { ...p, node, original: { ...pan }, moved: false,
      startX: node?.x, startY: node?.y, last: e.timeStamp, vx: 0, vy: 0 };
  });
  on(stage, 'pointermove', e => {
    const p = position(e);
    if (!contacts.has(e.pointerId)) {
      if (!dragging && !pinch && !motion && e.pointerType !== 'touch') {
        const label = captions.fromTarget(e.target);
        hover(label || hit(p.x, p.y), !!label);
      }
      return;
    }
    const previous = contacts.get(e.pointerId);
    contacts.set(e.pointerId, p);
    if (pinch && contacts.size > 1) {
      const next = pair();
      pan.x += next.x - pinch.x;
      pan.y += next.y - pinch.y;
      zoom(next.length / (pinch.length || 1), next.x, next.y);
      pinch = next;
    }
    if (!dragging) return;
    const dx = p.x - dragging.x, dy = p.y - dragging.y;
    const n = dragging.node;
    if (!dragging.moved) {
      const threshold = e.pointerType === 'touch' ? 4 : 1.5;
      if (dx * dx + dy * dy < threshold * threshold) return;
      dragging.moved = true;
      lastTap = undefined;
      if (n) {
        beginMotion(n);
        auto = false;
      }
    }
    const ms = Math.max(1, e.timeStamp - dragging.last);
    const weight = 1 - Math.exp(-ms / 38);
    dragging.vx += ((p.x - previous.x) * 1000 / ms - dragging.vx) * weight;
    dragging.vy += ((p.y - previous.y) * 1000 / ms - dragging.vy) * weight;
    dragging.last = e.timeStamp;
    if (n) {
      // Keep the exact grab offset, even after zooming and on high-DPI screens.
      n.x = dragging.startX + dx / pan.k;
      n.y = dragging.startY + dy / pan.k;
      schedule();
    } else {
      pan.x = dragging.original.x + dx;
      pan.y = dragging.original.y + dy;
      move();
    }
  });
  function release(e) {
    if (!contacts.delete(e.pointerId)) return;
    if (contacts.size > 1) {
      pinch = pair();
      return;
    }
    pinch = undefined;
    if (contacts.size === 1) {
      const p = contacts.values().next().value;
      // Continue with a pan. A leftover finger must not become a click.
      dragging = { ...p, original: { ...pan }, moved: true, last: e.timeStamp, vx: 0, vy: 0 };
      return;
    }
    stage.classList.remove('kg-moving');
    const done = dragging;
    dragging = null;
    if (!done) return settle();
    if (e.type !== 'pointerup') {
      lastTap = undefined;
      motion?.cancel();
      endMotion();
      hover(undefined);
      return settle();
    }
    if (!done.moved) {
      const id = done.node?.id || '';
      if (e.pointerType === 'touch' && id && lastTap?.id === id &&
          e.timeStamp - lastTap.time < 330 && Math.hypot(done.x - lastTap.x, done.y - lastTap.y) < 20) {
        lastTap = undefined;
        handlers.focus(id);
      } else {
        lastTap = e.pointerType === 'touch' ? { id, x: done.x, y: done.y, time: e.timeStamp } : undefined;
        handlers.pick(id);
      }
      return settle();
    }
    const decay = Math.exp(-Math.max(0, e.timeStamp - done.last) / 32);
    const vx = done.vx * decay, vy = done.vy * decay;
    if (!done.node) return coast(vx, vy);
    const node = done.node;
    const fixed = pinned.has(node.id) || e.shiftKey;
    if (fixed) {
      pinned.set(node.id, [node.x, node.y]);
      handlers.pin(node.id);
    }
    hover(undefined);
    if (motion) releaseMotion(vx, vy, fixed);
    else settle();
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) on(stage, event, release);
  on(stage, 'pointerleave', () => hover(undefined));
  on(stage, 'dblclick', e => {
    if (e.sourceCapabilities?.firesTouchEvents) return;
    const p = position(e), n = captions.fromTarget(e.target) || captions.hit(p.x, p.y) || hit(p.x, p.y);
    if (n) handlers.focus(n.id);
    else { fit(); handlers.save(); }
  });
  on(stage, 'wheel', e => {
    e.preventDefault();
    if (contacts.size) return;
    handlers.interrupt?.();
    const p = position(e);
    zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 15 : 1), -140, 140) * (e.ctrlKey ? 0.009 : 0.0025)), p.x, p.y,
      !e.ctrlKey && (e.deltaMode !== 0 || Math.abs(e.deltaY) >= 72));
  }, { passive: false });
  on(stage, 'keydown', e => {
    if (e.target !== stage || contacts.size) return;
    const dx = Number(e.key === 'ArrowLeft') - Number(e.key === 'ArrowRight');
    const dy = Number(e.key === 'ArrowUp') - Number(e.key === 'ArrowDown');
    if (dx || dy) {
      pan.x += dx * 52;
      pan.y += dy * 52;
      move();
    } else if (e.key === '=' || e.key === '+') zoom(1.3);
    else if (e.key === '-') zoom(1 / 1.3);
    else if (e.key === '0') { fit(); handlers.save(); }
    else if (e.key === 'Escape') handlers.pick('');
    else return;
    e.preventDefault();
  });
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  signal.addEventListener('abort', () => {
    observer.disconnect();
    fading?.cancel();
    layer.remove();
    cancelAnimationFrame(paintFrame);
    cancelAnimationFrame(glideFrame);
    clearTimeout(settleTimer);
  });
  resize();
  theme();
  return {
    theme, fit,
    zoom(amount) { zoom(amount, width / 2, height / 2, true); },
    highlight(id) { hover(points.get(id)); },
    updatePending(nodes) {
      if (motion) motion.refresh = true;
      for (const n of nodes) points.get(n.id).pending = n.pending;
      schedule();
    },
    labels(amount) { density = amount; schedule(); },
    snapshot() {
      const moved = order.filter(n => !pinned.has(n.id) && (n.x !== n.origin[0] || n.y !== n.origin[1]));
      const frame = [pan.x - width / 2, pan.y - height / 2, pan.k];
      return { pins: [...pinned], moved: moved.map(n => [n.id, [n.x, n.y]]), frame,
        view: auto ? offscreenView ?? null : frame };
    },
    isPinned(id) { return pinned.has(id); },
    togglePin(id) {
      const n = points.get(id);
      if (!n) return;
      endMotion();
      if (pinned.has(id)) pinned.delete(id);
      else pinned.set(id, [n.x, n.y]);
      schedule();
    },
    resetPositions() {
      endMotion();
      pinned.clear();
      for (const n of order) [n.x, n.y] = n.origin;
      fit();
    },
    select(id, center = false) {
      selected = points.get(id);
      hover(undefined);
      if (center && selected) {
        auto = false;
        zoomGoal = undefined;
        const k = Math.max(pan.k, 1.3);
        glide(width / 2 - selected.x * k, height / 2 - selected.y * k, k);
      }
      schedule();
    },
    set(graph, positions, mode, selection, restore, filtering = false) {
      lastTap = previousFocus = undefined;
      points.clear();
      cancelAnimationFrame(glideFrame);
      contacts.clear();
      dragging = pinch = undefined;
      stage.classList.remove('kg-moving');
      pinned = new Map(restore?.pins ?? []);
      const moved = new Map(restore?.moved ?? []);
      root = graph.root;
      sceneMode = mode;
      hover(undefined);
      graph.nodes.forEach((n, i) => {
        const [x, y] = pinned.get(n.id) || moved.get(n.id) || positions[i];
        const size = (n.kind === 'project' ? 9.3 : hub(n) ? 8 : n.kind === 'topic' ? 7.5 : 3.6) +
          Math.min(hub(n) ? 6 : 3.5, Math.sqrt(n.degree) * 0.82);
        points.set(n.id, { ...n, x, y, size, r: size, origin: positions[i], neighbors: [], name: shortName(n) });
      });
      edges = graph.edges.map(e => {
        const a = points.get(e.source), b = points.get(e.target);
        a.neighbors.push(b);
        b.neighbors.push(a);
        return { a, b, kind: e.kind };
      });
      order = [...points.values()].sort((a, b) => weight(b) - weight(a));
      selected = points.get(selection);
      fit();
      const camera = restore?.view || (filtering && restore?.frame);
      if (camera) {
        const [dx, dy, k] = camera;
        // Keep visible nodes anchored. A filter with all matches off screen
        // fits its results temporarily and restores the original camera later.
        const visible = order.some(n => Math.abs(dx + n.x * k) < width / 2 - 10 &&
          Math.abs(dy + n.y * k) < height / 2 - 10);
        if (visible) {
          pan = { x: width / 2 + dx, y: height / 2 + dy, k };
          auto = false;
        } else {
          auto = true;
          offscreenView = camera;
        }
      }
      schedule();
    },
  };
}
