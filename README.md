# Cold Case

Cold Case is a live multiplayer detective game for high-school classrooms. Rival teams reconstruct an evidence-cited timeline from a cold-case archive, then challenge each other's claims with contradictions hidden in their private documents.

Positioning: **Detection tools ask "did AI write this?" Cold Case asks the only question that matters: can students read evidence and defend a claim - live, together.**

## Education Thesis

AI can erode deep reading when it becomes an answer machine. It can also erode the habit of following an argument all the way from evidence to claim. Cold Case flips the role: the model becomes the game master and evidence referee, while the students do the hard human work of reading, citing, challenging, conceding, and defending reasoning in public.

Students are not treated like suspects. They are detectives.

## How To Run

No install step is required.

```bash
node server.js
```

Then open:

```text
http://localhost:3000
```

Tested flow:

1. Run `node server.js`.
2. Open `http://localhost:3000`.
3. Enter a name and click `Solo Demo / Quick Match`.
4. Click `Open challenges`.
5. Select the rival entry about Kells not leaving the east gate.
6. Click `Use demo challenge quote`.
7. Click `Raise challenge` and watch the points swing.
8. Click `Reveal verdict` to show the solution and teacher dashboard.

For a live two-player test, open a second browser or incognito window, create a normal room in the first window, then join the displayed room code from the second window.

## No API Key vs With API Key

Cold Case is fully playable with no API key. In offline mode it uses `cases/riverside-1987.json`, deterministic quote checks, and conservative local scoring. This keeps classroom demos reliable even without network access.

When `OPENAI_API_KEY` is set, the server uses model `gpt-5.6` for the bounded game-master calls below. If any request times out, returns invalid JSON, or fails validation, the server logs a warning and falls back to the offline path instead of crashing the game.

```bash
OPENAI_API_KEY=sk-... node server.js
```

## How GPT-5.6 Is Used

Cold Case makes three structured JSON calls:

1. `generateArchive(topic, numDetectives)` creates a fictional classroom-safe archive in the same schema as the Riverside case: documents, asymmetric `visibleTo` seats, planted contradictions, and a true solution.
2. `verifyCitation(claim, quote, doc)` judges whether an existing quote supports a student's claim. Quote existence is checked in server code first.
3. `adjudicateChallenge(claim, contradictingQuote, doc)` judges whether a cited passage contradicts a rival claim. Quote existence is checked in server code first.

Every model result uses a confidence gate. If confidence is below `0.6`, the UI marks the result as "referee unsure - teacher decides" and no automatic points swing occurs.

## Architectural Decisions

**Zero-dependency Node:** The app runs as one `server.js` file using Node's built-in `http`, `fs`, `path`, `crypto`, and `fetch`. There is no build step and no package install.

**Polling over websockets:** Short polling keeps the demo simple, robust, and easy to run in school networks. The game state is small, so polling every 1.5 seconds is enough for the live-room feel.

**Offline fallback first:** The Riverside case and local heuristics are always available. This protects the classroom demo from API keys, network failures, malformed model output, and rate limits.

**JSON case schema:** Generated and hardcoded cases share one shape. That makes any future archive portable: title, brief, source documents, visibility map, planted contradictions, and true solution.

**Confidence-gated adjudication:** The game never pretends uncertain model judgment is fact. Low-confidence citations and challenges are routed to the teacher instead of changing the score.

**In-memory rooms plus JSON state:** Room state lives in memory for speed and is mirrored to `data/state.json` so a local demo can survive a restart. No database is needed for the submission demo.

## Tech Stack

- Server: zero-dependency Node.js
- Transport: JSON API with short polling
- Client: vanilla HTML, CSS, and JavaScript
- Data: local JSON case files and optional generated archives
- Model path: OpenAI API with `gpt-5.6` when configured

## Subject-Universal

The Riverside fire is the default demo case, but the format is not tied to crime fiction. A teacher can drop in any archive or generate one from a topic: history primary sources, conflicting science claims, literary interpretations, legal evidence, policy debates, or local civics documents.
