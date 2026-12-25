import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const M = 'src/migrations/1798156800000-tables.ts', R = 'src/requests/requests.service.ts', D = 'src/database.ts';
const swap = (f, a, b) => { const s = readFileSync(f, 'utf8'); if (s.split(a).length !== 2) throw new Error('not once: ' + a); writeFileSync(f, s.replace(a, () => b)); };
const constraint = () => { const s = readFileSync(M, 'utf8'); const i = s.indexOf(',\n        CONSTRAINT "one_leave_a_day"'), e = s.indexOf(`WHERE (status <> 'REJECTED')`) + `WHERE (status <> 'REJECTED')`.length; writeFileSync(M, s.slice(0, i) + s.slice(e)); };
const oldWay = () => { constraint(); const s = readFileSync(R, 'utf8'); const i = s.indexOf('    const saved = await this.requests'), e = s.indexOf('return (saved.raw as unknown[]).length > 0;');
  writeFileSync(R, s.slice(0, i) + `const saved = { raw: await this.requests.query(\`INSERT INTO requests (id, "employeeId", "locationId", "startDate", "endDate", days, "createdAt")
    SELECT $1::varchar, $2::varchar, $3::varchar, $4::date, $5::date, $6::float8, $7::bigint WHERE NOT EXISTS (SELECT 1 FROM requests WHERE id <> $1 AND "employeeId" = $2 AND status <> 'REJECTED' AND "startDate" <= $5::date AND "endDate" >= $4::date)
    ON CONFLICT (id) DO NOTHING RETURNING id\`, [dto.id, dto.employeeId, dto.locationId, dto.startDate, dto.endDate, dto.days, Date.now()]) };\n    ` + s.slice(e)); };
const cases = { 'as it is': () => {}, 'no constraint': constraint, 'one statement that checks and inserts, as before': oldWay, 'big numbers stay text': () => swap(D, 'parseInt8: true', 'parseInt8: false') };
const server = 'postgres://postgres@localhost/';
for (const [name, change] of Object.entries(cases)) for (const url of [server, '']) {
  if (!url && name !== 'one statement that checks and inserts, as before') continue;
  spawnSync('git', ['checkout', 'src']); change();
  if (url) spawnSync('psql', ['-h', 'localhost', '-U', 'postgres', '-c', 'DROP DATABASE IF EXISTS proof', '-c', 'CREATE DATABASE proof']);
  const env = { ...process.env, TEST_DATABASE_URL: url && url + 'proof' }; if (!url) delete env.TEST_DATABASE_URL;
  const r = spawnSync('npm', ['test'], { encoding: 'utf8', env });
  console.log(`PROOF ${name} | ${url ? 'PostgreSQL server' : 'one connection'} | ${r.stderr.match(/Tests: .*/)?.[0]}`);
  for (const l of new Set([...r.stderr.matchAll(/^\s+✕ .*/gm)].map((m) => m[0].trim()))) console.log('PROOF   ' + l);
  if (name === 'one statement that checks and inserts, as before' && url) console.log(r.stderr.split('\n').filter((l) => /^\s+[-+] /.test(l)).slice(0, 25).map((l) => 'PROOF     ' + l).join('\n'));
}
