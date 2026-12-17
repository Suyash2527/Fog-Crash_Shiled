"""Build the /story 3D models and the night HDRI in Blender.

Run with Blender 4.2+ (or the `bpy` wheel):
    blender -b -P scripts/blender/build_models.py -- web/public/models
    python scripts/blender/build_models.py web/public/models      # with `pip install bpy`

Writes road.glb, car.glb, truck.glb, gantry.glb and night.hdr (a Cycles equirectangular render).
Then Draco-compress and join meshes by material (the bpy wheel ships without the Draco encoder):
    cd web && npm run models:compress
Everything is modelled from primitives in code so the models can be rebuilt and reviewed.
Units are metres; Blender is Z-up, the glTF exporter converts to Y-up.
"""
import math
import os
import sys

import bpy  # must come before bmesh when running as the bpy wheel
import bmesh
from mathutils import Vector

# Palette from docs/PLAN.md (linear values are derived by Blender from these sRGB hex codes).
HEX = {
    "ink": "#090C10", "asphalt": "#11151B", "line": "#1E252E", "text": "#E6EBF0",
    "muted": "#7D8895", "sodium": "#F2A33A", "hazard": "#FF4A3D", "clear": "#39D39B",
}


def srgb(hexcode):
    h = hexcode.lstrip("#")
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


_mats = {}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _mats.clear()


def mat(name, color, rough=0.6, metal=0.0, emit=None, strength=0.0):
    if name in _mats:
        return _mats[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = srgb(color) if isinstance(color, str) else color
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    if emit:
        p.inputs["Emission Color"].default_value = srgb(emit)
        p.inputs["Emission Strength"].default_value = strength
    _mats[name] = m
    return m


def box(name, size, loc, material, bevel=0.0, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.active_object
    o.name = name
    o.scale = size
    bpy.ops.object.transform_apply(scale=True)
    if bevel:
        mod = o.modifiers.new("bevel", "BEVEL")
        mod.width = bevel
        mod.segments = 2
        bpy.ops.object.modifier_apply(modifier="bevel")
    o.data.materials.append(material)
    if parent:
        o.parent = parent
    return o


def cyl(name, r, depth, loc, material, rot=(0, 0, 0), verts=20, parent=None):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=r, depth=depth, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.name = name
    o.data.materials.append(material)
    if parent:
        o.parent = parent
    return o


def loft(name, sections, material, parent=None):
    """A closed solid through rectangular sections [(x, half_width, z_bottom, z_top), ...] along X."""
    bm = bmesh.new()
    rings = []
    for x, hw, zb, zt in sections:
        rings.append([bm.verts.new((x, -hw, zb)), bm.verts.new((x, hw, zb)),
                      bm.verts.new((x, hw, zt)), bm.verts.new((x, -hw, zt))])
    for a, b in zip(rings, rings[1:]):
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    o = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(material)
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    mod = o.modifiers.new("bevel", "BEVEL")
    mod.width = 0.04
    mod.segments = 3
    mod.limit_method = "ANGLE"
    bpy.ops.object.modifier_apply(modifier="bevel")
    for f in o.data.polygons:
        f.use_smooth = True
    if parent:
        o.parent = parent
    return o


def wheel(name, x, y, r, w, parent):
    tyre = mat("tyre", "#0B0D10", rough=0.9)
    rim = mat("rim", "#3A4450", rough=0.35, metal=0.8)
    t = cyl(name, r, w, (x, y, r), tyre, rot=(math.pi / 2, 0, 0), verts=24, parent=parent)
    cyl(name + "_rim", r * 0.6, w + 0.02, (x, y, r), rim, rot=(math.pi / 2, 0, 0), verts=16, parent=parent)
    return t


def empty(name):
    o = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(o)
    return o


def export(path):
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", export_apply=True, export_yup=True,
        export_draco_mesh_compression_enable=True, export_draco_mesh_compression_level=6,
        export_lights=False, export_cameras=False,
    )
    print("wrote", path, os.path.getsize(path), "bytes")


# ---------------------------------------------------------------- road
def build_road(out):
    """A 60 m tile of six-lane expressway (3 lanes each way), +X is the direction of travel."""
    reset()
    root = empty("road")
    L = 60.0
    asphalt = mat("asphalt", "#15191F", rough=0.92)
    shoulder = mat("shoulder", "#101317", rough=0.95)
    paint = mat("paint", "#C9CFD6", rough=0.5)
    median = mat("median", "#0E1A14", rough=1.0)
    steel = mat("barrier", "#5B6672", rough=0.35, metal=0.9)
    pole = mat("pole", "#2A323C", rough=0.5, metal=0.6)
    lamp = mat("sodium_lamp", "#F2A33A", rough=0.4, emit="#F2A33A", strength=12.0)
    stud = mat("road_stud", "#F2A33A", rough=0.3, emit="#F2A33A", strength=3.0)

    lane, med = 3.5, 4.0
    cw = lane * 3 + 2.0  # carriageway incl. 1.5 m paved shoulder and 0.5 m edge strip
    for side in (-1, 1):
        yc = side * (med / 2 + cw / 2)
        box(f"carriageway_{'N' if side < 0 else 'S'}", (L, cw, 0.2), (0, yc, -0.1), asphalt, parent=root)
        # edge lines (solid) and lane dashes (3 m dash, 6 m gap)
        inner = side * (med / 2 + 0.5)
        outer = side * (med / 2 + 0.5 + lane * 3)
        for y in (inner, outer):
            box("edge_line", (L, 0.15, 0.01), (0, y, 0.005), paint, parent=root)
        for k in (1, 2):
            y = inner + side * lane * k
            for i in range(int(L // 9)):
                box("lane_dash", (3.0, 0.12, 0.01), (-L / 2 + 1.5 + i * 9, y, 0.005), paint, parent=root)
        for i in range(int(L // 18)):
            box("stud", (0.12, 0.12, 0.03), (-L / 2 + 9 + i * 18, outer, 0.015), stud, parent=root)
        # outer shoulder ground and W-beam barrier
        box("verge", (L, 6.0, 0.3), (0, side * (med / 2 + cw + 3.0), -0.25), shoulder, parent=root)
        box("barrier", (L, 0.06, 0.32), (0, side * (med / 2 + cw + 0.3), 0.62), steel, parent=root)
        for i in range(int(L // 4)):
            box("barrier_post", (0.12, 0.12, 0.75), (-L / 2 + 2 + i * 4, side * (med / 2 + cw + 0.4), 0.37), pole, parent=root)
    box("median", (L, med, 0.25), (0, 0, 0.05), median, parent=root)
    for side in (-1, 1):
        box("median_barrier", (L, 0.06, 0.32), (0, side * 0.6, 0.62), steel, parent=root)
    # twin-arm sodium lamp on the median, every 30 m
    for i, x in enumerate((-15.0, 15.0)):
        cyl(f"lamp_pole_{i}", 0.12, 11.0, (x, 0, 5.6), pole, parent=root)
        for side in (-1, 1):
            arm = box(f"lamp_arm_{i}", (0.12, 2.6, 0.12), (x, side * 1.3, 11.0), pole, parent=root)
            arm.rotation_euler[0] = side * -0.12
            box(f"lamp_head_{i}", (0.7, 0.3, 0.12), (x, side * 2.55, 10.85), lamp, bevel=0.03, parent=root)
    export(os.path.join(out, "road.glb"))


# ---------------------------------------------------------------- car
def build_car(out):
    """The driver's hatchback-sized sedan, 4.3 m long, nose towards +X."""
    reset()
    root = empty("car")
    paint = mat("car_paint", "#C9CED4", rough=0.28, metal=0.55)
    glass = mat("glass", "#0A0E13", rough=0.08, metal=0.2)
    trim = mat("trim", "#15191F", rough=0.6)
    head = mat("headlight", "#FFF1D6", rough=0.2, emit="#FFE8C2", strength=18.0)
    brake = mat("brake_light", "#FF4A3D", rough=0.3, emit="#FF4A3D", strength=6.0)
    loft("body", [(-2.15, 0.80, 0.30, 0.78), (-2.05, 0.86, 0.24, 0.86), (1.75, 0.87, 0.24, 0.80),
                  (2.12, 0.80, 0.30, 0.62), (2.18, 0.74, 0.36, 0.52)], paint, parent=root)
    loft("cabin", [(-1.75, 0.70, 0.84, 0.88), (-1.35, 0.72, 0.84, 1.36), (0.25, 0.74, 0.84, 1.38),
                   (1.05, 0.78, 0.84, 0.90)], glass, parent=root)
    box("roof", (1.5, 1.36, 0.05), (-0.55, 0, 1.39), paint, bevel=0.02, parent=root)
    box("bumper_f", (0.1, 1.6, 0.2), (2.14, 0, 0.36), trim, bevel=0.03, parent=root)
    box("bumper_r", (0.1, 1.6, 0.22), (-2.14, 0, 0.36), trim, bevel=0.03, parent=root)
    for s in (-1, 1):
        box(f"headlight_{'L' if s > 0 else 'R'}", (0.08, 0.34, 0.1), (2.13, s * 0.58, 0.62), head, bevel=0.02, parent=root)
        box(f"brake_{'L' if s > 0 else 'R'}", (0.06, 0.36, 0.1), (-2.17, s * 0.56, 0.74), brake, bevel=0.02, parent=root)
        box("mirror", (0.16, 0.18, 0.1), (0.9, s * 0.98, 0.98), trim, bevel=0.02, parent=root)
        for x in (1.35, -1.35):
            wheel(f"wheel_{'F' if x > 0 else 'R'}{'L' if s > 0 else 'R'}", x, s * 0.78, 0.31, 0.22, root)
    export(os.path.join(out, "car.glb"))


# ---------------------------------------------------------------- truck
def build_truck(out):
    """A rigid 2-axle goods truck (Indian 10 m class), nose towards +X."""
    reset()
    root = empty("truck")
    cab = mat("cab_paint", "#C46A1E", rough=0.45, metal=0.2)
    load = mat("cargo", "#2B333C", rough=0.75)
    trim = mat("trim", "#15191F", rough=0.6)
    glass = mat("glass", "#0A0E13", rough=0.08, metal=0.2)
    chassis = mat("chassis", "#0F1216", rough=0.7)
    head = mat("headlight", "#FFF1D6", rough=0.2, emit="#FFE8C2", strength=18.0)
    brake = mat("brake_light", "#FF4A3D", rough=0.3, emit="#FF4A3D", strength=10.0)
    reflect = mat("reflector", "#F2A33A", rough=0.3, emit="#F2A33A", strength=1.5)
    box("chassis", (9.4, 1.9, 0.3), (-0.6, 0, 0.85), chassis, parent=root)
    loft("cab", [(2.6, 1.22, 0.9, 2.9), (3.95, 1.22, 0.9, 2.9), (4.2, 1.18, 0.95, 2.4)], cab, parent=root)
    box("windscreen", (0.06, 2.1, 0.8), (4.03, 0, 2.38), glass, parent=root)
    box("grille", (0.08, 1.6, 0.6), (4.22, 0, 1.4), trim, parent=root)
    box("cargo_box", (6.6, 2.5, 2.7), (-1.5, 0, 2.4), load, bevel=0.05, parent=root)
    for i in range(10):
        box("rib", (0.06, 2.54, 2.6), (-4.6 + i * 0.66, 0, 2.4), chassis, parent=root)
    box("reflective_tape", (0.04, 2.3, 0.1), (-4.82, 0, 1.15), reflect, parent=root)
    for s in (-1, 1):
        box(f"headlight_{'L' if s > 0 else 'R'}", (0.08, 0.3, 0.18), (4.24, s * 0.9, 1.25), head, parent=root)
        box(f"brake_{'L' if s > 0 else 'R'}", (0.06, 0.3, 0.2), (-4.85, s * 1.0, 1.0), brake, parent=root)
        box("mirror_arm", (0.1, 0.4, 0.5), (3.9, s * 1.35, 2.2), trim, parent=root)
        wheel(f"wheel_F{'L' if s > 0 else 'R'}", 3.0, s * 1.0, 0.52, 0.32, root)
        for x in (-2.6, -3.75):
            wheel(f"wheel_R{'L' if s > 0 else 'R'}_{x}", x, s * 0.95, 0.52, 0.5, root)
    export(os.path.join(out, "truck.glb"))


# ---------------------------------------------------------------- gantry
def build_gantry(out):
    """Overhead truss gantry with a variable message sign, spanning one carriageway (+Y side)."""
    reset()
    root = empty("gantry")
    steel = mat("gantry_steel", "#4A5561", rough=0.4, metal=0.85)
    panel = mat("vms_panel", "#07090C", rough=0.7)
    frame = mat("vms_frame", "#1E252E", rough=0.5, metal=0.5)
    led = mat("vms_led", "#F2A33A", rough=0.5, emit="#F2A33A", strength=8.0)
    span = 17.0
    for y in (0.0, span):
        for dx in (-0.5, 0.5):
            box("leg", (0.22, 0.22, 7.2), (dx, y, 3.6), steel, parent=root)
        box("footing", (1.6, 0.8, 0.3), (0, y, 0.15), frame, parent=root)
    for z in (6.6, 7.6):
        for dx in (-0.5, 0.5):
            box("chord", (0.16, span + 0.4, 0.16), (dx, span / 2, z), steel, parent=root)
    n = 14
    for i in range(n + 1):  # zig-zag web members
        y0 = i * span / n
        box("strut", (1.0, 0.08, 0.08), (0, y0, 6.6 if i % 2 else 7.6), steel, parent=root)
        d = box("diag", (0.08, math.hypot(span / n, 1.0), 0.08), (0.5, y0 + span / n / 2, 7.1), steel, parent=root)
        d.rotation_euler[0] = (1 if i % 2 else -1) * math.atan2(1.0, span / n)
        if i == n:
            d.hide_set(True)
            bpy.data.objects.remove(d)
    box("vms_frame", (0.3, 7.4, 2.2), (-0.7, span / 2 + 1.5, 6.0), frame, bevel=0.03, parent=root)
    box("vms_panel", (0.05, 7.0, 1.9), (-0.86, span / 2 + 1.5, 6.0), panel, parent=root)
    # LED message: "FOG AHEAD" over "40 km/h", as mesh text facing -X (towards approaching traffic)
    for txt, z, size in (("FOG AHEAD", 6.45, 0.62), ("SLOW 40 km/h", 5.6, 0.62)):
        bpy.ops.object.text_add(location=(-0.9, span / 2 + 1.5, z))
        t = bpy.context.active_object
        t.data.body = txt
        t.data.size = size
        t.data.align_x = "CENTER"
        t.data.align_y = "CENTER"
        t.data.extrude = 0.01
        t.rotation_euler = (math.pi / 2, 0, -math.pi / 2)
        bpy.ops.object.convert(target="MESH")
        t.data.materials.clear()
        t.data.materials.append(led)
        t.name = "vms_text"
        t.parent = root
    export(os.path.join(out, "gantry.glb"))


# ---------------------------------------------------------------- HDRI
def build_hdri(out):
    """A 2 AM foggy-expressway environment: near-black sky, sodium glow along the horizon."""
    reset()
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 48
    scene.cycles.device = "CPU"
    scene.render.resolution_x, scene.render.resolution_y = 1024, 512
    scene.render.image_settings.file_format = "HDR"
    world = bpy.data.worlds.new("night")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes["Background"]
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    nt.links.new(tc.outputs["Generated"], sep.inputs[0])
    nt.links.new(sep.outputs["Z"], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], bg.inputs["Color"])
    els = ramp.color_ramp.elements
    els[0].position, els[0].color = 0.40, (0.004, 0.005, 0.006, 1)
    els[1].position, els[1].color = 0.80, (0.003, 0.004, 0.006, 1)
    mid = els.new(0.50)
    mid.color = (0.06, 0.035, 0.012, 1)  # sodium haze on the horizon
    glow = els.new(0.56)
    glow.color = (0.02, 0.018, 0.016, 1)
    bg.inputs["Strength"].default_value = 1.0
    lampm = mat("lamp_hdri", "#F2A33A", emit="#F2A33A", strength=40.0)
    for i in range(18):  # two rows of distant lamps receding along the road axis
        for sgn in (-1, 1):
            x = sgn * (12 + i * 14)
            bpy.ops.mesh.primitive_uv_sphere_add(radius=0.5, location=(x, 0, 10))
            bpy.context.active_object.data.materials.append(lampm)
    ground = mat("ground_hdri", "#0B0D10", rough=0.9)
    bpy.ops.mesh.primitive_plane_add(size=600, location=(0, 0, 0))
    bpy.context.active_object.data.materials.append(ground)
    bpy.ops.object.camera_add(location=(0, 0, 1.6), rotation=(math.pi / 2, 0, 0))
    cam = bpy.context.active_object
    cam.data.type = "PANO"
    cam.data.panorama_type = "EQUIRECTANGULAR"
    scene.camera = cam
    vol = bpy.data.materials.new("fog")
    vol.use_nodes = True
    vn = vol.node_tree
    vn.nodes.remove(vn.nodes["Principled BSDF"])
    pv = vn.nodes.new("ShaderNodeVolumePrincipled")
    pv.inputs["Density"].default_value = 0.012
    pv.inputs["Color"].default_value = (0.8, 0.82, 0.85, 1)
    vn.links.new(pv.outputs[0], vn.nodes["Material Output"].inputs["Volume"])
    bpy.ops.mesh.primitive_cube_add(size=400, location=(0, 0, 40))
    bpy.context.active_object.data.materials.append(vol)
    scene.render.filepath = os.path.join(out, "night.hdr")
    bpy.ops.render.render(write_still=True)
    print("wrote", scene.render.filepath)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    out = os.path.abspath(args[0] if args else "web/public/models")
    os.makedirs(out, exist_ok=True)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import vehicles  # detailed car and truck (vehicles.py); the simple ones above are kept as fallbacks

    only = set(args[1:])
    for name, build in (("road", build_road), ("car", vehicles.build_car), ("truck", vehicles.build_truck),
                        ("gantry", build_gantry), ("hdri", build_hdri)):
        if not only or name in only:
            build(out)
