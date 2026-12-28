`boards` holds the boards. Each doc is one board.

- `name`: what the board is called. The doc `main` can have none, and is called Todo then.
- `lists`: its lists by their ID, each with `name` and `order`, the smallest first. A new board has `todo`, `doing` and `done`.
- `order`: orders the boards, the smallest first. `main` has none and comes first.
- `group`: the group that the board is shared with, or not there. Never write it: sharing is done on the page.
- `names_in_reminders`: `true` if a reminder says what the card is called.

`cards` holds the cards of all boards. Each doc is one card.

- `title`: one line, 1000 characters at most, never empty.
- `note`: a longer text, or an empty one.
- `board`: the ID of its board. Without it, the card is on `main`.
- `list`: the ID of a list of that board, such as `todo`. Look in the board which there are.
- `order`: a number that orders the cards of a list, the smallest first. To put a card between two others, give it a number between theirs. At the end, give it the largest one plus 1024.
- `done`: `true` if it is ticked off. That is not the same as being in the list `done`.
- `due`: the day it is due, such as `2027-03-01`, or `null` or not there.
- `due_time`: the time on that day, such as `14:30`, or `null` or not there. It is on the clock of the person.
- `due_by`: the account that gets the reminder. The page writes it.

What to do:

- **A new card**: use the lambda `add-card`. It gives the card its place, and with `due` it also makes the reminder, so always use it for a card with a day.
- **Another day**: change `due` and `due_time` in the doc. The reminder follows the next time the person opens the board, so say that if the day is close.
- **Finished**: set `done` to `true`, and leave the card in its list unless the person wants it moved.
- **A card on a shared board** is seen by everybody in its group.
