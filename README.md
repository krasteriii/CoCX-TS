# CoCX-TS
CoCX by Fenoxo, Ormael, aimozg, Amygdala, Cmacleod42, Enterprise2001, Fake-Name, Gedan, Yoffy, Kitteh6660, Ashi, SoS, Prisoner416, Zeikfried, et al. But in TS.

**Status:** one scene so far. The Bizarre Bazaar entrance from upstream's `classes/classes/Scenes/Places/Bazaar.as` is ported by hand, along with the smallest engine needed to play it. It runs in a browser page and headlessly in tests. Camp, exploration, combat and the NPCs the Bazaar links to are placeholders that keep the method names the scene calls. The next step is a converter you can re-run on upstream's AS3 code, with this hand port as its answer key.

## Running it

Needs Node.js 23.6 or newer. Node runs the `.ts` files directly by stripping the types, so there is no build step.

```
npm ci               # TypeScript, for type-checking only
npm test             # headless playthroughs and AS3-behaviour checks
npm run typecheck    # tsc, no output files
npm run dev          # http://localhost:5173
```

`serve.mjs` is a small dev server that strips the types from each `.ts` file when the browser requests it.

## Layout

`src/classes/` mirrors `classes/classes/` in [upstream CoCX](https://github.com/Ormael13/CoCX), so a ported file sits at the same path it came from.

| File | What it is |
|---|---|
| `src/classes/Scenes/Places/Bazaar.ts` | The ported scene. It keeps the AS3 names, order, strings, flag IDs and loose `==` comparisons. |
| `src/classes/Scenes/Places/Bazaar/BazaarGatekeeper.ts` | The gate guard's ported win and loss handlers. |
| `src/classes/EngineCore.ts` | The text pane and 15 buttons, held as plain data. `addButton` keeps the AS3 signature and argument rules. |
| `src/classes/BaseContent.ts` | Base class for scenes, and `bindAllMethods`, which keeps `this` on methods passed as callbacks. |
| `src/classes/Parser/Parser.ts` | The three `[tags]` this scene uses. |
| `src/as3/` | Helpers that restore AS3 behaviour: `int`/`uint` coercion, the `DefaultDict` flags table, and a seedable `rand`. |
| `src/boot.ts` | Builds the scene singletons in a fixed order at startup. |
| `src/ui/` | The HTML view that replaces `coc/view` and the bit101 components. |
| `test/` | Headless playthroughs, plus `golden/bazaar-entrance.txt`, a recorded run with seed 7. |

## What the converter has to do

The hand port shows each of these:

1. **Keep `this` on methods passed as values.** AS3 method closures remember their object; JavaScript ones don't. `bindAllMethods` handles this once at runtime, so the converter doesn't need to.
2. **Add `this.`** in front of members that AS3 lets you call without it (`outputText`, `flags`). This needs real name resolution, not search and replace.
3. **Turn static getters used without their class name** (`player`, `flags`, `model`, `explorer`) into instance getters.
4. **Wrap `:int` assignments and returns in `int()`**, for example in `Player.corruptionTolerance`.
5. **Replace static initializers that construct objects** with explicit startup code. Otherwise ES module cycles throw "Cannot access X before initialization". See `SceneLib.ts`.
6. **Never pass the click event on** to scene callbacks. For example, `ExplorationEngine.done(timePassedMinutes)` would receive it as its argument.

## Licence

Code written for this repository is public domain under the [Unlicense](LICENSE). Game content from CoCX is not: it stays copyright Fenoxo and the CoCX contributors. [NOTICE](NOTICE) explains which files are which.
