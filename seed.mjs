// Fills an empty store with the made-up households and volunteers.
import { households, driverProfiles, pickup } from './sample.mjs';
export function seedSample(store, code) {
  store.addUser({ name: 'Coordinator', phone: '3055550100', is_coord: 1, is_driver: 0 }, code);
  const ids = {};
  for (const [key, p] of Object.entries(driverProfiles))
    ids[key] = store.addUser({ name: p.name, phone: p.phone, vehicle: p.vehicle, capacity: p.capacity }, code);
  const keys = Object.keys(ids);
  households.forEach((h, i) => store.addFamily({ ...h, address: h.address, driver_id: h.driverKey ? ids[h.driverKey] : '',
    backup_id: h.driverKey ? ids[keys[(keys.indexOf(h.driverKey) + 1) % keys.length]] : '' }));
  store.db.prepare('update settings set value=? where key=?').run(pickup.name, 'warehouse_place');
  store.db.prepare('update settings set value=? where key=?').run(String(pickup.lat), 'warehouse_lat');
  store.db.prepare('update settings set value=? where key=?').run(String(pickup.lng), 'warehouse_lng');
  store.db.prepare("update settings set value='on' where key='maps'").run();
}
