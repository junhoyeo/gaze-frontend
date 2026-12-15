# Gaze research covers

Run from the repository root with Blender and ImageMagick on your PATH.
The original renders used Blender 4.3.2 and ImageMagick 7.1.1-43 with WebP support.
Blender supplies Python and bpy. No scene file, external textures, or Python packages are required.

## Iterate

Preview one or more covers at 384 × 232 with eight samples. Preview files always
go into a previews subdirectory of the selected output directory.

```sh
blender -b -t 8 --python-exit-code 1 -P scripts/research/render.py -- --preview --output /tmp/gaze-drafts discs rings
```

Render a single final cover into public/research, replacing the existing WebP.

```sh
blender -b -t 8 --python-exit-code 1 -P scripts/research/render.py -- wave
```

Omit the names to render all 22. Use a separate directory to check the results
before replacing tracked images.

```sh
blender -b -t 8 --python-exit-code 1 -P scripts/research/render.py -- --output /tmp/gaze
diff -qr public/research /tmp/gaze
```

Use a fresh output directory for comparisons. Different Blender and WebP encoder
versions can change the bytes. To regenerate all tracked covers directly, run
the command without the output argument.

## How it works

One background Blender process reuses the orthographic camera, five rectangular
area lights, the world backdrop and one coated obsidian material. The studio
world must be set through its Background node: Blender 5 creates new worlds
with that node (default 0.05) and ignores the legacy `world.color` property,
which renders the backdrop at srgb(58) instead of the original srgb(17).
Each composition uses simple beveled solids or smooth tori. Cycles renders a 960 × 580 frame with a maximum
of 128 samples, four bounces and no denoiser. ImageMagick converts the temporary
PNG to grayscale WebP at quality 89. The original eight-thread renders took
roughly 5–13 seconds per frame, excluding Blender startup and WebP conversion.

To add artwork, register a filename stem and orthographic scale in SCALES,
add a matching branch in geometry(), then map the stem to the article in
src/components/Research.astro. A larger scale shows more of the scene.
