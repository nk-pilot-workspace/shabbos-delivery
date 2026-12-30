import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openStore, thursdayFor, addDays } from './core.mjs';
import { seedSample } from './seed.mjs';

function setup() {
  let now = new Date('2026-12-28T15:00:00Z');
  const store = openStore(':memory:', () => now);
  seedSample(store, 'TESTCODE');
  const user = phone => store.login(phone, 'TESTCODE');
  return { store, coord: user('3055550100'), dina: user('305-555-0150'), eli: user('3055550151'), week: thursdayFor(now), later: d => { now = new Date(now.getTime() + d * 864e5); } };
}
const see = (s, u, week) => s.store.read(u, week);

test('a week is created once, from active families', () => {
  const s = setup();
  assert.equal(s.week, '2026-12-31');
  assert.equal(see(s, s.coord).deliveries.length, 18);
  assert.equal(see(s, s.coord).deliveries.length, 18);
});
test('a volunteer sees no address until answering yes, and only their own stops', () => {
  const s = setup();
  let v = see(s, s.dina);
  assert.equal(v.deliveries.length, 5);
  assert.ok(v.deliveries.every(d => !d.address && !d.instructions));
  assert.ok(!('families' in v) && !('users' in v));
  s.store.run(s.dina, 'vote', { week: s.week, vote: 'yes' });
  v = see(s, s.dina);
  assert.ok(v.deliveries.every(d => d.address));
  assert.ok(!JSON.stringify(v).includes('example.test'));
});
test('volunteers cannot touch others or do coordinator work', () => {
  const s = setup();
  const other = see(s, s.coord).deliveries.find(d => d.driver_id === s.eli.id);
  assert.throws(() => s.store.run(s.dina, 'status', { id: other.id, version: other.version, status: 'delivered' }), /not yours/);
  assert.throws(() => s.store.run(s.dina, 'assign', { id: other.id, version: other.version, driver: s.dina.id }), /coordinator/);
  assert.throws(() => s.store.run(s.dina, 'saveFamily', { family: {} }), /coordinator/);
  assert.throws(() => s.store.run(s.dina, '__proto__', {}), /Unknown/);
});
test('pickup, problem, replacement who already picked up', () => {
  const s = setup(); const { store, week, dina, eli, coord } = s;
  for (const u of [dina, eli]) { store.run(u, 'vote', { week, vote: 'yes' }); store.run(u, 'pickup', { week }); }
  let d = see(s, dina).deliveries[0];
  store.run(dina, 'status', { id: d.id, version: d.version, status: 'problem', reason: 'Nobody home' });
  assert.throws(() => store.run(dina, 'status', { id: d.id, version: d.version, status: 'delivered' }), /another phone/);
  d = see(s, coord).deliveries.find(x => x.id === d.id);
  store.run(coord, 'assign', { id: d.id, version: d.version, driver: eli.id });
  const got = see(s, eli).deliveries.find(x => x.id === d.id);
  assert.equal(got.status, 'scheduled');
  assert.equal(got.picked, 0);
  store.run(eli, 'pickup', { week });
  assert.ok(see(s, eli).deliveries.every(x => x.picked));
});
test('the next week starts fresh and keeps history', () => {
  const s = setup(); const { store, week, dina, coord } = s;
  store.run(dina, 'vote', { week, vote: 'yes' });
  store.run(dina, 'pickup', { week });
  const d = see(s, dina).deliveries[0];
  store.run(dina, 'status', { id: d.id, version: d.version, status: 'delivered' });
  s.later(7);
  const v = see(s, dina);
  assert.equal(v.week, addDays(week, 7));
  assert.equal(v.vote, null);
  assert.ok(v.deliveries.every(x => x.status === 'scheduled' && !x.picked));
  assert.equal(see(s, coord, week).deliveries.find(x => x.id === d.id).status, 'delivered');
  assert.equal(see(s, dina, week).week, v.week);
  assert.throws(() => store.run(coord, 'skip', { id: d.id }), /Past weeks/);
});
test('a run can still be finished on Friday, and closes on Saturday', () => {
  const s = setup(); const { store, week, dina, coord } = s;
  store.run(dina, 'vote', { week, vote: 'yes' });
  store.run(dina, 'pickup', { week });
  const [a, b] = see(s, dina).deliveries;
  s.later(3 + 14.1 / 24); // Friday 12:06am in New York
  assert.equal(see(s, dina).week, week);
  store.run(dina, 'status', { id: a.id, version: a.version, status: 'delivered' });
  store.run(coord, 'status', { id: b.id, version: b.version, status: 'delivered' });
  // A family added after the run starts with the coming Thursday.
  store.run(coord, 'saveFamily', { family: { name: 'New', address: '9 New St', every: 2 } });
  assert.equal(see(s, coord).deliveries.length, 18);
  assert.equal(see(s, coord, addDays(week, 7)).deliveries.length, 19);
  s.later(23.8 / 24); // Friday 11:54pm
  assert.equal(see(s, dina).week, week);
  s.later(0.2 / 24); // Saturday 12:06am
  assert.equal(see(s, dina).week, addDays(week, 7));
  assert.throws(() => store.run(coord, 'skip', { id: a.id }), /Past weeks/);
});
test('a site first opened on a Friday still has a run to show', () => {
  const s = setup(); s.later(4);
  assert.equal(see(s, s.coord).deliveries.length, 18);
});
test('Wednesday, cancelled weeks, pauses and every other week', () => {
  const s = setup(); const { store, week, dina, coord } = s;
  store.run(dina, 'vote', { week, vote: 'wed' });
  assert.ok(see(s, dina).deliveries.every(d => !d.address));
  store.run(coord, 'setDay', { week, day: 'wed' });
  assert.ok(see(s, dina).deliveries.every(d => d.address));
  store.run(coord, 'setDay', { week, day: 'none' });
  assert.equal(see(s, dina).deliveries.length, 0);
  store.run(coord, 'setDay', { week, day: 'thu' });
  assert.equal(see(s, dina).deliveries.length, 5);
  const [a, b] = see(s, coord).families.filter(f => f.driver_id === dina.id);
  store.run(coord, 'saveFamily', { family: { ...a, pause_from: week, pause_to: week } });
  store.run(coord, 'saveFamily', { family: { ...b, every: 2, anchor: addDays(week, 7) } });
  assert.equal(see(s, dina).deliveries.length, 3);
  assert.equal(see(s, dina, addDays(week, 7)).deliveries.length, 5);
});
test('a deactivated volunteer is signed out and their stops open up', () => {
  const s = setup(); const { store, coord, dina } = s;
  store.startSession('t', dina.id, Date.now() + 1000);
  store.run(coord, 'saveVolunteer', { volunteer: { ...dina, active: '0' } });
  assert.equal(store.sessionUser('t'), undefined);
  assert.equal(see(s, coord).deliveries.filter(d => !d.driver_id).length, 8);
});
test('import checks rows and holds them for review', () => {
  const s = setup(); const { store, coord } = s;
  const csv = 'name,address,boxes\n"Test, family",1 Made Up St,2\nBad,,1\nTwice,1 Made Up St.,1\n';
  assert.deepEqual(store.run(coord, 'importPreview', { csv }).rows.map(r => !r.error), [true, false, false]);
  assert.equal(store.run(coord, 'importCommit', { csv }).added, 1);
  assert.equal(see(s, coord).deliveries.length, 18);
});
