# The city model

Every Story shot, every street you walk in Explore, starts here: the crossing, the main street, the eight hand-built
buildings, the poles and wires, the trees, the pumpkins, the name plates. `kiroween-city.blend` was modelled in Blender
on 3 December 2026, for this project.

This is the copy that ships with the repo, and it differs from the working file in three small ways:

- One low-poly car came from BlenderKit. Its Royalty Free licence lets you use it in renders and products, but not hand
  out the model itself in a form someone can pull out of a `.blend`, so it isn't in this copy. The city's own little car
  (`Props_CarBody`, `Props_CarGlass`) is.
- The photo used as a poster texture is a 1024 by 768 copy.
- No file paths from the machine it was made on.

`tools/export_city.py` turns it into `web/public/models/city.glb`, the model the viewer loads (the main README has the
command).
