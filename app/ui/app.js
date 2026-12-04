const el = (id) => document.getElementById(id);
const map = globalThis.orbitalMap;
const channels = {
  proposal: { name: 'Block proposal', singular: 'Proposal', hint: 'A proposer sent its block to this peer.' },
  confirmation: {
    name: 'Block confirmation',
    singular: 'Confirmed',
    hint: 'The receiving node validated the gossiped block. Finalized height is shown separately.',
  },
  rejection: {
    name: 'Block rejection',
    singular: 'Rejected',
    hint: 'The receiving node rejected the gossiped block.',
  },
  deploy: {
    name: 'Deploy submission',
    singular: 'Deploy',
    hint: 'An external signed deploy reached this node’s intake.',
  },
};
const icons = {
  alert: '<path d="m12 3 10 18H2Z"/><path d="M12 9v5m0 3v.2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.2"/>',
  chevron: '<path d="m9 4 8 8-8 8"/>',
  orbit:
    '<ellipse cx="12" cy="12" rx="10" ry="5" transform="rotate(-33 12 12)"/><circle cx="12" cy="12" r="2.7"/><circle cx="18" cy="6" r="1.8" fill="currentColor"/>',
  signals: '<path d="M3 18h3M3 12h7M3 6h12M10 18h11M14 12h7M19 6h2"/>',
  nodes:
    '<circle cx="12" cy="5" r="2.4"/><circle cx="5" cy="18" r="2.4"/><circle cx="19" cy="18" r="2.4"/><path d="m10.8 7.4-4.6 8.1m7-8.1 4.6 8.1M7.5 18h9"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="2.7"/>',
  play: '<path d="m8 5 10 7-10 7Z" fill="currentColor"/>',
  expand: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
  collapse: '<path d="M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5"/>',
  tag: '<path d="M3 5h8l9 9-6 6-11-11Z"/><circle cx="7.5" cy="8.5" r="1" fill="currentColor"/>',
  pulse: '<path d="M2 13h5l3-7 4 13 3-8 2 2h3"/>',
};
function icon(name) {
  const box = '0 0 24 24';
  return (
    '<svg aria-hidden="true" viewBox="' +
    box +
    '" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">' +
    icons[name] +
    '</svg>'
  );
}
document.querySelectorAll('[data-icon]').forEach((i) => (i.innerHTML = icon(i.dataset.icon)));
function element(tag, text, cls) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
const enabled = new Set(Object.keys(channels)),
  counts = new Map(),
  number = new Intl.NumberFormat('en-US');
let sample = null,
  nodes = [],
  selected = null,
  zoom = 1,
  lastSeen = new Map(),
  lastSampleAt = 0;
let polling = false,
  pollTimer = 0,
  started = false,
  pending = null,
  sequence = 0;
const { appChannel: channel, appHostOrigin: origin } = document.documentElement.dataset;
const embedded = Boolean(channel && origin);
let walletChoice = '', walletOptions = '', selectionVersion = 0;
const picker = el('wallet-network');
function renderPicker(wallet) {
  el('wallet-picker').hidden = !wallet;
  if (!wallet) {
    walletOptions = '';
    return;
  }
  const key = JSON.stringify([wallet.profiles, wallet.default, walletChoice]);
  if (key === walletOptions) return;
  walletOptions = key;
  const assigned = wallet.profiles.find((p) => p.id === wallet.default);
  picker.replaceChildren(new Option('Follow wallet · ' + (assigned?.name || 'Unavailable'), ''));
  for (const p of wallet.profiles) picker.add(new Option(p.name, p.id));
  if (walletChoice && !wallet.profiles.some((p) => p.id === walletChoice)) {
    const removed = new Option('Removed network', walletChoice);
    removed.disabled = true;
    picker.add(removed);
  }
  picker.value = walletChoice;
}
picker.onchange = () => {
  walletChoice = picker.value;
  selectionVersion++;
  render({items: [{id: 'shard', kind: 'shard', source: 'wallet', state: 'offline', counts: {}, events: [],
    walletNetworks: sample?.walletNetworks}]});
  state('loading', 'Connecting');
  poll();
};
const utc = (at) => new Date(at).toISOString().slice(11, 19);
const stream = globalThis.eventStream({map, channels, enabled, select: el, element, icon, utc});
function tick() {
  el('utc').textContent = utc(Date.now());
}
tick();
setInterval(tick, 1000);
for (const [kind, meta] of Object.entries(channels)) {
  const btn = element('button', undefined, 'channel');
  btn.type = 'button';
  btn.setAttribute('aria-pressed', 'true');
  btn.setAttribute('aria-label', 'Show ' + meta.name.toLowerCase());
  btn.title = meta.hint + ' Toggle visibility.';
  btn.style.setProperty('--signal', map.signal[kind]);
  const count = element('span', '—', 'count');
  counts.set(kind, count);
  btn.append(element('i', undefined, 'comet-key'), element('span', meta.name, 'signal-name'), count);
  btn.onclick = () => {
    if (enabled.has(kind)) enabled.delete(kind);
    else enabled.add(kind);
    btn.setAttribute('aria-pressed', String(enabled.has(kind)));
    updateFilter();
  };
  el('channels').append(btn);
}
function updateFilter() {
  map.setFilter(enabled, selected);
  stream.render(sample, nodes, selected);
}
function selectNode(id) {
  selected = id === selected ? null : id;
  el('clear-node').hidden = !selected;
  for (const btn of el('nodes').querySelectorAll('button'))
    btn.setAttribute('aria-pressed', String(btn.dataset.id === selected));
  updateFilter();
}
map.onNode(selectNode);
el('clear-node').onclick = () => selectNode(null);
function directory(next) {
  if (JSON.stringify(nodes) === JSON.stringify(next) && el('nodes').dataset.ready) return;
  nodes = next;
  if (selected && !nodes.some((n) => n.id === selected)) selectNode(null);
  const list = el('nodes');
  list.dataset.ready = 'true';
  const previous = list.contains(document.activeElement) ? document.activeElement.dataset.id : null;
  list.replaceChildren(
    ...nodes.map((n) => {
      const btn = element('button', undefined, 'node-row'),
        dot = element('span', undefined, 'star-key');
      btn.type = 'button';
      btn.dataset.id = n.id;
      btn.setAttribute('aria-pressed', String(n.id === selected));
      btn.title = n.id + ' · ' + (n.issue || n.role) + ' · Filter events';
      dot.style.setProperty('--star', map.nodeColor(n.id));
      btn.append(
        dot,
        element('span', map.nodeName(n.id), 'node-label'),
        element(
          'span',
          n.issue
            ? (map.isTruncated(n) ? 'Partial' : 'No feed')
            : n.role === 'Observer'
              ? 'Read-only'
              : n.role === 'Bootstrap'
                ? 'Seed'
                : n.role,
          'node-role',
        ),
      );
      btn.onclick = () => selectNode(n.id);
      return btn;
    }),
  );
  if (!nodes.length) list.append(element('p', sample?.source === 'rpc' ? 'No validators reported.' : 'No connected nodes reported.', 'empty'));
  if (previous) [...list.children].find((n) => n.dataset.id === previous)?.focus({ preventScroll: true });
}
function pauseLabel() {
  const btn = el('pause');
  btn.firstElementChild.innerHTML = icon(map.paused ? 'play' : 'pause');
  btn.lastElementChild.textContent = map.paused ? 'Resume' : 'Pause';
  btn.title = map.paused ? 'Resume animation' : 'Pause animation (telemetry stays live)';
  btn.setAttribute('aria-label', btn.title);
}
pauseLabel();
el('pause').onclick = () => {
  map.pause(!map.paused);
  pauseLabel();
};
el('labels').onclick = () => {
  const on = el('labels').getAttribute('aria-pressed') !== 'true';
  el('labels').setAttribute('aria-pressed', String(on));
  map.label(on);
};
function setZoom(z) {
  zoom = Math.min(1.6, Math.max(0.6, Math.round(z * 10) / 10));
  el('zoom-level').textContent = Math.round(zoom * 100) + '%';
  el('zoom-out').disabled = zoom === 0.6;
  el('zoom-in').disabled = zoom === 1.6;
  map.zoom(zoom);
}
el('zoom-in').onclick = () => setZoom(zoom + 0.2);
el('zoom-out').onclick = () => setZoom(zoom - 0.2);
el('zoom-level').onclick = () => setZoom(1);
function expand() {
  const open = el('orbital').classList.toggle('map-expanded');
  document.body.classList.toggle('expanded', open);
  el('expand').setAttribute('aria-label', open ? 'Restore map size' : 'Expand map');
  el('expand').title = el('expand').getAttribute('aria-label');
  el('expand').firstElementChild.innerHTML = icon(open ? 'collapse' : 'expand');
}
el('expand').onclick = expand;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('expanded')) expand();
});
let detailKey = '';
function showDetails(open) {
  el('notice-details').hidden = !open;
  el('notice-toggle').setAttribute('aria-expanded', String(open));
  el('notice-toggle').textContent = open ? 'Hide details' : 'Show details';
}
el('notice-toggle').onclick = () => showDetails(el('notice-details').hidden);
function state(value, label, note = '', title = '', issues = []) {
  el('status').dataset.state = value;
  el('status').textContent = label;
  const notice = el('notice');
  notice.dataset.state = value;
  notice.hidden = !note && !title;
  el('notice-title').textContent = title;
  el('notice-title').hidden = !title;
  el('notice-message').textContent = note;
  notice.querySelector('[data-icon]').innerHTML = icon(value === 'live' ? 'info' : 'alert');
  const key = JSON.stringify(issues);
  if (key !== detailKey) {
    detailKey = key;
    showDetails(false);
    el('notice-toggle').hidden = !issues.length;
    el('notice-details').replaceChildren(...issues.map(line => element('li', line)));
  }
}
function partialNotice(root, members) {
  const affected = members.filter(n => n.issue);
  const issues = affected.map(n => n.id + ' · ' + n.issue);
  const missing = affected.filter(n => !map.isTruncated(n));
  const allMissing = missing.length && missing.length === affected.length;
  const title = affected.length ? (allMissing
    ? missing.length + ' of ' + members.length + (members.length === 1 ? ' node sends' : ' nodes send') + ' no telemetry'
    : affected.length + ' of ' + members.length + ' nodes with incomplete telemetry') : '';
  const reasons = [...new Set(affected.map(n => n.issue))];
  const reason = reasons.length === 1 ? reasons[0] : '';
  const note = root.note || (reason === 'No local container mapping' ? 'Map the listed hosts to local containers to receive their telemetry.' : reason) ||
    (affected.length ? 'Telemetry is incomplete for the listed nodes.' : 'Observer has no node telemetry.');
  state('partial', 'Partial feed', note, title, issues);
}
function render(graph) {
  const root = graph?.items?.find((n) => n.kind === 'shard');
  if (!root || !Array.isArray(root.events)) throw new Error('Invalid shard view');
  if (root.scope !== sample?.scope) {
    lastSeen.clear();
    lastSampleAt = 0;
    stream.reset();
    selected = null;
    el('clear-node').hidden = true;
    map.setFilter(enabled, selected);
    map.clear();
    delete el('nodes').dataset.ready;
  }
  sample = root;
  renderPicker(root.walletNetworks);
  const remote = root.source === 'rpc';
  el('source').textContent = remote ? 'Remote RPC' : root.source === 'wallet' ? 'Chain Wallet' : 'Local shard';
  el('node-unit').textContent = remote ? 'Validators' : 'Nodes';
  el('directory-label').textContent = remote ? 'Validator directory' : 'Node directory';
  el('sky').setAttribute('aria-label', remote ? 'Orbiting validators. A blue ring marks a newly observed block at its author.' :
    'Orbiting shard nodes, peer block transfers and inbound external deploys.');
  const members = graph.items
    .filter((n) => n.kind === 'node')
    .sort((a, b) => {
      const order = { Validator: 0, Bootstrap: 1, Observer: 2, Peer: 3 };
      return order[a.role] - order[b.role] || a.id.localeCompare(b.id, undefined, { numeric: true });
    });
  directory(members);
  map.setSnapshot(nodes, root);
  el('tip').textContent = root.tip == null ? '—' : number.format(root.tip);
  el('finalized').textContent = root.finalized == null ? '—' : number.format(root.finalized);
  el('node-count').textContent = root.state === 'offline' || (remote && root.state === 'partial') ? '—' : String(nodes.length).padStart(2, '0');
  el('network').textContent = root.network || '—';
  el('shard').textContent = root.shard || '—';
  if (root.state === 'offline') state('offline', 'Offline', root.note || 'Observer unavailable.');
  else if (root.state === 'partial')
    partialNotice(root, nodes);
  else if (remote)
    state('live', 'Live RPC', 'Blue rings mark new blocks at their signing validators. Peer verdicts and deploy intake require node telemetry.');
  else state('live', 'Live feed');
  for (const [kind, c] of counts) {
    const btn = c.parentElement;
    btn.disabled = remote && kind !== 'proposal';
    const hint = btn.disabled ? 'Unavailable from block summaries.' :
      remote ? 'A signed block appeared in the remote RPC.' : channels[kind].hint;
    btn.title = hint + (btn.disabled ? '' : ' Toggle visibility.');
    c.textContent = root.state === 'offline' || root.counts[kind] == null ? '—' : number.format(root.counts[kind]);
  }
  const queueTotal = el('queue-accepted');
  queueTotal.textContent = Number.isSafeInteger(root.queueAccepted) ? number.format(root.queueAccepted) : '—';
  queueTotal.title = Number.isSafeInteger(root.queueAccepted)
    ? 'Signed deploys accepted across the connected validators’ queues since each queue started.'
    : 'Queue totals unavailable.';
  const fresh = root.events.filter(
    (e) => lastSeen.get(e.id) !== e.type && (remote && lastSampleAt
      ? e.at >= lastSampleAt - 12000
      : (e.decidedAt ?? e.at) >= root.at - (lastSampleAt ? 6500 : 2000)),
  );
  if (root.state === 'offline') map.clear();
  else map.add(fresh, lastSeen);
  lastSampleAt = root.state === 'offline' ? 0 : root.at;
  lastSeen = new Map(root.events.map((e) => [e.id, e.type]));
  stream.render(sample, nodes, selected);
}
function requestGraph() {
  if (!embedded)
    return fetch('./api/view', { cache: 'no-store', signal: AbortSignal.timeout(12000) }).then((r) => {
      if (!r.ok) throw new Error('View unavailable');
      return r.json();
    });
  return new Promise((resolve, reject) => {
    const id = 'orbit-' + ++sequence,
      timer = setTimeout(() => {
        pending = null;
        reject(new Error('Hive request timed out'));
      }, 60000);
    pending = { id, resolve, reject, timer };
    const body = { stage: 'unfold' };
    if (walletChoice) body.focus = 'network:' + walletChoice;
    parent.postMessage({ type: 'app-request', channel, id, op: 'view', body }, origin);
  });
}
async function poll() {
  if (polling || document.hidden || !started) return;
  clearTimeout(pollTimer);
  polling = true;
  const version = selectionVersion;
  try {
    const graph = await requestGraph();
    if (version === selectionVersion) render(graph);
  } catch {
    if (version !== selectionVersion) return;
    map.clear();
    lastSampleAt = 0;
    state(
      'offline',
      'Disconnected',
      sample
        ? 'Feed disconnected. Showing the last received snapshot. Reconnecting…'
        : 'Waiting for the telemetry host. Reconnecting…',
    );
  } finally {
    polling = false;
    if (!document.hidden) pollTimer = setTimeout(poll, version === selectionVersion ? 2100 : 0);
  }
}
function begin() {
  started = true;
  poll();
}
window.addEventListener('message', (event) => {
  const msg = event.data;
  if (!embedded || event.source !== parent || event.origin !== origin || msg?.channel !== channel) return;
  if (msg.type === 'app-context') {
    if (!started) begin();
    return;
  }
  if (msg.type === 'app-reply' && pending?.id === msg.id) {
    const p = pending;
    pending = null;
    clearTimeout(p.timer);
    if (msg.ok) p.resolve(msg.result);
    else p.reject(new Error('Hive view unavailable'));
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(pollTimer);
  else poll();
});
if (embedded) parent.postMessage({ type: 'app-ready', channel }, origin);
else begin();
