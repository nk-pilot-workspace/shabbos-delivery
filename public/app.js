'use strict';
const $ = s => document.querySelector(s);
const app = $('#app');
let S = null, week = '', view = '', flash = null, events = null, maps = [], dirty = false, draft = {};

// Build elements without ever inserting text as HTML.
function h(tag, attrs, ...kids) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) el[k] = v;
    else if (v !== false && v !== null && v !== undefined) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(x => x !== null && x !== undefined && x !== false && x !== ''));
  return el;
}
const btn = (label, onclick, cls = 'plain', extra = {}) => h(`button.${cls}`, { type: 'button', onclick, ...extra }, label);
const card = (...kids) => h('section.card', null, ...kids);
const tag = (text, cls = '') => h(`span.tag${cls ? '.' + cls : ''}`, null, text);
const STATUS = { scheduled: 'To deliver', en_route: 'On the way', delivered: 'Delivered', problem: 'Problem', skipped: 'Skipped' };
const fmt = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const deliveryDate = () => S.day === 'wed' ? new Date(Date.parse(S.week) - 864e5).toISOString().slice(0, 10) : S.week;
const dayTitle = () => S.day === 'none' ? `No delivery, week of ${fmt(S.week)}` : `${S.day === 'wed' ? 'Wednesday' : 'Thursday'} evening, ${fmt(deliveryDate())}`;
const isYes = v => S.day !== 'none' && (v === 'yes' || (v === 'wed' && S.day === 'wed'));
const boxes = list => list.reduce((n, d) => n + d.boxes, 0);
const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;

async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App': '1' }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/login') { signedOut(); throw new Error(data.error); }
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}
function say(text) { const m = $('#msg'); m.textContent = text; m.hidden = !text; if (text) m.scrollIntoView({ block: 'nearest' }); }
async function act(cmd, args, after) {
  say('');
  try { const out = await api('/api/do', { cmd, args }); after?.(out); await load(); return out; }
  // Redrawing would erase a form the person still has to correct.
  catch (e) { if (!$('#app form')) await load(); say(e.message === 'Failed to fetch' ? 'No connection. Nothing was saved.' : e.message); }
}
async function load() {
  try { S = await api(`/api/state?week=${week}&view=${view}`); }
  catch (e) { if (S) say('No connection. What you see may be out of date.'); return; }
  render();
}
function signedOut() {
  events?.close(); events = null; S = null; flash = null;
  $('#nav').hidden = true; $('#signout').hidden = true; loginScreen();
}
function loginScreen() {
  const phone = h('input', { name: 'phone', type: 'tel', autocomplete: 'username', required: true });
  const code = h('input', { name: 'code', type: 'password', autocomplete: 'current-password', required: true });
  app.replaceChildren(card(h('h2', null, 'Sign in'),
    h('form', { onsubmit: async e => { e.preventDefault(); say(''); try { await api('/api/login', { phone: phone.value, code: code.value }); start(); } catch (x) { say(x.message); } } },
      h('label', null, 'Phone number', phone), h('label', null, 'Sign-in code', code), h('button.primary.block', null, 'Sign in')),
    h('p.small', null, 'Your coordinator gives you the code.')));
}
async function start() {
  week = ''; view = ''; location.hash = '';
  await load();
  if (!S) return;
  events = new EventSource('/api/events');
  events.addEventListener('refresh', () => { if (!dirty) load(); });
}

const go = hash => { if (location.hash === hash.replace(/^#$/, '')) render(); else location.hash = hash; };
onhashchange = () => { dirty = false; draft = {}; say(''); if (S) { render(); scrollTo(0, 0); } };
$('#signout').onclick = async () => { try { await api('/api/logout', {}); } catch {} signedOut(); };

function nav() {
  const bar = $('#nav');
  const items = S.view === 'coord' ? [['', 'This week'], ['families', 'Families'], ['volunteers', 'Volunteers'], ['more', 'More']] : [['', 'My run'], ['alerts', `Alerts${S.alerts.some(a => !a.seen) ? ' •' : ''}`]];
  const page = location.hash.slice(1).split('/')[0];
  bar.replaceChildren(...items.map(([to, label]) => h('a', { href: '#' + to, 'aria-current': page === to ? 'page' : null }, label)));
  if (S.me.is_coord && S.me.is_driver) bar.append(h('a', { href: '#', onclick: () => { view = S.view === 'coord' ? 'driver' : ''; load(); } }, S.view === 'coord' ? 'I am driving' : 'Coordinate'));
  bar.hidden = false; $('#signout').hidden = false;
}
function weekBar() {
  const choices = [[S.current, 'This week'], [S.next, 'Next week']];
  if (S.week < S.current) choices.push([S.week, fmt(S.week)]);
  return h('div.weekbar', null, choices.map(([w, label]) => btn(label, () => { week = w; flash = null; load(); }, S.week === w ? 'primary' : 'plain', { 'aria-pressed': String(S.week === w) })));
}

function render() {
  maps.forEach(m => m.remove()); maps = []; nav();
  const [page, id] = location.hash.slice(1).split('/');
  const coord = S.view === 'coord';
  const screen = page === 'alerts' ? alertsScreen : page === 'stop' ? () => stopScreen(Number(id))
    : coord && page === 'families' ? familiesScreen : coord && page === 'family' ? () => familyForm(id)
    : coord && page === 'volunteers' ? volunteersScreen : coord && page === 'volunteer' ? () => volunteerForm(id)
    : coord && page === 'import' ? importScreen : coord && page === 'more' ? moreScreen
    : coord ? weekScreen : runScreen;
  app.replaceChildren(...[screen()].flat(9).filter(Boolean));
}

// ---------- volunteer ----------
function voteCard() {
  const choices = [['yes', 'Yes, I can'], ['no', 'No']];
  if (S.day === 'thu') choices.push(['wed', 'Only Wednesday']);
  return card(h('h3', null, S.vote ? 'Your answer' : `Can you deliver ${S.day === 'wed' ? 'Wednesday' : 'Thursday'}, ${fmt(deliveryDate())}?`),
    h('div.stack', null, choices.map(([v, label]) => btn((S.vote === v ? '✓ ' : '') + label, () => act('vote', { week: S.week, vote: v }), S.vote === v ? 'primary' : 'secondary', { 'aria-pressed': String(S.vote === v) }))));
}
const directions = d => S.settings.maps === 'on' && d.address ? h('a.route-link', { href: 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(d.place || d.address), target: '_blank', rel: 'noopener' }, 'Directions') : null;
async function setStatus(d, status, reason) {
  const out = await act('status', { id: d.id, version: d.version, status, reason });
  if (!out) return;
  if (status !== 'scheduled') flash = { id: d.id, text: status === 'delivered' ? `Delivered: ${d.name}` : `Reported: ${d.name}` };
  else flash = null;
  if (status === 'delivered' || status === 'problem') go('#'); else render();
}
function runScreen() {
  if (S.day === 'none') return [weekBar(), card(h('h2', null, dayTitle()))];
  const out = [h('section.hero', null, h('p.kicker', null, 'YOUR RUN'), h('h2', null, dayTitle())), weekBar()];
  if (!S.vote) out.push(voteCard());
  const yes = isYes(S.vote), stops = S.deliveries;
  if (yes) {
    const waiting = stops.filter(d => !d.picked && d.status !== 'delivered');
    const open = stops.filter(d => ['scheduled', 'en_route'].includes(d.status));
    if (flash) out.push(h('section.card.banner', null, h('strong', null, flash.text), btn('Undo', () => go(`#stop/${flash.id}`))));
    if (!stops.length) out.push(card(h('p', null, 'No stops yet. The coordinator will give you some.')));
    else if (waiting.length) out.push(card(h('p.kicker', null, 'FIRST, PICK UP'), h('h3', null, `${plural(boxes(waiting), 'box', 'boxes')} at ${S.settings.warehouse}`),
      stops.length > waiting.length ? h('p', null, 'These are new since your last pickup.') : null,
      btn('Boxes picked up', () => act('pickup', { week: S.week }), 'primary', { class: 'primary block' })));
    const n = open.find(d => d.picked);
    if (n) out.push(h('section.card.next', null, h('p.kicker', null, 'NEXT STOP'), h('h2', null, n.name), h('p', null, n.address),
      h('p', null, h('strong', null, plural(n.boxes, 'box', 'boxes')), n.instructions ? ` · ${n.instructions}` : ''),
      h('div.stack', null, btn('Mark delivered', () => setStatus(n, 'delivered'), 'primary'), directions(n), btn('Problem or notes', () => go(`#stop/${n.id}`)))));
    else if (stops.length && !open.length) out.push(card(h('h3', null, 'All your stops are done. Thank you!')));
  } else if (S.vote) out.push(card(h('p', null, stops.length ? `The coordinator will find a replacement for your ${plural(stops.length, 'stop')} unless you change your answer.` : 'Thank you for answering.')));
  if (stops.length && !yes && !S.vote) out.push(card(h('p', null, `You have ${plural(stops.length, 'stop')}, ${plural(boxes(stops), 'box', 'boxes')}. Addresses show after you answer yes.`)));
  if (stops.length && yes) {
    out.push(h('h3', null, `All stops (${stops.filter(d => d.status === 'delivered').length} of ${stops.length} delivered)`));
    stops.forEach((d, i) => out.push(h('a.item', { href: `#stop/${d.id}` }, h('div.row', null, h('strong', null, `${i + 1}. ${d.name}`), tag(STATUS[d.status], d.status)), h('div', null, d.address), h('div.small', null, plural(d.boxes, 'box', 'boxes')))));
    const route = S.routes.me;
    if (route) out.push((route.full ? [route.full] : route.parts).map((href, i) => h('a.route-link.block', { href, target: '_blank', rel: 'noopener' }, route.full ? 'Open whole route in Maps' : `Route part ${i + 1}`)));
    out.push(mapBox(stops));
  }
  if (S.vote) out.push(voteCard());
  return out;
}
function stopScreen(id) {
  const d = S.deliveries.find(x => x.id === id);
  if (!d) return card(h('p', null, 'That stop is no longer on this list.'), h('a', { href: '#' }, 'Back'));
  const coord = S.view === 'coord';
  if (!coord && !isYes(S.vote)) return card(h('p', null, 'Answer yes to see this stop.'), h('a', { href: '#' }, 'Back'));
  const reason = h('select', { 'aria-label': 'What went wrong', onchange: () => { dirty = true; draft.reason = reason.value; } }, h('option', { value: '' }, 'What went wrong?'), S.problems.map(p => h('option', { selected: p === draft.reason }, p)));
  const note = h('textarea', { maxlength: 300, 'aria-label': 'Note', oninput: () => { dirty = true; draft.note = note.value; } }, draft.note);
  const canAct = !S.past && d.status !== 'skipped' && (coord || d.picked);
  const list = S.deliveries.filter(x => x.driver_id === d.driver_id), at = list.indexOf(d);
  const move = step => { const ids = list.map(x => x.id); [ids[at], ids[at + step]] = [ids[at + step], ids[at]]; act('order', { week: S.week, driver: d.driver_id, ids }); };
  return [h('a.back', { href: '#' }, '← Back'),
    card(h('div.row', null, h('h2', null, d.name), tag(STATUS[d.status], d.status)), h('p', null, d.address),
      h('p', null, h('strong', null, plural(d.boxes, 'box', 'boxes'))), d.instructions ? h('p', null, d.instructions) : null,
      d.problem ? h('p', null, h('strong', null, 'Problem: '), d.problem) : null,
      !coord && !d.picked ? h('p', null, 'Confirm pickup before marking this stop.') : null,
      h('div.stack', null, directions(d),
        canAct && ['scheduled', 'en_route', 'problem'].includes(d.status) ? btn('Mark delivered', () => setStatus(d, 'delivered'), 'primary') : null,
        canAct && d.status === 'scheduled' ? btn('I am on the way', () => setStatus(d, 'en_route'), 'secondary') : null,
        canAct && ['delivered', 'problem'].includes(d.status) ? btn(d.status === 'delivered' ? 'Undo delivered' : 'Try again', () => setStatus(d, 'scheduled')) : null)),
    canAct && ['scheduled', 'en_route'].includes(d.status) ? card(h('h3', null, "Couldn't deliver"), h('div.stack', null, reason, btn('Report problem', () => reason.value ? setStatus(d, 'problem', reason.value) : say('Choose what went wrong.'), 'secondary'))) : null,
    !S.past && d.driver_id !== null && d.status !== 'skipped' && list.length > 1 ? card(h('h3', null, 'Route order'), h('p', null, `Stop ${at + 1} of ${list.length}`), h('div.actions', null, btn('Move earlier', () => move(-1), 'plain', { disabled: at === 0 }), btn('Move later', () => move(1), 'plain', { disabled: at === list.length - 1 }))) : null,
    card(h('h3', null, 'Notes'), S.notes.filter(n => n.delivery_id === d.id).map(n => h('p', null, h('strong', null, n.author + ': '), n.body)),
      S.past ? null : h('div.stack', null, note, btn('Add note', () => act('note', { id: d.id, body: note.value }, () => { draft.note = ''; dirty = !!draft.reason; }), 'secondary')))];
}
function alertsScreen() {
  return [h('h2', null, 'Alerts'),
    S.alerts.some(a => !a.seen) ? btn('Mark all read', () => act('seen', {}), 'secondary') : null,
    S.alerts.length ? S.alerts.map(a => h('div.item', null, a.seen ? a.body : h('strong', null, a.body), h('div.small', null, new Date(a.at).toLocaleString('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' })))) : card(h('p', null, 'Nothing yet.'))];
}

// ---------- coordinator ----------
const volunteers = () => S.users.filter(u => u.is_driver && u.active);
const stopsOf = id => S.deliveries.filter(d => d.driver_id === id && d.status !== 'skipped');
const who = id => S.users.find(u => u.id === id);
function reassignControls(d) {
  const family = S.families.find(f => f.id === d.family_id);
  const free = volunteers().filter(u => u.id !== d.driver_id && isYes(S.votes[u.id]) && stopsOf(u.id).length < u.capacity)
    .sort((a, b) => (b.id === family?.backup_id) - (a.id === family?.backup_id) || stopsOf(a.id).length - stopsOf(b.id).length);
  const select = h('select', { 'aria-label': `Volunteer for ${d.name}`, onchange: () => act('assign', { id: d.id, version: d.version, driver: select.value || null }) },
    h('option', { value: '' }, 'Choose a volunteer'), volunteers().map(u => h('option', { value: u.id, selected: u.id === d.driver_id }, `${u.name} (${S.votes[u.id] ? (isYes(S.votes[u.id]) ? 'yes' : 'no') : 'no answer'}, ${stopsOf(u.id).length})`)));
  return h('div.stack', null, free[0] ? btn(`Give to ${free[0].name} (${free[0].id === family?.backup_id ? 'backup' : 'voted yes'}, ${plural(stopsOf(free[0].id).length, 'stop')})`, () => act('assign', { id: d.id, version: d.version, driver: free[0].id }), 'secondary') : null, select);
}
function weekScreen() {
  const live = S.deliveries.filter(d => d.status !== 'skipped');
  const problems = live.filter(d => d.status === 'problem');
  const uncovered = live.filter(d => d.status === 'scheduled' && (!d.driver_id || (S.votes[d.driver_id] && !isYes(S.votes[d.driver_id]))));
  const silent = volunteers().filter(u => !S.votes[u.id]);
  const out = [h('section.hero', null, h('p.kicker', null, 'THIS RUN'), h('h2', null, dayTitle())), weekBar()];
  if (!S.past) {
    const day = h('select', { 'aria-label': 'Delivery day', onchange: () => {
      if (confirm('Change the delivery day? Volunteers will be asked to answer again.')) act('setDay', { week: S.week, day: day.value }); else day.value = S.day; } },
      [['thu', 'Thursday evening'], ['wed', 'Wednesday evening'], ['none', 'No delivery this week']].map(([v, t]) => h('option', { value: v, selected: S.day === v }, t)));
    out.push(card(h('label', null, 'Delivery day', day)));
  }
  if (S.day === 'none') return out;
  out.push(h('div.stats', null, [[live.filter(d => d.status === 'delivered').length + '/' + live.length, 'delivered', 'green'], [boxes(live), 'boxes', 'blue'], [uncovered.length, 'need a driver', 'pink']].map(([n, t, c]) => h(`div.stat.${c}`, null, h('b', null, n), t))));
  if (problems.length) out.push(card(h('h3', null, 'Delivery problems'), problems.map(d => h('div.item', null, h('a', { href: `#stop/${d.id}` }, h('strong', null, d.name)), h('div', null, `${d.problem} · ${who(d.driver_id)?.name ?? 'no volunteer'}`), S.past ? null : reassignControls(d)))));
  if (uncovered.length && !S.past) out.push(card(h('h3', null, 'Needs a replacement'), uncovered.map(d => h('div.item', null, h('strong', null, d.name), h('div.small', null, `${plural(d.boxes, 'box', 'boxes')} · ${d.driver_id ? who(d.driver_id).name + ' cannot deliver' : 'nobody assigned'}`), reassignControls(d)))));
  if (silent.length && !S.past) out.push(card(h('h3', null, `No answer yet (${silent.length})`), h('p.small', null, 'Record an answer you got by phone or message.'), silent.map(u => h('div.ask', null, h('span', null, u.name), btn('Yes', () => act('vote', { week: S.week, driver: u.id, vote: 'yes' }), 'secondary', { 'aria-label': `${u.name} voted yes` }), btn('No', () => act('vote', { week: S.week, driver: u.id, vote: 'no' }), 'plain', { 'aria-label': `${u.name} voted no` })))));
  out.push(h('h3', null, 'Routes'));
  for (const u of S.users.filter(u => stopsOf(u.id).length || (u.is_driver && u.active))) {
    const list = stopsOf(u.id), vote = S.votes[u.id], route = S.routes[u.id];
    out.push(card(h('div.row', null, h('h3', null, u.name), tag(vote ? (isYes(vote) ? 'Yes' : vote === 'wed' ? 'Wednesday only' : 'No') : 'No answer', vote ? (isYes(vote) ? 'delivered' : 'problem') : 'skipped')),
      h('p.small', null, `${plural(list.length, 'stop')}, ${plural(boxes(list), 'box', 'boxes')}${list.length && list.every(d => d.picked) ? ', picked up' : ''}`),
      list.length > u.capacity ? h('p', null, tag(`Over capacity of ${u.capacity} stops`, 'warn')) : null,
      list.map((d, i) => h('a.item', { href: `#stop/${d.id}` }, h('div.row', null, h('span', null, `${i + 1}. ${d.name}`), tag(STATUS[d.status], d.status)))),
      route ? (route.full ? [route.full] : route.parts).map((href, i) => h('a.route-link', { href, target: '_blank', rel: 'noopener' }, route.full ? 'Route in Maps' : `Maps part ${i + 1}`)) : null));
  }
  const rest = S.deliveries.filter(d => d.status === 'skipped' || (!d.driver_id && d.status !== 'scheduled'));
  if (rest.length) out.push(card(h('h3', null, 'Skipped'), rest.map(d => h('div.ask', null, h('span', null, d.name), S.past ? null : btn('Restore', () => act('unskip', { id: d.id, version: d.version }))))));
  if (!S.past) {
    const open = live.filter(d => d.status === 'scheduled');
    if (open.length) { const pick = h('select', { 'aria-label': 'Family to change' }, h('option', { value: '' }, 'Choose a family'), open.map(d => h('option', { value: d.id, selected: d.id === draft.pick }, d.name)));
      const chosen = () => open.find(d => d.id === Number(pick.value));
      const slot = h('div');
      const showPick = () => slot.replaceChildren(...(chosen() ? [reassignControls(chosen()), btn('Skip this week', () => act('skip', { id: chosen().id, version: chosen().version }))] : []));
      pick.onchange = () => { draft.pick = Number(pick.value); showPick(); };
      showPick();
      out.push(card(h('h3', null, 'Change one stop'), h('div.stack', null, pick, slot))); }
  }
  out.push(mapBox(live), btn('Print this list', () => print(), 'plain'));
  return out;
}
function familiesScreen() {
  const list = h('div');
  const search = h('input', { type: 'search', placeholder: 'Search name, address or area', 'aria-label': 'Search families', oninput: () => { dirty = !!search.value; show(); } });
  const show = () => {
    const q = search.value.toLowerCase();
    const found = S.families.filter(f => `${f.name} ${f.address} ${f.area}`.toLowerCase().includes(q));
    list.replaceChildren(...found.map(f => h('a.item', { href: `#family/${f.id}` }, h('div.row', null, h('strong', null, f.name), f.state === 'active' ? null : tag(f.state === 'pending' ? 'To review' : 'Inactive', 'skipped')), h('div.small', null, f.address),
      h('div.small', null, `${plural(f.boxes, 'box', 'boxes')} · ${f.every === 1 ? 'weekly' : f.every === 2 ? 'every 2 weeks' : 'every 4 weeks'} · ${who(f.driver_id)?.name ?? 'no usual volunteer'}`))));
    if (!found.length) list.replaceChildren(card(h('p', null, 'No families found.')));
  };
  show();
  return [h('h2', null, `Families (${S.families.length})`), h('div.actions', null, h('a.route-link', { href: '#family/new' }, 'Add a family'), h('a.route-link', { href: '#import' }, 'Import a list')), search, list];
}
function formScreen(title, back, fields, values, submit, extra) {
  const inputs = {};
  const rows = fields.map(([key, label, type, options, required]) => {
    const value = values[key] ?? '';
    const el = type === 'select' ? h('select', null, options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value) }, t)))
      : type === 'textarea' ? h('textarea', null, value) : h('input', { type: type || 'text', value, required: !!required, min: type === 'number' ? 1 : null });
    inputs[key] = el;
    return h('label', null, label, el);
  });
  return [h('a.back', { href: back }, '← Back'), h('h2', null, title),
    card(h('form', { oninput: () => dirty = true, onsubmit: e => { e.preventDefault(); submit(Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value]))); } }, rows, h('button.primary', null, 'Save'))), extra];
}
function familyForm(id) {
  const f = id === 'new' ? { boxes: 1, every: 1, state: 'active', anchor: S.coming } : S.families.find(x => x.id === Number(id));
  if (!f) return familiesScreen();
  const people = [['', 'Nobody'], ...volunteers().map(u => [u.id, u.name])];
  return formScreen(id === 'new' ? 'Add a family' : f.name, '#families', [
    ['name', 'Family name', 'text', null, true], ['address', 'Address', 'text', null, true], ['area', 'Area'], ['boxes', 'Boxes', 'number'],
    ['instructions', 'Drop-off instructions (the volunteer sees this)', 'textarea'],
    ['driver_id', 'Usual volunteer', 'select', people], ['backup_id', 'Backup volunteer', 'select', people],
    ['every', 'How often', 'select', [[1, 'Every week'], [2, 'Every 2 weeks'], [4, 'Every 4 weeks']]], ['anchor', 'Counting from (a delivery Thursday)', 'date'],
    ['state', 'Status', 'select', [['active', 'Active'], ['pending', 'To review'], ['inactive', 'Inactive']]],
    ['pause_from', 'Pause from', 'date'], ['pause_to', 'Pause until', 'date'],
    ['phone', 'Phone', 'tel'], ['email', 'Email', 'email'], ['rabbi', 'Rabbi'], ['shul', 'Shul'], ['contact', 'Preferred contact'], ['signup_on', 'Signed up', 'date'],
    ['private_notes', 'Private notes (coordinator only)', 'textarea'], ['place', 'Public map stand-in (practice data)'], ['lat', 'Latitude'], ['lng', 'Longitude']],
    f, values => act('saveFamily', { family: { ...values, id: f.id } }, () => { dirty = false; location.hash = '#families'; }));
}
function codeCard(out) {
  dirty = true;
  app.replaceChildren(card(h('h2', null, 'Sign-in code'), h('p', null, `Phone ${out.phone}`), h('p.code', null, out.code),
    h('p', null, 'Give this to the volunteer now. It is not shown again.'), btn('Done', () => { dirty = false; go('#volunteers'); render(); }, 'primary')));
  scrollTo(0, 0);
}
async function withCode(cmd, args) {
  try { const out = await api('/api/do', { cmd, args }); dirty = false; await load(); if (out.code) codeCard(out); else go('#volunteers'); }
  catch (e) { say(e.message); }
}
function volunteersScreen() {
  return [h('h2', null, 'Volunteers'), h('a.route-link', { href: '#volunteer/new' }, 'Add a volunteer'),
    S.users.filter(u => !u.is_coord).map(u => h('a.item', { href: `#volunteer/${u.id}` }, h('div.row', null, h('strong', null, u.name), u.active ? null : tag('Inactive', 'skipped')),
      h('div.small', null, `${u.phone} · ${u.kind} · ${plural(S.families.filter(f => f.driver_id === u.id).length, 'usual family', 'usual families')}`)))];
}
function volunteerForm(id) {
  const u = id === 'new' ? { capacity: 9, kind: 'steady', active: 1 } : S.users.find(x => x.id === Number(id));
  if (!u) return volunteersScreen();
  const fields = [['name', 'Name', 'text', null, true], ['phone', 'Mobile number', 'tel', null, true], ['email', 'Email', 'email'], ['area', 'Area'], ['vehicle', 'Vehicle'], ['capacity', 'Most stops in one run', 'number'],
    ['kind', 'Kind', 'select', [['steady', 'Steady'], ['temporary', 'Substitute']]], ['notes', 'Notes (coordinator only)', 'textarea']];
  if (id !== 'new') fields.push(['active', 'Status', 'select', [[1, 'Active'], [0, 'Inactive']]]);
  return formScreen(id === 'new' ? 'Add a volunteer' : u.name, '#volunteers', fields, u, values => withCode('saveVolunteer', { volunteer: { ...values, id: u.id } }),
    id === 'new' ? null : card(h('p', null, 'Lost the code or the phone? A new code signs out the old one.'), btn('Make a new code', () => withCode('newCode', { id: u.id }), 'secondary')));
}
function importScreen() {
  const file = h('input', { type: 'file', accept: '.csv,text/csv', 'aria-label': 'CSV file' });
  const result = h('div');
  file.onchange = async () => {
    say(''); dirty = true;
    try {
      const csv = await file.files[0].text();
      const { rows } = await api('/api/do', { cmd: 'importPreview', args: { csv } });
      const good = rows.filter(r => !r.error).length;
      result.replaceChildren(card(h('h3', null, `${good} ready, ${rows.length - good} with problems`),
        rows.filter(r => r.error).map(r => h('p', null, `Line ${r.line}: ${r.error}`)),
        good ? btn(`Import ${good} for review`, () => act('importCommit', { csv }, () => { dirty = false; location.hash = '#families'; }), 'primary') : null));
    } catch (e) { say(e.message); }
  };
  return [h('a.back', { href: '#families' }, '← Back'), h('h2', null, 'Import families'),
    card(h('p', null, 'Save your spreadsheet as CSV. The first line must include name, address, boxes. You can also have phone, email, area, instructions.'), h('p', null, 'Imported families wait under "To review" until you make them active.'), file), result];
}
function moreScreen() {
  const settings = formScreen('Settings', '#', [
    ['warehouse', 'Pickup place (name volunteers see)'], ['warehouse_place', 'Pickup address for Maps'], ['warehouse_lat', 'Pickup latitude'], ['warehouse_lng', 'Pickup longitude'],
    ['show_names', 'Volunteers see families as', 'select', [['name', 'Family name'], ['number', 'A number']]],
    ['maps', 'Google Maps and map pictures', 'select', [['off', 'Off'], ['on', 'On (sends addresses to Google when tapped)']]]],
    S.settings, values => act('saveSettings', { values }, () => { dirty = false; say(''); })).slice(1);
  return [settings,
    card(h('h3', null, 'Past weeks'), S.weeks.filter(w => w.week <= S.current).map(w => h('div.ask', null, h('span', null, `${fmt(w.week)}: ${w.done ?? 0} of ${w.total} delivered${w.problems ? `, ${w.problems} problems` : ''}`), btn('Open', () => { week = w.week; location.hash = ''; load(); })))),
    card(h('h3', null, 'Backup'), h('p', null, 'The file holds private household details. Keep it somewhere safe.'), h('a.route-link', { href: '/api/backup' }, 'Download backup')),
    card(h('h3', null, 'Recent changes'), S.audit.map(a => h('p.small', null, `${a.actor ?? ''}: ${a.action} ${a.detail}`))),
    S.alerts.some(a => !a.seen) ? alertsScreen() : null];
}
function mapBox(list) {
  const points = list.filter(d => d.lat != null && d.lng != null);
  if (S.settings.maps !== 'on' || !points.length || !window.L) return null;
  const el = h('div.map', { role: 'img', 'aria-label': 'Map of stops' });
  setTimeout(() => {
    if (!el.isConnected) return;
    const map = L.map(el); maps.push(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(map);
    const bounds = points.map((d, i) => { L.marker([d.lat, d.lng], { icon: L.divIcon({ className: `marker ${d.status}`, html: String(i + 1), iconSize: [30, 30] }) }).addTo(map); return [d.lat, d.lng]; });
    map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
  });
  return el;
}
(async () => { try { await api('/api/state'); start(); } catch { loginScreen(); } })();
