# Project Lambda Apps

Apps for [ProjectLambda](https://github.com/8529398670/ProjectLambda), a self-hosted serverless host. The host gets this repo by itself, and each new commit goes live once its lambdas pass their checks.

| App | Pages and lambdas |
| --- | --- |
| [Todo](setup/todo.yaml): boards with three lists, to share with other people | `pages/todo-board`, `lambdas/sort-list` |
| [Slides](setup/slides.yaml): a picture of every slide in the video of a lecture, and a PDF or a PowerPoint file of those that are wanted. A video can be shared with people, who pick, crop and export it together; only one export of a kind runs at a time | `pages/video-slides`, `lambdas/find-slides`, `lambdas/export-slides` |

## Adding it to a host

In the folder of the host:

```bash
docker/host.sh add-repo apps https://github.com/8529398670/ProjectLambdaApps
docker/host.sh add-app - < todo.yaml
```

The files in `setup/` say which pages an app has, with `apps` as the name of the repo.

## Tests

`scripts/test.sh` runs `host check` with the samples of the lambdas, the tests of the lambdas, and the browser tests. `lambdas/find-slides` needs ffmpeg on the machine, and its tests make a lecture of an hour whose slides they know. The files of `lambdas/export-slides` are read back with other libraries and checked against the schemas of the format, which the first run downloads. They all use a host built from ProjectLambda, which has to be in the folder beside this one. `scripts/test.sh browser` runs only the browser tests, with whatever follows going to Playwright.

`node tests/speed.js` measures the board with 500 cards. It needs a host that was built, and the packages of its browser tests, so `scripts/test.sh browser` has to run first.
