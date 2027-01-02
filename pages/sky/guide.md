`zones` holds the zones of the person. Each doc is a circle, and they are told before an aircraft flies over it. Only the lambda `sky-zones` can change something.

- `name`: a short text, never empty.
- `lat`, `lon`: the middle, in degrees. They are missing if `follows` is true: then the zone is where the person is while they have the page open and go with it.
- `radius`: from the middle to the edge, in meters.
- `minutes`: how long ahead they are told, 1 to 10.
- `below`: only aircraft below this height count, in feet. 0 is any height.
- `is_on`: whether it is watched.

`aircraft` holds what is in the air, only for a minute and only while the person looks at the page. It is usually empty.

What to do:

- **A new zone**: `sky-zones` with `action: save`, a `name`, and `lat` and `lon` or `follows: true`. Ask for the place if the person did not say it. 2000 meters and 3 minutes are usual.
- **Change one**: the same with its ID in `zone` and only what changes.
- **Delete one**: `action: delete` with its ID in `zone`.
