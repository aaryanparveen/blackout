"""Export the city model (`blender/kiroween-city.blend`) to a web-ready GLB.

Run (Blender 5.x, background):
  blender --background blender/kiroween-city.blend --python tools/export_city.py -- <out.glb>

What it fixes, so the scene looks right in three.js:
  * Diffuse BSDF materials (unsupported by the glTF exporter, exported as white)
    are rebuilt as Principled BSDF with the same colour.
  * Emission-only materials become black Principled + emission, so glTF keeps the glow.
  * The two poster materials that ran a phone photo through a colour ramp are baked
    into small PNGs. The original 48 MP photo (with its EXIF metadata) is not exported.
  * The sky plane and Blender lights are dropped: the site draws its own sky and lights.
  * The BlenderKit car ("car model") is dropped until its licence is confirmed for an
    open-source repo. The hand-made car in Props stays.
Procedural textures (paving bricks, sky gradient) are recreated in shaders on the web side.
"""
import bpy, sys, os
import numpy as np

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = os.path.abspath(argv[0] if argv else "city.raw.glb")
TEX_DIR = os.path.join(os.path.dirname(OUT), "baked")
os.makedirs(TEX_DIR, exist_ok=True)

DROP_OBJECTS = {"car model"}
DROP_COLLECTIONS = {"Sky", "Lights"}

# --- 1. drop objects we redraw or cannot ship ----------------------------------------
for col_name in DROP_COLLECTIONS:
    col = bpy.data.collections.get(col_name)
    if col:
        for o in list(col.objects):
            bpy.data.objects.remove(o, do_unlink=True)
for o in list(bpy.data.objects):
    if o.name in DROP_OBJECTS or o.type == "LIGHT":
        bpy.data.objects.remove(o, do_unlink=True)


# --- 2. bake the colour-ramped photo posters into small textures -------------------------
def bake_ramp_poster(mat, size=(512, 384)):
    """Replace image->ColorRamp->Emission with a baked emissive PNG (no EXIF)."""
    nt = mat.node_tree
    tex = next((n for n in nt.nodes if n.type == "TEX_IMAGE" and n.image), None)
    ramp = next((n for n in nt.nodes if n.type == "VALTORGB"), None)
    if not tex or not ramp:
        return None
    src = tex.image.copy()
    src.scale(*size)
    w, h = src.size
    px = np.empty(w * h * 4, dtype=np.float32)
    src.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)
    # Blender's implicit colour->float conversion uses luminance in scene-linear
    lum = px[..., 0] * 0.2126 + px[..., 1] * 0.7152 + px[..., 2] * 0.0722
    els = list(ramp.color_ramp.elements)
    pos = np.array([e.position for e in els], dtype=np.float32)
    cols = np.array([list(e.color) for e in els], dtype=np.float32)
    out = np.empty_like(px)
    for c in range(4):
        out[..., c] = np.interp(lum, pos, cols[:, c])  # linear ramp, clamped at the ends
    img = bpy.data.images.new(mat.name + "_poster", w, h, alpha=False)
    img.colorspace_settings.name = "sRGB"
    img.pixels.foreach_set(out.ravel())
    path = os.path.join(TEX_DIR, mat.name.replace(".", "_") + "_poster.png")
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(src)
    return img


def socket_color(sock):
    v = sock.default_value
    return (v[0], v[1], v[2], 1.0)


def rebuild(mat):
    if not mat.node_tree:
        return
    nt = mat.node_tree
    nodes = nt.nodes
    out = next((n for n in nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None) \
        or next((n for n in nodes if n.type == "OUTPUT_MATERIAL"), None)
    if not out or not out.inputs["Surface"].is_linked:
        return
    shader = out.inputs["Surface"].links[0].from_node
    if shader.type == "BSDF_PRINCIPLED":
        return  # already exports correctly

    base = (0.0, 0.0, 0.0, 1.0)
    emit = None
    emit_strength = 0.0
    poster = None

    if shader.type == "BSDF_DIFFUSE":
        col_in = shader.inputs["Color"]
        if col_in.is_linked and col_in.links[0].from_node.type == "TEX_BRICK":
            b = col_in.links[0].from_node
            c1, c2, m = (socket_color(b.inputs[k]) for k in ("Color1", "Color2", "Mortar"))
            base = tuple((c1[i] * 0.45 + c2[i] * 0.45 + m[i] * 0.10) for i in range(3)) + (1.0,)
            mat["web_brick"] = [list(c1), list(c2), list(m)]  # the site redraws the pattern
        elif col_in.is_linked:
            base = (0.5, 0.5, 0.5, 1.0)
        else:
            base = socket_color(col_in)
        # Material.002: diffuse output but an orphan emission poster in the tree
        if any(n.type == "VALTORGB" for n in nodes) and any(n.type == "TEX_IMAGE" for n in nodes):
            poster = bake_ramp_poster(mat)
    elif shader.type == "EMISSION":
        col_in = shader.inputs["Color"]
        emit_strength = shader.inputs["Strength"].default_value
        if col_in.is_linked:
            poster = bake_ramp_poster(mat)
            emit = (1.0, 1.0, 1.0, 1.0)
        else:
            emit = socket_color(col_in)
    else:
        base = (0.5, 0.5, 0.5, 1.0)

    for n in list(nodes):
        if n != out:
            nodes.remove(n)
    p = nodes.new("ShaderNodeBsdfPrincipled")
    p.inputs["Base Color"].default_value = base
    p.inputs["Roughness"].default_value = 1.0
    p.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in p.inputs:
        p.inputs["Specular IOR Level"].default_value = 0.0
    if poster:
        t = nodes.new("ShaderNodeTexImage")
        t.image = poster
        nt.links.new(t.outputs["Color"], p.inputs["Emission Color"])
        p.inputs["Emission Strength"].default_value = 1.0
        p.inputs["Base Color"].default_value = (0, 0, 0, 1)
    elif emit:
        p.inputs["Emission Color"].default_value = emit
        p.inputs["Emission Strength"].default_value = max(emit_strength, 1.0)
        p.inputs["Base Color"].default_value = (0, 0, 0, 1)
    nt.links.new(p.outputs["BSDF"], out.inputs["Surface"])


for m in bpy.data.materials:
    rebuild(m)

# the original photo must not travel with the site (in the repo's copy it is already the small "poster_photo")
for img in list(bpy.data.images):
    if img.name.startswith("IMG_"):
        bpy.data.images.remove(img)

# no asset-library bookkeeping in the export: BlenderKit records what it downloaded (with local file paths and
# download links) as custom properties, and export_extras would carry them into the GLB
for idb in [*bpy.data.scenes, *bpy.data.objects, *bpy.data.materials, *bpy.data.meshes, *bpy.data.images]:
    for k in list(idb.keys()):
        if "blenderkit" in k.lower() or k.lower() == "assets used":
            del idb[k]

# --- 3. export -------------------------------------------------------------------------
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format="GLB",
    export_apply=True,          # bakes the Solidify ink outlines
    export_lights=False,
    export_cameras=True,        # the authored hero camera, used as the first shot
    export_yup=True,
    export_extras=True,         # custom props such as web_brick
    export_image_format="AUTO",
)
print("EXPORTED", OUT, os.path.getsize(OUT))
