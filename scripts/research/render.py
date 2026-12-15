"""Render Gaze research artwork in a single background Blender session."""
import argparse
import math as m
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

import bpy


SCALES = {
    'discs': 7.8,
    'blocks': 7.8,
    'steps': 7.4,
    'wave': 9,
    'messages': 7.2,
    'rings': 7,
    'coins': 8.4,
    'split': 8.4,
    'lattice': 8.4,
    'relay': 8.4,
    'twist': 8.4,
    'proof': 8.4,
    'twins': 8.4,
    'columns': 8.4,
    'pool': 8.4,
    'orbit': 8.4,
    'strata': 8.2,
    'fork': 7.4,
    'balance': 8.4,
    'sequence': 7.4,
    'trace': 8.6,
    'fan': 7.2,
}


def geometry(name):
    if name == 'discs':
        for j in range(-8, 9):
            shape((j * 0.18, j * 0.18, j * 0.062), (2.36, 2.36, 0.16), (-0.78, 1.23, 0), kind='cylinder')
    elif name == 'blocks':
        for j in range(8):
            shape((0, 0, j * 0.225 - 1 + (0.68 if j == 7 else 0)), (2.65, 2.65, 0.14))
    elif name == 'steps':
        for j in range(-8, 9):
            h = 0.65 + 0.009 * (j + 8) ** 2
            shape((j * 0.29, 0, h / 2 - 1.05), (0.24, 1.28, h))
    elif name == 'wave':
        for j in range(-14, 15):
            shape((j * 0.17, 0, 0.45 * m.sin(j * 0.32)), (0.12, 2.5, 1.3), (j * 0.115, 0, 0))
    elif name == 'messages':
        for j in range(-3, 4):
            shape((j * 0.33, j * 0.39, j * 0.14), (2.5, 0.14, 1.72), (0.05, 0, 0.04), r=0.065)
    elif name == 'rings':
        for j in range(10):
            d = 3.4 - j * 0.29
            shape((0, 0, 0.95 - j * 0.22), (d, d, 0.18), kind='torus')
    elif name == 'coins':
        for i in range(-2, 3):
            for j in range(6 - i):
                shape((i * 0.94, 0, j * 0.22 - 0.85), (0.88, 0.88, 0.19), kind='cylinder')
    elif name == 'split':
        for i in [-1, 1]:
            for j in range(9):
                shape((i * (0.4 + j * 0.24), 0, j * 0.2 - 0.8), (0.18, 2.2, 1.35), (0, i * 0.4, 0))
    elif name == 'lattice':
        for i in range(-2, 3):
            for j in range(-1, 2):
                for k in range(-1, 2):
                    shape((i * 0.76, j * 0.76, k * 0.76), (0.66,) * 3, r=0.09)
    elif name == 'relay':
        for j in range(-5, 6):
            shape((j * 0.4, j * 0.13, 0), (2.6, 2.6, 0.22), (0, 1.57, 0.62), kind='torus')
    elif name == 'twist':
        for j in range(-10, 11):
            shape((0, 0, j * 0.14), (2.95, 1.9, 0.12), (0, 0, j * 0.12))
    elif name == 'proof':
        for j in range(8):
            shape((0, 0, 0), (3.4 - j * 0.38, 3.4 - j * 0.38, 0.2), (1.24, j * 0.21, 0.45), kind='torus')
    elif name == 'twins':
        for i in [-1, 1]:
            for j in range(6):
                shape((i * 1.34, 0, j * 0.33 - 0.86), (2.25, 2.25, 0.24), (0, 0, j * 0.14 * i), kind='cylinder')
    elif name == 'columns':
        for i in range(-7, 8):
            h = 1.9 + 0.85 * m.cos(i * 0.75)
            shape((i * 0.33, 0, h / 2 - 1), (0.27, 0.27, h), kind='cylinder')
    elif name == 'pool':
        for j in range(9):
            shape((0, 0, 0), (4.6 - j * 0.49, 4.6 - j * 0.49, 0.15), (0, 0.24, 0), kind='torus')
    elif name == 'orbit':
        for j in range(12):
            shape((0, 0, 0), (3.35, 3.35, 0.14), (1.57, 0, j * m.pi / 12), kind='torus')
    elif name == 'strata':
        for j in range(9):
            w = 3.3 + 0.5 * m.sin(j * 0.85)
            shape((0.09 * m.sin(j * 1.7), 0, j * 0.27 - 1.05), (w, 2.35, 0.2), (0, 0, 0.03 * m.sin(j * 2.4)), r=0.07)
        shape((0, 0, 1.62), (2.6, 2.35, 0.2), (0, 0, 0.05), r=0.07)
    elif name == 'fork':
        shape((0, 0, -0.62), (0.46, 0.46, 1.55), kind='cylinder')
        for i in [-1, 1]:
            shape((i * 0.5, 0, 0.52), (0.4, 0.4, 1.9), kind='cylinder', rot=(0, i * 0.55, 0))
            shape((i * 1.28, 0, 1.32), (0.4, 0.4, 0.4), kind='cylinder')
    elif name == 'balance':
        shape((0, 0, -0.7), (0.4, 0.4, 1.75), kind='cylinder')
        shape((0, 0, 0.35), (4.3, 0.42, 0.18))
        for i in [-1, 1]:
            shape((i * 1.85, 0, -0.35), (0.09, 0.09, 1.0), kind='cylinder')
            shape((i * 1.85, 0, -0.95), (1.35, 1.35, 0.14), kind='cylinder')
    elif name == 'sequence':
        for j in range(7):
            h = 0.32 + 0.36 * j
            shape((j * 0.5 - 1.5, 0, -1 + h / 2), (0.5, 0.5, h), r=0.07)
    elif name == 'trace':
        def f(x):
            return -0.05 + 0.8 * m.exp(-((x + 1.05) / 0.38) ** 2) - 1.15 * m.exp(-((x + 0.05) / 0.46) ** 2)
        for j in range(11):
            x = -3.3 + j * 6.6 / 10
            shape((x, 0, f(x)), (0.55, 0.55, 0.22), (0.87, 0, 0), kind='cylinder')
    elif name == 'fan':
        for k in range(9):
            a = (k / 8 - 0.5) * 1.9
            shape((m.sin(a) * 1.02, 0, -0.92 + m.cos(a) * 1.02), (0.15, 1.4, 2.1), (0, a, 0), r=0.05)
        shape((0, 0, -0.98), (0.52, 0.52, 0.34), kind='cylinder')


def shape(pos, dim, rot=(0, 0, 0), kind='box', r=0.045):
    if kind == 'cylinder':
        bpy.ops.mesh.primitive_cylinder_add(vertices=128)
    elif kind == 'torus':
        bpy.ops.mesh.primitive_torus_add(major_radius=1, minor_radius=0.115, major_segments=128, minor_segments=32)
    else:
        bpy.ops.mesh.primitive_cube_add()
    obj = bpy.context.object
    obj.location = pos
    obj.dimensions = dim
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.rotation_euler = rot
    obj.data.materials.append(mat)
    if kind != 'torus':
        bevel = obj.modifiers.new('Edge', 'BEVEL')
        bevel.width = r
        bevel.segments = 5
        bevel.harden_normals = True
        obj.modifiers.new('Normals', 'WEIGHTED_NORMAL')
    else:
        bpy.ops.object.shade_smooth()


def aim(obj):
    obj.rotation_euler = (-obj.location).to_track_quat('-Z', 'Y').to_euler()

if not bpy.app.background:
    raise RuntimeError('Run in background mode to avoid resetting an open document')
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output', type=Path, default=Path(__file__).resolve().parents[2] / 'public' / 'research')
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
scene.cycles.samples = 8 if args.preview else 128
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 4
scene.render.resolution_x = 960
scene.render.resolution_y = 580
scene.render.resolution_percentage = 40 if args.preview else 100
scene.world = bpy.data.worlds.new('Studio')
# Blender 5 creates new worlds with a Background node (default 0.05) and ignores
# the legacy color property, which rendered the backdrop at srgb(58) instead of
# srgb(17). Keep the documented 4.3 backdrop through the node API.
scene.world.use_nodes = True
scene.world.node_tree.nodes.get('Background').inputs[0].default_value = (0.009,) * 3 + (1,)
scene.view_settings.view_transform = 'AgX'
bpy.ops.object.camera_add(location=(5, -9, 5))
scene.camera = camera = bpy.context.object
aim(camera)
camera.data.type = 'ORTHO'
for p, w, h, e in [
    ((-4, -4, 5), 1, 8, 650),
    ((2, 4, 4), 7, 1, 2200),
    ((5, 1, -2), 1, 6, 900),
    ((-4, 2, -3), 5, 2, 750),
    ((0, -5, 1), 5, 4, 160),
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
        subprocess.run([converter, str(png), '-colorspace', 'Gray', '-quality', '89', str(output / (name + '.webp'))], check=True)
