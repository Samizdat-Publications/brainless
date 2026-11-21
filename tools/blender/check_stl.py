# Independent STL check in Blender (stand-in for a slicer import, PLAN M6 task 6):
#   blender -b --python tools/blender/check_stl.py -- <file.stl>
# Imports the STL, merges coincident vertices, and reports non-manifold edges, loose geometry,
# shells, the bounding box (mm) and the volume. Prints one JSON line starting with STLCHECK.
import bpy, bmesh, json, sys

path = sys.argv[sys.argv.index('--') + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.wm.stl_import(filepath=path)
ob = bpy.context.selected_objects[0]
bm = bmesh.new()
bm.from_mesh(ob.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
non_manifold = sum(1 for e in bm.edges if not e.is_manifold)
wire = sum(1 for e in bm.edges if e.is_wire)
loose_verts = sum(1 for v in bm.verts if not v.link_edges)
bm.normal_update()
volume = bm.calc_volume(signed=True)
# shells by face connectivity
seen = set(); shells = 0
for f in bm.faces:
    if f.index in seen:
        continue
    shells += 1
    stack = [f]
    seen.add(f.index)
    while stack:
        g = stack.pop()
        for e in g.edges:
            for h in e.link_faces:
                if h.index not in seen:
                    seen.add(h.index); stack.append(h)
xs = [v.co.x for v in bm.verts]; ys = [v.co.y for v in bm.verts]; zs = [v.co.z for v in bm.verts]
res = {
    'file': path, 'faces': len(bm.faces), 'verts': len(bm.verts), 'nonManifoldEdges': non_manifold, 'wireEdges': wire,
    'looseVerts': loose_verts, 'shells': shells, 'volumeMm3': round(volume, 1),
    'size': [round(max(xs) - min(xs), 2), round(max(ys) - min(ys), 2), round(max(zs) - min(zs), 2)],
}
res['ok'] = non_manifold == 0 and wire == 0 and loose_verts == 0 and shells == 1 and volume > 0
print('STLCHECK ' + json.dumps(res))
