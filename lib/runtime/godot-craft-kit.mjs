/**
 * Built-in pure-GDScript Godot 4 Procedural Craft Starter Kit.
 * Seeded into `godot4-3d-game` workspaces so coding agents immediately have
 * battle-tested SDF + Surface Nets 3D sculpting (with vertex AO & curvature),
 * lathe/crystal/ribbon mesh builders, and procedural PBR/rune/crack texture bakers.
 */

import { getGodotCinemaShaderFiles } from './godot-cinema-shaders.mjs';

export const SDF_SCULPT_GD = `class_name SdfSculpt
extends RefCounted
## Pure-GDScript 3D SDF + Surface Nets sculpting & parametric mesh kit.
## Vertex Color channels: R = Ambient Occlusion, G = Curvature/Edge Wear, B = Material Mask 1, A = Material Mask 2.

static func smin(a: float, b: float, k: float) -> float:
\tvar kk: float = maxf(k, 0.0001)
\tvar h: float = maxf(kk - absf(a - b), 0.0) / kk
\treturn minf(a, b) - h * h * kk * 0.25

static func smax(a: float, b: float, k: float) -> float:
\treturn -smin(-a, -b, k)

static func mirror_x(p: Vector3) -> Vector3:
\treturn Vector3(absf(p.x), p.y, p.z)

static func sphere(p: Vector3, c: Vector3, r: float) -> float:
\treturn p.distance_to(c) - r

static func ellipsoid(p: Vector3, c: Vector3, r: Vector3) -> float:
\tvar q: Vector3 = p - c
\tvar k0: float = Vector3(q.x / r.x, q.y / r.y, q.z / r.z).length()
\tvar k1: float = Vector3(q.x / (r.x * r.x), q.y / (r.y * r.y), q.z / (r.z * r.z)).length()
\treturn k0 * (k0 - 1.0) / maxf(k1, 0.0001)

static func round_box(p: Vector3, c: Vector3, b: Vector3, r: float) -> float:
\tvar q: Vector3 = (p - c).abs() - b + Vector3(r, r, r)
\tvar outside: float = Vector3(maxf(q.x, 0.0), maxf(q.y, 0.0), maxf(q.z, 0.0)).length()
\treturn outside + minf(maxf(q.x, maxf(q.y, q.z)), 0.0) - r

static func capsule(p: Vector3, a: Vector3, b: Vector3, r0: float, r1: float) -> float:
\tvar ba: Vector3 = b - a
\tvar denom: float = maxf(ba.length_squared(), 1e-7)
\tvar h: float = clampf((p - a).dot(ba) / denom, 0.0, 1.0)
\treturn p.distance_to(a + ba * h) - lerpf(r0, r1, h)

static func cyl(p: Vector3, c: Vector3, r: float, hh: float, rd: float) -> float:
\tvar dx: float = Vector2(p.x - c.x, p.z - c.z).length() - r + rd
\tvar dy: float = absf(p.y - c.y) - hh + rd
\treturn Vector2(maxf(dx, 0.0), maxf(dy, 0.0)).length() + minf(maxf(dx, dy), 0.0) - rd

static func cone(p: Vector3, y0: float, y1: float, r0: float, r1: float, rd: float) -> float:
\tvar t: float = clampf((p.y - y0) / maxf(y1 - y0, 0.0001), 0.0, 1.0)
\tvar dx: float = Vector2(p.x, p.z).length() - lerpf(r0, r1, t) + rd
\tvar dy: float = absf(p.y - (y0 + y1) * 0.5) - (y1 - y0) * 0.5 + rd
\treturn Vector2(maxf(dx, 0.0), maxf(dy, 0.0)).length() + minf(maxf(dx, dy), 0.0) - rd

static func torus(p: Vector3, c: Vector3, axis: int, rr: float, r: float) -> float:
\tvar q: Vector3 = p - c
\tvar a: float = q.x
\tvar l: float = Vector2(q.y, q.z).length()
\tif axis == 1:
\t\ta = q.y
\t\tl = Vector2(q.x, q.z).length()
\telif axis == 2:
\t\ta = q.z
\t\tl = Vector2(q.x, q.y).length()
\treturn Vector2(l - rr, a).length() - r

static func rot_x(p: Vector3, a: float) -> Vector3:
\tvar cs: float = cos(a)
\tvar sn: float = sin(a)
\treturn Vector3(p.x, cs * p.y - sn * p.z, sn * p.y + cs * p.z)

static func rot_y(p: Vector3, a: float) -> Vector3:
\tvar cs: float = cos(a)
\tvar sn: float = sin(a)
\treturn Vector3(cs * p.x + sn * p.z, p.y, -sn * p.x + cs * p.z)

static func rot_z(p: Vector3, a: float) -> Vector3:
\tvar cs: float = cos(a)
\tvar sn: float = sin(a)
\treturn Vector3(cs * p.x - sn * p.y, sn * p.x + cs * p.y, p.z)

static func _grad(f: Callable, p: Vector3, eps: float) -> Vector3:
\tvar gx: float = float(f.call(p + Vector3(eps, 0.0, 0.0))) - float(f.call(p - Vector3(eps, 0.0, 0.0)))
\tvar gy: float = float(f.call(p + Vector3(0.0, eps, 0.0))) - float(f.call(p - Vector3(0.0, eps, 0.0)))
\tvar gz: float = float(f.call(p + Vector3(0.0, 0.0, eps))) - float(f.call(p - Vector3(0.0, 0.0, eps)))
\tvar g := Vector3(gx, gy, gz)
\treturn g.normalized() if g.length_squared() > 1e-10 else Vector3.UP

static func _bake_vertex_color(f: Callable, mat_fn: Callable, p: Vector3, n: Vector3, h: float) -> Color:
\tvar ao_acc: float = 0.0
\tvar ao_w: float = 0.0
\tfor s_idx in 3:
\t\tvar dist: float = h * (1.8 + float(s_idx) * 2.4)
\t\tvar sample_d: float = float(f.call(p + n * dist))
\t\tvar w: float = 1.0 / (1.0 + float(s_idx) * 0.65)
\t\tao_acc += clampf(sample_d / dist, 0.0, 1.0) * w
\t\tao_w += w
\tvar ao: float = clampf(0.18 + 0.82 * (ao_acc / maxf(ao_w, 0.001)), 0.12, 1.0)
\tvar r: float = h * 1.4
\tvar lap: float = (
\t\tfloat(f.call(p + Vector3(r, 0.0, 0.0))) + float(f.call(p - Vector3(r, 0.0, 0.0))) +
\t\tfloat(f.call(p + Vector3(0.0, r, 0.0))) + float(f.call(p - Vector3(0.0, r, 0.0))) +
\t\tfloat(f.call(p + Vector3(0.0, 0.0, r))) + float(f.call(p - Vector3(0.0, 0.0, r)))
\t) / 6.0
\tvar curv: float = clampf(0.5 + (lap / maxf(r, 0.001)) * 1.8, 0.0, 1.0)
\tvar mask := Vector2.ZERO
\tif mat_fn.is_valid():
\t\tvar res: Variant = mat_fn.call(p)
\t\tif res is Vector2:
\t\t\tmask = res
\treturn Color(ao, curv, clampf(mask.x, 0.0, 1.0), clampf(mask.y, 0.0, 1.0))

static func bake_mesh(f: Callable, mat_fn: Callable, bmin: Vector3, bmax: Vector3, h: float = 0.03) -> ArrayMesh:
\tconst BL: int = 4
\tvar nx: int = maxi(BL, int(ceil((bmax.x - bmin.x) / h / float(BL))) * BL)
\tvar ny: int = maxi(BL, int(ceil((bmax.y - bmin.y) / h / float(BL))) * BL)
\tvar nz: int = maxi(BL, int(ceil((bmax.z - bmin.z) / h / float(BL))) * BL)
\tvar sx: int = nx + 1
\tvar sy: int = ny + 1
\tvar sxy: int = sx * sy
\tvar grid := PackedFloat32Array()
\tgrid.resize(sxy * (nz + 1))
\tgrid.fill(1.0)
\tvar active_blocks: Array[Vector3i] = []
\tvar half_b: float = float(BL) * h * 0.5
\tvar cull_r: float = half_b * 1.7321 * 1.25 + h * 1.5
\tfor bz in range(0, nz, BL):
\t\tfor by in range(0, ny, BL):
\t\t\tfor bx in range(0, nx, BL):
\t\t\t\tvar bc := bmin + Vector3(float(bx), float(by), float(bz)) * h + Vector3(half_b, half_b, half_b)
\t\t\t\tif absf(float(f.call(bc))) <= cull_r:
\t\t\t\t\tactive_blocks.append(Vector3i(bx, by, bz))
\tvar visited := PackedByteArray()
\tvisited.resize(sxy * (nz + 1))
\tfor blk in active_blocks:
\t\tfor dz in range(0, BL + 1):
\t\t\tvar z: int = blk.z + dz
\t\t\tfor dy in range(0, BL + 1):
\t\t\t\tvar y: int = blk.y + dy
\t\t\t\tfor dx in range(0, BL + 1):
\t\t\t\t\tvar x: int = blk.x + dx
\t\t\t\t\tvar idx: int = z * sxy + y * sx + x
\t\t\t\t\tif visited[idx] == 0:
\t\t\t\t\t\tvisited[idx] = 1
\t\t\t\t\t\tgrid[idx] = float(f.call(bmin + Vector3(float(x), float(y), float(z)) * h))
\tvar cell_to_vert := PackedInt32Array()
\tcell_to_vert.resize(nx * ny * nz)
\tcell_to_vert.fill(-1)
\tvar verts := PackedVector3Array()
\tvar norms := PackedVector3Array()
\tvar cols := PackedColorArray()
\tvar uvs := PackedVector2Array()
\tconst EDGES: Array[Vector2i] = [
\t\tVector2i(0, 1), Vector2i(2, 3), Vector2i(4, 5), Vector2i(6, 7),
\t\tVector2i(0, 2), Vector2i(1, 3), Vector2i(4, 6), Vector2i(5, 7),
\t\tVector2i(0, 4), Vector2i(1, 5), Vector2i(2, 6), Vector2i(3, 7)
\t]
\tconst CORNERS: Array[Vector3i] = [
\t\tVector3i(0, 0, 0), Vector3i(1, 0, 0), Vector3i(0, 1, 0), Vector3i(1, 1, 0),
\t\tVector3i(0, 0, 1), Vector3i(1, 0, 1), Vector3i(0, 1, 1), Vector3i(1, 1, 1)
\t]
\tvar c_vals: Array[float] = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
\tfor blk in active_blocks:
\t\tfor dz in range(0, BL):
\t\t\tvar z: int = blk.z + dz
\t\t\tfor dy in range(0, BL):
\t\t\t\tvar y: int = blk.y + dy
\t\t\t\tfor dx in range(0, BL):
\t\t\t\t\tvar x: int = blk.x + dx
\t\t\t\t\tvar mask_bits: int = 0
\t\t\t\t\tfor ci in 8:
\t\t\t\t\t\tvar co: Vector3i = CORNERS[ci]
\t\t\t\t\t\tvar val: float = grid[(z + co.z) * sxy + (y + co.y) * sx + (x + co.x)]
\t\t\t\t\t\tc_vals[ci] = val
\t\t\t\t\t\tif val < 0.0:
\t\t\t\t\t\t\tmask_bits |= (1 << ci)
\t\t\t\t\tif mask_bits == 0 or mask_bits == 255:
\t\t\t\t\t\tcontinue
\t\t\t\t\tvar acc := Vector3.ZERO
\t\t\t\t\tvar cnt: int = 0
\t\t\t\t\tfor e in EDGES:
\t\t\t\t\t\tvar va: float = c_vals[e.x]
\t\t\t\t\t\tvar vb: float = c_vals[e.y]
\t\t\t\t\t\tif (va < 0.0) != (vb < 0.0):
\t\t\t\t\t\t\tvar t: float = clampf(va / (va - vb), 0.0, 1.0)
\t\t\t\t\t\t\tvar ca: Vector3 = Vector3(CORNERS[e.x])
\t\t\t\t\t\t\tvar cb: Vector3 = Vector3(CORNERS[e.y])
\t\t\t\t\t\t\tacc += ca.lerp(cb, t)
\t\t\t\t\t\t\tcnt += 1
\t\t\t\t\tvar pos: Vector3 = bmin + (Vector3(float(x), float(y), float(z)) + acc / float(maxi(cnt, 1))) * h
\t\t\t\t\tvar n: Vector3 = _grad(f, pos, h * 0.45)
\t\t\t\t\tpos -= n * clampf(float(f.call(pos)), -h * 0.4, h * 0.4)
\t\t\t\t\tn = _grad(f, pos, h * 0.45)
\t\t\t\t\tvar vid: int = verts.size()
\t\t\t\t\tcell_to_vert[(z * ny + y) * nx + x] = vid
\t\t\t\t\tverts.append(pos)
\t\t\t\t\tnorms.append(n)
\t\t\t\t\tcols.append(_bake_vertex_color(f, mat_fn, pos, n, h))
\t\t\t\t\tuvs.append(Vector2(atan2(pos.x, pos.z) / TAU + 0.5, pos.y))
\tvar indices := PackedInt32Array()
\tfor blk in active_blocks:
\t\tfor dz in range(0, BL):
\t\t\tvar z: int = blk.z + dz
\t\t\tfor dy in range(0, BL):
\t\t\t\tvar y: int = blk.y + dy
\t\t\t\tfor dx in range(0, BL):
\t\t\t\t\tvar x: int = blk.x + dx
\t\t\t\t\tvar v000: int = cell_to_vert[(z * ny + y) * nx + x]
\t\t\t\t\tif v000 < 0:
\t\t\t\t\t\tcontinue
\t\t\t\t\tvar d0: float = grid[z * sxy + y * sx + x]
\t\t\t\t\t# X-edge between (x,y,z) and (x+1,y,z) shared by 4 cells around y,z
\t\t\t\t\tif y > 0 and z > 0 and (d0 < 0.0) != (grid[z * sxy + y * sx + (x + 1)] < 0.0):
\t\t\t\t\t\tvar a: int = v000
\t\t\t\t\t\tvar b: int = cell_to_vert[(z * ny + (y - 1)) * nx + x]
\t\t\t\t\t\tvar c: int = cell_to_vert[((z - 1) * ny + (y - 1)) * nx + x]
\t\t\t\t\t\tvar d: int = cell_to_vert[((z - 1) * ny + y) * nx + x]
\t\t\t\t\t\t_emit_oriented_quad(indices, verts, norms, a, b, c, d)
\t\t\t\t\t# Y-edge
\t\t\t\t\tif x > 0 and z > 0 and (d0 < 0.0) != (grid[z * sxy + (y + 1) * sx + x] < 0.0):
\t\t\t\t\t\tvar a2: int = v000
\t\t\t\t\t\tvar b2: int = cell_to_vert[((z - 1) * ny + y) * nx + x]
\t\t\t\t\t\tvar c2: int = cell_to_vert[((z - 1) * ny + y) * nx + (x - 1)]
\t\t\t\t\t\tvar d2: int = cell_to_vert[(z * ny + y) * nx + (x - 1)]
\t\t\t\t\t\t_emit_oriented_quad(indices, verts, norms, a2, b2, c2, d2)
\t\t\t\t\t# Z-edge
\t\t\t\t\tif x > 0 and y > 0 and (d0 < 0.0) != (grid[(z + 1) * sxy + y * sx + x] < 0.0):
\t\t\t\t\t\tvar a3: int = v000
\t\t\t\t\t\tvar b3: int = cell_to_vert[(z * ny + y) * nx + (x - 1)]
\t\t\t\t\t\tvar c3: int = cell_to_vert[(z * ny + (y - 1)) * nx + (x - 1)]
\t\t\t\t\t\tvar d3: int = cell_to_vert[(z * ny + (y - 1)) * nx + x]
\t\t\t\t\t\t_emit_oriented_quad(indices, verts, norms, a3, b3, c3, d3)
\tvar mesh := ArrayMesh.new()
\tif verts.size() > 0 and indices.size() > 0:
\t\tvar arrays: Array = []
\t\tarrays.resize(Mesh.ARRAY_MAX)
\t\tarrays[Mesh.ARRAY_VERTEX] = verts
\t\tarrays[Mesh.ARRAY_NORMAL] = norms
\t\tarrays[Mesh.ARRAY_COLOR] = cols
\t\tarrays[Mesh.ARRAY_TEX_UV] = uvs
\t\tarrays[Mesh.ARRAY_INDEX] = indices
\t\tmesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
\treturn mesh

static func _emit_oriented_quad(indices: PackedInt32Array, verts: PackedVector3Array, norms: PackedVector3Array, a: int, b: int, c: int, d: int) -> void:
\tif a < 0 or b < 0 or c < 0 or d < 0:
\t\treturn
\tvar avg_n: Vector3 = (norms[a] + norms[b] + norms[c] + norms[d]).normalized()
\t# Godot front-face winding is clockwise when viewed from outside: cross(p2-p0, p1-p0) points outward.
\tvar tri_n: Vector3 = (verts[c] - verts[a]).cross(verts[b] - verts[a])
\tif tri_n.dot(avg_n) >= 0.0:
\t\tindices.append(a); indices.append(b); indices.append(c)
\t\tindices.append(a); indices.append(c); indices.append(d)
\telse:
\t\tindices.append(a); indices.append(c); indices.append(b)
\t\tindices.append(a); indices.append(d); indices.append(c)

static func lathe(profile: Array[Vector2], radial_segs: int = 24, closed_caps: bool = true) -> ArrayMesh:
\t## Revolves a 2D (radius, y) profile around the Y axis with smooth normals, UVs, and AO/curvature vertex colors.
\tvar st := SurfaceTool.new()
\tst.begin(Mesh.PRIMITIVE_TRIANGLES)
\tvar segs: int = maxi(radial_segs, 6)
\tvar rings: int = profile.size()
\tif rings < 2:
\t\treturn st.commit()
\tvar y_min: float = profile[0].y
\tvar y_max: float = profile[rings - 1].y
\tvar y_span: float = maxf(absf(y_max - y_min), 0.001)
\tfor i in range(rings - 1):
\t\tvar p0: Vector2 = profile[i]
\t\tvar p1: Vector2 = profile[i + 1]
\t\tvar v0: float = (p0.y - y_min) / y_span
\t\tvar v1: float = (p1.y - y_min) / y_span
\t\tvar ao0: float = clampf(0.35 + 0.65 * v0, 0.2, 1.0)
\t\tvar ao1: float = clampf(0.35 + 0.65 * v1, 0.2, 1.0)
\t\tvar curv0: float = clampf(0.5 + absf(p1.x - p0.x) * 1.4, 0.2, 1.0)
\t\tfor s in range(segs):
\t\t\tvar u0: float = float(s) / float(segs)
\t\t\tvar u1: float = float(s + 1) / float(segs)
\t\t\tvar a0: float = u0 * TAU
\t\t\tvar a1: float = u1 * TAU
\t\t\tvar q00 := Vector3(cos(a0) * p0.x, p0.y, sin(a0) * p0.x)
\t\t\tvar q10 := Vector3(cos(a1) * p0.x, p0.y, sin(a1) * p0.x)
\t\t\tvar q01 := Vector3(cos(a0) * p1.x, p1.y, sin(a0) * p1.x)
\t\t\tvar q11 := Vector3(cos(a1) * p1.x, p1.y, sin(a1) * p1.x)
\t\t\tvar c0 := Color(ao0, curv0, 0.0, 0.0)
\t\t\tvar c1 := Color(ao1, curv0, 0.0, 0.0)
\t\t\tst.set_color(c0); st.set_uv(Vector2(u0, v0)); st.add_vertex(q00)
\t\t\tst.set_color(c1); st.set_uv(Vector2(u1, v1)); st.add_vertex(q11)
\t\t\tst.set_color(c1); st.set_uv(Vector2(u0, v1)); st.add_vertex(q01)
\t\t\tst.set_color(c0); st.set_uv(Vector2(u0, v0)); st.add_vertex(q00)
\t\t\tst.set_color(c0); st.set_uv(Vector2(u1, v0)); st.add_vertex(q10)
\t\t\tst.set_color(c1); st.set_uv(Vector2(u1, v1)); st.add_vertex(q11)
\tif closed_caps and profile[rings - 1].x > 0.002:
\t\tvar top_y: float = profile[rings - 1].y
\t\tvar top_r: float = profile[rings - 1].x
\t\tvar top_c := Vector3(0.0, top_y, 0.0)
\t\tfor s in range(segs):
\t\t\tvar a0: float = float(s) / float(segs) * TAU
\t\t\tvar a1: float = float(s + 1) / float(segs) * TAU
\t\t\tst.set_color(Color(0.95, 0.7, 0.0, 0.0)); st.set_uv(Vector2(0.5, 0.5)); st.add_vertex(top_c)
\t\t\tst.set_color(Color(0.9, 0.85, 0.0, 0.0)); st.set_uv(Vector2(0.5 + cos(a0) * 0.5, 0.5 + sin(a0) * 0.5)); st.add_vertex(Vector3(cos(a0) * top_r, top_y, sin(a0) * top_r))
\t\t\tst.set_color(Color(0.9, 0.85, 0.0, 0.0)); st.set_uv(Vector2(0.5 + cos(a1) * 0.5, 0.5 + sin(a1) * 0.5)); st.add_vertex(Vector3(cos(a1) * top_r, top_y, sin(a1) * top_r))
\tst.generate_normals()
\treturn st.commit()

static func floor_disc(radius: float = 12.0, rings: int = 8, segs: int = 48) -> ArrayMesh:
\t## Guaranteed +Y upward-facing arena floor disc with correct Godot CW winding, normals, tangents, and radial UVs.
\tvar st := SurfaceTool.new()
\tst.begin(Mesh.PRIMITIVE_TRIANGLES)
\tvar r_cnt: int = maxi(rings, 2)
\tvar s_cnt: int = maxi(segs, 12)
\tvar center := Vector3.ZERO
\tfor ri in range(r_cnt):
\t\tvar r0: float = radius * float(ri) / float(r_cnt)
\t\tvar r1: float = radius * float(ri + 1) / float(r_cnt)
\t\tfor si in range(s_cnt):
\t\t\tvar a0: float = float(si) / float(s_cnt) * TAU
\t\t\tvar a1: float = float(si + 1) / float(s_cnt) * TAU
\t\t\tvar p00 := Vector3(cos(a0) * r0, 0.0, sin(a0) * r0)
\t\t\tvar p10 := Vector3(cos(a1) * r0, 0.0, sin(a1) * r0)
\t\t\tvar p01 := Vector3(cos(a0) * r1, 0.0, sin(a0) * r1)
\t\t\tvar p11 := Vector3(cos(a1) * r1, 0.0, sin(a1) * r1)
\t\t\tvar inv_d: float = 0.5 / maxf(radius, 0.001)
\t\t\tif ri == 0:
\t\t\t\tst.set_normal(Vector3.UP); st.set_color(Color.WHITE); st.set_uv(Vector2(0.5, 0.5)); st.add_vertex(center)
\t\t\t\tst.set_normal(Vector3.UP); st.set_color(Color.WHITE); st.set_uv(Vector2(p01.x * inv_d + 0.5, p01.z * inv_d + 0.5)); st.add_vertex(p01)
\t\t\t\tst.set_normal(Vector3.UP); st.set_color(Color.WHITE); st.set_uv(Vector2(p11.x * inv_d + 0.5, p11.z * inv_d + 0.5)); st.add_vertex(p11)
\t\t\telse:
\t\t\t\tst.set_normal(Vector3.UP); st.set_color(Color.WHITE); st.set_uv(Vector2(p00.x * inv_d + 0.5, p00.z * inv_d + 0.5)); st.add_vertex(p00)
\t\t\t\tst.set_normal(Vector3.UP); st.set_color(Color.WHITE); st.set_uv(Vector2(p01.x * inv_d + 0.5, p01.z * inv_d + 0.5)); st.add_vertex(p01)
\t\t\t\tst.set_normal(Vector3.UP); st.set_color(Color.WHITE); st.set_uv(Vector2(p11.x * inv_d + 0.5, p11.z * inv_d + 0.5)); st.add_vertex(p11)
\t\t\t\tst.set_normal(Vector3.UP); st.set_color(Color.WHITE); st.set_uv(Vector2(p00.x * inv_d + 0.5, p00.z * inv_d + 0.5)); st.add_vertex(p00)
\t\t\t\tst.set_normal(Vector3.UP); st.set_color(Color.WHITE); st.set_uv(Vector2(p11.x * inv_d + 0.5, p11.z * inv_d + 0.5)); st.add_vertex(p11)
\t\t\t\tst.set_normal(Vector3.UP); st.set_color(Color.WHITE); st.set_uv(Vector2(p10.x * inv_d + 0.5, p10.z * inv_d + 0.5)); st.add_vertex(p10)
\tst.generate_tangents()
\treturn st.commit()

static func terrain_hill(radius: float = 28.0, rings: int = 24, segs: int = 56, height_fn: Callable = Callable()) -> ArrayMesh:
\t## Guaranteed +Y CW-wound sculpted terrain disc with finite-difference normals and vertex color (R=AO, G=slope, B=height01, A=edge_fade).
\tvar st := SurfaceTool.new()
\tst.begin(Mesh.PRIMITIVE_TRIANGLES)
\tvar r_cnt: int = maxi(rings, 4)
\tvar s_cnt: int = maxi(segs, 16)
\tvar sample_h: Callable = func(x: float, z: float) -> float:
\t\tif height_fn.is_valid():
\t\t\treturn float(height_fn.call(x, z))
\t\tvar d: float = sqrt(x * x + z * z)
\t\treturn maxf(0.0, 2.4 * exp(-(d * d) / maxf(radius * radius * 0.24, 1.0))) + sin(x * 0.22) * cos(z * 0.19) * 0.28
\tvar make_v: Callable = func(x: float, z: float) -> Dictionary:
\t\tvar y: float = float(sample_h.call(x, z))
\t\tvar eps: float = 0.25
\t\tvar hx: float = float(sample_h.call(x + eps, z)) - float(sample_h.call(x - eps, z))
\t\tvar hz: float = float(sample_h.call(x, z + eps)) - float(sample_h.call(x, z - eps))
\t\tvar n := Vector3(-hx, 2.0 * eps, -hz).normalized()
\t\tvar slope: float = clampf(1.0 - n.y, 0.0, 1.0)
\t\tvar h01: float = clampf((y + 1.0) / 5.0, 0.0, 1.0)
\t\tvar r_norm: float = clampf(sqrt(x * x + z * z) / maxf(radius, 0.001), 0.0, 1.0)
\t\tvar ao: float = clampf(0.45 + 0.55 * n.y - slope * 0.25, 0.25, 1.0)
\t\tvar inv_d: float = 0.5 / maxf(radius, 0.001)
\t\treturn {
\t\t\t"p": Vector3(x, y, z),
\t\t\t"n": n,
\t\t\t"c": Color(ao, slope, h01, 1.0 - smoothstep(0.78, 1.0, r_norm)),
\t\t\t"uv": Vector2(x * inv_d + 0.5, z * inv_d + 0.5),
\t\t}
\tvar c_v: Dictionary = make_v.call(0.0, 0.0)
\tfor ri in range(r_cnt):
\t\tvar r0: float = radius * float(ri) / float(r_cnt)
\t\tvar r1: float = radius * float(ri + 1) / float(r_cnt)
\t\tfor si in range(s_cnt):
\t\t\tvar a0: float = float(si) / float(s_cnt) * TAU
\t\t\tvar a1: float = float(si + 1) / float(s_cnt) * TAU
\t\t\tvar v01: Dictionary = make_v.call(cos(a0) * r1, sin(a0) * r1)
\t\t\tvar v11: Dictionary = make_v.call(cos(a1) * r1, sin(a1) * r1)
\t\t\tif ri == 0:
\t\t\t\tst.set_normal(c_v["n"]); st.set_color(c_v["c"]); st.set_uv(c_v["uv"]); st.add_vertex(c_v["p"])
\t\t\t\tst.set_normal(v01["n"]); st.set_color(v01["c"]); st.set_uv(v01["uv"]); st.add_vertex(v01["p"])
\t\t\t\tst.set_normal(v11["n"]); st.set_color(v11["c"]); st.set_uv(v11["uv"]); st.add_vertex(v11["p"])
\t\t\telse:
\t\t\t\tvar v00: Dictionary = make_v.call(cos(a0) * r0, sin(a0) * r0)
\t\t\t\tvar v10: Dictionary = make_v.call(cos(a1) * r0, sin(a1) * r0)
\t\t\t\tst.set_normal(v00["n"]); st.set_color(v00["c"]); st.set_uv(v00["uv"]); st.add_vertex(v00["p"])
\t\t\t\tst.set_normal(v01["n"]); st.set_color(v01["c"]); st.set_uv(v01["uv"]); st.add_vertex(v01["p"])
\t\t\t\tst.set_normal(v11["n"]); st.set_color(v11["c"]); st.set_uv(v11["uv"]); st.add_vertex(v11["p"])
\t\t\t\tst.set_normal(v00["n"]); st.set_color(v00["c"]); st.set_uv(v00["uv"]); st.add_vertex(v00["p"])
\t\t\t\tst.set_normal(v11["n"]); st.set_color(v11["c"]); st.set_uv(v11["uv"]); st.add_vertex(v11["p"])
\t\t\t\tst.set_normal(v10["n"]); st.set_color(v10["c"]); st.set_uv(v10["uv"]); st.add_vertex(v10["p"])
\tst.generate_tangents()
\treturn st.commit()

static func foliage_canopy(rng: RandomNumberGenerator, clusters: int = 9, radius: float = 1.65) -> ArrayMesh:
\t## Layered painterly Ghibli-style tree crown with soft-blended lobes and rich inner-AO / sunlit-top vertex colors.
\tvar lobes: Array[Vector4] = [Vector4(0.0, radius * 0.35, 0.0, radius * 0.62)]
\tvar count: int = maxi(clusters, 5)
\tfor i in range(1, count):
\t\tvar ang: float = float(i - 1) / float(count - 1) * TAU + rng.randf_range(-0.28, 0.28)
\t\tvar ring_r: float = radius * rng.randf_range(0.36, 0.66)
\t\tvar ly: float = radius * rng.randf_range(-0.12, 0.58)
\t\tvar lr: float = radius * rng.randf_range(0.34, 0.52)
\t\tlobes.append(Vector4(cos(ang) * ring_r, ly, sin(ang) * ring_r, lr))
\tvar sdf_fn: Callable = func(p: Vector3) -> float:
\t\tvar d: float = 10.0
\t\tfor lb in lobes:
\t\t\tvar c := Vector3(lb.x, lb.y, lb.z)
\t\t\tvar q := p - c
\t\t\tvar ruffle: float = sin(q.x * 7.5 + lb.x) * sin(q.y * 7.5) * cos(q.z * 7.5 + lb.z) * (lb.w * 0.075)
\t\t\tvar ld: float = ellipsoid(p, c, Vector3(lb.w * 1.12, lb.w * 0.86, lb.w * 1.12)) + ruffle
\t\t\td = smin(d, ld, lb.w * 0.42)
\t\treturn d
\tvar mat_fn: Callable = func(p: Vector3) -> Vector2:
\t\tvar sun_top: float = clampf((p.y / maxf(radius, 0.1)) * 0.6 + 0.45, 0.0, 1.0)
\t\treturn Vector2(sun_top, 0.0)
\tvar ext: float = radius * 1.35
\treturn bake_mesh(sdf_fn, mat_fn, Vector3(-ext, -radius * 0.65, -ext), Vector3(ext, ext, ext), maxf(radius * 0.075, 0.09))

static func rock_formation(rng: RandomNumberGenerator, count: int = 3, radius: float = 0.85) -> ArrayMesh:
\t## Faceted mossy boulder cluster with chiseled planes and baked base AO / top moss mask (COLOR.b).
\tvar rocks: Array[Dictionary] = []
\tfor i in range(maxi(count, 1)):
\t\tvar ang: float = rng.randf_range(0.0, TAU)
\t\tvar off: float = 0.0 if i == 0 else radius * rng.randf_range(0.35, 0.85)
\t\tvar r_scale: float = radius * (0.68 if i == 0 else rng.randf_range(0.32, 0.56))
\t\trocks.append({
\t\t\t"c": Vector3(cos(ang) * off, r_scale * rng.randf_range(0.32, 0.52), sin(ang) * off),
\t\t\t"r": Vector3(r_scale * rng.randf_range(0.9, 1.25), r_scale * rng.randf_range(0.65, 0.95), r_scale * rng.randf_range(0.85, 1.2)),
\t\t\t"rot": rng.randf_range(0.0, TAU),
\t\t})
\tvar sdf_fn: Callable = func(p: Vector3) -> float:
\t\tvar d: float = 10.0
\t\tfor rk in rocks:
\t\t\tvar q: Vector3 = rot_y(p - rk["c"], float(rk["rot"]))
\t\t\tvar rv: Vector3 = rk["r"]
\t\t\tvar facet: float = (absf(sin(q.x * 4.2 + q.z * 3.1)) * 0.045 - 0.02) * rv.x
\t\t\tvar rd: float = round_box(q, Vector3.ZERO, rv * 0.78, minf(rv.x, rv.y) * 0.28) + facet
\t\t\td = smin(d, rd, radius * 0.08)
\t\treturn smax(d, -p.y - 0.08, 0.04)
\tvar mat_fn: Callable = func(p: Vector3) -> Vector2:
\t\tvar moss: float = clampf((p.y / maxf(radius, 0.1)) * 0.9 - 0.15, 0.0, 1.0)
\t\treturn Vector2(moss, 0.0)
\tvar ext: float = radius * 1.55
\treturn bake_mesh(sdf_fn, mat_fn, Vector3(-ext, -0.12, -ext), Vector3(ext, radius * 1.35, ext), maxf(radius * 0.085, 0.05))

static func crystal_cluster(rng: RandomNumberGenerator, count: int = 7, spread: float = 0.42, min_h: float = 0.45, max_h: float = 1.45, facets: int = 6) -> ArrayMesh:
\t## Builds sharp faceted crystal clusters with pointed pyramidal tips and AO/edge-highlight vertex colors.
\tvar st := SurfaceTool.new()
\tst.begin(Mesh.PRIMITIVE_TRIANGLES)
\tvar sides: int = maxi(facets, 5)
\tfor ci in range(maxi(count, 1)):
\t\tvar is_core: bool = ci == 0
\t\tvar h: float = max_h if is_core else rng.randf_range(min_h, max_h * 0.85)
\t\tvar r_base: float = h * rng.randf_range(0.14, 0.21)
\t\tvar r_shoulder: float = r_base * rng.randf_range(0.72, 0.92)
\t\tvar y_shoulder: float = h * rng.randf_range(0.68, 0.80)
\t\tvar ang: float = rng.randf_range(0.0, TAU)
\t\tvar off_r: float = 0.0 if is_core else rng.randf_range(spread * 0.25, spread)
\t\tvar origin := Vector3(cos(ang) * off_r, -0.05, sin(ang) * off_r)
\t\tvar tilt_x: float = rng.randf_range(-0.12, 0.12) if is_core else rng.randf_range(0.18, 0.52)
\t\tvar basis := Basis(Vector3.UP, ang) * Basis(Vector3.RIGHT, tilt_x) * Basis(Vector3.UP, rng.randf_range(0.0, TAU))
\t\tvar tip: Vector3 = origin + basis * Vector3(0.0, h, 0.0)
\t\tfor s in range(sides):
\t\t\tvar a0: float = float(s) / float(sides) * TAU
\t\t\tvar a1: float = float(s + 1) / float(sides) * TAU
\t\t\tvar b0: Vector3 = origin + basis * Vector3(cos(a0) * r_base, 0.0, sin(a0) * r_base)
\t\t\tvar b1: Vector3 = origin + basis * Vector3(cos(a1) * r_base, 0.0, sin(a1) * r_base)
\t\t\tvar s0: Vector3 = origin + basis * Vector3(cos(a0) * r_shoulder, y_shoulder, sin(a0) * r_shoulder)
\t\t\tvar s1: Vector3 = origin + basis * Vector3(cos(a1) * r_shoulder, y_shoulder, sin(a1) * r_shoulder)
\t\t\tvar c_bot := Color(0.28, 0.45, 0.0, 0.0)
\t\t\tvar c_mid := Color(0.78, 0.82, 0.5, 0.0)
\t\t\tvar c_tip := Color(1.0, 1.0, 1.0, 0.6)
\t\t\t# Flat-faceted sides (Godot 4 CW outward winding)
\t\t\tst.set_color(c_bot); st.set_uv(Vector2(0.0, 0.0)); st.add_vertex(b0)
\t\t\tst.set_color(c_mid); st.set_uv(Vector2(1.0, 0.72)); st.add_vertex(s1)
\t\t\tst.set_color(c_mid); st.set_uv(Vector2(0.0, 0.72)); st.add_vertex(s0)
\t\t\tst.set_color(c_bot); st.set_uv(Vector2(0.0, 0.0)); st.add_vertex(b0)
\t\t\tst.set_color(c_bot); st.set_uv(Vector2(1.0, 0.0)); st.add_vertex(b1)
\t\t\tst.set_color(c_mid); st.set_uv(Vector2(1.0, 0.72)); st.add_vertex(s1)
\t\t\t# Pointed tip cap (Godot 4 CW outward winding)
\t\t\tst.set_color(c_mid); st.set_uv(Vector2(0.0, 0.72)); st.add_vertex(s0)
\t\t\tst.set_color(c_mid); st.set_uv(Vector2(1.0, 0.72)); st.add_vertex(s1)
\t\t\tst.set_color(c_tip); st.set_uv(Vector2(0.5, 1.0)); st.add_vertex(tip)
\tst.generate_normals()
\treturn st.commit()

static func ribbon_bolt(points: PackedVector3Array, widths: PackedFloat32Array) -> ArrayMesh:
\t## Crossed dual-plane 3D volumetric ribbon for jagged lightning bolts & energy arcs (UV.x=length, UV.y=width).
\tvar st := SurfaceTool.new()
\tst.begin(Mesh.PRIMITIVE_TRIANGLES)
\tvar n: int = points.size()
\tif n < 2:
\t\treturn st.commit()
\tfor plane_idx in 2:
\t\tvar ref_dir := Vector3.RIGHT if plane_idx == 0 else Vector3.FORWARD
\t\tfor i in range(n - 1):
\t\t\tvar p0: Vector3 = points[i]
\t\t\tvar p1: Vector3 = points[i + 1]
\t\t\tvar tangent: Vector3 = (p1 - p0).normalized()
\t\t\tvar side: Vector3 = tangent.cross(ref_dir)
\t\t\tif side.length_squared() < 0.001:
\t\t\t\tside = tangent.cross(Vector3.UP)
\t\t\tside = side.normalized()
\t\t\tvar w0: float = widths[i] if i < widths.size() else 0.08
\t\t\tvar w1: float = widths[i + 1] if (i + 1) < widths.size() else w0
\t\t\tvar u0: float = float(i) / float(n - 1)
\t\t\tvar u1: float = float(i + 1) / float(n - 1)
\t\t\tvar v00: Vector3 = p0 - side * w0
\t\t\tvar v01: Vector3 = p0 + side * w0
\t\t\tvar v10: Vector3 = p1 - side * w1
\t\t\tvar v11: Vector3 = p1 + side * w1
\t\t\tst.set_uv(Vector2(u0, 0.0)); st.add_vertex(v00)
\t\t\tst.set_uv(Vector2(u1, 0.0)); st.add_vertex(v10)
\t\t\tst.set_uv(Vector2(u1, 1.0)); st.add_vertex(v11)
\t\t\tst.set_uv(Vector2(u0, 0.0)); st.add_vertex(v00)
\t\t\tst.set_uv(Vector2(u1, 1.0)); st.add_vertex(v11)
\t\t\tst.set_uv(Vector2(u0, 1.0)); st.add_vertex(v01)
\tst.generate_normals()
\treturn st.commit()
`;

export const TEX_BAKER_GD = `class_name TexBaker
extends RefCounted
## Pure-GDScript procedural ImageTexture generator for PBR stone/wood maps, soft particles, rune circles, and cracks.

static func stone_pbr_maps(size: int = 256, seed_val: int = 101) -> Dictionary:
\t## Generates tileable albedo, Sobel normal, and wet-puddle roughness ImageTextures for masonry stone floors.
\tvar n_grain := FastNoiseLite.new()
\tn_grain.seed = seed_val
\tn_grain.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
\tn_grain.fractal_octaves = 4
\tn_grain.frequency = 0.045
\tvar n_puddle := FastNoiseLite.new()
\tn_puddle.seed = seed_val + 37
\tn_puddle.noise_type = FastNoiseLite.TYPE_PERLIN
\tn_puddle.fractal_octaves = 3
\tn_puddle.frequency = 0.016
\tvar height_buf := PackedFloat32Array()
\theight_buf.resize(size * size)
\tvar alb_img := Image.create(size, size, false, Image.FORMAT_RGBA8)
\tvar rgh_img := Image.create(size, size, false, Image.FORMAT_L8)
\tvar tile_rows: float = 6.0
\tvar tile_cols: float = 4.0
\tfor y in size:
\t\tvar vy: float = float(y) / float(size)
\t\tvar row_f: float = vy * tile_rows
\t\tvar row_i: int = int(floor(row_f))
\t\tvar fy: float = row_f - float(row_i)
\t\tvar stagger: float = 0.5 if (row_i % 2) == 1 else 0.0
\t\tfor x in size:
\t\t\tvar vx: float = float(x) / float(size)
\t\t\tvar col_f: float = vx * tile_cols + stagger
\t\t\tvar col_i: int = int(floor(col_f))
\t\t\tvar fx: float = col_f - float(col_i)
\t\t\tvar edge_x: float = minf(fx, 1.0 - fx)
\t\t\tvar edge_y: float = minf(fy, 1.0 - fy)
\t\t\tvar mortar: float = smoothstep(0.018, 0.055, minf(edge_x, edge_y))
\t\t\tvar bevel: float = smoothstep(0.055, 0.14, minf(edge_x, edge_y))
\t\t\tvar grain: float = n_grain.get_noise_2d(float(x), float(y)) * 0.5 + 0.5
\t\t\tvar puddle: float = smoothstep(0.08, 0.32, n_puddle.get_noise_2d(float(x), float(y)))
\t\t\tvar tile_var: float = fposmod(sin(float(row_i * 19 + col_i * 43 + seed_val)) * 43758.5, 1.0)
\t\t\tvar h: float = mortar * (0.45 + 0.35 * bevel + 0.2 * grain)
\t\t\theight_buf[y * size + x] = h
\t\t\tvar base_v: float = lerpf(0.11, 0.23 + tile_var * 0.08, mortar) + (grain - 0.5) * 0.06
\t\t\tvar wet_tint: float = lerpf(1.0, 0.72, puddle)
\t\t\talb_img.set_pixel(x, y, Color(base_v * 0.88 * wet_tint, base_v * 0.94 * wet_tint, base_v * 1.12 * wet_tint, 1.0))
\t\t\tvar rgh: float = clampf(lerpf(0.88, lerpf(0.68, 0.14, puddle), mortar) + (grain - 0.5) * 0.12, 0.08, 0.96)
\t\t\trgh_img.set_pixel(x, y, Color(rgh, rgh, rgh, 1.0))
\tvar norm_img := Image.create(size, size, false, Image.FORMAT_RGBA8)
\tfor y in size:
\t\tvar ym: int = (y - 1 + size) % size
\t\tvar yp: int = (y + 1) % size
\t\tfor x in size:
\t\t\tvar xm: int = (x - 1 + size) % size
\t\t\tvar xp: int = (x + 1) % size
\t\t\tvar dx: float = (height_buf[y * size + xp] - height_buf[y * size + xm]) * 2.8
\t\t\tvar dy: float = (height_buf[yp * size + x] - height_buf[ym * size + x]) * 2.8
\t\t\tvar nv := Vector3(-dx, -dy, 1.0).normalized()
\t\t\tnorm_img.set_pixel(x, y, Color(nv.x * 0.5 + 0.5, nv.y * 0.5 + 0.5, nv.z * 0.5 + 0.5, 1.0))
\treturn {
\t\t"albedo": ImageTexture.create_from_image(alb_img),
\t\t"normal": ImageTexture.create_from_image(norm_img),
\t\t"roughness": ImageTexture.create_from_image(rgh_img),
\t}

static func radial_particle_tex(size: int = 64) -> ImageTexture:
\t## Smooth radial glow sprite guaranteed never to render as an opaque square quad.
\tvar img := Image.create(size, size, false, Image.FORMAT_RGBA8)
\tvar inv: float = 2.0 / float(size)
\tfor y in size:
\t\tvar ny: float = (float(y) + 0.5) * inv - 1.0
\t\tfor x in size:
\t\t\tvar nx: float = (float(x) + 0.5) * inv - 1.0
\t\t\tvar d: float = sqrt(nx * nx + ny * ny)
\t\t\tvar alpha: float = clampf(1.0 - smoothstep(0.08, 0.96, d), 0.0, 1.0)
\t\t\tvar core: float = clampf(1.0 - smoothstep(0.0, 0.42, d), 0.0, 1.0)
\t\t\tvar v: float = clampf(0.55 + 0.45 * core, 0.0, 1.0)
\t\t\timg.set_pixel(x, y, Color(v, v, v, alpha * alpha))
\treturn ImageTexture.create_from_image(img)

static func rune_circle_tex(size: int = 256, rings: int = 3, spokes: int = 8, seed_val: int = 7) -> ImageTexture:
\t## Crisp SDF-based arcane targeting circle with concentric rings, geometric ticks, and star spokes.
\tvar img := Image.create(size, size, false, Image.FORMAT_RGBA8)
\tvar inv: float = 2.0 / float(size)
\tvar spk: float = float(maxi(spokes, 4))
\tfor y in size:
\t\tvar ny: float = (float(y) + 0.5) * inv - 1.0
\t\tfor x in size:
\t\t\tvar nx: float = (float(x) + 0.5) * inv - 1.0
\t\t\tvar r: float = sqrt(nx * nx + ny * ny)
\t\t\tvar ang: float = atan2(ny, nx)
\t\t\tvar val: float = 0.0
\t\t\t# Outer sharp boundary ring
\t\t\tval = maxf(val, 1.0 - smoothstep(0.008, 0.032, absf(r - 0.91)))
\t\t\tif rings >= 2:
\t\t\t\tval = maxf(val, (1.0 - smoothstep(0.006, 0.024, absf(r - 0.74))) * 0.85)
\t\t\tif rings >= 3:
\t\t\t\tval = maxf(val, (1.0 - smoothstep(0.005, 0.022, absf(r - 0.42))) * 0.75)
\t\t\t# Angular rune ticks between outer rings
\t\t\tif r > 0.74 and r < 0.91:
\t\t\t\tvar seg: float = absf(sin((ang + float(seed_val) * 0.13) * spk * 2.0))
\t\t\t\tval = maxf(val, smoothstep(0.86, 0.98, seg) * 0.78)
\t\t\t# Geometric inner star polygon
\t\t\tif r < 0.74 and r > 0.12:
\t\t\t\tvar sector: float = fposmod(ang + PI, TAU / spk) - (PI / spk)
\t\t\t\tvar poly_r: float = 0.58 / maxf(cos(sector), 0.35)
\t\t\t\tval = maxf(val, (1.0 - smoothstep(0.006, 0.022, absf(r - poly_r))) * 0.72)
\t\t\t# Soft inner aura fill
\t\t\tvar aura: float = clampf((1.0 - smoothstep(0.0, 0.92, r)) * 0.18, 0.0, 0.2)
\t\t\tvar final_a: float = clampf(maxf(val, aura) * (1.0 - smoothstep(0.94, 0.99, r)), 0.0, 1.0)
\t\t\timg.set_pixel(x, y, Color(1.0, 1.0, 1.0, final_a))
\treturn ImageTexture.create_from_image(img)

static func branch_crack_tex(size: int = 256, branches: int = 10, seed_val: int = 42) -> ImageTexture:
\t## Procedural branching crack/scorch/frost decal map (R=edge intensity, G=growth timing 0..1, B=core glow).
\tvar rng := RandomNumberGenerator.new()
\trng.seed = seed_val
\tvar segs: Array = []
\tfor bi in range(maxi(branches, 4)):
\t\tvar ang: float = float(bi) / float(maxi(branches, 4)) * TAU + rng.randf_range(-0.22, 0.22)
\t\tvar cur := Vector2.ZERO
\t\tvar steps: int = 6
\t\tfor si in range(steps):
\t\t\tvar t0: float = float(si) / float(steps)
\t\t\tvar t1: float = float(si + 1) / float(steps)
\t\t\tvar step_len: float = rng.randf_range(0.11, 0.17)
\t\t\tvar nxt: Vector2 = cur + Vector2(cos(ang), sin(ang)) * step_len
\t\t\tvar w0: float = lerpf(0.026, 0.006, t0)
\t\t\tvar w1: float = lerpf(0.026, 0.006, t1)
\t\t\tsegs.append([cur, nxt, w0, w1, t0, t1])
\t\t\tif si >= 1 and si <= 4 and rng.randf() < 0.65:
\t\t\t\tvar side_ang: float = ang + rng.randf_range(0.45, 0.95) * (1.0 if rng.randf() > 0.5 else -1.0)
\t\t\t\tvar twig: Vector2 = nxt + Vector2(cos(side_ang), sin(side_ang)) * rng.randf_range(0.09, 0.18)
\t\t\t\tsegs.append([nxt, twig, w1 * 0.8, 0.004, t1, minf(t1 + 0.18, 1.0)])
\t\t\tcur = nxt
\t\t\tang += rng.randf_range(-0.32, 0.32)
\tvar img := Image.create(size, size, false, Image.FORMAT_RGBA8)
\tvar inv: float = 2.0 / float(size)
\tfor y in size:
\t\tvar ny: float = (float(y) + 0.5) * inv - 1.0
\t\tfor x in size:
\t\t\tvar nx: float = (float(x) + 0.5) * inv - 1.0
\t\t\tvar p := Vector2(nx, ny)
\t\t\tvar best_d: float = 1.0
\t\t\tvar best_t: float = 1.0
\t\t\tfor s: Array in segs:
\t\t\t\tvar a: Vector2 = s[0]
\t\t\t\tvar b: Vector2 = s[1]
\t\t\t\tvar ba: Vector2 = b - a
\t\t\t\tvar h: float = clampf((p - a).dot(ba) / maxf(ba.length_squared(), 1e-6), 0.0, 1.0)
\t\t\t\tvar d: float = p.distance_to(a + ba * h) - lerpf(float(s[2]), float(s[3]), h)
\t\t\t\tif d < best_d:
\t\t\t\t\tbest_d = d
\t\t\t\t\tbest_t = lerpf(float(s[4]), float(s[5]), h)
\t\t\tvar edge: float = clampf(1.0 - smoothstep(0.0, 0.035, best_d), 0.0, 1.0)
\t\t\tvar core: float = clampf(1.0 - smoothstep(-0.006, 0.008, best_d), 0.0, 1.0)
\t\t\tvar mask: float = 1.0 - smoothstep(0.82, 0.98, p.length())
\t\t\timg.set_pixel(x, y, Color(edge * mask, best_t, core * mask, edge * mask))
\treturn ImageTexture.create_from_image(img)

static func wood_pbr_maps(size: int = 256, seed_val: int = 203) -> Dictionary:
\t## Generates hand-painted timber plank albedo, Sobel normal, and roughness maps (for cabins, doors, fences, crates, staves).
\tvar n_grain := FastNoiseLite.new()
\tn_grain.seed = seed_val
\tn_grain.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
\tn_grain.fractal_octaves = 4
\tn_grain.frequency = 0.06
\tvar height_buf := PackedFloat32Array()
\theight_buf.resize(size * size)
\tvar alb_img := Image.create(size, size, false, Image.FORMAT_RGBA8)
\tvar rgh_img := Image.create(size, size, false, Image.FORMAT_L8)
\tvar planks: float = 6.0
\tfor y in size:
\t\tvar vy: float = float(y) / float(size)
\t\tvar pf: float = vy * planks
\t\tvar pi: int = int(floor(pf))
\t\tvar fy: float = pf - float(pi)
\t\tvar seam: float = smoothstep(0.015, 0.055, minf(fy, 1.0 - fy))
\t\tvar p_var: float = fposmod(sin(float(pi * 31 + seed_val)) * 43758.5, 1.0)
\t\tfor x in size:
\t\t\tvar vx: float = float(x) / float(size)
\t\t\tvar warp: float = n_grain.get_noise_2d(vx * 36.0, vy * 95.0 + float(pi) * 7.0)
\t\t\tvar rings: float = sin((vy * 42.0 + warp * 2.8) * PI) * 0.5 + 0.5
\t\t\tvar fine: float = n_grain.get_noise_2d(vx * 18.0, vy * 180.0) * 0.5 + 0.5
\t\t\tvar h: float = seam * (0.45 + 0.35 * rings + 0.2 * fine)
\t\t\theight_buf[y * size + x] = h
\t\t\tvar tone: float = lerpf(0.24, 0.58 + (p_var - 0.5) * 0.14, seam) + (rings - 0.5) * 0.09
\t\t\talb_img.set_pixel(x, y, Color(clampf(tone * 1.15, 0.0, 1.0), clampf(tone * 0.74, 0.0, 1.0), clampf(tone * 0.46, 0.0, 1.0), 1.0))
\t\t\tvar rgh: float = clampf(lerpf(0.92, 0.68 - rings * 0.14, seam), 0.35, 0.96)
\t\t\trgh_img.set_pixel(x, y, Color(rgh, rgh, rgh, 1.0))
\tvar norm_img := Image.create(size, size, false, Image.FORMAT_RGBA8)
\tfor y in size:
\t\tvar ym: int = (y - 1 + size) % size
\t\tvar yp: int = (y + 1) % size
\t\tfor x in size:
\t\t\tvar xm: int = (x - 1 + size) % size
\t\t\tvar xp: int = (x + 1) % size
\t\t\tvar dx: float = (height_buf[y * size + xp] - height_buf[y * size + xm]) * 2.4
\t\t\tvar dy: float = (height_buf[yp * size + x] - height_buf[ym * size + x]) * 2.4
\t\t\tvar nv := Vector3(-dx, -dy, 1.0).normalized()
\t\t\tnorm_img.set_pixel(x, y, Color(nv.x * 0.5 + 0.5, nv.y * 0.5 + 0.5, nv.z * 0.5 + 0.5, 1.0))
\treturn {
\t\t"albedo": ImageTexture.create_from_image(alb_img),
\t\t"normal": ImageTexture.create_from_image(norm_img),
\t\t"roughness": ImageTexture.create_from_image(rgh_img),
\t}

static func roof_shingle_maps(size: int = 256, seed_val: int = 307) -> Dictionary:
\t## Generates staggered scalloped roof shingle albedo, Sobel normal, and roughness maps with subtle weathering.
\tvar n_tex := FastNoiseLite.new()
\tn_tex.seed = seed_val
\tn_tex.frequency = 0.05
\tvar height_buf := PackedFloat32Array()
\theight_buf.resize(size * size)
\tvar alb_img := Image.create(size, size, false, Image.FORMAT_RGBA8)
\tvar rgh_img := Image.create(size, size, false, Image.FORMAT_L8)
\tvar rows: float = 8.0
\tvar cols: float = 8.0
\tfor y in size:
\t\tvar vy: float = float(y) / float(size)
\t\tvar rf: float = vy * rows
\t\tvar ri: int = int(floor(rf))
\t\tvar fy: float = rf - float(ri)
\t\tvar stag: float = 0.5 if (ri % 2) == 1 else 0.0
\t\tfor x in size:
\t\t\tvar vx: float = float(x) / float(size)
\t\t\tvar cf: float = vx * cols + stag
\t\t\tvar ci: int = int(floor(cf))
\t\t\tvar fx: float = cf - float(ci)
\t\t\tvar lip: float = smoothstep(0.0, 0.14, fy) * smoothstep(0.02, 0.08, minf(fx, 1.0 - fx))
\t\t\tvar slope_h: float = lerpf(0.95, 0.35, fy) * lip
\t\t\tvar grain: float = n_tex.get_noise_2d(float(x), float(y)) * 0.5 + 0.5
\t\t\tvar tile_v: float = fposmod(sin(float(ri * 23 + ci * 53 + seed_val)) * 43758.5, 1.0)
\t\t\theight_buf[y * size + x] = slope_h * (0.85 + 0.15 * grain)
\t\t\tvar shade: float = lerpf(0.18, 0.44 + (tile_v - 0.5) * 0.12, lip) * (0.85 + 0.25 * fy)
\t\t\talb_img.set_pixel(x, y, Color(clampf(shade * 1.18, 0.0, 1.0), clampf(shade * 0.62, 0.0, 1.0), clampf(shade * 0.52, 0.0, 1.0), 1.0))
\t\t\tvar rgh: float = clampf(0.76 - lip * 0.16 + (grain - 0.5) * 0.12, 0.38, 0.94)
\t\t\trgh_img.set_pixel(x, y, Color(rgh, rgh, rgh, 1.0))
\tvar norm_img := Image.create(size, size, false, Image.FORMAT_RGBA8)
\tfor y in size:
\t\tvar ym: int = (y - 1 + size) % size
\t\tvar yp: int = (y + 1) % size
\t\tfor x in size:
\t\t\tvar xm: int = (x - 1 + size) % size
\t\t\tvar xp: int = (x + 1) % size
\t\t\tvar dx: float = (height_buf[y * size + xp] - height_buf[y * size + xm]) * 3.0
\t\t\tvar dy: float = (height_buf[yp * size + x] - height_buf[ym * size + x]) * 3.0
\t\t\tvar nv := Vector3(-dx, -dy, 1.0).normalized()
\t\t\tnorm_img.set_pixel(x, y, Color(nv.x * 0.5 + 0.5, nv.y * 0.5 + 0.5, nv.z * 0.5 + 0.5, 1.0))
\treturn {
\t\t"albedo": ImageTexture.create_from_image(alb_img),
\t\t"normal": ImageTexture.create_from_image(norm_img),
\t\t"roughness": ImageTexture.create_from_image(rgh_img),
\t}

static func foliage_sprig_tex(size: int = 128, seed_val: int = 409) -> ImageTexture:
\t## Painterly multi-leaf cluster sprite (soft alpha edges, sunlit leaf variation) for crisp Ghibli foliage cards.
\tvar rng := RandomNumberGenerator.new()
\trng.seed = seed_val
\tvar leaves: Array[Vector4] = []
\tfor i in 14:
\t\tvar ang: float = float(i) / 14.0 * TAU + rng.randf_range(-0.22, 0.22)
\t\tvar dist: float = rng.randf_range(0.08, 0.54)
\t\tleaves.append(Vector4(cos(ang) * dist, sin(ang) * dist, rng.randf_range(0.18, 0.30), rng.randf_range(0.75, 1.05)))
\tvar img := Image.create(size, size, false, Image.FORMAT_RGBA8)
\tvar inv: float = 2.0 / float(size)
\tfor y in size:
\t\tvar ny: float = (float(y) + 0.5) * inv - 1.0
\t\tfor x in size:
\t\t\tvar nx: float = (float(x) + 0.5) * inv - 1.0
\t\t\tvar alpha: float = 0.0
\t\t\tvar shade: float = 0.85
\t\t\tfor lf in leaves:
\t\t\t\tvar d: float = Vector2(nx - lf.x, (ny - lf.y) * 1.25).length()
\t\t\t\tvar a: float = 1.0 - smoothstep(lf.z * 0.65, lf.z, d)
\t\t\t\tif a > alpha:
\t\t\t\t\talpha = a
\t\t\t\t\tshade = lf.w * (0.85 + 0.2 * (1.0 - ny * 0.5))
\t\t\timg.set_pixel(x, y, Color(clampf(0.42 * shade, 0.0, 1.0), clampf(0.76 * shade, 0.0, 1.0), clampf(0.36 * shade, 0.0, 1.0), clampf(alpha, 0.0, 1.0)))
\treturn ImageTexture.create_from_image(img)
`;

export function getGodotCraftKitFiles() {
  return [
    { path: 'scripts/craft/sdf_sculpt.gd', content: SDF_SCULPT_GD },
    { path: 'scripts/craft/tex_baker.gd', content: TEX_BAKER_GD },
    ...getGodotCinemaShaderFiles(),
  ];
}
