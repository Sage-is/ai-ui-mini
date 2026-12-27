# Complex builds: real buildings, vehicles, creatures, curved shells

Read this when the model must look like a real thing, or has thin or curved
surfaces.

## 1. Study before you model

Find a photo or a drawing first. Ask the user for one, or search for a side
view and a plan. Then write a short list and keep it as a comment at the top of
`model.js`:

- **Outline.** From the side, where is the highest point? What rises, what falls?
- **Count and direction.** How many of each part, and which way does each face?
- **Leans and overhangs.** What is not vertical?
- **How it is really made.** A vault, a sphere, a frame, a folded plate? Use the
  same geometry.
- **Sizes.** Overall length, width, height, and the ratios between the parts.

Turn a photo into numbers. Pick one length you know, count its pixels, and
scale the rest: 0.5 mm per pixel means a tip 78 pixels up is 39 mm high. A photo
taken at an angle shrinks lengths, so prefer a square-on view.

Put positions in one table, not in formulas spread through the code. Then a
wrong part is one number to change:

```js
const HALL = [
  { foot: -34, tip: -48, tail: -10, h: 0.57, w: 13 },
  { foot: -18, tip: -31, tail: 8, h: 0.75, w: 15.5 }
]
```

## 2. Rough shape first

Build the few largest parts, plainly. Draw the model from the same angle as the
photo and compare the two pictures against your list:

```sh
mini3d draw model.js check.png --view 270,5
```

Add no detail until the outline matches.

**If the outline is wrong, change the construction, not the numbers.** When two
rounds of adjustment have not fixed it, the basic shape is the wrong one. Say
so, delete it, and start that part again. Detail added to a wrong shape is
wasted. The same applies when the user says it does not look right.

## 3. Thin and curved parts: build a slab

Do not hollow a thin shell with `subtract`, and do not carve a curved shape from
several `intersect` calls. Surfaces that nearly touch leave cracks, and moving
them slightly only moves the cracks. After two failed tries, stop and use this.

A slab is two matching grids of points, a front and a back, joined at the rim.
It is closed by construction. Copy it into `model.js`:

```js
const { geometries } = require('@jscad/modeling')
const { geom3, poly3 } = geometries

// front[i][j] and back[i][j] are [x, y, z] points in grids of the same size.
function slab (front, back) {
  const n = front.length - 1
  const m = front[0].length - 1
  const tris = []
  const quad = (a, b, c, d) => tris.push([a, b, c], [a, c, d])
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      quad(front[i][j], front[i + 1][j], front[i + 1][j + 1], front[i][j + 1])
      quad(back[i][j], back[i][j + 1], back[i + 1][j + 1], back[i + 1][j])
    }
    quad(front[i][0], back[i][0], back[i + 1][0], front[i + 1][0])
    quad(front[i][m], front[i + 1][m], back[i + 1][m], back[i][m])
  }
  for (let j = 0; j < m; j++) {
    quad(front[0][j], front[0][j + 1], back[0][j + 1], back[0][j])
    quad(front[n][j], back[n][j], back[n][j + 1], front[n][j + 1])
  }
  // Turn the faces outwards if they all point inwards.
  const volume = tris.reduce((t, [a, b, c]) => t +
    a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]), 0)
  return geom3.create(tris.map((t) => poly3.create(volume < 0 ? [t[0], t[2], t[1]] : t)))
}
```

Any surface you can write as a function of two numbers works: a sail, a leaf, a
wing, a hull, a dome segment. This one is part of a sphere, 1.4 mm thick:

```js
const dome = (r) => Array.from({ length: 25 }, (_, i) =>
  Array.from({ length: 13 }, (_, j) => {
    const turn = (i / 24) * Math.PI
    const rise = 0.1 + (j / 12) * 1.2
    return [r * Math.cos(turn) * Math.cos(rise), r * Math.sin(turn) * Math.cos(rise), r * Math.sin(rise)]
  }))
const shell = slab(dome(30), dome(30 - 1.4))
```

- Never let two rows shrink to the same point. Stop just short: `rise` above
  ends at 1.3, not at 1.57.
- Walls need about 1.2 mm to print.
- For grooves or ribs, move some columns of the front grid in or out by about
  0.3 mm. Do not cut them.
- Let the slab run 1 mm into the part it stands on.
- Move and turn points before you build the slab, or use `transforms` after.

## 4. Name the parts

Give each part a role, and a colour for the page:

```js
return [
  Object.assign(roof, { role: 'shell', color: [0.95, 0.94, 0.91] }),
  Object.assign(wall, { role: 'glass', color: [0.2, 0.3, 0.4] })
]
```

Do not colour by position in the list. That breaks each time a part is added.
`mini3d draw` ignores `color` and gives each role its own, so parts stand apart.

## 5. Finish

1. Draw it from four sides. Look for parts that poke through others, float, or
   face the wrong way. Red means a face is inside out.
2. Go through your list from step 1, line by line, with the photo beside it.
3. Run the sweep. Every setting must close.
4. Make `index.html` again after the last change to `model.js`.
5. Tell the user what you simplified or left out, and which sizes you judged by
   eye.
