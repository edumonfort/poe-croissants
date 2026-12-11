import bpy
import bmesh
import math
import os
from mathutils import Vector, Matrix

OUT_DIR = "/home/emonfort/.openmausbot/task-workspaces/1c54a0a6-04c6-42c1-bc79-e6e195646101/47b4f093-0869-41e6-8365-8a30227a318a/poe-croissants/game/public/assets/models/blender"
os.makedirs(OUT_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, color, roughness=0.4, metalness=0.0, alpha=1.0, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metalness
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = 'BLEND' if hasattr(mat, 'blend_method') else 'HASHED'
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_box(bm, size, center=(0, 0, 0), bevel=0.0, segs=2, mat_idx=0):
    sx, sy, sz = size
    ret = bmesh.ops.create_cube(bm, size=1.0)
    verts = ret['verts']
    for v in verts:
        v.co.x = v.co.x * sx + center[0]
        v.co.y = v.co.y * sy + center[1]
        v.co.z = v.co.z * sz + center[2]
    edges = list({e for v in verts for e in v.link_edges})
    faces = list({f for v in verts for f in v.link_faces})
    for f in faces:
        f.material_index = mat_idx
    if bevel > 0.0:
        res = bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=segs, affect='EDGES', clamp_overlap=True)
        for f in res.get('faces', []):
            f.material_index = mat_idx
            f.smooth = True
    return verts


def add_cyl(bm, radius, depth, center=(0, 0, 0), segs=16, rot_axis=None, rot_angle=0.0, mat_idx=0):
    ret = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=radius, radius2=radius, depth=depth)
    verts = ret['verts']
    rm = Matrix.Rotation(rot_angle, 4, rot_axis) if rot_axis else Matrix.Identity(4)
    for v in verts:
        v.co = (rm @ v.co) + Vector(center)
    for f in {f for v in verts for f in v.link_faces}:
        f.material_index = mat_idx
        f.smooth = True
    return verts


def add_uv_plane(name, w, h, center, normal_axis='Y_NEG', mat=None):
    """Plano con UV exacto 0..1 mirando hacia el frente (-Y en Blender = +Z en Three.js)."""
    bm = bmesh.new()
    hw, hh = w * 0.5, h * 0.5
    cx, cy, cz = center
    if normal_axis == 'Y_NEG':
        # Mira hacia -Y (frente hacia cámara en Three.js +Z)
        v0 = bm.verts.new((cx - hw, cy, cz - hh))
        v1 = bm.verts.new((cx + hw, cy, cz - hh))
        v2 = bm.verts.new((cx + hw, cy, cz + hh))
        v3 = bm.verts.new((cx - hw, cy, cz + hh))
    elif normal_axis == 'Z_POS':
        v0 = bm.verts.new((cx - hw, cy - hh, cz))
        v1 = bm.verts.new((cx + hw, cy - hh, cz))
        v2 = bm.verts.new((cx + hw, cy + hh, cz))
        v3 = bm.verts.new((cx - hw, cy + hh, cz))
    f = bm.faces.new((v0, v1, v2, v3))
    uv_layer = bm.loops.layers.uv.new("UVMap")
    uvs = [(0, 0), (1, 0), (1, 1), (0, 1)]
    for loop, uv in zip(f.loops, uvs):
        loop[uv_layer].uv = uv
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh); bm.free()
    if mat:
        mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def box_uv_project(bm, scale=2.0):
    uv_layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[uv_layer].uv = (co.x * scale, co.y * scale)
            elif ax >= ay:
                loop[uv_layer].uv = (co.y * scale, co.z * scale)
            else:
                loop[uv_layer].uv = (co.x * scale, co.z * scale)


def finalize_bm(name, bm, materials):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    box_uv_project(bm, scale=2.2)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh); bm.free()
    for m in materials:
        mesh.materials.append(m)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def export_glb(filepath, objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        use_selection=True,
        export_format='GLB',
        export_apply=False,  # preservar jerarquía de pivotes de puertas!
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
    )
    tris = 0
    for o in objects:
        if o.type == 'MESH':
            for p in o.data.polygons:
                tris += len(p.vertices) - 2
    print(f"Exported {os.path.basename(filepath)} ({os.path.getsize(filepath)//1024} KB, {tris} tris)")


def build_display_case():
    """Vitrina seca / panera cerrada (0.45 x 0.38 x 0.32 m) estilo concepto-1.png: madera roble miel y cristal."""
    reset_scene()
    mat_oak = make_mat("OakWood", (0.78, 0.58, 0.36), roughness=0.55)
    mat_glass = make_mat("CleanGlass", (0.91, 0.95, 0.96), roughness=0.08, metalness=0.05, alpha=0.22)
    mat_tray = make_mat("BrushedSteel", (0.78, 0.80, 0.82), roughness=0.32, metalness=0.90)

    W, D, H = 0.45, 0.32, 0.38
    t = 0.020  # grosor marco roble
    bm = bmesh.new()

    # Base de madera
    add_box(bm, (W, D, t), (0, 0, t * 0.5), bevel=0.002, segs=2, mat_idx=0)
    # 4 postes verticales esquineros
    for sx in (-1, 1):
        for sy in (-1, 1):
            add_box(bm, (t, t, H - t), (sx * (W * 0.5 - t * 0.5), sy * (D * 0.5 - t * 0.5), t + (H - t) * 0.5), bevel=0.0018, segs=1, mat_idx=0)
    # 4 travesaños superiores
    add_box(bm, (W, t, t), (0, D * 0.5 - t * 0.5, H - t * 0.5), bevel=0.0018, segs=1, mat_idx=0)
    add_box(bm, (W, t, t), (0, -D * 0.5 + t * 0.5, H - t * 0.5), bevel=0.0018, segs=1, mat_idx=0)
    add_box(bm, (t, D - 2 * t, t), (-W * 0.5 + t * 0.5, 0, H - t * 0.5), bevel=0.0018, segs=1, mat_idx=0)
    add_box(bm, (t, D - 2 * t, t), (W * 0.5 - t * 0.5, 0, H - t * 0.5), bevel=0.0018, segs=1, mat_idx=0)
    # Soportes del estante intermedio (Z = 0.20m)
    for sx in (-1, 1):
        add_box(bm, (0.012, D - 2 * t, 0.012), (sx * (W * 0.5 - t - 0.006), 0, 0.195), mat_idx=0)

    # 2 Bandejas metálicas interiores (inferior: Día anterior Z=0.032, superior: Fresco del día Z=0.208)
    for z_shelf in (0.028, 0.205):
        add_box(bm, (W - 2 * t - 0.016, D - 2 * t - 0.016, 0.006), (0, 0, z_shelf), bevel=0.001, segs=1, mat_idx=2)
        # Borde sutil de bandeja
        bw = W - 2 * t - 0.016
        bd = D - 2 * t - 0.016
        add_box(bm, (bw, 0.005, 0.012), (0, -bd * 0.5, z_shelf + 0.005), mat_idx=2)
        add_box(bm, (bw, 0.005, 0.012), (0, bd * 0.5, z_shelf + 0.005), mat_idx=2)

    body = finalize_bm("DisplayCaseFrame", bm, [mat_oak, mat_glass, mat_tray])

    # Paneles de cristal fijos (laterales, trasero y techo)
    bm_g = bmesh.new()
    add_box(bm_g, (W - 2 * t, 0.004, H - 2 * t), (0, D * 0.5 - t * 0.5, H * 0.5), mat_idx=0)  # trasero
    add_box(bm_g, (W - 2 * t, D - 2 * t, 0.004), (0, 0, H - t * 0.5), mat_idx=0)  # techo
    add_box(bm_g, (0.004, D - 2 * t, H - 2 * t), (-W * 0.5 + t * 0.5, 0, H * 0.5), mat_idx=0)  # izq
    add_box(bm_g, (0.004, D - 2 * t, H - 2 * t), (W * 0.5 - t * 0.5, 0, H * 0.5), mat_idx=0)   # der
    glass_fixed = finalize_bm("DisplayCaseGlass", bm_g, [mat_glass])

    # Puerta frontal abatible (pivote en borde izquierdo frontal)
    door_pivot = bpy.data.objects.new("DoorPivot", None)
    door_pivot.location = (-W * 0.5 + t, -D * 0.5 + t * 0.5, t)
    bpy.context.collection.objects.link(door_pivot)

    bm_d = bmesh.new()
    dw = W - 2 * t
    dh = H - 2 * t
    add_box(bm_d, (dw, 0.005, dh), (dw * 0.5, 0, dh * 0.5), mat_idx=0)
    # Tirador pequeño de acero en borde derecho de la puerta
    add_box(bm_d, (0.010, 0.022, 0.060), (dw - 0.022, -0.012, dh * 0.5), bevel=0.002, segs=1, mat_idx=1)
    door_mesh = finalize_bm("DisplayCaseDoor", bm_d, [mat_glass, mat_tray])
    door_mesh.parent = door_pivot

    export_glb(os.path.join(OUT_DIR, "display_case.glb"), [body, glass_fixed, door_pivot, door_mesh])


def build_oven_convection():
    """Horno de convección sobremesa (0.58 x 0.42 x 0.52 m) fiel a concepto-1.png."""
    reset_scene()
    mat_steel = make_mat("BrushedSteel", (0.78, 0.80, 0.82), roughness=0.30, metalness=0.90)
    mat_dark = make_mat("OvenTrimDark", (0.14, 0.14, 0.15), roughness=0.40, metalness=0.30)
    mat_interior = make_mat("OvenInterior", (0.28, 0.24, 0.20), roughness=0.55, metalness=0.70, emission=(1.0, 0.65, 0.25), emission_strength=0.45)
    mat_glass = make_mat("OvenGlass", (0.12, 0.14, 0.16), roughness=0.08, metalness=0.10, alpha=0.38)
    mat_lcd = make_mat("LcdScreen", (0.06, 0.10, 0.08), roughness=0.18, metalness=0.0)

    W, D, H = 0.58, 0.52, 0.42
    foot_h = 0.020
    panel_h = 0.080
    cav_h = H - foot_h - panel_h  # 0.32
    bm = bmesh.new()

    # Patas de goma oscura
    for sx in (-1, 1):
        for sy in (-1, 1):
            add_cyl(bm, 0.018, foot_h, (sx * (W * 0.5 - 0.05), sy * (D * 0.5 - 0.05), foot_h * 0.5), segs=12, mat_idx=1)

    # Carcasa exterior hueca al frente (paredes izq, der, techo, fondo, suelo cámara, panel control inferior)
    wall = 0.045
    # Panel inferior completo (aloja dial y LCD)
    add_box(bm, (W, D, panel_h), (0, 0, foot_h + panel_h * 0.5), bevel=0.004, segs=2, mat_idx=0)
    # Techo
    add_box(bm, (W, D, wall), (0, 0, H - wall * 0.5), bevel=0.004, segs=2, mat_idx=0)
    # Pared izquierda y derecha
    add_box(bm, (wall, D, cav_h - wall), (-W * 0.5 + wall * 0.5, 0, foot_h + panel_h + (cav_h - wall) * 0.5), bevel=0.003, segs=1, mat_idx=0)
    add_box(bm, (wall, D, cav_h - wall), (W * 0.5 - wall * 0.5, 0, foot_h + panel_h + (cav_h - wall) * 0.5), bevel=0.003, segs=1, mat_idx=0)
    # Pared trasera interior cálida
    add_box(bm, (W - 2 * wall, 0.06, cav_h - wall), (0, D * 0.5 - 0.03, foot_h + panel_h + (cav_h - wall) * 0.5), mat_idx=2)
    # Revestimiento interior lateral y suelo
    add_box(bm, (W - 2 * wall, D - 0.08, 0.008), (0, 0.02, foot_h + panel_h + 0.004), mat_idx=2)

    # 2 rejillas interiores visibles por el cristal
    for rz in (foot_h + panel_h + 0.08, foot_h + panel_h + 0.17):
        rw = W - 2 * wall - 0.02
        rd = D - 0.14
        add_box(bm, (rw, 0.006, 0.006), (0, -rd * 0.5 + 0.03, rz), mat_idx=0)
        add_box(bm, (rw, 0.006, 0.006), (0, rd * 0.5 + 0.03, rz), mat_idx=0)
        for i in range(7):
            rx = -rw * 0.45 + (i / 6) * rw * 0.90
            add_box(bm, (0.004, rd, 0.004), (rx, 0.03, rz), mat_idx=0)

    # Dial metálico giratorio (parte inferior izquierda como concepto-1.png!)
    add_cyl(bm, 0.024, 0.022, (-0.16, -D * 0.5 - 0.011, foot_h + panel_h * 0.5), segs=20, rot_axis='X', rot_angle=math.pi * 0.5, mat_idx=0)
    add_cyl(bm, 0.027, 0.006, (-0.16, -D * 0.5 - 0.003, foot_h + panel_h * 0.5), segs=20, rot_axis='X', rot_angle=math.pi * 0.5, mat_idx=1)

    # Marco negro del display LCD
    add_box(bm, (0.24, 0.012, 0.052), (0.06, -D * 0.5 - 0.004, foot_h + panel_h * 0.5), bevel=0.002, segs=1, mat_idx=1)

    body = finalize_bm("OvenConvectionBody", bm, [mat_steel, mat_dark, mat_interior])

    # Plano LCD UV 0..1
    lcd = add_uv_plane("LcdScreen", 0.21, 0.040, (0.06, -D * 0.5 - 0.011, foot_h + panel_h * 0.5), 'Y_NEG', mat_lcd)

    # Puerta abatible (pivote abajo al frente)
    door_pivot = bpy.data.objects.new("DoorPivot", None)
    door_pivot.location = (0, -D * 0.5 + 0.01, foot_h + panel_h)
    bpy.context.collection.objects.link(door_pivot)

    bm_d = bmesh.new()
    dh = cav_h - 0.015
    dw = W - 0.03
    frame_w = 0.042
    # Marco negro de la puerta (4 lados)
    add_box(bm_d, (dw, 0.024, frame_w), (0, -0.012, frame_w * 0.5), bevel=0.002, segs=1, mat_idx=0)
    add_box(bm_d, (dw, 0.024, frame_w), (0, -0.012, dh - frame_w * 0.5), bevel=0.002, segs=1, mat_idx=0)
    add_box(bm_d, (frame_w, 0.024, dh - 2 * frame_w), (-dw * 0.5 + frame_w * 0.5, -0.012, dh * 0.5), bevel=0.002, segs=1, mat_idx=0)
    add_box(bm_d, (frame_w, 0.024, dh - 2 * frame_w), (dw * 0.5 - frame_w * 0.5, -0.012, dh * 0.5), bevel=0.002, segs=1, mat_idx=0)
    # Asa tubular de acero inoxidable arriba
    add_cyl(bm_d, 0.009, dw * 0.72, (0, -0.052, dh - 0.022), segs=12, rot_axis='Y', rot_angle=math.pi * 0.5, mat_idx=1)
    for sx in (-1, 1):
        add_box(bm_d, (0.016, 0.036, 0.016), (sx * dw * 0.30, -0.032, dh - 0.022), mat_idx=1)
    door_frame = finalize_bm("OvenConvectionDoorFrame", bm_d, [mat_dark, mat_steel])
    door_frame.parent = door_pivot

    bm_dg = bmesh.new()
    add_box(bm_dg, (dw - 2 * frame_w + 0.006, 0.006, dh - 2 * frame_w + 0.006), (0, -0.012, dh * 0.5), mat_idx=0)
    door_glass = finalize_bm("OvenConvectionDoorGlass", bm_dg, [mat_glass])
    door_glass.parent = door_pivot

    export_glb(os.path.join(OUT_DIR, "oven_convection.glb"), [body, lcd, door_pivot, door_frame, door_glass])


def build_oven_rapid():
    """Horno rápido combinado Merrychef/Turbochef (0.40 x 0.54 x 0.50 m) estilo concepto-3.png."""
    reset_scene()
    mat_steel = make_mat("BrushedSteel", (0.76, 0.79, 0.82), roughness=0.30, metalness=0.90)
    mat_dark = make_mat("RapidTrimDark", (0.12, 0.13, 0.15), roughness=0.35, metalness=0.35)
    mat_accent = make_mat("RapidAccent", (0.20, 0.22, 0.25), roughness=0.45, metalness=0.60)
    mat_lcd = make_mat("LcdScreen", (0.05, 0.10, 0.14), roughness=0.16, metalness=0.0)

    W, D, H = 0.40, 0.50, 0.54
    bm = bmesh.new()
    # Base negra
    add_box(bm, (W, D, 0.045), (0, 0, 0.0225), bevel=0.003, segs=1, mat_idx=1)
    # Cuerpo principal de acero inoxidable
    add_box(bm, (W, D, H - 0.045), (0, 0, 0.045 + (H - 0.045) * 0.5), bevel=0.005, segs=2, mat_idx=0)
    # Visera/panel táctil superior inclinado
    add_box(bm, (W - 0.02, 0.025, 0.14), (0, -D * 0.5 - 0.008, H - 0.085), bevel=0.003, segs=1, mat_idx=1)
    # Ranuras de ventilación laterales decorativas
    add_box(bm, (W - 0.08, 0.015, 0.025), (0, -D * 0.5 - 0.002, 0.065), mat_idx=2)

    body = finalize_bm("OvenRapidBody", bm, [mat_steel, mat_dark, mat_accent])
    lcd = add_uv_plane("LcdScreen", 0.28, 0.10, (0, -D * 0.5 - 0.022, H - 0.085), 'Y_NEG', mat_lcd)

    # Puerta abatible inferior con asa robusta
    door_pivot = bpy.data.objects.new("DoorPivot", None)
    door_pivot.location = (0, -D * 0.5, 0.095)
    bpy.context.collection.objects.link(door_pivot)

    bm_d = bmesh.new()
    dh = 0.26
    add_box(bm_d, (W - 0.03, 0.032, dh), (0, -0.016, dh * 0.5), bevel=0.004, segs=2, mat_idx=0)
    add_box(bm_d, (W - 0.09, 0.010, dh - 0.08), (0, -0.033, dh * 0.45), bevel=0.002, segs=1, mat_idx=1)
    # Asa superior gruesa de acero
    add_cyl(bm_d, 0.010, W - 0.08, (0, -0.056, dh - 0.025), segs=12, rot_axis='Y', rot_angle=math.pi * 0.5, mat_idx=0)
    for sx in (-1, 1):
        add_box(bm_d, (0.018, 0.034, 0.018), (sx * (W * 0.5 - 0.065), -0.038, dh - 0.025), mat_idx=1)
    door = finalize_bm("OvenRapidDoor", bm_d, [mat_steel, mat_dark])
    door.parent = door_pivot

    export_glb(os.path.join(OUT_DIR, "oven_rapid.glb"), [body, lcd, door_pivot, door])


def build_oven_toaster():
    """Horno tostador / freidora de aire (0.36 x 0.26 x 0.32 m) con resistencias emisivas para alerta Min 3."""
    reset_scene()
    mat_steel = make_mat("BrushedSteel", (0.80, 0.82, 0.84), roughness=0.28, metalness=0.90)
    mat_dark = make_mat("ToasterDark", (0.15, 0.15, 0.16), roughness=0.40, metalness=0.25)
    mat_interior = make_mat("ToasterInterior", (0.42, 0.36, 0.30), roughness=0.45, metalness=0.80)
    mat_glass = make_mat("ToasterGlass", (0.14, 0.16, 0.18), roughness=0.08, metalness=0.10, alpha=0.32)
    mat_coil = make_mat("HeatingElement", (0.35, 0.20, 0.15), roughness=0.40, metalness=0.60, emission=(1.0, 0.42, 0.17), emission_strength=0.4)
    mat_lcd = make_mat("LcdScreen", (0.08, 0.09, 0.07), roughness=0.18, metalness=0.0)

    W, D, H = 0.36, 0.32, 0.26
    ctrl_w = 0.085
    cav_w = W - ctrl_w - 0.02
    bm = bmesh.new()

    # Patas
    for sx in (-1, 1):
        for sy in (-1, 1):
            add_cyl(bm, 0.012, 0.014, (sx * (W * 0.5 - 0.03), sy * (D * 0.5 - 0.03), 0.007), segs=10, mat_idx=1)
    # Techo, fondo, izq, columna derecha controles
    add_box(bm, (W, D, 0.025), (0, 0, H - 0.0125), bevel=0.003, segs=2, mat_idx=0)
    add_box(bm, (W, D, 0.024), (0, 0, 0.014 + 0.012), bevel=0.002, segs=1, mat_idx=0)
    add_box(bm, (0.022, D, H - 0.04), (-W * 0.5 + 0.011, 0, H * 0.5), bevel=0.002, segs=1, mat_idx=0)
    add_box(bm, (ctrl_w, D, H - 0.04), (W * 0.5 - ctrl_w * 0.5, 0, H * 0.5), bevel=0.003, segs=1, mat_idx=0)
    add_box(bm, (cav_w, 0.03, H - 0.06), (-ctrl_w * 0.5 + 0.01, D * 0.5 - 0.015, H * 0.5), mat_idx=2)

    # Rejilla interior
    rx0 = -ctrl_w * 0.5 + 0.01
    for i in range(6):
        rx = rx0 - cav_w * 0.42 + (i / 5) * cav_w * 0.84
        add_box(bm, (0.004, D - 0.08, 0.004), (rx, 0.01, 0.095), mat_idx=0)

    # 3 perillas en panel derecho (estilo concepto-3.png)
    for kz in (0.065, 0.125, 0.185):
        add_cyl(bm, 0.016, 0.018, (W * 0.5 - ctrl_w * 0.5, -D * 0.5 - 0.009, kz), segs=16, rot_axis='X', rot_angle=math.pi * 0.5, mat_idx=0)

    body = finalize_bm("OvenToasterBody", bm, [mat_steel, mat_dark, mat_interior])

    # Resistencias superiores separadas para animar brillo incandescente Min 3!
    bm_c = bmesh.new()
    for cy in (-0.04, 0.04):
        add_cyl(bm_c, 0.0055, cav_w - 0.03, (-ctrl_w * 0.5 + 0.01, cy, H - 0.048), segs=10, rot_axis='Y', rot_angle=math.pi * 0.5, mat_idx=0)
    coils = finalize_bm("HeatingElement", bm_c, [mat_coil])

    lcd = add_uv_plane("LcdScreen", 0.068, 0.034, (W * 0.5 - ctrl_w * 0.5, -D * 0.5 - 0.002, H - 0.032), 'Y_NEG', mat_lcd)

    door_pivot = bpy.data.objects.new("DoorPivot", None)
    door_pivot.location = (-ctrl_w * 0.5 + 0.01, -D * 0.5, 0.036)
    bpy.context.collection.objects.link(door_pivot)

    bm_d = bmesh.new()
    dw = cav_w + 0.015
    dh = H - 0.065
    fw = 0.022
    add_box(bm_d, (dw, 0.016, fw), (0, -0.008, fw * 0.5), mat_idx=0)
    add_box(bm_d, (dw, 0.016, fw), (0, -0.008, dh - fw * 0.5), mat_idx=0)
    add_box(bm_d, (fw, 0.016, dh - 2 * fw), (-dw * 0.5 + fw * 0.5, -0.008, dh * 0.5), mat_idx=0)
    add_box(bm_d, (fw, 0.016, dh - 2 * fw), (dw * 0.5 - fw * 0.5, -0.008, dh * 0.5), mat_idx=0)
    add_cyl(bm_d, 0.006, dw * 0.78, (0, -0.032, dh - 0.012), segs=10, rot_axis='Y', rot_angle=math.pi * 0.5, mat_idx=0)
    door_frame = finalize_bm("OvenToasterDoorFrame", bm_d, [mat_steel])
    door_frame.parent = door_pivot

    bm_dg = bmesh.new()
    add_box(bm_dg, (dw - 2 * fw + 0.004, 0.004, dh - 2 * fw + 0.004), (0, -0.008, dh * 0.5), mat_idx=0)
    door_glass = finalize_bm("OvenToasterDoorGlass", bm_dg, [mat_glass])
    door_glass.parent = door_pivot

    export_glb(os.path.join(OUT_DIR, "oven_toaster.glb"), [body, coils, lcd, door_pivot, door_frame, door_glass])


def build_microwave_trap():
    """Microondas convencional prohibido (0.45 x 0.26 x 0.34 m) con sello rojo y repisa metálica (concepto-3.png)."""
    reset_scene()
    mat_white = make_mat("MicrowaveWhite", (0.93, 0.92, 0.90), roughness=0.35, metalness=0.05)
    mat_dark = make_mat("MicrowaveGlass", (0.09, 0.09, 0.11), roughness=0.14, metalness=0.10)
    mat_steel = make_mat("ShelfSteel", (0.74, 0.76, 0.78), roughness=0.34, metalness=0.88)
    mat_badge = make_mat("ForbiddenBadge", (0.85, 0.22, 0.23), roughness=0.35)

    W, D, H = 0.45, 0.34, 0.26
    bm = bmesh.new()
    # Repisa metálica inferior + 2 escuadras de pared
    add_box(bm, (W + 0.08, D + 0.04, 0.016), (0, 0.01, 0.008), bevel=0.002, segs=1, mat_idx=2)
    for sx in (-1, 1):
        add_box(bm, (0.016, D * 0.75, 0.016), (sx * (W * 0.42), 0.04, -0.008), mat_idx=2)
        add_box(bm, (0.016, 0.018, 0.14), (sx * (W * 0.42), D * 0.5 + 0.015, -0.07), mat_idx=2)

    # Chasis microondas blanco encima de repisa
    z0 = 0.018
    add_box(bm, (W, D, H), (0, 0, z0 + H * 0.5), bevel=0.005, segs=2, mat_idx=0)
    # Puerta oscura izquierda
    add_box(bm, (W * 0.68, 0.014, H - 0.03), (-W * 0.12, -D * 0.5 - 0.006, z0 + H * 0.5), bevel=0.002, segs=1, mat_idx=1)
    # Perilla y panel botones derecha
    add_cyl(bm, 0.018, 0.016, (W * 0.36, -D * 0.5 - 0.008, z0 + 0.065), segs=16, rot_axis='X', rot_angle=math.pi * 0.5, mat_idx=0)
    add_box(bm, (0.075, 0.008, 0.095), (W * 0.36, -D * 0.5 - 0.003, z0 + 0.175), mat_idx=2)

    body = finalize_bm("MicrowaveTrapBody", bm, [mat_white, mat_dark, mat_steel])
    # Plano sello prohibición ⊘ en puerta (UV 0..1 para CanvasTexture con icono ⊘ + "PROHIBIDO")
    badge = add_uv_plane("ForbiddenBadge", 0.25, 0.18, (-W * 0.12, -D * 0.5 - 0.015, z0 + H * 0.5), 'Y_NEG', mat_badge)

    export_glb(os.path.join(OUT_DIR, "microwave_trap.glb"), [body, badge])


def build_cold_unit():
    """Módulo bajo encimera con Refrigeración (0-4°C) y Congelación (-18°C) con displays LCD."""
    reset_scene()
    mat_steel = make_mat("BrushedSteel", (0.76, 0.79, 0.82), roughness=0.30, metalness=0.90)
    mat_dark = make_mat("ColdTrimDark", (0.14, 0.15, 0.17), roughness=0.40, metalness=0.25)
    mat_lcd = make_mat("LcdScreen", (0.04, 0.12, 0.16), roughness=0.18, metalness=0.0)

    W, D, H = 0.72, 0.58, 0.84
    bm = bmesh.new()
    # Carcasa principal bajo encimera
    add_box(bm, (W, D, H), (0, 0, H * 0.5), bevel=0.003, segs=1, mat_idx=0)
    # Zócalo inferior oscuro con rejilla ventilación
    add_box(bm, (W - 0.01, D - 0.02, 0.12), (0, 0.01, 0.06), mat_idx=1)
    # Marco display superior oscuro
    add_box(bm, (W - 0.04, 0.014, 0.062), (0, -D * 0.5 - 0.005, H - 0.055), bevel=0.002, segs=1, mat_idx=1)
    body = finalize_bm("ColdUnitBody", bm, [mat_steel, mat_dark])

    # 2 LCDs (izq: 2°C refrigeración 0-4°C, der: -18°C congelación)
    lcd_fridge = add_uv_plane("LcdFridge", 0.26, 0.045, (-W * 0.24, -D * 0.5 - 0.013, H - 0.055), 'Y_NEG', mat_lcd)
    lcd_freezer = add_uv_plane("LcdFreezer", 0.26, 0.045, (W * 0.24, -D * 0.5 - 0.013, H - 0.055), 'Y_NEG', mat_lcd)

    # Puerta/cajón izquierdo (Refrigeración 0-4°C)
    bm_df = bmesh.new()
    dw = W * 0.46
    dh = H - 0.24
    add_box(bm_df, (dw, 0.028, dh), (0, 0, 0), bevel=0.004, segs=2, mat_idx=0)
    add_cyl(bm_df, 0.008, dw * 0.65, (0, -0.028, dh * 0.38), segs=12, rot_axis='Y', rot_angle=math.pi * 0.5, mat_idx=0)
    drawer_fridge = finalize_bm("DrawerFridge", bm_df, [mat_steel])
    drawer_fridge.location = (-W * 0.25, -D * 0.5 - 0.014, 0.14 + dh * 0.5)

    # Puerta/cajón derecho (Congelación -18°C)
    bm_dz = bmesh.new()
    add_box(bm_dz, (dw, 0.028, dh), (0, 0, 0), bevel=0.004, segs=2, mat_idx=0)
    add_cyl(bm_dz, 0.008, dw * 0.65, (0, -0.028, dh * 0.38), segs=12, rot_axis='Y', rot_angle=math.pi * 0.5, mat_idx=0)
    drawer_freezer = finalize_bm("DrawerFreezer", bm_dz, [mat_steel])
    drawer_freezer.location = (W * 0.25, -D * 0.5 - 0.014, 0.14 + dh * 0.5)

    export_glb(os.path.join(OUT_DIR, "cold_unit.glb"), [body, lcd_fridge, lcd_freezer, drawer_fridge, drawer_freezer])


if __name__ == "__main__":
    build_display_case()
    build_oven_convection()
    build_oven_rapid()
    build_oven_toaster()
    build_microwave_trap()
    build_cold_unit()
