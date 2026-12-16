"""Render the engraved Portfolio illustration in the landing page's Cycles studio."""

import argparse
from math import cos, pi, radians, sin
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

import bpy
from mathutils import Matrix

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'landing'))
import oracle


def card(name, face, edge):
    width, height, radius, thickness = 4.78, 2.97, .245, .116
    ring = []
    x, y = width / 2 - radius, height / 2 - radius
    for quadrant, (cx, cy) in enumerate(((x, y), (-x, y), (-x, -y), (x, -y))):
        for i in range(19):
            angle = pi / 2 * (quadrant + i / 18)
            ring.append((cx + radius * cos(angle), cy + radius * sin(angle)))

    n = len(ring)
    mesh = bpy.data.meshes.new('Card')
    vertices = [(x, y, z) for z in (-thickness / 2, thickness / 2) for x, y in ring]
    faces = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
    faces.extend((i, (i+1) % n, (i+1) % n + n, i+n) for i in range(n))
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    mesh.materials.append(face)
    mesh.materials.append(edge)
    for polygon in list(mesh.polygons)[2:]:
        polygon.material_index = 1
        polygon.use_smooth = True
    oracle.bevel(obj, .032, 6)
    obj.modifiers.new('Smooth', 'WEIGHTED_NORMAL')
    return obj


def detail(x, y, width, height, material, angle):
    bpy.ops.mesh.primitive_cube_add(location=(x, y, .059))
    obj = bpy.context.object
    obj.dimensions = (width, height, .004)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.rotation_euler.z = radians(angle)
    obj.data.materials.append(material)
    return obj


def build(scene):
    chrome = oracle.metal('Edge', .62, .13, .018)
    titanium = oracle.metal('Black titanium', .053, .21, .008)
    onyx = oracle.metal('Black metal', .048, .115, .002)
    silver = oracle.metal('Silver inset', .46, .27, .11)
    axis = scene.camera.rotation_euler.to_matrix().to_4x4()
    for i, material in enumerate((onyx, titanium, onyx)):
        bpy.ops.object.select_all(action='DESELECT')
        obj = card(f'Position {i}', material, chrome)
        if i == 0:
            oracle.TOP, oracle.DEPTH = .058, .052
            oracle.engrave(obj)
            obj.data.materials[2].node_tree.nodes.get('Principled BSDF').inputs['Emission Strength'].default_value = .46
        parts = [obj]
        for j in range(19):
            parts.append(detail(-1.99 + j * .048, 1.162, .012 if j % 5 else .025,
                                .11 if j % 5 else .18, silver, -28))
        for j in range(3):
            parts.append(detail(1.76 + j * .125, -1.13, .064, .25, silver, -33))
        pose = (axis @ Matrix.Rotation(radians(6), 4, 'Z')
                @ Matrix.Translation((.16 * (i - 1), .50 * (1 - i), -.62 * i))
                @ Matrix.Rotation(radians(-26), 4, 'X')
                @ Matrix.Rotation(radians(-26), 4, 'Y')
                @ Matrix.Rotation(radians(7 - 6 * i), 4, 'Z'))
        for part in parts:
            part.matrix_world = pose @ part.matrix_basis


def render(args):
    converter = shutil.which('magick') or shutil.which('convert')
    if not converter:
        raise RuntimeError('ImageMagick with WebP support is required')
    out = args.output / 'previews' if args.preview else args.output
    out.mkdir(parents=True, exist_ok=True)
    scene = oracle.studio(args.preview)
    scene.render.resolution_x, scene.render.resolution_y = 1200, 960
    scene.cycles.samples = 20 if args.preview else 210
    scene.camera.data.ortho_scale = 7.25
    build(scene)
    with TemporaryDirectory() as tmp:
        png = Path(tmp) / 'portfolio.png'
        scene.render.filepath = str(png)
        bpy.ops.render.render(write_still=True)
        subprocess.run([converter, str(png), '-colorspace', 'Gray', '-strip',
                        '-quality', '96', str(out / 'portfolio.webp')], check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=oracle.ROOT / 'public/app/art')
    parser.add_argument('--preview', action='store_true')
    render(parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []))
