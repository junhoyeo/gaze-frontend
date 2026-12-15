"""Render the three composable Oracle layers with Blender Cycles and ImageMagick."""

import argparse
import math
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

import bpy
from mathutils import Vector


ROOT = Path(__file__).resolve().parents[2]
VARIANTS = ('cap', 'plate', 'beacon')
TOP = 0.135
DEPTH = 0.066
# Both the camera and the engraving use the same two diagonals of the square.
RIGHT = Vector((1, 1, 0)).normalized()
BACK = Vector((-1, 1, 0)).normalized()
UP = Vector((0, 0, 1))


def aim(obj, roll=0):
    obj.rotation_euler = (-obj.location).to_track_quat('-Z', 'Y').to_euler()
    obj.rotation_euler.rotate_axis('Z', math.radians(roll))


def studio(preview):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 48 if preview else 320
    scene.cycles.adaptive_threshold = 0.014
    scene.cycles.max_bounces = 5
    scene.cycles.use_denoising = False
    scene.render.film_transparent = True
    scene.render.resolution_x = 1152
    scene.render.resolution_y = 648
    scene.render.resolution_percentage = 50 if preview else 100
    scene.world = bpy.data.worlds.new('Black studio')
    scene.world.color = (0.006,) * 3
    scene.view_settings.view_transform = 'AgX'
    bpy.ops.object.camera_add(location=-10 * BACK + 6.35 * UP)
    scene.camera = bpy.context.object
    aim(scene.camera)
    scene.camera.data.type = 'ORTHO'
    scene.camera.data.ortho_scale = 5.7
    # Narrow, angled softboxes appear as bands in the polished top and long bevels.
    for x, y, z, width, height, power, roll in [
        (-1.7, 8, 5, .69, 12, 620, -27),
        (-2.7, 8, 5, 0.09, 12, 130, -27),
        (2.0, 8, 5, 0.5, 11, 260, -27),
        (3.6, 8, 5, 1.7, 9, 220, -27),
        (-5, -3, 4, 0.7, 7, 1100, 8),
        (-5.5, -.24, 1.3, .55, 5, 630, -22),
        (5, -1, 2, 0.5, 9, 970, -10),
        (0, -6, 2, 3, 5, 110, 0),
        (-5, 2, -1, 1.2, 4, 860, 0),
        (4, 2, -2, 2, 6, 500, 0),
    ]:
        bpy.ops.object.light_add(type='AREA', location=x * RIGHT + y * BACK + z * UP)
        lamp = bpy.context.object
        aim(lamp, roll)
        lamp.data.shape = 'RECTANGLE'
        lamp.data.size = width
        lamp.data.size_y = height
        lamp.data.energy = power
    return scene


def metal(name, value, roughness, emission=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    inputs = mat.node_tree.nodes.get('Principled BSDF').inputs
    inputs['Base Color'].default_value = (value, value, value, 1)
    inputs['Metallic'].default_value = 1
    inputs['Roughness'].default_value = roughness
    inputs['Coat Weight'].default_value = 0.48 if roughness < 0.2 else 0.08
    inputs['Coat Roughness'].default_value = 0.055
    inputs['Emission Color'].default_value = (1, 1, 1, 1)
    inputs['Emission Strength'].default_value = emission
    return mat


def bevel(obj, width, segments):
    mod = obj.modifiers.new('Polished edge', 'BEVEL')
    mod.width = width
    mod.segments = segments
    mod.harden_normals = True
    mod.material = 1
    return mod


def plate(name, size, z, thickness, radius, face, rim):
    bpy.ops.mesh.primitive_cube_add(location=(0, 0, z))
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = (size, size, thickness)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(face)
    obj.data.materials.append(rim)
    bevel(obj, radius, 12)
    obj.modifiers.new('Hard surface', 'WEIGHTED_NORMAL')
    return obj


def mesh_object(name, vertices, faces):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def engrave(lid):
    # Two closed cutting tools, each with a sloped faceted floor. Removing them
    # creates the actual recess, including its side walls and a narrow lip.
    bpy.context.view_layer.objects.active = lid
    for modifier in list(lid.modifiers):
        bpy.ops.object.modifier_apply(modifier=modifier.name)

    lid.data.materials.append(metal('Honed recess', .084, .265, .06))
    lid.data.materials.append(metal('Shadow wall', .029, .13))
    lid.data.materials.append(metal('Angled facets', .012, .22))
    lid.data.materials.append(metal('Diamond ridge', .42, .23, .14))
    lid.data.materials.append(metal('Cut', .025, .26, .01))
    # Counterclockwise contours viewed from above, in coordinates of the lid.
    for contour, facets in [
        ([(0, 1.25), (-.745, -.04), (0, -.49), (.745, -.04), (0, .30)],
         [(0, 1, 4), (4, 1, 2), (4, 2, 3), (0, 4, 3)]),
        ([(0, -.64), (-.745, -.19), (0, -1.25), (.745, -.19)],
         [(0, 1, 2), (0, 2, 3)]),
    ]:
        bottom = [x * .886 * RIGHT + y * 1.13 * BACK + (TOP - DEPTH + (.036 if x == 0 else 0)) * UP
                  for x, y in contour]
        # The middle joint is lower than the ridge at the tip of the diamond.
        if len(bottom) == 5:
            bottom[4].z -= .048
        verts = bottom + [point.xy.to_3d() + (TOP + .1) * UP for point in bottom[:4]]
        n = len(bottom)
        faces = [tuple(reversed(f)) for f in facets] + [tuple(range(n, n + 4))]
        for i in range(4):
            j = (i + 1) % 4
            faces.append((i, j, n + j, n + i))
        tool = mesh_object('Inset cutter', verts, faces)
        for mat in lid.data.materials:
            tool.data.materials.append(mat)
        for p in tool.data.polygons:
            if p.index < len(facets):
                p.material_index = ([5, 6, 4, 2] if n == 5 else [5, 2])[p.index]
            else:
                p.material_index = 3
        cut = lid.modifiers.new('Recess', 'BOOLEAN')
        cut.operation = 'DIFFERENCE'
        cut.solver = 'EXACT'
        cut.object = tool
        bpy.ops.object.modifier_apply(modifier=cut.name)
        bpy.data.objects.remove(tool, do_unlink=True)
    bevel(lid, .012, 4)
    lid.modifiers.new('Facet normals', 'WEIGHTED_NORMAL')


def render(args):
    converter = shutil.which('magick') or shutil.which('convert')
    if not converter:
        raise RuntimeError('ImageMagick with WebP support is required')
    out = args.output.resolve()
    if args.preview:
        out /= 'previews'
    out.mkdir(parents=True, exist_ok=True)
    scene = studio(args.preview)
    graphite = metal('Polished graphite', .09, .105)
    chrome = metal('Chrome', .58, .095)
    obsidian = metal('Obsidian', .022, .17)
    active = metal('Selected', .55, .18, .19)
    core = metal('Light guide', .85, .19, 3.4)
    with TemporaryDirectory() as tmp:
        png = Path(tmp) / 'layer.png'
        scene.render.filepath = str(png)
        for name in args.names or VARIANTS:
            for obj in list(scene.objects):
                if obj.type == 'MESH':
                    bpy.data.objects.remove(obj, do_unlink=True)
            lit = name == 'beacon'
            plate('Base', 3.55, -.104, .07, .03, obsidian, chrome)
            plate('Band', 3.51, -.043, .057, .013, core if lit else obsidian, core if lit else graphite)
            lid = plate('Lid', 3.56, TOP - .075, .15, .062, active if lit else graphite, chrome)
            if name == 'cap':
                engrave(lid)
            bpy.ops.render.render(write_still=True)
            subprocess.run([converter, str(png), '-colorspace', 'Gray', '-strip',
                            '-quality', '95', str(out / (name + '.webp'))], check=True)


if __name__ == '__main__':
    if not bpy.app.background:
        raise RuntimeError('Run in Blender background mode')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'public/landing/features')
    parser.add_argument('--preview', action='store_true')
    parser.add_argument('names', nargs='*', help=', '.join(VARIANTS))
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    if set(args.names) - set(VARIANTS):
        parser.error('Expected cap, plate or beacon')
    render(args)
