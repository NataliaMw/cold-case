const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');

const PORT = 3800 + Math.floor(Math.random() * 100);
const BASE = `http://localhost:${PORT}`;
let server;

async function post(url, body) {
  const res = await fetch(BASE + url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: res.status, data: await res.json() };
}

before(async () => {
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), OPENAI_API_KEY: '' },
    stdio: 'ignore'
  });
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch (e) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  throw new Error('server did not start');
});

after(() => server.kill());

test('health reports the offline engine without a key', async () => {
  const res = await fetch(`${BASE}/api/health`);
  const data = await res.json();
  assert.strictEqual(data.ok, true);
  assert.strictEqual(data.engine, 'offline-demo');
});

test('index page is served', async () => {
  const res = await fetch(BASE + '/');
  assert.strictEqual(res.status, 200);
  assert.match(await res.text(), /Cold Case/);
});

function rivalEntries(room) {
  return [...room.timeline.A, ...room.timeline.B].filter(entry => entry.team !== room.player.team);
}

test('quick match plays through to a successful challenge and a verdict', async () => {
  const created = await post('/api/quick-match', { name: 'Tester' });
  assert.strictEqual(created.status, 201);
  const { roomCode, playerId, room } = created.data;
  assert.strictEqual(room.phase, 'INVESTIGATION');

  const advanced = await post(`/api/rooms/${roomCode}/advance`, { playerId });
  assert.strictEqual(advanced.data.phase, 'CHALLENGE');

  const target = rivalEntries(advanced.data).find(entry => /east gate/i.test(entry.claim));
  assert.ok(target, 'rival entry about the east gate is visible');

  const challenge = await post(`/api/rooms/${roomCode}/challenges`, {
    playerId,
    entryId: target.id,
    sourceDocId: 'doc-stationmaster',
    contradictingQuote: "a man in a mill watchman's coat was standing on the river-road crossing at 22:10"
  });
  assert.strictEqual(challenge.status, 201);
  assert.strictEqual(challenge.data.challenge.success, true);

  const verdict = await post(`/api/rooms/${roomCode}/advance`, { playerId });
  assert.strictEqual(verdict.data.phase, 'VERDICT');
  assert.ok(verdict.data.case.trueSolution);
});

test('a quote that is not in the cited document earns nothing', async () => {
  const created = await post('/api/quick-match', { name: 'Tester' });
  const { roomCode, playerId } = created.data;
  const advanced = await post(`/api/rooms/${roomCode}/advance`, { playerId });
  const target = rivalEntries(advanced.data)[0];
  assert.ok(target);
  const challenge = await post(`/api/rooms/${roomCode}/challenges`, {
    playerId,
    entryId: target.id,
    sourceDocId: 'doc-stationmaster',
    contradictingQuote: 'this sentence does not appear anywhere in the archive'
  });
  assert.strictEqual(challenge.status, 201);
  assert.strictEqual(challenge.data.challenge.success, false);
});
