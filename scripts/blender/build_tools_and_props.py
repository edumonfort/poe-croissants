import bpy
import bmesh
import math
import os
from mathutils import Vector, Matrix

OUT_DIR = "/home/emonfort/.openmausbot/task-workspaces/1c54a0a6-04c6-42c1-bc79-e6e195646101/47b4f093-0869-41e6-8365-8a30227a318a/poe-croissants/game/public/assets/models/blender"
os.makedirs(OUT_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, color, roughness=0.4, metalness=0.0, alpha=1.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metalness
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
    return mat


def add_box(bm, size, center=(0, 0, 0), bevel=0.0, segs=1, mat_idx=0, rot=None):
    sx, sy, sz = size
    ret = bmesh.ops.create_cube(bm, size=1.0)
    verts = ret['verts']
    rm = rot if rot is not None else Matrix.Identity(4)
    for v in verts:
        p = Vector((v.co.x * sx, v.co.y * sy, v.co.z * sz))
        v.co = (rm @ p) + Vector(center)
    edges = list({e for v in verts for e in v.link_edges})
    for f in {f for v in verts for f in v.link_faces}:
        f.material_index = mat_idx
    if bevel > 0.0:
        res = bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=segs, affect='EDGES', clamp_overlap=True)
        for f in res.get('faces', []):
            f.material_index = mat_idx
            f.smooth = True
    return verts


def add_cyl(bm, r1, r2, depth, center=(0, 0, 0), segs=16, rot=None, mat_idx=0):
    ret = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    verts = ret['verts']
    rm = rot if rot is not None else Matrix.Identity(4)
    for v in verts:
        v.co = (rm @ v.co) + Vector(center)
    for f in {f for v in verts for f in v.link_faces}:
        f.material_index = mat_idx
        f.smooth = True
    return verts


def box_uv(bm, scale=2.5):
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for l in f.loops:
            c = l.vert.co
            if az >= ax and az >= ay:
                l[uv].uv = (c.x * scale, c.y * scale)
            elif ax >= ay:
                l[uv].uv = (c.y * scale, c.z * scale)
            else:
                l[uv].uv = (c.x * scale, c.z * scale)


def finalize_bm(name, bm, mats):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    box_uv(bm)
    m = bpy.data.meshes.new(name)
    bm.to_mesh(m); bm.free()
    for mat in mats:
        m.materials.append(mat)
    o = bpy.data.objects.new(name, m)
    bpy.context.collection.objects.link(o)
    return o


def export_glb(filepath, objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        use_selection=True,
        export_format='GLB',
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
    )
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objects if o.type == 'MESH')
    print(f"Exported {os.path.basename(filepath)} ({os.path.getsize(filepath)//1024} KB, {tris} tris)")


def build_baking_tray():
    """Charola media plancha (0.40 x 0.02 x 0.30 m) con hoja de papel encerado/silpat UV 0..1."""
    reset_scene()
    mat_alu = make_mat("AluminumTray", (0.80, 0.82, 0.84), roughness=0.34, metalness=0.88)
    mat_paper = make_mat("ParchmentPaper", (0.95, 0.90, 0.81), roughness=0.65, metalness=0.0)

    W, D, H = 0.40, 0.30, 0.020
    rim = 0.012
    bm = bmesh.new()
    # Fondo de bandeja
    add_box(bm, (W - rim, D - rim, 0.004), (0, 0, 0.002), bevel=0.001, segs=1, mat_idx=0)
    # 4 bordes ligeramente elevados con bisel redondeado
    add_box(bm, (W, rim, H), (0, -D * 0.5 + rim * 0.5, H * 0.5), bevel=0.003, segs=2, mat_idx=0)
    add_box(bm, (W, rim, H), (0, D * 0.5 - rim * 0.5, H * 0.5), bevel=0.003, segs=2, mat_idx=0)
    add_box(bm, (rim, D - 2 * rim, H), (-W * 0.5 + rim * 0.5, 0, H * 0.5), bevel=0.003, segs=2, mat_idx=0)
    add_box(bm, (rim, D - 2 * rim, H), (W * 0.5 - rim * 0.5, 0, H * 0.5), bevel=0.003, segs=2, mat_idx=0)
    tray = finalize_bm("BakingTrayMetal", bm, [mat_alu])

    # Hoja de papel encerado/silpat con UV exacto 0..1 mirando hacia +Z (arriba)
    bm_p = bmesh.new()
    pw, pd = W - 0.036, D - 0.036
    v0 = bm_p.verts.new((-pw * 0.5, -pd * 0.5, 0.0055))
    v1 = bm_p.verts.new((pw * 0.5, -pd * 0.5, 0.0055))
    v2 = bm_p.verts.new((pw * 0.5, pd * 0.5, 0.0055))
    v3 = bm_p.verts.new((-pw * 0.5, pd * 0.5, 0.0055))
    f = bm_p.faces.new((v0, v1, v2, v3))
    uv = bm_p.loops.layers.uv.new("UVMap")
    for l, uvc in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        l[uv].uv = uvc
    m_p = bpy.data.meshes.new("ParchmentSheet")
    bm_p.to_mesh(m_p); bm_p.free()
    m_p.materials.append(mat_paper)
    paper = bpy.data.objects.new("ParchmentSheet", m_p)
    bpy.context.collection.objects.link(paper)

    export_glb(os.path.join(OUT_DIR, "baking_tray.glb"), [tray, paper])


def build_cooling_rack():
    """Rejilla metálica de reposo (0.35 x 0.025 x 0.25 m) con varillas finas y patas curvadas (concepto-1.png)."""
    reset_scene()
    mat_wire = make_mat("ChromeWire", (0.82, 0.84, 0.86), roughness=0.24, metalness=0.94)
    W, D, H = 0.35, 0.25, 0.025
    r_frame = 0.0024
    r_wire = 0.0014
    bm = bmesh.new()

    # Marco exterior
    add_cyl(bm, r_frame, r_frame, W, (0, -D * 0.5, H), segs=8, rot=Matrix.Rotation(math.pi * 0.5, 4, 'Y'))
    add_cyl(bm, r_frame, r_frame, W, (0, D * 0.5, H), segs=8, rot=Matrix.Rotation(math.pi * 0.5, 4, 'Y'))
    add_cyl(bm, r_frame, r_frame, D, (-W * 0.5, 0, H), segs=8, rot=Matrix.Rotation(math.pi * 0.5, 4, 'X'))
    add_cyl(bm, r_frame, r_frame, D, (W * 0.5, 0, H), segs=8, rot=Matrix.Rotation(math.pi * 0.5, 4, 'X'))

    # 11 varillas longitudinales + 13 transversales (cuadrícula elegante)
    for i in range(1, 11):
        y = -D * 0.5 + (i / 11.0) * D
        add_cyl(bm, r_wire, r_wire, W, (0, y, H), segs=6, rot=Matrix.Rotation(math.pi * 0.5, 4, 'Y'))
    for j in range(1, 13):
        x = -W * 0.5 + (j / 13.0) * W
        add_cyl(bm, r_wire, r_wire, D, (x, 0, H - 0.0015), segs=6, rot=Matrix.Rotation(math.pi * 0.5, 4, 'X'))

    # 4 patas de apoyo hasta Z=0
    for sx in (-1, 1):
        for sy in (-1, 1):
            px, py = sx * (W * 0.5 - 0.03), sy * (D * 0.5 - 0.02)
            add_cyl(bm, r_frame, r_frame, H, (px, py, H * 0.5), segs=6)
        # Barra de apoyo inferior conectando patas frontales/traseras
        add_cyl(bm, r_frame, r_frame, D - 0.04, (sx * (W * 0.5 - 0.03), 0, r_frame), segs=6, rot=Matrix.Rotation(math.pi * 0.5, 4, 'X'))

    rack = finalize_bm("CoolingRack", bm, [mat_wire])
    export_glb(os.path.join(OUT_DIR, "cooling_rack.glb"), [rack])


def build_tongs_and_stand():
    """Pinzas de acero inoxidable (0.24 m) + soporte metálico + caja de guantes desechables."""
    reset_scene()
    mat_steel = make_mat("TongsSteel", (0.82, 0.84, 0.86), roughness=0.26, metalness=0.92)
    mat_box = make_mat("GlovesBox", (0.88, 0.94, 0.98), roughness=0.55)
    mat_glove = make_mat("GloveNitrile", (0.55, 0.76, 0.92), roughness=0.48)

    # Pinzas (pivote en base Y=0)
    bm_t = bmesh.new()
    L = 0.24
    # 2 brazos en V con palas festoneadas al frente
    for s in (-1, 1):
        rot = Matrix.Rotation(s * 0.11, 4, 'Z')
        add_box(bm_t, (0.012, L * 0.78, 0.004), (s * 0.014, 0.0, 0.016), bevel=0.001, segs=1, mat_idx=0, rot=rot)
        # Pala agarre en punta (-Y)
        add_box(bm_t, (0.022, 0.044, 0.005), (s * 0.022, -L * 0.43, 0.016), bevel=0.002, segs=1, mat_idx=0, rot=rot)
    # Bisagra trasera (+Y)
    add_cyl(bm_t, 0.009, 0.009, 0.014, (0, L * 0.39, 0.016), segs=12, mat_idx=0)
    tongs = finalize_bm("SteelTongs", bm_t, [mat_steel])

    # Soporte metálico bajo las pinzas (como concepto-1.png)
    bm_s = bmesh.new()
    add_box(bm_s, (0.075, 0.042, 0.004), (0, -0.02, 0.002), bevel=0.001, segs=1, mat_idx=0)
    add_box(bm_s, (0.012, 0.042, 0.018), (-0.032, -0.02, 0.010), bevel=0.002, segs=1, mat_idx=0)
    add_box(bm_s, (0.012, 0.042, 0.018), (0.032, -0.02, 0.010), bevel=0.002, segs=1, mat_idx=0)
    stand = finalize_bm("TongsStand", bm_s, [mat_steel])

    # Caja de guantes desechables de grado alimenticio
    bm_g = bmesh.new()
    add_box(bm_g, (0.19, 0.10, 0.065), (0, 0, 0.0325), bevel=0.003, segs=1, mat_idx=0)
    # Guante asomando por ranura superior
    add_box(bm_g, (0.07, 0.032, 0.028), (0, 0, 0.074), bevel=0.006, segs=2, mat_idx=1)
    gloves = finalize_bm("GlovesDispenser", bm_g, [mat_box, mat_glove])
    gloves.location = (0.14, 0.04, 0.0)

    export_glb(os.path.join(OUT_DIR, "tongs_and_stand.glb"), [tongs, stand, gloves])


def build_serrated_knife():
    """Cuchillo de sierra (0.34 m total, hoja 0.22 m con dientes reales + mango roble + soporte, concepto-2.png)."""
    reset_scene()
    mat_blade = make_mat("KnifeSteel", (0.86, 0.88, 0.90), roughness=0.22, metalness=0.95)
    mat_wood = make_mat("KnifeWood", (0.58, 0.36, 0.20), roughness=0.52)
    mat_rivet = make_mat("BrassRivet", (0.85, 0.72, 0.42), roughness=0.28, metalness=0.90)

    bm = bmesh.new()
    # Mango de madera (0.12 m)
    add_box(bm, (0.024, 0.12, 0.018), (0, 0.11, 0.012), bevel=0.004, segs=2, mat_idx=1)
    # 3 remaches en el mango
    for ry in (0.075, 0.11, 0.145):
        add_cyl(bm, 0.003, 0.003, 0.020, (0, ry, 0.012), segs=8, mat_idx=2)
    # Hoja principal (0.22 m)
    add_box(bm, (0.024, 0.215, 0.0025), (0, -0.055, 0.012), bevel=0.0005, segs=1, mat_idx=0)
    # Dientes de sierra visibles en el filo derecho (+X)
    for i in range(18):
        dy = -0.155 + i * 0.011
        add_box(bm, (0.005, 0.006, 0.0022), (0.013, dy, 0.012), rot=Matrix.Rotation(0.65, 4, 'Z'), mat_idx=0)
    # Soporte de madera bajo la hoja (como concepto-2.png)
    add_box(bm, (0.055, 0.022, 0.014), (0, -0.02, 0.007), bevel=0.002, segs=1, mat_idx=1)

    knife = finalize_bm("SerratedKnife", bm, [mat_blade, mat_wood, mat_rivet])
    export_glb(os.path.join(OUT_DIR, "serrated_knife.glb"), [knife])


def build_spray_bottle():
    """Atomizador de agua purificada (0.18 m alto x Ø 0.06 m) fiel a concepto-1.png."""
    reset_scene()
    mat_pet = make_mat("ClearBottle", (0.92, 0.96, 0.98), roughness=0.10, metalness=0.02, alpha=0.35)
    mat_water = make_mat("PurifiedWater", (0.82, 0.92, 0.97), roughness=0.08, metalness=0.0, alpha=0.55)
    mat_white = make_mat("WhitePlastic", (0.96, 0.96, 0.95), roughness=0.38)

    bm = bmesh.new()
    # Cuerpo cilíndrico + hombro cónico + cuello
    add_cyl(bm, 0.029, 0.029, 0.095, (0, 0, 0.0475), segs=20, mat_idx=0)
    add_cyl(bm, 0.029, 0.013, 0.026, (0, 0, 0.108), segs=20, mat_idx=0)
    # Agua purificada interior (~68% lleno)
    add_cyl(bm, 0.026, 0.026, 0.072, (0, 0, 0.038), segs=16, mat_idx=1)
    # Tubo sifón interior
    add_cyl(bm, 0.0022, 0.0022, 0.115, (0, 0, 0.062), segs=8, mat_idx=2)
    # Collar blanco + cabezal pulverizador + gatillo
    add_cyl(bm, 0.015, 0.015, 0.016, (0, 0, 0.128), segs=16, mat_idx=2)
    add_cyl(bm, 0.010, 0.010, 0.018, (0, 0, 0.145), segs=12, mat_idx=2)
    add_box(bm, (0.022, 0.056, 0.024), (0, -0.012, 0.165), bevel=0.004, segs=2, mat_idx=2)
    # Boquilla + gatillo inclinado
    add_cyl(bm, 0.006, 0.005, 0.014, (0, -0.044, 0.166), segs=10, rot=Matrix.Rotation(math.pi * 0.5, 4, 'X'), mat_idx=2)
    add_box(bm, (0.008, 0.012, 0.036), (0, -0.028, 0.142), bevel=0.002, segs=1, rot=Matrix.Rotation(0.32, 4, 'X'), mat_idx=2)

    bottle = finalize_bm("SprayBottle", bm, [mat_pet, mat_water, mat_white])
    export_glb(os.path.join(OUT_DIR, "spray_bottle.glb"), [bottle])


def build_probe_thermometer():
    """Termómetro digital con sonda (0.16 m cuerpo + 0.10 m aguja = 0.26 m) fiel a concepto-2.png."""
    reset_scene()
    mat_body = make_mat("ProbeDarkBody", (0.14, 0.15, 0.16), roughness=0.38, metalness=0.15)
    mat_steel = make_mat("ProbeNeedle", (0.86, 0.88, 0.90), roughness=0.18, metalness=0.96)
    mat_lcd = make_mat("LcdProbe", (0.62, 0.86, 0.56), roughness=0.16, metalness=0.0)

    bm = bmesh.new()
    # Cuerpo ergonómico (centrado sobre punta de sonda en origen para insertar fácilmente)
    # Punta de la aguja en Z=0 -> aguja sube de 0..0.10m -> cuerpo de 0.10..0.26m!
    add_cyl(bm, 0.0005, 0.0022, 0.105, (0, 0, 0.0525), segs=10, mat_idx=1)
    # Cuello cónico de unión
    add_cyl(bm, 0.007, 0.016, 0.024, (0, 0, 0.114), segs=14, mat_idx=0)
    # Cuerpo principal
    add_box(bm, (0.040, 0.018, 0.135), (0, 0, 0.192), bevel=0.005, segs=2, mat_idx=0)
    body = finalize_bm("ProbeThermometerBody", bm, [mat_body, mat_steel])

    # Plano LCD UV 0..1 en cara frontal (-Y)
    bm_l = bmesh.new()
    w, h = 0.028, 0.072
    y = -0.0098
    cz = 0.198
    v0 = bm_l.verts.new((-w * 0.5, y, cz - h * 0.5))
    v1 = bm_l.verts.new((w * 0.5, y, cz - h * 0.5))
    v2 = bm_l.verts.new((w * 0.5, y, cz + h * 0.5))
    v3 = bm_l.verts.new((-w * 0.5, y, cz + h * 0.5))
    f = bm_l.faces.new((v0, v1, v2, v3))
    uv = bm_l.loops.layers.uv.new("UVMap")
    for l, uvc in zip(f.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        l[uv].uv = uvc
    m_l = bpy.data.meshes.new("LcdProbe")
    bm_l.to_mesh(m_l); bm_l.free()
    m_l.materials.append(mat_lcd)
    lcd = bpy.data.objects.new("LcdProbe", m_l)
    bpy.context.collection.objects.link(lcd)

    export_glb(os.path.join(OUT_DIR, "probe_thermometer.glb"), [body, lcd])


def build_hygiene_and_waste():
    """Estación lavado clínico NOM-251, casillero joyas, bols rellenos fríos, cubo merma y paño lino."""
    reset_scene()
    mat_steel = make_mat("BrushedSteel", (0.78, 0.80, 0.82), roughness=0.28, metalness=0.90)
    mat_chrome = make_mat("ChromeFaucet", (0.88, 0.90, 0.92), roughness=0.14, metalness=0.96)
    mat_soap = make_mat("SoapGreen", (0.35, 0.72, 0.56), roughness=0.22, alpha=0.75)
    mat_oak = make_mat("OakWood", (0.76, 0.55, 0.34), roughness=0.55)
    mat_red = make_mat("WasteRedAccent", (0.82, 0.24, 0.24), roughness=0.45)
    mat_linen = make_mat("LinenCloth", (0.91, 0.87, 0.79), roughness=0.88)
    mat_ham = make_mat("BowlHam", (0.87, 0.53, 0.55), roughness=0.50)
    mat_cheese = make_mat("BowlCheese", (0.97, 0.85, 0.45), roughness=0.44)
    mat_salad = make_mat("BowlSalad", (0.38, 0.64, 0.25), roughness=0.58)
    mat_gold = make_mat("JewelryGold", (0.92, 0.76, 0.34), roughness=0.20, metalness=0.95)
    mat_white = make_mat("MaskWhite", (0.94, 0.96, 0.98), roughness=0.68)

    objs = []

    # 1. Estación lavado clínico (tarja + grifo cuello cisne + dispensador jabón antibacteriano)
    bm = bmesh.new()
    # Borde tarja empotrada (0.28 x 0.26 m)
    add_box(bm, (0.28, 0.26, 0.012), (0, 0, 0.006), bevel=0.003, segs=1, mat_idx=0)
    # Grifo cuello cisne
    add_cyl(bm, 0.015, 0.018, 0.025, (0, 0.10, 0.022), segs=12, mat_idx=1)
    add_cyl(bm, 0.008, 0.008, 0.16, (0, 0.10, 0.105), segs=10, mat_idx=1)
    add_cyl(bm, 0.008, 0.008, 0.09, (0, 0.055, 0.185), segs=10, rot=Matrix.Rotation(math.pi * 0.5, 4, 'X'), mat_idx=1)
    add_cyl(bm, 0.008, 0.009, 0.035, (0, 0.012, 0.168), segs=10, mat_idx=1)
    # Palanca lateral
    add_cyl(bm, 0.005, 0.005, 0.055, (0.035, 0.10, 0.045), segs=8, rot=Matrix.Rotation(math.pi * 0.5, 4, 'Y'), mat_idx=1)
    # Dispensador jabón antibacteriano al lado
    add_cyl(bm, 0.028, 0.028, 0.095, (-0.11, 0.09, 0.055), segs=14, mat_idx=2)
    add_cyl(bm, 0.008, 0.008, 0.030, (-0.11, 0.09, 0.115), segs=10, mat_idx=1)
    add_box(bm, (0.012, 0.036, 0.010), (-0.11, 0.075, 0.128), mat_idx=1)
    objs.append(finalize_bm("WashStation", bm, [mat_steel, mat_chrome, mat_soap]))

    # 2. Casillero de higiene NOM-251 (pequeña caja pared con reloj/anillo/pulsera y cofia/cubrebocas)
    bm = bmesh.new()
    add_box(bm, (0.22, 0.12, 0.26), (0, 0, 0.13), bevel=0.004, segs=1, mat_idx=0)
    # Reloj/anillo/pulsera dorados como detalle visible en repisa
    add_cyl(bm, 0.018, 0.018, 0.008, (-0.04, -0.055, 0.08), segs=14, rot=Matrix.Rotation(math.pi * 0.5, 4, 'X'), mat_idx=1)
    add_cyl(bm, 0.011, 0.011, 0.006, (0.03, -0.055, 0.08), segs=12, mat_idx=1)
    # Cofia y cubrebocas blancos encima
    add_box(bm, (0.09, 0.05, 0.025), (0, -0.02, 0.272), bevel=0.006, segs=1, mat_idx=2)
    o_lock = finalize_bm("HygieneLocker", bm, [mat_oak, mat_gold, mat_white])
    o_lock.location = (-0.35, 0, 0)
    objs.append(o_lock)

    # 3. Insertos fríos (3 bols acero inox con jamón, queso y ensalada como concepto-3.png!)
    for idx, (bname, bmat) in enumerate((("ColdBowlHam", mat_ham), ("ColdBowlCheese", mat_cheese), ("ColdBowlSalad", mat_salad))):
        bm = bmesh.new()
        add_cyl(bm, 0.036, 0.046, 0.045, (0, 0, 0.0225), segs=18, mat_idx=0)
        # Contenido sobresaliendo sutilmente
        add_cyl(bm, 0.040, 0.035, 0.018, (0, 0, 0.044), segs=14, mat_idx=1)
        ob = finalize_bm(bname, bm, [mat_steel, bmat])
        ob.location = (0.35 + idx * 0.11, 0, 0)
        objs.append(ob)

    # 4. Cubo de Merma Operativa (cilindro metálico con aro superior rojo coral)
    bm = bmesh.new()
    add_cyl(bm, 0.115, 0.135, 0.34, (0, 0, 0.17), segs=20, mat_idx=0)
    add_cyl(bm, 0.142, 0.142, 0.032, (0, 0, 0.345), segs=20, mat_idx=1)
    o_waste = finalize_bm("WasteBin", bm, [mat_steel, mat_red])
    o_waste.location = (0.80, 0, 0)
    objs.append(o_waste)

    # 5. Paño de lino doblado (para plato de servicio como concepto-1.png)
    bm = bmesh.new()
    add_box(bm, (0.14, 0.11, 0.012), (0, 0, 0.006), bevel=0.004, segs=2, mat_idx=0)
    add_box(bm, (0.13, 0.095, 0.008), (0.004, 0.003, 0.015), bevel=0.003, segs=2, mat_idx=0)
    o_cloth = finalize_bm("LinenNapkin", bm, [mat_linen])
    o_cloth.location = (1.10, 0, 0)
    objs.append(o_cloth)

    export_glb(os.path.join(OUT_DIR, "hygiene_and_waste.glb"), objs)


def build_cafe_counter_arch():
    """Encimera de roble miel (2.40 x 0.90 x 0.70 m) con gabinetes frontales + ventana de roble 4 paneles fiel a concepto-1.png."""
    reset_scene()
    mat_oak = make_mat("OakWood", (0.78, 0.58, 0.36), roughness=0.52)
    mat_oak_dark = make_mat("OakTrim", (0.64, 0.44, 0.24), roughness=0.58)
    mat_quartz = make_mat("CreamQuartz", (0.95, 0.93, 0.88), roughness=0.30)
    mat_tile = make_mat("VanillaTile", (0.98, 0.95, 0.90), roughness=0.28)
    mat_plaster = make_mat("WarmPlaster", (0.96, 0.93, 0.87), roughness=0.78)
    mat_glass = make_mat("WindowGlass", (0.94, 0.97, 0.99), roughness=0.05, alpha=0.14)
    mat_steel = make_mat("CabinetHandle", (0.76, 0.78, 0.80), roughness=0.30, metalness=0.88)

    # 1. Encimera principal ampliada a la derecha (X: -1.40 .. +1.90, Y_top = 0.90 m) para 3 hornos sin solape
    W, D, H = 3.30, 0.72, 0.90
    cx_shift = 0.25
    top_t = 0.042
    bm = bmesh.new()
    # Tablero superior grueso de roble miel (0.858 .. 0.900)
    add_box(bm, (W, D, top_t), (cx_shift, 0, H - top_t * 0.5), bevel=0.004, segs=2, mat_idx=0)
    # Cuerpo inferior de gabinetes
    add_box(bm, (W - 0.04, D - 0.04, H - top_t), (cx_shift, 0.02, (H - top_t) * 0.5), mat_idx=1)

    # Puertas de gabinetes con molduras tipo shaker en el frente (-Y) igual que concepto-1.png!
    for cx in (-0.18, 0.36, 0.90, 1.44):
        pw, ph = 0.50, 0.74
        cy = -D * 0.5 + 0.015
        cz = 0.44
        # Marco puerta
        add_box(bm, (pw, 0.022, ph), (cx, cy, cz), bevel=0.002, segs=1, mat_idx=0)
        # Panel central ligeramente remetido
        add_box(bm, (pw - 0.09, 0.012, ph - 0.09), (cx, cy - 0.008, cz), mat_idx=1)
        # Tirador metálico
        add_cyl(bm, 0.005, 0.005, 0.11, (cx, cy - 0.024, cz + 0.28), segs=8, rot=Matrix.Rotation(math.pi * 0.5, 4, 'Y'), mat_idx=2)

    counter = finalize_bm("CafeCounter", bm, [mat_oak, mat_oak_dark, mat_steel])

    # 2. Pared trasera con hueco real para la ventana central (X: -0.46..+0.46, Z: 1.18..2.22)
    bm_w = bmesh.new()
    wy = D * 0.5 + 0.04  # pared justo detrás de la encimera (Z=-0.40 en Three.js)
    # Franja inferior de salpicadero de azulejos vainilla (Z: 0.90 .. 1.62) alrededor de la ventana
    # Bajo ventana (Z: 0.90..1.18)
    add_box(bm_w, (4.2, 0.08, 0.28), (0, wy, 1.04), mat_idx=0)
    # Izquierda de ventana (X: -2.1..-0.46, Z: 1.18..1.65)
    add_box(bm_w, (1.64, 0.08, 0.47), (-1.28, wy, 1.415), mat_idx=0)
    # Derecha de ventana (X: +0.46..+2.1, Z: 1.18..1.65)
    add_box(bm_w, (1.64, 0.08, 0.47), (1.28, wy, 1.415), mat_idx=0)
    # Parte superior de yeso crema cálido (Z: 1.65..2.80) izq, der y dintel
    add_box(bm_w, (1.64, 0.08, 1.15), (-1.28, wy, 2.225), mat_idx=1)
    add_box(bm_w, (1.64, 0.08, 1.15), (1.28, wy, 2.225), mat_idx=1)
    add_box(bm_w, (0.94, 0.08, 0.58), (0, wy, 2.51), mat_idx=1)
    wall = finalize_bm("BackWall", bm_w, [mat_tile, mat_plaster])

    # 3. Ventana europea de roble miel de 4 paneles + alféizar profundo (fiel a concepto-1.png!)
    bm_win = bmesh.new()
    win_w, win_h = 0.94, 1.06
    win_z0 = 1.18
    # Alféizar de roble sobresaliendo hacia la encimera (para maceta romero + 3 frascos!)
    add_box(bm_win, (win_w + 0.14, 0.24, 0.036), (0, wy - 0.05, win_z0 - 0.018), bevel=0.004, segs=2, mat_idx=0)
    # Jamba izquierda, derecha y cabezal profundos
    add_box(bm_win, (0.055, 0.16, win_h), (-win_w * 0.5 + 0.025, wy + 0.02, win_z0 + win_h * 0.5), bevel=0.003, segs=1, mat_idx=0)
    add_box(bm_win, (0.055, 0.16, win_h), (win_w * 0.5 - 0.025, wy + 0.02, win_z0 + win_h * 0.5), bevel=0.003, segs=1, mat_idx=0)
    add_box(bm_win, (win_w, 0.16, 0.055), (0, wy + 0.02, win_z0 + win_h - 0.025), bevel=0.003, segs=1, mat_idx=0)
    # Montante central vertical + travesaño horizontal (4 paneles de cristal)
    add_box(bm_win, (0.048, 0.075, win_h - 0.06), (0, wy + 0.04, win_z0 + win_h * 0.5), bevel=0.002, segs=1, mat_idx=0)
    add_box(bm_win, (win_w - 0.08, 0.032, 0.032), (0, wy + 0.04, win_z0 + win_h * 0.52), bevel=0.002, segs=1, mat_idx=0)
    # Pequeña manilla de latón en el centro de la ventana
    add_cyl(bm_win, 0.006, 0.006, 0.055, (0.014, wy - 0.005, win_z0 + win_h * 0.44), segs=8, mat_idx=1)
    window_frame = finalize_bm("OakWindowFrame", bm_win, [mat_oak, mat_steel])

    # Cristales ventana
    bm_wg = bmesh.new()
    add_box(bm_wg, (win_w - 0.08, 0.006, win_h - 0.08), (0, wy + 0.05, win_z0 + win_h * 0.5), mat_idx=0)
    window_glass = finalize_bm("OakWindowGlass", bm_wg, [mat_glass])

    # 4. Tabla de corte de roble sobre la encimera (zona centro-izquierda)
    bm_cb = bmesh.new()
    add_box(bm_cb, (0.30, 0.22, 0.018), (0, 0, 0.009), bevel=0.003, segs=2, mat_idx=0)
    cutting_board = finalize_bm("CuttingBoard", bm_cb, [mat_oak])
    cutting_board.location = (-0.50, -0.10, 0.90)

    export_glb(os.path.join(OUT_DIR, "cafe_counter_arch.glb"), [counter, wall, window_frame, window_glass, cutting_board])


if __name__ == "__main__":
    build_baking_tray()
    build_cooling_rack()
    build_tongs_and_stand()
    build_serrated_knife()
    build_spray_bottle()
    build_probe_thermometer()
    build_hygiene_and_waste()
    build_cafe_counter_arch()
