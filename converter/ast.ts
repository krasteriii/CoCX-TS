/**
 * AS3 syntax tree. Every node keeps its source span (`start` inclusive, `end`
 * exclusive) because the emitter never re-prints code: it edits the original
 * text at these positions, which keeps comments, strings and layout intact.
 */

export interface Span {
	start: number;
	end: number;
}

/** A word in the source with its position, such as a declared name or a modifier. */
export interface Name extends Span {
	name: string;
}

/** `int`, `*`, `void`, `classes.Player`, `Vector.<int>` or `view::BoundClip`. */
export interface TypeRef extends Span {
	name: string;
	args: TypeRef[];
}

// ---- Expressions ----

export type Expr =
	| Ident | QName | This | Super | Literal | ArrayLit | ObjectLit | FunctionExpr
	| Unary | Update | Binary | Assign | Cond | Seq | Call | New | Member | Index
	| Filter | TypeArgs | VectorLit | Attr | Paren;

export interface Ident extends Span { kind: "Ident"; name: string }
/** `ns::name`, as in `CONFIG::debug`. */
export interface QName extends Span { kind: "QName"; ns: string; name: string }
export interface This extends Span { kind: "This" }
export interface Super extends Span { kind: "Super" }
export interface Literal extends Span { kind: "Literal"; type: "num" | "str" | "regex" | "bool" | "null"; raw: string }
export interface ArrayLit extends Span { kind: "Array"; elements: (Expr | null)[] }
export interface ObjectLit extends Span { kind: "Object"; props: { key: Name; value: Expr }[] }
export interface FunctionExpr extends Span { kind: "Function"; fn: FunctionNode }
/** Prefix operators: `! ~ + - typeof void delete`. */
export interface Unary extends Span { kind: "Unary"; op: string; arg: Expr }
export interface Update extends Span { kind: "Update"; op: "++" | "--"; prefix: boolean; arg: Expr }
/** Includes `&& ||` and the AS3 relational words `is as in instanceof`. */
export interface Binary extends Span { kind: "Binary"; op: string; left: Expr; right: Expr }
export interface Assign extends Span { kind: "Assign"; op: string; left: Expr; right: Expr }
export interface Cond extends Span { kind: "Cond"; test: Expr; then: Expr; else: Expr }
export interface Seq extends Span { kind: "Seq"; exprs: Expr[] }
export interface Call extends Span { kind: "Call"; callee: Expr; args: Expr[] }
/** `args` is null for `new Foo` without parentheses. */
export interface New extends Span { kind: "New"; callee: Expr; args: Expr[] | null }
/** `a.b`, and the E4X forms `a..b`, `a.@b`, `a..@b`, `a.*`. */
export interface Member extends Span { kind: "Member"; object: Expr; op: "." | ".." | ".@" | "..@"; property: Name }
/** `a[b]`, or the E4X attribute form `a.@[b]`. */
export interface Index extends Span { kind: "Index"; object: Expr; index: Expr; attribute: boolean }
/** E4X filter `a.(expr)`. */
export interface Filter extends Span { kind: "Filter"; object: Expr; expr: Expr }
/** `Vector.<int>` used as a value, as in `new Vector.<int>()`. */
export interface TypeArgs extends Span { kind: "TypeArgs"; object: Expr; args: TypeRef[] }
/** `new <int>[1, 2, 3]`. */
export interface VectorLit extends Span { kind: "VectorLit"; type: TypeRef; elements: Expr[] }
/** E4X attribute `@name` on its own, as in `xml.(@id == 3)`. */
export interface Attr extends Span { kind: "Attr"; name: string }
export interface Paren extends Span { kind: "Paren"; expr: Expr }

// ---- Functions and declarations ----

export interface Param extends Span {
	name: Name;
	rest: boolean;
	type: TypeRef | null;
	init: Expr | null;
}

export interface FunctionNode extends Span {
	/** The `function` keyword. */
	keyword: Span;
	accessor: "get" | "set" | null;
	name: Name | null;
	params: Param[];
	/** Position of the `)` that closes the parameter list. */
	paramsEnd: number;
	returnType: TypeRef | null;
	/** Null for interface methods. */
	body: Block | null;
}

export interface Declarator extends Span {
	name: Name;
	type: TypeRef | null;
	init: Expr | null;
}

// ---- Statements ----

export type Stmt =
	| Block | VarStmt | FunctionDecl | ExprStmt | If | For | ForIn | While | DoWhile
	| Return | Break | Continue | Throw | Try | Switch | Labeled | Empty | ConfigBlock
	| Import | UseNamespace;

export interface Block extends Span { kind: "Block"; body: Stmt[] }
export interface VarStmt extends Span { kind: "Var"; keyword: Name; decls: Declarator[] }
export interface FunctionDecl extends Span { kind: "FunctionDecl"; fn: FunctionNode }
export interface ExprStmt extends Span { kind: "ExprStmt"; expr: Expr }
export interface If extends Span { kind: "If"; test: Expr; then: Stmt; else: Stmt | null }
export interface For extends Span { kind: "For"; init: VarStmt | Expr | null; test: Expr | null; update: Expr | null; body: Stmt }
/** `for (x in o)` and `for each (x in o)`. `head` spans the parentheses. */
export interface ForIn extends Span { kind: "ForIn"; each: boolean; keyword: Span; head: Span; left: VarStmt | Expr; right: Expr; body: Stmt }
export interface While extends Span { kind: "While"; test: Expr; body: Stmt }
export interface DoWhile extends Span { kind: "DoWhile"; body: Stmt; test: Expr }
export interface Return extends Span { kind: "Return"; arg: Expr | null }
export interface Break extends Span { kind: "Break"; label: string | null }
export interface Continue extends Span { kind: "Continue"; label: string | null }
export interface Throw extends Span { kind: "Throw"; arg: Expr }
export interface Catch extends Span { param: Name; type: TypeRef | null; body: Block }
export interface Try extends Span { kind: "Try"; block: Block; handlers: Catch[]; finalizer: Block | null }
export interface SwitchCase extends Span { test: Expr | null; body: Stmt[] }
export interface Switch extends Span { kind: "Switch"; disc: Expr; cases: SwitchCase[] }
export interface Labeled extends Span { kind: "Labeled"; label: string; body: Stmt }
export interface Empty extends Span { kind: "Empty" }
/** Conditional compilation: `CONFIG::debug { ... }`. */
export interface ConfigBlock extends Span { kind: "ConfigBlock"; ns: string; name: string; body: Block }
/** `name` is dotted and may end in `.*`. */
export interface Import extends Span { kind: "Import"; name: string }
export interface UseNamespace extends Span { kind: "UseNamespace"; name: string }

// ---- Definitions (package and class level) ----

/** Modifiers, plus any `[Metadata]` and `CONFIG::x` condition written before a definition. */
export interface Attributes {
	modifiers: Name[];
	metadata: Span[];
	config: QName | null;
}

export interface ClassDecl extends Span, Attributes {
	kind: "Class";
	interface: boolean;
	/** The `class` or `interface` keyword. */
	keyword: Span;
	name: Name;
	/** One base class, or any number of base interfaces. */
	extends: TypeRef[];
	implements: TypeRef[];
	members: Definition[];
	/** Positions of the body's `{` and `}`. */
	bodyStart: number;
	bodyEnd: number;
}

export interface MethodDef extends Span, Attributes { kind: "Method"; fn: FunctionNode }
export interface FieldDef extends Span, Attributes { kind: "Field"; decl: VarStmt }
export interface NamespaceDef extends Span, Attributes { kind: "Namespace"; name: Name }
/** Statements written directly in a class body run once, when the class loads. */
export interface StaticInit extends Span { kind: "StaticInit"; stmt: Stmt }
/** `CONFIG::debug { ... }` wrapping definitions rather than statements. */
export interface ConfigMembers extends Span {
	kind: "ConfigMembers";
	ns: string;
	name: string;
	members: Definition[];
	/** Positions of the block's `{` and `}`. */
	bodyStart: number;
	bodyEnd: number;
}

/** Package-level, file-level and class-level items. */
export type Definition = ClassDecl | MethodDef | FieldDef | NamespaceDef | StaticInit | ConfigMembers | Import | UseNamespace;

export interface PackageDecl extends Span {
	kind: "Package";
	name: string;
	/** Positions of the package's `{` and `}`. */
	bodyStart: number;
	bodyEnd: number;
	body: Definition[];
}

export interface Program extends Span {
	items: (PackageDecl | Definition)[];
}
