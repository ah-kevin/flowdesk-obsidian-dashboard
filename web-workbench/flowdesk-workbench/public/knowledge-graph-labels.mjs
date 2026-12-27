// Keep a small set of selectable labels in screen coordinates. The graph can
// move under them without scaling text bitmaps or changing hit targets.
const hub = n => n.kind === 'project' || n.kind === 'engineering';
const primary = n => hub(n) || n.kind === 'topic';
const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
const priority = n => (n.kind === 'topic' ? 500 : hub(n) ? (n.degree >= 20 ? 600 : 300) :
  n.pending ? 250 : 0) + Math.min(90, n.degree);

function position(n, w, width, height, occupied, points, key, previous) {
  const { sx, sy, r } = n;
  const gap = r + 5;
  const places = [[-w / 2, gap], [-w / 2, -gap - 22], [gap, -11], [-gap - w, -11]];
  // Keep the text under the pointer while emphasis changes.
  if (previous) places.unshift([previous.dx, previous.dy]);
  if (key) {
    const right = sx > width / 2;
    for (const offset of [7, -23, 25, -42, 49, -65]) {
      for (const positive of [right, !right]) {
        places.push([positive ? gap + 6 : -gap - 6 - w, offset]);
      }
    }
    for (const y of [gap + 23, -gap - 45, gap + 46, -gap - 68]) places.push([-w / 2, y]);
  }
  let chosen, best = Infinity;
  for (const [dx, dy] of places) {
    const x = clamp(sx + dx, 5, width - w - 5), y = sy + dy;
    if (y < 5 || y + 22 > height - 5 || x + w > width - 5) continue;
    if (y < 39 && x < 198 || x + w > width - 64 && y + 22 > height - 164) continue;
    if (occupied.some(b => x < b.x + b.w + 6 && x + w + 6 > b.x && y < b.y + 25 && y + 25 > b.y)) continue;
    const xGap = clamp(sx, x, x + w) - sx, yGap = clamp(sy, y, y + 22) - sy;
    const dist = Math.hypot(xGap, yGap);
    if (dist < r - 1) continue;
    let score = dist - r;
    for (const p of points) {
      if (n === p || p.sx + p.r < x || p.sx - p.r > x + w || p.sy + p.r < y || p.sy - p.r > y + 22) continue;
      if (!key || primary(p) || p.pending) { score = Infinity; break; }
      score += 18;
    }
    if (score < best) {
      best = score;
      chosen = { n, x, y, w, dx: x - sx, dy, dist, xGap, yGap };
      if (score <= 6 || (previous && dx === previous.dx && dy === previous.dy && score < 23)) break;
    }
  }
  return chosen;
}

export function placeLabels(ctx, order, focus, near, width, height, zoom, density, old) {
  if (!density && !focus) return [];
  const visible = order.filter(n => n.sx >= 0 && n.sx <= width && n.sy >= 0 && n.sy <= height);
  const out = [];
  const candidates = visible.filter(n => !focus || near.has(n)).sort((a, b) =>
    Number(b === focus) - Number(a === focus) || priority(b) - priority(a));
  const limit = Math.ceil(width * height / 24500 * density);
  const overview = order.length > 220 && zoom < 0.95 && !focus;
  const budget = overview ? Math.min(limit, 19) : limit;
  for (const n of candidates) {
    if (n !== focus && out.length >= budget) break;
    const key = primary(n) || n === focus;
    if (!key && !n.pending && (overview || (!focus && zoom < 0.83))) continue;
    const strong = n === focus || hub(n);
    const size = strong ? 13 : key ? 12.5 : 12;
    ctx.font = (key ? '600 ' : '400 ') + size + 'px -apple-system, "PingFang SC", sans-serif';
    const max = Math.min(width * 0.65, n === focus ? 268 : key ? (overview ? 129 : 216) :
      zoom > 1.65 ? 175 : 116);
    const textWidth = ctx.measureText(n.name).width;
    const w = Math.ceil(Math.min(textWidth, max)) + 15;
    const previous = old?.get(n);
    if (n === focus && previous?.live && (previous.key || previous.el.matches?.(':hover'))) {
      const x = n.sx + previous.dx, y = n.sy + previous.dy;
      if (x > 0 && y > 0 && x + previous.w < width && y + 22 < height) {
        out.push({ ...previous, x, y, key: true });
        continue;
      }
    }
    const preferred = previous?.w === w ? previous : null;
    const place = position(n, w, width, height, out, visible, key, preferred);
    if (place) out.push({ ...place, size, clipped: textWidth > max, key });
  }
  return out;
}

export function createLabels(stage, ctx, pick, signal) {
  const container = document.createElement('div');
  container.className = 'kg-captions';
  stage.append(container);
  const entries = new Map();
  let ordered = [];
  const owners = new WeakMap();
  function fromTarget(target) {
    const entry = owners.get(target);
    return entry?.live && !entry.occluded ? entry.n : undefined;
  }
  function mount(n) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = n.name;
    el.className = 'kg-caption';
    el.dataset.kind = n.kind;
    el.setAttribute('aria-label', '图谱节点 · ' + n.title);
    const entry = { n, el, live: true };
    owners.set(el, entry);
    entries.set(n, entry);
    container.append(el);
    return entry;
  }
  container.addEventListener('click', e => {
    const n = fromTarget(e.target);
    if (n && e.detail === 0) pick(n.id);
  }, { signal });
  function frame(camera, dragging = false) {
    // Layout is fixed during motion. Temporarily hide crossing captions in
    // priority order so the grabbed title stays legible and under the pointer.
    const occupied = [];
    for (const row of ordered) {
      const { el, n, dx, dy, key } = row;
      const x = Math.round(camera.x + n.x * camera.k + dx);
      const y = Math.round(camera.y + n.y * camera.k + dy);
      row.x = x;
      row.y = y;
      const hidden = occupied.some(b => x < b.x + b.w + 3 && x + row.w + 3 > b.x && Math.abs(b.y - y) < 23);
      if (hidden !== row.occluded) {
        row.occluded = hidden;
        el.style.visibility = hidden ? 'hidden' : 'visible';
      }
      if (row.leader) row.leader.hidden = hidden;
      if (hidden) continue;
      occupied.push(row);
      el.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)';
      if (row.leader) row.leader.style.transform = 'translate3d(' + (x - dx) + 'px,' +
        (y - dy) + 'px,0) rotate(' + row.angle + 'rad)';
      const alpha = key || n.pending ? 1 : dragging ? 0.45 : clamp((camera.k - 0.53) / 0.42, 0.22, 0.91);
      el.style.opacity = String(alpha);
    }
  }
  function update(order, focus, near, w, h, camera, density) {
    const labels = placeLabels(ctx, order, focus, near, w, h, camera.k, density, entries);
    const shown = new Set(labels.map(p => p.n));
    for (const [n, row] of entries) {
      if (!row.live || shown.has(n)) continue;
      row.live = false;
      row.el.disabled = true;
      row.el.style.opacity = '0';
      row.leader?.remove();
      row.leader = null;
      row.timer = setTimeout(() => { row.el.remove(); entries.delete(n); }, 150);
    }
    ordered = [];
    for (const label of labels) {
      const { n, size, dist, xGap, yGap } = label;
      const row = entries.get(n) || mount(n);
      ordered.push(row);
      clearTimeout(row.timer);
      Object.assign(row, label, { live: true });
      const el = row.el;
      el.disabled = false;
      el.style.width = row.w + 'px';
      el.style.fontSize = size + 'px';
      el.classList.toggle('is-key', label.key);
      el.classList.toggle('is-focus', n === focus);
      if (dist > n.r + 9) {
        if (!row.leader) {
          row.leader = document.createElement('i');
          container.prepend(row.leader);
        }
        row.angle = Math.atan2(yGap, xGap);
        row.leader.style.width = dist + 'px';
        row.leader.style.borderLeftWidth = n.r + 1 + 'px';
      } else {
        row.leader?.remove();
        row.leader = null;
      }
    }
  }
  signal.addEventListener('abort', () => {
    for (const row of entries.values()) clearTimeout(row.timer);
    container.remove();
  });
  return {
    update, frame, fromTarget,
    clipped(n) { return entries.get(n)?.clipped; },
    hit(x, y) {
      for (const row of entries.values()) {
        if (row.live && !row.occluded && x >= row.x && x < row.x + row.w && y >= row.y && y < row.y + 22) return row.n;
      }
    },
  };
}
