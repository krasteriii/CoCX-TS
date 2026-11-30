// AS3 syntax the converter has to read. Snippets are written for these tests, not copied from upstream.
import { test } from "node:test";
import assert from "node:assert/strict";
import type * as A from "../ast.ts";
import { tokenize } from "../lexer.ts";
import { parse } from "../parser.ts";

/** Parse `body` as the inside of a method and return its statements. */
function statements(body: string): A.Stmt[] {
	const program = parse(`package p { public class C { public function f():void { ${body} } } }`);
	const pkg = program.items[0] as A.PackageDecl;
	const cls = pkg.body[0] as A.ClassDecl;
	return (cls.members[0] as A.MethodDef).fn.body!.body;
}

function expression(src: string): A.Expr {
	return (statements(src + ";")[0] as A.ExprStmt).expr;
}

/** A compact, position-free rendering of an expression, to check the tree's shape. */
function shape(e: A.Expr): string {
	switch (e.kind) {
		case "Ident": return e.name;
		case "Literal": return e.raw;
		case "Binary": return `(${shape(e.left)} ${e.op} ${shape(e.right)})`;
		case "Assign": return `(${shape(e.left)} ${e.op} ${shape(e.right)})`;
		case "Member": return `${shape(e.object)}${e.op}${e.property.name}`;
		case "Call": return `${shape(e.callee)}(${e.args.map(shape).join(", ")})`;
		case "Unary": return `${e.op}${shape(e.arg)}`;
		case "Paren": return `[${shape(e.expr)}]`;
		case "TypeArgs": return `${shape(e.object)}.<${e.args.map((a) => a.name).join(",")}>`;
		default: return e.kind;
	}
}

test("operator precedence and associativity follow ECMAScript", () => {
	assert.equal(shape(expression("a + b * c - d")), "((a + (b * c)) - d)");
	assert.equal(shape(expression("a = b = c || d && e")), "(a = (b = (c || (d && e))))");
	assert.equal(shape(expression("x is Foo && y as Bar")), "((x is Foo) && (y as Bar))");
	assert.equal(shape(expression("!a.b(c)[0]")), "!Index");
});

test("a slash after a value divides; elsewhere it starts a regex", () => {
	assert.equal(shape(expression("a / b / c")), "((a / b) / c)");
	const regex = expression("x = /ab+c/gi") as A.Assign;
	assert.equal(regex.right.kind, "Literal");
	assert.equal((regex.right as A.Literal).raw, "/ab+c/gi");
	assert.deepEqual(tokenize("return /x/;").map((t) => t.type), ["name", "regex", "punct", "eof"]);
});

test("semicolons are inserted at line breaks, and `return` ends at one", () => {
	const s = statements("var a:int = 1\nvar b:int = 2\nreturn\na");
	assert.deepEqual(s.map((x) => x.kind), ["Var", "Var", "Return", "ExprStmt"]);
	assert.equal((s[2] as A.Return).arg, null);
});

test("for each and for-in keep the loop variable's declaration", () => {
	const [each, plain] = statements("for each (var item:Item in list) {} for (var key:String in dict) {}");
	assert.equal(each.kind, "ForIn");
	assert.equal((each as A.ForIn).each, true);
	assert.equal(((each as A.ForIn).left as A.VarStmt).decls[0].type?.name, "Item");
	assert.equal((plain as A.ForIn).each, false);
});

test("Vector type arguments close on '>>' as well as '>'", () => {
	const [v] = statements("var grid:Vector.<Vector.<int>>= new Vector.<Vector.<int>>();") as A.VarStmt[];
	const type = v.decls[0].type!;
	assert.equal(type.name, "Vector");
	assert.equal(type.args[0].name, "Vector");
	assert.equal(type.args[0].args[0].name, "int");
	assert.equal(v.decls[0].init?.kind, "New");
	const literal = (statements("var v:Vector.<int> = new <int>[1, 2];")[0] as A.VarStmt).decls[0].init!;
	assert.equal(literal.kind, "VectorLit");
});

test("class members: modifiers, accessors, a method named get, metadata and CONFIG blocks", () => {
	const program = parse(`package p {
		import q.*;
		[Bindable] public dynamic class C extends B implements I, J {
			[Embed(source="x.png")] public static const ICON:Class;
			override protected function get size():int { return 1; }
			public function set size(v:int):void {}
			public function get(key:String):* { return null; }
			CONFIG::debug { public function check():void {} }
			trace("loaded");
		}
	}`);
	const cls = (program.items[0] as A.PackageDecl).body[1] as A.ClassDecl;
	assert.deepEqual(cls.modifiers.map((m) => m.name), ["public", "dynamic"]);
	assert.equal(cls.metadata.length, 1);
	assert.deepEqual(cls.implements.map((t) => t.name), ["I", "J"]);
	const [icon, getter, setter, plainGet, config, init] = cls.members;
	assert.equal((icon as A.FieldDef).metadata.length, 1);
	assert.equal((getter as A.MethodDef).fn.accessor, "get");
	assert.deepEqual((getter as A.MethodDef).modifiers.map((m) => m.name), ["override", "protected"]);
	assert.equal((setter as A.MethodDef).fn.accessor, "set");
	assert.equal((plainGet as A.MethodDef).fn.accessor, null);
	assert.equal((plainGet as A.MethodDef).fn.name?.name, "get");
	assert.equal(config.kind, "ConfigMembers");
	assert.equal(init.kind, "StaticInit");
});

test("E4X forms parse, so files using them can be reported rather than rejected", () => {
	assert.equal(shape(expression("xml.item.@id")), "xml.item.@id");
	assert.equal(shape(expression("xml..method")), "xml..method");
	assert.equal(expression("xml.item.(@id == 3)").kind, "Filter");
});

test("syntax errors report line and column", () => {
	assert.throws(() => parse("package p {\n  public class C {\n    function f( {}\n  }\n}"), /at 3:/);
});
