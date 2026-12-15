# Landing artwork

The static assets live in `public/landing/features/`. Run the generators from the repository root with Blender 4.3 and ImageMagick 7 with WebP support. They render transparent layers so the browser can move them independently.

```sh
blender -b -t 8 --python-exit-code 1 -P scripts/landing/oracle.py
blender -b -t 8 --python-exit-code 1 -P scripts/landing/economics.py
```

To inspect a single part, pass its name after the Blender argument separator. Previews go into a separate subdirectory of the selected output folder.

```sh
blender -b -t 8 --python-exit-code 1 -P scripts/landing/oracle.py -- --preview --output /tmp/gaze cap
blender -b -t 8 --python-exit-code 1 -P scripts/landing/economics.py -- --preview --output /tmp/gaze vault
```

- `cap`, `plate` and `beacon` share an orthographic camera. The camera looks straight down the lid's diagonal. Two boolean cuts form the Ethereum symbol with six recessed faces. Keep the same framing for all three layers so the engraved axis stays centered as the stack opens.
- `vault`, `time` and `route` appear in the economics accordion.
- `desktop.webp` and `mobile.webp` show the Practice app. To refresh them, open `/app/` in a fresh profile, wait for the chart and fonts, and capture the viewport at 1440 × 940 and 390 × 840 with a device scale factor of 1. Encode with `magick input.png -quality 96 output.webp`.
