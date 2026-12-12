"""Blender geometry for the curled fox. All islands share the plastic deformation field."""

from math import asin, cos, pi, sin
from mathutils import Vector


def sculpt_fox(mesh, sphere_grid, add_uvs, blender, shell, center, material):
    points, faces, coords, mask = [], [], [], []
    orange, cream, blush, ivory, gold, mint = range(6)

    def island(shape, ink=orange, tag=lambda q: 0, resolution=(14, 24)):
        unit, cells = sphere_grid(*resolution)
        offset = len(points)
        for q in unit:
            p = shape(q)
            # Pull the ear tips and the curl just inside the actual peach, including its cleft.
            ray = Vector(blender(p - center))
            found, contact, _, _ = shell.ray_cast(Vector(), ray.normalized())
            if found and ray.length > contact.length*.94:
                p = center + (p-center) * (contact.length*.94 / ray.length)
            points.append(p)
            if callable(ink):
                u, v = ink(q)
            else:
                u, v = 40 + ink * 80, 480
            coords.append((u / 1024, 1 - v / 512))
            mask.append(tag(q))
        for cell in cells:
            faces.append(tuple(offset+i for i in cell))

    def drop(at, size, ink, *, lean=0, taper=0, **options):
        def shape(q):
            x = size[0]*q.x*(1 - taper*q.y)
            y = size[1]*q.y
            return Vector(at) + Vector((x*cos(lean)+y*sin(lean), y*cos(lean)-x*sin(lean), q.z*size[2]))
        island(shape, ink, **options)

    # Back, bib and head. The unprinted back hemisphere samples a blank band.
    drop((0,.85,-.135), (.833,.714,.72), orange, taper=.05, resolution=(22,40))
    drop((0,.906,.11), (.59,.38,.48), cream)
    face_start = len(faces)
    def face(q):
        return 256+242*q.x, 260-191*q.y
    drop((.025,1.154,.215), (.732,.525,.591), face, taper=.15, resolution=(30,56))

    face_end = len(faces)

    # A negative weight bends the left ear; only the orange/cream tail has tag +1.
    def ear(q):
        return -max(0, min(1, (q.y+.35) / 1.26))
    for sign in (-1, 1):
        weights = ear if sign == -1 else lambda q: 0
        for inner in (False,True):
            drop((.025+sign*(.462 if inner else .45), 1.52 if inner else 1.49, .333 if inner else .212),
                 (.145,.214,.08) if inner else (.225,.342,.173),
                 blush if inner else orange, lean=sign*.47, taper=.61, tag=weights)
    for i in range(5):
        a = i*2*pi/5
        drop((.49+.078*cos(a),1.45+.078*sin(a),.52),(.077,.055,.045),ivory,
             lean=-a, resolution=(8,12))
    drop((.49,1.45,.565),(.045,.045,.031),gold, resolution=(8,12))
    drop((.6,1.49,.46),(.119,.058,.047),mint,lean=-.39,resolution=(8,16))

    def curl(q):
        a = asin(q.y) + pi/2
        t = a/pi
        # Wrap the tail from the back of the right flank across both paws.
        tangent = Vector((-1.41, -.235*pi*cos(a)+.117, 1.91*cos(a*.77))).normalized()
        axis = tangent.cross(Vector((0,1,0))).normalized()
        up = tangent.cross(axis)
        p = Vector((.748-1.41*t,.823-.24*sin(a)+.127*t, .055+.74*sin(.77*a)))
        return p + (.311-.071*t)*(axis*q.z+up*q.x)*max(.01,sin(a))**-.48

    # Continuous palette ramp over a narrow ring at the cream tip.
    island(curl, lambda q: (120 if q.y > .50 else 40,480), lambda q: 1, (40,22))
    obj = mesh('Core_Body',points,faces,material,origin=center)
    add_uvs(obj,coords)
    for poly in obj.data.polygons[face_start:face_end]:
        if poly.center.y > center.z - .215:
            for index in poly.loop_indices:
                obj.data.uv_layers.active.data[index].uv = (40/1024, 1-480/512)
    obj.data.attributes.new('_FOX','FLOAT','POINT').data.foreach_set('value',mask)
