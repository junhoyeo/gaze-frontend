"""Render Gaze wallet, vault and claim artwork at 2x (960 x 768 RGBA).

blender -b -t 3 --python-exit-code 1 -P scripts/app/wallet.py -- [--preview] [wallet vault claims]
"""

import argparse
from math import cos, pi, radians, sin, tau
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

import bpy
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'landing'))
import oracle


def rotate(axis, degrees):
    return Matrix.Rotation(radians(degrees), 4, axis)


def shift(x, y, z):
    return Matrix.Translation((x, y, z))


def metal_parts():
    return {
        'chrome': oracle.metal('Chrome', .62, .13, .02),
        'silver': oracle.metal('Satin', .43, .235, .1),
        'graphite': oracle.metal('Graphite', .115, .195, .018),
        'onyx': oracle.metal('Black titanium', .048, .115, .003),
        'rubber': oracle.metal('Seal', .012, .35, .002),
    }


class Model:
    """Build in face-up local coordinates, then pose in the landing studio."""

    def __init__(self, scene):
        self.scene = scene
        self.mats = metal_parts()

    def pose(self, scale, pitch, yaw, roll, offset):
        self.scene.camera.data.ortho_scale = scale
        axis = self.scene.camera.rotation_euler.to_matrix().to_4x4()
        orientation = axis @ offset @ rotate('Z', roll) @ rotate('X', pitch) @ rotate('Y', yaw)
        for obj in self.scene.objects:
            if obj.type == 'MESH':
                obj.matrix_world = orientation @ obj.matrix_basis
        return orientation

    def highlight(self, target, energy):
        """Aim a narrow softbox at a point on the object's local XY plane."""
        normal = target.to_3x3() @ Vector((0, 0, 1))
        camera = self.scene.camera.location.normalized()
        direction = 2 * camera.dot(normal) * normal - camera
        bpy.ops.object.light_add(type='AREA', location=target.translation + direction * 5)
        lamp = bpy.context.object
        lamp.name = 'Edge highlight'
        long_axis = target.to_3x3() @ Vector((1, 0, 0))
        short_axis = direction.cross(long_axis).normalized()
        axes = Matrix((short_axis.cross(direction), short_axis, direction)).transposed()
        lamp.rotation_euler = axes.to_euler()
        lamp.data.shape = 'RECTANGLE'
        lamp.data.size = 6
        lamp.data.size_y = .82
        lamp.data.energy = energy

    def prism(self, name, outline, depth, transform, face, bevel,
              rim='chrome', smooth=True, logo=False, engraving=.072):
        """Extrude a two-dimensional counterclockwise outline with a bright chamfer."""
        n = len(outline)
        mesh = bpy.data.meshes.new(name)
        vertices = [(x, y, z) for z in (-depth / 2, depth / 2) for x, y in outline]
        faces = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
        faces.extend((i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n))
        mesh.from_pydata(vertices, [], faces)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        self.scene.collection.objects.link(obj)
        obj.data.materials.append(self.mats[face])
        obj.data.materials.append(self.mats[rim])
        if smooth:
            for side in list(mesh.polygons)[2:]:
                side.use_smooth = True
        if bevel:
            oracle.bevel(obj, bevel, 6)
            obj.modifiers.new('Hard surface', 'WEIGHTED_NORMAL')
        if logo:
            # The shared SVG cutter expects a 2.92-wide wordmark in face-up space.
            # Scale the whole engraved component afterwards for smaller badges.
            bpy.ops.object.select_all(action='DESELECT')
            obj.select_set(True)
            original = oracle.TOP, oracle.DEPTH
            try:
                oracle.TOP, oracle.DEPTH = depth / 2, min(engraving, depth * .45)
                oracle.engrave(obj)
            finally:
                oracle.TOP, oracle.DEPTH = original
            floor = obj.data.materials[2].node_tree.nodes.get('Principled BSDF')
            floor.inputs['Emission Strength'].default_value = .47
        obj.matrix_world = transform
        return obj

    def slab(self, name, width, height, depth, radius, transform,
             face='onyx', bevel=.028, **options):
        outline = []
        for i, (sx, sy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
            for j in range(17):
                angle = (i + j / 16) * pi / 2
                outline.append((sx * (width / 2 - radius) + radius * cos(angle),
                                sy * (height / 2 - radius) + radius * sin(angle)))
        return self.prism(name, outline, depth, transform, face, bevel, **options)

    def disk(self, name, radius, depth, transform,
             face='onyx', bevel=.024, teeth=0, **options):
        outline = []
        count = teeth * 4 if teeth else 192
        for i in range(count):
            angle = tau * i / count
            r = radius * (.983 if teeth and i % 4 < 2 else 1)
            outline.append((r * cos(angle), r * sin(angle)))
        return self.prism(name, outline, depth, transform, face, bevel,
                          smooth=not teeth, **options)

    def ticks(self, name, transform, radius, count, length, width, face, major=5):
        for i in range(count):
            size = length * (1 if i % major == 0 else .52)
            local = transform @ rotate('Z', 360 * i / count) @ shift(0, radius - size / 2, 0)
            self.prism(name, [(-width, -size), (width, -size), (width, size), (-width, size)],
                       .008, local @ Matrix.Diagonal((.5, .5, 1, 1)), face, 0, smooth=False)

    def claims(self):
        self.disk('Reeded edge', 2.34, .44, shift(0, 0, 0), 'silver', .006, teeth=140)
        self.disk('Reverse', 2.35, .125, shift(0, 0, -.261), 'graphite', .052)
        self.disk('Polished rim', 2.35, .155, shift(0, 0, .283), 'chrome', .06)
        self.disk('Index', 2.24, .08, shift(0, 0, .345), 'onyx', .022)
        self.ticks('Mint marks', shift(0, 0, .386), 2.16, 100, .178, .036, 'silver')
        self.disk('Inner rim', 1.91, .09, shift(0, 0, .366), 'silver', .028)
        self.disk('Coin face', 1.84, .145, shift(0, 0, .36), 'onyx', .022, logo=True)
        self.pose(6.8, -28, -31, 1, Matrix.Identity(4))

    def vault(self):
        self.slab('Outer case', 4.4, 4.4, 2.76, .41, shift(0, 0, -.15),
                  'onyx', .115, rim='graphite')
        self.slab('Door seal', 4.19, 4.19, .12, .35, shift(0, 0, 1.22),
                  'rubber', .028, rim='onyx')
        self.slab('Armored door', 4, 4, .26, .3, shift(0, 0, 1.385),
                  'graphite', .06)
        self.slab('Door panel', 3.8, 3.8, .08, .24, shift(0, 0, 1.505),
                  'onyx', .027, rim='graphite')
        for sign in (-1, 1):
            hinge = shift(-1.99, sign * 1.17, 1.38) @ rotate('X', 90)
            self.disk('Hinge pin', .145, .92, hinge, 'chrome', .038)
            for y in (-.25, .25):
                self.disk('Barrel', .176, .39, hinge @ shift(0, 0, y), 'graphite', .03)
        self.disk('Lock collar', 1.54, .17, shift(0, 0, 1.597), 'graphite', .055)
        self.disk('Index face', 1.42, .08, shift(0, 0, 1.696), 'rubber', .018)
        self.ticks('Index marks', shift(0, 0, 1.738), 1.36, 60, .185, .04, 'silver')
        self.disk('Knurled dial', 1.045, .245, shift(0, 0, 1.84), 'silver', .004, teeth=88)
        self.disk('Dial rim', 1.07, .14, shift(0, 0, 1.99), 'chrome', .045)
        self.disk('Gaze dial', 1.85, .19, shift(0, 0, 2.042) @ Matrix.Scale(.525, 4),
                  'onyx', .04, logo=True, engraving=.032)
        orientation = self.pose(8.75, 27, 31, -2, shift(.07, -.06, 0))
        self.highlight(orientation @ shift(-.84, -1.95, 1.545) @ rotate('Z', -11), 180)

    def wallet(self):
        hinge = shift(0, -1.72, 0)
        front = hinge @ rotate('X', 11) @ shift(0, 1.45, .246)
        rear = hinge @ rotate('X', -13) @ shift(0, 1.53, -.246)
        self.slab('Back', 4.64, 3.06, .25, .29, rear, 'graphite', .055)
        self.slab('Lining', 4.53, 2.97, .08, .26, rear @ shift(0, 0, .154), 'rubber', .03)
        self.slab('Front', 4.64, 2.9, .26, .29, front, 'onyx', .048)
        self.slab('Face', 6.65, 4.05, .135, .34, front @ shift(-.06, 0, .16) @ Matrix.Scale(.66, 4),
                  'onyx', .027, rim='graphite', logo=True, engraving=.045)
        self.disk('Spine', .288, 4.2, hinge @ shift(0, .06, 0) @ rotate('Y', 90),
                  'graphite', .048)
        for side in (-1, 1):
            self.disk('Pivot', .183, .048, hinge @ shift(side * 2.1, .06, 0) @ rotate('Y', 90),
                      'onyx', .02)
        clasp = front @ shift(1.95, 0, .276)
        self.slab('Clasp', 1.12, .89, .206, .26, clasp, 'graphite', .045)
        self.disk('Stud', .243, .089, clasp @ shift(-.085, 0, .122), 'chrome', .036)
        self.disk('Stud center', .167, .058, clasp @ shift(-.085, 0, .16), 'onyx', .024)
        for y in (-1.21, 1.21):
            for j in range(3):
                self.slab('Index', .062, .18, .014, .02,
                          front @ shift(-1.94 + .124 * j, y, .206) @ rotate('Z', -33),
                          'silver', .004)
        for i, (dy, angle, face) in enumerate(((2.54, -8, 'graphite'), (2.145, 3, 'onyx'))):
            card = hinge @ rotate('X', angle) @ shift(0, dy, -.07 + i * .14)
            self.slab('Card', 4.21, 2.62, .084, .206, card, face, .023)
            self.slab('Stripe', 4.214, .325, .006, .003, card @ shift(0, .87, .043),
                      'rubber' if i == 0 else 'silver', 0)
        orientation = self.pose(7, 26, 29, -5, shift(-.1, -.16, 0))
        self.highlight(orientation @ front @ shift(-.92, -1.515, .2) @ rotate('Z', -12), 230)


def render(args):
    converter = shutil.which('magick') or shutil.which('convert')
    if not converter:
        raise RuntimeError('ImageMagick with WebP support is required')
    out = args.output / 'previews' if args.preview else args.output
    out.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as tmp:
        png = Path(tmp) / 'render.png'
        for name in args.names or ('wallet', 'vault', 'claims'):
            scene = oracle.studio(args.preview)
            scene.cycles.samples = 14 if args.preview else 196
            scene.render.resolution_x = 960
            scene.render.resolution_y = 768
            model = Model(scene)
            getattr(model, name)()
            scene.render.filepath = str(png)
            bpy.ops.render.render(write_still=True)
            subprocess.run([converter, str(png), '-colorspace', 'Gray', '-strip',
                            '-quality', '96', str(out / f'{name}.webp')], check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=oracle.ROOT / 'public/app/art')
    parser.add_argument('--preview', action='store_true')
    parser.add_argument('names', nargs='*')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    if set(args.names) - {'wallet', 'vault', 'claims'}:
        parser.error('Expected wallet, vault or claims')
    render(args)
