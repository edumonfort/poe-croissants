import bpy
import bmesh
import math
import os
from mathutils import Vector, Matrix

OUT_DIR = "/home/emonfort/.openmausbot/task-workspaces/1c54a0a6-04c6-42c1-bc79-e6e195646101/47b4f093-0869-41e6-8365-8a30227a318a/poe-croissants/game/public/assets/models/blender"
os.makedirs(OUT_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_pbr_mat(name, color, roughness=0.45, metalness=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metalness
    return mat


def create_croissant_mesh(name, u_segs=42, v_segs=18, split_mode="whole"):
    """
    Construye un croissant laminado realista con 7 pliegues superpuestos en curva
    de media luna (0.15m largo x 0.07m ancho x 0.055m alto).
    split_mode: 'whole' | 'top' | 'bottom'
    Atributo de color de vértice 'Color':
      R = burnMask (puntas y base -> se queman primero)
      G = creaseFactor (0 en surcos oscuros entre láminas, 1 en crestas doradas)
      B = topGlaze (parte superior brillante donde incide luz y atomizado)
    """
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()

    length = 0.15
    half_len = length * 0.5
    max_rx = 0.035   # semi-ancho Z (total ~0.07m)
    max_ry = 0.0275  # semi-alto Y (total ~0.055m)
    curve_depth = 0.024  # curvatura media luna en Z

    # Posición longitudinal t in [-1, 1]
    # 7 bandas/pliegues (centro + 3 pares laterales) con efecto escalonado tipo hojaldre
    rings = []
    for iu in range(u_segs + 1):
        u_frac = iu / u_segs
        t = u_frac * 2.0 - 1.0  # -1..+1
        abs_t = abs(t)

        # Perfil envolvente suave (más grueso en el centro, fino y ligeramente cónico en las puntas)
        envelope = math.pow(max(0.0, 1.0 - (abs_t ** 2.15)), 0.62)
        tip_taper = max(0.09, envelope)

        # 7 pliegues escalonados de hojaldre con solape asimétrico (diente de sierra suave)
        # Cada pliegue monta hacia el centro con arista marcada en la cresta
        phase = t * 3.5  # 7 segmentos a lo largo de [-1, 1]
        seg_pos = abs(phase) % 1.0
        # Diente de sierra suavizado que crea labio laminado real
        step_wave = math.sin(seg_pos * math.pi)
        # Borde de lámina más pronunciado en el centro
        laminate_amp = (0.16 * envelope + 0.04) * (1.0 - 0.18 * abs_t)
        # Solape direccional: la lámina interior monta sobre la exterior
        lap_bump = math.pow(max(0.0, math.sin(seg_pos * math.pi * 0.92)), 0.75)
        groove_dip = math.exp(-((seg_pos - 0.02) ** 2) / 0.008) + math.exp(-((seg_pos - 0.98) ** 2) / 0.008)
        if abs_t > 0.92:
            groove_dip *= 0.25

        # Cresta central más abombada
        center_crown = 1.0 + 0.11 * math.exp(-(t * t) / 0.12)
        radial_mod = center_crown * (1.0 + laminate_amp * (lap_bump - 0.55) - 0.095 * groove_dip * envelope)

        rx = max_rx * tip_taper * radial_mod
        ry = max_ry * tip_taper * radial_mod

        # Línea central curvada (media luna en XZ, arco ligero en Y para que apoye firme)
        cx = t * half_len * 0.96
        cz = curve_depth * (t * t - 0.38)
        # Base plana asentada sobre Y=0 (en Blender Z es arriba; luego export glTF convierte Z-up -> Y-up)
        # Trabajamos directamente en coordenadas Blender Z-up: X=largo, Y=profundidad, Z=alto!
        # En glTF export (+Y up): Blender (X, Y, Z) -> Three (X, Z, -Y)
        cy = curve_depth * (t * t - 0.38)
        cz_center = ry * 0.92  # mantiene base pegada cerca de Z=0

        # Dirección tangente en XY para orientar la sección perpendicular a la curva
        dx = half_len * 0.96
        dy = 2.0 * curve_depth * t
        tang = Vector((dx, dy, 0.0)).normalized()
        normal_xy = Vector((-tang.y, tang.x, 0.0)).normalized()

        # Torsión sutil de las capas enrolladas
        twist = 0.22 * math.sin(t * math.pi * 1.5)

        ring_verts = []
        for iv in range(v_segs):
            v_frac = iv / v_segs
            theta = v_frac * 2.0 * math.pi + twist
            cos_t = math.cos(theta)
            sin_t = math.sin(theta)

            # Aplanamos suavemente la base (sin_t < 0) para que apoye de verdad en la bandeja
            local_z = sin_t * ry
            if local_z < -ry * 0.74:
                local_z = -ry * 0.74 + (local_z + ry * 0.74) * 0.22

            # Ligera asimetría orgánica superior + micro-ondulación laminar
            flaky = 1.0 + 0.035 * math.cos(theta * 3.0 + t * 9.0) * envelope
            # Labio del borde de capa que se nota en la parte superior
            lip = 0.0
            if sin_t > 0.1 and 0.15 < seg_pos < 0.32 and abs_t < 0.88:
                lip = 0.0022 * envelope * sin_t

            local_n = cos_t * rx * flaky
            local_z = (local_z + lip) * flaky

            # Para corte longitudinal (split_mode): cortamos en el plano horizontal Z = cut_z
            cut_z = 0.0235
            world_p = Vector((cx, cy, cz_center)) + normal_xy * local_n + Vector((0.0, 0.0, local_z))

            if split_mode == "top" and world_p.z < cut_z:
                world_p.z = cut_z
            elif split_mode == "bottom" and world_p.z > cut_z:
                world_p.z = cut_z

            # Clamp para que nunca baje de Z=0
            if world_p.z < 0.0:
                world_p.z = 0.0

            v = bm.verts.new(world_p)
            ring_verts.append((v, u_frac, v_frac, abs_t, groove_dip, sin_t, world_p.z))
        rings.append(ring_verts)

    bm.verts.ensure_lookup_table()

    # Crear caras laterales
    uv_layer = bm.loops.layers.uv.new("UVMap")
    col_layer = bm.loops.layers.color.new("Color")

    for iu in range(u_segs):
        r0 = rings[iu]
        r1 = rings[iu + 1]
        for iv in range(v_segs):
            iv_next = (iv + 1) % v_segs
            p00 = r0[iv]
            p10 = r1[iv]
            p11 = r1[iv_next]
            p01 = r0[iv_next]
            try:
                f = bm.faces.new((p00[0], p10[0], p11[0], p01[0]))
                f.smooth = True
                pts = (p00, p10, p11, p01)
                for loop, pt in zip(f.loops, pts):
                    _, uf, vf, abst, gdip, sint, wz = pt
                    loop[uv_layer].uv = (uf * 2.0, vf)
                    # Burn mask: puntas (abs_t > 0.65) y base (wz < 0.008)
                    tip_burn = max(0.0, (abst - 0.58) / 0.42) ** 1.6
                    base_burn = max(0.0, (0.011 - wz) / 0.011) ** 1.5
                    burn_mask = min(1.0, max(tip_burn, base_burn * 0.85))
                    # Crease factor: 0 en surcos profundos, 1 en crestas
                    crease = max(0.0, min(1.0, 1.0 - gdip * 0.85))
                    # Top glaze: parte superior para reflejo mantequilloso
                    top_glaze = max(0.0, min(1.0, (sint + 0.25) / 1.25))
                    loop[col_layer] = (burn_mask, crease, top_glaze, 1.0)
            except ValueError:
                pass

    # Cerrar puntas con vértices centrales
    for end_idx, flip in ((0, True), (u_segs, False)):
        ring = rings[end_idx]
        center = Vector((0, 0, 0))
        for item in ring:
            center += item[0].co
        center /= len(ring)
        cv = bm.verts.new(center)
        for iv in range(v_segs):
            iv_next = (iv + 1) % v_segs
            v1 = ring[iv][0]
            v2 = ring[iv_next][0]
            verts = (cv, v2, v1) if flip else (cv, v1, v2)
            try:
                f = bm.faces.new(verts)
                f.smooth = True
                for loop in f.loops:
                    loop[uv_layer].uv = (0.0 if flip else 2.0, 0.5)
                    loop[col_layer] = (1.0, 0.7, 0.5, 1.0)
            except ValueError:
                pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Si es modo corte (top o bottom), identificar caras sobre el plano cut_z y asignarles material miga alveolada (slot 1)
    # y aplanar/crear plano interior limpio con ligeras hendiduras alveoladas
    if split_mode in ("top", "bottom"):
        cut_z = 0.0235
        # Eliminar caras degeneradas en el plano de corte y marcar las que están completamente en cut_z
        for f in bm.faces:
            zs = [v.co.z for v in f.verts]
            if all(abs(z - cut_z) < 0.0008 for z in zs):
                f.material_index = 1
                f.smooth = False
                # Micro-relieve alveolado interior
                for loop in f.loops:
                    co = loop.vert.co
                    loop[uv_layer].uv = ((co.x + 0.08) * 6.5, (co.y + 0.04) * 6.5)
                    loop[col_layer] = (0.0, 0.95, 0.15, 1.0)
            else:
                f.material_index = 0

    bm.to_mesh(mesh)
    bm.free()

    # Asentar exactamente en Z = 0 si es whole o bottom
    min_z = min(v.co.z for v in mesh.vertices)
    if split_mode in ("whole", "bottom") and abs(min_z) > 1e-6:
        for v in mesh.vertices:
            v.co.z -= min_z

    mesh.update()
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
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_attributes=True,
        export_materials='EXPORT',
    )
    tris = sum(len(o.data.polygons) * 2 if any(len(p.vertices) == 4 for p in o.data.polygons) else len(o.data.polygons) for o in objects if o.type == 'MESH')
    print(f"Exported {os.path.basename(filepath)} ({os.path.getsize(filepath)//1024} KB, ~{tris} tris)")


def build_croissant_hero_and_lod():
    # 1. Hero LOD0 (~1,800 tris)
    reset_scene()
    mat_crust = make_pbr_mat("CroissantCrust", (0.83, 0.51, 0.165), roughness=0.42, metalness=0.0)
    hero = create_croissant_mesh("CroissantHero", u_segs=44, v_segs=18, split_mode="whole")
    hero.data.materials.append(mat_crust)
    export_glb(os.path.join(OUT_DIR, "croissant_hero.glb"), [hero])

    # 2. LOD1 (~640 tris) para lotes / vitrina
    reset_scene()
    mat_crust = make_pbr_mat("CroissantCrust", (0.83, 0.51, 0.165), roughness=0.42, metalness=0.0)
    lod1 = create_croissant_mesh("CroissantLOD1", u_segs=24, v_segs=12, split_mode="whole")
    lod1.data.materials.append(mat_crust)
    export_glb(os.path.join(OUT_DIR, "croissant_lod1.glb"), [lod1])

    # 3. Cortado longitudinalmente (dos mitades con interior alveolado)
    reset_scene()
    mat_crust = make_pbr_mat("CroissantCrust", (0.83, 0.51, 0.165), roughness=0.42, metalness=0.0)
    mat_crumb = make_pbr_mat("CrumbAlveoli", (0.96, 0.875, 0.69), roughness=0.86, metalness=0.0)
    top = create_croissant_mesh("CroissantTopHalf", u_segs=38, v_segs=16, split_mode="top")
    bot = create_croissant_mesh("CroissantBottomHalf", u_segs=38, v_segs=16, split_mode="bottom")
    for o in (top, bot):
        o.data.materials.append(mat_crust)
        o.data.materials.append(mat_crumb)
    # Separar muy ligeramente la tapa (0.002m) para que la línea de corte sea legible
    top.location.z = 0.0015
    export_glb(os.path.join(OUT_DIR, "croissant_cut.glb"), [bot, top])


def build_fillings():
    reset_scene()
    objs = []

    # Jamón cocido (2 lonchas dobladas suavemente)
    mat_ham = make_pbr_mat("FillingHamMat", (0.87, 0.53, 0.55), roughness=0.52)
    bm = bmesh.new()
    for idx, xoff in enumerate((-0.024, 0.022)):
        for iy in range(6):
            for ix in range(8):
                pass
        # Crear malla ondulada tipo loncha doblada
        grid = bmesh.ops.create_grid(bm, x_segments=8, y_segments=5, size=0.028)
        for v in grid['verts']:
            # Doblez suave en forma de onda
            u = v.co.x / 0.028
            w = v.co.y / 0.028
            v.co.z = 0.025 + 0.004 * math.sin(u * math.pi * 1.4 + idx) + 0.002 * math.cos(w * math.pi)
            v.co.x += xoff
            v.co.y += 0.002 * math.sin(idx * 2.1) - 0.003
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.0022)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = bpy.data.meshes.new("FillingHam")
    bm.to_mesh(m); bm.free()
    for p in m.polygons: p.use_smooth = True
    m.materials.append(mat_ham)
    o = bpy.data.objects.new("FillingHam", m)
    bpy.context.collection.objects.link(o)
    objs.append(o)

    # Queso frío (2 triángulos suaves sobresaliendo ligeramente)
    mat_cold_cheese = make_pbr_mat("FillingColdCheeseMat", (0.97, 0.85, 0.45), roughness=0.45)
    bm = bmesh.new()
    for idx, xoff in enumerate((-0.018, 0.024)):
        g = bmesh.ops.create_grid(bm, x_segments=4, y_segments=4, size=0.024)
        rot = Matrix.Rotation(0.35 * (1 if idx == 0 else -1), 4, 'Z')
        for v in g['verts']:
            v.co = rot @ v.co
            v.co.x += xoff
            v.co.y -= 0.006
            v.co.z = 0.028 + 0.0012 * math.sin(v.co.x * 60.0)
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.002)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = bpy.data.meshes.new("FillingColdCheese")
    bm.to_mesh(m); bm.free()
    m.materials.append(mat_cold_cheese)
    o = bpy.data.objects.new("FillingColdCheese", m)
    bpy.context.collection.objects.link(o)
    objs.append(o)

    # Lechuga / Ensalada fresca (hojas rizadas verdes)
    mat_salad = make_pbr_mat("FillingSaladMat", (0.38, 0.64, 0.25), roughness=0.58)
    bm = bmesh.new()
    for idx, xoff in enumerate((-0.032, 0.0, 0.032)):
        g = bmesh.ops.create_grid(bm, x_segments=6, y_segments=5, size=0.022)
        for v in g['verts']:
            r = math.hypot(v.co.x, v.co.y) / 0.022
            ang = math.atan2(v.co.y, v.co.x)
            v.co.z = 0.030 + 0.0038 * math.sin(ang * 5.0 + idx) * r
            v.co.x += xoff
            v.co.y -= 0.005
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.0014)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = bpy.data.meshes.new("FillingSalad")
    bm.to_mesh(m); bm.free()
    for p in m.polygons: p.use_smooth = True
    m.materials.append(mat_salad)
    o = bpy.data.objects.new("FillingSalad", m)
    bpy.context.collection.objects.link(o)
    objs.append(o)

    # Queso gratinado fundido (brillante, espeso y derramándose ligeramente por el frente como concepto-2.png!)
    mat_melt_cheese = make_pbr_mat("FillingMeltedCheeseMat", (0.95, 0.72, 0.29), roughness=0.24)
    bm = bmesh.new()
    g = bmesh.ops.create_grid(bm, x_segments=14, y_segments=8, size=0.048)
    for v in g['verts']:
        v.co.x *= 1.08
        v.co.y *= 0.56
        dist_edge = max(0.0, (-v.co.y - 0.015) / 0.012)
        drip = -0.014 * (dist_edge ** 1.6) * (0.5 + 0.5 * math.sin(v.co.x * 95.0))
        bubble = 0.0025 * math.sin(v.co.x * 70.0) * math.cos(v.co.y * 90.0)
        v.co.z = 0.0255 + drip + bubble
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.0045)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = bpy.data.meshes.new("FillingMeltedCheese")
    bm.to_mesh(m); bm.free()
    for p in m.polygons: p.use_smooth = True
    m.materials.append(mat_melt_cheese)
    o = bpy.data.objects.new("FillingMeltedCheese", m)
    bpy.context.collection.objects.link(o)
    objs.append(o)

    # Chocolate fundido brillante (#3E2114)
    mat_choc = make_pbr_mat("FillingChocolateMat", (0.24, 0.13, 0.08), roughness=0.20)
    bm = bmesh.new()
    g = bmesh.ops.create_grid(bm, x_segments=12, y_segments=7, size=0.044)
    for v in g['verts']:
        v.co.x *= 1.02
        v.co.y *= 0.50
        dist_edge = max(0.0, (-v.co.y - 0.013) / 0.01)
        drip = -0.011 * (dist_edge ** 1.5) * (0.6 + 0.4 * math.cos(v.co.x * 80.0))
        v.co.z = 0.0255 + drip + 0.0018 * math.sin(v.co.x * 55.0)
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=0.004)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = bpy.data.meshes.new("FillingChocolate")
    bm.to_mesh(m); bm.free()
    for p in m.polygons: p.use_smooth = True
    m.materials.append(mat_choc)
    o = bpy.data.objects.new("FillingChocolate", m)
    bpy.context.collection.objects.link(o)
    objs.append(o)

    # Láminas de almendra tostada
    mat_almond = make_pbr_mat("FillingAlmondMat", (0.86, 0.74, 0.52), roughness=0.48)
    bm = bmesh.new()
    positions = [(-0.032, -0.002, 0.056, 0.3), (-0.015, 0.004, 0.058, -0.5), (0.003, -0.003, 0.059, 0.8),
                 (0.020, 0.003, 0.057, -0.2), (0.034, -0.004, 0.054, 0.6), (-0.005, -0.009, 0.055, 1.1),
                 (0.014, -0.008, 0.054, -0.9)]
    for px, py, pz, rotz in positions:
        ret = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.006)
        rm = Matrix.Rotation(rotz, 4, 'Z')
        for v in ret['verts']:
            v.co.x *= 1.4
            v.co.y *= 0.85
            v.co.z *= 0.18
            v.co = rm @ v.co + Vector((px, py, pz))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m = bpy.data.meshes.new("FillingAlmond")
    bm.to_mesh(m); bm.free()
    for p in m.polygons: p.use_smooth = True
    m.materials.append(mat_almond)
    o = bpy.data.objects.new("FillingAlmond", m)
    bpy.context.collection.objects.link(o)
    objs.append(o)

    export_glb(os.path.join(OUT_DIR, "fillings.glb"), objs)


if __name__ == "__main__":
    build_croissant_hero_and_lod()
    build_fillings()
