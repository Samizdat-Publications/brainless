# Builds the sporulation fruiting bodies (ART_AUDIO A11, DESIGN 7 "Sporulation"): three procedural
# variants of a Physarum polycephalum sporangium, each a thin tapering stalk that flares into a
# small foot on the agar, carrying a dark lobed spore head (the species' heads are clustered,
# lobed, "many-headed"). Target look: ART_BIBLE SF6-01.
#
#   blender -b --factory-startup --python tools/blender/build_fruiting.py
#
# Units: 1 Blender unit = 1 mm (src/render/fruiting.ts scales to dish units). Z up here, Y up in
# the glTF. Every variant exports as two nodes:
#   fb<N>_stalk  origin at the foot (0, 0, 0)
#   fb<N>_head   origin at the head's centre, placed at the stalk top (the renderer grows the head
#                about this point after the stalk has risen)
# Materials are placeholders: the renderer swaps in its own physical materials (iridescence).
# Deterministic (fixed seeds); writes only assets/fruiting/fruiting.glb.
import math
import os
import random
import bpy
import bmesh
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT_DIR = os.path.join(ROOT, 'assets', 'fruiting')
OUT = os.path.join(OUT_DIR, 'fruiting.glb')

# height (mm), stalk radius at the top and bottom, foot flare, lean (mm at the top), head radius,
# lobe count, sub-heads (1 = single head, 3 = a small cluster), seed
VARIANTS = [
    dict(h=1.9, r_top=0.035, r_bot=0.07, foot=0.13, lean=0.18, head=0.30, lobes=22, subs=1, seed=11),
    dict(h=1.45, r_top=0.045, r_bot=0.085, foot=0.15, lean=0.32, head=0.36, lobes=28, subs=1, seed=23),
    dict(h=2.3, r_top=0.03, r_bot=0.06, foot=0.12, lean=0.12, head=0.22, lobes=12, subs=3, seed=37),
]


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def mat(name, rgb, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*rgb, 1.0)
    p.inputs['Roughness'].default_value = rough
    return m


def stalk_path(v, t):
    """Point on the stalk centre line at t in 0..1 (gentle bend that grows toward the top)."""
    h = v['h']
    return Vector((v['lean'] * t * t, 0.15 * v['lean'] * math.sin(t * 2.2), h * t))


def build_stalk(v, m):
    rnd = random.Random(v['seed'])
    bm = bmesh.new()
    rings, sides = 36, 12
    prev = None
    first = None
    for i in range(rings + 1):
        t = i / rings
        c = stalk_path(v, t)
        # tangent for the ring frame
        d = (stalk_path(v, min(1, t + 0.01)) - stalk_path(v, max(0, t - 0.01))).normalized()
        a = Vector((1, 0, 0))
        a = (a - d * a.dot(d)).normalized()
        b = d.cross(a)
        # taper: foot flare (exponential) into a thin stalk that thins toward the head
        r = v['r_bot'] + (v['r_top'] - v['r_bot']) * t
        r += v['foot'] * math.exp(-t * 30.0)
        r *= 1.0 + 0.06 * math.sin(t * 17.0 + v['seed'])
        ring = []
        for s in range(sides):
            ang = 2 * math.pi * s / sides
            wob = 1.0 + 0.04 * rnd.uniform(-1, 1) * (1.0 - t)
            ring.append(bm.verts.new(c + (a * math.cos(ang) + b * math.sin(ang)) * r * wob))
        if prev:
            for s in range(sides):
                bm.faces.new((prev[s], prev[(s + 1) % sides], ring[(s + 1) % sides], ring[s]))
        else:
            first = ring
        prev = ring
    bm.faces.new(list(reversed(first)))
    bm.faces.new(prev)
    # the foot sits a hair into the agar so it never floats
    for vert in bm.verts:
        vert.co.z -= 0.01
    me = bpy.data.meshes.new('stalk')
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    o = bpy.data.objects.new('stalk', me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(m)
    return o


def knob(bm, centre, r, rnd, sub=2):
    """One small rounded lobe: an icosphere with a little granular wobble (spores under the wall)."""
    res = bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1.0)
    bumps = [(Vector((rnd.gauss(0, 1), rnd.gauss(0, 1), rnd.gauss(0, 1))).normalized(), rnd.uniform(0.04, 0.09)) for _ in range(10)]
    for vert in res['verts']:
        n = vert.co.normalized()
        k = 1.0 + sum(amp * math.exp(-((1 - n.dot(d)) / 0.05)) for d, amp in bumps)
        vert.co = centre + n * k * r


def lobed_blob(bm, centre, radius, lobes, rnd, squash=0.82):
    """A knobby sporangium head (the species' heads are clustered and lobed, like a tiny
    cauliflower): a core plus `lobes` rounded knobs packed over its surface, biased upward so the
    underside stays rounder where the stalk enters."""
    knob(bm, centre, radius * 0.72, rnd, sub=3)
    for i in range(lobes):
        # spread the knobs evenly (golden spiral) with jitter, fewer on the underside
        z = 1 - 2 * (i + 0.5) / lobes
        z = max(-0.55, z) + rnd.uniform(-0.08, 0.08)
        a = i * 2.39996 + rnd.uniform(-0.3, 0.3)
        s = math.sqrt(max(0.0, 1 - z * z))
        d = Vector((s * math.cos(a), s * math.sin(a), z))
        rr = radius * rnd.uniform(0.26, 0.46)
        c = d * (radius * 0.72 + rr * 0.08)
        c.z *= squash
        knob(bm, centre + c, rr, rnd)


def build_head(v, m):
    rnd = random.Random(v['seed'] * 7 + 1)
    bm = bmesh.new()
    if v['subs'] == 1:
        lobed_blob(bm, Vector((0, 0, 0)), v['head'], v['lobes'], rnd)
    else:
        # a small cluster of fused sub-heads around the tip
        for i in range(v['subs']):
            a = 2 * math.pi * i / v['subs'] + 0.4
            c = Vector((math.cos(a), math.sin(a), 0.25 * (i % 2))) * v['head'] * 0.75
            lobed_blob(bm, c, v['head'] * rnd.uniform(0.85, 1.05), v['lobes'], rnd)
    me = bpy.data.meshes.new('head')
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    o = bpy.data.objects.new('head', me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(m)
    # the stalk tip pushes slightly into the head
    top = stalk_path(v, 1.0)
    o.location = top + Vector((0, 0, v['head'] * 0.55))
    return o


clear()
m_stalk = mat('fruit_stalk', (0.16, 0.09, 0.035), 0.5)
m_head = mat('fruit_head', (0.03, 0.025, 0.02), 0.45)
stats = []
for i, v in enumerate(VARIANTS, start=1):
    s = build_stalk(v, m_stalk)
    hd = build_head(v, m_head)
    s.name = f'fb{i}_stalk'
    hd.name = f'fb{i}_head'
    # lay the variants out side by side in the file only for inspection; the renderer reads the
    # head offset relative to its stalk, so move both together
    off = Vector((i * 3.0, 0, 0))
    s.location += off
    hd.location += off
    stats.append((s.name, len(s.data.polygons), hd.name, len(hd.data.polygons)))

os.makedirs(OUT_DIR, exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', export_apply=True, export_yup=True,
    export_materials='EXPORT', export_cameras=False, export_lights=False, export_animations=False,
)
for st in stats:
    print('VARIANT', *st)
print('WROTE', OUT)
