# Builds the Bench view props (ART_AUDIO A1, A2) into one glTF:
#   lamp (Sketchfab CC-BY), mug (CC-BY), beakers (CC-BY), plus procedural notebook, pencil,
#   pipette tip box and a stack of petri dishes. Every prop is rematerialed to ART_BIBLE section 5
#   and placed in three.js world coordinates (1 unit = 96 mm, bench top at y = -0.064).
#
#   blender -b --factory-startup --python tools/blender/build_bench.py
#
# Idempotent; reads assets/build/gen/, writes only assets/build/bench/.
import math
import os
import bpy
import bmesh
from mathutils import Vector, Matrix

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
GEN = os.path.join(ROOT, 'assets', 'build', 'gen')
OUT_DIR = os.path.join(ROOT, 'assets', 'build', 'bench')
OUT = os.path.join(OUT_DIR, 'bench_props.glb')
Y0 = -0.064  # bench top (three.js y)


def T(x, y, z):
    """three.js world point to Blender world point (glTF exporter converts Y-up back)."""
    return Vector((x, -z, y))


def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4) for v in c] + [1.0]


def mat(name, color, rough=0.5, metal=0.0, alpha=1.0, emit=None, emit_strength=0.0, image=None):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    p = nt.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = srgb(color)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    if alpha < 1.0:
        p.inputs['Alpha'].default_value = alpha
        m.surface_render_method = 'BLENDED'
    if emit is not None:
        p.inputs['Emission Color'].default_value = srgb(emit)
        p.inputs['Emission Strength'].default_value = emit_strength
    if image is not None:
        tex = nt.nodes.new('ShaderNodeTexImage')
        tex.image = image
        nt.links.new(tex.outputs['Color'], p.inputs['Base Color'])
    return m


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def join(objs, name):
    meshes = [o for o in objs if o.type == 'MESH']
    others = [o.name for o in objs if o.type != 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    # bake parent transforms into the meshes before joining
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    o.data.name = name
    for n in others:
        x = bpy.data.objects.get(n)
        if x is not None:
            bpy.data.objects.remove(x, do_unlink=True)
    return o


def place(o, pos, rot_y_deg=0.0, scale=1.0, local_origin=Vector((0, 0, 0))):
    """Move geometry so local_origin (Blender coords, pre-scale) sits at three.js pos, rotated about up."""
    me = o.data
    me.transform(Matrix.Translation(-local_origin))
    me.transform(Matrix.Rotation(math.radians(rot_y_deg), 4, 'Z') @ Matrix.Scale(scale, 4))
    o.matrix_world = Matrix.Translation(T(*pos))


def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


def decimate(o, ratio):
    mod = o.modifiers.new('dec', 'DECIMATE')
    mod.ratio = ratio
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier=mod.name)


def bounds(o):
    pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
    return Vector([min(p[i] for p in pts) for i in range(3)]), Vector([max(p[i] for p in pts) for i in range(3)])


# ---------------------------------------------------------------- materials (ART_BIBLE 3, 5)
bpy.ops.wm.read_factory_settings(use_empty=True)
os.makedirs(OUT_DIR, exist_ok=True)
M = {
    'paint': mat('lamp_paint', 0x45484c, rough=0.36, metal=0.7),
    'steel': mat('brushed_steel', 0x9aa0a6, rough=0.32, metal=1.0),
    'bulb': mat('lamp_bulb', 0xfff1dc, rough=0.2, emit=0xffd8a0, emit_strength=6.0),
    'mug': mat('mug_glaze', 0x8c9196, rough=0.3),
    'glass': mat('lab_glass', 0xdfe8ee, rough=0.04, alpha=0.16),
    'cover': mat('notebook_cover', 0x1f2a44, rough=0.75),
    'paper_edge': mat('paper_edge', 0xd9d3c3, rough=0.9),
    'pencil_paint': mat('pencil_paint', 0x33433b, rough=0.4),
    'pencil_wood': mat('pencil_wood', 0xb59f7f, rough=0.8),
    'graphite': mat('graphite', 0x2a2b2d, rough=0.35, metal=0.3),
    'tipbox': mat('tipbox_plastic', 0x34475a, rough=0.38),
    'tiprack': mat('tiprack_plastic', 0x8d969c, rough=0.45),
    'tips': mat('pipette_tips', 0xc9d0d2, rough=0.3),
    'agar_old': mat('agar_old', 0x56605d, rough=0.25),
}


def set_all(o, m):
    o.data.materials.clear()
    o.data.materials.append(m)


# ---------------------------------------------------------------- lamp (head over the key light)
objs = import_glb(os.path.join(GEN, 'bench-lamp.glb'))
for o in objs:
    if o.type != 'MESH':
        continue
    n = o.name
    if 'Spring' in n:
        decimate(o, 0.25)
    mname = 'paint'
    if 'Spring' in n or 'Line002' in n or 'Object017' in n:
        mname = 'steel'
    if 'Sphere020' in n:
        mname = 'bulb'
    if 'Material #13' in n:
        mname = 'steel'  # reflector inside the shade
    set_all(o, M[mname])
lamp = join(objs, 'bench_lamp')
# Local lamp: base near the origin, arm toward +X, head (shade mouth) about (0.5, 0, 1.75).
# Scale 0.8 puts the shade mouth near y = 1.35 above the bench; rotate so +X points at the dish.
head_dir = Vector((0.9, 0.55)).normalized()  # from the key light toward the dish (xz)
ang = math.degrees(math.atan2(head_dir.y, head_dir.x))  # rotation about up (three: -z is Blender +y)
s = 0.8
head_local = Vector((0.5, 0, 0))
base = Vector((-0.9, -0.55)) - head_dir * (head_local.x * s)
place(lamp, (base.x, Y0, base.y), rot_y_deg=ang, scale=s)

# ---------------------------------------------------------------- mug (left, mid ground)
objs = import_glb(os.path.join(GEN, 'bench-mug.glb'))
for o in objs:
    if o.type == 'MESH':
        set_all(o, M['mug'])
mug = join(objs, 'bench_mug')
lo, hi = bounds(mug)
c = Vector(((lo.x + hi.x) / 2 + 0.11, (lo.y + hi.y) / 2, lo.z))  # centre of the body, not the handle
place(mug, (-1.95, Y0, -0.2), rot_y_deg=150, scale=1.7, local_origin=c)

# ---------------------------------------------------------------- beakers (back right)
objs = import_glb(os.path.join(GEN, 'bench-beakers.glb'))
drop = [o.name for o in objs if o.type == 'MESH' and ('Granite' in o.name or '100mL' in o.name)]
objs = [o for o in objs if o.name not in drop]
for n in drop:
    bpy.data.objects.remove(bpy.data.objects[n], do_unlink=True)
for o in objs:
    if o.type == 'MESH':
        set_all(o, M['glass'])
beakers = join(objs, 'bench_beakers')
lo, hi = bounds(beakers)
c = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
place(beakers, (0.25, Y0, -1.4), rot_y_deg=70, scale=1 / 0.096, local_origin=c)


# ---------------------------------------------------------------- notebook (right, behind the light box)
def box(name, size, center, m):
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * size[0], v.co.y * size[1], v.co.z * size[2])) + Vector(center)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    me.materials.append(m)
    return o


img_path = os.path.join(GEN, 'bench-notebook-spread.png')
img = bpy.data.images.load(img_path)
img.scale(2048, int(2048 * img.size[1] / img.size[0]))
M['paper'] = mat('notebook_paper', 0xf3eedf, rough=0.85, image=img)

W, D = 2.6, 2.6 / (img.size[0] / img.size[1])  # spread width and depth (units)
parts = []
parts.append(box('nb_cover', (W + 0.08, D + 0.08, 0.025), (0, 0, 0.0125), M['cover']))
parts.append(box('nb_block_l', (W / 2 - 0.02, D - 0.02, 0.07), (-W / 4, 0, 0.025 + 0.035), M['paper_edge']))
parts.append(box('nb_block_r', (W / 2 - 0.02, D - 0.02, 0.055), (W / 4, 0, 0.025 + 0.0275), M['paper_edge']))
# top pages: one grid with a gentle curl toward the gutter, UV = the spread image
me = bpy.data.meshes.new('nb_pages')
bm = bmesh.new()
nx, ny = 48, 6
uv_layer = bm.loops.layers.uv.new('UVMap')
verts = []
for j in range(ny + 1):
    row = []
    for i in range(nx + 1):
        u = i / nx
        v = j / ny
        x = (u - 0.5) * W
        y = (v - 0.5) * D
        g = abs(u - 0.5) * 2  # 0 at the gutter, 1 at the outer edge
        h0 = 0.095 if u < 0.5 else 0.08
        z = h0 + 0.05 * (1 - math.exp(-g * 9)) - 0.035 * g * g
        row.append((bm.verts.new((x, y, z)), u, v))
    verts.append(row)
for j in range(ny):
    for i in range(nx):
        a, b, c2, d = verts[j][i], verts[j][i + 1], verts[j + 1][i + 1], verts[j + 1][i]
        f = bm.faces.new((a[0], b[0], c2[0], d[0]))
        for loop, (_, u, v) in zip(f.loops, (a, b, c2, d)):
            loop[uv_layer].uv = (u, v)
bm.to_mesh(me)
bm.free()
pages = bpy.data.objects.new('nb_pages', me)
bpy.context.collection.objects.link(pages)
me.materials.append(M['paper'])
me.shade_smooth()
parts.append(pages)


# pencil lying on the right page
def pencil():
    me = bpy.data.meshes.new('pencil')
    bm = bmesh.new()
    L, r = 1.75, 0.038
    bmesh.ops.create_cone(bm, cap_ends=True, segments=6, radius1=r, radius2=r, depth=L - 0.2,
                          matrix=Matrix.Translation((0, 0, -0.1)))
    for f in bm.faces:
        f.material_index = 0
    cone = bmesh.ops.create_cone(bm, cap_ends=False, segments=6, radius1=r, radius2=0.012, depth=0.17,
                                 matrix=Matrix.Translation((0, 0, (L - 0.2) / 2 - 0.1 + 0.085)))
    cv = set(cone['verts'])
    for f in bm.faces:
        if all(v in cv for v in f.verts):
            f.material_index = 1
    tip = bmesh.ops.create_cone(bm, cap_ends=False, segments=6, radius1=0.012, radius2=0.0, depth=0.035,
                                matrix=Matrix.Translation((0, 0, (L - 0.2) / 2 - 0.1 + 0.17 + 0.017)))
    tv = set(tip['verts'])
    for f in bm.faces:
        if all(v in tv for v in f.verts):
            f.material_index = 2
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new('pencil', me)
    bpy.context.collection.objects.link(o)
    for m in (M['pencil_paint'], M['pencil_wood'], M['graphite']):
        me.materials.append(m)
    # lie it down along the page, tip toward the gutter
    me.transform(Matrix.Rotation(math.radians(90), 4, 'Y'))
    me.transform(Matrix.Rotation(math.radians(200), 4, 'Z'))
    me.transform(Matrix.Translation((W * 0.27, -D * 0.12, 0.17)))
    return o


parts.append(pencil())
bpy.ops.object.select_all(action='DESELECT')
for o in parts:
    o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
notebook = bpy.context.view_layer.objects.active
notebook.name = 'bench_notebook'
place(notebook, (1.55, Y0, -1.35), rot_y_deg=38)

# ---------------------------------------------------------------- pipette tip box (back left)
parts = []
BW, BD, BH = 1.25, 0.85, 0.5
parts.append(box('tb_base', (BW, BD, BH), (0, 0, BH / 2), M['tipbox']))
parts.append(box('tb_rack', (BW - 0.06, BD - 0.06, 0.03), (0, 0, BH + 0.015), M['tiprack']))
me = bpy.data.meshes.new('tips')
bm = bmesh.new()
for i in range(12):
    for j in range(8):
        x = (i - 5.5) * (BW - 0.12) / 12
        y = (j - 3.5) * (BD - 0.12) / 8
        bmesh.ops.create_cone(bm, cap_ends=True, segments=6, radius1=0.038, radius2=0.03, depth=0.07,
                              matrix=Matrix.Translation((x, y, BH + 0.065)))
bm.to_mesh(me)
bm.free()
tips = bpy.data.objects.new('tips', me)
bpy.context.collection.objects.link(tips)
me.materials.append(M['tips'])
parts.append(tips)
bpy.ops.object.select_all(action='DESELECT')
for o in parts:
    o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
tipbox = bpy.context.view_layer.objects.active
tipbox.name = 'bench_tipbox'
place(tipbox, (-2.2, Y0, 0.15), rot_y_deg=32)

# ---------------------------------------------------------------- stacked petri dishes (front left)
parts = []
for k in range(3):
    h = 0.14
    z0 = k * (h + 0.005)
    me = bpy.data.meshes.new(f'pd{k}')
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=40, radius1=0.47, radius2=0.47, depth=h,
                          matrix=Matrix.Translation((0.015 * k, -0.01 * k, z0 + h / 2)))
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(f'pd{k}', me)
    bpy.context.collection.objects.link(o)
    me.materials.append(M['glass'])
    parts.append(o)
    agar = bpy.data.meshes.new(f'pa{k}')
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=40, radius1=0.44, radius2=0.44, depth=0.045,
                          matrix=Matrix.Translation((0.015 * k, -0.01 * k, z0 + 0.03)))
    bm.to_mesh(agar)
    bm.free()
    oa = bpy.data.objects.new(f'pa{k}', agar)
    bpy.context.collection.objects.link(oa)
    agar.materials.append(M['agar_old'])
    parts.append(oa)
bpy.ops.object.select_all(action='DESELECT')
for o in parts:
    o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
stack = bpy.context.view_layer.objects.active
stack.name = 'bench_petri_stack'
place(stack, (-1.3, Y0, 0.3), rot_y_deg=0)

# ---------------------------------------------------------------- report and export
total = 0
for o in bpy.context.scene.objects:
    if o.type == 'MESH':
        t = tris(o)
        total += t
        print(f'PROP {o.name} tris={t}')
print('TOTAL_TRIS', total)
bpy.ops.export_scene.gltf(
    filepath=OUT, export_format='GLB', export_apply=True, export_yup=True,
    export_image_format='JPEG', export_jpeg_quality=86, export_materials='EXPORT',
    export_cameras=False, export_lights=False, export_animations=False,
)
print('WROTE', OUT)
