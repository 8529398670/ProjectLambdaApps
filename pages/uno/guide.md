`tables` holds the games of Uno that the person plays in. Each doc is one game. Only the lambda `uno` can change something, and it knows the rules.

- `players`: in the order of the seats, which are counted from 0. Each has `account` (`null` for a computer player), `cards` (how many are left) and `score`.
- `now`: what lies on the table. `top` is the card on the pile, `color` the color that is asked for, `turn` the seat whose turn it is, `is_forward` whether it goes up through the seats, `deck` how many cards can be drawn, and `counts` how many cards everybody has.
- `phase`: `play`, `drawn` (somebody drew a card that fits, and can play it or keep it), `round_over` or `over`.
- `round`, `target` (the points that win, 0 for one round), `winner` (a seat) and `points` of the last round.
- `version`: goes up with each move.
- `events`: what happened last, each with `seat` and `kind`.

`hands` holds the cards of the person, one doc for each game. Nobody else can read it. Its ID is that of the table, a dot and the seat.

- `cards`: such as `R7`. The colors are `R`, `Y`, `G` and `B`. `S` skips, `V` turns around, `D` draws two, `W` is wild and `F` is wild and draws four.
- `drawn`: the card that was just drawn, while it can be played or kept.

What to do:

- **A new game**: the lambda `uno` with `action: new`.
- **A move**: first read both docs. If `now.turn` is the seat of the person, a card fits if its color is `now.color`, or its number or sign is that of `now.top`. `W` always fits, and `F` only if the hand has no card of `now.color`. Use `uno` with the `table`, its `version` and `action`: `play` with `card` (and `color` for `W` and `F`), `draw`, or `keep` after drawing.
- **Ask the person which card** before you play one, unless they said that you should decide.
- **The computer players have moved** by the time that the lambda answers, so read both docs again.
