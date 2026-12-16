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

- `cap`, `plate` and `beacon` share an orthographic camera. The camera looks straight down the lid's diagonal. The cap uses Blender's SVG importer to extrude `public/landing/gaze-wordmark.svg` into a Boolean cutter. Its baseline runs parallel to the lid's +X edge, facing the front-left side of the stack. The engraving cuts 0.108 units into a 0.15-unit lid. Keep the same framing for all three layers so they stay aligned as the stack opens.
- `vault`, `time` and `route` appear in the economics accordion.
- `desktop.webp` and `mobile.webp` show the Practice app. To refresh them, open `/app/` in a fresh profile, wait for the chart and fonts, and capture the viewport at 1440 × 940 and 390 × 840 with a device scale factor of 2 (2880 × 1880 and 780 × 1680 pixels). Encode with `magick input.png -quality 96 output.webp`.

To refresh just the wordmark after editing the hero SVG, enable Blender's SVG import support and render the cap alone.

```sh
blender -b -t 8 --python-exit-code 1 -P scripts/landing/oracle.py -- cap
```
