# Sticker mockups (prototype)

Puts a customer's sticker artwork onto stock scenes (laptop, bottle, car window) with two interchangeable engines, so they can be compared on the same photos.

| Engine | File | Cost per image | Artwork fidelity |
|---|---|---|---|
| Composite (perspective + cylinder warp, shading layer) | `src/composite.mjs` | $0, ~100 ms | exact |
| Gemini (scene + sticker as reference images) | `src/gemini.mjs` | ~$0.034 (1K output, Nano Banana 2.1) plus input tokens | to be judged |

## Run

```bash
npm install
npm run shade             # rebuild shading layers after changing photos or scenes.json
npm run scenes            # only needed to regenerate sample artwork / placeholder scenes (scenes/_placeholders)
npm run compare           # composite only  -> out/report.html
GEMINI_API_KEY=... npm run compare:gemini     # adds Gemini side by side
# or: GOOGLE_CLOUD_PROJECT=... after `gcloud auth application-default login`
```

`--art path/to/your.png` tests your own artwork (use a transparent PNG to test `diecut`). The default test artwork is `samples/artwork2.png` (round, for circle/die-cut) and `samples/artwork3.png` (square, for square/rounded). Both were cleaned from the `.jpg` originals with `node scripts/prepare-artwork.mjs samples/artwork2.jpg circle` (and `... artwork3.jpg square`), which removes the white background and the cream frame so the configurator's white border stands out. The die-cut test uses `samples/artwork3-diecut.png`: `node scripts/make-diecut-sample.mjs samples/artwork3.png` removes the sky (and the moon and stars floating in it) so the outline follows the ridge line and tree tops. In `diecut` mode the sticker is trimmed to its outline and its height follows the outline's aspect ratio.
Gemini model / size: `GEMINI_IMAGE_MODEL`, `GEMINI_IMAGE_SIZE` (1K, 2K, 4K). Each Gemini call saves a `.json` with the prompt, model and parameters next to the image.

## How a scene is described (`scenes/scenes.json`)

- `file`: the stock photo. The same file is sent to Gemini as the base image.
- `surface`: measured corners (TL, TR, BR, BL in photo pixels) of a flat area plus its real size in cm. Best option when the surface is a rectangle (laptop lid, window).
- `refQuad` + `refCm` (alternative to `surface`): pixel corners (TL, TR, BR, BL) of a flat square of `refCm` on the surface. This gives scale (so sticker size in cm is respected) and perspective.
- `cylinderRadiusCm`: for bottles/cups, wraps the sticker around the curve.
- `cylinderTiltDeg` + `cylinderTiltPerCmDeg`: camera elevation for cylinders at the reference centre, and how much it grows per cm further down (lines nearer the horizon are straighter). Horizontal edges bow downward in the middle: the bottle uses 4.5° and +0.48°/cm, so a 5 cm sticker gets about 3° at its top edge and 6° at its bottom edge. 0 = straight-on.
- `shade`: grey image (128 = neutral) multiplied onto the sticker for light and shadow. `npm run shade` builds it from each photo's own lighting; tune with `shadeOpts`: `sigma` (smoothing), `strength` (contrast), `gain` (below 1 darkens the sticker overall), `region` (area used for the average).
- `highlight` + `highlightStrength` + `highlightOpts`: optional soft gloss reflections added with a screen blend (also built by `npm run shade`). For cylinders, `streaks` are vertical bands: `at` = position from the axis as a fraction of the radius (+ = right), `sigma` = width, `peak` = brightness; `y`, `fade`, `topBias` set the vertical extent. Currently unused: the bottle's reflection looked like a deformation, so it was removed.
- `originalFile` + `crop`: set by `node scripts/crop-scenes.mjs`, which writes `<name>-crop.jpg` (so the sticker appears larger) and shifts all pixel coordinates; the original photo stays in `scenes/`. To undo, point `file` back to `originalFile` and use `scenes/scenes.before-crop.json`.
- `tone`: [r, g, b] multipliers applied to the sticker so its whites match the scene's light (laptop 0.88/0.86/0.83, van window 0.80/0.775/0.735; a pure white sticker would otherwise glow).
- `offsetCm`: where the sticker sits relative to the reference square's centre.
- `variants`: use a different photo or numbers for a given shape / border / size range, e.g. a close-up photo for large stickers.
- `geminiHint`, `referenceObject`: text used in the Gemini prompt.

## Realism (wear, grain, contact shadow)

`src/wear.mjs` `addWear(sticker, {seed, strength})` builds a separate overlay (`sticker.wear`): slightly dirty/darker rim, a few faint scratches, dust specks. `composeMockup` warps it with the sticker and draws it on top, so the customer's artwork file is never modified. `composeMockup` also adds fine grain and a soft contact shadow (per scene `shadow: {offsetCm, blurCm, strength}`; car window = 0, the sticker sits on glass). `npm run compare -- --clean` turns all of it off. Same seed = same wear.

## Sticker options (`src/sticker.mjs`)

`shape`: `square | rounded | circle | diecut` (diecut follows the artwork's transparency), `border`: white border, `borderCm`: default 0.3. `widthCm` is the artwork size; the border is added around it.

## Next steps

1. Confirm the real product sizes in `scenes.json` (see below).
2. Run `compare:gemini` and judge: artwork fidelity, realism, consistency, failure rate.
3. Wrap `makeSticker` + `composeMockup` in an HTTP endpoint for the website.

## Current scenes (AI-style lifestyle photos, 1536x2752)

Real sizes are estimates: laptop lid 30.4 x 21.2 cm, bottle 9.4 cm diameter (wide-mouth flask), van window glass about 29 x 41 cm (frontal photo `car4.jpg`, scale from the rubber seal). Change `widthCm`/`heightCm`/`cylinderRadiusCm` in `scenes.json` to match the real products. The van sticker is placed by `lowerLeft` (lower rear corner of the glass, 2.5 cm from the bottom and from the leaning rear edge).
