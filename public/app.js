const state = {
  roomCode: sessionStorage.getItem('coldCase.roomCode') || '',
  playerId: sessionStorage.getItem('coldCase.playerId') || '',
  room: null,
  pollTimer: null,
  lastEventTs: 0
};

const $ = selector => document.querySelector(selector);

const views = {
  join: $('#joinScreen'),
  game: $('#gameScreen'),
  lobby: $('#lobbyView'),
  investigation: $('#investigationView'),
  challenge: $('#challengeView'),
  verdict: $('#verdictView')
};

function setStatus(message, isError) {
  const node = $('#status');
  if (!message) {
    node.classList.add('hidden');
    node.textContent = '';
    return;
  }
  node.classList.toggle('error', !!isError);
  node.textContent = message;
  node.classList.remove('hidden');
}

async function api(path, options) {
  const res = await fetch(path, {
    method: (options && options.method) || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: options && options.body ? JSON.stringify(options.body) : undefined
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function remember(roomCode, playerId) {
  state.roomCode = roomCode;
  state.playerId = playerId;
  sessionStorage.setItem('coldCase.roomCode', roomCode);
  sessionStorage.setItem('coldCase.playerId', playerId);
}

async function createRoom() {
  const name = $('#nameInput').value.trim();
  if (!name) return setStatus('Enter your name before creating a room.', true);
  const data = await api('/api/rooms', { method: 'POST', body: { name } });
  enterRoom(data);
}

async function quickMatch() {
  const name = $('#nameInput').value.trim() || 'Natalia';
  const data = await api('/api/quick-match', { method: 'POST', body: { name } });
  enterRoom(data);
  setStatus('Quick Match loaded. Open challenges, then use the demo quote to swing points.', false);
}

async function joinRoom(event) {
  event.preventDefault();
  const name = $('#nameInput').value.trim();
  const code = $('#roomInput').value.trim().toUpperCase();
  if (!name || !code) return setStatus('Enter a name and room code.', true);
  const data = await api(`/api/rooms/${code}/join`, { method: 'POST', body: { name } });
  enterRoom(data);
}

function enterRoom(data) {
  remember(data.roomCode, data.playerId);
  state.room = data.room;
  state.lastEventTs = data.room.lastEvent ? data.room.lastEvent.ts : 0;
  render();
  startPolling();
}

async function pollRoom() {
  if (!state.roomCode || !state.playerId) return;
  try {
    state.room = await api(`/api/rooms/${state.roomCode}?playerId=${encodeURIComponent(state.playerId)}`);
    render();
  } catch (e) {
    stopPolling();
    setStatus(e.message, true);
  }
}

function startPolling() {
  stopPolling();
  state.pollTimer = setInterval(pollRoom, 1500);
}

function stopPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = null;
}

async function advancePhase() {
  const data = await api(`/api/rooms/${state.roomCode}/advance`, {
    method: 'POST',
    body: { playerId: state.playerId }
  });
  state.room = data;
  render();
}

async function generateCase(event) {
  event.preventDefault();
  const topic = $('#topicInput').value.trim();
  if (!topic) return setStatus('Add a topic before generating a case.', true);
  setStatus('Building the archive. If no API key is set, Riverside loads as the fallback.', false);
  const room = await api(`/api/rooms/${state.roomCode}/case`, {
    method: 'POST',
    body: { playerId: state.playerId, topic, numDetectives: 4 }
  });
  state.room = room;
  $('#topicInput').value = '';
  setStatus(room.caseSource === 'generated' ? 'Generated case loaded.' : 'Riverside fallback loaded.', false);
  render();
}

async function submitEntry(event) {
  event.preventDefault();
  const data = await api(`/api/rooms/${state.roomCode}/timeline`, {
    method: 'POST',
    body: {
      playerId: state.playerId,
      claim: $('#claimInput').value,
      quote: $('#quoteInput').value,
      sourceDocId: $('#sourceSelect').value
    }
  });
  state.room = data.room;
  $('#entryForm').reset();
  render();
}

async function submitChallenge(event) {
  event.preventDefault();
  const data = await api(`/api/rooms/${state.roomCode}/challenges`, {
    method: 'POST',
    body: {
      playerId: state.playerId,
      entryId: $('#entrySelect').value,
      contradictingQuote: $('#contradictInput').value,
      sourceDocId: $('#challengeSourceSelect').value
    }
  });
  state.room = data.room;
  $('#challengeForm').reset();
  render();
}

function fillDemoChallenge() {
  const sourceSelect = $('#challengeSourceSelect');
  const station = [...sourceSelect.options].find(option => option.value === 'doc-stationmaster');
  if (station) sourceSelect.value = 'doc-stationmaster';
  $('#contradictInput').value = "a man in a mill watchman's coat was standing on the river-road crossing at 22:10";
}

function showOnly(activeView) {
  for (const [name, node] of Object.entries(views)) node.classList.toggle('hidden', name !== activeView);
}

function showPhase(phase) {
  for (const node of document.querySelectorAll('.phase-view')) node.classList.add('hidden');
  if (phase === 'LOBBY') views.lobby.classList.remove('hidden');
  if (phase === 'INVESTIGATION') views.investigation.classList.remove('hidden');
  if (phase === 'CHALLENGE') views.challenge.classList.remove('hidden');
  if (phase === 'VERDICT') views.verdict.classList.remove('hidden');
}

function render() {
  if (!state.room || !state.room.player) {
    showOnly('join');
    return;
  }
  views.join.classList.add('hidden');
  views.game.classList.remove('hidden');

  const room = state.room;
  $('#roomBadge').textContent = `Room ${room.code} / Team ${room.player.team} / Seat ${room.player.seatIndex}`;
  $('#roomBadge').classList.remove('hidden');
  $('#caseTitle').textContent = room.case.title;
  $('#caseBrief').textContent = room.case.brief;
  $('#phaseChip').textContent = room.phase;

  showPhase(room.phase);
  renderPlayers();
  renderCaseControls();
  renderTeacherStats('#teacherStatsLobby', '#classSummaryLobby');
  renderDocuments();
  renderOwnTimeline();
  renderChallengeBoard();
  renderVerdict();
  renderHostButton();
  renderEvent();
}

function renderEvent() {
  const event = state.room.lastEvent;
  if (!event || !event.ts || event.ts <= state.lastEventTs) return;
  state.lastEventTs = event.ts;
  if (event.type === 'challenge-success' || event.type === 'unsure') {
    const node = $('#reaction');
    node.querySelector('span').textContent = event.message;
    node.classList.remove('hidden', 'swing', 'unsure');
    node.classList.add(event.type === 'challenge-success' ? 'swing' : 'unsure');
    setTimeout(() => node.classList.add('hidden'), 2600);
  }
}

function renderPlayers() {
  const grouped = { A: [], B: [] };
  for (const player of state.room.players) grouped[player.team].push(player);
  $('#playersList').innerHTML = ['A', 'B'].map(team => `
    <div class="team-column">
      <h3>Team ${team}</h3>
      ${grouped[team].length ? grouped[team].map(player => `
        <div class="player-row">
          <span>${escapeHtml(player.name)}${player.isBot ? ' <em>bot</em>' : ''}</span>
          <small>Seat ${player.seatIndex}${player.id === state.room.hostPlayerId ? ' / host' : ''}</small>
        </div>
      `).join('') : '<p class="muted">Waiting for detectives.</p>'}
    </div>
  `).join('');
}

function renderCaseControls() {
  const form = $('#caseForm');
  form.classList.toggle('hidden', !state.room.isHost || state.room.phase !== 'LOBBY');
  $('#caseSource').textContent = state.room.caseSource === 'generated'
    ? 'Generated archive loaded for this room.'
    : 'Using the Riverside fallback archive.';
}

function renderHostButton() {
  const button = $('#advanceBtn');
  button.classList.toggle('hidden', !state.room.isHost || state.room.phase === 'VERDICT');
  const next = { LOBBY: 'Start investigation', INVESTIGATION: 'Open challenges', CHALLENGE: 'Reveal verdict' };
  button.textContent = next[state.room.phase] || 'Advance';
  if (state.room.phase === 'LOBBY') $('#lobbyView .panel').appendChild(button);
  else if (state.room.isHost) $('.nav-actions').appendChild(button);
}

function renderDocuments() {
  if (state.room.phase !== 'INVESTIGATION') return;
  $('#detectiveSeat').textContent = `Team ${state.room.player.team}, seat ${state.room.player.seatIndex}`;
  $('#docsList').innerHTML = state.room.case.documents.map(doc => `
    <article class="evidence-card">
      <h3>${escapeHtml(doc.title)}</h3>
      <p>${escapeHtml(doc.body)}</p>
    </article>
  `).join('');
  $('#sourceSelect').innerHTML = documentOptions();
}

function renderOwnTimeline() {
  if (state.room.phase !== 'INVESTIGATION') return;
  const entries = state.room.timeline[state.room.player.team] || [];
  $('#ownTimeline').innerHTML = entries.length ? entries.map(entryCard).join('') : '<p class="muted">No team entries pinned yet.</p>';
}

function renderChallengeBoard() {
  if (state.room.phase !== 'CHALLENGE') return;
  const room = state.room;
  const rival = room.player.team === 'A' ? 'B' : 'A';
  const entries = room.timeline[rival] || [];
  $('#scoreStrip').textContent = `Score A ${room.scores.A} / B ${room.scores.B}`;
  $('#rivalTimeline').innerHTML = entries.length ? entries.map(entryCard).join('') : '<p class="muted">The rival team has no submitted timeline entries.</p>';
  $('#entrySelect').innerHTML = entries.length
    ? entries.map(entry => `<option value="${entry.id}">${escapeHtml(entry.claim.slice(0, 90))}</option>`).join('')
    : '<option value="">No rival entries</option>';
  $('#challengeSourceSelect').innerHTML = documentOptions();
}

function renderVerdict() {
  if (state.room.phase !== 'VERDICT') return;
  const room = state.room;
  $('#trueSolution').textContent = room.case.trueSolution || '';
  $('#scoreboard').innerHTML = `
    <div class="${room.scores.A > room.scores.B ? 'winner' : ''}"><strong>Team A</strong><span>${room.scores.A}</span></div>
    <div class="${room.scores.B > room.scores.A ? 'winner' : ''}"><strong>Team B</strong><span>${room.scores.B}</span></div>
  `;
  renderTeacherStats('#teacherStatsVerdict', '#classSummaryVerdict');
}

function renderTeacherStats(tableSelector, summarySelector) {
  const room = state.room;
  const summary = room.classSummary || {};
  const summaryTarget = $(summarySelector);
  if (summaryTarget) {
    summaryTarget.innerHTML = [
      ['Entries', summary.entriesSubmitted || 0],
      ['Survived', summary.entriesSurvived || 0],
      ['Collapsed', summary.entriesCollapsed || 0],
      ['Valid challenges', summary.validChallenges || 0],
      ['Teacher calls', summary.unsureDecisions || 0]
    ].map(item => `<div><span>${item[0]}</span><strong>${item[1]}</strong></div>`).join('');
  }

  const stats = room.teacherStats || [];
  const target = $(tableSelector);
  if (!target) return;
  target.innerHTML = stats.length ? `
    <table>
      <thead>
        <tr>
          <th>Detective</th><th>Team</th><th>Entries</th><th>Survived</th><th>Collapsed</th><th>Challenges</th><th>Concessions</th><th>Teacher</th>
        </tr>
      </thead>
      <tbody>
        ${stats.map(row => `
          <tr>
            <td>${escapeHtml(row.name)}${row.isBot ? ' (bot)' : ''}</td>
            <td>${row.team}</td>
            <td>${row.entriesSubmitted}</td>
            <td>${row.entriesSurvived}</td>
            <td>${row.entriesCollapsed}</td>
            <td>${row.challengesRaised} / ${row.validChallengesRaised}</td>
            <td>${row.concessions}</td>
            <td>${row.teacherDecisions}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  ` : '<p class="muted">No player activity yet.</p>';
}

function entryCard(entry) {
  const challenges = entry.challenges.length ? `
    <div class="challenge-list">
      ${entry.challenges.map(challenge => `
        <p><strong>${escapeHtml(challenge.playerName)}</strong> ${challenge.success ? 'won' : challenge.status.includes('unsure') ? 'sent to teacher' : 'lost'} a challenge from ${escapeHtml(challenge.sourceTitle)}.</p>
        <small>${escapeHtml(challenge.adjudication.reason)} / confidence ${Math.round(challenge.adjudication.confidence * 100)}%</small>
      `).join('')}
    </div>
  ` : '';
  return `
    <article class="timeline-card ${statusClass(entry.status)}">
      <div class="card-topline">
        <span>${escapeHtml(entry.playerName)} / Team ${entry.team}</span>
        <span>${escapeHtml(entry.status)}</span>
      </div>
      <h3>${escapeHtml(entry.claim)}</h3>
      <blockquote>${escapeHtml(entry.quote)}</blockquote>
      <p class="source-line">${escapeHtml(entry.sourceTitle)} / confidence ${Math.round(entry.validation.confidence * 100)}%</p>
      ${challenges}
    </article>
  `;
}

function statusClass(status) {
  if (status === 'collapsed') return 'collapsed';
  if (status && status.includes('teacher')) return 'unsure-card';
  if (status === 'unsupported' || status === 'quote missing') return 'rejected';
  return 'survived';
}

function documentOptions() {
  return state.room.case.documents.map(doc => `<option value="${doc.id}">${escapeHtml(doc.title)}</option>`).join('');
}

function escapeHtml(value) {
  return String(value || '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[char]));
}

function wireEvents() {
  $('#createBtn').addEventListener('click', () => createRoom().catch(e => setStatus(e.message, true)));
  $('#quickBtn').addEventListener('click', () => quickMatch().catch(e => setStatus(e.message, true)));
  $('#joinForm').addEventListener('submit', event => joinRoom(event).catch(e => setStatus(e.message, true)));
  $('#caseForm').addEventListener('submit', event => generateCase(event).catch(e => setStatus(e.message, true)));
  $('#advanceBtn').addEventListener('click', () => advancePhase().catch(e => setStatus(e.message, true)));
  $('#entryForm').addEventListener('submit', event => submitEntry(event).catch(e => setStatus(e.message, true)));
  $('#challengeForm').addEventListener('submit', event => submitChallenge(event).catch(e => setStatus(e.message, true)));
  $('#demoFillBtn').addEventListener('click', fillDemoChallenge);
}

wireEvents();
if (state.roomCode && state.playerId) {
  pollRoom().then(startPolling).catch(() => {
    sessionStorage.removeItem('coldCase.roomCode');
    sessionStorage.removeItem('coldCase.playerId');
    state.roomCode = '';
    state.playerId = '';
    render();
  });
} else {
  render();
}
