"""Render Gaze's transparent 2× app artwork (960 × 768 px) in the landing page's Cycles studio.

blender -b -t 4 --python-exit-code 1 -P scripts/app/metal.py -- [--preview] [names...]
"""

import argparse
from math import atan2, cos, pi, radians, sin, tan
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts' / 'landing'))
from oracle import bevel, metal, studio


def glass(name, value, transmission):
    mat = metal(name, value, .065)
    pins = mat.node_tree.nodes.get('Principled BSDF').inputs
    pins['Metallic'].default_value = .14
    pins['Transmission Weight'].default_value = transmission
    pins['IOR'].default_value = 1.47
    return mat


def rounded(points, radius, steps=16):
    """Fillet the corners of a closed outline in its own plane."""
    points = [Vector(p) for p in points]
    ring = []
    for i, pt in enumerate(points):
        a = (points[i - 1] - pt).normalized()
        b = (points[(i + 1) % len(points)] - pt).normalized()
        half = .5 * a.angle(b)
        center = pt + (a + b).normalized() * (radius / sin(half))
        u = pt + a * (radius / tan(half)) - center
        v = pt + b * (radius / tan(half)) - center
        start = atan2(u.y, u.x)
        sweep = atan2(u.cross(v), u.dot(v))
        for j in range(steps + 1):
            t = start + sweep * j / steps
            ring.append((center.x + radius * cos(t), center.y + radius * sin(t)))
    return ring


def rect(width, height, radius):
    w, h = width / 2, height / 2
    return rounded([(w, h), (-w, h), (-w, -h), (w, -h)], radius)


def solid(name, profiles, face, edge, radius):
    """Loft successive cross sections, capping the first and last."""
    count = len(profiles[0][0])
    vertices = [(x, y, z) for ring, z in profiles for x, y in ring]
    faces = [tuple(reversed(range(count))), tuple(range(len(vertices) - count, len(vertices)))]
    for n in range(0, len(vertices) - count, count):
        for i in range(count):
            j = (i + 1) % count
            faces.append((n + i, n + j, n + j + count, n + i + count))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    mesh.materials.append(face)
    mesh.materials.append(edge)
    for f in list(mesh.polygons)[2:]:
        f.use_smooth = True
    if radius:
        bevel(obj, radius, 12).use_clamp_overlap = False
    obj.modifiers.new('Smooth faces', 'WEIGHTED_NORMAL')
    return obj


def slab(name, ring, depth, face, edge, radius):
    return solid(name, [(ring, -depth / 2), (ring, depth / 2)], face, edge, radius)


def pose(tilt, turn, twist):
    return (Matrix.Rotation(radians(tilt), 4, 'X') @ Matrix.Rotation(radians(turn), 4, 'Y')
            @ Matrix.Rotation(radians(twist), 4, 'Z'))


def line(parent, x, y, z, w, h, material, twist=0):
    bar = slab('Inlay', rect(w, h, min(.012, min(w, h) * .4)), .006, material, material, 0)
    bar.parent = parent
    bar.location = (x, y, z)
    bar.rotation_euler.z = radians(twist)


class Palette:
    def __init__(self):
        self.graphite = metal('Graphite', .079, .14, .005)
        self.chrome = metal('Chrome edge', .64, .105, .023)
        self.silver = metal('Sterling silver', .77, .18, .16)
        self.satin = metal('Titanium', .49, .26, .155)
        self.smoked = glass('Smoke', .08, .93)


def watchlist(mat):
    ribbon = rounded([(-1.25, -2), (0, -1.2), (1.25, -2), (1.25, 2), (-1.25, 2)], .17)
    flag = slab('Bookmark', ribbon, .35, mat.graphite, mat.chrome, .078)
    star = []
    for i in range(8):
        r = .75 if i % 2 == 0 else .215
        star.append((sin(i*pi/4)*r, cos(i*pi/4)*r))
    jewel = slab('North star', rounded(star[::-1], .03), .052, mat.silver, mat.chrome, .02)
    jewel.parent = flag
    jewel.location = (0, .4, .181)
    for i in range(3):
        line(flag, .69 + .12*i, -1.24, .176, .056, .25, mat.silver, -30)
    return pose(-21, -25, -18)


def orders(mat):
    sheet = rect(3.3, 4.1, .22)
    for i in range(3):
        page = slab('Order', sheet, .126, mat.smoked, mat.chrome, .04)
        page.location = (0, 0, -i*.59)
        line(page, -.95, 1.46, .064, .69, .15, mat.silver)
        for j in range(3):
            line(page, 1.06 + j*.105, 1.46, .064, .055, .22, mat.silver, -30)
        for j, length in enumerate([1.52, 1.07, 1.86, 1.33, 1.58]):
            y = .89 - .45*j
            line(page, length/2 - 1.3, y, .064, length, .103, mat.satin)
            line(page, 1.1, y, .064, .4, .103, mat.silver)
        line(page, 0, -1.36, .064, 2.6, .025, mat.satin)
    return pose(-44, -22, 9)


def success(mat):
    path = [(-2.2, -.04), (-1.57, .59), (-.56, -.42),
            (1.64, 1.78), (2.27, 1.15), (-.56, -1.68)]
    slab('Check', rounded(path[::-1], .18), .54, mat.silver, mat.chrome, .135)
    return pose(-15, -12, 0)


def positions(mat):
    # Recess the center of the front and inside walls for a thumb cutout.
    shell = [(4.6, 3.2, .27, -.54), (4.86, 3.46, .4, .47),
             (4.53, 3.13, .235, .47), (4.29, 2.89, .115, -.31)]
    rings = []
    for w, h, r, z in shell:
        front = -h / 2
        ring = rect(w, h, r)
        idx = len(ring) * 3 // 4  # after the third rounded corner
        ring[idx:idx] = [(x, front) for x in (-1.18, -.88, .88, 1.18)]
        rings.append((ring, z))
    tray = solid('Tray', rings, mat.graphite, mat.chrome, .058)
    mesh = tray.data
    for i in (1, 2):
        for j in (idx + 1, idx + 2):
            mesh.vertices[len(rings[0][0])*i + j].co.z -= .42
    mesh.update()
    bottom = slab('Foot', rect(4.52, 3.12, .23), .13, mat.graphite, mat.chrome, .044)
    bottom.location.z = -.643
    for j in range(3):
        line(tray, -.16 + j*.16, 0, -.309, .072, .36, mat.satin, -30)
    return pose(-57, 1, -34)


def practice(mat):
    clear = glass('Crystal', .77, .98)
    slab('Crystal', rect(3.4, 3.4, .35), 3.4, clear, clear, .34)
    slab('Obsidian core', rect(1.85, 1.85, .15), 1.85, mat.graphite, mat.chrome, .10)
    return pose(-63, 0, 32)


ICONS = {fn.__name__: fn for fn in (watchlist, orders, success, positions, practice)}


def render(args):
    tool = shutil.which('magick') or shutil.which('convert')
    if not tool:
        raise RuntimeError('ImageMagick with WebP support is required')
    out = args.output / 'previews' if args.preview else args.output
    out.mkdir(parents=True, exist_ok=True)
    scene = studio(args.preview)
    scene.render.resolution_x, scene.render.resolution_y = 960, 768
    scene.render.resolution_percentage = 35 if args.preview else 100
    scene.cycles.samples = 24 if args.preview else 224
    scene.cycles.sample_clamp_indirect = 5
    scene.cycles.adaptive_threshold = .018
    scene.cycles.max_bounces = 10
    scene.cycles.transmission_bounces = 8
    palette = Palette()
    with TemporaryDirectory() as tmp:
        png = Path(tmp) / 'icon.png'
        scene.render.filepath = str(png)
        axis = scene.camera.rotation_euler.to_matrix().to_4x4()
        for name in args.names or ICONS:
            for ob in list(scene.objects):
                if ob.type == 'MESH':
                    bpy.data.objects.remove(ob, do_unlink=True)
            rot = ICONS[name](palette)
            objects = [ob for ob in scene.objects if ob.type == 'MESH' and not ob.parent]
            points = [rot @ ob.matrix_basis @ v.co for ob in objects for v in ob.data.vertices]
            lo = Vector(map(min, zip(*points)))
            hi = Vector(map(max, zip(*points)))
            # Fit with room for bevels, preserving the aspect ratio on small screens.
            scene.camera.data.ortho_scale = max((hi-lo).x/.79, (hi-lo).y/.65)
            for ob in objects:
                ob.matrix_world = axis @ Matrix.Translation(-(hi+lo)*.5) @ rot @ ob.matrix_basis
            bpy.ops.render.render(write_still=True)
            subprocess.run([tool, str(png), '-colorspace', 'Gray', '-blur', '0x0.5',
                            '-strip', '-quality', '96',
                            str(out / (name + '.webp'))], check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT / 'public/app/art')
    parser.add_argument('--preview', action='store_true')
    parser.add_argument('names', nargs='*', help=', '.join(ICONS))
    args = parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])
    if set(args.names) - set(ICONS):
        parser.error('Expected one of ' + ', '.join(ICONS))
    render(args)
