from pathlib import Path
from zipfile import ZipFile, ZipInfo
import argparse, base64, hashlib, json, re
root = Path(__file__).resolve().parent

parser = argparse.ArgumentParser(description="Build Codex Reader for Zotero")
parser.add_argument("output", nargs="?", type=Path, help="Custom XPI path for a local build")
parser.add_argument("--release", action="store_true", help="Stage XPI and updates.json in dist/")
parser.add_argument("--tag", help="Require this Git tag to match the manifest")
args = parser.parse_args()
manifest = (root / "plugin/manifest.json").read_bytes()
metadata = json.loads(manifest)
app = metadata["applications"]["zotero"]
version = metadata["version"]
tag = f"v{version}"
releases = "https://github.com/jiachunjin/zotero-codex/releases"
if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
    parser.error("Expected a stable X.Y.Z version")
if args.tag is not None and args.tag != tag:
    parser.error(f"Tag must match manifest version {tag}")
if args.release and args.output:
    parser.error("Release assets use fixed filenames")
if app["update_url"] != f"{releases}/latest/download/updates.json":
    parser.error("Unexpected Zotero update URL")

def vendor(name):
    lib=(root/'vendor'/f'{name}.min.js').read_text()
    notice=(root/'vendor'/f'{name}.LICENSE').read_text()
    return '/*\n'+notice+'\n*/\n((module,exports)=>{\n'+lib+'\n;return module.exports;})({exports:{}},{})'

# Package WOFF2 bytes locally. Give the faces private names so they never override
# the fonts used by Zotero, its reader or another plugin.
faces=[]
def font_rule(m):
    rule=m.group(1)
    def prop(name):
        return re.search(name+r':([^;]+)',rule).group(1)
    filename=re.search(r'url\(fonts/(KaTeX_[a-zA-Z0-9_-]+\.woff2)\)',rule).group(1)
    data=base64.b64encode((root/'vendor'/'fonts'/filename).read_bytes()).decode('ascii')
    faces.append(['CR_'+prop('font-family').strip('\"'),prop('font-weight'),prop('font-style'),data])
    return ''
style=re.sub(r'@font-face\{([^}]+)\}',font_rule,(root/'vendor'/'katex.min.css').read_text())
style=style.replace('KaTeX_','CR_KaTeX_')
if len(faces)!=20 or 'url(' in style:
    raise RuntimeError('Unexpected KaTeX assets')
js = '\n'.join([(root/'core.js').read_text(),(root/'context.js').read_text(),
                 'const MarkdownIt = '+vendor('markdown-it')+';',
                 'function createTexEngine(document) { return ('+vendor('katex')+'); }',
                 'const TEX_FONTS = '+json.dumps(faces)+';',
                 'const CSS = '+json.dumps(style+'\n'+(root/'sidebar.css').read_text(),ensure_ascii=False)+';',
                 (root/'paper.js').read_text(),(root/'vision.js').read_text(),(root/'clipboard.js').read_text(),(root/'format.js').read_text(),(root/'titles.js').read_text(),(root/'history.js').read_text(),(root/'reader.js').read_text()])

if js.count('"__PLUGIN_VERSION__"') != 1:
    raise ValueError("Missing or ambiguous app-server client version")
js = js.replace('"__PLUGIN_VERSION__"', json.dumps(version))

filename = f"Codex-Reader-{version}.xpi"
out = args.output or (Path("dist") if args.release else Path(".")) / filename
out.parent.mkdir(parents=True, exist_ok=True)
# Fixed timestamps and stored entries give the same digest on macOS and Linux.
with ZipFile(out, "w") as z:
    z.writestr(ZipInfo("manifest.json"), manifest)
    z.writestr(ZipInfo("bootstrap.js"), js)
print(out)

if args.release:
    update = {
        "version": version,
        "update_link": f"{releases}/download/{tag}/{filename}",
        "update_hash": "sha256:" + hashlib.sha256(out.read_bytes()).hexdigest(),
        "applications": {"zotero": {
            key: app[key] for key in ("strict_min_version", "strict_max_version")
        }},
    }
    feed = {"addons": {app["id"]: {"updates": [update]}}}
    path = out.with_name("updates.json")
    path.write_text(json.dumps(feed, indent=2) + "\n", encoding="utf-8")
    print(path)
