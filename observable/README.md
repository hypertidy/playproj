# Observable notebooks

Notebooks that show what playproj's core can do, in Observable's open notebook
format ([Notebook Kit](https://github.com/observablehq/notebook-kit), Notebooks
2.0): one HTML file per notebook, one `<script>` per cell.

| notebook | core module | page |
| --- | --- | --- |
| `peirce-fold.html` | `src/core/squares.js` | `squares.html` |
| `icosahedron-net.html` | `src/core/icosa.js` | `h3.html` |
| `peeling-the-orange.html` | `src/core/peel.js` | `peel.html` |

Each imports its core module straight from GitHub through jsDelivr, pinned to
a commit, for example

```js
import * as S from "https://cdn.jsdelivr.net/gh/hypertidy/playproj@f1cfdbb5c4fda7beed050b23fef4bf6efde86e11/src/core/squares.js";
```

These three modules import nothing else, so the one URL is all a notebook
needs. Change the commit to follow later versions. The same import works in a
classic observablehq.com notebook cell. Land outlines come from `world-atlas`
on jsDelivr, and `topojson-client` comes from npm.

Open the files in Observable Desktop, or preview them with Notebook Kit:

```sh
npx -p @observablehq/notebook-kit notebooks preview --root observable
```

A note on Notebook Kit 2.12.0: with a fresh install, `notebooks build` failed
on any cell marked `pinned` ("Undefined dialect js specified", from syntax
highlighting). Building copies without `pinned` worked. The notebooks keep
`pinned` on their import cells so readers see where the code comes from.

The notebooks were checked by running their cells in order in Chromium with
the same core modules (Observable's CDN, esm.sh, was not reachable from where
they were written), not on observablehq.com itself.
