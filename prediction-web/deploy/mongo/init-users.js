// Runs once, when the database volume is first created. Creates:
//  - the app user (read/write on the app database only), used by the API;
//  - the backup user (backup + restore, and a scratch database for restore tests).
const appDb = process.env.MONGO_APP_DB;
db.getSiblingDB(appDb).createUser({
  user: process.env.MONGO_APP_USER,
  pwd: process.env.MONGO_APP_PASSWORD,
  roles: [{ role: 'readWrite', db: appDb }],
});
db.getSiblingDB('admin').createUser({
  user: process.env.MONGO_BACKUP_USER,
  pwd: process.env.MONGO_BACKUP_PASSWORD,
  roles: ['backup', 'restore', { role: 'readWrite', db: `${appDb}_restore_test` }],
});
print(`Created users for ${appDb}`);
