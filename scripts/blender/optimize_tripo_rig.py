import bpy
import os

SRC = "/home/emonfort/.openmausbot/task-workspaces/1c54a0a6-04c6-42c1-bc79-e6e195646101/47b4f093-0869-41e6-8365-8a30227a318a/poe-croissants/game/public/assets/models/tripo/customer_animated.glb"
OUT = "/home/emonfort/.openmausbot/task-workspaces/1c54a0a6-04c6-42c1-bc79-e6e195646101/47b4f093-0869-41e6-8365-8a30227a318a/poe-croissants/game/public/assets/models/tripo/customer_rig25.glb"

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)

arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
mesh = next((o for o in bpy.data.objects if o.type == 'MESH'), None)

if arm and mesh:
    print("Initial bones:", len(arm.data.bones))
    # Identificar huesos secundarios de dedos/pies/ojos/extremos para fusionar pesos en su padre (bajar a <= 22 huesos)
    keep_keywords = ('hips', 'pelvis', 'root', 'spine', 'chest', 'neck', 'head',
                     'shoulder', 'clavicle', 'upperarm', 'arm', 'forearm', 'hand',
                     'upleg', 'thigh', 'leg', 'calf', 'shin', 'foot')
    remove_keywords = ('thumb', 'index', 'middle', 'ring', 'pinky', 'finger', 'toe', 'eye', 'jaw', 'end', 'twist', 'clavicle')

    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    ebones = arm.data.edit_bones
    to_remove = []
    for eb in ebones:
        low = eb.name.lower()
        if any(rk in low for rk in remove_keywords):
            to_remove.append((eb.name, eb.parent.name if eb.parent else None))

    # Si aún quedan > 23 huesos, podar hojas más profundas hasta <= 22
    remaining = len(ebones) - len(to_remove)
    if remaining > 22:
        rem_names = {n for n, _ in to_remove}
        leaves = [eb for eb in ebones if eb.name not in rem_names and len(eb.children) == 0 and eb.parent]
        for eb in leaves:
            if remaining <= 22:
                break
            low = eb.name.lower()
            if 'head' in low or 'hand' in low or 'foot' in low:
                continue
            to_remove.append((eb.name, eb.parent.name))
            remaining -= 1

    # Transferir pesos de vértices de cada hueso eliminado hacia su ancestro vivo más cercano
    parent_map = {eb.name: (eb.parent.name if eb.parent else None) for eb in ebones}
    remove_set = {n for n, _ in to_remove}

    def find_alive_ancestor(bname):
        cur = parent_map.get(bname)
        while cur and cur in remove_set:
            cur = parent_map.get(cur)
        return cur

    remap = {n: find_alive_ancestor(n) for n, _ in to_remove}

    for bname, _ in to_remove:
        eb = ebones.get(bname)
        if eb:
            ebones.remove(eb)

    bpy.ops.object.mode_set(mode='OBJECT')
    print("Remaining bones:", len(arm.data.bones))

    # Remapear vertex groups en la malla para que no queden vértices sin peso
    for old_name, new_name in remap.items():
        old_vg = mesh.vertex_groups.get(old_name)
        if not old_vg:
            continue
        if new_name:
            new_vg = mesh.vertex_groups.get(new_name) or mesh.vertex_groups.new(name=new_name)
            for v in mesh.data.vertices:
                for g in v.groups:
                    if g.group == old_vg.index and g.weight > 0.0:
                        new_vg.add([v.index], g.weight, 'ADD')
        mesh.vertex_groups.remove(old_vg)

    # Limpiar fcurves de canales borrados en animaciones (compatible Blender 5.x)
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        export_format='GLB',
        export_animations=True,
        export_skins=True,
        export_materials='EXPORT',
    )
    print(f"Saved {OUT} ({os.path.getsize(OUT)//1024} KB)")
else:
    print("No armature/mesh found!")
