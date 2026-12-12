# Cold Case

Cold Case is a live multiplayer detective game for high-school classrooms. Rival teams reconstruct an evidence-cited timeline from a cold-case archive, then challenge each other's claims with contradictions hidden in their private documents.

Positioning: **Detection tools ask "did AI write this?" Cold Case asks the only question that matters: can students read evidence and defend a claim - live, together.**

![Investigation: each detective holds a different private archive](docs/investigation.png)

| Challenge phase | Verdict and teacher dashboard |
| --- | --- |
| ![Challenging a rival timeline entry with a quote from a private document](docs/challenge.png) | ![True solution, team scores and the teacher dashboard](docs/verdict.png) |

## Education Thesis

AI can erode deep reading when it becomes an answer machine. It can also erode the habit of following an argument all the way from evidence to claim. Cold Case flips the role: the model becomes the game master and evidence referee, while the students do the hard human work of reading, citing, challenging, conceding, and defending reasoning in public.

Students are not treated like suspects. They are detectives.

## How To Run

Needs Node.js 18 or newer. No install step, no dependencies.

```bash
npm start
```

Open `http://localhost:3000` (set `PORT` to use another one).

It is not hosted anywhere: rooms live in the server's memory, so it needs a running Node process and a static site host will not do.

Fastest way to see it work:

1. Enter a name and click `Solo Demo / Quick Match`.
2. Click `Open challenges`.
3. Select the rival entry about Kells not leaving the east gate.
4. Click `Use demo challenge quote`, then `Raise challenge`, and watch the points swing.
5. Click `Reveal verdict` to show the solution and the teacher dashboard.

For a live two-player test, open a second browser or incognito window, create a normal room in the first window, then join the displayed room code from the second window.

## Tests

```bash
npm test
```

Starts the server with no API key and plays a quick match through to a verdict: a real quote from a private document wins a challenge, a made-up quote earns nothing.

## No API Key vs With API Key

Cold Case is fully playable with no API key. In offline mode it uses `cases/riverside-1987.json`, deterministic quote checks, and conservative local scoring. This keeps classroom demos reliable even without network access.

When `OPENAI_API_KEY` is set, the server uses model `gpt-5.6` for the bounded game-master calls below. If any request times out, returns invalid JSON, or fails validation, the server logs a warning and falls back to the offline path instead of crashing the game.

```bash
OPENAI_API_KEY=sk-... node server.js
```

## How GPT-5.6 Is Used

GPT-5.6 is the engine of Cold Case: it authors the cases and it referees the game. Two jobs the game cannot do well any other way:

1. **Case author** - `generateArchive(topic, numDetectives)` turns any teacher's topic into a full playable archive in the Riverside schema: dense source documents, an asymmetric `visibleTo` map so each detective holds different evidence, deliberately planted contradictions between sources, and a hidden true solution. This is the feature that makes the game subject-universal - it is what lets a history, biology, or civics teacher hand in a topic and get a real case back.
2. **Evidence referee** - during play, `verifyCitation(claim, quote, doc)` judges whether a cited quote actually *supports* a student's claim, and `adjudicateChallenge(claim, contradictingQuote, doc)` judges whether a rival's cited passage genuinely *contradicts* it. Quote *existence* is a plain string check in server code; the semantic judgment of support-versus-contradiction is the model's, because that is a reading-comprehension call, not a substring match.

Every model result passes a confidence gate. If confidence is below `0.6`, the UI marks it "referee unsure - teacher decides" and no automatic points swing - the game never launders uncertain model judgment as fact.

A deterministic offline mode exists as a fallback (see below) so a classroom demo survives a dead network, but GPT-5.6 is the intended engine and does the generative and semantic work the fallback only approximates.

## Architectural Decisions

**Zero-dependency Node:** The app runs as one `server.js` file using Node's built-in `http`, `fs`, `path`, `crypto`, and `fetch`. There is no build step and no package install.

**Polling over websockets:** Short polling keeps the demo simple, robust, and easy to run in school networks. The game state is small, so polling every 1.5 seconds is enough for the live-room feel.

**Offline fallback first:** The Riverside case and local heuristics are always available. This protects the classroom demo from API keys, network failures, malformed model output, and rate limits.

**JSON case schema:** Generated and hardcoded cases share one shape. That makes any future archive portable: title, brief, source documents, visibility map, planted contradictions, and true solution.

**Confidence-gated adjudication:** The game never pretends uncertain model judgment is fact. Low-confidence citations and challenges are routed to the teacher instead of changing the score.

**In-memory rooms plus JSON state:** Room state lives in memory for speed and is mirrored to `data/state.json` so a local demo can survive a restart. No database is needed for the submission demo.

## How Codex Was Used

The core of Cold Case was built with Codex in a single continuous session, which is where the majority of the functionality was written: the zero-dependency server, the phase state machine, the citation and challenge scoring, the GPT-5.6 game-master calls with their confidence gate and offline fallback, the teacher dashboard, the solo Quick Match demo mode, and the noir client.

Codex accelerated the mechanical build - scaffolding the HTTP server, the polling loop, and the client screens - so the design effort could go where it mattered: the game rules, the citation-versus-challenge scoring model, and the reliability decisions below.

Key decisions made during the build:
- **Polling over websockets** for demo robustness on school networks.
- **Offline-first fallback** so the game never depends on a live network or a valid key to be playable.
- **Confidence-gated adjudication** so uncertain model calls route to the teacher instead of silently swinging the score.
- **One shared JSON case schema** for hardcoded and generated cases, which is what makes the format subject-universal.

## Tech Stack

- Server: zero-dependency Node.js
- Transport: JSON API with short polling
- Client: vanilla HTML, CSS, and JavaScript
- Data: local JSON case files and optional generated archives
- Model path: OpenAI API with `gpt-5.6` when configured

## Subject-Universal

The Riverside fire is the default demo case, but the format is not tied to crime fiction. A teacher can drop in any archive or generate one from a topic: history primary sources, conflicting science claims, literary interpretations, legal evidence, policy debates, or local civics documents.

## What I Would Do Next

Run it with a real class and read every case where the referee and the teacher disagree, then move the rooms out of memory so more than one class can share a server.

## Why I Made It

I teach, and I am tired of the question "did AI write this?". I would rather know whether a student can read the evidence and defend what they say out loud.
