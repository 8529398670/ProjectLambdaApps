`videos` holds the videos, usually of lectures. Each doc is one video, with a picture of every slide that was found in it.

- `title`: a short text. It can be empty for a video from a link that is still being fetched.
- `link`: the address the video came from, if it was one.
- `file`: the ID of the video itself. Without it the upload has not finished, or the video is still being fetched.
- `slides`: a list in the order of the video. Each has `at`, the second in which it comes, `file`, the ID of its picture, and `width` and `height`. Without this field nobody has looked for slides yet, and an empty list means that there are none.
- `left_out`: the `file` of each slide that is not used in exports and on the public site.
- `crop`: the part of the picture that is shown, with `left`, `top`, `width` and `height` from 0 to 1.
- `exports`: the PDF and PowerPoint files, under `pdf` and `pptx`, each with `file`, `pages` and `made_at`.
- `google`: the `link` to the slides in Google Slides. `site`: the public `address`.
- `named`: whether notifications may say the title.
- `runs`: what is going on right now.

Change only `title`, `left_out` and `crop`. Everything else is written by the page and by its lambdas. The slides are pictures, so their text is not in the doc.
