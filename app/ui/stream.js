// A block can travel through relays. Only a witnessed proposal identifies its author.
function blockGroups(events) {
  const groups = new Map();
  for (const event of events) {
    const key = event.block || event.id;
    let group = groups.get(key);
    if (!group) {
      group = {key, routes: [], confirmed: new Set(), lastAt: 0};
      groups.set(key, group);
    }
    group.routes.push(event);
    group.lastAt = Math.max(group.lastAt, event.decidedAt ?? event.at);
    group.height ??= event.height;
    if (event.proposed || event.type === 'proposal') group.author = event.from;
    if (event.type === 'confirmation') group.confirmed.add(event.to);
    if (event.type === 'deploy') group.deploy = event;
  }
  return [...groups.values()].sort((a, b) => b.lastAt - a.lastAt);
}
globalThis.blockGroups = blockGroups;

function eventStream({map, channels, enabled, select, utc, element, icon}) {
  const tableHead = select('event-columns'), body = select('events');
  const moreButton = select('more'), quiet = select('quiet');
  const choices = new Map(), number = new Intl.NumberFormat('en-US');
  let sample, members, selected, more = false, previous = '';

  function referenceCell(event) {
    const cell = element('td');
    const ref = event.deploy || event.block;
    cell.title = ref;
    if (event.height != null) cell.append(element('span', '#' + number.format(event.height), 'block-no'));
    cell.append(element('span', event.deploy ? '…' + ref.slice(-10) : ref.slice(0, 10) + '…', 'block-code'));
    return cell;
  }
  function timeCell(at) {
    const cell = element('td', utc(at), 'stamp');
    cell.title = new Date(at).toISOString();
    return cell;
  }
  function signalCell(kind) {
    const cell = element('td');
    const label = element('span', channels[kind].singular, 'signal');
    label.style.setProperty('--signal', map.signal[kind]);
    cell.append(label);
    return cell;
  }
  function routeCell(event) {
    const cell = element('td', map.nodeName(event.from), 'route');
    cell.title = event.from;
    if (event.to) cell.append(element('span', '→', 'direction'), map.nodeName(event.to));
    return cell;
  }
  function routeKind(event) { return enabled.has(event.type) ? event.type : 'proposal'; }
  function routeTime(event) { return routeKind(event) === 'proposal' ? event.at : event.decidedAt ?? event.at; }
  function confirmationCell(group, author) {
    const cell = element('td');
    const peers = new Set([...members.map(n => n.id), ...group.confirmed]);
    peers.delete(author);
    const total = peers.size, count = group.confirmed.size;
    if (author && total && count <= total) {
      if (total <= 12) {
        const segments = element('span', undefined, 'segments');
        segments.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < total; i++) segments.append(element('i', undefined, i < count ? 'on' : ''));
        cell.append(segments);
      }
      cell.append(element('span', count + ' / ' + total + ' confirmed', count === total ? 'complete' : ''));
      cell.title = 'Distinct confirming receivers among the shard peers, excluding the proposer.';
    } else cell.textContent = count + ' confirmed';
    const rejected = new Set(group.routes.filter(e => e.type === 'rejection').map(e => e.to)).size;
    if (rejected) cell.append(element('span', ' · ' + rejected + ' rejected', 'rejected'));
    return cell;
  }
  function renderGroup(group, author, firstBlock) {
    const row = element('tr', undefined, 'summary-row');
    if (group.deploy) {
      row.append(referenceCell(group.deploy), routeCell(group.deploy), signalCell('deploy'), timeCell(group.lastAt), element('td'));
      return [row];
    }
    const open = choices.get(group.key) ?? group.key === firstBlock;
    row.classList.toggle('open', open);
    const reference = referenceCell({block: group.key, height: group.height});
    const button = element('button', undefined, 'block-toggle');
    button.dataset.key = group.key;
    button.setAttribute('aria-expanded', String(open));
    button.setAttribute('aria-label', (open ? 'Collapse' : 'Expand') + ' routes for block ' + (group.height ?? group.key));
    button.append(...reference.childNodes);
    reference.append(button);
    row.onclick = () => {
      choices.set(group.key, !open);
      previous = '';
      draw();
    };
    const arrow = element('td', undefined, 'chevron');
    arrow.innerHTML = icon('chevron');
    row.append(reference, element('td', author ? map.nodeName(author) : '—'), confirmationCell(group, author), timeCell(group.lastAt), arrow);
    if (!open) return [row];
    const details = group.routes.slice().sort((a, b) => routeTime(b) - routeTime(a)).map(event => {
      const detail = element('tr', undefined, 'detail-row');
      detail.title = event.detail;
      detail.append(element('td', '└', 'branch'), routeCell(event), signalCell(routeKind(event)), timeCell(routeTime(event)), element('td'));
      return detail;
    });
    return [row, ...details];
  }
  function draw() {
    const history = sample?.events || [];
    const remote = sample?.source === 'rpc';
    const filtered = history.filter(e => (enabled.has(e.type) || (e.proposed && enabled.has('proposal'))) &&
      (!selected || e.from === selected || e.to === selected));
    const groups = blockGroups(filtered.map(e => routeKind(e) === e.type ? e : {...e, type: 'proposal', decidedAt: null}));
    const grouped = !remote && groups.length > 0;
    const allGroups = blockGroups(history);
    const authors = new Map(allGroups.map(g => [g.key, g.author]));
    for (const key of choices.keys()) if (!authors.has(key)) choices.delete(key);
    const items = grouped ? groups : filtered.slice().reverse();
    const rows = items.slice(0, more ? 50 : 6);
    moreButton.hidden = items.length <= 6;
    moreButton.textContent = more ? 'Show fewer' : 'Show more';
    quiet.hidden = rows.length > 0;
    quiet.textContent = sample?.state === 'offline' ? 'Observer offline.'
      : remote && sample.state === 'partial' ? 'Block summaries unavailable.'
      : remote && !enabled.has('proposal') ? 'Enable block proposals to see observed blocks.'
      : !enabled.size ? 'Enable a signal channel to see its events.'
      : selected ? 'No matching events for ' + map.nodeName(selected) + ' in the recent stream.'
      : remote ? 'No proposals observed in the last minute.' : 'Listening for shard events…';
    const key = JSON.stringify([grouped, remote, more, filtered, [...enabled], members, [...authors]]);
    if (key === previous) return;
    previous = key;
    const focus = body.contains(document.activeElement) && document.activeElement.dataset.key;
    const columns = grouped ? ['Block', 'Proposer / route', 'Confirmations', 'Last event UTC', ''] :
      ['Time UTC', 'Signal', remote ? 'Block author' : 'Route', remote ? 'Block' : 'Block / deploy'];
    if (remote) columns.push('Included deploys');
    tableHead.closest('table').classList.toggle('grouped', grouped);
    tableHead.replaceChildren(...columns.map(label => {
      const cell = element('th', label);
      cell.scope = 'col';
      if (label === 'Route' || label === 'Block author') cell.id = 'route-label';
      return cell;
    }));
    if (grouped) {
      const firstBlock = groups.find(g => !g.deploy)?.key;
      body.replaceChildren(...rows.flatMap(g => renderGroup(g, authors.get(g.key), firstBlock)));
    } else {
      body.replaceChildren(...rows.map(event => {
        const row = element('tr');
        row.title = event.detail;
        row.append(timeCell(routeTime(event)), signalCell(routeKind(event)), routeCell(event), referenceCell(event));
        if (remote) row.append(element('td', Number.isInteger(event.includedDeploys) ? number.format(event.includedDeploys) : '—'));
        return row;
      }));
    }
    if (focus) [...body.querySelectorAll('button')].find(btn => btn.dataset.key === focus)?.focus({preventScroll: true});
  }
  moreButton.onclick = () => { more = !more; draw(); };
  return {
    render(root, nodes, node) { sample = root; members = nodes; selected = node; draw(); },
    reset() { more = false; previous = ''; choices.clear(); },
  };
}
globalThis.eventStream = eventStream;
