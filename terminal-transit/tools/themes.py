"""Generate the alternative themes from style.css (the Obsidian default).

Every rule in style.css that uses a literal colour gets a twin under
html[data-theme="<name>"]: neutral greys are inverted onto the theme's scale and
accent colours re-mapped for contrast. Hand-tuned overrides are appended.
Run: python3 tools/themes.py   (writes theme-<name>.css for every entry in THEMES)
"""
import re, sys, pathlib

css = pathlib.Path(__file__).resolve().parent.parent.joinpath("style.css").read_text()
css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
HEX = re.compile(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")
RGBA = re.compile(r"rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)")
THEMES = {
    # CFF / SBB: white, graphite text, SBB red.
    "light": {"accent": {"amber": (163, 95, 0), "red": (208, 2, 27), "green": (29, 122, 51)},
              "lo": (0, 0, 0), "hi": (255, 255, 255)},
    # CarPostal: PostBus yellow #FFCC00 background scale, graphite text, Swiss-red accents.
    "carpostal": {"accent": {"amber": (138, 59, 0), "red": (200, 0, 26), "green": (27, 94, 40)},
                  "lo": (34, 34, 34), "hi": (255, 204, 0)},
    # BLS: dark slate scale (not inverted), BLS green #82BC00 accents; shadows stay dark.
    "bls": {"accent": {"amber": (232, 176, 74), "red": (255, 94, 80), "green": (130, 188, 0)},
            "lo": (233, 238, 228), "hi": (15, 22, 29), "shadow": 1.0},
    # System dark / light variants (chosen by app.js from prefers-color-scheme).
    # CFF / SBB at night: graphite scale, SBB red #EB0000.
    "cff-dark": {"accent": {"amber": (240, 166, 58), "red": (255, 92, 84), "green": (88, 196, 112)},
                 "lo": (236, 236, 236), "hi": (18, 18, 18), "shadow": 1.0},
    # CarPostal at night: warm graphite scale, PostBus yellow #FFCC00.
    "carpostal-dark": {"accent": {"amber": (255, 170, 51), "red": (255, 96, 80), "green": (104, 200, 112)},
                       "lo": (242, 237, 224), "hi": (22, 21, 18), "shadow": 1.0},
    # BLS by day: white and light slate, slate type, BLS green #82BC00.
    "bls-light": {"accent": {"amber": (154, 88, 0), "red": (200, 16, 46), "green": (61, 122, 0)},
                  "lo": (15, 22, 29), "hi": (255, 255, 255)},
}
T = THEMES["light"]

def kind(r, g, b):
    if max(r, g, b) - min(r, g, b) <= 40: return None
    if r > g > b: return "amber" if g > 100 else "red"
    if g >= r and g >= b: return "green"
    return "red"

def mapc(r, g, b):
    k = kind(r, g, b)
    if k: return T["accent"][k]
    t = 1 - (0.3 * r + 0.59 * g + 0.11 * b) / 255
    return tuple(round(lo + (hi - lo) * t) for lo, hi in zip(T["lo"], T["hi"]))

def hexsub(m):
    h = m.group(1)
    if len(h) == 3: h = "".join(c * 2 for c in h)
    r, g, b = mapc(*(int(h[i:i + 2], 16) for i in (0, 2, 4)))
    return f"#{r:02x}{g:02x}{b:02x}"

def rgbasub(m):
    r, g, b = (int(m.group(i)) for i in (1, 2, 3))
    a = float(m.group(4)) if m.group(4) else 1.0
    if (r, g, b) == (0, 0, 0): return f"rgba(0,0,0,{round(a * T.get('shadow', 0.22), 3)})"
    r, g, b = mapc(r, g, b)
    return f"rgba({r},{g},{b},{a})"

def prefix(sel):
    out = []
    for part in sel.split(","):
        p = part.strip()
        if p.startswith(":root"): out.append('{}'.format(f':root[data-theme="{NAME}"]') + p[5:])
        elif p.startswith("html"): out.append(f'html[data-theme="{NAME}"]' + p[4:])
        else: out.append(f'html[data-theme="{NAME}"] ' + p)
    return ",".join(out)

def rules(text):
    i, n = 0, len(text)
    while i < n:
        j = text.find("{", i)
        if j < 0: break
        pre = text[i:j].strip()
        if pre.startswith("@"):
            depth, k = 1, j + 1
            while depth:
                depth += {"{": 1, "}": -1}.get(text[k], 0); k += 1
            yield pre, text[j + 1:k - 1]
            i = k
        else:
            k = text.index("}", j)
            yield pre, text[j + 1:k]
            i = k + 1

def convert(text):
    out = []
    for pre, body in rules(text):
        if pre.startswith("@media") or pre.startswith("@supports"):
            inner = convert(body)
            if inner: out.append(f"{pre}{{\n{inner}\n}}")
            continue
        if pre.startswith("@"): continue
        decls = [d.strip() for d in body.split(";") if d.strip()]
        keep = [RGBA.sub(rgbasub, HEX.sub(hexsub, d)) for d in decls if HEX.search(d) or RGBA.search(d)]
        if keep: out.append(f"{prefix(pre)}{{{';'.join(keep)}}}")
    return "\n".join(out)

EXTRA = {"light": """
/* Hand-tuned CFF / SBB details */
:root[data-theme="light"]{--font:"Helvetica Neue",Helvetica,Arial,system-ui,sans-serif;--bg:#f6f6f6;--surface:#ffffff;--surface-2:#f0f0f0;--text:#161616;--text-muted:#636363;--dim:#999999;--border:#dcdcdc;--border-hi:#161616;--accent:#eb0000;--accent-fg:#ffffff;--warn:#9a5800;--alert:#d30000;--ok:#1b7a35;--map-route:#2b2b2b;--map-sel:#eb0000;--map-bg:#ffffff;--map-past:#b8b6b1;--map-pastfill:#efefed;color-scheme:light}
:root[data-theme="light"] .tt-dark{filter:grayscale(.35) contrast(.95) brightness(1.02)}
html[data-theme="light"] .cursor,html[data-theme="light"] .prompt{color:#eb0000}
html[data-theme="light"] .lmk-train{background:#eb0000;color:#fff;border-color:#fff;box-shadow:0 0 0 2px #eb0000,0 3px 10px rgba(0,0,0,.25)}
html[data-theme="light"] .tl li.mine .d{background:#eb0000;border-color:#eb0000;box-shadow:0 0 0 4px rgba(235,0,0,.15)}
html[data-theme="light"] .tl li.mine{background:#fdf0f0}
html[data-theme="light"] .top{border-bottom:2px solid #161616}
html[data-theme="light"] .board,html[data-theme="light"] .sheet,html[data-theme="light"] .bsheet,html[data-theme="light"] .mappanel{background:#ffffff}
html[data-theme="light"] .row:hover{background:#fafafa}
html[data-theme="light"] .row .line .mi,html[data-theme="light"] .sheettitle .mi{background:#ffffff}
html[data-theme="light"] .themesel button[aria-pressed="true"]{background:#eb0000;color:#ffffff}
html[data-theme="light"] .seg button[aria-pressed="true"]{box-shadow:inset 0 -2px 0 #eb0000}
html[data-theme="light"] input:focus-visible,html[data-theme="light"] button:focus-visible{outline-color:#eb0000}
html[data-theme="light"] .bsheet{box-shadow:0 -6px 24px rgba(0,0,0,.14)}
html[data-theme="light"] .leaflet-control-attribution{background:rgba(255,255,255,.85)!important}
""", "carpostal": """
/* Hand-tuned CarPostal details: yellow ground, graphite type, red only for accents */
:root[data-theme="carpostal"]{--font:"Helvetica Neue",Helvetica,Arial,system-ui,sans-serif;--bg:#ffcc00;--surface:#ffd633;--surface-2:#ffe066;--text:#1f1f1f;--text-muted:#5c4a00;--dim:#8c7215;--border:#e0b400;--border-hi:#1f1f1f;--accent:#d8001c;--warn:#8a4b00;--ok:#1b6b2f;--accent-fg:#ffffff;--map-route:#222222;--map-sel:#d8001c;--map-bg:#fff6cc;--map-past:#a8986a;--map-pastfill:#f2e6b8;color-scheme:light}
:root[data-theme="carpostal"] .tt-dark{filter:sepia(.3) saturate(1.15) brightness(1.02)}
html[data-theme="carpostal"] .cursor,html[data-theme="carpostal"] .prompt{color:#d8001c}
html[data-theme="carpostal"] .top{border-bottom:3px solid #222}
html[data-theme="carpostal"] .board,html[data-theme="carpostal"] .sheet,html[data-theme="carpostal"] .bsheet,html[data-theme="carpostal"] .mappanel,html[data-theme="carpostal"] .livepanel.bsheet{background:#ffffff}
html[data-theme="carpostal"] .bs-peek,html[data-theme="carpostal"] .mapmsg{background:#ffffff}
html[data-theme="carpostal"] .board .row,html[data-theme="carpostal"] .board .trow{border-color:#efe3b0}
html[data-theme="carpostal"] .row:hover{background:#fff8dc}
html[data-theme="carpostal"] .row .line .mi,html[data-theme="carpostal"] .sheettitle .mi{background:#ffcc00;border-color:#1f1f1f}
html[data-theme="carpostal"] .board .est,html[data-theme="carpostal"] .board .occ{border-color:#e0c25a}
html[data-theme="carpostal"] .themesel button[aria-pressed="true"]{background:#1f1f1f;color:#ffcc00}
html[data-theme="carpostal"] .seg button[aria-pressed="true"]{box-shadow:inset 0 -2px 0 #d8001c}
html[data-theme="carpostal"] .lmk-bus{background:#ffcc00;color:#222;border-color:#222;box-shadow:0 0 0 2px #ffcc00,0 3px 10px rgba(0,0,0,.25)}
html[data-theme="carpostal"] .lmk-train{background:#d8001c;color:#fff;border-color:#fff;box-shadow:0 0 0 2px #d8001c,0 3px 10px rgba(0,0,0,.25)}
html[data-theme="carpostal"] .tl li.mine{background:#fff1b8}
html[data-theme="carpostal"] .tl li.mine .d{background:#d8001c;border-color:#d8001c;box-shadow:0 0 0 4px rgba(216,0,28,.15)}
html[data-theme="carpostal"] .bsheet{box-shadow:0 -6px 24px rgba(0,0,0,.18)}
html[data-theme="carpostal"] .leaflet-control-attribution{background:rgba(255,250,240,.9)!important}
""", "bls": """
/* Hand-tuned BLS details: slate ground, light type, BLS green #82BC00 accents */
:root[data-theme="bls"]{--bg:#0f161d;--surface:#151e27;--surface-2:#1c2733;--text:#e9eee4;--text-muted:#96a2aa;--dim:#4f5c66;--border:#283440;--border-hi:#5b6b78;--accent:#82bc00;--accent-fg:#0f161d;--ok:#82bc00;--map-route:#c9d2cc;--map-sel:#82bc00;--map-bg:#0f161d;--map-past:#4f5c66;--map-pastfill:#18222c;color-scheme:dark}
:root[data-theme="bls"] .tt-dark{filter:invert(1) hue-rotate(180deg) grayscale(1) brightness(.8) contrast(1.1) sepia(.35) hue-rotate(170deg) saturate(1.3)}
html[data-theme="bls"] .cursor,html[data-theme="bls"] .prompt{color:#82bc00}
html[data-theme="bls"] .top{border-bottom:2px solid #82bc00}
html[data-theme="bls"] .themesel button[aria-pressed="true"],html[data-theme="bls"] .seg button[aria-pressed="true"]{background:#82bc00;color:#0f161d}
html[data-theme="bls"] .seg button[aria-pressed="true"]{box-shadow:none}
html[data-theme="bls"] .lines button[aria-pressed="true"],html[data-theme="bls"] #tNow[aria-pressed="true"]{border-color:#82bc00}
html[data-theme="bls"] .lmk-train{background:#eb0000;color:#fff;border-color:#fff;box-shadow:0 0 0 2px #eb0000,0 3px 10px rgba(0,0,0,.6)}
html[data-theme="bls"] .tl li.mine{background:#1c2733}
html[data-theme="bls"] .tl li.mine .d{background:#82bc00;border-color:#82bc00;box-shadow:0 0 0 4px rgba(130,188,0,.2)}
html[data-theme="bls"] .row:hover{background:#1a2430}
html[data-theme="bls"] .board,html[data-theme="bls"] .sheet,html[data-theme="bls"] .bsheet,html[data-theme="bls"] .mappanel{background:#131c25}
html[data-theme="bls"] .row .line .mi,html[data-theme="bls"] .sheettitle .mi{background:#1c2733;border-color:#3a4856}
html[data-theme="bls"] input:focus-visible,html[data-theme="bls"] button:focus-visible{outline-color:#82bc00}
html[data-theme="bls"] .leaflet-control-attribution{background:rgba(15,22,29,.85)!important}
""", "cff-dark": """
/* Hand-tuned CFF / SBB night details: graphite ground, light type, SBB red #EB0000 */
:root[data-theme="cff-dark"]{--font:"Helvetica Neue",Helvetica,Arial,system-ui,sans-serif;--bg:#121212;--surface:#1a1a1a;--surface-2:#242424;--text:#ececec;--text-muted:#a3a3a3;--dim:#5e5e5e;--border:#2e2e2e;--border-hi:#6b6b6b;--accent:#eb0000;--accent-fg:#ffffff;--warn:#f0a63a;--alert:#ff5c54;--ok:#58c470;--map-route:#d6d6d6;--map-sel:#eb0000;--map-bg:#121212;--map-past:#5e5e5e;--map-pastfill:#1d1d1d;color-scheme:dark}
html[data-theme="cff-dark"] .cursor,html[data-theme="cff-dark"] .prompt{color:#ff3b30}
html[data-theme="cff-dark"] .top{border-bottom:2px solid #eb0000}
html[data-theme="cff-dark"] .board,html[data-theme="cff-dark"] .sheet,html[data-theme="cff-dark"] .bsheet,html[data-theme="cff-dark"] .mappanel{background:#171717}
html[data-theme="cff-dark"] .row:hover{background:#202020}
html[data-theme="cff-dark"] .row .line .mi,html[data-theme="cff-dark"] .sheettitle .mi{background:#242424;border-color:#3d3d3d}
html[data-theme="cff-dark"] .themesel button[aria-pressed="true"]{background:#eb0000;color:#ffffff}
html[data-theme="cff-dark"] .seg button[aria-pressed="true"]{box-shadow:inset 0 -2px 0 #eb0000}
html[data-theme="cff-dark"] .lines button[aria-pressed="true"],html[data-theme="cff-dark"] #tNow[aria-pressed="true"]{border-color:#eb0000}
html[data-theme="cff-dark"] .lmk-train{background:#eb0000;color:#fff;border-color:#fff;box-shadow:0 0 0 2px #eb0000,0 3px 10px rgba(0,0,0,.6)}
html[data-theme="cff-dark"] .tl li.mine{background:#2a1414}
html[data-theme="cff-dark"] .tl li.mine .d{background:#eb0000;border-color:#eb0000;box-shadow:0 0 0 4px rgba(235,0,0,.25)}
html[data-theme="cff-dark"] input:focus-visible,html[data-theme="cff-dark"] button:focus-visible{outline-color:#eb0000}
html[data-theme="cff-dark"] .leaflet-control-attribution{background:rgba(18,18,18,.85)!important}
""", "carpostal-dark": """
/* Hand-tuned CarPostal night details: warm graphite ground, light type, PostBus yellow #FFCC00 */
:root[data-theme="carpostal-dark"]{--font:"Helvetica Neue",Helvetica,Arial,system-ui,sans-serif;--bg:#161512;--surface:#1d1c18;--surface-2:#27251f;--text:#f2ede0;--text-muted:#b3ab95;--dim:#645e4f;--border:#332f26;--border-hi:#7a7260;--accent:#ffcc00;--accent-fg:#1f1f1f;--warn:#ffaa33;--alert:#ff6050;--ok:#68c870;--map-route:#e6dfcc;--map-sel:#ffcc00;--map-bg:#161512;--map-past:#645e4f;--map-pastfill:#201e19;color-scheme:dark}
:root[data-theme="carpostal-dark"] .tt-dark{filter:invert(1) hue-rotate(180deg) grayscale(1) brightness(.78) contrast(1.12) sepia(.25)}
html[data-theme="carpostal-dark"] .cursor,html[data-theme="carpostal-dark"] .prompt{color:#ffcc00}
html[data-theme="carpostal-dark"] .top{border-bottom:3px solid #ffcc00}
html[data-theme="carpostal-dark"] .board,html[data-theme="carpostal-dark"] .sheet,html[data-theme="carpostal-dark"] .bsheet,html[data-theme="carpostal-dark"] .mappanel{background:#1b1a16}
html[data-theme="carpostal-dark"] .row:hover{background:#24221c}
html[data-theme="carpostal-dark"] .row .line .mi,html[data-theme="carpostal-dark"] .sheettitle .mi{background:#27251f;border-color:#4a4436}
html[data-theme="carpostal-dark"] .themesel button[aria-pressed="true"]{background:#ffcc00;color:#1f1f1f}
html[data-theme="carpostal-dark"] .seg button[aria-pressed="true"]{box-shadow:inset 0 -2px 0 #ffcc00}
html[data-theme="carpostal-dark"] .lines button[aria-pressed="true"],html[data-theme="carpostal-dark"] #tNow[aria-pressed="true"]{border-color:#ffcc00}
html[data-theme="carpostal-dark"] .lmk-bus{background:#ffcc00;color:#222;border-color:#222;box-shadow:0 0 0 2px #ffcc00,0 3px 10px rgba(0,0,0,.6)}
html[data-theme="carpostal-dark"] .lmk-train{background:#eb0000;color:#fff;border-color:#fff;box-shadow:0 0 0 2px #eb0000,0 3px 10px rgba(0,0,0,.6)}
html[data-theme="carpostal-dark"] .tl li.mine{background:#2b2615}
html[data-theme="carpostal-dark"] .tl li.mine .d{background:#ffcc00;border-color:#ffcc00;box-shadow:0 0 0 4px rgba(255,204,0,.2)}
html[data-theme="carpostal-dark"] input:focus-visible,html[data-theme="carpostal-dark"] button:focus-visible{outline-color:#ffcc00}
html[data-theme="carpostal-dark"] .leaflet-control-attribution{background:rgba(22,21,18,.85)!important}
""", "bls-light": """
/* Hand-tuned BLS day details: white ground, slate type, BLS green #82BC00 accents */
:root[data-theme="bls-light"]{--font:"Helvetica Neue",Helvetica,Arial,system-ui,sans-serif;--bg:#f3f5f1;--surface:#ffffff;--surface-2:#eef1ea;--text:#0f161d;--text-muted:#56626b;--dim:#8f9aa2;--border:#d8ded3;--border-hi:#0f161d;--accent:#82bc00;--accent-fg:#0f161d;--warn:#9a5800;--alert:#c8102e;--ok:#3d7a00;--map-route:#2b343c;--map-sel:#6a9e00;--map-bg:#ffffff;--map-past:#b6bdb3;--map-pastfill:#eef1ea;color-scheme:light}
:root[data-theme="bls-light"] .tt-dark{filter:grayscale(.4) contrast(.95) brightness(1.02)}
html[data-theme="bls-light"] .cursor,html[data-theme="bls-light"] .prompt{color:#4f7d00}
html[data-theme="bls-light"] .top{border-bottom:3px solid #82bc00}
html[data-theme="bls-light"] .board,html[data-theme="bls-light"] .sheet,html[data-theme="bls-light"] .bsheet,html[data-theme="bls-light"] .mappanel{background:#ffffff}
html[data-theme="bls-light"] .row:hover{background:#f7f9f4}
html[data-theme="bls-light"] .row .line .mi,html[data-theme="bls-light"] .sheettitle .mi{background:#ffffff}
html[data-theme="bls-light"] .themesel button[aria-pressed="true"],html[data-theme="bls-light"] .seg button[aria-pressed="true"]{background:#82bc00;color:#0f161d}
html[data-theme="bls-light"] .seg button[aria-pressed="true"]{box-shadow:none}
html[data-theme="bls-light"] .lines button[aria-pressed="true"],html[data-theme="bls-light"] #tNow[aria-pressed="true"]{border-color:#82bc00}
html[data-theme="bls-light"] .lmk-train{background:#eb0000;color:#fff;border-color:#fff;box-shadow:0 0 0 2px #eb0000,0 3px 10px rgba(0,0,0,.25)}
html[data-theme="bls-light"] .tl li.mine{background:#f1f8e2}
html[data-theme="bls-light"] .tl li.mine .d{background:#82bc00;border-color:#82bc00;box-shadow:0 0 0 4px rgba(130,188,0,.2)}
html[data-theme="bls-light"] input:focus-visible,html[data-theme="bls-light"] button:focus-visible{outline-color:#4f7d00}
html[data-theme="bls-light"] .bsheet{box-shadow:0 -6px 24px rgba(0,0,0,.14)}
html[data-theme="bls-light"] .leaflet-control-attribution{background:rgba(255,255,255,.85)!important}
"""}

POLISH = """
/* Polish: flat, crisp panels and badges (no offset slab shadows) */
html[data-theme="{n}"] .board,html[data-theme="{n}"] .disrupt,html[data-theme="{n}"] .sheetpanel,html[data-theme="{n}"] .livewrap{{box-shadow:{panel}}}
html[data-theme="{n}"] .badge,html[data-theme="{n}"] .lines button[aria-pressed="true"],html[data-theme="{n}"] .row .line .mi,html[data-theme="{n}"] .sheettitle .mi{{box-shadow:none}}
html[data-theme="{n}"] .modes button[aria-pressed="true"],html[data-theme="{n}"] .views button[aria-pressed="true"],html[data-theme="{n}"] .toggles button[aria-pressed="true"]{{box-shadow:none}}
"""
PANEL = {"light": "0 1px 2px rgba(0,0,0,.06),0 4px 16px -8px rgba(0,0,0,.12)",
         "carpostal": "0 1px 2px rgba(60,45,0,.12),0 6px 18px -10px rgba(60,45,0,.35)",
         "bls": "0 1px 0 rgba(255,255,255,.03) inset,0 10px 30px -18px rgba(0,0,0,.9)",
         "cff-dark": "0 1px 0 rgba(255,255,255,.03) inset,0 10px 30px -18px rgba(0,0,0,.9)",
         "carpostal-dark": "0 1px 0 rgba(255,255,255,.03) inset,0 10px 30px -18px rgba(0,0,0,.9)",
         "bls-light": "0 1px 2px rgba(0,0,0,.06),0 4px 16px -8px rgba(0,0,0,.12)"}

for NAME, T in THEMES.items():
    out = pathlib.Path(__file__).resolve().parent.parent.joinpath(f"theme-{NAME}.css")
    out.write_text(f"/* Generated by tools/themes.py from style.css — do not edit by hand. */\n" + convert(css) + "\n" + EXTRA[NAME].strip() + "\n" + POLISH.format(n=NAME, panel=PANEL[NAME]).strip() + "\n")
