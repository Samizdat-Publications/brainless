# Showcase 3D model (docs/SHOWCASE-PLAN.md section 3): a grown network frozen in its dish.
#   blender -b --python tools/blender/build_network_model.py -- <gel.bin> <gel.json> <out.glb> [preview.png]
# Input: the gel coverage grid of a real grown dish (tools/showcase/dump-gel.mjs). Output: one glTF
# object, Y up, centred: dark agar disc, the network as an amber relief (thicker tubes stand taller),
# oat flakes at the food positions, and the glass dish wall. No cameras or lights in the file.
import bpy, bmesh, json, math, struct, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:]
gel_path, meta_path, out_path = argv[0], argv[1], argv[2]
preview = argv[3] if len(argv) > 3 else None

meta = json.load(open(meta_path))
W = meta['w']
raw = open(gel_path, 'rb').read()
grid = struct.unpack('<%df' % (W * W), raw)

S = 0.2            # metres across the dish square (the site autofits)
R_DISH = 0.47      # dish radius in dish units
N = 520            # relief grid resolution across the dish square
THR = 0.10         # the gel's drawing floor
TUBE_H = 0.0026    # max relief height (m) for the thickest trunk
LO = 0.035         # relief starts rising here (below the drawing floor, so the edges slope)
AGAR_D = 0.004

bpy.ops.wm.read_factory_settings(use_empty=True)

def sample(u, v):
    # bilinear plus a light 3x3 blur over the source grid
    x = min(W - 1.001, max(0.0, u * W - 0.5)); y = min(W - 1.001, max(0.0, v * W - 0.5))
    acc = 0.0; wsum = 0.0
    for dy, dx, k in ((0, 0, 4), (-1.5, 0, 2), (1.5, 0, 2), (0, -1.5, 2), (0, 1.5, 2), (-1.5, -1.5, 1), (1.5, 1.5, 1), (-1.5, 1.5, 1), (1.5, -1.5, 1)):
        xx = min(W - 1.001, max(0.0, x + dx)); yy = min(W - 1.001, max(0.0, y + dy))
        x0 = int(xx); y0 = int(yy); fx = xx - x0; fy = yy - y0
        g = lambda a, b: grid[b * W + a]
        val = (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy
        acc += val * k; wsum += k
    return acc / wsum

def mat(name, rgb, rough, alpha=1.0, emit=None, emit_s=0.0, metal=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*rgb, 1.0)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    if alpha < 1.0:
        b.inputs['Alpha'].default_value = alpha
        m.blend_method = 'BLEND' if hasattr(m, 'blend_method') else None
    if alpha < 1.0:
        b.inputs['Transmission Weight'].default_value = 1.0
    if emit:
        b.inputs['Emission Color'].default_value = (*emit, 1.0)
        b.inputs['Emission Strength'].default_value = emit_s
    return m

M_GEL = mat("gel", (0.92, 0.45, 0.03), 0.14, emit=(1.0, 0.48, 0.04), emit_s=0.3)
M_AGAR = mat('agar', (0.025, 0.024, 0.022), 0.3)
M_OAT = mat('oat', (0.83, 0.73, 0.56), 0.75)
M_GLASS = mat("glass", (0.9, 0.95, 1.0), 0.02, alpha=0.12)

def to_xy(u, v):
    return ((u - 0.5) * S, (0.5 - v) * S)

# ---- network relief: quads where any corner is on a tube; off-tube corners sit just above the agar
bm = bmesh.new()
verts = {}
vals = [[0.0] * (N + 1) for _ in range(N + 1)]
for j in range(N + 1):
    for i in range(N + 1):
        u, v = i / N, j / N
        vals[j][i] = sample(u, v) if math.hypot(u - 0.5, v - 0.5) < R_DISH - 0.004 else 0.0
def vert(i, j):
    k = (i, j)
    if k not in verts:
        t = vals[j][i]
        s = max(0.0, min(1.0, (t - LO) / (0.8 - LO)))
        s = s * s * (3 - 2 * s)
        z = 0.0003 + TUBE_H * s ** 0.6
        x, y = to_xy(i / N, j / N)
        verts[k] = bm.verts.new((x, y, z))
    return verts[k]
for j in range(N):
    for i in range(N):
        c = (vals[j][i], vals[j][i + 1], vals[j + 1][i + 1], vals[j + 1][i])
        if max(c) < LO:
            continue
        bm.faces.new((vert(i, j + 1), vert(i + 1, j + 1), vert(i + 1, j), vert(i, j)))
net = bpy.data.meshes.new('network'); bm.to_mesh(net); bm.free()
net_ob = bpy.data.objects.new('network', net); bpy.context.collection.objects.link(net_ob)
net.materials.append(M_GEL)
for p in net.polygons: p.use_smooth = True
dec = net_ob.modifiers.new('dec', 'DECIMATE');
tris = sum(len(p.vertices) - 2 for p in net.polygons)
dec.ratio = min(1.0, 88000 / max(1, tris))
bpy.context.view_layer.objects.active = net_ob
bpy.ops.object.modifier_apply(modifier='dec')

# ---- agar disc and the glass wall
bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=R_DISH * S, depth=AGAR_D, location=(0, 0, -AGAR_D / 2))
agar = bpy.context.active_object; agar.data.materials.append(M_AGAR)
bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=(R_DISH + 0.022) * S, depth=0.016, location=(0, 0, 0.008 - AGAR_D))
wall = bpy.context.active_object
bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=(R_DISH + 0.012) * S, depth=0.02, location=(0, 0, 0.008 - AGAR_D + 0.002))
cut = bpy.context.active_object
boo = wall.modifiers.new('cut', 'BOOLEAN'); boo.object = cut; boo.operation = 'DIFFERENCE'
bpy.context.view_layer.objects.active = wall; bpy.ops.object.modifier_apply(modifier='cut')
bpy.data.objects.remove(cut)
wall.data.materials.append(M_GLASS)

# ---- oat flakes
oats = []
for k, (fx, fy, fr) in enumerate(meta['foods']):
    half = fr * 1.68 * S
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8, radius=1, location=(*to_xy(fx, fy), 0.0012))
    o = bpy.context.active_object
    o.scale = (half, half * 0.68, 0.0012)
    o.rotation_euler[2] = (k * 2.399) % math.pi
    o.data.materials.append(M_OAT)
    oats.append(o)

# ---- one object
for o in bpy.context.scene.objects: o.select_set(False)
for o in [net_ob, agar, wall] + oats: o.select_set(True)
bpy.context.view_layer.objects.active = agar
bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
bpy.ops.object.join()
ob = bpy.context.active_object; ob.name = 'BRAINLESS network'
# centre on the origin
bpy.ops.object.origin_set(type='ORIGIN_GEOMETRY', center='BOUNDS'); ob.location = (0, 0, 0)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
bpy.ops.export_scene.gltf(filepath=out_path, export_format='GLB', use_selection=True, export_yup=True, export_apply=True, export_cameras=False, export_lights=False)
print('MODEL', json.dumps({'tris': tris, 'out': out_path}))

if preview:
    sc = bpy.context.scene
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam)
    cam.location = (0.0, -0.22, 0.17); cam.rotation_euler = (math.radians(52), 0, 0); sc.camera = cam
    for loc, e in (((0.12, -0.08, 0.3), 6), ((-0.2, 0.12, 0.2), 2)):
        l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'POINT')); l.data.energy = e; l.location = loc; sc.collection.objects.link(l)
    w = bpy.data.worlds.new('w'); w.use_nodes = True; w.node_tree.nodes['Background'].inputs['Color'].default_value = (0.02, 0.02, 0.025, 1); sc.world = w
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 48; sc.cycles.device = 'GPU'
    sc.render.resolution_x = 960; sc.render.resolution_y = 540; sc.render.filepath = preview
    bpy.ops.render.render(write_still=True)
