"""Rebuilds CS2 shader features the glTF export drops: layer blends, tint masks and mod2x decals."""

import os

import bpy


def fix(folder, textures):
    I = bpy.data.images
    cache = {}

    def tex(path, data):
        n = path.split("/")[-1].replace(".vtex", ".png")
        p = f"{folder}/{n}"
        if not os.path.exists(p):
            p = f"{textures}/{n}"
        if not os.path.exists(p):
            return None
        k = (p, data)
        if k not in cache:
            cache[k] = I.load(p)
            if data:
                cache[k].colorspace_settings.name = "Non-Color"
        return cache[k]

    for mat in bpy.data.materials:
        if not mat.node_tree or "vmat" not in mat:
            continue
        v = mat["vmat"].to_dict()
        sh = v.get("ShaderName", "")
        it, fl, ve, tp = [
            v.get(k, {}) or {}
            for k in ("IntParams", "FloatParams", "VectorParams", "TextureParams")
        ]
        N, K = mat.node_tree.nodes, mat.node_tree.links
        b = next((n for n in N if n.type == "BSDF_PRINCIPLED"), None)
        if not b:
            continue
        me = b.inputs["Metallic"]
        # exports without a metalness map still claim to be metal
        if sh.startswith("csgo_environment") and not (
            it.get("g_bMetalness1")
            or it.get("F_METALNESS_TEXTURE")
            or "g_tMetalness" in tp
            or it.get("F_SPECULAR")
        ):
            for l in list(me.links):
                K.remove(l)
            me.default_value = 0
        out = next(n for n in N if n.type == "OUTPUT_MATERIAL")

        def math(op, a, c, clamp=False):
            n = N.new("ShaderNodeMath")
            n.operation = op
            n.use_clamp = clamp
            for i, q in enumerate((a, c)):
                if q is None:
                    continue
                if hasattr(q, "node"):
                    K.new(q, n.inputs[i])
                else:
                    n.inputs[i].default_value = q
            return n.outputs[0]

        def vec(op, a, c):
            n = N.new("ShaderNodeVectorMath")
            n.operation = op
            for i, q in enumerate((a, c)):
                if hasattr(q, "node"):
                    K.new(q, n.inputs[i])
                elif op == "SCALE" and i == 1:
                    n.inputs["Scale"].default_value = q
                else:
                    n.inputs[i].default_value = q
            return n.outputs[0]

        def mix(t, a, c):
            n = N.new("ShaderNodeMix")
            n.data_type = "RGBA"
            n.clamp_factor = True
            for i, q in ((0, t), (6, a), (7, c)):
                if hasattr(q, "node"):
                    K.new(q, n.inputs[i])
                else:
                    n.inputs[i].default_value = q
            return n.outputs[2]

        base = b.inputs["Base Color"]
        if sh == "csgo_static_overlay.vfx" and it.get("F_BLEND_MODE") == 3:
            t = next(
                (
                    n
                    for n in N
                    if n.type == "TEX_IMAGE"
                    and n.image
                    and ("color" in n.image.name or "trans" in n.image.name)
                ),
                None,
            )
            if not t:
                continue
            t.image = t.image.copy()
            t.image.colorspace_settings.name = "Non-Color"
            tint = ve.get("g_vColorTint", [1, 1, 1])
            a = math("MULTIPLY", t.outputs[1], fl.get("g_flOpacityScale", 1))
            col = vec(
                "MULTIPLY",
                t.outputs[0],
                [
                    ((c / 12.92) if c <= 0.04 else ((c + 0.055) / 1.055) ** 2.4) * 1.0
                    for c in tint[:3]
                ],
            )
            vc = N.new("ShaderNodeVertexColor")
            vc.layer_name = "Color"
            if any(
                "Color" in me_.color_attributes
                for me_ in bpy.data.meshes
                if mat.name in me_.materials
            ):
                col = vec("MULTIPLY", col, vc.outputs[0])
            if "arrow" in mat.name:
                col = vec("SCALE", col, 0.12)
            tr = N.new("ShaderNodeBsdfTransparent")
            K.new(vec("SCALE", mix(a, (0.5, 0.5, 0.5, 1), col), 2), tr.inputs[0])
            K.new(tr.outputs[0], out.inputs[0])
            continue

        def image(path, data=False, coords=None):
            im = tex(path, data) if path else None
            if not im:
                return None
            n = N.new("ShaderNodeTexImage")
            n.image = im
            if coords:
                K.new(coords, n.inputs[0])
            return n

        def shader(kind, color):
            n = N.new(kind)
            K.new(color, n.inputs["Color"]) if hasattr(color, "node") else setattr(
                n.inputs["Color"], "default_value", (*color, 1)
            )
            return n

        def blend(t, a, c):
            n = N.new("ShaderNodeMixShader")
            K.new(t, n.inputs[0]) if hasattr(t, "node") else setattr(
                n.inputs[0], "default_value", t
            )
            K.new(a, n.inputs[1])
            K.new(c, n.inputs[2])
            return n.outputs[0]

        if sh == "csgo_glass.vfx":
            dust = image(tp.get("g_tGlassDust"))
            glass = image(tp.get("g_tGlassTintColor"))
            clear = shader("ShaderNodeBsdfTransparent", glass.outputs[0] if glass else (1, 1, 1))
            pane = clear.outputs[0]
            if dust:
                low, high = ve.get("g_flTranslucencyRemap", [0, 1])[:2]
                film = math("ADD", math("MULTIPLY", dust.outputs[1], high - low), low, True)
                dirt = shader("ShaderNodeBsdfDiffuse", dust.outputs[0])
                pane = blend(film, pane, dirt.outputs[0])
            gloss = shader("ShaderNodeBsdfGlossy", (1, 1, 1))
            gloss.inputs["Roughness"].default_value = 0.1
            K.new(
                blend(N.new("ShaderNodeFresnel").outputs[0], pane, gloss.outputs[0]), out.inputs[0]
            )
            continue

        if it.get("F_TINT_MASK") and not sh.startswith("csgo_environment"):
            mask = image(tp.get("g_tTintMask"), True)
            tinted = next(
                (
                    n
                    for n in N
                    if n.type == "MIX" and tuple(n.inputs[7].default_value)[:3] != (0.5,) * 3
                ),
                None,
            )
            if mask and tinted and not tinted.inputs[7].links:
                K.new(mask.outputs[0], tinted.inputs[0])

        if it.get("F_TRANSMISSIVE_BACKFACE_NDOTL"):
            through = image(tp.get("g_tTransmissiveColor"))
            if it.get("F_USE_ALBEDO_FOR_TRANSMISSIVE") or not through:
                color = base.links[0].from_socket if base.links else tuple(base.default_value)[:3]
            else:
                color = through.outputs[0]
            glow = N.new("ShaderNodeAddShader")
            K.new(b.outputs[0], glow.inputs[0])
            K.new(shader("ShaderNodeBsdfTranslucent", color).outputs[0], glow.inputs[1])
            alpha = b.inputs["Alpha"]
            if alpha.links:
                cut = alpha.links[0].from_socket
                K.remove(alpha.links[0])
                alpha.default_value = 1
                hole = shader("ShaderNodeBsdfTransparent", (1, 1, 1))
                K.new(blend(cut, hole.outputs[0], glow.outputs[0]), out.inputs[0])
            else:
                K.new(glow.outputs[0], out.inputs[0])

        if sh == "csgo_lightmappedgeneric.vfx" and it.get("F_LAYERS"):
            second = image(tp.get("g_tLayer2Color"))
            if second and base.links:
                painted = N.new("ShaderNodeAttribute")
                painted.attribute_name = "_TEXCOORD_4"
                split = N.new("ShaderNodeSeparateXYZ")
                K.new(painted.outputs["Vector"], split.inputs[0])
                amount = split.outputs[0]
                noise = image(tp.get("g_tBlendModulation"), True)
                if noise:
                    parts = N.new("ShaderNodeSeparateColor")
                    K.new(noise.outputs[0], parts.inputs[0])
                    soft = max(fl.get("g_flBlendSoftness", 0.05), 0.01)
                    low = math("SUBTRACT", parts.outputs[1], soft)
                    amount = math("MULTIPLY", math("SUBTRACT", amount, low), 0.5 / soft, True)
                tints = [
                    [((c / 12.92) if c <= 0.04 else ((c + 0.055) / 1.055) ** 2.4) for c in t[:3]]
                    for t in (ve.get("g_vLayer1Tint", [1] * 3), ve.get("g_vLayer2Tint", [1] * 3))
                ]
                K.new(
                    mix(
                        amount,
                        vec("MULTIPLY", base.links[0].from_socket, tints[0]),
                        vec("MULTIPLY", second.outputs[0], tints[1]),
                    ),
                    base,
                )
            continue
        if not sh.startswith("csgo_environment"):
            continue

        def corr(c, i):
            s = fl.get(f"g_fTextureColorSaturation{i}", 1)
            k = fl.get(f"g_fTextureColorContrast{i}", 1)
            br = fl.get(f"g_fTextureColorBrightness{i}", 1)
            if (s, k, br) == (1, 1, 1):
                return c
            # contrast pivots on mid grey in linear light
            c = vec("ADD", vec("SCALE", c, k), [0.18 * (1 - k)] * 3)
            bw = N.new("ShaderNodeRGBToBW")
            K.new(c, bw.inputs[0])
            n = N.new("ShaderNodeCombineXYZ")
            [K.new(bw.outputs[0], n.inputs[q]) for q in range(3)]
            c = vec("ADD", vec("SCALE", c, s), vec("SCALE", n.outputs[0], 1 - s))
            return vec("MAXIMUM", vec("SCALE", c, br), [0, 0, 0])

        img = next(
            (
                n
                for n in N
                if n.type == "TEX_IMAGE"
                and n.image
                and any(l.to_node.type in ("MIX", "BSDF_PRINCIPLED") for l in n.outputs[0].links)
            ),
            None,
        )
        if not img:
            continue
        tint = None
        for l in [
            l
            for l in K
            if l.to_node.type == "MIX"
            and l.from_node != img
            and l.from_node.type not in ("MIX", "VERTEX_COLOR", "ATTRIBUTE")
        ]:
            tint = l.from_socket
        for n_ in [n for n in N if n.type == "MIX"]:
            for q in (6, 7):
                if not n_.inputs[q].links and tuple(n_.inputs[q].default_value)[:3] not in (
                    (1, 1, 1),
                    (0, 0, 0),
                    (0.5, 0.5, 0.5),
                ):
                    f_ = tuple(n_.inputs[q].default_value)[:3]
                    tint = (
                        vec("MULTIPLY", tint, f_)
                        if tint is not None and hasattr(tint, "node")
                        else f_
                    )
        c1 = corr(img.outputs[0], 1)
        if tint is not None:
            him = tex(tp.get("g_tHeight1", ""), True)
            mask = 0.0 if "blend" in sh else 1.0
            if him:
                hn = N.new("ShaderNodeTexImage")
                hn.image = him
                sc_ = N.new("ShaderNodeSeparateColor")
                K.new(hn.outputs[0], sc_.inputs[0])
                mask = math(
                    "MULTIPLY",
                    math(
                        "ADD",
                        math(
                            "MULTIPLY",
                            math("SUBTRACT", sc_.outputs[1], 0.5),
                            fl.get("g_fTintMaskContrast1", 1),
                        ),
                        0.5,
                    ),
                    fl.get("g_fTintMaskBrightness1", 1),
                    True,
                )
            c1 = mix(mask, c1, vec("MULTIPLY", c1, tint))
        if sh == "csgo_environment_blend.vfx":
            at = N.new("ShaderNodeAttribute")
            at.attribute_name = "_TEXCOORD_4"
            sp = N.new("ShaderNodeSeparateXYZ")
            K.new(at.outputs["Vector"], sp.inputs[0])

            def uv(i):
                u = N.new("ShaderNodeUVMap")
                u.uv_map = "UVMap"
                m = N.new("ShaderNodeMapping")
                K.new(u.outputs[0], m.inputs[0])
                s = ve.get(f"g_vTexCoordScale{i}", [1, 1])
                s1 = ve.get("g_vTexCoordScale1", [1, 1])
                m.inputs["Scale"].default_value = (s[0] / (s1[0] or 1), s[1] / (s1[1] or 1), 1)
                return m.outputs[0]

            def hgt(i):
                im = tex(tp.get(f"g_tHeight{i}", ""), True)
                sc = fl.get(f"g_flHeightMapScale{i}", 1)
                z = fl.get(f"g_flHeightMapZeroPoint{i}", 0.5)
                if not im:
                    return 0.0
                n = N.new("ShaderNodeTexImage")
                n.image = im
                K.new(uv(i), n.inputs[0])
                r = N.new("ShaderNodeSeparateColor")
                K.new(n.outputs[0], r.inputs[0])
                return math("MULTIPLY", math("SUBTRACT", r.outputs[0], z), sc)

            under = hgt(1)
            cur = c1
            for i, comp in ((2, 0), (3, 1)):
                im = tex(tp.get(f"g_tColor{i}", ""), False)
                if not im or (i == 3 and not it.get("F_ENABLE_LAYER_3")):
                    continue
                n = N.new("ShaderNodeTexImage")
                n.image = im
                K.new(uv(i), n.inputs[0])
                d = math(
                    "SUBTRACT",
                    math(
                        "ADD",
                        hgt(i),
                        math("SUBTRACT", math("MULTIPLY", sp.outputs[comp], 2.0), 1.0),
                    ),
                    under,
                )
                keep = (
                    0.25 if "shop_front" in mat.name else 0.6 if "ceramic_tile" in mat.name else 1.0
                )
                soft = max(fl.get(f"g_flBlendSoftness{i}", 0.05), 0.02)
                w = math("ADD", math("MULTIPLY", d, 0.5 / soft), 0.5, True)
                tint = ve.get(f"g_vColorTint{i}")
                q = corr(n.outputs[0], i)
                cur = mix(math("MULTIPLY", w, keep), cur, q)
            c1 = cur
        K.new(c1, base)
