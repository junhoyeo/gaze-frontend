# App artwork

The app loads transparent WebPs from `public/app/art/`. Each file is rendered in Blender Cycles at a minimum of twice its largest CSS size. The renders use the landing page’s black studio and the original Gaze wordmark. The browser only loads the images used by the current view.

Run from the repository root with Blender 4.3, SVG import support, and ImageMagick with WebP support.

```sh
blender -b -t 8 --python-exit-code 1 -P scripts/app/portfolio.py
blender -b -t 8 --python-exit-code 1 -P scripts/app/metal.py
blender -b -t 8 --python-exit-code 1 -P scripts/app/wallet.py
```

| Generator | Artwork | Pixels |
| --- | --- | --- |
| portfolio.py | portfolio | 1200 × 960 |
| metal.py | watchlist, orders, positions, practice, success | 960 × 768 |
| wallet.py | wallet, vault, claims | 960 × 768 |
| ../landing/economics.py | time (shared with Activity) | 1120 × 920 |

To check one model before rendering at full size, use a separate preview directory.

```sh
blender -b -t 4 --python-exit-code 1 -P scripts/app/metal.py -- --preview --output /tmp/gaze orders
blender -b -t 4 --python-exit-code 1 -P scripts/app/wallet.py -- --preview --output /tmp/gaze vault
```

Keep the model centered inside the transparent frame. The app sets the dimensions before the image decodes. The checkmark motion is CSS-only and respects reduced motion.
