# 2026 playoff side pool

Design draft for the January–February 2027 postseason. Keep this contest separate from regular-season results, SD and UD. The proposed settlement and push rules need commissioner approval before enrollment opens.

## Card and scoring

Each entrant picks one side against the spread and one over/under for every game. All 26 decisions count. The weights below replace the original 100-point proposal, chips and props.

| Round      | Games | Decisions | Points each | Maximum |
| ---------- | ----: | --------: | ----------: | ------: |
| Wild Card  |     6 |        12 |           3 |      36 |
| Divisional |     4 |         8 |           5 |      40 |
| Conference |     2 |         4 |          11 |      44 |
| Super Bowl |     1 |         2 |          25 |      50 |
| Total      |    13 |        26 |             |     170 |

A correct decision earns full credit, a push earns half, and a loss or blank earns zero. Store scores in half-point units. A blank earns zero even when the market pushes. Use official final scores including overtime. Hold postponed games pending a final result. If a game is canceled permanently, void both markets for all entries and reduce the attainable maximum.

Spreads and totals freeze one hour before each kickoff. Retain saved lines on provider failure. Allow logged commissioner corrections until kickoff. Show the current number, its lock time and whether the number has changed since submission. Grade every entry against the same final pool line. Picks stay private and editable until the corresponding kickoff. A partial submission keeps saved picks in games already underway.

### Sample divisional card

Fictional lines and outcomes. The first team listed is away.

| Game       | ATS pick | Total pick | Final |  Points |
| ---------- | -------- | ---------- | ----- | ------: |
| BUF at KC  | BUF +3   | Over 47    | 24–27 | 2.5 + 5 |
| SEA at SF  | SF −4.5  | Under 45   | 17–24 |   5 + 5 |
| BAL at DEN | DEN +2   | Over 42    | 24–17 |   0 + 0 |
| GB at PHI  | PHI −3   | Blank      | 20–27 |   5 + 0 |

The entry earns 22.5 of 40. A Super Bowl ATS win and total push add 37.5 of 50. A perfect postseason earns 170. The last three games account for 94 points.

## Enrollment and settlement proposal

Offer one opt-in per existing entry at $20. Show the projected pot and require confirmation. Allow withdrawal before the first Wild Card kickoff, then lock enrollment and the prize schedule. Require at least three entries or cancel and return fees. Track paid status privately. Rank by cumulative points. Split occupied prize slots evenly across ties, including ties across the payout boundary.

| Example with 16 entries  | First | Second | Third | Fourth |
| ------------------------ | ----: | -----: | ----: | -----: |
| Gross prizes at 60/30/10 |  $192 |    $96 |   $32 |     $0 |
| Tie for first            |  $144 |   $144 |   $32 |     $0 |
| Tie for third            |  $192 |    $96 |   $16 |    $16 |

Show gross prize and net after the $20 fee separately. Calculate in cents, assigning any leftover pennies in entry-code order within each tied group. Check total prizes against fees and net settlement against zero.

## Implementation outline for a later release

- Attach a playoff contest to the 2026 season. Store enrollment, ordered rounds and weights, game assignments, revision history and settlement separately. Keep January dates tied to the original season. Exclude postseason fixtures from regular-season missing-pick calculations, snapshots and week rollover.
- Reuse game identifiers, odds consensus, line audit, kickoff enforcement, score ingestion and ATS/total outcome helpers. Give playoff rounds their own schedule lookup so Week 18 initialization stays bounded. Verify each matchup and both markets before opening a card.
- Provide a playoff tab with enrollment, round selector, saved decision count, points remaining, and standings by round. A server-side transaction checks membership and enrollment, retains locked choices and accepts at most one choice per game and market. Enforce privacy at the database boundary, including revision history.
- Let the commissioner review enrollment, reconcile fixtures, resolve missing lines, inspect revisions, and preview payouts. Record actor, reason and before/after values on corrections. Recompute from the latest eligible revisions after a score correction. Require all games final or void before settlement.
- Test a perfect card, all blanks, half-point scoring, ties across paid places, fee reconciliation, independent kickoff locks, unauthorized reads, rescheduling, repeated score imports, and unchanged regular-season standings. Rehearse with a synthetic 13-game bracket before publishing.
