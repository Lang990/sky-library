"""Rebuild the two offline text-extraction scripts from pdfjs-dist 6.5.438."""
import base64
import hashlib
from pathlib import Path
import sys
import tarfile

PIN = 'vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA=='
ROOT = Path(__file__).resolve().parents[1]


def build(path):
    if hashlib.sha512(path.read_bytes()).digest() != base64.b64decode(PIN):
        raise ValueError('Unexpected pdfjs-dist archive')
    with tarfile.open(path) as tgz:
        license_text = tgz.extractfile('package/LICENSE').read().decode()
        for name, dest in [('pdf', 'pdf-core.js'), ('pdf.worker', 'pdf-worker.js')]:
            source = tgz.extractfile('package/legacy/build/' + name + '.min.mjs').read().decode()
            prefix, sep, _ = source.rpartition('export{')
            if not sep or 'globalThis.pdfjs' not in prefix:
                raise ValueError('Unexpected exports')
            # Both legacy modules already populate globalThis. Use the existing
            # fake-worker support so file: and both native schemes stay offline.
            prefix = prefix.replace('import.meta.url', 'assetURL')
            header = '/* PDF.js 6.5.438 (Mozilla), adapted for classic scripts by tools/pdf_assets.py\n' + license_text + '\n*/\n'
            (ROOT/dest).write_bytes((header + '((assetURL)=>{"use strict";\n' + prefix +
                                    '\n})(document.currentScript.src);\n').encode())


if __name__ == '__main__':
    build(Path(sys.argv[1]))
