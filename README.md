# Project Lambda Apps

Apps for [ProjectLambda](https://github.com/8529398670/ProjectLambda), a self-hosted serverless host. The host gets this repo by itself, and each new commit goes live once its lambdas pass their checks.

| App | Pages and lambdas |
| --- | --- |
| [Todo](setup/todo.yaml): boards with three lists, to share with other people. A card can have a day, with a reminder. Claude, a webhook and a browser extension can add cards | `pages/todo-board`, `lambdas/sort-list`, `lambdas/remind`, `lambdas/add-card`, `lambdas/card-in`, `clients/todo-extension` |
| [Slides](setup/slides.yaml): a picture of every slide in the video of a lecture, and a PDF or a PowerPoint file of those that are wanted. A video can be shared with people, who pick, crop and export it together; only one export of a kind runs at a time. A video can come from a link, an export can go to Google Slides, and the slides can be published as a page for everybody | `pages/video-slides`, `lambdas/from-link`, `lambdas/fetch-video`, `lambdas/find-slides`, `lambdas/export-slides`, `lambdas/to-google`, `lambdas/publish-slides` |
| [Uno](setup/uno.yaml): the card game for two to four, with the computer on empty seats. A card that somebody drags shows at the others while it moves | `pages/uno`, `lambdas/uno`, `shared/uno-rules` |
| [Sky](setup/sky.yaml): says when an aircraft is about to fly over one of your places, with a live map. A zone can go with somebody who drives | `pages/sky`, `lambdas/watch-sky`, `lambdas/sky-zones`, `shared/places` |

## Adding it to a host

In the folder of the host:

```bash
docker/host.sh add-repo apps https://github.com/8529398670/ProjectLambdaApps
docker/host.sh add-app - < todo.yaml
```

The files in `setup/` say which pages an app has, with `apps` as the name of the repo.

## Uno

Only its lambda deals and moves, so nobody can look at the cards of others or play around the rules. After the app is added, the owner says so in the settings of its two collections, `tables` and `hands`, on the Collections screen of the host. For `hands`, the name in the first line is `hands`:

```yaml
name: tables
new_docs: {encryption: host-readable, seen_by: nobody}
written_by: [apps/lambdas/uno]
```

The host has to be able to read both, because the lambda does. So with the strictest pick of encryption there is no Uno.

The rules are those of the box, but for three things: the first card is always a number, nobody has to call “Uno”, and a Wild Draw Four cannot be challenged, because the lambda never lets one be played against the rules.

The rules are Rust in `shared/uno-rules`. `scripts/wasm.sh` builds `main.wasm` of the lambda and `pages/uno/rules.js` from them, in a container. Both are in the repo, and have to be built again after each change.

## Sky

`watch-sky` stays on all day, asks [adsb.fi](https://adsb.fi) every 5 seconds what flies around the zones of everybody together, and works out who has to be told. Only it and `sky-zones` write, so each person sees their own zones alone. After the app is added, the owner says so in the settings of its two collections, on the Collections screen of the host:

```yaml
name: zones
new_docs: {encryption: host-readable, seen_by: nobody}
written_by: [apps/lambdas/sky-zones, apps/lambdas/watch-sky]
```

```yaml
name: aircraft
new_docs: {encryption: host-readable, seen_by: nobody}
written_by: [apps/lambdas/sky-zones, apps/lambdas/watch-sky]
delete_after: 1m
throwaway: true
```

Then an admin of the instance switches `watch-sky` on, on the screen Jobs and schedules.

- **The host can read the zones**, because `watch-sky` has to. So with the strictest pick of encryption there is no Sky.
- **What adsb.fi learns** is the middle of an area, rounded to about 5 km, and never whose it is. It is free for personal use.
- **Where somebody is**, for a zone that goes with them, is kept for a minute and in no copy.
- **The map** is that of [OpenFreeMap](https://openfreemap.org), made from OpenStreetMap. `pages/sky/vendor` has [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) 5.24.2, under the BSD 3-Clause License.

## Cards from elsewhere

- **Another service**: add an incoming webhook on the People page of the host, for Todo and `card-in`, that can only add cards. It takes a JSON object or a form with `title`, `text` or `link`. `?board=<ID>` after its address picks a board, whose ID is in the address of the board, and `&list=<ID>` a list.
- **The browser extension**, for Chrome and Edge: `scripts/extension.sh` puts it together in `dist/todo-extension`. Load that folder on the page for extensions, with Developer mode on. Its first press asks for the address of the host.

## Tests

`scripts/test.sh` runs `host check` with the samples of the lambdas, the tests of the lambdas, and the browser tests. `lambdas/find-slides` needs ffmpeg on the machine, and its tests make a lecture of an hour whose slides they know. The files of `lambdas/export-slides` are read back with other libraries and checked against the schemas of the format, which the first run downloads. They all use a host built from ProjectLambda, which has to be in the folder beside this one. `cargo test` in `shared/uno-rules` plays 10,000 games. `node tests/sky.js` plays back an hour of made-up flights. `scripts/test.sh browser` runs only the browser tests, with whatever follows going to Playwright.

`node tests/speed.js` measures the board with 500 cards. It needs a host that was built, and the packages of its browser tests, so `scripts/test.sh browser` has to run first.
