type PlotNode = { path: string; label: string; kind: "project" | "doc" | "plan" | "research" };
export type Direction = "all" | "in" | "out";
type PlotSpec = {
  nodes: PlotNode[];
  edges: Array<{ from: string; to: string }>;
  center: string;
  selected: string;
  direction?: Direction;
  onSelect: (path: string) => void;
};
type Point = PlotNode & { x: number; y: number; radius: number; neighbors: Set<Point> };
type Box = { x: number; y: number; w: number; h: number; point: Point };

const light = { project: "#416cc5", doc: "#178069", plan: "#af6718", research: "#674ccb" };
const dark = { project: "#94b4ff", doc: "#6ed4bb", plan: "#f1b76b", research: "#b3a0ff" };
const nodeLimit = 120;
const edgeLimit = 480;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

function localGraph(spec: PlotSpec) {
  const nodes = new Map<string, Point>();
  function add(node?: PlotNode) {
    if (node && !nodes.has(node.path)) {
      nodes.set(node.path, { ...node, x: 0, y: 0, radius: 0, neighbors: new Set() });
    }
  }
  add(spec.nodes.find(n => n.path === spec.center) ?? spec.nodes[0]);
  if (spec.nodes.length > nodeLimit) add(spec.nodes.find(n => n.path === spec.selected));
  let truncated = false;
  for (const node of spec.nodes) {
    if (nodes.size === nodeLimit && !nodes.has(node.path)) {
      truncated = true;
      break;
    }
    add(node);
  }
  const edges: [Point, Point][] = [];
  const outgoing = new Map<Point, Set<Point>>();
  for (const edge of spec.edges) {
    const a = nodes.get(edge.from), b = nodes.get(edge.to);
    if (!a || !b || a === b || outgoing.get(a)?.has(b)) continue;
    if (edges.length === edgeLimit) {
      truncated = true;
      break;
    }
    if (!outgoing.has(a)) outgoing.set(a, new Set());
    outgoing.get(a)!.add(b);
    a.neighbors.add(b);
    b.neighbors.add(a);
    edges.push([a, b]);
  }
  return { nodes, edges, truncated };
}

// Keep the first ring readable and place more distant nodes beside their nearest parent.
function layout(center: Point, points: Point[]) {
  const others = points.slice(1);
  const order = new Map([...center.neighbors].map((n, i) => [n, i]));
  const parent = (n: Point) => Math.min(...[...n.neighbors].map(p => order.get(p) ?? nodeLimit), nodeLimit);
  others.sort((a, b) => Number(order.has(b)) - Number(order.has(a)) || parent(a) - parent(b));
  const positions = new Map<Point, [number, number]>([[center, [0, 0]]]);
  const rings: Point[][] = [];
  while (others.length) {
    const capacity = (rings.length + 1) * 10;
    const size = rings.length === 0 && order.size ? order.size : capacity;
    rings.push(others.splice(0, Math.min(size, capacity)));
  }
  rings.forEach((ring, i) => {
    const radius = rings.length === 2 && i === 0 ? .6 : (i + 1) / rings.length;
    ring.forEach((point, j) => {
      const angle = 2 * Math.PI * j / ring.length - (ring.length === 2 ? 0 : Math.PI / 2) + i * 0.17;
      positions.set(point, [radius * Math.cos(angle), radius * Math.sin(angle)]);
    });
  });
  return positions;
}

// Resolve CSS on an HTML element before using it on a canvas. An unparseable
// fillStyle assignment silently reuses the previous paint (often a node color).
function paint(ctx: CanvasRenderingContext2D, value: string | undefined, fallback: string) {
  ctx.fillStyle = fallback;
  if (value && value !== "transparent" && value !== "rgba(0, 0, 0, 0)") ctx.fillStyle = value;
  return ctx.fillStyle;
}

/** Remove repetitive filing prefixes only on the graph, retaining distinct titles. */
export function compactLabels(nodes: PlotNode[]): Map<string, string> {
  const prefix = /^([A-Za-z][A-Za-z0-9.]*)(?:\s+|\s*[-·_]\s*)/;
  const names = nodes.map(n => n.kind === "project" ? n.label :
    n.label.replace(/^\d{4}-\d{2}-\d{2}[-_ ]+/, "") || n.label);
  const counts = new Map<string, number>();
  for (const name of names) {
    const key = name.match(prefix)?.[1] ?? name;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const shortened = names.map((name, i) => {
    const match = name.match(prefix);
    if (!match || nodes[i].kind === "project" || (counts.get(match[1]) ?? 0) < 2) return name;
    const tail = name.slice(match[0].length).trim();
    return tail.length >= 4 ? tail : name;
  });
  const result = new Map<string, string>();
  nodes.forEach((n, i) => {
    const unique = shortened.indexOf(shortened[i]) === shortened.lastIndexOf(shortened[i]);
    result.set(n.path, unique ? shortened[i] : n.label);
  });
  return result;
}

function fitLabel(ctx: CanvasRenderingContext2D, label: string, width: number) {
  if (label.length <= 128 && ctx.measureText(label).width <= width) return label;
  const chars = Array.from(label.slice(0, 128));
  // Many similarly named notes differ only in their last words.
  const abridge = (keep: number) => {
    const tail = Math.floor(keep * .4);
    return chars.slice(0, keep - tail).join("") + "…" + (tail ? chars.slice(-tail).join("") : "");
  };
  let lo = 0, hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(abridge(mid)).width <= width) lo = mid;
    else hi = mid - 1;
  }
  return abridge(lo);
}

function lineBreaks(ctx: CanvasRenderingContext2D, text: string, limit: number, wrap: boolean) {
  if (wrap && text.length < 64 && ctx.measureText(text).width > limit && ctx.measureText(text).width <= limit * 2) {
    const chars = Array.from(text);
    let best: string[] | undefined;
    let score = Infinity;
    for (let i = 2; i < chars.length - 1; i++) {
      if (/[A-Za-z0-9]/.test(chars[i - 1]) && /[A-Za-z0-9]/.test(chars[i])) continue;
      const first = chars.slice(0, i).join("").trim(), second = chars.slice(i).join("").trim();
      if (/^[-、，。·）]/.test(second) || !first || !second) continue;
      const w1 = ctx.measureText(first).width, w2 = ctx.measureText(second).width;
      const cost = Math.abs(w1 - w2) + (/[\s-]/.test(chars[i - 1] + chars[i]) ? 0 : 15);
      if (w1 <= limit && w2 <= limit && cost < score) {
        best = [first, second];
        score = cost;
      }
    }
    if (best) return best;
  }
  return [fitLabel(ctx, text, limit)];
}

function overlaps(a: Box, b: Box) {
  return a.x < b.x + b.w + 2 && b.x < a.x + a.w + 2 && a.y < b.y + b.h + 1 && b.y < a.y + a.h + 1;
}

export function mountKnowledgePlot(container: HTMLElement, spec: PlotSpec) {
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  const canvas = doc.createElement("canvas");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;cursor:grab;touch-action:none";
  const context = canvas.getContext?.("2d");
  const { nodes, edges, truncated } = localGraph(spec);
  const points = [...nodes.values()];
  const center = points[0];
  if (!context || !center) {
    const message = doc.createElement("div");
    message.style.cssText = "position:absolute;inset:0;display:grid;place-items:center;color:var(--text-muted)";
    message.textContent = !center ? "暂无关联资料" : "当前环境不支持图谱";
    container.appendChild(message);
    return { destroy: () => message.remove(), zoom(_factor: number) {}, select(_path: string) {return false;}, reset() {}, filter(_direction: Direction) {} };
  }
  const ctx = context;
  const positions = layout(center, points);
  const captions = compactLabels(points);
  let direction = spec.direction ?? "all";
  const tip = doc.createElement("div");
  tip.style.cssText = "position:absolute;pointer-events:none;z-index:3;max-width:min(270px,90%);overflow-wrap:anywhere;max-height:45%;overflow:hidden;padding:5px 9px;font-size:12px;border-radius:6px;background:var(--background-primary,#fff);color:var(--text-normal,#222);box-shadow:0 2px 12px #0003";
  tip.hidden = true;
  canvas.tabIndex = 0;
  container.appendChild(canvas);
  container.appendChild(tip);
  let width = 0, height = 0, scale = 1, dx = 0, dy = 0;
  let selected = nodes.get(spec.selected) ?? center;
  let hover: Point | undefined;
  let drag: { id: number; x: number; y: number; dx: number; dy: number; point?: Point; moved: boolean } | undefined;
  let labels: Box[] = [];
  let frame = 0, destroyed = false;

  function draw() {
    frame = 0;
    if (destroyed || !width || !height) return;
    const small = width < 450 || height < 320;
    const focus = direction === "all" ? hover ?? selected : selected;
    const theme = container.closest?.('[data-theme="dark"],[data-theme="light"],.theme-dark,.theme-light,[data-dark]');
    const night = theme?.getAttribute("data-theme") === "dark" || theme?.classList.contains("theme-dark") || theme?.hasAttribute("data-dark");
    const colors = night ? dark : light;
    const css = win?.getComputedStyle?.(tip);
    const bg = paint(ctx, css?.backgroundColor, night ? "#1d1e25" : "#ffffff");
    const text = paint(ctx, css?.color, night ? "#f0eff6" : "#212330");
    const compact = points.length <= 12;
    const rx = Math.max(1, Math.min(width / 2 - (small ? 38 : 72), height * .73));
    const ry = Math.max(1, Math.min(height / 2 - (small ? (compact ? 49 : 35) : 58), width * .55));
    ctx.clearRect(0, 0, width, height);
    for (const [p, [u, v]] of positions) {
      p.x = width / 2 + dx + u * rx * scale;
      p.y = height / 2 + dy + v * ry * scale;
      const base = points.length > 35 ? 2.4 : small ? 4 : 6;
      p.radius = p === center ? (small ? 8 : 11) : Math.min(base + Math.sqrt(p.neighbors.size) * .65, small ? 7 : 10);
    }
    const quiet = !hover && focus === center && direction === "all";
    for (const [a, b] of edges) {
      const x = b.x - a.x, y = b.y - a.y, d = Math.hypot(x, y);
      if (d <= a.radius + b.radius) continue;
      const active = (a === focus && direction !== "in") || (b === focus && direction !== "out");
      ctx.strokeStyle = active ? colors[focus.kind] : night ? "#989cb9" : "#9397b4";
      ctx.lineWidth = active ? 1.3 : .9;
      ctx.globalAlpha = active ? (quiet ? .56 : .87) : compact ? .25 : .14;
      ctx.beginPath();
      const ux = x / d, uy = y / d;
      ctx.moveTo(a.x + ux * a.radius, a.y + uy * a.radius);
      ctx.lineTo(b.x - ux * b.radius, b.y - uy * b.radius);
      if (d > a.radius + b.radius + 19 && active && (compact || !quiet)) {
        const endX = a.x + ux * (d * .64), endY = a.y + uy * (d * .64);
        ctx.moveTo(endX - ux * 5 + uy * 3, endY - uy * 5 - ux * 3);
        ctx.lineTo(endX, endY);
        ctx.lineTo(endX - ux * 5 - uy * 3, endY - uy * 5 + ux * 3);
      }
      ctx.stroke();
    }
    const visible = points.filter(p => p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height);
    const priority = (p: Point) => p === focus ? 500 : p === center ? 400 : p === selected ? 300 :
      (focus.neighbors.has(p) ? 150 : 0) + p.neighbors.size;
    visible.sort((a, b) => priority(b) - priority(a));
    const occupied: Box[] = [];
    for (const p of visible.slice().reverse()) {
      const r = p.radius;
      occupied.push({ x: p.x - r, y: p.y - r, w: 2 * r, h: 2 * r, point: p });
      ctx.fillStyle = colors[p.kind];
      if (p === center || p === selected || p === hover) {
        ctx.globalAlpha = .16;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 6, 0, 2 * Math.PI);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, 2 * Math.PI);
      ctx.fill();
      ctx.strokeStyle = bg;
      ctx.lineWidth = r > 6 ? 2 : 1;
      ctx.stroke();
    }
    labels = [];
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    const bottom = height - (truncated ? 22 : 3);
    for (const p of visible) {
      if (labels.length >= (small ? 10 : 60)) break;
      const main = p === center || p === selected || p === hover;
      const size = (small ? 12 : 13) + Number(main);
      ctx.font = (main ? "600 " : "450 ") + size + "px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
      const label = (small && scale < 1.6 ? captions.get(p.path) : p.label) || p.path;
      const lines = lineBreaks(ctx, label, Math.min(small ? 122 : 212, width * .39), compact || main);
      if (placeLabel(p, lines, size, main)) continue;
      // A narrow gap can still fit one identifying line when wrapping fails.
      if (compact || main) placeLabel(p, [fitLabel(ctx, label, Math.min(86, width * .29))], size, main);
    }
    function placeLabel(p: Point, lines: string[], size: number, main: boolean) {
      const w = Math.max(...lines.map(line => ctx.measureText(line).width)) + 8;
      const lineHeight = size + 3, h = lines.length * lineHeight + 3;
      const gap = p.radius + 4;
      const vertical = [[p.x - w / 2, p.y + gap], [p.x - w / 2, p.y - gap - h]];
      if (p.y < height / 3) vertical.reverse();
      const candidates = [...vertical, [p.x + gap, p.y - h / 2], [p.x - gap - w, p.y - h / 2]];
      for (const [left, top] of candidates) {
        const x = clamp(left, 3, width - w - 3), y = clamp(top, 3, bottom - h);
        const box = { x, y, w, h, point: p };
        if (occupied.some(other => overlaps(box, other))) continue;
        ctx.globalAlpha = .94;
        ctx.fillStyle = bg;
        ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = 1;
        ctx.fillStyle = main ? colors[p.kind] : text;
        lines.forEach((line, i) => ctx.fillText(line, x + w / 2, y + 2 + (i + .5) * lineHeight));
        labels.push(box);
        occupied.push(box);
        return true;
      }
      return false;
    }
    if (truncated) {
      ctx.font = "11px sans-serif";
      ctx.fillStyle = text;
      ctx.fillText(`仅显示 ${points.length} 个节点 · ${edges.length} 条链接`, width / 2, height - 11);
    }
  }

  function schedule() {
    if (destroyed || frame) return;
    if (win?.requestAnimationFrame) frame = win.requestAnimationFrame(draw);
    else draw();
  }
  function resize() {
    width = container.clientWidth;
    height = container.clientHeight;
    if (!width || !height) return;
    const ratio = Math.min(win?.devicePixelRatio || 1, 2, 4096 / Math.max(width, height));
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    schedule();
  }
  function locate(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const label = labels.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
    if (label) return label.point;
    let nearest: Point | undefined, distance = Infinity;
    for (const p of points) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= Math.max(8, p.radius + 3) && d < distance) {
        nearest = p;
        distance = d;
      }
    }
    return nearest;
  }
  function clearHover() {
    const changed = Boolean(hover);
    hover = undefined;
    if (changed) schedule();
    tip.hidden = true;
    canvas.style.cursor = drag ? "grabbing" : "grab";
  }
  function select(path: string) {
    const p = nodes.get(path);
    if (!p || destroyed) return false;
    selected = p;
    canvas.setAttribute("aria-label", "局部图谱，已选 " + (p.label || path) + "。方向键选择，正负号缩放，0 重置");
    schedule();
    return true;
  }
  function choose(point: Point) {
    select(point.path);
    spec.onSelect(point.path);
  }
  function reset() {
    dx = dy = 0;
    scale = 1;
    clearHover();
    schedule();
  }
  function zoom(factor: number, x = width / 2, y = height / 2) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const next = clamp(scale * factor, .45, 6);
    dx += (x - width / 2 - dx) * (1 - next / scale);
    dy += (y - height / 2 - dy) * (1 - next / scale);
    scale = next;
    clearHover();
    schedule();
  }
  canvas.onpointerdown = e => {
    if (drag || e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx, dy, point: locate(e), moved: false };
    canvas.setPointerCapture?.(e.pointerId);
    clearHover();
  };
  canvas.onpointermove = e => {
    if (drag) {
      if (drag.id !== e.pointerId) return;
      const x = e.clientX - drag.x, y = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(x, y) < 5) return;
      drag.moved = true;
      dx = drag.dx + x;
      dy = drag.dy + y;
      schedule();
      return;
    }
    const p = locate(e);
    if (!p) return clearHover();
    if (p !== hover) {
      hover = p;
      canvas.style.cursor = "pointer";
      tip.textContent = p.label || p.path;
      tip.hidden = false;
      schedule();
    }
    const rect = canvas.getBoundingClientRect();
    tip.style.left = clamp(e.clientX - rect.left + 12, 2, width - tip.offsetWidth - 2) + "px";
    const y = e.clientY - rect.top;
    const top = y > tip.offsetHeight + 14 ? y - tip.offsetHeight - 12 : y + 12;
    tip.style.top = clamp(top, 2, height - tip.offsetHeight - 2) + "px";
  };
  canvas.onpointerup = e => {
    if (!drag || drag.id !== e.pointerId) return;
    const { point, moved, x, y } = drag;
    drag = undefined;
    clearHover();
    if (point && !moved && Math.hypot(e.clientX - x, e.clientY - y) < 5) choose(point);
  };
  canvas.onpointercancel = canvas.onlostpointercapture = e => {
    if (drag?.id === e.pointerId) drag = undefined;
    clearHover();
  };
  canvas.onpointerleave = clearHover;
  canvas.onwheel = e => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    zoom(Math.exp(clamp(-e.deltaY * .002, -1, 1)), e.clientX - rect.left, e.clientY - rect.top);
  };
  canvas.onkeydown = e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "0") reset();
    else if (e.key === "+" || e.key === "=") zoom(1.2);
    else if (e.key === "-") zoom(1 / 1.2);
    else if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
      const step = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
      const p = points[(points.indexOf(selected) + step + points.length) % points.length];
      if (p.x < 15 || p.x > width - 15 || p.y < 15 || p.y > height - 15) reset();
      clearHover();
      choose(p);
    } else return;
    e.preventDefault();
  };

  const observer = win?.ResizeObserver ? new win.ResizeObserver(resize) : null;
  if (observer) observer.observe(container);
  else win?.addEventListener?.("resize", resize);
  const theme = win?.MutationObserver ? new win.MutationObserver(schedule) : null;
  for (const el of [doc.body, doc.documentElement, container.closest?.("[data-theme]")]) {
    if (el) theme?.observe(el, { attributes: true, attributeFilter: ["class", "data-theme", "data-dark"] });
  }
  resize();
  select(selected.path);
  return {
    zoom: (factor: number) => zoom(factor), reset, select,
    filter(value: Direction) { direction = value; schedule(); },
    destroy() {
      destroyed = true;
      if (frame) win?.cancelAnimationFrame(frame);
      observer?.disconnect();
      if (!observer) win?.removeEventListener?.("resize", resize);
      theme?.disconnect();
      canvas.onpointerdown = canvas.onpointermove = canvas.onpointerup = null;
      canvas.onpointercancel = canvas.onlostpointercapture = canvas.onpointerleave = null;
      canvas.onwheel = canvas.onkeydown = null;
      canvas.remove();
      tip.remove();
    },
  };
}
