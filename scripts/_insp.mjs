import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const sa = JSON.parse(fs.readFileSync('/home/node/.openclaw/workspace/.secrets/fb-sa.json','utf8'));
const { initializeApp, cert } = require('firebase-admin/app');
const { getDatabase } = require('firebase-admin/database');
const app = initializeApp({ credential: cert(sa), databaseURL:'https://bowling-team-default-rtdb.asia-southeast1.firebasedatabase.app' });
const db = getDatabase(app);
const snap = await db.ref('members').get();
const m = snap.val() || {};
console.log('members count:', Object.keys(m).length);
for (const [uid, rec] of Object.entries(m)) {
  const usage = rec.oracleUsage || {};
  const days = Object.entries(usage).sort();
  console.log(`\n== ${rec.nickname || rec.name || uid} (${uid.slice(0,8)})`);
  console.log('   oracleEnabled:', rec.oracleEnabled === undefined ? '(未設定=開)' : rec.oracleEnabled);
  console.log('   oracleUsage:', JSON.stringify(days));
  console.log('   lastActive:', rec.lastActive || rec.updatedAt || '-');
}
