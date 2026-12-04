# patthalu

Multi-game card engine in TypeScript. Rules are pure functions over JSON-safe state, so the same
code can serve a CLI, a web UI or an LLM player.

```
npm test          # Jest suite
npm run typecheck
npm run simulate -- --variant least-count --games 1000 --players 4   # offline bot-vs-bot, no API calls
npm run simulate -- --variant rummy-13 --games 100
npm run play                                   # play in the terminal (offline AI)
npm run play -- --variant rummy-13 --opponents 2 --ai mock   # LLM pipeline with canned answers, free
npm run play -- --ai live --timeout 5000       # real Claude
npm run fuzz                                   # recursive random sandbox over every variant
npm run fuzz -- --replay fuzz-failures.json    # reproduce a saved failure
```

## Web UI (`ui/`)

```
npm run ui          # dev server at http://localhost:5173
npm run ui:build    # static build into dist-ui/ (host anywhere; works offline)
```

React + Vite + Framer Motion. The engine and offline AI run in the browser; there is no server.
The table is laid out on a 1600×1000 stage that scales to the window (landscape on phones).
Your hand is auto-grouped with labels (pure/impure sequence, set, zero run, loose points);
cards share layout ids with the open pile, so discards and pick-ups fly between them. Risky
moves (an incomplete Rummy declaration) ask first. In Least Count and Rummy you can select any
cards and press Group to make your own stack (labelled live: pure/impure sequence, set, zero run,
or invalid with its points); your arrangement survives between turns and Sort restores the
automatic grouping. "AI insight" shows what the offline brain
weighed; it hints at the AI's hand, so it is off by default. Deep links open a table directly:
`/?variant=rummy-13&opponents=3&seed=42` (`least-count`, `rummy-13`, `teen-patti`).

## Multiplayer (`server/`)

```
npm run host                     # build the UI, then serve it + the game server on :8080
PORT=5173 npm run server         # same server on another port (UI must already be built)
ngrok http 8080                  # share the https://… link ngrok prints
```

Lobby → **With friends** → enter a name → **Create room**. Share the 4-letter code or the invite
link (`/?room=CODE`); friends open it and press Join. The host picks the game and the number of
AI players and deals; after each round the host deals the next one or goes back to the room.
Room settings (host): open or closed joker, Rummy's declaration rule (classic or 4 + 3 pure) and
a turn time (off, 15–90 s, default 30). The current player's avatar shows a draining ring; when it
runs out the server plays the whole turn with the offline AI and posts a notice in the chat.
The blue button (top right) opens the table chat, in the room and during play: messages, quick
reactions, join/leave notices and an unread badge with a preview. The server keeps the last 60
messages for anyone who joins or refreshes, caps messages at 200 characters and allows 5 per 5 s.

The server (`server/Room.ts`) owns the engine and runs the AI seats. Every player is sent the
state with the cards they may not see blanked out (`redactState`: other hands, the draw pile,
unseen Teen Patti cards), so nothing leaks through dev tools; moves are validated on the server.
A refresh or dropped connection rejoins the same seat (a per-tab token). A player who is away
for 20 s has their turn played by the offline AI, and a player who leaves is dropped at the
next round. In development run `npm run server` and `npm run ui`; Vite proxies `/ws` to :8080.

## Fuzz sandbox (`src/sandbox/Fuzzer.ts`)

From each random deal it plays a random-length opening (half random, half guided, avoiding
round-ending moves), then branches recursively into random legal moves plus one round-ending
move per node. At every node it checks: no card lost or duplicated, `applyMove` never mutates its
input, state survives JSON, turn/game-over agree, every listed legal move validates, nobody can
move out of turn, scores are finite, no player's view leaks an opponent's card, and the fallback
and distilled AI only propose legal moves. It also throws mutated and malformed moves at
`isValidMove`: it must never throw, and anything it accepts must be a listed legal move. Failures
carry the root seed and move path; `replay()` reproduces them exactly.

## AI players (three tiers)

`AiDirector.getNextMove(state)` tries each tier in turn; every move is checked by the rules engine before use.

1. **LLM** (`src/ai/LlmClient.ts`): sends the player's view plus a numbered list of legal moves to
   Claude (`claude-opus-5-5`, low effort, structured JSON output `{reasoning, chosen_move_index}`,
   3 s timeout, server-side refusal fallback on). Because the model picks from the engine's own list,
   it can't invent a card. Credentials come from `ANTHROPIC_API_KEY` (or an `ant auth login` profile).
2. **Distilled** (`src/ai/DistilledEngine.ts` + `src/ai/gameHeuristics.ts`): heuristic weights per
   game, using only information the player may see. Used offline, on timeout, or when the LLM fails.
3. **Safety net** (`src/ai/IntelligentRandom.ts`): the variant's rule-based fallback, else a random
   legal move that avoids show/declare.

Tier 2 picks among its top 3 moves (odds 70/20/10 for Least Count), limited to moves within
`maxRegret` of the best, so it is not predictable. Tune `gameHeuristics.ts` against
`npm run simulate`. Use `new AiDirector(rules, { mode: 'offline' })` or `MockMoveModel` to develop
without spending tokens.

```ts
const director = new AiDirector(rules, { llm: new LlmClient() });   // online, falls back automatically
const decision = await director.playTurn(engine);                    // { move, tier, reasoning, fallbackReasons }
```

## Layout

| Path | Purpose |
| --- | --- |
| `src/core/RulesInterface.ts` | `GameRules<S, M>` contract every variant implements (`isValidMove`, `applyMove`, `legalMoves`, `fallbackMove`, `calculateScore`, `playerView`, …) |
| `src/core/Engine.ts` | `GameEngine`: owns state, seeded RNG and move log; rejects invalid moves without touching state |
| `src/core/StateTranslator.ts` | One player's view of the table as JSON (opponents' cards hidden, legal moves listed) |
| `src/core/DrawDiscard.ts` | Shared stock/discard-pile mechanics for Rummy and Least Count |
| `src/core/Card.ts`, `Rng.ts` | Cards, multi-deck creation, seeded shuffle |
| `src/variants/LeastCount.ts` | Least Count rules |
| `src/variants/Rummy.ts`, `RummyMelds.ts` | 13-card Rummy rules; exact meld/deadwood solver |
| `src/variants/index.ts` | Variant registry |

## House rules implemented

**Least Count** (configurable via `LeastCountOptions`): 13 cards, 2 decks + 2 jokers, a cut
card's rank is wild. A=10, 2–10 face, J/Q/K=10, jokers 0. A pure run (3+ consecutive cards of one
suit, A-2-3 and Q-K-A allowed, no wrap, jokers can't fill gaps) scores 0. Once the hand holds two
pure runs, one of 4+ cards and one of 3+, same-rank sets (jokers allowed) score 0 too
(`setsAfterPure: false` turns that off). `closedJoker` hides the cut card (see Rummy). A turn is draw (stock or discard top) then discard one card
(`multiDiscard: true` allows several of one rank). "Show"
happens at the start of a turn with a hand scoring 10 or less. Lowest (ties go to the caller;
`callerWinsTies: false` flips that): declarer 0, others their scores. If anyone is lower: declarer
40, lowest hand(s) 0, others their scores.

**3-card / Teen Patti** (configurable via `TeenPattiOptions`): 1 deck, boot 1, everyone starts
blind. Ranking: trail > pure sequence > sequence (A-2-3 top, then A-K-Q, then K-Q-J…) > color
(same suit) > pair > high card. Blind pays the stake, seen pays double; raise doubles the stake
(max 64). "See" doesn't end your turn. Show only when two players remain (tie: the asker
loses). Pot limit 1024 forces a showdown. Scores are net chips. Not yet supported: side shows.

**Texas Hold'em** (`src/variants/Poker.ts`, per `Card_Games_Rulebook.pdf` pp. 22–26; configurable via
`PokerOptions`): No-Limit, one deck, blinds 5/10, 1,000-chip stacks, 2–9 players. Heads-up the
button posts the small blind and acts first preflop, last after. Burn before flop, turn and
river. Minimum raise = the last full raise increment; a short all-in does not reopen raising for
players who already acted. Side pots are layered by contribution, uncalled chips are returned,
and tied pots split with odd chips going clockwise from the button. Best five of seven decides
(A-2-3-4-5 is the lowest straight; suits never break ties). One engine game is one hand: pass
`stacks` and `button` to run a session (the web UI carries stacks, moves the button and sits
out busted players).

Card colour (red ♥♦ / black ♠♣) is shown in the terminal and given to the LLM.

**13-card Rummy** (points format): 2 decks + 2 jokers, wild cut card (a printed joker cut makes
Aces wild). Draw, then discard or declare. A declaration needs every card grouped and 2+
sequences, one of them pure; with `declareRule: 'pure-4-3'` it needs two pure sequences, one of 4+
cards and one of 3+ (the rest any melds). With `closedJoker` the cut card is face down: each
player sees it (and the wild rank) once their hand holds a 4-card and a 3-card pure sequence; wild
cards count as jokers for everyone at scoring. In both games the first open card is never a joker.
Jokers can't be picked from the discard pile. Losers are charged
for ungrouped cards (everything except the pure sequence if they lack a second sequence, every
card if they have no pure sequence), capped at 80. A wrong declaration costs the declarer 80.
Not yet supported: drops (20/40), pool formats.
