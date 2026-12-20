from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import base64,json,re,sys
root = Path(__file__).resolve().parent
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
out = Path(sys.argv[1] if len(sys.argv)>1 else 'Codex-Reader-1.9.1.xpi')
with ZipFile(out, 'w', compression=ZIP_DEFLATED) as z:
    z.write(root/'plugin/manifest.json','manifest.json')
    z.writestr('bootstrap.js',js)
