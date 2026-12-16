"""Generate the three transparent Gaze economics tabs with Blender and ImageMagick.

blender -b -t 4 --python-exit-code 1 -P economics.py -- --output ./art
blender -b -t 4 --python-exit-code 1 -P economics.py -- --preview vault time
"""
import argparse
import math as m
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

import bpy
from mathutils import Matrix, Vector


SCALES = dict(vault=7.7, time=7.55, route=7.7)


def rounded(r1, r2, thickness, radius, n=6):
    """Trace the cross-section of a polished rim counterclockwise."""
    ht = thickness * .5
    for cx, cy, start in [(r2-radius, ht-radius, 0), (r1+radius, ht-radius, 1),
                          (r1+radius, -ht+radius, 2), (r2-radius, -ht+radius, 3)]:
        for step in range(n + 1):
            a = (start + step / n) * m.pi / 2
            yield cx + radius*m.cos(a), cy + radius*m.sin(a)


def surface(name, rows, material, loop=True):
    """Connect successive cross-sections with quads and cap any open ends."""
    cols = len(rows[0])
    coords = [p for row in rows for p in row]
    indices = []
    for i in range(len(rows) if loop else len(rows)-1):
        start, after = i * cols, (i+1) * cols % len(coords)
        for j in range(cols):
            k = (j+1) % cols
            indices.append((start+j, after+j, after+k, start+k))
    if not loop:
        indices.append(tuple(reversed(range(cols))))
        indices.append(tuple(range(len(coords)-cols, len(coords))))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(coords, [], indices)
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    for poly in mesh.polygons:
        poly.use_smooth = (len(poly.vertices) == 4)
    obj.data.materials.append(material)


def ring(base, profile, material, span=2*m.pi, begin=0):
    closed = span == 2*m.pi
    rows = []
    for i in range(192 + int(not closed)):
        theta = begin + i*span/192
        rows.append([base @ Vector((r*m.cos(theta), r*m.sin(theta), h)) for r,h in profile])
    surface('Disc', rows, material, closed)


def geometry(name):
    # Work in image coordinates. Local z points toward the lens.
    basis = camera.rotation_euler.to_matrix().to_4x4()
    if name == 'vault':
        basis @= Vector((.70, .59, .48)).to_track_quat('Z','Y').to_matrix().to_4x4()
        # Cut a wider gap on either side of the central disc for two slim spacers.
        for i in range(-4,5):
            z = i*.478 + (.22 if i > 0 else -.22 if i < 0 else 0)
            base = basis @ Matrix.Translation((0,0,z))
            ring(base, list(rounded(.42, 1.71, .262, .063)), mat)
            ring(base, list(rounded(1.709, 1.73, .032, .009)), chrome)
            for sign in (-1, 1):
                rim = base @ Matrix.Translation((0,0,sign*.13))
                ring(rim, list(rounded(1.545, 1.56, .013, .006)), chrome)
        for i in (-1, 1):
            ring(basis @ Matrix.Translation((0,0,.345*i)), list(rounded(.6,1.53,.048,.022)), chrome)

    elif name == 'time':
        # Rotate a nested set of rings around an axis pointing toward the viewer.
        for i in range(10):
            theta = i * .355 + .91
            base = basis @ Matrix.Rotation(theta,4,'Z') @ Matrix.Rotation(.68,4,'Y')
            r = 2.63 - .219*i
            ring(base, list(rounded(r-.12, r, .09+.08*k, .038)), chrome if i in (3,8) else mat)
    elif name == 'route':
        # The centerline bends once while the paths fan out and meet again.
        for j in range(7):
            rows = []
            k = j-3
            for step in range(193):
                t = step/192
                x = (t-.5)*5.7
                y = .66*m.sin(2*m.pi*t) + k*(.189 + .398*m.sin(m.pi*t)**2)
                z = .24*m.cos(2*m.pi*t) + k*.10
                phi = .94*m.sin(2*m.pi*t) + .075*k*m.sin(m.pi*t)
                frame = basis @ Matrix.Rotation(.5,4,'Z') @ Matrix.Translation((x,y,z)) @ Matrix.Rotation(phi,4,'X')
                rows.append([frame @ Vector((0,h,r)) for r,h in rounded(-.4,.4,.113,.036)])
            surface('Ribbon', rows, chrome if j==3 else mat, False)


def aim(obj):
    obj.rotation_euler = (-obj.location).to_track_quat('-Z', 'Y').to_euler()


if not bpy.app.background:
    raise RuntimeError('Run in background mode to avoid resetting an open document')
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path, default=Path(__file__).resolve().parents[2] / 'public/landing/features')
parser.add_argument('--preview', action='store_true', help='Render at 40% with eight samples')
parser.add_argument('names', nargs='*', help=', '.join(SCALES))
args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
for name in args.names:
    if name not in SCALES:
        parser.error(f'Unknown cover: {name}')
output = args.output.resolve()
if args.preview:
    output = output / 'previews'
output.mkdir(parents=True, exist_ok=True)
converter = shutil.which('magick') or shutil.which('convert')
if not converter:
    raise RuntimeError('Install ImageMagick to encode WebP')

# Keep the studio and material alive while swapping out each cover mesh.
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 8 if args.preview else 176
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 4
scene.render.film_transparent = True
scene.render.resolution_x = 1120
scene.render.resolution_y = 920
scene.render.resolution_percentage = 40 if args.preview else 100
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (0.009,) * 3
scene.view_settings.view_transform = 'AgX'
bpy.ops.object.camera_add(location=(5, -9, 5))
scene.camera = camera = bpy.context.object
aim(camera)
camera.data.type = 'ORTHO'
for p, w, h, e in [
    ((-4, -4, 5), 1, 8, 750),
    ((2, 4, 4), 7, 1, 2200),
    ((5, 1, -2), 1, 6, 900),
    ((-4, 2, -3), 5, 2, 750),
    ((0, -5, 1), 5, 4, 245),
]:
    bpy.ops.object.light_add(type='AREA', location=p)
    light = bpy.context.object
    aim(light)
    light.data.shape = 'RECTANGLE'
    light.data.size = w
    light.data.size_y = h
    light.data.energy = e
mat = bpy.data.materials.new('Obsidian')
mat.use_nodes = True
shader = mat.node_tree.nodes.get('Principled BSDF')
for key, val in [
    ('Base Color', (0.047, 0.047, 0.047, 1)),
    ('Metallic', 0.77),
    ('Roughness', 0.19),
    ('Coat Weight', 0.55),
    ('Coat Roughness', 0.08),
    ('Transmission Weight', 0.35),
]:
    shader.inputs[key].default_value = val

chrome = mat.copy()
chrome.name = 'Chrome'
bright = chrome.node_tree.nodes.get('Principled BSDF')
bright.inputs['Base Color'].default_value = (.36,.36,.36,1)
bright.inputs['Metallic'].default_value = .95

with TemporaryDirectory() as tmp:
    png = Path(tmp) / 'cover.png'
    scene.render.filepath = str(png)
    for name in args.names or SCALES:
        camera.data.ortho_scale = SCALES[name]
        for obj in list(scene.objects):
            if obj.type == 'MESH':
                bpy.data.objects.remove(obj, do_unlink=True)
        geometry(name)
        bpy.ops.render.render(write_still=True)
        subprocess.run([converter, str(png), '-colorspace', 'Gray', '-quality', '93', str(output / (name + '.webp'))], check=True)
