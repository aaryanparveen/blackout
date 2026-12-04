# The city model

`kiroween-city.blend` is the street the Blackout viewer is built on: the crossing, the main street, the
hero buildings, poles, wires, trees, pumpkins and name plates. It was modelled in Blender on
3 December 2026, during the hackathon.

This is the copy for the repository. Compared with the working file:

- the low-poly car from BlenderKit (and its materials and textures) is removed: its Royalty Free licence
  allows renders and products but not redistributing the model where it can be extracted, as it could be
  from a .blend; the city's own small car (`Props_CarBody`, `Props_CarGlass`) stays;
- the photo used as a poster texture is a 1024 × 768 re-encode (no EXIF metadata);
- no file paths from the machine it was made on.

`tools/export_city.py` exports it to `web/public/models/city.glb`, the model the viewer loads.
