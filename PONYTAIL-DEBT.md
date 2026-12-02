# Shortcut debt ledger

Every `shortcut:` comment in the code, as of 2026-12-02 (commit `5518a41`, which the line links point at, except net.ts's at `4062db5`, where Save to File started asking where to save). Each row: what was simplified, its ceiling, and when to upgrade it. `no-trigger` marks a shortcut whose comment says why it is safe today but not when to revisit it; most rest on "upstream doesn't do X".

To regenerate, search for line comments and doc-comment lines alike:

```sh
git grep -nE '(//|/[*]+|^\s*\*) ?(shortcut|ponytail):'
```

## converter/corpus.ts

- [corpus.ts:453](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/converter/corpus.ts#L453), a value typed `Object` is treated as plain data, so a property read runs no getter. ceiling: a class instance behind an `Object`-typed value. upgrade: make it `any` if one turns up.

## converter/emit.ts

- [emit.ts:103](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/converter/emit.ts#L103), Dictionary becomes a Map, which keeps `1` and `"1"` as separate keys. ceiling: AS3 merges them; fine while each Dictionary uses one key type. upgrade: a Map subclass that normalizes keys, if one mixes key types.
- [emit.ts:162](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/converter/emit.ts#L162), a uint stored into an int gets no int() wrap. ceiling: a value above 2^31 stays positive, where AS3 wraps it negative. upgrade: revisit if a save editor allows such values.
- [emit.ts:724](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/converter/emit.ts#L724), an instance-field embed gets a new class per instance. ceiling: class identity and font name (only Component.Ronda, and nothing depends on either). upgrade: make it a static if the class or font matters.
- [emit.ts:960](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/converter/emit.ts#L960), `catch (e:Error)` also catches thrown non-Errors. ceiling: AS3 lets those through. upgrade: test for Error too if EnumValue's string throw changes.
- [emit.ts:1233](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/converter/emit.ts#L1233), a static method call, a constant's read and `new X` run a waiting class's statics only if they read a field that waits. ceiling: those statics may run later than in AS3. upgrade: wrap those uses in `firstUse` too if a waiting class's statics do something that must come first.
- [emit.ts:1246](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/converter/emit.ts#L1246), `is Class` becomes `is Function`. ceiling: any plain function passes; the game's checks see only classes, from getDefinitionByName and BitmapDataSprite.bitmapClass. upgrade: tell them apart if a plain function can reach one.
- [emit.ts:1446](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/converter/emit.ts#L1446), String(x) turns a null XML into `"null"`. ceiling: AS3 stores null; upstream stores only attributes and text, which are never null. upgrade: keep null if it stores an element that may be missing.
- [emit.ts:1592](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/converter/emit.ts#L1592), int op int is typed as int. ceiling: results past 2^31, which game values never reach. upgrade: revisit with :162 if a save editor allows them.

## src/as3/builtins.ts

- [builtins.ts:46](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/builtins.ts#L46), an unregistered class or function reports its JavaScript name. ceiling: AS3 gives compiler-numbered names or `"Function"`; upstream asks only for package classes, but for MainViewManager's debug dump, where a Flash display object reads as `"Sprite"`. upgrade: register the Flash classes if game code compares their names.
- [builtins.ts:77](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/builtins.ts#L77), describeType can't tell const from var or public from private, lists private members, and leaves out factory, extendsClass and metadata. ceiling: exact for kFLAGS, CockTypesEnum and Keyboard; the rest is debugging (EngineCore's call log, Utils.keys for the gamedata exporter and debug menu). upgrade: make it exact if game code outside debugging reads more.
- [builtins.ts:200](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/builtins.ts#L200), NumberFormatter doesn't parse strings like `"1,234"`. ceiling: upstream formats only Numbers, as Utils.formatNumber's parameter type makes them. upgrade: parse strings if game code passes one.
- [builtins.ts:259](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/builtins.ts#L259), an instance of a registered class that isn't externalizable is written without its class name and read back as a plain object. upgrade: read and write it as its class if game code stores one.
- [builtins.ts:276](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/builtins.ts#L276), writeObject handles plain data and enum values only; Date, Map and XML throw. readObject reads a named class's object as a plain object and throws on an externalizable class with no alias. upgrade: write the others if game code stores them.
- [builtins.ts:493](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/builtins.ts#L493), Keyboard has only the keys a computer keyboard sends (no TV-remote, KEYNAME_ or STRING_ entries). upgrade: add them if game code names one.
- [builtins.ts:519](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/builtins.ts#L519), without localStorage (as in Node), a SharedObject lasts only as long as the process. ceiling: only tests run there. upgrade: write a file if a Node run's saves must outlast it.
- [builtins.ts:659](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/builtins.ts#L659), Log has no target filters, no logger cache and no `{0}` substitution. ceiling: upstream adds one target, never compares loggers and passes only a message. upgrade: add them if game code filters a target, compares loggers or passes arguments.
- [builtins.ts:683](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/builtins.ts#L683), the flags Proxy never calls callProperty or the for-in hooks. upgrade: add an `ownKeys` trap if game code loops over one.

## src/as3/construct.ts

- [construct.ts:35](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/construct.ts#L35), a constructor that throws before `super()` leaves a leftover entry that the next construction of that class picks up. ceiling: upstream's constructors don't throw there. upgrade: drop the entry on a throw if one can.

## src/as3/flash/display.ts

- [display.ts:177](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/flash/display.ts#L177), the width setter ignores rotation. ceiling: upstream sizes only unrotated objects; bit101's Knob, Meter and WheelMenu, which rotate, aren't reached. upgrade: account for rotation if game code sizes a rotated object.
- [display.ts:224](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/flash/display.ts#L224), a mask clips to its bounds, not its shape. ceiling: rectangles and StatOrbBar's circles. upgrade: clip to the shape if a mask is anything else.
- [display.ts:573](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/flash/display.ts#L573), a bitmap fill always tiles, where with `repeat` false Flash stretches its edge pixels. ceiling: upstream's non-repeating fills draw only inside the bitmap. upgrade: clamp the edges if one draws past them.
- [display.ts:1131](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/flash/display.ts#L1131), copyPixels ignores alphaBitmapData. ceiling: upstream passes none. upgrade: support it if game code passes one.
- [display.ts:1162](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/flash/display.ts#L1162), BitmapData.draw samples nearest-neighbour and ignores smoothing, colorTransform and blendMode; it draws only BitmapData and filled rectangles. ceiling: upstream draws only BitmapData, in CompositeLayer, with none of those. upgrade: draw the rest if game code draws a display object or passes them.

## src/as3/flash/events.ts

- [events.ts:295](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/flash/events.ts#L295), useWeakReference is ignored, so a listener keeps its object alive. ceiling: memory only, and upstream never passes it. upgrade: honour it if game code does.

## src/as3/flash/filters.ts

- [filters.ts:69](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/flash/filters.ts#L69), knockout and hideObject shadows draw as a plain shadow. ceiling: upstream sets neither. upgrade: draw them if game code does.

## src/as3/flash/net.ts

- [net.ts:62](https://github.com/krasteriii/CoCX-TS/blob/4062db5765ce50412536817e5f7f4675dcee6510/src/as3/flash/net.ts#L62), in browsers without showSaveFilePicker (Firefox, Safari), save() downloads, and Save to File's saves, which pass no name, get the browser's name; save() dispatches no events and browse() ignores file-type filters. ceiling: upstream listens for no save events and passes no filters. upgrade: ask for a name with prompt() if those browsers' players can't tell their saves apart.

## src/as3/flash/text.ts

- [text.ts:140](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/flash/text.ts#L140), htmlText drops `<img>`. ceiling: only ImageManager writes one, and only outside the REMOTE sandbox a served page is in. upgrade: draw it if the game runs from a file.
- [text.ts:468](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/flash/text.ts#L468), TextField has no borderColor or backgroundColor. upgrade: add them if a field needs other colours.

## src/as3/statics.ts

- [statics.ts:53](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/statics.ts#L53), a static field read while initializers are still running is `undefined`, not its type's default. ceiling: an initializer that reads a later sibling, which none of upstream's does. upgrade: give each field its default first if one does.

## src/as3/xml.ts

- [xml.ts:13](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/xml.ts#L13), namespaces are ignored, and name() returns a string, not a QName. upgrade: revisit if converted code matches a namespaced name.
- [xml.ts:283](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/xml.ts#L283), XML output is never indented (AS3 pretty-prints by default). ceiling: upstream prints markup only in error messages. upgrade: indent if game code shows or saves XML text.
- [xml.ts:303](https://github.com/krasteriii/CoCX-TS/blob/5518a4195e9d6a5f0a0f869aebf65cce76a896bd/src/as3/xml.ts#L303), `new XMLList(string)` doesn't parse its string. ceiling: upstream never calls it. upgrade: parse it if converted code does.

**33 markers, none without a trigger.**
