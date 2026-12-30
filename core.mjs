// Data and rules. Every read and write goes through here and checks who is asking.
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, randomInt } from 'node:crypto';

export const PROBLEMS = ['Nobody home', 'Could not get in', 'Wrong address', 'Something else'];
const SCHEMA = `
create table if not exists users(id integer primary key, name text not null, phone text not null unique, email text default '',
  area text default '', vehicle text default '', capacity integer not null default 9, kind text default 'steady',
  is_coord integer not null default 0, is_driver integer not null default 1, active integer not null default 1,
  notes text default '', salt blob, hash blob);
create table if not exists families(id integer primary key, name text not null, phone text default '', email text default '',
  address text not null, area text default '', place text default '', lat real, lng real, boxes integer not null default 1 check(boxes>0),
  instructions text default '', private_notes text default '', rabbi text default '', shul text default '', contact text default '',
  signup_on text default '', every integer not null default 1, anchor text default '', driver_id integer references users,
  backup_id integer references users, state text not null default 'active' check(state in('active','pending','inactive')),
  pause_from text default '', pause_to text default '');
create table if not exists weeks(week text primary key, day text not null default 'thu' check(day in('thu','wed','none')));
create table if not exists deliveries(id integer primary key, week text not null references weeks, family_id integer not null references families,
  driver_id integer references users, manual integer not null default 0, boxes integer not null, name text not null, address text not null,
  place text default '', lat real, lng real, instructions text default '', position integer not null default 0,
  status text not null default 'scheduled' check(status in('scheduled','en_route','delivered','problem','skipped')),
  problem text default '', skipped_by text default '', picked integer not null default 0, version integer not null default 1,
  unique(week,family_id));
create table if not exists votes(week text, driver_id integer references users, vote text check(vote in('yes','no','wed')), primary key(week,driver_id));
create table if not exists notes(id integer primary key, delivery_id integer references deliveries, author_id integer, audience_id integer, body text, at text);
create table if not exists alerts(id integer primary key, user_id integer, delivery_id integer, body text, at text, seen integer default 0);
create table if not exists audit(id integer primary key, at text, actor_id integer, action text, detail text);
create table if not exists settings(key text primary key, value text);
create table if not exists sessions(token text primary key, user_id integer references users, until integer);
`;
const DEFAULTS = { warehouse: 'Tomchei Shabbos warehouse', warehouse_place: '', warehouse_lat: '', warehouse_lng: '', show_names: 'name', maps: 'off' };

// A 'Wednesday only' answer counts only in a week that delivers on Wednesday.
export const isYes = (vote, day) => day !== 'none' && (vote === 'yes' || (vote === 'wed' && day === 'wed'));
export class Refused extends Error {}
const need = (ok, msg) => { if (!ok) throw new Refused(msg); };
const clean = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const isDate = v => /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v));
export const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
// A week is named by its Thursday. This gives the coming Thursday, or today if it is Thursday.
export function thursdayFor(now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now);
  return addDays(today, (4 - new Date(today).getUTCDay() + 7) % 7);
}
export function newCode() {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  return Array.from({ length: 8 }, () => abc[randomInt(abc.length)]).join('');
}

export function openStore(file = ':memory:', clock = () => new Date()) {
  const db = new DatabaseSync(file);
  db.exec('pragma foreign_keys=on; pragma journal_mode=wal;' + SCHEMA);
  const all = (sql, ...a) => db.prepare(sql).all(...a).map(r => ({ ...r }));
  const one = (sql, ...a) => all(sql, ...a)[0];
  const exec = (sql, ...a) => db.prepare(sql).run(...a);
  const tx = fn => { db.exec('begin immediate'); try { const v = fn(); db.exec('commit'); return v; } catch (e) { db.exec('rollback'); throw e; } };
  for (const [k, v] of Object.entries(DEFAULTS)) exec('insert or ignore into settings values(?,?)', k, v);
  const settings = () => Object.fromEntries(all('select * from settings').map(r => [r.key, r.value]));
  const coming = () => thursdayFor(clock());
  // The run stays open through Friday, so late stops can still be recorded.
  const current = () => thursdayFor(new Date(clock().getTime() - 864e5));
  const stamp = () => clock().toISOString();
  const audit = (actor, action, detail = '') => exec('insert into audit(at,actor_id,action,detail) values(?,?,?,?)', stamp(), actor, action, String(detail));
  const alert = (user, delivery, body) => user && exec('insert into alerts(user_id,delivery_id,body,at) values(?,?,?,?)', user, delivery, body, stamp());
  const alertCoords = (delivery, body) => all('select id from users where is_coord=1 and active=1').forEach(u => alert(u.id, delivery, body));

  // ---------- weekly engine ----------
  function due(f, week) {
    if (f.state !== 'active') return false;
    if (f.pause_from && f.pause_to && week >= f.pause_from && addDays(week, -1) <= f.pause_to) return false;
    if (f.every > 1) {
      const weeks = Math.round((Date.parse(week) - Date.parse(f.anchor || week)) / 6048e5);
      if (((weeks % f.every) + f.every) % f.every) return false;
    }
    return true;
  }
  const activeDriver = id => id && one('select id from users where id=? and active=1 and is_driver=1', id)?.id || null;
  // Safe to run any number of times: one delivery per family per week.
  function syncFamily(f, week, isNew) {
    const d = one('select * from deliveries where week=? and family_id=?', week, f.id);
    if (!due(f, week)) {
      if (d && d.status === 'scheduled') exec("update deliveries set status='skipped',skipped_by='rule',version=version+1 where id=?", d.id);
      return;
    }
    if (!d) {
      // On Friday, a newly added family starts with the coming run, not the one just finished.
      if (!isNew && week < coming()) return;
      const pos = one('select coalesce(max(position),0)+1 n from deliveries where week=?', week).n;
      exec('insert into deliveries(week,family_id,driver_id,boxes,name,address,place,lat,lng,instructions,position) values(?,?,?,?,?,?,?,?,?,?,?)',
        week, f.id, activeDriver(f.driver_id), f.boxes, f.name, f.address, f.place, f.lat, f.lng, f.instructions, pos);
      return;
    }
    const revive = d.status === 'skipped' && d.skipped_by === 'rule';
    if (d.status !== 'scheduled' && !revive) return;
    const driver = d.manual ? d.driver_id : activeDriver(f.driver_id);
    const next = [driver, f.boxes, f.name, f.address, f.place, f.lat, f.lng, f.instructions];
    const prev = [d.driver_id, d.boxes, d.name, d.address, d.place, d.lat, d.lng, d.instructions];
    if (!revive && JSON.stringify(next) === JSON.stringify(prev)) return;
    const repick = driver !== d.driver_id || f.boxes > d.boxes;
    exec("update deliveries set driver_id=?,boxes=?,name=?,address=?,place=?,lat=?,lng=?,instructions=?,status='scheduled',skipped_by='',picked=?,version=version+1 where id=?",
      ...next, repick ? 0 : d.picked, d.id);
  }
  function ensureWeek(week) {
    if (week < current()) return;
    tx(() => {
      const isNew = exec('insert or ignore into weeks(week) values(?)', week).changes > 0;
      if (one('select day from weeks where week=?', week).day === 'none') return;
      for (const f of all('select * from families')) syncFamily(f, week, isNew);
    });
  }
  const resync = () => all('select week from weeks where week>=?', current()).forEach(w => ensureWeek(w.week));

  // ---------- reading ----------
  const publicUser = ({ salt, hash, ...u }) => u;
  function read(user, wanted, view) {
    const now = current(), next = addDays(now, 7);
    ensureWeek(now); ensureWeek(next);
    let week = wanted && isDate(wanted) && one('select 1 x from weeks where week=?', wanted) ? wanted : now;
    const s = settings();
    const coord = user.is_coord && view !== 'driver';
    // Volunteers see only this week and next week.
    if (!coord && week !== next) week = now;
    const day = one('select day from weeks where week=?', week).day;
    const base = { week, current: now, next, coming: coming(), day, past: week < now, view: coord ? 'coord' : 'driver',
      me: { id: user.id, name: user.name, is_coord: user.is_coord, is_driver: user.is_driver },
      settings: s, problems: PROBLEMS,
      alerts: all('select id,delivery_id,body,at,seen from alerts where user_id=? order by id desc limit 30', user.id) };
    const deliveries = all('select * from deliveries where week=? order by position,id', week);
    const notes = all('select n.id,n.delivery_id,n.body,n.at,n.audience_id,u.name author from notes n join users u on u.id=n.author_id join deliveries d on d.id=n.delivery_id where d.week=? order by n.id', week);
    const votes = Object.fromEntries(all('select driver_id,vote from votes where week=?', week).map(v => [v.driver_id, v.vote]));
    if (coord) return { ...base, votes, deliveries, notes,
      weeks: all('select w.week,w.day,count(d.id) total,sum(d.status=\'delivered\') done,sum(d.status=\'problem\') problems from weeks w left join deliveries d on d.week=w.week and d.status<>\'skipped\' group by w.week order by w.week desc limit 12'),
      families: all('select * from families order by name'), users: all('select * from users order by name').map(publicUser),
      audit: all('select a.at,a.action,a.detail,u.name actor from audit a left join users u on u.id=a.actor_id order by a.id desc limit 40') };
    const vote = votes[user.id] ?? null, confirmed = isYes(vote, day);
    const mine = deliveries.filter(d => d.driver_id === user.id && d.status !== 'skipped').map(d => ({
      id: d.id, position: d.position, boxes: d.boxes, status: d.status, problem: d.problem, picked: d.picked, version: d.version,
      name: s.show_names === 'name' ? d.name : `Family ${d.family_id}`,
      // Where a family lives is shown only after the volunteer says yes.
      ...(confirmed ? { address: d.address, place: d.place, lat: d.lat, lng: d.lng, instructions: d.instructions } : {}) }));
    const ids = new Set(mine.map(d => d.id));
    return { ...base, vote, deliveries: mine, notes: confirmed ? notes.filter(n => ids.has(n.delivery_id) && n.audience_id === user.id) : [] };
  }

  // ---------- writing ----------
  const getDelivery = (id, version) => {
    const d = one('select * from deliveries where id=?', Number(id));
    need(d, 'That delivery was not found.');
    need(d.week >= current(), 'Past weeks cannot be changed.');
    need(version === undefined || d.version === version, 'This changed on another phone. Check it and try again.');
    return d;
  };
  const openWeek = w => { need(isDate(w) && w >= current() && one('select 1 x from weeks where week=?', w), 'Choose this week or a coming week.'); return w; };
  const coordOnly = u => need(u.is_coord, 'Only the coordinator can do that.');
  const driverRow = id => { const r = one('select * from users where id=? and is_driver=1 and active=1', Number(id)); need(r, 'Choose an active volunteer.'); return r; };
  const load = (week, driver) => one("select count(*) n from deliveries where week=? and driver_id=? and status<>'skipped'", week, driver).n;

  function familyValues(f) {
    const num = v => v === '' || v === null || v === undefined ? null : Number(v);
    const v = {
      name: clean(f.name, 80), phone: clean(f.phone, 30), email: clean(f.email, 120), address: clean(f.address), area: clean(f.area, 60),
      place: clean(f.place), lat: num(f.lat), lng: num(f.lng), boxes: Number(f.boxes || 1), instructions: clean(f.instructions, 300),
      private_notes: clean(f.private_notes, 1000), rabbi: clean(f.rabbi, 80), shul: clean(f.shul, 80), contact: clean(f.contact, 40),
      signup_on: clean(f.signup_on, 10), every: Number(f.every || 1), anchor: clean(f.anchor, 10) || coming(),
      driver_id: f.driver_id ? driverRow(f.driver_id).id : null, backup_id: f.backup_id ? driverRow(f.backup_id).id : null,
      state: ['active', 'pending', 'inactive'].includes(f.state) ? f.state : 'active', pause_from: clean(f.pause_from, 10), pause_to: clean(f.pause_to, 10) };
    need(v.name && v.address, 'A family needs a name and an address.');
    need(Number.isInteger(v.boxes) && v.boxes > 0 && v.boxes < 50, 'Boxes must be a whole number from 1 to 49.');
    need([1, 2, 4].includes(v.every), 'Choose how often.');
    need((!v.pause_from && !v.pause_to) || (isDate(v.pause_from) && isDate(v.pause_to) && v.pause_from <= v.pause_to), 'Give both pause dates, in order.');
    need([v.lat, v.lng].every(n => n === null || Number.isFinite(n)), 'The map point is not a number.');
    return v;
  }
  const insert = (table, v) => Number(exec(`insert into ${table}(${Object.keys(v)}) values(${Object.keys(v).map(() => '?')})`, ...Object.values(v)).lastInsertRowid);
  const update = (table, id, v) => exec(`update ${table} set ${Object.keys(v).map(k => k + '=?')} where id=?`, ...Object.values(v), id);
  function setCode(id, code = newCode()) {
    const salt = randomBytes(16);
    exec('update users set salt=?,hash=? where id=?', salt, scryptSync(code, salt, 32), id);
    exec('delete from sessions where user_id=?', id);
    return code;
  }
  const phoneKey = p => String(p ?? '').replace(/\D/g, '');
  function userValues(u) {
    const v = { name: clean(u.name, 80), phone: phoneKey(u.phone), email: clean(u.email, 120), area: clean(u.area, 60), vehicle: clean(u.vehicle, 60),
      capacity: Number(u.capacity || 9), kind: u.kind === 'temporary' ? 'temporary' : 'steady', notes: clean(u.notes, 1000) };
    need(v.name && v.phone.length >= 7, 'A volunteer needs a name and a phone number.');
    need(Number.isInteger(v.capacity) && v.capacity > 0, 'Capacity must be a whole number.');
    return v;
  }

  // Comma-separated text with quoted fields.
  function parseCsv(text) {
    const rows = [[]]; let cell = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
      else if (c === '"') quoted = true;
      else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
      else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); }
      else cell += c;
    }
    rows.at(-1).push(cell.replace(/\r$/, ''));
    return rows.filter(r => r.some(x => x.trim()));
  }
  function checkImport(text) {
    const [head = [], ...rows] = parseCsv(String(text ?? ''));
    const cols = head.map(h => h.trim().toLowerCase());
    need(['name', 'address', 'boxes'].every(c => cols.includes(c)), 'The first line must include: name,address,boxes');
    need(rows.length <= 1000, 'Import up to 1,000 rows at a time.');
    const key = a => a.toLowerCase().replace(/[^a-z0-9]/g, '');
    const seen = new Set(all('select address from families').map(f => key(f.address)));
    return rows.map((r, i) => {
      const get = c => (r[cols.indexOf(c)] ?? '').trim();
      const row = { line: i + 2, name: get('name'), address: get('address'), boxes: get('boxes'), phone: get('phone'), email: get('email'), area: get('area'), instructions: get('instructions') };
      let error = '';
      if (!row.name || !row.address) error = 'Missing name or address';
      else if (!/^[1-9]\d?$/.test(row.boxes)) error = 'Boxes is not a number from 1 to 99';
      else if (seen.has(key(row.address))) error = 'Address already on file';
      seen.add(key(row.address));
      return { ...row, error };
    });
  }

  const commands = {
    vote(u, { week, vote, driver }) {
      const id = u.is_coord && driver ? Number(driver) : u.id;
      driverRow(id); openWeek(week); need(['yes', 'no', 'wed'].includes(vote), 'Choose yes or no.');
      exec('insert into votes values(?,?,?) on conflict(week,driver_id) do update set vote=excluded.vote', week, id, vote);
      if (vote === 'no' && load(week, id)) alertCoords(null, `${one('select name from users where id=?', id).name} cannot deliver. A replacement is needed.`);
      audit(u.id, 'vote', `${id} ${week} ${vote}`);
    },
    pickup(u, { week }) {
      openWeek(week);
      need(isYes(one('select vote from votes where week=? and driver_id=?', week, u.id)?.vote, one('select day from weeks where week=?', week).day), 'Vote yes first.');
      const r = exec("update deliveries set picked=1,version=version+1 where week=? and driver_id=? and picked=0 and status<>'skipped'", week, u.id);
      need(r.changes, 'There is nothing new to pick up.');
      audit(u.id, 'picked up', week);
    },
    status(u, { id, version, status, reason }) {
      const d = getDelivery(id, version);
      need(u.is_coord || d.driver_id === u.id, 'That delivery is not yours.');
      const moves = { scheduled: ['en_route', 'delivered', 'problem'], en_route: ['delivered', 'problem'], delivered: ['scheduled'], problem: ['scheduled', 'delivered'] };
      need(moves[d.status]?.includes(status), 'That change is not possible now.');
      if (!u.is_coord) need(d.picked, 'Confirm pickup first.');
      if (status === 'problem') { need(PROBLEMS.includes(reason), 'Choose what went wrong.'); alertCoords(d.id, `${d.name}: ${reason}`); }
      exec('update deliveries set status=?,problem=?,version=version+1 where id=?', status, status === 'problem' ? reason : '', d.id);
      audit(u.id, status, d.name);
    },
    assign(u, { id, version, driver }) {
      coordOnly(u);
      const d = getDelivery(id, version);
      need(['scheduled', 'problem'].includes(d.status), 'Only an unfinished delivery can be reassigned.');
      const to = driver ? driverRow(driver) : null;
      if (to?.id === d.driver_id) return;
      if (to) need(load(d.week, to.id) < to.capacity, `${to.name} is full.`);
      exec("update deliveries set driver_id=?,manual=1,picked=0,status='scheduled',problem='',version=version+1 where id=?", to?.id ?? null, d.id);
      alert(d.driver_id, d.id, 'A stop was removed from your route.');
      alert(to?.id, d.id, 'You have a new stop.');
      audit(u.id, 'assigned', `${d.name} to ${to?.name ?? 'nobody'}`);
    },
    skip(u, { id, version }) {
      coordOnly(u); const d = getDelivery(id, version);
      need(d.status === 'scheduled', 'Only a scheduled delivery can be skipped.');
      exec("update deliveries set status='skipped',skipped_by='coord',version=version+1 where id=?", d.id);
      alert(d.driver_id, d.id, 'A stop was skipped this week.'); audit(u.id, 'skipped', d.name);
    },
    unskip(u, { id, version }) {
      coordOnly(u); const d = getDelivery(id, version);
      need(d.status === 'skipped', 'That delivery is not skipped.');
      exec("update deliveries set status='scheduled',skipped_by='',picked=0,version=version+1 where id=?", d.id);
      audit(u.id, 'restored', d.name);
    },
    setDay(u, { week, day }) {
      coordOnly(u); openWeek(week); need(['thu', 'wed', 'none'].includes(day), 'Choose a day.');
      if (one('select day from weeks where week=?', week).day === day) return;
      exec('update weeks set day=? where week=?', day, week);
      // A yes for one day is not a yes for another, so volunteers answer again.
      exec(day === 'wed' ? "delete from votes where week=? and vote<>'wed'" : 'delete from votes where week=?', week);
      const word = { thu: 'on Thursday', wed: 'on Wednesday', none: 'cancelled' }[day];
      all('select id from users where is_driver=1 and active=1').forEach(x => alert(x.id, null, day === 'none' ? `Delivery for the week of ${week} is cancelled.` : `Delivery is now ${word}. Please answer again.`));
      if (day === 'none') exec("update deliveries set status='skipped',skipped_by='rule',version=version+1 where week=? and status='scheduled'", week);
      audit(u.id, 'delivery day', `${week} ${day}`);
    },
    order(u, { week, driver, ids }) {
      openWeek(week);
      const who = u.is_coord ? Number(driver) : u.id;
      const mine = all('select id from deliveries where week=? and driver_id=?', week, who).map(d => d.id);
      need(Array.isArray(ids) && ids.every(i => mine.includes(i)), 'That route changed. Try again.');
      ids.forEach((i, n) => exec('update deliveries set position=?,version=version+1 where id=?', n + 1, i));
    },
    note(u, { id, body }) {
      const d = getDelivery(id); const text = clean(body, 300);
      need(u.is_coord || d.driver_id === u.id, 'That delivery is not yours.');
      need(text && d.driver_id, 'Write a note for a stop that has a volunteer.');
      exec('insert into notes(delivery_id,author_id,audience_id,body,at) values(?,?,?,?,?)', d.id, u.id, d.driver_id, text, stamp());
      if (u.is_coord && d.driver_id !== u.id) alert(d.driver_id, d.id, 'New note on a stop.'); else alertCoords(d.id, `Note on ${d.name}`);
    },
    seen(u) { exec('update alerts set seen=1 where user_id=?', u.id); },
    saveFamily(u, { family }) {
      coordOnly(u); const v = familyValues(family);
      const id = Number(family.id) || insert('families', v);
      if (family.id) { need(one('select 1 x from families where id=?', id), 'Family not found.'); update('families', id, v); }
      audit(u.id, 'saved family', v.name);
    },
    saveVolunteer(u, { volunteer }) {
      coordOnly(u); const v = userValues(volunteer), id = Number(volunteer.id);
      need(!one('select 1 x from users where phone=? and id<>?', v.phone, id || 0), 'That phone number is already used.');
      audit(u.id, 'saved volunteer', v.name);
      if (!id) { const made = insert('users', v); return { code: setCode(made), phone: v.phone }; }
      const old = one('select * from users where id=?', id); need(old, 'Volunteer not found.');
      const active = volunteer.active === '0' || volunteer.active === 0 ? 0 : 1;
      need(active || !old.is_coord, 'A coordinator cannot be deactivated here.');
      update('users', id, { ...v, active });
      if (!active) {
        exec('delete from sessions where user_id=?', id);
        exec('update families set driver_id=null where driver_id=?', id);
        exec('update families set backup_id=null where backup_id=?', id);
        exec("update deliveries set driver_id=null,manual=0,picked=0,version=version+1 where driver_id=? and week>=? and status in('scheduled','problem')", id, current());
      }
    },
    newCode(u, { id }) {
      coordOnly(u); const who = one('select * from users where id=?', Number(id)); need(who && !who.is_coord, 'Choose a volunteer.');
      audit(u.id, 'new sign-in code', who.name); return { code: setCode(who.id), phone: who.phone };
    },
    saveSettings(u, { values }) {
      coordOnly(u);
      need(['name', 'number'].includes(values.show_names) && ['on', 'off'].includes(values.maps), 'Check the settings.');
      for (const k of Object.keys(DEFAULTS)) exec('update settings set value=? where key=?', clean(values[k]), k);
      audit(u.id, 'changed settings');
    },
    importPreview(u, { csv }) { coordOnly(u); return { rows: checkImport(csv) }; },
    importCommit(u, { csv }) {
      coordOnly(u); const good = checkImport(csv).filter(r => !r.error);
      // Imported households wait for review before they are put on any route.
      for (const r of good) insert('families', familyValues({ ...r, state: 'pending' }));
      audit(u.id, 'imported families', good.length); return { added: good.length };
    },
  };

  return {
    db, settings, current, ensureWeek, read,
    run(user, cmd, args = {}) {
      need(Object.hasOwn(commands, cmd), 'Unknown action.');
      ensureWeek(current()); ensureWeek(addDays(current(), 7));
      const out = tx(() => commands[cmd](user, args));
      if (['saveFamily', 'saveVolunteer', 'setDay', 'status'].includes(cmd)) resync();
      return out;
    },
    resync,
    addUser(v, code) { const id = insert('users', { ...userValues(v), is_coord: v.is_coord ? 1 : 0, is_driver: v.is_driver === 0 ? 0 : 1 }); setCode(id, code); return id; },
    addFamily(v) { return insert('families', familyValues(v)); },
    setCode,
    login(phone, code) {
      const u = one('select * from users where phone=? and active=1', phoneKey(phone));
      const hash = scryptSync(String(code ?? '').trim().slice(0, 128), u?.salt ?? Buffer.alloc(16), 32);
      return u?.hash && timingSafeEqual(hash, u.hash) ? publicUser(u) : null;
    },
    startSession(token, user, until) { exec('delete from sessions where until<?', Date.now()); exec('insert into sessions values(?,?,?)', token, user, until); },
    sessionUser(token) { const u = one('select u.* from sessions s join users u on u.id=s.user_id where s.token=? and s.until>? and u.active=1', token, Date.now()); return u && publicUser(u); },
    endSession(token) { exec('delete from sessions where token=?', token); },
    hasUsers: () => !!one('select 1 x from users limit 1'),
  };
}
