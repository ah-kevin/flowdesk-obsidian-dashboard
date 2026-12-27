// Coordinates stay in world units. Only the worker needs the layout inputs.
const angle = Math.PI * (3 - Math.sqrt(5));

function clusters(nodes) {
  const grouped = new Map();
  for (const node of nodes) {
    const key = node.projects[0] || '';
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(node);
  }
  const groups = [...grouped.values()].sort((a, b) => b.length - a.length);
  const placed = [];
  for (const group of groups) {
    const radius = 23 * Math.sqrt(group.length) + 11;
    let best = Infinity, x = 0, y = 0;
    // Try tangent positions on the largest existing islands, filling gaps first.
    for (const island of placed.slice(0, 30)) {
      for (let i = 0; i < 24; i++) {
        const a = i * Math.PI / 12;
        const px = island.x + (island.radius + radius) * Math.cos(a);
        const py = island.y + (island.radius + radius) * Math.sin(a);
        const distance = px * px + py * py * 1.5;
        if (distance >= best || placed.some(p =>
          (p.x - px) ** 2 + (p.y - py) ** 2 < (p.radius + radius - 0.1) ** 2)) continue;
        x = px;
        y = py;
        best = distance;
      }
    }
    if (best === Infinity && placed.length) {
      x = Math.max(...placed.map(p => p.x + p.radius)) + radius;
    }
    placed.push({ x, y, radius });
    // A project card is the hub. Give its topic guides distinct bearings
    // before relaxing document links, so a popular guide cannot sink into it.
    const count = group.filter(n => n.kind === 'topic').length;
    let topic = 0;
    group.forEach((node, i) => {
      if (node.kind === 'topic') {
        const bearing = (topic++ + 0.32) * 2 * Math.PI / count;
        const reach = Math.max(74, radius * 0.79);
        node.cx = node.x = x + Math.cos(bearing) * reach;
        node.cy = node.y = y + Math.sin(bearing) * reach * 0.83;
        return;
      }
      const r = 23 * Math.sqrt(i);
      node.x = x + r * Math.cos(i * angle);
      node.y = y + r * Math.sin(i * angle);
      node.cx = x;
      node.cy = y;
    });
  }
}

function shells(nodes) {
  const rings = new Map();
  for (const node of nodes) {
    const key = node.distance ?? 0;
    if (!rings.has(key)) rings.set(key, []);
    rings.get(key).push(node);
  }
  let radius = 0;
  for (const [depth, group] of [...rings].sort(([a], [b]) => a - b)) {
    if (depth) radius += Math.max(95, Math.sqrt(group.length) * 31);
    group.forEach((node, i) => {
      const theta = -Math.PI / 2 + depth * 0.35 + i * (group.length > 12 ? angle : 2 * Math.PI / group.length);
      const r = radius + (group.length > 12 ? 29 * Math.sqrt(i) : 0);
      node.cx = node.x = r ? r * Math.cos(theta) : 0;
      node.cy = node.y = r ? r * Math.sin(theta) : 0;
    });
  }
}

// Local repulsion avoids computing every pair of nodes. Anchors preserve project
// neighborhoods when a shared document links two otherwise distinct projects.
export function layout({ nodes, edges, root, spacing = 1 }) {
  const points = nodes.map(({ id, projects, degree, kind, distance }, i) => ({
    id, projects, degree, distance, i, vx: 0, vy: 0,
    kind, size: kind === 'project' || kind === 'engineering' ? 17 : kind === 'topic' ? 13 : 7,
  }));
  const byId = new Map(points.map(node => [node.id, node]));
  const ordered = [...points].sort((a, b) => b.size - a.size || b.degree - a.degree || (a.id < b.id ? -1 : 1));
  if (root) shells(ordered);
  else clusters(ordered);
  const springs = edges.map(({ source, target, kind }) => {
    const a = byId.get(source), b = byId.get(target);
    const length = 38 + Math.sqrt(Math.max(a.degree, b.degree)) * 9;
    const tension = (kind === 'component' ? 0.04 : a.projects[0] === b.projects[0] ? 0.028 : 0.007);
    const guide = !root && (a.kind === 'topic' || b.kind === 'topic');
    return { a, b, length: guide ? Math.max(length, 100) : length, tension: guide ? tension * 0.45 : tension };
  });
  const iterations = points.length > 1000 ? 42 : 90;
  const grid = new Map();
  for (let step = 0; step < iterations; step++) {
    const cooling = 1 - step / iterations;
    for (const { a, b, length, tension } of springs) {
      const dx = b.x - a.x, dy = b.y - a.y;
      const distance = Math.sqrt(dx * dx + dy * dy) || 1;
      const force = (distance - length) * tension / distance;
      a.vx += dx * force;
      a.vy += dy * force;
      b.vx -= dx * force;
      b.vy -= dy * force;
    }
    grid.clear();
    for (const p of points) {
      const gx = Math.floor(p.x / 95), gy = Math.floor(p.y / 95);
      const key = gx + gy * 1048576;
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          const bucket = grid.get(key + i + j * 1048576);
          if (!bucket) continue;
          for (const q of bucket) {
            const dx = p.x - q.x || 0.01, dy = p.y - q.y;
            const d2 = dx * dx + dy * dy;
            if (d2 > 9025) continue;
            const d = Math.sqrt(d2);
            const labels = !root && p.size >= 13 && q.size >= 13;
            const gap = (p.size + q.size + (labels ? 61 : 18)) * spacing;
            const force = (Math.max(0, gap - d) * 0.44 + 2.7 * (1 - d / 95) * spacing) / d;
            p.vx += dx * force;
            p.vy += dy * force;
            q.vx -= dx * force;
            q.vy -= dy * force;
          }
        }
      }
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(p);
    }
    for (const p of points) {
      const gravity = root ? 0.095 : p.kind === 'topic' ? 0.4 : p.kind === 'project' ? 0.24 : p.kind === 'engineering' ? 0.15 : 0.023;
      if (p.id === root) continue;
      p.vx = (p.vx + (p.cx - p.x) * gravity) * 0.58;
      p.vy = (p.vy + (p.cy - p.y) * gravity) * 0.58;
      const rate = Math.min(cooling * 1.8, 1, 12 / (Math.hypot(p.vx, p.vy) || 1));
      p.x += p.vx * rate;
      p.y += p.vy * rate;
    }
  }
  // A shallow row of tightly coupled projects otherwise collapses into a strip.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  const aspect = (maxX - minX || 1) / (maxY - minY || 1);
  const stretch = points.length < 4 || root ? 1 : Math.min(1.65, Math.max(0.75, aspect / 1.28));
  return points.map(p => [p.x, p.y * stretch]);
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = ({ data }) => self.postMessage(layout(data));
}

// Run springs only around the grabbed node. Displacements are relative to the
// current layout, so touching a node does not restart the global simulation.
export function dragNetwork(handle, pins, zoom, reduced = false, order = []) {
  const bodies = new Map();
  function add(node, depth) {
    if (bodies.has(node) || (depth && pins.has(node.id))) return;
    bodies.set(node, { node, depth, x: node.x, y: node.y, vx: 0, vy: 0, links: [] });
  }
  add(handle, 0);
  if (!reduced) {
    for (const body of bodies.values()) {
      if (body.depth === 2 || bodies.size >= 100) break;
      // Stop at a busy intermediate hub: its unrelated branches must stay put.
      if (body.depth && body.node.neighbors.length > 12) continue;
      for (const other of body.node.neighbors) {
        if (bodies.size >= 100) break;
        add(other, body.depth + 1);
      }
    }
  }
  const grip = bodies.get(handle);
  for (const body of bodies.values()) {
    if (!body.depth) continue;
    // Motion propagates outwards. A shared project must not pull the entire
    // workspace along when one of its documents moves.
    body.links = [...new Set(body.node.neighbors)].map(n => bodies.get(n))
      .filter(other => other && other.depth < body.depth)
      .map(other => ({ other, length: Math.hypot(other.x - body.x, other.y - body.y) }));
  }
  // Index only stationary points once. The render layer and its edge list stay
  // unchanged until the gesture ends, including when we cross another cluster.
  const grid = new Map();
  // Radii include the scene zoom already; convert the collision distance to world units.
  const maxRadius = order.reduce((r, n) => Math.max(r, n.r), 17);
  const cell = (2 * maxRadius + 2) / zoom;
  const keyOf = (x, y) => x * 65536 + y;
  for (const n of reduced ? [] : order) {
    if (bodies.has(n)) continue;
    const key = keyOf(Math.floor(n.x / cell), Math.floor(n.y / cell));
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(n);
  }
  let held = true, elapsed = 0, stopped = false, locked = false;
  function cancel() {
    stopped = true;
    for (const p of bodies.values()) {
      p.node.x = p.x;
      p.node.y = p.y;
    }
  }
  let goalX = grip.x, goalY = grip.y;
  function release(vx, vy, fixed) {
    held = false;
    locked = fixed;
    if (fixed || reduced) return;
    // The drop is a new anchor. Only tension left in the incident edges
    // pulls it back; a sideways swing with slack can stay where it lands.
    goalX = handle.x;
    goalY = handle.y;
    let fx = 0, fy = 0;
    for (const n of handle.neighbors) {
      const other = bodies.get(n) || n;
      const rest = Math.hypot(grip.x - other.x, grip.y - other.y);
      const dx = n.x - handle.x, dy = n.y - handle.y;
      const d = Math.hypot(dx, dy);
      const tension = Math.max(0, d - rest) / (d || 1);
      fx += dx * tension;
      fy += dy * tension;
    }
    // Small adjustments keep their precision. Long pulls carry more stored
    // energy, but the spring must not undo a deliberate repositioning.
    const travel = Math.hypot(handle.x - grip.x, handle.y - grip.y) * zoom;
    const response = 0.58 * travel / (travel + 28);
    const pull = Math.min(response / (handle.neighbors.length || 1), 85 / (Math.hypot(fx, fy) * zoom || 1));
    goalX += fx * pull;
    goalY += fy * pull;
    const momentum = Math.min(0.36, 510 / (Math.hypot(vx, vy) || 1)) / zoom;
    grip.vx = vx * momentum;
    grip.vy = vy * momentum;
  }
  function separate(p, other) {
    const n = p.node;
    const dx = n.x - other.x, dy = n.y - other.y;
    const gap = (n.r + other.r + 2) / zoom;
    if (dx * dx + dy * dy >= gap * gap) return;
    const b = bodies.get(other);
    // At overview zoom existing positions may be denser than the drawn radii.
    // Do not push a whole neighborhood apart on the first frame.
    const origin = b || other;
    const clearance = Math.min(gap, Math.hypot(p.x - origin.x, p.y - origin.y) || gap);
    const d = Math.hypot(dx, dy);
    if (d >= clearance) return;
    const ux = d ? dx / d : 0, uy = d ? dy / d : 1;
    const share = b && (b !== grip || (!held && !locked)) ? 0.5 : 0;
    const push = clearance - d;
    n.x += ux * push * (1 - share);
    n.y += uy * push * (1 - share);
    // Drop inward velocity at contact. Tangential movement remains free.
    const inward = Math.min(0, p.vx * ux + p.vy * uy);
    p.vx -= ux * inward;
    p.vy -= uy * inward;
    if (share) {
      other.x -= ux * push * share;
      other.y -= uy * push * share;
    }
  }
  function integrate(dt) {
    for (const p of bodies.values()) {
      if (p === grip && (held || locked)) continue;
      const n = p.node;
      p.previousX = n.x;
      p.previousY = n.y;
      let tx = goalX, ty = goalY;
      if (p.depth) {
        tx = p.x;
        ty = p.y;
        const coupling = (p.depth === 1 ? 0.48 : 0.32) / (1 + Math.sqrt(n.degree || 0) * 0.085);
        for (const { other, length } of p.links) {
          const dx = other.node.x - other.x, dy = other.node.y - other.y;
          const weight = coupling / (p.links.length * (1 + Math.hypot(dx, dy) * zoom / 490));
          // A stretched link pulls more along its own axis than across it.
          const rx = other.node.x - p.x, ry = other.node.y - p.y;
          const distance = Math.hypot(rx, ry);
          const stretch = distance > 0 ? (distance - length) / distance : 0;
          tx += (dx * 0.55 + rx * stretch * 0.55) * weight;
          ty += (dy * 0.55 + ry * stretch * 0.55) * weight;
        }
        // Keep nearby nodes clear of the pointer, including on direction changes.
        const dx = n.x - handle.x, dy = n.y - handle.y;
        const gap = Math.min((n.r + handle.r + 7) / zoom, Math.hypot(p.x - grip.x, p.y - grip.y));
        const dist = Math.hypot(dx, dy);
        if (dist < gap) {
          const push = 2.4 * (gap - dist) / (dist || 1);
          tx += dx * push;
          ty += dy * push;
        }
      }
      const stiffness = p === grip ? 205 : p.depth === 2 ? 190 : 310;
      const damping = p === grip ? 19 : p.depth === 2 ? 22 : 26;
      p.vx += ((tx - n.x) * stiffness - p.vx * damping) * dt;
      p.vy += ((ty - n.y) * stiffness - p.vy * damping) * dt;
      n.x += p.vx * dt;
      n.y += p.vy * dt;
    }
    for (const p of bodies.values()) {
      if (p === grip && (held || locked)) continue;
      const n = p.node;
      const x = Math.floor(n.x / cell), y = Math.floor(n.y / cell);
      for (let i = x - 1; i <= x + 1; i++) {
        for (let j = y - 1; j <= y + 1; j++) {
          const bucket = grid.get(keyOf(i, j));
          if (bucket) for (const wall of bucket) separate(p, wall);
        }
      }
      for (const other of bodies.values()) {
        if (other === p) break;
        separate(p, other.node);
      }
    }
    // A wall may balance the spring indefinitely. Stop on actual motion,
    // not on the remaining force pushing against it.
    let travel = 0;
    for (const p of bodies.values()) {
      if (p === grip && (held || locked)) continue;
      travel = Math.max(travel, Math.abs(p.node.x - p.previousX), Math.abs(p.node.y - p.previousY));
    }
    return travel * zoom / dt;
  }
  function step(ms) {
    if (reduced || stopped) return false;
    if (!held) elapsed += ms;
    const dt = Math.min(50, Math.max(1, ms)) / 1000;
    const steps = Math.ceil(dt * 120);
    let speed = 0;
    for (let i = 0; i < steps; i++) speed = Math.max(speed, integrate(dt / steps));
    stopped = !held && (speed <= 1.4 || elapsed >= 760);
    return !stopped && speed > 1.4;
  }
  return { handle, moving: new Set(bodies.keys()), release, cancel, step };
}
