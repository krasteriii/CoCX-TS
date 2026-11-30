/**
 * Recursive-descent AS3 parser. It covers the syntax upstream CoCX actually
 * uses, checked by parsing every upstream file (`npm run convert -- parse`).
 * Binary operators go through precedence climbing.
 */
import type * as A from "./ast.ts";
import { AS3SyntaxError, tokenize, type Token } from "./lexer.ts";

const MODIFIERS = new Set(["public", "private", "protected", "internal", "static", "override", "final", "native", "dynamic", "virtual"]);
const DEFINITION_KEYWORDS = new Set(["function", "var", "const", "class", "interface", "namespace"]);

/** Words that can never be a plain identifier. Catches the parser drifting out of sync early. */
const RESERVED = new Set([
	"as", "break", "case", "catch", "class", "const", "continue", "default", "do", "else", "extends",
	"finally", "for", "if", "implements", "import", "in", "instanceof", "interface", "is", "package",
	"return", "switch", "throw", "try", "var", "while", "with",
]);

const BINARY_PRECEDENCE = new Map<string, number>([
	["||", 1], ["&&", 2], ["|", 3], ["^", 4], ["&", 5],
	["==", 6], ["!=", 6], ["===", 6], ["!==", 6],
	["<", 7], [">", 7], ["<=", 7], [">=", 7], ["instanceof", 7], ["in", 7], ["is", 7], ["as", 7],
	["<<", 8], [">>", 8], [">>>", 8],
	["+", 9], ["-", 9],
	["*", 10], ["/", 10], ["%", 10],
]);

const ASSIGN_OPS = new Set(["=", "+=", "-=", "*=", "/=", "%=", "<<=", ">>=", ">>>=", "&=", "^=", "|=", "&&=", "||="]);

export function parse(src: string): A.Program {
	return new Parser(src).parseProgram();
}

class Parser {
	readonly src: string;
	readonly tokens: Token[];
	pos = 0;

	constructor(src: string) {
		this.src = src;
		this.tokens = tokenize(src);
	}

	// ---- Token helpers ----

	get tok(): Token {
		return this.tokens[this.pos];
	}

	peek(k = 1): Token {
		return this.tokens[Math.min(this.pos + k, this.tokens.length - 1)];
	}

	/** End of the last consumed token. */
	get prevEnd(): number {
		return this.pos > 0 ? this.tokens[this.pos - 1].end : 0;
	}

	next(): Token {
		const t = this.tok;
		if (t.type !== "eof") this.pos++;
		return t;
	}

	/** True if the current token is this punctuator or word (never a string or number). */
	is(value: string, t: Token = this.tok): boolean {
		return (t.type === "punct" || t.type === "name") && t.value === value;
	}

	eat(value: string): boolean {
		if (!this.is(value)) return false;
		this.pos++;
		return true;
	}

	expect(value: string): Token {
		if (!this.is(value)) this.fail(`Expected "${value}" but found ${this.describe()}`);
		return this.next();
	}

	fail(message: string, pos: number = this.tok.start): never {
		throw new AS3SyntaxError(message, this.src, pos);
	}

	describe(t: Token = this.tok): string {
		return t.type === "eof" ? "end of file" : `"${t.value}"`;
	}

	name(): A.Name {
		const t = this.tok;
		if (t.type !== "name") this.fail(`Expected a name but found ${this.describe()}`);
		this.pos++;
		return { name: t.value, start: t.start, end: t.end };
	}

	/** Automatic semicolon insertion follows the JavaScript rules. */
	semicolon(): void {
		if (this.eat(";")) return;
		const t = this.tok;
		if (t.type === "eof" || this.is("}") || t.nlBefore) return;
		this.fail(`Expected ";" but found ${this.describe()}`);
	}

	/** Consume one ">" closing type arguments, splitting ">>", ">>>" or ">=" if needed. */
	closeAngle(): void {
		const t = this.tok;
		if (t.type !== "punct" || !t.value.startsWith(">")) this.fail(`Expected ">" but found ${this.describe()}`);
		if (t.value !== ">") {
			const first: Token = { ...t, value: ">", end: t.start + 1 };
			const rest: Token = { ...t, value: t.value.slice(1), start: t.start + 1, nlBefore: false };
			this.tokens.splice(this.pos, 1, first, rest);
		}
		this.pos++;
	}

	// ---- Program, package and definitions ----

	parseProgram(): A.Program {
		const items: (A.PackageDecl | A.Definition)[] = [];
		while (this.tok.type !== "eof") {
			items.push(this.is("package") ? this.parsePackage() : this.parseDefinition());
		}
		return { start: 0, end: this.src.length, items };
	}

	parsePackage(): A.PackageDecl {
		const start = this.next().start;
		const name = this.tok.type === "name" ? this.dottedName() : "";
		const bodyStart = this.expect("{").start;
		const body = this.parseDefinitionsUntilBrace(bodyStart);
		const close = this.expect("}");
		return { kind: "Package", name, start, end: close.end, bodyStart, bodyEnd: close.start, body };
	}

	parseDefinitionsUntilBrace(openPos: number): A.Definition[] {
		const items: A.Definition[] = [];
		while (!this.is("}")) {
			if (this.tok.type === "eof") this.fail("Missing \"}\"", openPos);
			items.push(this.parseDefinition());
		}
		return items;
	}

	dottedName(): string {
		let s = this.name().name;
		while (this.is(".") && this.peek().type === "name") {
			this.next();
			s += "." + this.next().value;
		}
		return s;
	}

	/** One package-level, file-level or class-level item. */
	parseDefinition(): A.Definition {
		const start = this.tok.start;
		if (this.is("import")) return this.parseImport();
		if (this.is("use") && this.is("namespace", this.peek())) return this.parseUseNamespace();
		if (this.isConfigBlockStart()) {
			const ns = this.next().value;
			this.next();
			const name = this.next().value;
			const open = this.expect("{").start;
			const members = this.parseDefinitionsUntilBrace(open);
			const close = this.next();
			return { kind: "ConfigMembers", ns, name, members, start, end: close.end, bodyStart: open, bodyEnd: close.start };
		}
		const attrs = this.parseAttributes();
		const hasAttrs = attrs.modifiers.length > 0 || attrs.metadata.length > 0 || attrs.config !== null;
		if (this.is("class") || this.is("interface")) return this.parseClass(attrs, start);
		if (this.is("function")) {
			const fn = this.parseFunction(true);
			return { kind: "Method", fn, ...attrs, start, end: fn.end };
		}
		if (this.is("var") || this.is("const")) {
			const decl = this.parseVar(false);
			this.semicolon();
			return { kind: "Field", decl, ...attrs, start, end: this.prevEnd };
		}
		if (this.is("namespace")) {
			this.next();
			const name = this.name();
			if (this.eat("=")) this.parseAssign(false);
			this.semicolon();
			return { kind: "Namespace", name, ...attrs, start, end: this.prevEnd };
		}
		if (hasAttrs) this.fail(`Expected a definition but found ${this.describe()}`);
		const stmt = this.parseStatement();
		return { kind: "StaticInit", stmt, start: stmt.start, end: stmt.end };
	}

	/** `CONFIG::debug {`, at definition or statement level. */
	isConfigBlockStart(): boolean {
		return this.tok.type === "name" && this.is("::", this.peek()) && this.peek(2).type === "name" && this.is("{", this.peek(3));
	}

	parseAttributes(): A.Attributes {
		const modifiers: A.Name[] = [];
		const metadata: A.Span[] = [];
		let config: A.QName | null = null;
		while (true) {
			const t = this.tok;
			if (this.is("[")) {
				metadata.push(this.skipMetadata());
				continue;
			}
			if (t.type !== "name") break;
			const after = this.peek();
			if (MODIFIERS.has(t.value) && after.type === "name") {
				modifiers.push(this.name());
				continue;
			}
			// `CONFIG::AIR public function ...`
			if (this.is("::", after) && this.peek(2).type === "name" && this.peek(3).type === "name") {
				const ns = this.next();
				this.next();
				const name = this.next();
				config = { kind: "QName", ns: ns.value, name: name.value, start: ns.start, end: name.end };
				continue;
			}
			// A user-defined namespace used as an access modifier: `mx_internal function`.
			if (!RESERVED.has(t.value) && !MODIFIERS.has(t.value) && !DEFINITION_KEYWORDS.has(t.value)
				&& after.type === "name" && DEFINITION_KEYWORDS.has(after.value)) {
				modifiers.push(this.name());
				continue;
			}
			break;
		}
		return { modifiers, metadata, config };
	}

	skipMetadata(): A.Span {
		const start = this.next().start;
		let depth = 1;
		while (depth > 0) {
			if (this.tok.type === "eof") this.fail("Unterminated metadata", start);
			if (this.is("[")) depth++;
			else if (this.is("]")) depth--;
			this.next();
		}
		return { start, end: this.prevEnd };
	}

	parseClass(attrs: A.Attributes, start: number): A.ClassDecl {
		const kw = this.next();
		const name = this.name();
		const ext: A.TypeRef[] = [];
		const impl: A.TypeRef[] = [];
		if (this.eat("extends")) {
			do ext.push(this.parseType()); while (this.eat(","));
		}
		if (this.eat("implements")) {
			do impl.push(this.parseType()); while (this.eat(","));
		}
		const bodyStart = this.expect("{").start;
		const members = this.parseDefinitionsUntilBrace(bodyStart);
		for (const m of members) if (m.kind === "Class") this.fail("Classes can't be nested", m.start);
		const close = this.expect("}");
		return {
			kind: "Class", interface: kw.value === "interface", keyword: { start: kw.start, end: kw.end },
			name, extends: ext, implements: impl, members, bodyStart, bodyEnd: close.start,
			...attrs, start, end: close.end,
		};
	}

	parseImport(): A.Import {
		const start = this.next().start;
		let name = this.name().name;
		while (this.eat(".")) {
			if (this.eat("*")) {
				name += ".*";
				break;
			}
			name += "." + this.name().name;
		}
		this.semicolon();
		return { kind: "Import", name, start, end: this.prevEnd };
	}

	parseUseNamespace(): A.UseNamespace {
		const start = this.next().start;
		this.next();
		const name = this.dottedName();
		this.semicolon();
		return { kind: "UseNamespace", name, start, end: this.prevEnd };
	}

	parseFunction(isDefinition: boolean): A.FunctionNode {
		const kw = this.next();
		let accessor: "get" | "set" | null = null;
		if ((this.is("get") || this.is("set")) && this.peek().type === "name") accessor = this.next().value as "get" | "set";
		let name: A.Name | null = null;
		if (this.tok.type === "name") name = this.name();
		else if (isDefinition) this.fail(`Expected a function name but found ${this.describe()}`);
		this.expect("(");
		const params: A.Param[] = [];
		while (!this.is(")")) {
			const start = this.tok.start;
			const rest = this.eat("...");
			const pname = this.name();
			const type = this.eat(":") ? this.parseType() : null;
			const init = this.eat("=") ? this.parseAssign(false) : null;
			params.push({ name: pname, rest, type, init, start, end: this.prevEnd });
			if (!this.eat(",")) break;
		}
		const paramsEnd = this.expect(")").start;
		const returnType = this.eat(":") ? this.parseType() : null;
		let body: A.Block | null = null;
		if (this.is("{")) body = this.parseBlock();
		else this.semicolon();
		return {
			keyword: { start: kw.start, end: kw.end }, accessor, name, params, paramsEnd, returnType, body,
			start: kw.start, end: this.prevEnd,
		};
	}

	parseType(): A.TypeRef {
		const start = this.tok.start;
		if (this.eat("*")) return { name: "*", args: [], start, end: this.prevEnd };
		let name = this.name().name;
		while (true) {
			if (this.is(".") && this.peek().type === "name") {
				this.next();
				name += "." + this.next().value;
			}
			else if (this.is("::") && this.peek().type === "name") {
				this.next();
				name += "::" + this.next().value;
			}
			else break;
		}
		const args: A.TypeRef[] = [];
		if (this.eat(".<")) {
			do args.push(this.parseType()); while (this.eat(","));
			this.closeAngle();
		}
		return { name, args, start, end: this.prevEnd };
	}

	// ---- Statements ----

	parseBlock(): A.Block {
		const start = this.expect("{").start;
		const body: A.Stmt[] = [];
		while (!this.is("}")) {
			if (this.tok.type === "eof") this.fail("Missing \"}\"", start);
			body.push(this.parseStatement());
		}
		return { kind: "Block", body, start, end: this.next().end };
	}

	parseVar(noIn: boolean): A.VarStmt {
		const kw = this.next();
		const decls: A.Declarator[] = [];
		do {
			const name = this.name();
			const type = this.eat(":") ? this.parseType() : null;
			const init = this.eat("=") ? this.parseAssign(noIn) : null;
			decls.push({ name, type, init, start: name.start, end: this.prevEnd });
		} while (this.eat(","));
		return { kind: "Var", keyword: { name: kw.value, start: kw.start, end: kw.end }, decls, start: kw.start, end: this.prevEnd };
	}

	parseStatement(): A.Stmt {
		const t = this.tok;
		const start = t.start;
		if (this.is("{")) return this.parseBlock();
		if (this.is(";")) {
			this.next();
			return { kind: "Empty", start, end: t.end };
		}
		if (t.type === "name") {
			switch (t.value) {
				case "var":
				case "const": {
					const v = this.parseVar(false);
					this.semicolon();
					return v;
				}
				case "function":
					if (this.peek().type === "name") {
						const fn = this.parseFunction(true);
						return { kind: "FunctionDecl", fn, start, end: fn.end };
					}
					break;
				case "if": {
					this.next();
					this.expect("(");
					const test = this.parseExpression();
					this.expect(")");
					const then = this.parseStatement();
					const els = this.eat("else") ? this.parseStatement() : null;
					return { kind: "If", test, then, else: els, start, end: this.prevEnd };
				}
				case "while": {
					this.next();
					this.expect("(");
					const test = this.parseExpression();
					this.expect(")");
					const body = this.parseStatement();
					return { kind: "While", test, body, start, end: this.prevEnd };
				}
				case "do": {
					this.next();
					const body = this.parseStatement();
					this.expect("while");
					this.expect("(");
					const test = this.parseExpression();
					this.expect(")");
					this.eat(";");
					return { kind: "DoWhile", body, test, start, end: this.prevEnd };
				}
				case "for":
					return this.parseFor();
				case "return": {
					this.next();
					const arg = this.startsExpressionOnSameLine() ? this.parseExpression() : null;
					this.semicolon();
					return { kind: "Return", arg, start, end: this.prevEnd };
				}
				case "break":
				case "continue": {
					this.next();
					const label = this.tok.type === "name" && !this.tok.nlBefore ? this.next().value : null;
					this.semicolon();
					return { kind: t.value === "break" ? "Break" : "Continue", label, start, end: this.prevEnd };
				}
				case "throw": {
					this.next();
					const arg = this.parseExpression();
					this.semicolon();
					return { kind: "Throw", arg, start, end: this.prevEnd };
				}
				case "try":
					return this.parseTry();
				case "switch":
					return this.parseSwitch();
				case "import":
					return this.parseImport();
				case "use":
					if (this.is("namespace", this.peek())) return this.parseUseNamespace();
					break;
			}
			if (this.isConfigBlockStart()) {
				const ns = this.next().value;
				this.next();
				const name = this.next().value;
				const body = this.parseBlock();
				return { kind: "ConfigBlock", ns, name, body, start, end: body.end };
			}
			if (this.is(":", this.peek()) && !RESERVED.has(t.value)) {
				this.next();
				this.next();
				const body = this.parseStatement();
				return { kind: "Labeled", label: t.value, body, start, end: body.end };
			}
		}
		const expr = this.parseExpression();
		this.semicolon();
		return { kind: "ExprStmt", expr, start, end: this.prevEnd };
	}

	startsExpressionOnSameLine(): boolean {
		const t = this.tok;
		return t.type !== "eof" && !t.nlBefore && !this.is(";") && !this.is("}");
	}

	parseFor(): A.Stmt {
		const forTok = this.next();
		const start = forTok.start;
		const eachTok = this.is("each") ? this.next() : null;
		const keyword = { start, end: (eachTok ?? forTok).end };
		const headStart = this.expect("(").start;
		let init: A.VarStmt | A.Expr | null = null;
		if (this.is("var") || this.is("const")) init = this.parseVar(true);
		else if (!this.is(";")) init = this.parseExpression(true);
		if (init && this.eat("in")) {
			const right = this.parseExpression();
			const headEnd = this.expect(")").end;
			const body = this.parseStatement();
			return {
				kind: "ForIn", each: eachTok !== null, keyword, head: { start: headStart, end: headEnd },
				left: init, right, body, start, end: this.prevEnd,
			};
		}
		if (eachTok) this.fail("Expected \"in\" in a for each loop");
		this.expect(";");
		const test = this.is(";") ? null : this.parseExpression();
		this.expect(";");
		const update = this.is(")") ? null : this.parseExpression();
		this.expect(")");
		const body = this.parseStatement();
		return { kind: "For", init, test, update, body, start, end: this.prevEnd };
	}

	parseTry(): A.Try {
		const start = this.next().start;
		const block = this.parseBlock();
		const handlers: A.Catch[] = [];
		while (this.is("catch")) {
			const cstart = this.next().start;
			this.expect("(");
			const param = this.name();
			const type = this.eat(":") ? this.parseType() : null;
			this.expect(")");
			const body = this.parseBlock();
			handlers.push({ param, type, body, start: cstart, end: body.end });
		}
		const finalizer = this.eat("finally") ? this.parseBlock() : null;
		if (!handlers.length && !finalizer) this.fail("Expected \"catch\" or \"finally\"");
		return { kind: "Try", block, handlers, finalizer, start, end: this.prevEnd };
	}

	parseSwitch(): A.Switch {
		const start = this.next().start;
		this.expect("(");
		const disc = this.parseExpression();
		this.expect(")");
		const open = this.expect("{").start;
		const cases: A.SwitchCase[] = [];
		while (!this.eat("}")) {
			if (this.tok.type === "eof") this.fail("Missing \"}\"", open);
			const cstart = this.tok.start;
			let test: A.Expr | null = null;
			if (this.eat("case")) test = this.parseExpression();
			else this.expect("default");
			this.expect(":");
			const body: A.Stmt[] = [];
			while (!this.is("case") && !this.is("default") && !this.is("}")) {
				if (this.peek(0).type === "eof") this.fail("Missing \"}\"", open);
				body.push(this.parseStatement());
			}
			cases.push({ test, body, start: cstart, end: this.prevEnd });
		}
		return { kind: "Switch", disc, cases, start, end: this.prevEnd };
	}

	// ---- Expressions ----

	parseExpression(noIn = false): A.Expr {
		const first = this.parseAssign(noIn);
		if (!this.is(",")) return first;
		const exprs = [first];
		while (this.eat(",")) exprs.push(this.parseAssign(noIn));
		return { kind: "Seq", exprs, start: first.start, end: this.prevEnd };
	}

	parseAssign(noIn: boolean): A.Expr {
		const left = this.parseConditional(noIn);
		const t = this.tok;
		if (t.type === "punct" && ASSIGN_OPS.has(t.value)) {
			this.next();
			const right = this.parseAssign(noIn);
			return { kind: "Assign", op: t.value, left, right, start: left.start, end: right.end };
		}
		return left;
	}

	parseConditional(noIn: boolean): A.Expr {
		const test = this.parseBinary(0, noIn);
		if (!this.eat("?")) return test;
		const then = this.parseAssign(false);
		this.expect(":");
		const els = this.parseAssign(noIn);
		return { kind: "Cond", test, then, else: els, start: test.start, end: els.end };
	}

	parseBinary(minPrec: number, noIn: boolean): A.Expr {
		let left = this.parseUnary();
		while (true) {
			const t = this.tok;
			if (t.type !== "punct" && t.type !== "name") break;
			const prec = BINARY_PRECEDENCE.get(t.value);
			if (prec === undefined || prec <= minPrec || (noIn && t.value === "in")) break;
			this.next();
			const right = this.parseBinary(prec, noIn);
			left = { kind: "Binary", op: t.value, left, right, start: left.start, end: right.end };
		}
		return left;
	}

	parseUnary(): A.Expr {
		const t = this.tok;
		const isPrefixOp = t.type === "punct" ? ["!", "~", "+", "-"].includes(t.value) : t.type === "name" && ["typeof", "void", "delete"].includes(t.value);
		if (isPrefixOp) {
			this.next();
			const arg = this.parseUnary();
			return { kind: "Unary", op: t.value, arg, start: t.start, end: arg.end };
		}
		if (this.is("++") || this.is("--")) {
			this.next();
			const arg = this.parseUnary();
			return { kind: "Update", op: t.value as "++" | "--", prefix: true, arg, start: t.start, end: arg.end };
		}
		const expr = this.parseCallTail(this.is("new") ? this.parseNew() : this.parsePrimary(), true);
		const after = this.tok;
		if ((this.is("++") || this.is("--")) && !after.nlBefore) {
			this.next();
			return { kind: "Update", op: after.value as "++" | "--", prefix: false, arg: expr, start: expr.start, end: after.end };
		}
		return expr;
	}

	/** Member access, indexing, E4X forms, type arguments and (when allowed) calls. */
	parseCallTail(expr: A.Expr, allowCall: boolean): A.Expr {
		const start = expr.start;
		while (true) {
			if (this.eat(".")) {
				if (this.eat("@")) {
					if (this.eat("[")) {
						const index = this.parseExpression();
						this.expect("]");
						expr = { kind: "Index", object: expr, index, attribute: true, start, end: this.prevEnd };
					}
					else expr = { kind: "Member", object: expr, op: ".@", property: this.propertyName(), start, end: this.prevEnd };
				}
				else if (this.eat("(")) {
					const filter = this.parseExpression();
					this.expect(")");
					expr = { kind: "Filter", object: expr, expr: filter, start, end: this.prevEnd };
				}
				else expr = { kind: "Member", object: expr, op: ".", property: this.propertyName(), start, end: this.prevEnd };
			}
			else if (this.eat("..")) {
				const op = this.eat("@") ? "..@" : "..";
				expr = { kind: "Member", object: expr, op, property: this.propertyName(), start, end: this.prevEnd };
			}
			else if (this.eat(".<")) {
				const args: A.TypeRef[] = [];
				do args.push(this.parseType()); while (this.eat(","));
				this.closeAngle();
				expr = { kind: "TypeArgs", object: expr, args, start, end: this.prevEnd };
			}
			else if (this.eat("[")) {
				const index = this.parseExpression();
				this.expect("]");
				expr = { kind: "Index", object: expr, index, attribute: false, start, end: this.prevEnd };
			}
			else if (this.is("::") && expr.kind === "Ident") {
				this.next();
				const name = this.name();
				expr = { kind: "QName", ns: expr.name, name: name.name, start, end: name.end };
			}
			else if (allowCall && this.is("(")) {
				const args = this.parseArgs();
				expr = { kind: "Call", callee: expr, args, start, end: this.prevEnd };
			}
			else return expr;
		}
	}

	/** A property name after `.`: any word, including reserved ones, or `*`. */
	propertyName(): A.Name {
		const t = this.tok;
		if (t.type === "name" || this.is("*")) {
			this.next();
			return { name: t.value, start: t.start, end: t.end };
		}
		this.fail(`Expected a property name but found ${this.describe()}`);
	}

	parseArgs(): A.Expr[] {
		this.expect("(");
		const args: A.Expr[] = [];
		while (!this.is(")")) {
			args.push(this.parseAssign(false));
			if (!this.eat(",")) break;
		}
		this.expect(")");
		return args;
	}

	parseNew(): A.Expr {
		const start = this.next().start;
		if (this.eat("<")) {
			const type = this.parseType();
			this.closeAngle();
			this.expect("[");
			const elements: A.Expr[] = [];
			while (!this.is("]")) {
				elements.push(this.parseAssign(false));
				if (!this.eat(",")) break;
			}
			this.expect("]");
			return { kind: "VectorLit", type, elements, start, end: this.prevEnd };
		}
		const callee = this.parseCallTail(this.is("new") ? this.parseNew() : this.parsePrimary(), false);
		const args = this.is("(") ? this.parseArgs() : null;
		return { kind: "New", callee, args, start, end: this.prevEnd };
	}

	parsePrimary(): A.Expr {
		const t = this.tok;
		const start = t.start;
		if (t.type === "num" || t.type === "str" || t.type === "regex") {
			this.next();
			return { kind: "Literal", type: t.type, raw: t.value, start, end: t.end };
		}
		if (t.type === "name") {
			switch (t.value) {
				case "this":
					this.next();
					return { kind: "This", start, end: t.end };
				case "super":
					this.next();
					return { kind: "Super", start, end: t.end };
				case "true":
				case "false":
					this.next();
					return { kind: "Literal", type: "bool", raw: t.value, start, end: t.end };
				case "null":
					this.next();
					return { kind: "Literal", type: "null", raw: t.value, start, end: t.end };
				case "function": {
					const fn = this.parseFunction(false);
					return { kind: "Function", fn, start, end: fn.end };
				}
			}
			if (RESERVED.has(t.value)) this.fail(`Unexpected ${this.describe()}`);
			this.next();
			return { kind: "Ident", name: t.value, start, end: t.end };
		}
		if (this.eat("(")) {
			const expr = this.parseExpression();
			this.expect(")");
			return { kind: "Paren", expr, start, end: this.prevEnd };
		}
		if (this.eat("[")) {
			const elements: (A.Expr | null)[] = [];
			while (!this.is("]")) {
				if (this.is(",")) {
					this.next();
					elements.push(null);
					continue;
				}
				elements.push(this.parseAssign(false));
				if (!this.eat(",")) break;
			}
			this.expect("]");
			return { kind: "Array", elements, start, end: this.prevEnd };
		}
		if (this.eat("{")) {
			const props: { key: A.Name; value: A.Expr }[] = [];
			while (!this.is("}")) {
				const k = this.tok;
				if (k.type !== "name" && k.type !== "str" && k.type !== "num") this.fail(`Expected a property name but found ${this.describe()}`);
				this.next();
				this.expect(":");
				props.push({ key: { name: k.value, start: k.start, end: k.end }, value: this.parseAssign(false) });
				if (!this.eat(",")) break;
			}
			this.expect("}");
			return { kind: "Object", props, start, end: this.prevEnd };
		}
		if (this.eat("@")) {
			const name = this.is("[") ? null : this.propertyName();
			if (!name) {
				this.next();
				this.parseExpression();
				this.expect("]");
				return { kind: "Attr", name: "[]", start, end: this.prevEnd };
			}
			return { kind: "Attr", name: name.name, start, end: name.end };
		}
		this.fail(`Unexpected ${this.describe()}`);
	}
}
