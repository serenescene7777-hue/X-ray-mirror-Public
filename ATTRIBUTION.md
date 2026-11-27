# Attribution: x-ray-anatomy-pack.js

**Anatomy models: BodyParts3D, The Database Center for Life Science.**
BodyParts3D, © The Database Center for Life Science (DBCLS), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

- License record: https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html. The record was updated 2025-02-27 and supersedes the CC BY-SA 2.1 Japan text in older OBJ files.
- Dataset: https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html (release 4.0, `isa_BP3D_4.0_obj_99.zip`)
- Publication: Mitsuhashi et al. (2009), *BodyParts3D: 3D structure database for anatomical concepts*, NAR. https://doi.org/10.1093/nar/gkn613

## How it reached this app
1. The meshes were prepared by [Human Atlas](https://github.com/vinaysingh-05/human-atlas) (CC BY 4.0). That preparation converted axes and units, simplified the meshes (0.2% error) and quantized the normals.
2. They were distributed as the npm package `@dagno/anatomy-model` 0.1.2 (CC BY 4.0).
3. X-Ray Mirror then made the changes listed below (`tools/build-pack.mjs`).

## Changes made for X-Ray Mirror
- **Parts selected:** the skull, cervical spine, hyoid, brain, ventricles, eyes, selected neck/tongue/eye muscles, and all bones of both hands.
- **Head alignment:** the head parts were rotated, scaled (×1.042) and moved to fit the MediaPipe canonical face model. The fit is a least-squares match on six landmarks with typical soft-tissue offsets. The result is expressed in the app's head frame, in centimetres.
- **Mesh size:** meshes were simplified again with meshoptimizer (to roughly 32–50%) and positions quantized to 16 bits.
- **Added shapes:** approximate face muscles that are **not** part of BodyParts3D, labelled "(approx.)". These are temporalis, masseter, frontalis, orbicularis oculi/oris, zygomaticus major and buccinator. They are grown from the bone surfaces or placed from bone landmarks.

The MediaPipe canonical face model (Apache 2.0) was used only at build time, to compute the alignment. It is not redistributed.

For education and entertainment. Not a clinical tool.
