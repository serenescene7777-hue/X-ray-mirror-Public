# X-Ray Mirror

A webcam "anatomy mirror". It shows a labeled skull, brain, muscles and hand bones that follow the viewer's face and hands live. Built for the Halloween showcase, and as a template for paid installations (museums, schools, clinics, trade-show booths).

## Run it
1. **Unzip the whole folder.** Don't run it from inside the zip.
2. **Windows:** double-click **`Start X-Ray Mirror.bat`**. A small black window opens (leave it open), and the app opens in your browser. Click **Start camera** and allow the camera.
   - If Windows SmartScreen warns about the file, click **More info → Run anyway**. It only starts a tiny local web server for this folder (`tools/serve.ps1`), reachable from this computer only.
   - **Mac:** right-click **`Start X-Ray Mirror (Mac).command`** → Open.
3. Close the black window to stop.

**Why a launcher?** Browsers block an app's code files and the camera's helper files when a page is opened straight from disk. Served from `localhost`, everything loads from the bundled `vendor/` and `models/` folders, so it **works offline**. Double-clicking `x-ray-mirror.html` directly still works when online (it falls back to CDN copies); if it can't load, the start card now says so instead of failing silently.

- **URL shortcuts:** add `#hand` (hand bones only), `#demo` (attract loop, no camera) or `#hand-demo` to the address.
- **Keyboard:** `H` panel, `F` fullscreen, `L` lens, `D` debug, `M` mode, `S` cycle style.

## Files
| File | What it is |
|---|---|
| `Start X-Ray Mirror.bat` / `(Mac).command` | Launchers (local server on localhost). |
| `x-ray-mirror.html` | The app. |
| `x-ray-anatomy-pack.js` | Real anatomy: 307 BodyParts3D parts. Without it the app uses simplified built-in models. |
| `vendor/` | three.js 0.187 (MIT) and MediaPipe Tasks Vision 1.2.3 (Apache 2.0), bundled for offline use. |
| `models/` | Backup copies of the face and hand tracking models. The app downloads Google's official copies first and uses these only if that fails (see `vendor/mediapipe/NOTICE.txt`). |
| `ATTRIBUTION.md` | Required credit and change list for the anatomy (CC BY 4.0). Ship it with the pack. |
| `tools/` | Launcher server script, and the anatomy pack build/verify scripts. |

## Privacy
All tracking runs in the browser tab and no frames are uploaded. The only network traffic is the one-time download of code and models.

## How the anatomy lines up with a face
- **Head frame:** MediaPipe gives 478 face landmarks. The head frame is built from the face-width axis (landmarks 234↔454) and forehead→chin (10→152). The scale comes from the 234↔454 width on MediaPipe's canonical face, 15.33 cm.
- **Skull placement:** the BodyParts3D head was fitted to that same canonical face by `build-pack.mjs`. It's a least-squares rotation + scale + translation on six landmarks, each with a typical soft-tissue thickness:
  - corneas ↔ eyelids
  - glabella (brow ridge)
  - nasion (top of the nose)
  - upper incisors ↔ upper lip
  - chin
  Residuals are 0.5–1.0 cm. Each person's face differs from the reference, which is why the Fit sliders exist.
- **Not yet checked on a live face.** The alignment was verified in plots against the canonical face, not with a real webcam. If the skull sits high, low or deep, use the Fit → fine position sliders, then bake good values into `DEFAULTS`.

## Hands
- **Real bones:** each of the 29 BodyParts3D bones per hand is mapped from its rest segment (between two of the 21 MediaPipe joints) onto the tracked segment. The bone stretches along its length and scales with palm size. Roll comes from the knuckle line.
- **Left vs right:** the app follows MediaPipe's handedness. If the thumbs come out on the wrong side, turn on **Swap left/right hand models**.
- **Simplified bones:** still available under Hand bones → Simplified.

## What BodyParts3D does not have
BodyParts3D has no facial-expression or chewing muscles. Temporalis, masseter, frontalis, orbicularis oculi/oris, zygomaticus major and buccinator are approximations:
- grown as shells off the real bone surfaces, or placed from bone landmarks
- shown with *italic, dashed* labels

## Rebuild the pack
```sh
npm pack @dagno/anatomy-model              # BodyParts3D 4.0, CC BY 4.0
curl -O https://raw.githubusercontent.com/google-ai-edge/mediapipe/master/mediapipe/modules/face_geometry/data/canonical_face_model.obj
cd tools && npm i meshoptimizer
node build-pack.mjs <unpacked>/package/model ../canonical_face_model.obj ../x-ray-anatomy-pack.js
node verify-pack.mjs ../x-ray-anatomy-pack.js
```
Part selection, colours, labels and simplification ratios are all near the top of `build-pack.mjs`.

## License
- **BodyParts3D:** the official license is now **CC BY 4.0** (updated 2025-02-27). That replaces the CC BY-SA 2.1 Japan text, so commercial use and adaptation are allowed with attribution. Keep `ATTRIBUTION.md` with the pack, and keep the in-app credit line.
- **Other parts:** three.js (MIT), MediaPipe (Apache 2.0).

## Template points (for client variants)
| What | Where |
|---|---|
| New material look | `STYLE_ID` + a branch in `FRAG`/`VERT` (§4) |
| Glow strength per layer | `gain` in `makeMaterial` (§4/§5b) |
| Which parts / labels / colours | `tools/build-pack.mjs` |
| Defaults for a venue | `DEFAULTS` (§1), or URL hash |
| Branding | CSS variables in `:root` |

## Variant roadmap
- **Styles built in:** X-ray, Hologram, Flame, Jelly, Solid.
- **Hand-bones edition:** `#hand`. Suits PT/OT hand-exercise feedback and a cheaper kiosk SKU.
- **Next styles:** cyber-skeleton, zombie/decay, ice/crystal, thermal camera, blacklight glow.
- **Projection mode:** black background for the short-throw projectors or a mesh scrim. Set camera dim to 95%.
- **Expression effects:** face blendshapes, e.g. jaw-open drives a mandible hinge.
- **Multi-person:** raise `numFaces` and clone the head rig.
