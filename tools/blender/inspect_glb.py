# Prints objects, materials, bounds and triangle counts of a glTF file. Read only.
#   blender -b --python tools/blender/inspect_glb.py -- <file.glb>
import sys, bpy
from mathutils import Vector
path = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=path)
dg = bpy.context.evaluated_depsgraph_get()
total = 0
lo = Vector((1e9,)*3); hi = Vector((-1e9,)*3)
for o in bpy.context.scene.objects:
    if o.type != 'MESH':
        continue
    m = o.evaluated_get(dg).to_mesh()
    tris = sum(len(p.vertices) - 2 for p in m.polygons)
    total += tris
    pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
    a = Vector([min(p[i] for p in pts) for i in range(3)]); b = Vector([max(p[i] for p in pts) for i in range(3)])
    lo = Vector([min(lo[i], a[i]) for i in range(3)]); hi = Vector([max(hi[i], b[i]) for i in range(3)])
    print(f'OBJ {o.name!r} tris={tris} mats={[s.material.name if s.material else None for s in o.material_slots]} min={tuple(round(x,3) for x in a)} max={tuple(round(x,3) for x in b)}')
print('TOTAL', total, 'bounds', tuple(round(x,3) for x in lo), tuple(round(x,3) for x in hi))
