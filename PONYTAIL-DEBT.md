# Shortcut debt ledger

Every `shortcut:` comment in the code, as of 2026-12-02 (commit `58c5f74`, which the line links point at, except net.ts's at `e8a5e8b`, where Save to File and Load File were turned on). Each row: what was simplified, its ceiling, and when to upgrade it. `no-trigger` marks a shortcut whose comment says why it is safe today but not when to revisit it; most rest on "upstream doesn't do X".

To regenerate, search for line comments and doc-comment lines alike:

```sh
git grep -nE '(//|/[*]+|^\s*\*) ?(shortcut|ponytail):'
```

## converter/corpus.ts

- [corpus.ts:453](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/converter/corpus.ts#L453), a value typed `Object` is treated as plain data, so a property read runs no getter. ceiling: a class instance behind an `Object`-typed value. upgrade: make it `any` if one turns up.

## converter/emit.ts

- [emit.ts:103](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/converter/emit.ts#L103), Dictionary becomes a Map, which keeps `1` and `"1"` as separate keys. ceiling: AS3 merges them; fine while each Dictionary uses one key type. upgrade: a Map subclass that normalizes keys, if one mixes key types.
- [emit.ts:162](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/converter/emit.ts#L162), a uint stored into an int gets no int() wrap. ceiling: a value above 2^31 stays positive, where AS3 wraps it negative. upgrade: revisit if a save editor allows such values.
- [emit.ts:451](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/converter/emit.ts#L451), one name defined under two CONFIG flags keeps both definitions. ceiling: duplicate definitions. upgrade: none stated (relies on upstream having none). `no-trigger`
- [emit.ts:713](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/converter/emit.ts#L713), an instance-field embed gets a new class per instance. ceiling: class identity and font name (only Component.Ronda, and nothing depends on either). upgrade: make it a static if the class or font matters.
- [emit.ts:949](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/converter/emit.ts#L949), `catch (e:Error)` also catches thrown non-Errors. ceiling: AS3 lets those through. upgrade: test for Error too if EnumValue's string throw changes.
- [emit.ts:1222](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/converter/emit.ts#L1222), a static method call, a constant's read and `new X` run a waiting class's statics only if they read a field that waits. ceiling: those statics may run later than in AS3. upgrade: wrap those uses in `firstUse` too if a waiting class's statics do something that must come first.
- [emit.ts:1235](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/converter/emit.ts#L1235), `is Class` becomes `is Function`. ceiling: any plain function passes. upgrade: none stated (relies on the one getDefinitionByName use). `no-trigger`
- [emit.ts:1407](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/converter/emit.ts#L1407), the Vector `fixed` argument is dropped. ceiling: no RangeError when a fixed-length Vector grows. upgrade: none stated. `no-trigger`
- [emit.ts:1433](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/converter/emit.ts#L1433), String(x) turns a null XML into `"null"`. ceiling: AS3 stores null. upgrade: none stated. `no-trigger`
- [emit.ts:1579](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/converter/emit.ts#L1579), int op int is typed as int. ceiling: results past 2^31. upgrade: none stated (same ceiling as :162, which names a trigger). `no-trigger`

## src/as3/builtins.ts

- [builtins.ts:46](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/builtins.ts#L46), an unregistered class or function reports its JavaScript name. ceiling: AS3 gives compiler-numbered names or `"Function"`. upgrade: none stated. `no-trigger`
- [builtins.ts:75](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/builtins.ts#L75), describeType can't tell const from var or public from private, lists private members, and leaves out factory, extendsClass and metadata. ceiling: exact only for kFLAGS, CockTypesEnum and the debug tools. upgrade: none stated. `no-trigger`
- [builtins.ts:196](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/builtins.ts#L196), NumberFormatter doesn't parse strings like `"1,234"`. upgrade: none stated. `no-trigger`
- [builtins.ts:254](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/builtins.ts#L254), an instance of a registered class that isn't externalizable is written without its class name and read back as a plain object. upgrade: read and write it as its class if game code stores one.
- [builtins.ts:271](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/builtins.ts#L271), writeObject handles plain data and enum values only; Date, Map and XML throw. readObject reads a named class's object as a plain object and throws on an externalizable class with no alias. upgrade: write the others if game code stores them.
- [builtins.ts:488](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/builtins.ts#L488), Keyboard has only the keys a computer keyboard sends (no TV-remote, KEYNAME_ or STRING_ entries). upgrade: add them if game code names one.
- [builtins.ts:514](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/builtins.ts#L514), without localStorage (as in Node), a SharedObject lasts only as long as the process. upgrade: none stated. `no-trigger`
- [builtins.ts:653](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/builtins.ts#L653), Log has no target filters, no logger cache and no `{0}` substitution. upgrade: none stated. `no-trigger`
- [builtins.ts:676](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/builtins.ts#L676), the flags Proxy never calls callProperty or the for-in hooks. upgrade: add an `ownKeys` trap if game code loops over one.

## src/as3/construct.ts

- [construct.ts:35](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/construct.ts#L35), a constructor that throws before `super()` leaves a leftover entry that the next construction of that class picks up. upgrade: none stated. `no-trigger`

## src/as3/flash/display.ts

- [display.ts:177](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/flash/display.ts#L177), the width setter ignores rotation. upgrade: none stated. `no-trigger`
- [display.ts:223](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/flash/display.ts#L223), a mask clips to its bounds, not its shape. ceiling: rectangles and StatOrbBar's circles. upgrade: none stated. `no-trigger`
- [display.ts:572](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/flash/display.ts#L572), a bitmap fill always tiles, where with `repeat` false Flash stretches its edge pixels. ceiling: upstream's non-repeating fills draw only inside the bitmap. upgrade: clamp the edges if one draws past them.
- [display.ts:1130](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/flash/display.ts#L1130), copyPixels ignores alphaBitmapData. upgrade: none stated. `no-trigger`
- [display.ts:1161](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/flash/display.ts#L1161), BitmapData.draw samples nearest-neighbour and ignores smoothing, colorTransform and blendMode; it draws only BitmapData and filled rectangles. upgrade: none stated. `no-trigger`

## src/as3/flash/events.ts

- [events.ts:295](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/flash/events.ts#L295), useWeakReference is ignored, so a listener keeps its object alive. ceiling: memory only. upgrade: none stated. `no-trigger`

## src/as3/flash/filters.ts

- [filters.ts:69](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/flash/filters.ts#L69), knockout and hideObject shadows draw as a plain shadow. ceiling: upstream sets neither. upgrade: draw them if game code does.

## src/as3/flash/net.ts

- [net.ts:61](https://github.com/krasteriii/CoCX-TS/blob/e8a5e8b6c8470d0b9658e04bb1dfe190339caceb/src/as3/flash/net.ts#L61), save() with no file name lets the browser pick one, so Save to File's saves download under the browser's name; browse() ignores file-type filters. ceiling: upstream passes no filters. upgrade: ask with showSaveFilePicker, where the browser has it, if players can't tell their saves apart.

## src/as3/flash/text.ts

- [text.ts:140](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/flash/text.ts#L140), htmlText drops `<img>`. ceiling: only ImageManager writes one, and only outside the REMOTE sandbox a served page is in. upgrade: draw it if the game runs from a file.
- [text.ts:468](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/flash/text.ts#L468), TextField has no borderColor or backgroundColor. upgrade: add them if a field needs other colours.

## src/as3/statics.ts

- [statics.ts:53](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/statics.ts#L53), a static field read while initializers are still running is `undefined`, not its type's default. ceiling: an initializer that reads a later sibling. upgrade: none stated. `no-trigger`

## src/as3/xml.ts

- [xml.ts:13](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/xml.ts#L13), namespaces are ignored, and name() returns a string, not a QName. upgrade: revisit if converted code matches a namespaced name.
- [xml.ts:283](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/xml.ts#L283), XML output is never indented (AS3 pretty-prints by default). upgrade: none stated. `no-trigger`
- [xml.ts:303](https://github.com/krasteriii/CoCX-TS/blob/58c5f74feb0931a7b5c42b96b514c4ac7f9d9f48/src/as3/xml.ts#L303), `new XMLList(string)` doesn't parse its string. upgrade: none stated. `no-trigger`

**35 markers, 19 with no trigger.**
