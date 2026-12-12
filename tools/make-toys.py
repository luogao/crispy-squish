"""Generate the game models. Run with blender -b -P tools/make-toys.py.
Optional: -- --thumb-dir public/thumbs --wechat-thumb-dir src/wechat/thumbs to rebuild both thumbnail sets.
Coordinates in the modeling functions match the exported glTF: Y up, Z towards the face.
"""

import argparse
import math
from pathlib import Path
import random
import runpy
import sys

import bmesh
import bpy
from mathutils import Vector

TAU = math.tau
UP = Vector((0, 1, 0))
OUT = Path(__file__).resolve().parents[1] / "public" / "models"
ART = OUT.parent / "art"


def lin(value):
    value /= 255
    return ((value + 0.055) / 1.055) ** 2.4 if value > 0.04045 else value / 12.92


def color(hexcode):
    return Vector([lin(int(hexcode[i : i + 2], 16)) for i in (0, 2, 4)])


def blender(v):
    return (v[0], -v[2], v[1])


def material(name, hexcode, rough=0.37, *, image=None):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color(hexcode), 1)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = mat.diffuse_color
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Coat Weight"].default_value = 0.23
    bsdf.inputs["Coat Roughness"].default_value = max(0.16, rough * 0.79)
    if image is not None:
        bitmap = mat.node_tree.nodes.new("ShaderNodeTexImage")
        bitmap.image = bpy.data.images.load(str(image), check_existing=True)
        albedo = bitmap.outputs["Color"]
        if hexcode != "FFFFFF":
            # The exporter recognizes this node as glTF's baseColorFactor.
            mix = mat.node_tree.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            a, b = [socket for socket in mix.inputs if socket.name in ("A", "B") and socket.type == "RGBA"]
            mat.node_tree.links.new(albedo, a)
            b.default_value = mat.diffuse_color
            albedo = next(socket for socket in mix.outputs if socket.type == "RGBA")
        mat.node_tree.links.new(albedo, bsdf.inputs["Base Color"])
    return mat


def mesh(name, points, faces, mat, normals=None, origin=None):
    # Keep node origins on each chip, so that its rotation after breaking is local.
    org = sum(points, Vector()) / len(points) if origin is None else Vector(origin)
    geo = bpy.data.meshes.new(name)
    geo.from_pydata([blender(p - org) for p in points], [], faces)
    geo.update()
    geo.polygons.foreach_set("use_smooth", [True] * len(geo.polygons))
    if normals:
        geo.normals_split_custom_set_from_vertices([blender(v) for v in normals])
    geo.materials.append(mat)
    obj = bpy.data.objects.new(name, geo)
    bpy.context.collection.objects.link(obj)
    obj.location = blender(org)
    return obj


def sphere_grid(lat, lon):
    pts = [Vector((0, -1, 0))]
    for row in range(1, lat):
        pitch = math.pi * (row / lat - 0.5)
        for col in range(lon):
            angle = TAU * col / lon
            pts.append(
                Vector(
                    (
                        math.cos(pitch) * math.cos(angle),
                        math.sin(pitch),
                        math.cos(pitch) * math.sin(angle),
                    )
                )
            )
    north = len(pts)
    pts.append(Vector((0, 1, 0)))
    faces = []
    for i in range(lon):
        j = (i + 1) % lon
        faces.append((0, 1 + i, 1 + j))
        for k in range(lat - 2):
            a = 1 + k * lon
            faces.append((a + i, a + i + lon, a + j + lon, a + j))
        a = north - lon
        faces.append((a + i, north, a + j))
    return pts, faces


def rounded_coord(value, exponent):
    return math.copysign(abs(value) ** exponent, value)


def sea_slug(q):
    x, y, z = q
    # A wavy mantle runs all the way around the animal and narrows into the tail.
    angle = math.atan2(x, z)
    skirt = math.exp(-((y + 0.40) / 0.27) ** 2)
    wave = math.cos(9 * angle + 0.65 * math.sin(2 * angle))
    width = (0.99 + 0.13 * z) * (1 + skirt * (0.28 + 0.068 * wave))
    return Vector((x * width, 0.66 + 0.66 * y + 0.074 * wave * skirt,
                   1.09 * z * (1 + 0.09 * skirt) + 0.11 * (1 - y) * z))


def loaf(q):
    x, y, z = q
    # Broad cheeks at the front, a gently domed back and a flat sitting pose.
    return Vector((0.99 * rounded_coord(x, 0.77) * (1 - 0.09 * y),
                   0.81 + 0.78 * rounded_coord(y, 0.79) + 0.038 * z,
                   1.14 * rounded_coord(z, 0.76) * (1 - 0.09 * y)))


def rain_frog(q):
    x, y, z = q
    cheeks = 1.04 + 0.12 * z - 0.13 * y
    return Vector((1.16 * x * cheeks, 0.63 + 0.62 * y, 0.88 * z * (1 - 0.12 * y)))


def mandarin(q):
    x, y, z = q
    radius = math.hypot(x, z)
    # Gentle grooves radiate from the calyx on a low, oblate fruit.
    lobes = 1 + 0.016 * math.cos(9 * math.atan2(z, x) + 0.35) * (0.35 + 0.65 * y*y)
    height = 0.79 + 0.77*y - 0.19 * max(0, y)**14 + 0.065 * max(0, -y)**12
    height += 0.025 * radius * max(0, y)**4 * math.cos(9 * math.atan2(z, x) + 0.35)
    return Vector((1.10*x*lobes, height, 1.04*z*lobes))


def peach(q):
    x, y, z = q
    # The suture runs from the top cleft down the front of the fruit to its point.
    seam_x = x - 0.10*(1-y*y) + 0.05*y
    cleft = math.exp(-(seam_x / 0.155)**2)
    shoulder = 1 + 0.19*y - 0.09*max(0, -y)**2
    height = 1.02 + 1.01*y - 0.20*max(0, y)**9
    height -= 0.10 * cleft * max(0, y)**2
    return Vector((1.04*x*shoulder + 0.09*max(0, -y)**2,
                   height + 0.028*x, 0.98*z*shoulder*(1 - 0.115*cleft)))


def strawberry(q):
    x, y, z = q
    # Broad shoulders and tapered blossom end, with a slight natural lean.
    shoulder = 0.93 + 0.31*y - 0.085*max(0, -y)**2
    height = 1.14 + 1.13*y - 0.21*max(0, y)**5
    return Vector((x*shoulder + 0.06*(1-y)**2, height + 0.035*x, 0.86*z*shoulder))


FRUIT_BODIES = {"mandarin": mandarin, "peach": peach, "strawberry": strawberry}
BODIES = {"berry": sea_slug, "custard": loaf, "matcha": rain_frog, **FRUIT_BODIES}


def tangent_axes(normal):
    right = UP.cross(normal)
    if right.length < 0.001:
        right = Vector((1, 0, 0))
    right.normalize()
    return right, normal.cross(right).normalized()


def skin_normal(body, q):
    a, b = tangent_axes(q)
    h = 0.00035
    da = body((q + h * a).normalized()) - body((q - h * a).normalized())
    db = body((q + h * b).normalized()) - body((q - h * b).normalized())
    return da.cross(db).normalized()


def spherical_uv(q):
    # Put the wrap seam on the back. The same direction maps to the same texel
    # on the intact shell, each breakable chip, and its unbroken neighbours.
    return 0.5 + math.atan2(q.x, q.z) / TAU, 0.5 + math.asin(max(-1, min(1, q.y))) / math.pi


def ellipsoid(name, center, radii, mat, basis=None, tweak=None, resolution=(16, 28)):
    directions, faces = sphere_grid(*resolution)
    o = Vector(center)
    if basis is None:
        basis = (Vector((1, 0, 0)), UP, Vector((0, 0, 1)))
    out = []
    for d in directions:
        u = tweak(d) if tweak else d
        out.append(o + sum((v * k * r for v, k, r in zip(basis, u, radii)), Vector()))
    obj = mesh("Feature_" + name, out, faces, mat, origin=o)
    add_uvs(obj, [spherical_uv(d) for d in directions])
    return obj


def voronoi_regions(count):
    # Outward normals of the spherical Delaunay hull give exact shared cell corners.
    rng = random.Random(9918)
    seeds = []
    for i in range(count):
        h = 1 - 2 * (i + 0.5 + rng.uniform(-0.22, 0.22)) / count
        phi = i * math.pi * (3 - math.sqrt(5)) + rng.uniform(-0.12, 0.12)
        r = math.sqrt(1 - h * h)
        seeds.append(Vector((r * math.cos(phi), h, r * math.sin(phi))))
    bm = bmesh.new()
    verts = [bm.verts.new(s) for s in seeds]
    bm.verts.index_update()
    bmesh.ops.convex_hull(bm, input=verts)
    bm.normal_update()
    corners = [[] for _ in seeds]
    for face in bm.faces:
        normal = face.normal.copy()
        if normal.dot(face.verts[0].co) < 0:
            normal.negate()
        for v in face.verts:
            corners[v.index].append(normal)
    bm.free()
    for seed, polygon in zip(seeds, corners):
        a, b = tangent_axes(seed)
        polygon.sort(key=lambda v: math.atan2(v.dot(b), v.dot(a)))
        yield seed, polygon


def warp(v):
    # Shared bending on both sides of an edge gives naturally wandering crack paths.
    x, y, z = v
    return (
        v
        + Vector(
            (
                0.044 * math.sin(6 * y + 7 * z),
                0.031 * math.sin(8 * z - 6 * x),
                0.034 * math.sin(8 * x + 3 * y),
            )
        )
    ).normalized()


def add_uvs(obj, coords):
    data = obj.data
    texture = data.uv_layers.new(name="Coating")
    for face in data.polygons:
        uvs = [coords[data.loops[j].vertex_index] for j in face.loop_indices]
        back_seam = max(u for u, _ in uvs) - min(u for u, _ in uvs) > 0.5
        for j, (u, v) in zip(face.loop_indices, uvs):
            texture.data[j].uv = (u + 1 if back_seam and u < 0.5 else u, v)


def secret_filling(body, center, core, kind):
    # Colour and relief share the core's UVs. The revealed design follows the
    # same persistent dents as the filling and stays below the unbroken coating.
    name = kind
    relief = bpy.data.images.load(str(Path(__file__).parent / "sculpts" / (name + "-relief.png")))
    relief.colorspace_settings.name = "Non-Color"
    width, height = relief.size
    samples = relief.pixels[:]
    unit, faces = sphere_grid(50, 92)
    texcoords = [spherical_uv(q) for q in unit]
    points = []
    base = 0.82
    for q, (u, v) in zip(unit, texcoords):
        x = round(u * width - 0.5) % width
        y = max(0, min(height - 1, round(v * height - 0.5)))
        radius = base + (0.955 - base) * samples[(y * width + x) * 4]
        points.append(center + (body(q) - center) * radius)
    obj = mesh("Core_Body", points, faces, core, origin=center)
    add_uvs(obj, texcoords)


def make_shell(body, shell, core, *, kind, section=None, count=54, parent=None):
    center = (body(UP) + body(-UP)) * 0.5
    parasol = section == "Parasol"
    thickness = 0.020 if parasol else 0.035
    skin_index = {}
    skin_points, skin_normals, skin_uvs, skin_faces = [], [], [], []

    for piece, (seed, corners) in enumerate(voronoi_regions(count)):
        points, normals, faces, keys, edge = [], [], [], {}, []
        texcoords, skin_vertices = [], []

        def vert(q):
            q = warp(q.normalized())
            key = tuple(round(c, 5) for c in q)
            if key not in keys:
                if key not in skin_index:
                    skin_index[key] = len(skin_points)
                    skin_points.append(body(q))
                    skin_normals.append(skin_normal(body, q))
                    skin_uvs.append(spherical_uv(q))
                shared = skin_index[key]
                keys[key] = len(points)
                points.append(skin_points[shared])
                normals.append(skin_normals[shared])
                texcoords.append(skin_uvs[shared])
                skin_vertices.append(shared)
            return keys[key]

        n = 6
        for k, left in enumerate(corners):
            right = corners[(k + 1) % len(corners)]
            rows = []
            for i in range(n + 1):
                row = []
                for j in range(i + 1):
                    q = ((n - i) * seed + (i - j) * left + j * right) / n
                    row.append(vert(q))
                rows.append(row)
            for i in range(n):
                for j in range(i + 1):
                    faces.append((rows[i][j], rows[i + 1][j], rows[i + 1][j + 1]))
                    if j < i:
                        faces.append((rows[i][j], rows[i + 1][j + 1], rows[i][j + 1]))
            edge.extend(rows[-1][:-1])

        # Draw these very triangles in the intact shell. Keep the chip's side
        # walls and cut interior out of the joined surface.
        skin_faces.extend(tuple(skin_vertices[i] for i in face) for face in faces)

        # The shared outer normals keep the untouched toy smooth. Independent
        # duplicate vertices on the cut edge give the freed wafer a crisp lip.
        outer_vertex_count = len(points)
        inner = []
        for j, i in enumerate(edge):
            ii = edge[(j + 1) % len(edge)]
            lip = (points[ii] - points[i]).cross(normals[i]).normalized()
            a = len(points)
            for idx, depth in ((i, 0), (ii, 0), (ii, thickness), (i, thickness)):
                points.append(points[idx] - normals[idx] * depth)
                normals.append(lip)
                u, v = texcoords[idx]
                texcoords.append((u, v - depth * 0.2))
            faces.append((a, a + 3, a + 2, a + 1))
            inner.append(a + 3)
        # Independent, gently convex interior, visible when the shell curls up.
        origin = body(warp(seed))
        middle = len(points)
        points.append(origin - skin_normal(body, warp(seed)) * (thickness * 1.2))
        normals.append(-skin_normal(body, warp(seed)))
        texcoords.append(spherical_uv(warp(seed)))
        for j, i in enumerate(inner):
            faces.append((middle, inner[(j + 1) % len(inner)], i))
        if kind in FRUIT_BODIES:
            # The face is printed on the outside only. Lip and underside
            # vertices are separate and all sample an unprinted candy colour.
            texcoords[outer_vertex_count:] = [(0.125, 0.40)] * (len(points) - outer_vertex_count)
        prefix = "Shell_Parasol_" if parasol else "Shell_"
        obj = mesh(f"{prefix}{piece:03d}", points, faces, shell, normals, origin=origin)
        add_uvs(obj, texcoords)
        # Exterior, outer edge, and inset face use a shared batched draw.
        cut = [0.] * outer_vertex_count + [1., 1., 2., 2.] * len(edge) + [2.]
        for idx in edge:
            cut[idx] = -1.  # Distance from the real fracture edge in the adjacent triangles.
        obj.data.attributes.new("_CUT", "FLOAT", "POINT").data.foreach_set("value", cut)

    intact = mesh("Coating_" + (section or "Intact"), skin_points, skin_faces,
                  shell, skin_normals, origin=center)
    add_uvs(intact, skin_uvs)
    if parent is not None:
        intact.parent = parent

    if kind == "peach":
        sculpt_fox = runpy.run_path(str(Path(__file__).parent / "sculpts/candy_fox.py"))["sculpt_fox"]
        bpy.context.view_layer.update()
        sculpt_fox(mesh, sphere_grid, add_uvs, blender, intact, center, core)
        return
    if not parasol:
        secret_filling(body, center, core, kind)
        return

    unit, faces = sphere_grid(38, 74)
    scale = 0.915
    pts = [center + (body(q) - center) * scale for q in unit]
    filling = mesh("Core_" + (section or "Body"), pts, faces, core, origin=center)
    add_uvs(filling, [spherical_uv(q) for q in unit])


def detail_curve(name, guide, mat, radius):
    """Round, tapered cubic-detail stroke through a sampled spatial guide."""
    count, sides = 22, 8
    pts, faces = [], []
    for i in range(count + 1):
        t = i / count
        p = guide(t)
        tangent = (guide(min(1, t + 0.002)) - guide(max(0, t - 0.002))).normalized()
        a, b = tangent_axes(tangent)
        r = radius * (0.07 + 0.93 * math.sin(math.pi * t) ** 0.42)
        for j in range(sides):
            angle = TAU * j / sides
            pts.append(p + r * (math.cos(angle) * a + math.sin(angle) * b))
        if i:
            for j in range(sides):
                k = (j + 1) % sides
                a0, a1 = (i - 1) * sides, i * sides
                faces.append((a0 + j, a0 + k, a1 + k, a1 + j))
    faces.extend([tuple(reversed(range(sides))), tuple(range(count * sides, (count + 1) * sides))])
    return mesh("Feature_" + name, pts, faces, mat)


def patch_point(body, longitude, height):
    # Positions follow the modeled surface, including the lower frill.
    ring = math.sqrt(1 - height * height)
    q = Vector((math.sin(longitude) * ring, height, math.cos(longitude) * ring))
    n = skin_normal(body, q)
    a, b = tangent_axes(n)
    return body(q), (a, b, n)


def sticker(name, body, angle, y, scale, mat, lift=0.008):
    p, basis = patch_point(body, angle, y)
    return ellipsoid(name, p + basis[2] * lift, scale, mat, basis, resolution=(10, 20))


def tilted(sign, lean):
    up = Vector((sign * math.sin(lean), math.cos(lean), 0))
    return (Vector((up.y, -up.x, 0)), up, Vector((0, 0, 1)))


def sea_slug_details(shell, cream, eye, pink):
    # Two clubbed rhinophores at the front and the feathered gill rosette on the back.
    for side in (-1, 1):
        base = Vector((side * 0.43, 1.27, 0.40))
        basis = tilted(side, 0.27 if side == 1 else 0.45)
        ellipsoid(f"Rhinophore_{side}", base, (0.12, 0.30, 0.12), cream, basis)
        ellipsoid(f"BerryClub_{side}", base + basis[1] * 0.23, (0.157, 0.235, 0.142),
                  shell, basis, tweak=lambda d: (d.x * (0.83 + 0.17 * d.y), d.y, d.z))
        sticker(f"Eye_{side}", sea_slug, side * 0.35, 0.25, (0.070, 0.090, 0.043), eye)
        sticker(f"EyeLight_{side}", sea_slug, side * 0.35 - 0.017, 0.29,
                (0.017, 0.018, 0.010), cream, 0.044)
        sticker(f"Blush_{side}", sea_slug, side * 0.63, 0.083,
                (0.115, 0.045, 0.014), pink)
    def smile(t):
        p, (_, _, n) = patch_point(sea_slug, (t - 0.5) * 0.20, 0.18 - 0.052 * math.sin(math.pi * t))
        return p + n * 0.015
    detail_curve("CurledSmile", smile, eye, 0.014)
    for i, direction in enumerate(((-0.40, 0.81, -0.42), (0.21, 0.78, -0.55), (0.63, 0.75, -0.04))):
        d = Vector(direction).normalized()
        a, b = tangent_axes(d)
        ellipsoid(f"GillPlume_{i}", Vector((0, 1.05, -0.59)) + d * 0.20,
                  (0.125, 0.29, 0.08), cream, (a, d, -b),
                  tweak=lambda p: (p.x * (1 + 0.13 * math.cos(12 * p.y)), p.y, p.z))


def capybara_details(shell, cream, eye):
    golden = material("Biscuit muzzle", "E9B880", 0.5)
    dark = material("Toasted ear inset", "AA6447", 0.54)
    for side in (-1, 1):
        axis = tilted(side, 0.44)
        ear = Vector((side * 0.62, 1.51, 0.14))
        ellipsoid(f"LoafEar_{side}", ear, (0.155, 0.225, 0.107), shell, axis)
        ellipsoid(f"EarInset_{side}", ear + Vector((0, 0.034, 0.077)),
                  (0.084, 0.13, 0.045), dark, axis, resolution=(10, 18))
        def sleepy_eye(t, side=side):
            p, (_, _, n) = patch_point(loaf, side * (0.42 + 0.26 * t),
                                       0.38 - 0.035 * math.sin(t * math.pi))
            return p + n * 0.019
        detail_curve(f"SleepyEye_{side}", sleepy_eye, eye, 0.028)
        for z in (-0.57, 0.75):
            ellipsoid(f"Paw_{side}_{z}", (side * 0.63, 0.17, z),
                      (0.225, 0.146, 0.28), golden)
    # A capybara's long, blunt muzzle is visible in profile as well as from the front.
    ellipsoid("BluntMuzzle", (0, 0.78, 1.07), (0.49, 0.30, 0.26), golden,
              tweak=lambda d: tuple(rounded_coord(v, 0.82) for v in d))
    for side in (-1, 1):
        ellipsoid(f"Nostril_{side}", (side * 0.196, 0.89, 1.309), (0.056, 0.029, 0.015),
                  eye, tilted(side, -0.3), resolution=(8, 14))
    detail_curve("Philtrum", lambda t: Vector((0, 0.81 - 0.14 * t, 1.334 - 0.014 * t)), dark, 0.014)
    for side in (-1, 1):
        detail_curve(f"Lip_{side}", lambda t, side=side: Vector((side * t * 0.22,
                     0.68 - 0.028 * math.sin(math.pi * t), 1.322 - 0.030 * t * t)), dark, 0.014)
    ellipsoid("MilkTooth", (-0.04, 0.646, 1.312), (0.039, 0.036, 0.016), cream,
              tweak=lambda d: tuple(rounded_coord(v, 0.65) for v in d), resolution=(8, 12))


def frog_details(cream, eye, pink):
    moss = material("Tea green", "A3C989", 0.44)
    toe = material("Pistachio toes", "C6D69A", 0.53)
    for side in (-1, 1):
        socket = Vector((side * 0.59, 1.10, 0.41))
        ellipsoid(f"EyeMound_{side}", socket, (0.33, 0.34, 0.25), moss)
        ellipsoid(f"EyeRim_{side}", socket + Vector((0, 0.036, 0.198)),
                  (0.212, 0.210, 0.073), cream)
        ellipsoid(f"Pupil_{side}", socket + Vector((0, 0.045, 0.252)),
                  (0.124, 0.108, 0.040), eye)
        ellipsoid(f"EyeLight_{side}", socket + Vector((-0.04, 0.082, 0.288)),
                  (0.029, 0.026, 0.008), cream, resolution=(8, 14))
        sticker(f"Cheek_{side}", rain_frog, side * 0.68, 0.07, (0.132, 0.054, 0.018), pink)
        ellipsoid(f"FoldedLeg_{side}", (side * 0.99, 0.31, -0.16),
                  (0.30, 0.24, 0.48), moss)
        for i in range(3):
            ellipsoid(f"Toe_{side}_{i}", (side * (0.72 + i * 0.11), 0.12,
                                           0.61 + 0.08 * math.sin(i * math.pi * 0.5)),
                      (0.088, 0.064, 0.175), toe, resolution=(8, 16))
    def smile(t):
        p, (_, _, n) = patch_point(rain_frog, (t - 0.5) * 1.14, 0.10 + 0.16 * (2 * t - 1) ** 2)
        return p + n * 0.016
    detail_curve("WideSmile", smile, eye, 0.018)



# The thin brim is a closed surface, with its own edible filling and peelable chips.
# Tilt it behind the frog's eyes so the lower rim is visible from the front.
def parasol(q):
    tilt = -0.17
    x = 1.01 * (q.x * (1 - 0.12 * max(0, q.y)) - 0.10 * max(0, q.y))
    y = q.y * (0.49 if q.y > 0 else 0.14)
    z = 0.74 * q.z * (1 - 0.12 * max(0, q.y))
    return Vector((-0.13 + x * math.cos(tilt) + y * math.sin(tilt),
                   1.417 - x * math.sin(tilt) + y * math.cos(tilt), -0.25 + z))


def fruit_leaf(name, origin, angle, length, width, lift, arch, mat):
    # A folded blade has a ridge and a visible underside when the toy is turned.
    outward = Vector((math.cos(angle), 0, math.sin(angle)))
    side = Vector((-outward.z, 0, outward.x))
    points = [origin.copy()]
    faces = []
    sections = 13
    for j in range(1, sections):
        t = j / sections
        breadth = width * math.sin(t * math.pi)**0.78 * (1 - 0.18*t)
        ridge = origin + length*t*outward + 0.10*length*t*t*side
        ridge += (lift*t + arch*math.sin(t*math.pi))*UP
        points.extend((ridge + breadth*(side - 0.44*UP), ridge, ridge - breadth*(side + 0.73*UP),
                       ridge - 0.035*math.sin(t*math.pi)*UP))
        row = len(points) - 4
        for k in range(4):
            nxt = (k + 1) % 4
            if j == 1:
                faces.append((0, row + k, row + nxt))
            else:
                faces.append((row-4 + k, row + k, row + nxt, row-4 + nxt))
    tip = len(points)
    points.append(origin + length*outward + 0.10*length*side + lift*UP)
    for k in range(4):
        faces.append((tip-4 + k, tip, tip-4 + (k + 1) % 4))
    return mesh("Feature_" + name, points, faces, mat)


def fruit_details(kind):
    top = FRUIT_BODIES[kind](UP)
    if kind == "strawberry":
        green = material("Strawberry calyx", "83BC73", 0.62)
        for k in range(7):
            angle = TAU*k/7 + 0.15
            length = 0.53 + 0.08*math.cos(2*angle)
            fruit_leaf(f"Sepal_{k}", top + 0.045*UP, angle, length, 0.100,
                       -0.105 + 0.10*math.sin(3*angle), 0.085, green)
        detail_curve("StrawberryStem", lambda t: top + Vector((0.11*t, 0.02 + 0.21*t, -0.07*t*t)), green, 0.052)
    elif kind == "mandarin":
        green = material("Mandarin leaf", "87BC7C", 0.63)
        sepals = material("Citrus calyx", "ADBF75", 0.62)
        for k in range(5):
            fruit_leaf(f"Calyx_{k}", top + 0.010*UP, TAU*k/5 + 0.4, 0.225, 0.062, 0.057, 0.025, sepals)
        detail_curve("MandarinStem", lambda t: top + Vector((0.085*t, 0.21*t, -0.045*t)), sepals, 0.047)
        fruit_leaf("CitrusLeaf", top + Vector((0.075, 0.175, -0.042)), -0.28, 0.84, 0.185, 0.10, 0.14, green)
    else:
        stalk = material("Pear drop stem", "C2CB79", 0.48)
        mint = material("Mint candy leaf", "89D59A", 0.48)
        vein = material("Mint piping", "DCE5A3", 0.55)
        def peach_stem(t):
            # The stem and leaf leave together with the supporting chip.
            u = 1.6*t - 0.6
            return top + Vector((-0.075*u, 0.02 + 0.28*u, -0.045*max(0, u)**2))
        detail_curve("PeachStem", peach_stem, stalk, 0.053)
        # A single puffed mint leaf, molded in relief on both sides.
        along = Vector((0.89, 0.44, -0.10)).normalized()
        across = Vector((-0.40, 0.78, -0.42))
        normal = along.cross(across).normalized()
        across = normal.cross(along).normalized()
        base = peach_stem(.88)
        middle = base + along * .26
        def leaf_outline(d):
            return (d.x, d.y * (1 + .32*d.x) + .20 * (1-d.x*d.x), d.z)
        ellipsoid("MintLeaf", middle, (.275, .115, .041), mint,
                  (along, across, normal), leaf_outline)
        def vein_line(t):
            u = -0.92 + 1.7*t
            arch = 1 - u*u
            return middle + along*(.275*u) + across*(.018*arch) + normal*(.041*math.sqrt(arch))
        detail_curve("LeafVein", vein_line, vein, .006)


def features(kind, shell):
    if kind in FRUIT_BODIES:
        fruit_details(kind)
        return
    eye = material("Dark chocolate", "3C2928", 0.34)
    cream = material("Milk ivory", "FFEDD3", 0.44)
    blush = material("Guava glaze", "F39198" if kind == "berry" else "EDAE89", 0.50)
    if kind == "berry":
        sea_slug_details(shell, cream, eye, blush)
    elif kind == "custard":
        capybara_details(shell, cream, eye)
    else:
        frog_details(cream, eye, blush)


def anchor_features():
    # Each modeled decoration belongs to a particular body chip. Group the
    # parts of a layered decoration so a pupil cannot outlive its eye mound.
    features = {o.name.removeprefix("Feature_"): o for o in bpy.context.scene.objects
                if o.name.startswith("Feature_")}
    chips = [o for o in bpy.context.scene.objects if o.name.removeprefix("Shell_").isdigit()
             and o.name.startswith("Shell_")]
    for name, obj in features.items():
        part, _, suffix = name.partition("_")
        side = suffix.split("_")[0]
        if part in ("Nostril", "Philtrum", "Lip", "MilkTooth"):
            anchor = features["BluntMuzzle"]
        elif part == "EarInset":
            anchor = features["LoafEar_" + side]
        elif part in ("EyeRim", "Pupil") or (part == "EyeLight" and "EyeMound_" + side in features):
            anchor = features["EyeMound_" + side]
        elif part in ("EyeLight", "BerryClub", "Toe"):
            base = {"EyeLight": "Eye", "BerryClub": "Rhinophore", "Toe": "FoldedLeg"}[part]
            anchor = features[base + "_" + side]
        elif part in ("MintLeaf", "LeafVein"):
            anchor = features["PeachStem"]
        elif part in ("Sepal", "Calyx", "CitrusLeaf"):
            anchor = features["StrawberryStem" if part == "Sepal" else "MandarinStem"]
        else:
            anchor = obj
        nearest = min(chips, key=lambda chip: (chip.location - anchor.location).length_squared)
        obj["shellAnchor"] = nearest.name


def studio_preview(preview, thumbnail, wechat_thumbnail, kind):
    scene = bpy.context.scene
    # Both representations are present in the exported asset. Studio views use
    # only the continuous coating, just like the game's unbroken toy.
    for obj in scene.objects:
        if obj.name.startswith("Shell_"):
            obj.hide_render = True
    toy_points = [
        obj.matrix_world @ v.co
        for obj in scene.objects if obj.type == "MESH" and not obj.hide_render
        for v in obj.data.vertices
    ]
    scene.world = bpy.data.worlds.new("Studio light")
    # Keep the hand-coloured candy bands legible on 40px shelf thumbnails.
    scene.view_settings.view_transform = "Khronos PBR Neutral"
    scene.view_settings.exposure = 0.30
    scene.world.color = (0.80, 0.80, 0.80)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    scene.render.film_transparent = False

    def light(name, loc, power, size, target):
        data = bpy.data.lights.new(name, "AREA")
        data.energy = power
        data.shape = "DISK"
        data.size = size
        obj = bpy.data.objects.new(name, data)
        scene.collection.objects.link(obj)
        obj.location = blender(Vector(loc))
        obj.rotation_euler = (
            (Vector(blender(Vector(target))) - obj.location).to_track_quat("-Z", "Y").to_euler()
        )

    bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -0.012))
    floor = bpy.context.object
    floor.data.materials.append(material("Vanilla cyclorama", "E9C8B9", 0.7))
    light("Window", (-3, 5, 5), 300, 4, (0, 0.8, 0))
    light("Fill", (3, 3, 2), 150, 3, (0, 1, 0))
    light("Rim", (1, 3, -3), 250, 3, (0, 1, 0))
    data = bpy.data.cameras.new("Studio")
    data.type = "ORTHO"
    data.ortho_scale = 3.5
    cam = bpy.data.objects.new("Studio", data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    cam.location = blender(Vector((1.6, 2.7, 7)))
    target = Vector(blender(Vector((0, 1.03, 0))))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.resolution_x = 600
    scene.render.resolution_y = 460
    scene.render.resolution_percentage = 100
    if preview:
        scene.render.filepath = str(preview)
        bpy.ops.render.render(write_still=True)
    if thumbnail or wechat_thumbnail:
        # Center the full silhouette, including the rhinophores, feet or mushroom brim.
        floor.hide_render = True
        scene.render.film_transparent = True
        orientation = cam.rotation_euler.to_quaternion()
        right, up = orientation @ Vector((1, 0, 0)), orientation @ Vector((0, 1, 0))
        spans = []
        for axis in (right, up):
            offsets = [(p - target).dot(axis) for p in toy_points]
            low, high = min(offsets), max(offsets)
            spans.append(high - low)
            cam.location += axis * (low + high) * 0.5
        data.ortho_scale = max(spans) / 0.88
        scene.render.resolution_x = 256
        scene.render.resolution_y = 256
        scene.cycles.samples = 32
        scene.render.image_settings.file_format = "WEBP"
        scene.render.image_settings.color_mode = "RGBA"
        scene.render.image_settings.quality = 94
        bpy.ops.render.render()
        render = bpy.data.images["Render Result"]
        if thumbnail:
            render.save_render(str(thumbnail), scene=scene)
        if wechat_thumbnail:
            # Mini-game cards display this image at roughly 40 CSS pixels.
            scene.render.resolution_percentage = 50
            scene.render.image_settings.file_format = "PNG"
            scene.render.image_settings.color_depth = "8"
            scene.render.filepath = str(wechat_thumbnail)
            bpy.ops.render.render(write_still=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--toy", choices=BODIES)
    parser.add_argument("--preview-dir", type=Path)
    parser.add_argument("--thumb-dir", type=Path)
    parser.add_argument("--wechat-thumb-dir", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
    OUT.mkdir(parents=True, exist_ok=True)
    for kind in ([args.toy] if args.toy else BODIES):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        shell = material("Candy coating", "FFFFFF", 0.44, image=ART / (kind + ".jpg"))
        filling_image = "peach-fox.jpg" if kind == "peach" else kind + "-secret.jpg"
        core = material("Soft filling", "FFFFFF", 0.57, image=ART / filling_image)
        if kind == "matcha":
            intact = bpy.data.objects.new("Coating_Intact", None)
            bpy.context.collection.objects.link(intact)
            make_shell(rain_frog, shell, core, kind=kind, section="Body", count=36, parent=intact)
            cap_filling = material("Pistachio parasol cream", "D8E9A2", 0.55)
            make_shell(parasol, shell, cap_filling, kind=kind, section="Parasol", count=18, parent=intact)
            # A permanent soft stalk overlaps both fillings; its own section keeps
            # a pinch on the stalk from peeling a distant body or parasol chip.
            unit, faces = sphere_grid(20, 32)
            stem_center = Vector((-.075, 1.155, -.18))
            stalk = [stem_center + Vector((.165*q.x - .024*q.y, .565*q.y, .16*q.z))
                     for q in unit]
            mesh("Core_Stem", stalk, faces, material("Mint lotus stalk", "A6CD87", .57), origin=stem_center)
        else:
            make_shell(BODIES[kind], shell, core, kind=kind)
        features(kind, shell)
        anchor_features()
        bpy.ops.export_scene.gltf(
            filepath=str(OUT / (kind + ".glb")),
            export_format="GLB",
            export_yup=True,
            export_extras=True,
            export_attributes=True,
            export_animations=False,
            export_texcoords=True,
        )
        if args.preview_dir or args.thumb_dir or args.wechat_thumb_dir:
            for folder in (args.preview_dir, args.thumb_dir, args.wechat_thumb_dir):
                if folder:
                    folder.mkdir(parents=True, exist_ok=True)
            studio_preview(
                args.preview_dir / (kind + ".png") if args.preview_dir else None,
                args.thumb_dir / (kind + ".webp") if args.thumb_dir else None,
                args.wechat_thumb_dir / (kind + ".png") if args.wechat_thumb_dir else None,
                kind,
            )


if __name__ == "__main__":
    main()
