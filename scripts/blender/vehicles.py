"""Detailed vehicles for the /story scene: the driver's saloon and a two-axle Indian goods truck.

Bodies are lofted through rounded (superellipse) cross-sections taken from side and plan views,
smoothed with a subdivision surface, then wheel arches are cut with booleans. Paint carries a
clearcoat, glass is dark and glossy (no transmission, which is costly in the browser), trim is
chrome or satin black, lamps are emissive lenses. Called from build_models.py.
"""
import math
import os

import bpy  # noqa: F401  (bmesh needs bpy loaded first)
import bmesh

from build_models import empty, export, mat, reset, srgb


def paint(name, hexcode, rough=0.32, metal=0.6, coat=1.0):
    m = mat(name, hexcode, rough=rough, metal=metal)
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Coat Weight"].default_value = coat
    p.inputs["Coat Roughness"].default_value = 0.04
    return m


def ring(bm, x, hw, zc, hh, n=28, e=4.0, flat_bottom=False):
    """Superellipse cross-section at x: half-width hw, centre height zc, half-height hh."""
    pts = []
    for i in range(n):
        a = 2 * math.pi * i / n
        c, s = math.cos(a), math.sin(a)
        y = hw * math.copysign(abs(c) ** (2 / e), c)
        z = hh * math.copysign(abs(s) ** (2 / e), s)
        if flat_bottom and z < -hh * 0.6:
            z = -hh * 0.92
        pts.append(bm.verts.new((x, y, zc + z)))
    return pts


def solid(name, sections, material, parent, n=28, e=4.0, subdiv=2, flat_bottom=False):
    """Loft through sections [(x, half_width, z_bottom, z_top), ...] and close both ends."""
    bm = bmesh.new()
    rings = [ring(bm, x, hw, (zb + zt) / 2, (zt - zb) / 2, n, e, flat_bottom) for x, hw, zb, zt in sections]
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(material)
    if subdiv:
        m = o.modifiers.new("subd", "SUBSURF")
        m.levels = m.render_levels = subdiv
        apply_all(o)
    smooth(o)
    o.parent = parent
    return o


def apply_all(o):
    bpy.context.view_layer.objects.active = o
    for m in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def smooth(o, angle=50):
    for f in o.data.polygons:
        f.use_smooth = True
    try:
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.shade_auto_smooth(angle=math.radians(angle))
    except Exception:
        pass


def cut(o, cutters):
    for c in cutters:
        m = o.modifiers.new("cut", "BOOLEAN")
        m.operation = "DIFFERENCE"
        m.object = c
        m.solver = "EXACT"
    apply_all(o)
    for c in cutters:
        bpy.data.objects.remove(c)


def prim_box(name, size, loc, material, parent, bevel=0.0, segs=2, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        m = o.modifiers.new("bevel", "BEVEL")
        m.width = bevel
        m.segments = segs
        apply_all(o)
        smooth(o, 35)
    o.data.materials.append(material)
    o.parent = parent
    return o


def prim_cyl(name, r, depth, loc, material, parent, rot=(math.pi / 2, 0, 0), verts=32, bevel=0.0):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    if bevel:
        m = o.modifiers.new("bevel", "BEVEL")
        m.width = bevel
        m.segments = 4
        apply_all(o)
    smooth(o, 40)
    o.data.materials.append(material)
    o.parent = parent
    return o


def arch_cutter(x, r, width):
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=r, depth=width, location=(x, 0, r * 0.82), rotation=(math.pi / 2, 0, 0))
    return bpy.context.active_object


def wheel(prefix, x, y, r, w, parent, spokes=5, dual=False):
    """Tyre with rounded shoulders and sidewall, alloy or steel rim, hub, and a dark arch liner."""
    tyre = mat("tyre", "#0D0F12", rough=0.88)
    rim = mat("rim", "#9AA3AD", rough=0.22, metal=1.0)
    hub = mat("hub", "#2A3038", rough=0.4, metal=0.8)
    side = 1 if y > 0 else -1
    t = prim_cyl(f"{prefix}_tyre", r, w, (x, y, r), tyre, parent, verts=40, bevel=w * 0.28)
    face = y + side * (w / 2 - 0.005)
    prim_cyl(f"{prefix}_rim", r * 0.64, 0.04, (x, face, r), rim, parent, verts=36, bevel=0.012)
    prim_cyl(f"{prefix}_rim_well", r * 0.5, 0.05, (x, face + side * 0.005, r), hub, parent, verts=28)
    for k in range(spokes):
        a = 2 * math.pi * k / spokes
        prim_box(f"{prefix}_spoke", (0.045, 0.03, r * 0.5), (x + math.sin(a) * r * 0.26, face + side * 0.012, r + math.cos(a) * r * 0.26), rim, parent, rot=(0, a, 0))
    prim_cyl(f"{prefix}_hub", r * 0.12, 0.06, (x, face + side * 0.02, r), rim, parent, verts=16)
    if dual:
        prim_cyl(f"{prefix}_inner", r, w, (x, y - side * (w + 0.04), r), tyre, parent, verts=40, bevel=w * 0.28)
    return t


# ---------------------------------------------------------------- saloon
def build_car(out):
    """A 4.4 m saloon of the kind that fills Indian expressways at night. Nose towards +X."""
    reset()
    root = empty("car")
    body = paint("car_paint", "#B9C0C8", rough=0.28, metal=0.65)
    glass = mat("glass", "#05080B", rough=0.04, metal=0.6)
    black = mat("trim", "#0E1115", rough=0.45)
    chrome = mat("chrome", "#D7DDE3", rough=0.12, metal=1.0)
    head = mat("headlight", "#FFF3DE", rough=0.1, emit="#FFEBC8", strength=22.0)
    drl = mat("drl", "#FFFFFF", rough=0.2, emit="#E8F0FF", strength=10.0)
    brake = mat("brake_light", "#FF4A3D", rough=0.2, emit="#FF4A3D", strength=7.0)
    plate = mat("plate", "#E9ECEF", rough=0.5)

    # Lower body: side profile and plan, front of car is +X.
    lower = solid("body", [
        (-2.22, 0.70, 0.36, 0.78), (-2.17, 0.84, 0.30, 0.90), (-2.02, 0.88, 0.27, 0.96),
        (-1.60, 0.895, 0.26, 0.985), (-0.90, 0.90, 0.25, 0.99), (0.00, 0.90, 0.25, 0.98),
        (0.80, 0.895, 0.25, 0.96), (1.40, 0.885, 0.26, 0.90), (1.85, 0.86, 0.27, 0.82),
        (2.08, 0.82, 0.29, 0.74), (2.20, 0.74, 0.32, 0.66), (2.25, 0.62, 0.36, 0.58),
    ], body, root, n=32, e=5.0)
    cut(lower, [arch_cutter(1.36, 0.385, 2.2), arch_cutter(-1.36, 0.385, 2.2)])

    # Greenhouse: tinted glass with a body-colour roof skin and black pillars.
    solid("cabin_glass", [
        (-1.55, 0.74, 0.90, 0.99), (-1.30, 0.72, 0.90, 1.24), (-1.00, 0.70, 0.90, 1.40),
        (-0.40, 0.70, 0.90, 1.44), (0.25, 0.71, 0.90, 1.43), (0.70, 0.74, 0.90, 1.24),
        (1.00, 0.78, 0.90, 1.00),
    ], glass, root, n=28, e=5.0)
    # Roof skin hugs the top of the glass so it reads as one pressed panel, edges rolling down.
    solid("roof", [(-0.98, 0.60, 1.37, 1.412), (-0.40, 0.64, 1.40, 1.448), (0.22, 0.64, 1.39, 1.438), (0.52, 0.58, 1.30, 1.33)],
          body, root, n=24, e=3.0, subdiv=2)
    for s in (-1, 1):
        prim_box("b_pillar", (0.09, 0.02, 0.42), (-0.18, s * 0.705, 1.18), black, root)
        prim_box("belt_trim", (2.3, 0.012, 0.018), (-0.28, s * 0.81, 1.0), chrome, root)
        # mirrors on short stalks
        prim_box("mirror", (0.16, 0.20, 0.11), (0.82, s * 0.98, 1.06), body, root, bevel=0.03, segs=3)
        prim_box("mirror_glass", (0.01, 0.16, 0.08), (0.74, s * 0.99, 1.06), glass, root)
        # door handles and the shut line between doors
        for hx in (0.15, -0.85):
            prim_box("door_handle", (0.16, 0.02, 0.025), (hx, s * 0.905, 0.84), chrome, root, bevel=0.008)
        prim_box("door_shut", (0.006, 0.006, 0.6), (-0.42, s * 0.902, 0.66), black, root)
        # lamps: swept headlight lens with a DRL strip, wraparound tail lamp
        prim_box(f"headlight_{'L' if s > 0 else 'R'}", (0.22, 0.36, 0.11), (2.12, s * 0.56, 0.70), head, root, bevel=0.03, segs=3, rot=(0, 0.25, s * 0.35))
        prim_box("drl", (0.05, 0.30, 0.012), (2.16, s * 0.55, 0.64), drl, root, rot=(0, 0, s * 0.35))
        prim_box(f"brake_{'L' if s > 0 else 'R'}", (0.08, 0.42, 0.09), (-2.14, s * 0.56, 0.86), brake, root, bevel=0.02, segs=2, rot=(0, 0, -s * 0.25))
        for x in (1.36, -1.36):
            wheel(f"wheel_{'F' if x > 0 else 'R'}{'L' if s > 0 else 'R'}", x, s * 0.79, 0.33, 0.215, root)
    prim_box("grille", (0.06, 0.78, 0.16), (2.22, 0, 0.53), black, root, bevel=0.02)
    for k in range(4):
        prim_box("grille_bar", (0.065, 0.74, 0.012), (2.225, 0, 0.47 + k * 0.04), chrome, root)
    prim_box("lower_intake", (0.05, 1.1, 0.10), (2.21, 0, 0.40), black, root, bevel=0.02)
    prim_box("plate_front", (0.02, 0.50, 0.11), (2.255, 0, 0.42), plate, root)
    prim_box("plate_rear", (0.02, 0.50, 0.11), (-2.24, 0, 0.62), plate, root)
    prim_box("rear_diffuser", (0.06, 1.2, 0.09), (-2.19, 0, 0.36), black, root, bevel=0.02)
    prim_box("sill", (2.0, 1.82, 0.06), (0, 0, 0.30), black, root, bevel=0.02)
    export(os.path.join(out, "car.glb"))


# ---------------------------------------------------------------- truck
def build_truck(out):
    """A two-axle Indian goods truck with a high-sided body and a tarpaulin. Nose towards +X."""
    reset()
    root = empty("truck")
    cab_paint = paint("cab_paint", "#C9661C", rough=0.4, metal=0.15, coat=0.6)
    deck = mat("cargo", "#6B4A2E", rough=0.7)  # painted timber sides
    plank = mat("plank_edge", "#3E2C1C", rough=0.8)
    tarp = mat("tarp", "#24343F", rough=0.9)
    steel = mat("chassis", "#111418", rough=0.6, metal=0.4)
    black = mat("trim", "#0E1115", rough=0.45)
    chrome = mat("chrome", "#D7DDE3", rough=0.15, metal=1.0)
    glass = mat("glass", "#05080B", rough=0.04, metal=0.6)
    head = mat("headlight", "#FFF3DE", rough=0.1, emit="#FFEBC8", strength=22.0)
    brake = mat("brake_light", "#FF4A3D", rough=0.2, emit="#FF4A3D", strength=10.0)
    reflect = mat("reflector", "#F2A33A", rough=0.3, emit="#F2A33A", strength=1.8)
    white = mat("reflector_white", "#E6EBF0", rough=0.3, emit="#E6EBF0", strength=0.6)

    # Chassis rails, fuel tank, battery box
    for s in (-1, 1):
        prim_box("rail", (8.6, 0.12, 0.26), (-0.5, s * 0.48, 0.92), steel, root)
    prim_cyl("fuel_tank", 0.28, 1.0, (1.0, -1.0, 0.95), steel, root, rot=(0, math.pi / 2, 0), verts=28)
    prim_box("battery_box", (0.6, 0.35, 0.4), (1.0, 1.0, 0.95), steel, root, bevel=0.02)

    # Semi-forward cab: rounded edges, flat face, slight rake to the windscreen.
    solid("cab", [
        (2.45, 1.15, 0.95, 2.85), (3.70, 1.20, 0.95, 2.95), (4.05, 1.20, 0.95, 2.85),
        (4.30, 1.17, 0.98, 2.35), (4.42, 1.12, 1.00, 1.70),
    ], cab_paint, root, n=32, e=8.0)
    prim_box("windscreen", (0.05, 2.0, 0.72), (4.16, 0, 2.42), glass, root, rot=(0, -0.22, 0))
    for s in (-1, 1):
        prim_box("side_window", (0.9, 0.02, 0.55), (3.55, s * 1.205, 2.4), glass, root)
        prim_box("mirror_arm", (0.05, 0.42, 0.05), (4.0, s * 1.38, 2.55), black, root)
        prim_box("mirror", (0.08, 0.16, 0.42), (3.98, s * 1.6, 2.35), black, root, bevel=0.02)
        prim_cyl(f"headlight_{'L' if s > 0 else 'R'}", 0.12, 0.06, (4.44, s * 0.85, 1.32), head, root, rot=(0, math.pi / 2, 0), verts=24)
        prim_cyl("headlight_bezel", 0.15, 0.04, (4.43, s * 0.85, 1.32), chrome, root, rot=(0, math.pi / 2, 0), verts=24)
        prim_box("step", (0.5, 0.18, 0.05), (3.2, s * 1.18, 0.78), steel, root)
        prim_box("mudflap", (0.03, 0.42, 0.5), (-4.45, s * 0.95, 0.55), black, root)
        prim_box(f"brake_{'L' if s > 0 else 'R'}", (0.06, 0.28, 0.16), (-4.83, s * 1.05, 1.05), brake, root, bevel=0.015)
    prim_box("grille", (0.05, 1.3, 0.45), (4.43, 0, 1.75), black, root, bevel=0.02)
    for k in range(5):
        prim_box("grille_bar", (0.055, 1.26, 0.025), (4.44, 0, 1.58 + k * 0.085), chrome, root)
    prim_box("bumper", (0.22, 2.3, 0.26), (4.42, 0, 1.0), steel, root, bevel=0.04)
    prim_box("roof_visor", (0.4, 2.1, 0.06), (4.0, 0, 2.95), cab_paint, root, bevel=0.02)

    # High-sided body: timber planks, steel corner posts, tarpaulin over hoops.
    L, W, z0, z1 = 6.4, 2.5, 1.12, 2.55
    xc = -1.55
    prim_box("deck_floor", (L, W, 0.12), (xc, 0, z0), steel, root)
    for k in range(6):
        z = z0 + 0.12 + k * (z1 - z0) / 6 + 0.11
        for s in (-1, 1):
            prim_box("side_plank", (L, 0.05, 0.2), (xc, s * W / 2, z), deck, root, bevel=0.01)
            prim_box("plank_gap", (L, 0.052, 0.015), (xc, s * W / 2, z + 0.11), plank, root)
        prim_box("tail_plank", (0.05, W, 0.2), (xc - L / 2, 0, z), deck, root, bevel=0.01)
        prim_box("front_plank", (0.05, W, 0.2), (xc + L / 2, 0, z), deck, root, bevel=0.01)
    for px in (-L / 2, -L / 6, L / 6, L / 2):
        for s in (-1, 1):
            prim_box("post", (0.08, 0.08, z1 - z0 + 0.1), (xc + px, s * (W / 2 + 0.03), (z0 + z1) / 2 + 0.05), steel, root)
    solid("tarp", [(xc - L / 2 - 0.02, 1.27, z1 - 0.2, z1 + 0.55), (xc, 1.28, z1 - 0.2, z1 + 0.62), (xc + L / 2 + 0.02, 1.27, z1 - 0.2, z1 + 0.55)],
          tarp, root, n=24, e=2.6, subdiv=1)
    prim_box("rear_tape_red", (0.03, 2.3, 0.08), (-4.79, 0, 1.0), brake, root)
    prim_box("rear_tape_amber", (0.03, 2.3, 0.08), (-4.79, 0, 1.25), reflect, root)
    for s in (-1, 1):
        for k in range(5):
            prim_box("side_reflector", (0.18, 0.02, 0.06), (-4.2 + k * 1.3, s * (W / 2 + 0.05), 1.2), white if k % 2 else reflect, root)
    prim_box("underrun_guard", (0.12, 2.2, 0.14), (-4.75, 0, 0.62), steel, root)

    for s in (-1, 1):
        wheel(f"wheel_F{'L' if s > 0 else 'R'}", 3.0, s * 1.02, 0.53, 0.3, root, spokes=6)
        wheel(f"wheel_R{'L' if s > 0 else 'R'}", -2.9, s * 1.08, 0.53, 0.3, root, spokes=6, dual=True)
    export(os.path.join(out, "truck.glb"))
