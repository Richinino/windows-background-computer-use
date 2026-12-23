# 3D model check

[Slovenská verzia](README.sk.md)

Measures an STL or 3MF file and says what may cause trouble when printing it. Needs only Python 3, no libraries. The messages are in Slovak; `--json` gives each finding with an English `kind`.

```
python3 tools/model-check/check.py part.stl
python3 tools/model-check/check.py part.3mf --json --wall 1.6 --overhang 50 --bed 256x256x256
python3 tools/model-check/check.py --help
```

It looks for holes and bad edges in the mesh, flipped normals, separate and floating bodies, thin walls and floors, small details, sharp edges, steep overhangs, a small contact area, a risk of tipping over, and a part that does not fit on the bed.

- It measures geometry, not strength: it knows nothing about the material, print direction or load.
- STL has no units; millimetres are assumed (`--units`).
- Models over 500,000 triangles are refused by default (`--max-triangles`).
- Run it on files from the internet with `python3 -I`.

Exit code: 0 measured, 2 bad file or arguments, 3 error of the tool. Results on 28 real files are in [real-files.md](real-files.md) (Slovak).
