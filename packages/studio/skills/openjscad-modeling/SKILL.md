---
name: openjscad-modeling
description: Build 3D models with sliders, view them, and export them for 3D printing, Blender, CAD or the web. Open this skill BEFORE you write or install anything when the user asks for a 3D model, something to 3D print, an STL or 3MF file, or names JSCAD, OpenJSCAD or OpenSCAD. Everything needed is already installed.
---

# 3D modeling with OpenJSCAD

A JSCAD model is a JavaScript file. It runs in a browser, so anyone can open
it at https://openjscad.xyz without installing anything.

**Nothing to install here either.** Use the `mini3d` command for every step
below. It carries the 3D libraries and works offline. Do not run `node`, `npm`
or `npx`, do not download three.js, and do not copy scripts next to the model.
If the shell cannot find `mini3d`, run `.downes/skills/openjscad-modeling/bin/mini3d`
from the workspace folder.

## Ask first, if missing

- What is it, and how big? Use millimetres.
- Will it be printed, shown on a web page, or opened in another program?
- Which sizes should be adjustable?

**Is it a real building, vehicle or creature, or does it have thin or curved
surfaces?** Read `references/complex-builds.md` in this skill's folder before
you write any code. It covers working from a photo, and building curved shells
that do not crack.

## Write the model

```js
const { primitives, transforms, booleans } = require('@jscad/modeling')
const { cuboid, cylinder } = primitives
const { translate } = transforms
const { subtract } = booleans

const getParameterDefinitions = () => [
  { name: 'height', type: 'float', initial: 40, min: 20, max: 80, step: 1, caption: 'Height (mm)' }
]

const main = ({ height = 40 } = {}) => {
  const base = translate([0, 0, 1.5], cuboid({ size: [30, 30, 3] }))
  const post = translate([0, 0, 2.5 + height / 2], cylinder({ radius: 5, height, segments: 48 }))
  const hole = translate([10, 10, 1.5], cylinder({ radius: 2, height: 5, segments: 32 }))
  return [subtract(base, hole), post] // a list of parts, not one big union
}

module.exports = { main, getParameterDefinitions }
```

Rules that prevent most mistakes:

- **Z is up**, and the model sits on z = 0. Shapes are centred on the origin,
  so move each one up by half its height.
- **Angles are radians.** 90 degrees is `Math.PI / 2`.
- **Overlap parts by about 0.5 mm.** Faces that only touch may not join.
- **Cut past the surface.** Make a hole's cutter longer than the wall.
- **Return a list of parts.** Use `subtract` and `intersect` inside a part, and
  let the export script join the parts. A large JSCAD `union` can leave cracks
  in the mesh: a 116-part temple had 1,386 broken edges, and none when the
  script joined it.
- **Give every parameter a default** in `main`, so the model runs without a form.
- Use 24 to 64 `segments` on curves. More makes files large and slow.

Other useful tools: `extrusions.extrudeLinear` (2D shape to solid),
`extrusions.extrudeRotate` (vases, bowls), `hulls.hull` (smooth joins),
`expansions.expand` (rounded edges), `primitives.roundedCuboid`.

## Check it

Give each model its own folder, with the code in `model.js`. Run these there.

1. **Look at it early, and after every change of shape.** This needs no browser:

   ```sh
   mini3d draw model.js check.png                 # front, right, top, corner
   mini3d draw model.js check.png --view 270,5    # one view: azimuth, elevation
   ```

   Open the PNG and look. Does it look like the thing the user asked for? The
   numbers can be perfect for a plain box. If you cannot view images, say so and
   ask the user to look. Never call it done on the numbers alone.
2. **Export it.** The script must report `open edges 0`, and `shells 1` for a
   one-piece print. More shells means something floats.
   It then tries every setting at its smallest and largest value. If it ends
   with `NOT FINISHED`, fix the model and export again.
3. `mini3d sweep model.js` runs the same checks and writes no files.
4. Compare the reported size with what the user asked for.

Delete your check pictures when you finish.

## Make the page

**Always make `index.html`, even if the user did not ask.** It is how they see
the model: in mini, they click it and turn the model around.

```sh
mini3d page model.js index.html "Greek temple"
```

The page holds everything, with a slider for each parameter, and opens without
a server. **Run it again after every change to `model.js`,** or the page shows
the old model. Write your own page only if the user wants more than this, such
as a sky or a scene.

Give parts real colours with `color`, as red, green and blue from 0 to 1:
`Object.assign(roof, { color: [0.95, 0.94, 0.91] })`.

## Export

```sh
mini3d export model.js exports/model height=60
```

It joins the parts, checks the finished file, and writes STL, 3MF and OBJ. Add
`name=value` for any setting you want to change from its default.

| Going to | Use | Notes |
|---|---|---|
| Slicer, 3D printer | 3MF | Carries millimetres. |
| Older slicer, print service | STL | Has no units. Say "millimetres". |
| Blender | STL or OBJ | One unit is 1 mm, but Blender reads metres. Scale by 0.001. |
| Web page, three.js, AR | GLB | Import the STL into Blender, then export glTF. |
| Laser cutter, 2D drawing | DXF or SVG | Flatten first with `extrusions.project`. |
| FreeCAD, Fusion, Onshape | STL or 3MF | Arrives as a mesh, not editable features. |

**JSCAD has no STEP exporter.** Its curves are already flat facets, so a
converted STEP file is only a faceted copy. If the user needs true curves for
machining, use build123d, CadQuery or FreeCAD from the start.

## Hand over

Give the page, the model file, the exports, the final size in millimetres, and the
parameters with their ranges. Say what you checked and what you did not.
A clean mesh is not proof that it prints well: overhangs and thin walls need a
look in the slicer.
