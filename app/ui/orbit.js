// The classic Hive projection: stars move on inclined ellipses; messages follow curved flights.
const canvas = document.getElementById('sky');
const ctx = canvas.getContext('2d');
const TAU = Math.PI * 2;
const signal = { proposal: '#69a9ff', rejection: '#ff7586', confirmation: '#4fc593', deploy: '#ffffff' };
const palette = ['#84b6ff', '#b9a3ff', '#80d9d9', '#ebaa80', '#c696e8', '#b9d785'];
const named = {
  'rnode.validator1': { color: '#89b7ff' },
  'rnode.validator2': { color: '#a5a3ff' },
  'rnode.validator3': { color: '#83d7cc' },
  'rnode.bootstrap': { color: '#ebb175' },
  'rnode.readonly': { color: '#c694e6' },
};
function nodeName(id) {
  if (/^[a-f0-9]{64,132}$/i.test(id)) return id.slice(0, 8) + '…' + id.slice(-6);
  if (id === 'external') return 'External submitter';
  if (id === 'rnode.readonly') return 'Observer';
  if (id === 'rnode.bootstrap') return 'Bootstrap';
  const validator = /^rnode\.validator(\d+)$/.exec(id);
  return validator ? 'Validator ' + validator[1].padStart(2, '0') : id.replace(/^rnode\./, '');
}
function hash(s) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}
function nodeColor(id) {
  return named[id]?.color || palette[hash(id) % palette.length];
}
const isTruncated = n => n.issue === 'Log window truncated';
const noFeed = n => Boolean(n.issue) && !isTruncated(n);
function shortName(id) {
  return id.includes('.p2p.') ? id.split('.')[0] : nodeName(id);
}
// Initial positions follow the desktop hive map. Rotation keeps the same nodes in motion across polls.
const localPositions = {
  'rnode.validator1': [.402, .30], 'rnode.validator2': [.614, .32],
  'rnode.validator3': [.51, .655], 'rnode.bootstrap': [.24, .60], 'rnode.readonly': [.766, .655],
};
function position(star) {
  if (w < 550) {
    const rows = Math.ceil(stars.length / 2);
    const top = deployCount ? 80 : 35;
    const spread = Math.max(0, h - top - 102);
    const angle = elapsed * .05 + star.index;
    const column = stars.length === 1 ? .5 : star.index % 2 ? .72 : .28;
    const row = rows === 1 ? .5 : Math.floor(star.index / 2) / (rows - 1);
    return {
      x: w / 2 + ((column - .5) * w + Math.cos(angle) * 5) * zoom,
      y: h / 2 + (top + row * spread - h / 2 + Math.sin(angle) * 4) * zoom,
    };
  }
  const x = star.x - .5, y = star.y - .5;
  const angle = elapsed * .009;
  return {
    x: w * (.5 + zoom * (x * Math.cos(angle) - y * .72 * Math.sin(angle))),
    y: h * (.5 + zoom * (x / .72 * Math.sin(angle) + y * Math.cos(angle))),
  };
}
const dpr = () => Math.min(2, window.devicePixelRatio || 1);
let w = 0,
  h = 0,
  latest = null,
  deployCount = 0,
  stars = [],
  flights = [],
  labels = true,
  zoom = 1,
  selected = null,
  visible = new Set(Object.keys(signal));
let paused = matchMedia('(prefers-reduced-motion: reduce)').matches,
  elapsed = 0,
  last = 0,
  frame = 0;
let spots = new Map(),
  clickNode = () => {};
function orb(p, color, radius) {
  const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, radius);
  glow.addColorStop(0, '#fffbff');
  glow.addColorStop(.15, color);
  glow.addColorStop(.38, color + 'a6');
  glow.addColorStop(.68, color + '33');
  glow.addColorStop(1, color + '00');
  ctx.fillStyle = glow;
  ctx.fillRect(p.x - radius, p.y - radius, radius * 2, radius * 2);
}
function line(a, b, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}
function externalPoint() { return w < 550 ? {x: w * .82, y: 30} : {x: w * .865, y: h * .255}; }
function intakeGroup() {
  if (!deployCount || !visible.has('deploy')) return;
  const p = externalPoint(), radius = Math.min(54, w * .05);
  ctx.save();
  ctx.strokeStyle = '#b7abcb50';
  ctx.setLineDash([3, 5]);
  ctx.beginPath();
  ctx.arc(p.x, p.y, radius, 0, TAU);
  ctx.fillStyle = '#afcfff08';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  // One symbol represents all observed external intake. Sender identities aren't in the logs.
  orb(p, '#8bceff', 12);
  if (labels) {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f4f2f8';
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    if (w < 550) {
      ctx.textAlign = 'right';
      ctx.fillText('External submitters', p.x - radius - 8, p.y + 4);
      return;
    }
    ctx.fillText('External submitters', p.x, p.y + radius + 24);
    ctx.font = '12px Inter, system-ui, sans-serif';
    ctx.fillStyle = '#b0a5bf';
    ctx.fillText(deployCount + (deployCount === 1 ? ' deploy' : ' deploys') + ' · last 60 s', p.x, p.y + radius + 44);
  }
}
function currentLinks() {
  const notes = new Map(), receivers = new Set(), drawn = new Set();
  for (const e of latest?.routes ?? []) {
    const kind = visible.has(e.type) ? e.type : e.proposed && visible.has('proposal') ? 'proposal' : null;
    const a = spots.get(e.from), b = spots.get(e.to);
    if (!kind || !a || !b || (selected && e.from !== selected && e.to !== selected)) continue;
    const key = e.from + '/' + e.to + '/' + kind;
    if (!drawn.has(key)) line(a, b, signal[kind] + 'ce');
    drawn.add(key);
    if (kind === 'confirmation') receivers.add(e.to);
    notes.set(e.to, kind === 'confirmation' ? 'confirmed' : kind === 'rejection' ? 'rejected' : 'received proposal');
  }
  return {notes, count: receivers.size};
}
function blockChip(author, count) {
  if (!labels || !count || w < 660 || !author || latest.height == null) return;
  const label = '#' + latest.height.toLocaleString('en-US') + ' · confirmed by ' + count;
  ctx.font = '10px "IBM Plex Mono", monospace';
  const width = ctx.measureText(label).width + 16;
  const x = author.x - width - 25, y = author.y - 11;
  if (x < 4 || y < 4 || y + 22 > h) return;
  ctx.fillStyle = '#152526ed';
  ctx.strokeStyle = '#4fc59399';
  ctx.beginPath();
  ctx.roundRect(x, y, width, 22, 11);
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#76d9b1';
  ctx.fillText(label, x + 8, y + 14);
}
const verdictPhase = 0.56;
function flight(f) {
  const fraction = (elapsed - f.start) / 2;
  const phase = f.proposed && fraction < verdictPhase ? 'proposal' : f.type;
  if (
    fraction < 0 ||
    fraction > 1 ||
    !visible.has(phase) ||
    (selected && f.from !== selected && f.to !== selected)
  )
    return;
  if (f.type === 'proposal' && !f.to) {
    const author = spots.get(f.from);
    if (!author) return;
    ctx.save();
    ctx.globalAlpha = 1 - fraction;
    ctx.strokeStyle = signal.proposal;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(author.x, author.y, 7 + fraction * 26, 0, TAU);
    ctx.stroke();
    ctx.restore();
    return;
  }
  const a = f.type === 'deploy' ? externalPoint() : spots.get(f.from),
    b = spots.get(f.to);
  if (!a || !b) return;
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const bend = f.bend;
  const point = (t) => ({
    x: a.x + dx * t - dy * bend * 4 * t * (1 - t),
    y: a.y + dy * t + dx * bend * 4 * t * (1 - t),
  });
  const color = signal[phase],
    head = point(fraction);
  const tail = Math.max(0, fraction - 0.2);
  ctx.lineCap = 'round';
  for (let i = 0; i < 12; i++) {
    const p = point(tail + ((fraction - tail) * i) / 12),
      q = point(tail + ((fraction - tail) * (i + 1)) / 12);
    ctx.globalAlpha = ((i + 1) / 12) * 0.83;
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.7 + i * 0.15;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.shadowColor = color;
  ctx.shadowBlur = 8;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(head.x, head.y, 2.3, 0, TAU);
  ctx.fill();
  ctx.shadowBlur = 0;
}
function paint() {
  if (!w || !h) return;
  ctx.setTransform(dpr(), 0, 0, dpr(), 0, 0);
  ctx.clearRect(0, 0, w, h);
  spots.clear();
  for (const star of stars) spots.set(star.id, position(star));
  const {notes, count} = currentLinks();
  const author = visible.has('proposal') || notes.size ? latest?.author : null;
  intakeGroup();
  blockChip(spots.get(author), count);
  for (const f of flights) flight(f);
  const occupied = [];
  for (const star of stars) {
    const p = spots.get(star.id), proposer = star.id === author;
    const color = nearColor(star);
    ctx.globalAlpha = (selected && star.id !== selected) || noFeed(star) ? .45 : 1;
    orb(p, color, proposer ? 26 : 20);
    ctx.globalAlpha = 1;
    if (star.id === selected) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 13, 0, TAU);
      ctx.stroke();
    }
    if (!labels) continue;
    const name = shortName(star.id);
    const role = star.role === 'Observer' ? 'Read-only' : star.role === 'Bootstrap' ? 'Seed' : star.role;
    const subtitle = noFeed(star) ? 'No feed' : isTruncated(star) ? 'Partial feed' :
      proposer && latest.height != null ? 'Proposer · block #' + latest.height.toLocaleString('en-US') :
      [role, notes.get(star.id)].filter(Boolean).join(' · ');
    ctx.textAlign = 'center';
    ctx.font = '600 13px Inter, system-ui, sans-serif';
    const width = Math.min(w - 12, Math.max(ctx.measureText(name).width, ctx.measureText(subtitle).width) + 6);
    const x = Math.max(width / 2 + 4, Math.min(w - width / 2 - 4, p.x));
    let y = proposer && w >= 550 && p.y > 76 ? p.y - 52 : p.y + (w < 550 ? 21 : 32);
    y = Math.max(14, Math.min(h - 30, y));
    for (const box of occupied) {
      if (Math.abs(x - box.x) < (width + box.width) / 2 && Math.abs(y - box.y) < 34)
        y = box.y + 37 < h - 24 ? box.y + 37 : box.y - 37;
    }
    occupied.push({x, y, width});
    ctx.fillStyle = noFeed(star) ? '#c1b6d2' : '#f4f2f8';
    ctx.fillText(name, x, y, w - 12);
    ctx.fillStyle = '#ad9fb9';
    ctx.font = '12px Inter, system-ui, sans-serif';
    ctx.fillText(subtitle, x, y + 19, w - 12);
  }
}
function nearColor(star) {
  if (star.role === 'Validator' || /validator/.test(star.id)) return '#c8bcff';
  if (star.role === 'Bootstrap' || /bootstrap/.test(star.id)) return '#ffd9a0';
  if (star.role === 'Observer' || /observer/.test(star.id)) return '#ffb3c1';
  return '#80caff';
}
function step(t) {
  frame = 0;
  if (last && t - last < 1000 / 30 - 1) {
    schedule();
    return;
  }
  if (last) elapsed += Math.min((t - last) / 1000, 0.12);
  last = t;
  flights = flights.filter((f) => f.start + 2 >= elapsed);
  paint();
  schedule();
}
function schedule() {
  if (!paused && !document.hidden && !frame) frame = requestAnimationFrame(step);
}
function resetFrame() {
  cancelAnimationFrame(frame);
  frame = 0;
  last = 0;
  paint();
  schedule();
}
function resize() {
  const r = canvas.getBoundingClientRect();
  const width = Math.round(r.width),
    height = Math.round(r.height);
  if (width < 1 || height < 1 || (width === w && height === h && canvas.width === Math.round(w * dpr())))
    return;
  w = width;
  h = height;
  canvas.width = Math.round(w * dpr());
  canvas.height = Math.round(h * dpr());
  paint();
  schedule();
}
new ResizeObserver(resize).observe(canvas);
document.fonts.ready.then(paint);
document.addEventListener('visibilitychange', resetFrame);
function hitNode(e) {
  const r = canvas.getBoundingClientRect();
  const hit = stars.find((s) => {
    const p = spots.get(s.id);
    return p && Math.hypot(e.clientX - r.left - p.x, e.clientY - r.top - p.y) < 20;
  });
  return hit;
}
canvas.addEventListener('mousemove', e => {
  const node = hitNode(e);
  canvas.title = node ? node.id + ' · ' + (node.issue || node.role) : '';
  canvas.style.cursor = node ? 'pointer' : '';
});
canvas.addEventListener('click', e => {
  const node = hitNode(e);
  if (node) clickNode(node.id);
});
globalThis.orbitalMap = {
  signal,
  nodeName,
  nodeColor,
  isTruncated,
  setSnapshot(nodes, root) {
    const knownLayout = nodes.length > 0 && nodes.every(n => localPositions[n.id]);
    canvas.parentElement.style.setProperty('--map-rows', String(Math.ceil(nodes.length / 2)));
    stars = nodes.map((n, i) => {
      if (knownLayout) {
        const [x,y] = localPositions[n.id];
        return {...n, index: i, x, y};
      }
      const angle = (i / nodes.length) * TAU - 2.3;
      return {...n, index: i, x: .5 + .32 * Math.cos(angle), y: .49 + .29 * Math.sin(angle)};
    });
    const blocks = globalThis.blockGroups(root.events).filter(g => !g.deploy);
    latest = blocks.sort((a,b) => (b.height ?? -1) - (a.height ?? -1))[0] || null;
    deployCount = root.counts?.deploy ?? 0;
    paint();
  },
  add(events, previous) {
    if (paused || document.hidden || !events.length) return;
    const first = Math.min(...events.map((e) => e.decidedAt ?? e.at));
    for (const e of events) {
      const active = flights.find((f) => f.id === e.id);
      if (active) {
        Object.assign(active, e);
        continue;
      }
      // A verdict arriving after the flight ended colors only the final approach.
      const arrival = previous.has(e.id) && e.decidedAt != null;
      const offset = Math.min(1.7, ((e.decidedAt ?? e.at) - first) / 1000);
      flights.push({
        ...e,
        start: elapsed + offset - (arrival ? 2 * verdictPhase : 0),
        bend: (hash(e.id) % 2 ? 1 : -1) * (0.09 + (hash(e.id + 'b') % 8) / 100),
      });
    }
    flights = flights.slice(-180);
  },
  clear() {
    flights = [];
    latest = null;
    deployCount = 0;
    paint();
  },
  setFilter(kinds, node) {
    visible = new Set(kinds);
    selected = node;
    paint();
  },
  onNode(fn) {
    clickNode = fn;
  },
  get paused() {
    return paused;
  },
  pause(value) {
    paused = value;
    if (!paused) flights = [];
    resetFrame();
  },
  label(value) {
    labels = value;
    paint();
  },
  zoom(value) {
    zoom = value;
    paint();
  },
};
