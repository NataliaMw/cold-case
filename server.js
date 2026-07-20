#!/usr/bin/env node
/**
 * Cold Case - live classroom detective game.
 * Zero-dependency Node.js server. Run: node server.js
 * Uses GPT-5.6 when OPENAI_API_KEY is set; otherwise the offline demo stays playable.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const STATE_FILE = path.join(DATA_DIR, 'state.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const CASE_FILE = path.join(__dirname, 'cases', 'riverside-1987.json');
const API_KEY = process.env.OPENAI_API_KEY || '';
const MODEL = process.env.OPENAI_MODEL || 'gpt-5.6';
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';

const PHASES = ['LOBBY', 'INVESTIGATION', 'CHALLENGE', 'VERDICT'];
const ENTRY_POINTS = 10;
const STEAL_POINTS = 10;
const CONFIDENCE_GATE = 0.6;
const DEFAULT_DETECTIVES = 4;

const riversideCase = normalizeCase(JSON.parse(fs.readFileSync(CASE_FILE, 'utf8')), 'riverside-1987');

/* ---------------- persistence ---------------- */
let state = { rooms: {} };
function load() {
  try {
    state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (!state.rooms) state.rooms = {};
  } catch (e) {
    state = { rooms: {} };
  }
}
function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

/* ---------------- helpers ---------------- */
function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}
function now() {
  return Date.now();
}
function warn(label, err) {
  console.warn(`[cold-case] ${label}: ${err.message}`);
}
function shortCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[crypto.randomInt(chars.length)];
  return state.rooms[code] ? shortCode() : code;
}
function cleanString(value, fallback, limit) {
  const text = String(value || '').trim().replace(/\s+/g, ' ');
  return (text || fallback).slice(0, limit);
}
function slug(value) {
  return cleanString(value, 'case', 80).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'case';
}
function normalizeQuote(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, '-')
    .replace(/[^a-z0-9\s'"-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function tokenSet(text) {
  return new Set(normalizeQuote(text).split(/\s+/).filter(Boolean));
}
function quoteExistsInDoc(quote, doc) {
  if (!doc || !quote) return false;
  const q = normalizeQuote(quote);
  const body = normalizeQuote(doc.body);
  if (!q) return false;
  if (body.includes(q)) return true;
  const qTokens = [...tokenSet(q)];
  if (qTokens.length < 6) return false;
  const bodyTokens = tokenSet(body);
  const hits = qTokens.filter(token => bodyTokens.has(token)).length;
  return hits / qTokens.length >= 0.86;
}
function clampConfidence(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}
function playerById(room, playerId) {
  return room.players.find(player => player.id === playerId);
}
function nextSeatIndex(room) {
  const used = new Set(room.players.map(player => player.seatIndex));
  for (let i = 0; i < room.caseData.numDetectives; i++) {
    if (!used.has(i)) return i;
  }
  return -1;
}
function teamForSeat(seatIndex) {
  return seatIndex % 2 === 0 ? 'A' : 'B';
}
function rivalTeam(team) {
  return team === 'A' ? 'B' : 'A';
}
function documentMap(caseData) {
  return Object.fromEntries(caseData.documents.map(doc => [doc.id, doc]));
}
function visibleDocuments(room, player) {
  return room.caseData.documents
    .filter(doc => doc.visibleTo.includes(player.seatIndex))
    .map(doc => ({ id: doc.id, title: doc.title, body: doc.body, visibleTo: doc.visibleTo }));
}
function publicPlayer(player) {
  return {
    id: player.id,
    name: player.name,
    seatIndex: player.seatIndex,
    team: player.team,
    isBot: !!player.isBot,
    joinedAt: player.joinedAt
  };
}

/* ---------------- case validation ---------------- */
function normalizeCase(raw, fallbackId) {
  if (!raw || typeof raw !== 'object') throw new Error('Case must be an object');
  const numDetectives = Number(raw.numDetectives || DEFAULT_DETECTIVES);
  if (!Number.isInteger(numDetectives) || numDetectives < 2 || numDetectives > 8) {
    throw new Error('numDetectives must be an integer from 2 to 8');
  }
  if (!Array.isArray(raw.documents) || raw.documents.length < 4 || raw.documents.length > 8) {
    throw new Error('documents must contain 4 to 8 source documents');
  }
  const seen = new Set();
  const documents = raw.documents.map((doc, index) => {
    if (!doc || typeof doc !== 'object') throw new Error('document must be an object');
    const id = slug(doc.id || `doc-${index + 1}`);
    if (seen.has(id)) throw new Error('document ids must be unique');
    seen.add(id);
    const visibleTo = Array.isArray(doc.visibleTo)
      ? doc.visibleTo.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < numDetectives)
      : [];
    if (!visibleTo.length) visibleTo.push(index % numDetectives);
    return {
      id,
      title: cleanString(doc.title, `Source ${index + 1}`, 120),
      visibleTo: [...new Set(visibleTo)],
      body: cleanString(doc.body, '', 3500)
    };
  });
  if (documents.some(doc => doc.body.length < 80)) throw new Error('each document needs a readable body');
  return {
    id: slug(raw.id || fallbackId || raw.title || 'cold-case'),
    title: cleanString(raw.title, 'Untitled Cold Case', 120),
    brief: cleanString(raw.brief, 'Reconstruct the strongest evidence-backed timeline.', 700),
    numDetectives,
    documents,
    plantedContradictions: Array.isArray(raw.plantedContradictions)
      ? raw.plantedContradictions.slice(0, 5).map(item => ({
          claim: cleanString(item.claim, '', 300),
          supportedBy: cleanString(item.supportedBy, '', 100),
          contradictedBy: cleanString(item.contradictedBy, '', 100),
          note: cleanString(item.note, '', 400)
        }))
      : [],
    trueSolution: cleanString(raw.trueSolution, 'The strongest solution depends on the cited evidence.', 2000)
  };
}

/* ---------------- OpenAI JSON helper ---------------- */
async function openAIJSON(name, system, user, schema, timeoutMs) {
  if (!API_KEY) throw new Error('OPENAI_API_KEY is not set');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || 15000);
  try {
    const res = await fetch(OPENAI_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + API_KEY
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name, strict: true, schema }
        },
        max_completion_tokens: name === 'case_archive' ? 3600 : 700
      })
    });
    if (!res.ok) throw new Error('OpenAI ' + res.status + ': ' + (await res.text()).slice(0, 300));
    const data = await res.json();
    const content = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (!content) throw new Error('OpenAI returned no message content');
    return JSON.parse(content);
  } finally {
    clearTimeout(timer);
  }
}

const citationSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['supports', 'confidence', 'reason'],
  properties: {
    supports: { type: 'boolean' },
    confidence: { type: 'number' },
    reason: { type: 'string' }
  }
};

const challengeSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['contradicts', 'confidence', 'reason'],
  properties: {
    contradicts: { type: 'boolean' },
    confidence: { type: 'number' },
    reason: { type: 'string' }
  }
};

const archiveSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'title', 'brief', 'numDetectives', 'documents', 'plantedContradictions', 'trueSolution'],
  properties: {
    id: { type: 'string' },
    title: { type: 'string' },
    brief: { type: 'string' },
    numDetectives: { type: 'integer' },
    documents: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'visibleTo', 'body'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          visibleTo: { type: 'array', items: { type: 'integer' } },
          body: { type: 'string' }
        }
      }
    },
    plantedContradictions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['claim', 'supportedBy', 'contradictedBy', 'note'],
        properties: {
          claim: { type: 'string' },
          supportedBy: { type: 'string' },
          contradictedBy: { type: 'string' },
          note: { type: 'string' }
        }
      }
    },
    trueSolution: { type: 'string' }
  }
};

/* ---------------- AI seams and offline fallback ---------------- */
function offlineArchive() {
  return clone(riversideCase);
}
function offlineVerifyCitation(claim, quote, doc) {
  const quoteExists = quoteExistsInDoc(quote, doc);
  return {
    quoteExists,
    supports: quoteExists,
    confidence: 1,
    reason: quoteExists ? 'offline substring check accepted the source quote' : 'offline substring check could not find that quote'
  };
}
function offlineAdjudicateChallenge(claim, contradictingQuote, doc) {
  const quoteExists = quoteExistsInDoc(contradictingQuote, doc);
  return {
    quoteExists,
    contradicts: quoteExists,
    confidence: 1,
    reason: quoteExists ? 'offline substring check accepted the challenge quote' : 'offline substring check could not find that quote'
  };
}

async function generateArchive(topic, numDetectives) {
  // AI SEAM: GPT-5.6 generates a strict JSON archive; failures fall back to Riverside.
  const safeTopic = cleanString(topic, '', 160);
  const seats = Math.max(2, Math.min(8, Number(numDetectives) || DEFAULT_DETECTIVES));
  if (!API_KEY || !safeTopic) return offlineArchive();
  try {
    const generated = await openAIJSON(
      'case_archive',
      'You create classroom-safe fictional cold-case archives for high-school evidence games. Return JSON only. Use dense readable source documents, asymmetric visibility, and 2-3 planted contradictions. No graphic violence.',
      JSON.stringify({
        topic: safeTopic,
        numDetectives: seats,
        requiredShape: 'Match the Riverside case JSON shape exactly: id,title,brief,numDetectives,documents[{id,title,visibleTo,body}],plantedContradictions[{claim,supportedBy,contradictedBy,note}],trueSolution.'
      }),
      archiveSchema,
      25000
    );
    return normalizeCase(generated, safeTopic);
  } catch (e) {
    warn('archive generation failed, using Riverside fallback', e);
    return offlineArchive();
  }
}

async function verifyCitation(claim, quote, doc) {
  // AI SEAM: GPT-5.6 judges support only after code verifies the quote exists.
  const quoteExists = quoteExistsInDoc(quote, doc);
  if (!quoteExists) return { quoteExists, supports: false, confidence: 1, reason: 'quote not found in cited source' };
  if (!API_KEY) return offlineVerifyCitation(claim, quote, doc);
  try {
    const judged = await openAIJSON(
      'citation_verdict',
      'You are a conservative evidence referee. The quote already exists in the source. Decide whether it supports the claim. Return JSON only.',
      JSON.stringify({ claim, quote, sourceTitle: doc.title, sourceBody: doc.body }),
      citationSchema,
      12000
    );
    return {
      quoteExists,
      supports: !!judged.supports,
      confidence: clampConfidence(judged.confidence),
      reason: cleanString(judged.reason, 'model judgment', 500)
    };
  } catch (e) {
    warn('citation referee failed, using offline fallback', e);
    return offlineVerifyCitation(claim, quote, doc);
  }
}

async function adjudicateChallenge(claim, contradictingQuote, doc) {
  // AI SEAM: GPT-5.6 judges contradiction only after code verifies the quote exists.
  const quoteExists = quoteExistsInDoc(contradictingQuote, doc);
  if (!quoteExists) return { quoteExists, contradicts: false, confidence: 1, reason: 'quote not found in cited source' };
  if (!API_KEY) return offlineAdjudicateChallenge(claim, contradictingQuote, doc);
  try {
    const judged = await openAIJSON(
      'challenge_verdict',
      'You are a conservative evidence referee. The quote already exists in the source. Decide whether it logically contradicts the challenged claim. Return JSON only.',
      JSON.stringify({ challengedClaim: claim, contradictingQuote, sourceTitle: doc.title, sourceBody: doc.body }),
      challengeSchema,
      12000
    );
    return {
      quoteExists,
      contradicts: !!judged.contradicts,
      confidence: clampConfidence(judged.confidence),
      reason: cleanString(judged.reason, 'model judgment', 500)
    };
  } catch (e) {
    warn('challenge referee failed, using offline fallback', e);
    return offlineAdjudicateChallenge(claim, contradictingQuote, doc);
  }
}

/* ---------------- scoring and dashboards ---------------- */
function citationAutoAccepted(entry) {
  return entry.validation.quoteExists && entry.validation.supports && entry.validation.confidence >= CONFIDENCE_GATE;
}
function citationNeedsTeacher(entry) {
  return entry.validation.quoteExists && entry.validation.confidence < CONFIDENCE_GATE;
}
function challengeNeedsTeacher(challenge) {
  return challenge.adjudication.quoteExists && challenge.adjudication.confidence < CONFIDENCE_GATE;
}
function recomputeScores(room) {
  const scores = { A: 0, B: 0 };
  for (const team of ['A', 'B']) {
    for (const entry of room.timeline[team]) {
      const successfulChallenge = entry.challenges.some(challenge => challenge.success);
      if (!entry.validation.quoteExists) entry.status = 'quote missing';
      else if (citationNeedsTeacher(entry)) entry.status = 'referee unsure - teacher decides';
      else if (!entry.validation.supports) entry.status = 'unsupported';
      else entry.status = successfulChallenge ? 'collapsed' : 'survived';

      if (citationAutoAccepted(entry) && !successfulChallenge) scores[team] += ENTRY_POINTS;
      for (const challenge of entry.challenges) {
        if (challenge.success) scores[challenge.team] += STEAL_POINTS;
      }
    }
  }
  room.scores = scores;
  room.classSummary = buildClassSummary(room);
  room.teacherStats = buildTeacherStats(room);
}
function buildClassSummary(room) {
  let entriesSubmitted = 0;
  let entriesSurvived = 0;
  let entriesCollapsed = 0;
  let unsureDecisions = 0;
  let validChallenges = 0;
  for (const team of ['A', 'B']) {
    for (const entry of room.timeline[team]) {
      entriesSubmitted++;
      if (entry.status === 'survived') entriesSurvived++;
      if (entry.status === 'collapsed') entriesCollapsed++;
      if (citationNeedsTeacher(entry)) unsureDecisions++;
      for (const challenge of entry.challenges) {
        if (challenge.success) validChallenges++;
        if (challengeNeedsTeacher(challenge)) unsureDecisions++;
      }
    }
  }
  return {
    entriesSubmitted,
    entriesSurvived,
    entriesCollapsed,
    unsureDecisions,
    validChallenges,
    scoreA: room.scores.A,
    scoreB: room.scores.B
  };
}
function buildTeacherStats(room) {
  return room.players.map(player => {
    let entriesSubmitted = 0;
    let entriesSurvived = 0;
    let entriesCollapsed = 0;
    let challengesRaised = 0;
    let validChallengesRaised = 0;
    let concessions = 0;
    let teacherDecisions = 0;

    for (const team of ['A', 'B']) {
      for (const entry of room.timeline[team]) {
        if (entry.playerId === player.id) {
          entriesSubmitted++;
          if (entry.status === 'survived') entriesSurvived++;
          if (entry.status === 'collapsed') {
            entriesCollapsed++;
            concessions++;
          }
          if (citationNeedsTeacher(entry)) teacherDecisions++;
        }
        for (const challenge of entry.challenges) {
          if (challenge.playerId === player.id) {
            challengesRaised++;
            if (challenge.success) validChallengesRaised++;
            if (challengeNeedsTeacher(challenge)) teacherDecisions++;
          }
        }
      }
    }

    return {
      playerId: player.id,
      name: player.name,
      team: player.team,
      seatIndex: player.seatIndex,
      isBot: !!player.isBot,
      entriesSubmitted,
      entriesSurvived,
      entriesCollapsed,
      challengesRaised,
      validChallengesRaised,
      concessions,
      teacherDecisions
    };
  });
}

/* ---------------- rooms ---------------- */
function createRoom(caseData) {
  const code = shortCode();
  const room = {
    code,
    phase: 'LOBBY',
    caseId: caseData.id,
    caseData,
    caseSource: caseData.id === riversideCase.id ? 'riverside' : 'generated',
    hostPlayerId: null,
    players: [],
    timeline: { A: [], B: [] },
    scores: { A: 0, B: 0 },
    teacherStats: [],
    classSummary: {},
    createdAt: now(),
    updatedAt: now(),
    lastEvent: null
  };
  state.rooms[code] = room;
  return room;
}
function addPlayer(room, name, opts) {
  let seatIndex = opts && Number.isInteger(opts.seatIndex) ? opts.seatIndex : nextSeatIndex(room);
  if (seatIndex < 0 || seatIndex >= room.caseData.numDetectives || room.players.some(player => player.seatIndex === seatIndex)) {
    const err = new Error('This room already has every detective seat filled');
    err.status = 409;
    throw err;
  }
  const player = {
    id: crypto.randomUUID(),
    name: cleanString(name, 'Detective', 40),
    seatIndex,
    team: teamForSeat(seatIndex),
    isBot: !!(opts && opts.isBot),
    joinedAt: now()
  };
  room.players.push(player);
  if (!room.hostPlayerId || (opts && opts.host)) room.hostPlayerId = player.id;
  room.updatedAt = now();
  return player;
}
function resetRoomForCase(room, caseData) {
  room.caseData = caseData;
  room.caseId = caseData.id;
  room.caseSource = caseData.id === riversideCase.id ? 'riverside' : 'generated';
  room.players = room.players.filter(player => player.seatIndex < caseData.numDetectives);
  room.timeline = { A: [], B: [] };
  room.scores = { A: 0, B: 0 };
  room.phase = 'LOBBY';
  room.lastEvent = { type: 'case-generated', message: `Case loaded: ${caseData.title}`, ts: now() };
  room.updatedAt = now();
  recomputeScores(room);
}
async function seedEntry(room, player, claim, quote, sourceDocId) {
  const doc = documentMap(room.caseData)[sourceDocId];
  const validation = await verifyCitation(claim, quote, doc);
  const entry = {
    id: crypto.randomUUID(),
    team: player.team,
    playerId: player.id,
    playerName: player.name,
    claim,
    quote,
    sourceDocId: doc.id,
    sourceTitle: doc.title,
    validation,
    points: ENTRY_POINTS,
    status: 'survived',
    challenges: [],
    createdAt: now()
  };
  room.timeline[player.team].push(entry);
  recomputeScores(room);
  return entry;
}
async function createQuickMatch(name) {
  const room = createRoom(offlineArchive());
  const human = addPlayer(room, cleanString(name, 'Natalia', 40), { seatIndex: 1, host: true });
  const botA = addPlayer(room, 'Detective Vale', { seatIndex: 0, isBot: true });
  const botC = addPlayer(room, 'Detective Cross', { seatIndex: 2, isBot: true });
  const botD = addPlayer(room, 'Detective Sloane', { seatIndex: 3, isBot: true });
  await seedEntry(
    room,
    botA,
    'Kells said he never left the east gate before 22:00.',
    'I never left the east gate before 22:00',
    'doc-kells-statement'
  );
  await seedEntry(
    room,
    botC,
    'The north loft dye vats were the origin point, not the boiler room.',
    'Burn pattern analysis places the ignition origin at the north loft dye vats, not the boiler room.',
    'doc-forensic'
  );
  await seedEntry(
    room,
    botD,
    'Vane tried to get Kells away from his post before the fire.',
    "Vane asked me again to 'take a long break' tonight and gave me an envelope.",
    'doc-diary'
  );
  room.phase = 'INVESTIGATION';
  room.lastEvent = { type: 'quick-match', message: 'Quick Match loaded. Open challenges when ready.', ts: now() };
  room.updatedAt = now();
  recomputeScores(room);
  return { room, human };
}

/* ---------------- room views ---------------- */
function roomView(room, player) {
  recomputeScores(room);
  return {
    code: room.code,
    phase: room.phase,
    caseSource: room.caseSource,
    case: {
      id: room.caseData.id,
      title: room.caseData.title,
      brief: room.caseData.brief,
      numDetectives: room.caseData.numDetectives,
      documents: player ? visibleDocuments(room, player) : [],
      trueSolution: room.phase === 'VERDICT' ? room.caseData.trueSolution : null
    },
    player: player ? publicPlayer(player) : null,
    hostPlayerId: room.hostPlayerId,
    isHost: !!player && player.id === room.hostPlayerId,
    players: room.players.map(publicPlayer),
    timeline: room.timeline,
    scores: room.scores,
    teacherStats: room.teacherStats,
    classSummary: room.classSummary,
    lastEvent: room.lastEvent,
    updatedAt: room.updatedAt
  };
}

/* ---------------- http ---------------- */
function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 1e6) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
  });
}
function roomFromCode(code) {
  return state.rooms[String(code || '').toUpperCase()];
}
function requireRoom(res, code) {
  const room = roomFromCode(code);
  if (!room) {
    sendJSON(res, 404, { error: 'No such room' });
    return null;
  }
  return room;
}
function requirePlayer(res, room, playerId) {
  const player = playerById(room, playerId);
  if (!player) {
    sendJSON(res, 403, { error: 'Join the room first' });
    return null;
  }
  return player;
}
function requireHost(res, room, player) {
  if (!player || player.id !== room.hostPlayerId) {
    sendJSON(res, 403, { error: 'Only the host can do that' });
    return false;
  }
  return true;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg'
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://cold-case.local');
  const pathname = url.pathname;

  try {
    if (pathname === '/api/health') {
      return sendJSON(res, 200, {
        ok: true,
        engine: API_KEY ? 'gpt-5.6' : 'offline-demo',
        model: MODEL,
        fallbackCase: riversideCase.id
      });
    }

    if (pathname === '/api/rooms' && req.method === 'POST') {
      const body = await readBody(req);
      const caseData = body.topic ? await generateArchive(body.topic, body.numDetectives || DEFAULT_DETECTIVES) : offlineArchive();
      const room = createRoom(caseData);
      let player = null;
      if (String(body.name || '').trim()) player = addPlayer(room, body.name, { host: true });
      recomputeScores(room);
      save();
      return sendJSON(res, 201, { roomCode: room.code, playerId: player && player.id, room: roomView(room, player) });
    }

    if (pathname === '/api/quick-match' && req.method === 'POST') {
      const body = await readBody(req);
      const created = await createQuickMatch(body.name);
      save();
      return sendJSON(res, 201, { roomCode: created.room.code, playerId: created.human.id, room: roomView(created.room, created.human) });
    }

    const joinMatch = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4})\/join$/);
    if (joinMatch && req.method === 'POST') {
      const room = requireRoom(res, joinMatch[1]);
      if (!room) return;
      if (room.phase !== 'LOBBY') return sendJSON(res, 409, { error: 'Room has already started' });
      const body = await readBody(req);
      const player = addPlayer(room, body.name);
      recomputeScores(room);
      save();
      return sendJSON(res, 200, { roomCode: room.code, playerId: player.id, room: roomView(room, player) });
    }

    const caseMatch = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4})\/case$/);
    if (caseMatch && req.method === 'POST') {
      const room = requireRoom(res, caseMatch[1]);
      if (!room) return;
      if (room.phase !== 'LOBBY') return sendJSON(res, 409, { error: 'Cases can only be generated in the lobby' });
      const body = await readBody(req);
      const player = requirePlayer(res, room, body.playerId);
      if (!player || !requireHost(res, room, player)) return;
      const caseData = await generateArchive(body.topic, body.numDetectives || room.caseData.numDetectives);
      resetRoomForCase(room, caseData);
      save();
      return sendJSON(res, 200, roomView(room, player));
    }

    const roomMatch = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4})$/);
    if (roomMatch && req.method === 'GET') {
      const room = requireRoom(res, roomMatch[1]);
      if (!room) return;
      const player = playerById(room, url.searchParams.get('playerId'));
      return sendJSON(res, 200, roomView(room, player));
    }

    const advanceMatch = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4})\/advance$/);
    if (advanceMatch && req.method === 'POST') {
      const room = requireRoom(res, advanceMatch[1]);
      if (!room) return;
      const body = await readBody(req);
      const player = requirePlayer(res, room, body.playerId);
      if (!player || !requireHost(res, room, player)) return;
      const phaseIndex = PHASES.indexOf(room.phase);
      if (phaseIndex < PHASES.length - 1) {
        room.phase = PHASES[phaseIndex + 1];
        room.updatedAt = now();
        room.lastEvent = { type: 'phase', message: `Phase advanced to ${room.phase}`, ts: now() };
        recomputeScores(room);
        save();
      }
      return sendJSON(res, 200, roomView(room, player));
    }

    const timelineMatch = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4})\/timeline$/);
    if (timelineMatch && req.method === 'POST') {
      const room = requireRoom(res, timelineMatch[1]);
      if (!room) return;
      if (room.phase !== 'INVESTIGATION') return sendJSON(res, 409, { error: 'Timeline entries can only be submitted during investigation' });
      const body = await readBody(req);
      const player = requirePlayer(res, room, body.playerId);
      if (!player) return;

      const claim = cleanString(body.claim, '', 500);
      const quote = cleanString(body.quote, '', 1000);
      const sourceDocId = cleanString(body.sourceDocId, '', 100);
      const doc = documentMap(room.caseData)[sourceDocId];
      if (!claim || !quote || !doc) return sendJSON(res, 400, { error: 'Claim, quote, and source document are required' });
      if (!doc.visibleTo.includes(player.seatIndex)) return sendJSON(res, 403, { error: 'You can only cite documents visible to your detective seat' });

      const validation = await verifyCitation(claim, quote, doc);
      const entry = {
        id: crypto.randomUUID(),
        team: player.team,
        playerId: player.id,
        playerName: player.name,
        claim,
        quote,
        sourceDocId: doc.id,
        sourceTitle: doc.title,
        validation,
        points: ENTRY_POINTS,
        status: 'survived',
        challenges: [],
        createdAt: now()
      };
      room.timeline[player.team].push(entry);
      room.updatedAt = now();
      room.lastEvent = citationNeedsTeacher(entry)
        ? { type: 'unsure', message: 'Referee unsure - teacher decides whether this citation scores.', ts: now() }
        : { type: validation.quoteExists && validation.supports ? 'entry-scored' : 'entry-rejected', message: validation.reason, ts: now() };
      recomputeScores(room);
      save();
      return sendJSON(res, 201, { entry, room: roomView(room, player) });
    }

    const challengeMatch = pathname.match(/^\/api\/rooms\/([A-Z0-9]{4})\/challenges$/);
    if (challengeMatch && req.method === 'POST') {
      const room = requireRoom(res, challengeMatch[1]);
      if (!room) return;
      if (room.phase !== 'CHALLENGE') return sendJSON(res, 409, { error: 'Challenges can only be raised during challenge phase' });
      const body = await readBody(req);
      const player = requirePlayer(res, room, body.playerId);
      if (!player) return;

      const targetTeam = rivalTeam(player.team);
      const entry = room.timeline[targetTeam].find(item => item.id === body.entryId);
      const contradictingQuote = cleanString(body.contradictingQuote, '', 1000);
      const sourceDocId = cleanString(body.sourceDocId, '', 100);
      const doc = documentMap(room.caseData)[sourceDocId];
      if (!entry) return sendJSON(res, 404, { error: 'No rival entry found for that challenge' });
      if (!contradictingQuote || !doc) return sendJSON(res, 400, { error: 'Contradicting quote and source document are required' });
      if (!doc.visibleTo.includes(player.seatIndex)) return sendJSON(res, 403, { error: 'You can only challenge with documents visible to your detective seat' });

      const adjudication = await adjudicateChallenge(entry.claim, contradictingQuote, doc);
      const unsure = adjudication.quoteExists && adjudication.confidence < CONFIDENCE_GATE;
      const challenge = {
        id: crypto.randomUUID(),
        entryId: entry.id,
        team: player.team,
        playerId: player.id,
        playerName: player.name,
        contradictingQuote,
        sourceDocId: doc.id,
        sourceTitle: doc.title,
        adjudication,
        success: !!(adjudication.quoteExists && adjudication.contradicts && adjudication.confidence >= CONFIDENCE_GATE),
        status: unsure ? 'referee unsure - teacher decides' : '',
        points: STEAL_POINTS,
        createdAt: now()
      };
      challenge.status = challenge.status || (challenge.success ? 'successful' : 'unsuccessful');
      entry.challenges.push(challenge);
      room.updatedAt = now();
      room.lastEvent = challenge.success
        ? { type: 'challenge-success', message: `Team ${player.team} stole ${STEAL_POINTS} points.`, ts: now() }
        : unsure
          ? { type: 'unsure', message: 'Referee unsure - teacher decides whether points swing.', ts: now() }
          : { type: 'challenge-failed', message: adjudication.reason, ts: now() };
      recomputeScores(room);
      save();
      return sendJSON(res, 201, { challenge, room: roomView(room, player) });
    }

    let file = pathname === '/' ? '/index.html' : pathname;
    file = path.normalize(file).replace(/^(\.\.[/\\])+/, '');
    const full = path.join(PUBLIC_DIR, file);
    if (full.startsWith(PUBLIC_DIR) && fs.existsSync(full) && fs.statSync(full).isFile()) {
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
      return fs.createReadStream(full).pipe(res);
    }

    return sendJSON(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error('[cold-case]', e);
    return sendJSON(res, e.status || 500, { error: e.status ? e.message : 'Server error: ' + e.message });
  }
});

load();
server.listen(PORT, () => {
  console.log(`\n  Cold Case is running -> http://localhost:${PORT}`);
  console.log(`  Engine: ${API_KEY ? 'GPT-5.6 with offline fallback' : 'offline demo fallback'}`);
  console.log('  Open the URL, click Quick Match, and raise the stationmaster challenge.\n');
});
