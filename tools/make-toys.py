"""Generate the three game models. Run with blender -b -P tools/make-toys.py.
Optional: -- --preview-dir /tmp/mochi --thumb-dir public/thumbs for studio views and thumbnails.
Coordinates in the modeling functions match the exported glTF: Y up, Z towards the face.
"""

import argparse
import math
from pathlib import Path
import random
import struct
import tempfile
import zlib

import numpy as np
import sys

import bmesh
import bpy
from mathutils import Vector

TAU = math.tau
UP = Vector((0, 1, 0))
OUT = Path(__file__).resolve().parents[1] / "public" / "models"
PALETTES = {
    "berry": ("FB9EB4", "FFD0D6", "FFF3D2"),
    "custard": ("F5AB54", "FFDF89", "FFF4BC"),
    "matcha": ("9DBF71", "CEE38B", "E9FAD7"),
}


def lin(value):
    value /= 255
    return ((value + 0.055) / 1.055) ** 2.4 if value > 0.04045 else value / 12.92


def color(hexcode):
    return Vector([lin(int(hexcode[i : i + 2], 16)) for i in (0, 2, 4)])


def blender(v):
    return (v[0], -v[2], v[1])


def material(name, hexcode, rough=0.37, *, tinted=False):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color(hexcode), 1)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = mat.diffuse_color
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Coat Weight"].default_value = 0.23
    bsdf.inputs["Coat Roughness"].default_value = max(0.16, rough * 0.79)
    if tinted:
        attr = mat.node_tree.nodes.new("ShaderNodeVertexColor")
        attr.layer_name = "Tint"
        mat.node_tree.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def mesh(name, points, faces, mat, normals=None, tints=None, origin=None):
    # Keep node origins on each chip, so that its rotation after breaking is local.
    org = sum(points, Vector()) / len(points) if origin is None else Vector(origin)
    geo = bpy.data.meshes.new(name)
    geo.from_pydata([blender(p - org) for p in points], [], faces)
    geo.update()
    geo.polygons.foreach_set("use_smooth", [True] * len(geo.polygons))
    if normals:
        geo.normals_split_custom_set_from_vertices([blender(v) for v in normals])
    if tints:
        attr = geo.color_attributes.new(name="Tint", type="BYTE_COLOR", domain="POINT")
        attr.data.foreach_set("color", [v for tint in tints for v in (*tint, 1)])
        geo.color_attributes.active_color = attr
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


def body(q):
    x, y, z = q
    stretch = max(0.0001, 1 - y * y) ** (-0.052)
    breadth = (1 - 0.14 * y) * stretch
    raw_height = 0.73 + 0.82 * y
    height = 0.5 * (raw_height + math.sqrt(raw_height * raw_height + 0.045**2))
    return Vector((1.252 * x * breadth, height, 0.891 * z * breadth * (1 + 0.025 * x)))


def tangent_axes(normal):
    right = UP.cross(normal)
    if right.length < 0.001:
        right = Vector((1, 0, 0))
    right.normalize()
    return right, normal.cross(right).normalized()


def skin_normal(q):
    a, b = tangent_axes(q)
    h = 0.00035
    da = body((q + h * a).normalized()) - body((q - h * a).normalized())
    db = body((q + h * b).normalized()) - body((q - h * b).normalized())
    return da.cross(db).normalized()


def skin_point(x, h):
    # Invert the body's height and width to place details directly on its surface.
    actual_y = (h - 0.045**2 / (4 * h) - 0.73) / 0.82
    span = (1 - 0.14 * actual_y) * max(0.0001, 1 - actual_y**2) ** (-0.052)
    dx = x / (1.252 * span)
    q = Vector((dx, actual_y, math.sqrt(max(0.00001, 1 - actual_y**2 - dx**2)))).normalized()
    return body(q), skin_normal(q)


def ellipsoid(name, center, radii, mat, basis=None, tweak=None, resolution=(16, 28)):
    directions, faces = sphere_grid(*resolution)
    o = Vector(center)
    if basis is None:
        basis = (Vector((1, 0, 0)), UP, Vector((0, 0, 1)))
    out = []
    for d in directions:
        u = tweak(d) if tweak else d
        out.append(o + sum((v * k * r for v, k, r in zip(basis, u, radii)), Vector()))
    return mesh("Feature_" + name, out, faces, mat, origin=o)


def surface_oval(name, x, h, radii, mat, lift=0):
    center, n = skin_point(x, h)
    a, b = tangent_axes(n)
    return ellipsoid(name, center + n * lift, radii, mat, basis=(a, b, n))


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


def smoothstep(a, b, x):
    t = max(0, min(1, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def caramel_texture(material):
    # Fine pigment edges need texture detail independent of fracture tessellation.
    width, height = 768, 384
    h = 1 - 2 * (np.arange(height)[:, None] + 0.5) / height
    theta = ((np.arange(width) + 0.5) / width - 0.5) * TAU
    boundary = 0.72 + 0.040 * np.sin(5 * theta) + 0.018 * np.cos(8 * theta + 0.8)
    for a, depth, spread in (
        (-0.68, 0.26, 0.17),
        (0.14, 0.16, 0.12),
        (0.89, 0.23, 0.16),
        (2.3, 0.23, 0.14),
    ):
        boundary -= depth * np.exp(-(((theta - a) / spread) ** 2))
    edge = h - boundary
    coat = np.clip(edge / 0.009 + 0.5, 0, 1)
    warm = np.clip((h + 0.8) / 1.8, 0, 1)
    color_a, color_b = np.array([244, 167, 77]), np.array([255, 220, 139])
    custard = color_a + warm[..., None] * (color_b - color_a)
    glaze = np.array([182, 96, 53]) + (0.5 + 0.5 * h[..., None]) ** 2 * np.array([27, 20, 11])
    rim = np.exp(-(((edge - 0.012) / 0.015) ** 2)) * 7
    rgb = (1 - coat[..., None]) * custard + coat[..., None] * (glaze + rim[..., None])
    pixels = np.uint8(np.clip(rgb, 0, 255))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    scanlines = b"".join(b"\0" + row.tobytes() for row in pixels)
    payload = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(scanlines, 9))
        + chunk(b"IEND", b"")
    )
    with tempfile.TemporaryDirectory() as scratch:
        path = Path(scratch) / "caramel-coating.png"
        path.write_bytes(payload)
        image = bpy.data.images.load(str(path))
        image.pack()
    texture = material.node_tree.nodes.new("ShaderNodeTexImage")
    texture.image = image
    bsdf = material.node_tree.nodes.get("Principled BSDF")
    material.node_tree.links.new(texture.outputs["Color"], bsdf.inputs["Base Color"])


def add_uvs(obj, coords):
    data = obj.data
    texture = data.uv_layers.new(name="Coating")
    for face in data.polygons:
        uvs = [coords[data.loops[j].vertex_index] for j in face.loop_indices]
        back_seam = max(u for u, _ in uvs) - min(u for u, _ in uvs) > 0.5
        for j, (u, v) in zip(face.loop_indices, uvs):
            texture.data[j].uv = (u + 1 if back_seam and u < 0.5 else u, v)


def make_shell(kind, shell, core):
    bottom, top, _ = PALETTES[kind]
    base, light = color(bottom), color(top)
    glazed = kind == "custard"
    if glazed:
        caramel_texture(shell)

    def tint(q):
        return base.lerp(light, 0.18 + 0.78 * smoothstep(-0.7, 0.98, q.y))

    center = Vector((0, 0.74, 0))
    continuous, intact_faces = sphere_grid(48, 96)
    intact = mesh(
        "Coating_Intact",
        [body(q) for q in continuous],
        intact_faces,
        shell,
        [skin_normal(q) for q in continuous],
        None if glazed else [tint(q) for q in continuous],
        origin=center,
    )
    if glazed:
        add_uvs(intact, [(0.5 + math.atan2(q.x, q.z) / TAU, 0.5 + 0.5 * q.y) for q in continuous])

    for piece, (seed, corners) in enumerate(voronoi_regions(54)):
        points, normals, tints, faces, keys, edge = [], [], [], [], {}, []
        texcoords = []

        def vert(q):
            q = warp(q.normalized())
            key = tuple(round(c, 5) for c in q)
            if key not in keys:
                keys[key] = len(points)
                points.append(body(q))
                normals.append(skin_normal(q))
                tints.append(tint(q))
                if glazed:
                    texcoords.append((0.5 + math.atan2(q.x, q.z) / TAU, 0.5 + 0.5 * q.y))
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

        # The shared outer normals keep the untouched toy smooth. Independent
        # duplicate vertices on the cut edge give the freed wafer a crisp lip.
        inner = []
        for j, i in enumerate(edge):
            ii = edge[(j + 1) % len(edge)]
            lip = (points[ii] - points[i]).cross(normals[i]).normalized()
            a = len(points)
            for idx, depth in ((i, 0), (ii, 0), (ii, 0.035), (i, 0.035)):
                points.append(points[idx] - normals[idx] * depth)
                normals.append(lip)
                if glazed:
                    texcoords.append(texcoords[idx] if not depth else (texcoords[idx][0], 0.42))
                tints.append(tints[idx] if not depth else tints[idx].lerp(color("FFF0C6"), 0.7))
            faces.append((a, a + 3, a + 2, a + 1))
            inner.append(a + 3)
        # Independent, gently convex interior, visible when the shell curls up.
        origin = body(warp(seed))
        middle = len(points)
        points.append(origin - skin_normal(warp(seed)) * 0.042)
        normals.append(-skin_normal(warp(seed)))
        tints.append(tints[0].lerp(color("FFF0C6"), 0.7))
        for j, i in enumerate(inner):
            faces.append((middle, inner[(j + 1) % len(inner)], i))
        obj = mesh(
            f"Shell_{piece:03d}", points, faces, shell, normals, None if glazed else tints, origin=origin
        )
        if glazed:
            texcoords.append((0.5, 0.42))
            add_uvs(obj, texcoords)

    unit, faces = sphere_grid(38, 74)
    pts = [center + (body(q) - center) * 0.944 for q in unit]
    mesh("Core_Body", pts, faces, core, origin=center)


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


def surface_stroke(name, guide, mat, radius, lift=0.013):
    def point(t):
        p, n = skin_point(*guide(t))
        return p + n * lift

    return detail_curve(name, point, mat, radius)


def leaves(prefix, position, radii, mat, directions):
    for i, (dx, dy, dz) in enumerate(directions):
        d = Vector((dx, dy, dz))
        d.normalize()
        a = (Vector((d.y, -d.x, 0)) if prefix == "TeaSprig" else Vector((d.z, 0, -d.x))).normalized()
        b = d.cross(a).normalized()
        # A thin pointed almond whose raised center catches a strip of light.
        ellipsoid(
            f"{prefix}_{i}",
            Vector(position) + d * radii[1] * 0.8,
            radii,
            mat,
            basis=(a, d, -b),
            tweak=lambda p: (p.x * (1 - 0.34 * abs(p.y)), p.y, p.z + 0.22 * (1 - p.y * p.y)),
        )


def bunny_ear(sign, skin, lining):
    tall = 0.98 if sign < 0 else 0.84
    anchor = -0.43 if sign < 0 else 0.46

    def path(t):
        offset = (-0.18 * t + 0.046 * t * t) if sign < 0 else (0.49 * t * t + 0.015 * t)
        return Vector((anchor + offset, 1.29 + tall * t, -0.093 + 0.062 * t - 0.10 * t * t))

    def sculpt(name, mat, start, end, width, depth, front):
        directions, faces = sphere_grid(28, 28)
        out = []
        for d in directions:
            t = 0.5 + 0.5 * d.y
            u = start + (end - start) * t
            p = path(u)
            tangent = (path(min(1, u + 0.001)) - path(max(0, u - 0.001))).normalized()
            a = Vector((tangent.y, -tangent.x, 0)).normalized()
            z = a.cross(tangent).normalized()
            # Width varies slightly, giving the tilted tips a soft petal silhouette.
            out.append(p + a * d.x * width * (0.93 + 0.12 * t) + z * (front + depth * d.z))
        return mesh("Feature_" + name, out, faces, mat)

    side = "Left" if sign < 0 else "Right"
    sculpt(side + "Ear", skin, 0, 1, 0.225, 0.165, 0)
    sculpt(side + "EarLining", lining, 0.20, 0.87, 0.110, 0.058, 0.118)


def make_berry(red, seed, green):
    o = Vector((-0.71, 1.52, 0.25))
    yaxis = Vector((-0.34, 0.90, -0.02)).normalized()
    zaxis = Vector((0, 0.022, 1)).normalized()
    xaxis = yaxis.cross(zaxis).normalized()
    zaxis = xaxis.cross(yaxis).normalized()
    basis = (xaxis, yaxis, zaxis)
    dims = (0.239, 0.258, 0.222)

    def shape(d):
        fat = 0.91 + 0.36 * d.y
        return (d.x * fat, d.y - 0.040 * max(0, d.y) ** 8, d.z * fat)

    ellipsoid("Strawberry", o, dims, red, basis=basis, tweak=shape, resolution=(24, 36))
    berries, triangles = [], []
    seed_sphere, seed_faces = sphere_grid(6, 8)
    for row, (h, count) in enumerate(((-0.64, 6), (-0.19, 9), (0.26, 10), (0.63, 9))):
        ring = math.sqrt(1 - h * h)
        for i in range(count):
            a = TAU * (i + (row % 2) * 0.5) / count
            d = Vector((ring * math.sin(a), h, ring * math.cos(a)))
            p = o + sum((v * r * s for v, r, s in zip(basis, dims, shape(d))), Vector())
            n = sum((v * s for v, s in zip(basis, d)), Vector()).normalized()
            right, up = tangent_axes(n)
            start = len(berries)
            for u in seed_sphere:
                berries.append(p + n * 0.003 + right * 0.011 * u.x + up * 0.022 * u.y + n * 0.006 * u.z)
            triangles.extend(tuple(start + j for j in f) for f in seed_faces)
    mesh("Feature_BerrySeeds", berries, triangles, seed)
    leaves(
        "Calyx",
        o + yaxis * 0.243,
        (0.060, 0.121, 0.022),
        green,
        [
            (0.92, -0.25, 0.35),
            (-0.4, -0.32, 0.9),
            (-0.9, -0.2, -0.4),
            (0.16, 0.05, -0.98),
            (0.4, 0.70, 0.12),
        ],
    )
    detail_curve(
        "FruitStem", lambda t: o + yaxis * (0.24 + t * 0.09) + xaxis * 0.025 * t * t, green, 0.017
    )


def cat_ear(sign, skin, lining):
    # Taper the rounded ear toward its tip with a wider, embedded root.
    def build(name, mat, x, base, w, h, depth, forward):
        ds, faces = sphere_grid(28, 30)
        pts = []
        for d in ds:
            t = 0.5 + 0.5 * d.y
            span = 1.23 - 0.91 * t
            pts.append(
                Vector(
                    (
                        sign * (x + 0.16 * t) + w * d.x * span,
                        base + h * t,
                        forward + 0.008 * t + depth * d.z * span,
                    )
                )
            )
        mesh("Feature_" + name, pts, faces, mat)

    side = "Left" if sign < 0 else "Right"
    build(side + "Ear", skin, 0.63, 1.13, 0.45, 0.79, 0.27, -0.02)
    build(side + "EarLining", lining, 0.66, 1.40, 0.215, 0.385, 0.105, 0.113)


def features(kind):
    berry = kind == "berry"
    cat = kind == "matcha"
    eye = material("Glossy cocoa", "402723", 0.18)
    glint = material("Eye catchlight", "FFF2CA", 0.22)
    blush = material("Apricot blush", "FF8C9B" if berry else ("EDAC89" if cat else "EF946F"), 0.43)
    freckle = material("Cheek freckles", "FCBDC1" if berry else "FADEB6", 0.39)
    skin = material(
        "Soft ears and paws", {"berry": "FFC0CE", "matcha": "BBD68F", "custard": "F3B461"}[kind]
    )
    lining = material(
        "Velour ear inset", {"berry": "F290AC", "matcha": "E7B59A", "custard": "BC794F"}[kind], 0.43
    )
    stripe = material("Tea leaf", "76985F" if cat else "81A859", 0.37)
    for s in (-1, 1):
        if berry:
            bunny_ear(s, skin, lining)
        elif cat:
            cat_ear(s, skin, lining)
        else:
            loc = Vector((s * 0.77, 1.43, -0.035))
            ellipsoid(f"RoundEar_{s}", loc, (0.303, 0.302, 0.206), skin)
            ellipsoid(
                f"RoundEarLining_{s}",
                loc + Vector((s * 0.008, 0.012, 0.158)),
                (0.193, 0.184, 0.081),
                lining,
            )

        # Properly offset details follow the surface instead of intersecting its sides.
        x, h = s * 0.38, 0.88
        p, n = skin_point(x, h)
        a, b = tangent_axes(n)
        ellipsoid(f"Eye_{s}", p + n * 0.028, (0.077, 0.089, 0.037), eye, (a, b, n))
        ellipsoid(
            f"EyeLight_{s}",
            p + n * 0.062 - a * 0.016 + b * 0.027,
            (0.017, 0.021, 0.009),
            glint,
            (a, b, n),
        )
        surface_oval(f"Cheek_{s}", s * 0.66, 0.714, (0.152, 0.067, 0.020), blush, 0.006)
        for i in range(3):
            surface_oval(
                f"Freckle_{s}_{i}",
                s * (0.63 + 0.045 * (i % 2) - 0.027 * (i // 2)),
                0.716 + 0.022 * (i // 2),
                (0.012, 0.011, 0.006),
                freckle,
                0.026,
            )
        surface_oval(f"Paw_{s}", s * 0.72, 0.281, (0.237, 0.145, 0.113), skin, 0.037)
    nose = material("Rose cocoa nose", "AD6471" if berry else "956954", 0.33)
    surface_oval("ButtonNose", 0, 0.806, (0.052, 0.035, 0.020), nose, 0.020)
    for s in (-1, 1):
        surface_stroke(
            f"Smile_{s}",
            lambda t, s=s: (s * 0.090 * t, 0.792 - 0.061 * math.sin(math.pi * t * 0.77)),
            eye,
            0.014,
        )
    if berry:
        make_berry(
            material("Wild strawberry", "ED505B", 0.26), material("Seed glints", "FFD9A0", 0.4), stripe
        )
    if cat:
        for s in (-1, 1):
            for i in range(2):
                surface_stroke(
                    f"Whisker_{s}_{i}",
                    lambda t, s=s, i=i: (
                        s * (0.68 + 0.18 * t),
                        0.76 + 0.068 * i + (0.023 + 0.018 * i) * t,
                    ),
                    stripe,
                    0.013,
                )
        for i in (-1, 0, 1):
            surface_stroke(
                f"ForeheadStripe_{i}",
                lambda t, i=i: (i * (0.134 + 0.035 * t), 1.16 + 0.041 * abs(i) + 0.206 * t),
                stripe,
                0.032 if i else 0.039,
                0.007,
            )
        leaves(
            "TeaSprig",
            (0.35, 1.50, 0.072),
            (0.092, 0.184, 0.028),
            stripe,
            [(0.67, 0.63, 0.39), (-0.8, 0.55, 0.11)],
        )
    if kind == "custard":
        cream = material("Vanilla muzzle", "FFDEA4")
        for s in (-1, 1):
            # Soft cheek-muzzle pads under the upper lip.
            surface_oval(f"Muzzle_{s}", s * 0.060, 0.777, (0.091, 0.064, 0.012), cream, 0.005)
        # One warm yellow butter pat identifies the pudding-inspired design.
        bpy.ops.mesh.primitive_cube_add(size=1, location=blender(Vector((0.33, 1.535, 0.08))))
        obj = bpy.context.object
        obj.name = "Feature_ButterPat"
        obj.dimensions = (0.33, 0.27, 0.121)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        obj.rotation_euler = (0.095, -0.21, 0.23)
        bevel = obj.modifiers.new("Rounded softened edges", "BEVEL")
        bevel.width = 0.052
        bevel.segments = 4
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=bevel.name)
        obj.data.materials.append(material("Honey butter", "FFF1A3", 0.30))
        normals = obj.modifiers.new("Smooth bevels", "WEIGHTED_NORMAL")
        bpy.ops.object.modifier_apply(modifier=normals.name)


def studio_preview(preview, thumbnail):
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
    scene.world.color = (0.48, 0.48, 0.48)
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
    if thumbnail:
        # Center the actual projected silhouette; bear and cat are shorter than the bunny.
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
        scene.render.filepath = str(thumbnail)
        bpy.ops.render.render(write_still=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--preview-dir", type=Path)
    parser.add_argument("--thumb-dir", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
    OUT.mkdir(parents=True, exist_ok=True)
    for kind, (_, _, inside) in PALETTES.items():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        shell = material("Tinted wax coating", "FFFFFF", 0.33, tinted=kind != "custard")
        core = material("Soft filling", inside, 0.48)
        make_shell(kind, shell, core)
        features(kind)
        bpy.ops.export_scene.gltf(
            filepath=str(OUT / (kind + ".glb")),
            export_format="GLB",
            export_yup=True,
            export_animations=False,
            export_texcoords=True,
        )
        if args.preview_dir or args.thumb_dir:
            for folder in (args.preview_dir, args.thumb_dir):
                if folder:
                    folder.mkdir(parents=True, exist_ok=True)
            studio_preview(
                args.preview_dir / (kind + ".png") if args.preview_dir else None,
                args.thumb_dir / (kind + ".webp") if args.thumb_dir else None,
            )


if __name__ == "__main__":
    main()
