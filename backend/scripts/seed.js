// Creates the administrator from the ADMIN_* env vars. Safe to re-run. (Drivers register themselves in the driver portal.)
require('dotenv').config();
const { execFileSync } = require('child_process');
const path = require('path');

if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) execFileSync(process.execPath, [path.join(__dirname, 'create-admin.js')], { stdio: 'inherit' });
else console.log('ADMIN_EMAIL / ADMIN_PASSWORD not set — set them in backend/.env and run `npm run create-admin`.');
