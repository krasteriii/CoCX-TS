# CoCX-TS
CoCX by Fenoxo, Ormael, aimozg, Amygdala, Cmacleod42, Enterprise2001, Fake-Name, Gedan, Yoffy, Kitteh6660, Ashi, SoS, Prisoner416, Zeikfried, et al. But in TS.

**Status:** two parts so far.

- **A hand port of one scene.** The Bizarre Bazaar entrance from upstream's `classes/classes/Scenes/Places/Bazaar.as` is ported by hand, along with the smallest engine needed to play it. It runs in a browser page and headlessly in tests. Camp, exploration, combat and the NPCs the Bazaar links to are placeholders that keep the method names the scene calls.
- **The start of an AS3-to-TypeScript converter** that you can re-run on upstream's code (see [The converter](#the-converter)). The game is built from the 1,840 upstream files reachable from `CoC.as`. The converter parses all of them, and 96.8% convert with nothing left to fix by hand. On the six Bazaar methods ported by hand, its output matches the hand port token for token.

## Running it

Needs Node.js 23.6 or newer. Node runs the `.ts` files directly by stripping the types, so there is no build step.

```
npm ci               # TypeScript, for type-checking only
npm test             # headless playthroughs and AS3-behaviour checks
npm run typecheck    # tsc, no output files
npm run dev          # http://localhost:5173
```

`serve.mjs` is a small dev server that strips the types from each `.ts` file when the browser requests it.

The converter reads a checkout of [upstream CoCX](https://github.com/Ormael13/CoCX):

```
npm run convert -- parse <upstream>                        # parse every .as file, list failures
npm run convert -- convert <upstream>                      # convert the files the game builds into build/converted/
npm run convert -- convert <upstream> --all                # every file, unused ones included
npm run convert -- convert <upstream> classes/Scenes/Places/Bazaar.as   # one file, with its diagnostics
```

Tests that need upstream run only when `COCX_UPSTREAM` points at a checkout; CI fetches the pinned commit itself. In PowerShell:

```
$env:COCX_UPSTREAM = "C:\path\to\CoCX"; npm test
```

## Layout

`src/classes/` mirrors `classes/classes/` in [upstream CoCX](https://github.com/Ormael13/CoCX), so a ported file sits at the same path it came from.

| File | What it is |
|---|---|
| `src/classes/Scenes/Places/Bazaar.ts` | The ported scene. It keeps the AS3 names, order, strings, flag IDs and loose `==` comparisons. |
| `src/classes/Scenes/Places/Bazaar/BazaarGatekeeper.ts` | The gate guard's ported win and loss handlers. |
| `src/classes/EngineCore.ts` | The text pane and 15 buttons, held as plain data. `addButton` keeps the AS3 signature and argument rules. |
| `src/classes/BaseContent.ts` | Base class for scenes, and `bindAllMethods`, which keeps `this` on methods passed as callbacks. |
| `src/classes/Parser/Parser.ts` | The three `[tags]` this scene uses. |
| `src/as3/` | Helpers that restore AS3 behaviour: `int`/`uint` coercion, the `DefaultDict` flags table, a seedable `rand`, the `is`, `as`, `for each`, `trace`, `CONFIG::` and `[Embed]` replacements that converted code calls, runtime interfaces for `is` and `as`, AS3 class names for `getQualifiedClassName` and `getDefinitionByName`, `describeType`, the E4X `XML` and `XMLList` classes, the Flash and Flex classes game logic uses (`IllegalOperationError`, `NumberFormatter`, `Log` with its `TraceTarget`, `Proxy`, the `IExternalizable` types, `Keyboard`, `SharedObject`), and `lazy`/`initOnFirstUse` for statics that keep AS3's first-use timing. |
| `src/boot.ts` | Builds the scene singletons in a fixed order at startup. |
| `src/ui/` | The HTML view that replaces `coc/view` and the bit101 components. |
| `test/` | Headless playthroughs, a check that clicks never pass the event to scene code, and `golden/bazaar-entrance.txt`, a recorded run with seed 7. |
| `converter/` | The AS3-to-TypeScript converter and its tests. |

## The converter

It edits each file's original text instead of re-printing it, so comments, strings and layout come through unchanged. Before converting one file it parses all of upstream, about 2 seconds, because AS3 lets code use inherited members and imported classes without saying where they come from.

| File | What it does |
|---|---|
| `converter/lexer.ts`, `parser.ts`, `ast.ts` | Read AS3 into a syntax tree that keeps every node's position. |
| `converter/corpus.ts` | Index every class and its members across upstream, with AS3's name lookup rules, and find the files reachable from `CoC.as`. Like the Flex compiler, which builds only what its main class reaches, `convert` skips the rest. |
| `converter/emit.ts` | Rewrite one file as TypeScript, and report what it can't convert yet. |
| `converter/cli.ts` | The `npm run convert` commands. |

**What it handles:**
- `package`/`import` become ES imports generated from the names each file uses, with value and type imports kept apart.
- Class and member declarations take TypeScript's form: modifiers in TypeScript's order, `constructor` with the `super()` call AS3 adds silently, and getters and setters.
- AS3 types map to TypeScript ones. `int` and `uint` stay as aliases of `number`, so the intent survives.
- Where AS3 reaches a member without a prefix, instance members get `this.` and statics get their class's name, as in `Utils.rand(4)`.
- `BaseContent`'s static methods and accessors also become instance members that forward to the static. Scenes call them without a prefix about 250,000 times from instance code, which becomes `this.outputText(...)`. The static stays for the 837 uses from static code and the few `BaseContent.x` calls. Static fields stay static only, so scenes keep sharing them.
- Values stored into `int`/`uint` variables, fields, parameters and return values are wrapped in `int()`/`uint()` unless their declared type already matches.
- Variables without a starting value get AS3's default (`0`, `NaN`, `false` or `null`), set once per call even when declared inside a loop.
- `is`, `as` and `for each` use small runtime helpers.
- **Interfaces** exist at runtime too, because `x is IDynamicItem` checks them and TypeScript interfaces disappear when types are stripped. Each interface file also exports `const IDynamicItem = defineInterface("IDynamicItem", ...bases)`. Each implementing class ends with `static { implementInterfaces(Cls, ...) }`, which marks its prototype, so subclasses and base interfaces count as in AS3. The load order puts interfaces before the classes that implement them.
- Function expressions become arrow functions so they keep the instance. Nested `function` helpers stay hoisted and reach members through `self`.
- **`CONFIG::` conditional compilation** becomes runtime checks of `CONFIG` in `src/as3/builtins.ts`: `CONFIG::debug { ... }` around statements becomes `if (CONFIG.debug) { ... }`. Definitions under a flag, like the AIR-only `airFile` and `loadScreenAIR()` in `Saves.as`, are kept whether the flag is set or not, with the condition left as a comment. The statements that use them check the flag, so they run only when it's set. That's safe only while declaring them runs nothing, so a field initializer or a class-body statement under a flag is reported instead. Upstream has neither.
- **Several `catch` clauses** on one `try`, which JavaScript doesn't allow, become one `catch` that runs the first clause whose type matches, with `isType`, and rethrows when none does, as AS3 does.
- **`[Embed]` assets** become a value such as `embed("res/sprites/aiko.png")`: a class that names the file by its path in the upstream checkout, along with the metadata's other attributes, such as `mimeType`. As in AS3, each asset is a class of its own and `new` works on it, since `CoCLoader` creates its assets while loading. Reading the file is platform code, such as `SpriteDb.bitmapData`. All 323 assets in the game convert, and each names a file that exists upstream.
- **`flash.utils.Dictionary`** becomes a `Map`. Both look keys up by identity, where an object would turn them into strings, and upstream keys some dictionaries by objects or functions. Where the declared types show a Dictionary, `d[k]` becomes `d.get(k)`, `d[k] = v` becomes `d.set(k, v)`, and `delete`, `++`, `+=`, `k in d` and `for (k in d)` become the matching `Map` calls. `for each` already visits a Map's values. AS3 reads `d.name` as the entry named "name", so it becomes `d.get("name")`. That keeps an upstream bug in `PerkManager.count()`: a Dictionary has no `length`, so `perks.length` reads the entry named "length". `count()` returns `undefined` where AS3 returned NaN, and `numPerks`, its only caller, turns either into 0. `Utils.keys`, `Utils.values` and `Utils.objectEntries` list an object's entries with `for (k in o)`, which a Map doesn't answer to, so passing them a Dictionary becomes `[...d.keys()]`, `[...d.values()]` or `[...d.entries()]`. A Dictionary passed to any other `Object` slot is reported; upstream has none. Writes are converted where they are whole statements, because `Map.set` returns the map rather than the value. A Map keeps `1` and `"1"` apart, which AS3 makes one entry; each upstream Dictionary uses keys of one type. `setTimeout`, also from `flash.utils`, is the same function in JavaScript.
- **Class names.** `getQualifiedClassName` and `getDefinitionByName` from `flash.utils` use AS3's names, such as `classes.Scenes.NPCs::CelessScene`. A save stores some NPCs under that name and loads them by it, so the names match the ones the Flash game stored. Each class registers its name with `static { registerClass(...) }`, first in its body, because `Enum`'s constructor asks for it while an enum's constants are being created. `x as Class` checks that `x` is a function. The few file-private classes give their JavaScript name, since AS3 names them with a number the compiler picks.
- **E4X XML** uses `XML` and `XMLList` from `src/as3/xml.ts`, which parse markup and read it as AS3 does. The game reads `res/model.xml` for the character view, `res/icons.xml`, `img/images.xml` and the xxc story files this way. `x.@name` becomes `x.attribute("name")`, `x..layer` becomes `x.descendants("layer")`, `x.*` becomes `x.children()`, and `XML(s)` becomes `XML.from(s)`. On a value declared `XML` or `XMLList`, `x.palette` becomes `x.child("palette")` and `x[k]` becomes `x.get(k)`, which picks an item for a number and the children of that name otherwise. `x.text()` stays a method call. As in AS3, an attribute reads as its text when it is concatenated, parsed or used as an object key, and storing it into a `String`, `Number`, `int` or `Boolean` variable, field, parameter or return value converts it. `==` and `!=` with XML on the left become `x.equals(y)`, because AS3 compares XML by content, so two text nodes with the same text are equal. `StoryCompiler.compileText` compares a text node this way to find its tag's first text. Names match by local name, ignoring namespaces: the story files declare a default namespace, but upstream never looks their elements up by name.
- **`describeType`** from `flash.utils` returns an `XML` listing a class's static members or an instance's members, read from the JavaScript object without running a getter. `Enum` names each enum value with it while `CockTypesEnum` loads, so converted code can't load without it. `Utils.keys(o, true)`, `EngineCore` and `DebugMenu` call it too. `Enum` writes it with its package, `flash.utils.describeType`, which becomes the same call. Stripped types can't tell `const` from `var` or public from private. So a class's fields read as `constant` and an instance's as `variable`, private members are listed too, and a field's `type` is its value's class rather than the declared one. That's exact for the classes upstream describes, `kFLAGS` and `CockTypesEnum`, which have only public static constants. The instances it describes feed debug tools.
- **Flash and Flex classes in game logic** become classes in `src/as3/builtins.ts`. `IllegalOperationError` from `flash.errors`, which `Creature` and `LoggerFactory` throw, is an `Error` subclass, so `is` and `catch` tell it apart. `NumberFormatter` from `mx.formatters`, which `Utils.formatNumber` uses, formats as Flex's does with its default settings: every digit, unrounded, with `,` between thousands, and no leading zero between -1 and 1, so `0.5` gives `.5`. `Log` and `ILogger` from `mx.logging` give `TemporaryBuff` and `CoCLoader` the loggers that `LoggerFactory` asks for. `TraceTarget` and `LogEventLevel` are there too, so `CoC.setUpLogging` converts as written. As in Flex, a logger writes nothing until a target is added, and a target traces the messages at its level and up. `setUpLogging` sets its target to WARN, or to DEBUG when `CONFIG.debug` is set, and adds the date, time, level and category to each line, as in `3/5/2026 09:05:07.042 [WARN] category message`.
- **`IExternalizable`** from `flash.utils`, which `Enum` implements, is a type in `src/as3/builtins.ts`, with the parts of `IDataInput` and `IDataOutput` that its `readExternal` and `writeExternal` call. Flash's serializer calls those two to store an enum value in a save as its index alone. Nothing checks `x is IExternalizable`, so unlike a converted interface it has no runtime value, and `Enum`, the base of every enum class, converts as written. Reading and writing save files, which Flash does in AMF, is platform code.
- **`flash.utils.Proxy`** is a class in `src/as3/builtins.ts`, so upstream's `DefaultDict`, the type of the `flags` and `achievements` tables, converts as written. Its constructor returns a JavaScript `Proxy` around the instance. As in AS3, reading, writing, `in` and `delete` on a name the class doesn't declare go to the subclass's `getProperty`, `setProperty`, `hasProperty` and `deleteProperty`, so an unset flag reads as 0. Declared fields and methods are reached directly. The `flash_proxy` namespace on those handlers is dropped, and the constructor gets the `super()` call, as it does for any base class but `Object`. `callProperty` and the `nextName` methods behind `for (k in p)` are never called. JavaScript can't tell `p.f()` from reading `p.f`, and upstream only reads, writes and counts flags.
- **`flash.ui.Keyboard`** holds Flash's key codes in `src/as3/builtins.ts`. `ControlBindings` uses them for the default hotkeys and the debug menu's cheat code. `BindingPane.keyName` names keys for the hotkey labels on buttons, such as `F1` or `BACKSPACE`, from `describeType(Keyboard)`, so `Keyboard` is a class whose codes `describeType` lists as constants. It has every key a computer keyboard sends, but not Flash's TV-remote codes or its `KEYNAME_` and `STRING_` texts, which no key sends. The input code being rewritten by hand must give game code these codes. A browser's `keyCode` mostly matches them, but Firefox gives `;`, `=` and `-` other codes than Flash's 186, 187 and 189, and the font-size hotkeys use 187 and 189.
- **`flash.net.SharedObject`**, Flash's local storage, is a class in `src/as3/builtins.ts` that keeps each shared object as JSON in the browser's `localStorage`. `Saves` keeps the save slots and `CoC_Main` (achievements, settings and global flags) in it, and `ControlBindings`' quick-load hotkeys check that a slot exists, so `ControlBindings` converts with nothing left. As in Flash, `getLocal` gives the same object for a name and path for the rest of the session, `flush()` stores its `data`, and `clear()` deletes it. Flash also stores every shared object when the game closes, and `savePermObject` relies on that: it never flushes `CoC_Main`. Here they're all stored when the page is hidden, the last moment a browser reliably lets a page run. That keeps an upstream bug: `saveGameObject` copies a slot into its backup before checking that the slot is complete, and doesn't flush the backup when it isn't. The copy is written anyway, in Flash as here, so the backup holds the broken save too. Flash writes AMF, which JSON can't fully match: `NaN`, `±Infinity` and array holes come back as `null`, and a property set to `undefined` is left out. Saves store plain data and check it with `== undefined`, which treats `null` the same, and the property count `loadGameFromSharedObject` checks has about 70 to spare. A stored copy that isn't valid JSON throws on every `getLocal` and is never written over. Without `localStorage`, as in Node, nothing is stored.
- Smaller fixes: `extends Object` is dropped, since every AS3 class extends Object anyway and in JavaScript the clause would need a `super()` call. `Vector.<T>` becomes arrays, numbers like `010` become `10`, and local names that strict mode reserves get a trailing `_`.
- **Load order.** Upstream's imports form cycles (`BaseContent → SceneLib → Camp → BaseContent`). With direct ES imports, a subclass could load before its base class and fail with "Cannot access 'BaseContent' before initialization". So `convert` writes `all.ts`, which re-exports every game class, and every converted file imports game classes from it. That makes its order the order modules load. Each file comes after its base class and after whatever its static initializers and static statements use while loading, followed into the constructors and static methods they call. Those dependencies form no cycles across the 1,840 files. The program's entry point must import `all.ts` first.
- **When statics run.** Static initializers run at load time, in that order. The exception is a class whose initializers read the running game (`CoC.instance`), which keeps AS3's timing: its statics run on the class's first use, through `lazy`/`initOnFirstUse`. That's `SceneLib`, because of `new Inventory(CoC.instance.saves)`.
  - **How a read is found.** The converter follows the initializers into everything they run: constructors, static methods and accessors, and instance methods and accessors. For an instance member, the receiver's declared type picks the class, subclass overrides included. A receiver of unknown type could be any class with a member of that name. `CoC.instance` is null while loading, so code it guards, as in `if (CoC.instance && CoC.instance.mainView)`, is skipped.
  - **Classes that read a waiting class.** A class whose initializers read a waiting class's static field waits too, because reading the field would run that class's initializers at load.
  - **On upstream,** `SceneLib` is still the only class that waits. The other 23 classes that reach `CoC.instance` while loading do it only behind a null check, such as the one in `CoC_Settings.error`. The analysis takes about 0.2 seconds.
  - **Limits:** the analysis doesn't follow functions stored in variables, members reached by computed names like `o[name]()`, or package-level functions. It treats values declared `Object` as plain data (upstream uses them for option bags). A guard written any other way, such as `if (!CoC.instance) return`, counts as a read, so that class waits, which is the safe direction.

**Not done yet:**
- **Platform code:** anything else using Flash APIs is reported, not converted. That's the code being rewritten by hand, including the code that loads `[Embed]` assets from the paths `embed()` gives. The rewrite of `CoCButton.click` must call the callback with no arguments, as the AS3 version does with `this._callback()`. Every button, whether clicked or pressed from the keyboard, reaches game code through that call. AS3 throws when a function gets more arguments than it declares, so upstream never passes an event to a scene function. JavaScript passes extra arguments silently: `PlayerAppearance.appearance(debug = false)`, a top-menu callback, would read the click event as `debug`. The hand port's `DomView` already follows this rule, and `test/view.test.ts` checks it.

## Licence

Code written for this repository is public domain under the [Unlicense](LICENSE). Game content from CoCX is not: it stays copyright Fenoxo and the CoCX contributors. [NOTICE](NOTICE) explains which files are which.
