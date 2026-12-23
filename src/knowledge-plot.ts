type PlotNode = { path: string; label: string; kind: "project" | "doc" | "plan" | "research" };
type PlotSpec = {
  nodes: PlotNode[];
  edges: Array<{ from: string; to: string }>;
  center: string;
  selected: string;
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
    const radius = (i + 1) / rings.length;
    ring.forEach((point, j) => {
      const angle = 2 * Math.PI * j / ring.length - (ring.length === 2 ? 0 : Math.PI / 2) + i * 0.17;
      positions.set(point, [radius * Math.cos(angle), radius * Math.sin(angle)]);
    });
  });
  return positions;
}

function fitLabel(ctx: CanvasRenderingContext2D, label: string, width: number) {
  if (label.length <= 128 && ctx.measureText(label).width <= width) return label;
  const chars = Array.from(label.slice(0, 128));
  let lo = 0, hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(chars.slice(0, mid).join("") + "…").width <= width) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join("") + "…";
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
    return { destroy: () => message.remove(), zoom(_factor: number) {}, select(_path: string) {}, reset() {} };
  }
  const ctx = context;
  const positions = layout(center, points);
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
    const focus = hover ?? selected;
    const theme = container.closest?.('[data-theme="dark"],[data-theme="light"],.theme-dark,.theme-light,[data-dark]');
    const night = theme?.getAttribute("data-theme") === "dark" || theme?.classList.contains("theme-dark") || theme?.hasAttribute("data-dark");
    const colors = night ? dark : light;
    const css = win?.getComputedStyle?.(container);
    const bg = css?.getPropertyValue("--background-primary").trim() || (night ? "#1d1e25" : "#fff");
    const text = css?.getPropertyValue("--text-normal").trim() || (night ? "#f0eff6" : "#212330");
    const margin = small ? 34 : 54;
    const rx = Math.max(1, Math.min(width / 2 - margin, height * .7));
    const ry = Math.max(1, Math.min(height / 2 - margin, width * .52));
    ctx.clearRect(0, 0, width, height);
    for (const [p, [u, v]] of positions) {
      p.x = width / 2 + dx + u * rx * scale;
      p.y = height / 2 + dy + v * ry * scale;
      const base = points.length > 35 ? 2.4 : small ? 4 : 6;
      p.radius = p === center ? (small ? 8 : 11) : Math.min(base + Math.sqrt(p.neighbors.size) * .65, small ? 7 : 10);
    }
    for (const [a, b] of edges) {
      const x = b.x - a.x, y = b.y - a.y, d = Math.hypot(x, y);
      if (d <= a.radius + b.radius) continue;
      const active = a === focus || b === focus;
      ctx.strokeStyle = active ? colors[a === focus ? b.kind : a.kind] : night ? "#8886a5" : "#aaabc1";
      ctx.lineWidth = active ? 1.35 : 1;
      ctx.globalAlpha = active ? .74 : focus === center ? .48 : .24;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      if (d > a.radius + b.radius + 13 && (active || edges.length <= 30)) {
        const ux = x / d, uy = y / d;
        const endX = b.x - ux * (b.radius + 3), endY = b.y - uy * (b.radius + 3);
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
      const size = (small ? 11 : 12) + Number(main);
      ctx.font = (main ? "600 " : "450 ") + size + "px -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif";
      const title = fitLabel(ctx, p.label || p.path, Math.min(small ? 114 : 180, width * .43));
      const w = ctx.measureText(title).width + 8, h = size + 6;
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
        ctx.fillText(title, x + w / 2, y + h / 2 + 1);
        labels.push(box);
        occupied.push(box);
        break;
      }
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
