/**
 * AS3's E4X classes, XML and XMLList, for what upstream does with them: parse
 * res/model.xml, res/icons.xml and the xxc story files, and read them. The
 * converter rewrites E4X syntax into these methods: `x.@a` becomes
 * `x.attribute("a")`, `x..a` `x.descendants("a")`, `x.*` `x.children()`,
 * `x[k]` `x.get(k)`, `XML(s)` `XML.from(s)`, and `x == y` `x.equals(y)`.
 * On a value typed XML or XMLList, `x.a` becomes `x.child("a")`.
 *
 * As in AS3, `toString()` gives the text of a node with simple content, so
 * an attribute reads as its value when concatenated, passed to `parseInt`
 * or `int()`, or used as an object key.
 *
 * shortcut: namespaces are ignored. Names match by local name, and name() returns that string where AS3
 * returns a QName. Upstream's one namespace is the story files' default one, and it never looks elements
 * up by name there. Upgrade if converted code matches a namespaced name.
 */

type Kind = "element" | "text" | "attribute" | "comment" | "processing-instruction";

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'" };

/** Character and predefined entity references. */
function decode(s: string): string {
	if (!s.includes("&")) return s;
	return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (ref, e: string) => {
		if (e[0] !== "#") return ENTITIES[e] ?? ref;
		return String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
	});
}

export function escape(s: string, attribute: boolean): string {
	s = s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
	return attribute ? s.replaceAll("\"", "&quot;") : s.replaceAll(">", "&gt;");
}

/** `x[k]` reads the k-th item when k is an array index, and children named k otherwise. */
function isIndex(key: unknown): boolean {
	return typeof key === "number" ? Number.isInteger(key) && key >= 0 : typeof key === "string" && /^(0|[1-9]\d*)$/.test(key);
}

/** The XML whitespace characters, which AS3 trims from text when XML.ignoreWhitespace is set. */
const EDGE_WHITESPACE = /^[ \t\r\n]+|[ \t\r\n]+$/g;

function malformed(): never {
	throw new TypeError("Error #1090: XML parser failure: element is malformed.");
}

/** One node: an element, text, attribute, comment or processing instruction. */
export class XML {
	/** AS3's parser settings. IncludeStmt turns ignoreWhitespace off before it parses a story file, and never back on. */
	static ignoreWhitespace = true;
	static ignoreComments = true;
	static ignoreProcessingInstructions = true;

	private kind: Kind = "text";
	private local = "";
	private value = "";
	private attrs: XML[] = [];
	private kids: XML[] = [];
	private up: XML | null = null;

	/** `new XML(value)`: a copy of an XML, or the XML a string holds. With no value, an empty text node. */
	constructor(value?: unknown) {
		if (value === undefined) return;
		const copy = XML.from(value).copy();
		this.kind = copy.kind;
		this.local = copy.local;
		this.value = copy.value;
		this.attrs = copy.attrs;
		this.kids = copy.kids;
		for (const n of [...this.attrs, ...this.kids]) n.up = this;
	}

	/** AS3's `XML(value)`: the value itself if it is XML, the item of a one-item XMLList, or the XML a string holds. */
	static from(value: unknown): XML {
		if (value instanceof XML) return value;
		if (value instanceof XMLList && value.length() === 1) return value.get(0) as XML;
		if (value === null || value === undefined || value instanceof XMLList) throw new TypeError(`Error #1088: ${value} can't be converted to XML.`);
		const nodes = XML.parse(String(value));
		if (nodes.length > 1) throw new TypeError("Error #1088: The markup in the document following the root element must be well-formed.");
		const node = nodes[0] ?? new XML();
		node.up = null;
		return node;
	}

	private static node(kind: Kind, local: string, value = ""): XML {
		const n = new XML();
		n.kind = kind;
		n.local = local;
		n.value = value;
		return n;
	}

	private add(child: XML): void {
		child.up = this;
		this.kids.push(child);
	}

	private addText(raw: string): void {
		if (XML.ignoreWhitespace) raw = raw.replace(EDGE_WHITESPACE, "");
		if (raw) this.add(XML.node("text", "", decode(raw)));
	}

	/** The nodes `src` holds at its top level. */
	private static parse(src: string): XML[] {
		const root = XML.node("element", "");
		const openNames: string[] = [];
		let open = root;
		let i = 0;
		const find = (s: string, from: number): number => {
			const at = src.indexOf(s, from);
			return at < 0 ? malformed() : at;
		};
		while (i < src.length) {
			const lt = src.indexOf("<", i);
			const text = src.slice(i, lt < 0 ? src.length : lt);
			// Whitespace around the root element, such as the line break after <?xml ...?>, is never a node.
			if (open !== root || /\S/.test(text)) open.addText(text);
			if (lt < 0) break;
			if (src.startsWith("<!--", lt)) {
				i = find("-->", lt + 4) + 3;
				if (!XML.ignoreComments) open.add(XML.node("comment", "", src.slice(lt + 4, i - 3)));
			}
			else if (src.startsWith("<![CDATA[", lt)) {
				i = find("]]>", lt + 9) + 3;
				open.add(XML.node("text", "", src.slice(lt + 9, i - 3)));
			}
			else if (src.startsWith("<?", lt)) {
				i = find("?>", lt + 2) + 2;
				const [, target, body] = /^<\?(\S+)\s*([\s\S]*)\?>$/.exec(src.slice(lt, i)) ?? malformed();
				// The <?xml ...?> declaration is not a node.
				if (target.toLowerCase() !== "xml" && !XML.ignoreProcessingInstructions) open.add(XML.node("processing-instruction", target, body));
			}
			else if (src.startsWith("<!", lt)) {
				// <!DOCTYPE ...>, and the declarations in its [ ] if it has them, as res/model.xml does.
				const end = find(">", lt);
				const bracket = src.indexOf("[", lt);
				i = (bracket >= 0 && bracket < end ? find(">", find("]", bracket)) : end) + 1;
			}
			else if (src[lt + 1] === "/") {
				const end = find(">", lt);
				const name = src.slice(lt + 2, end).trim();
				if (open === root || name !== openNames.pop()) throw new TypeError(`Error #1085: The element type "${name}" must be terminated by the matching end-tag "</${name}>".`);
				open = open.up!;
				i = end + 1;
			}
			else {
				const tag = /<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
				tag.lastIndex = lt;
				const [, name, attributes, empty] = tag.exec(src) ?? malformed();
				const element = XML.node("element", name.slice(name.indexOf(":") + 1));
				for (const [, attr, dq, sq] of attributes.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
					// In E4X a namespace declaration is not an attribute.
					if (attr === "xmlns" || attr.startsWith("xmlns:")) continue;
					const node = XML.node("attribute", attr.slice(attr.indexOf(":") + 1), decode(dq ?? sq));
					node.up = element;
					element.attrs.push(node);
				}
				open.add(element);
				i = tag.lastIndex;
				if (!empty) {
					openNames.push(name);
					open = element;
				}
			}
		}
		const unclosed = openNames.pop();
		if (unclosed) throw new TypeError(`Error #1085: The element type "${unclosed}" must be terminated by the matching end-tag "</${unclosed}>".`);
		return root.kids;
	}

	/** Whether this node is selected by the name `x.name`, `x.@name` or `x..name` uses. "*" selects every node. */
	private named(name: unknown): boolean {
		return name === "*" || ((this.kind === "element" || this.kind === "attribute") && this.local === String(name));
	}

	/** AS3 `x[key]`: the node itself for 0, attributes for "@name", and children named key otherwise. */
	get(key: unknown): XML | XMLList | undefined {
		if (isIndex(key)) return Number(key) === 0 ? this : undefined;
		return String(key).startsWith("@") ? this.attribute(String(key).slice(1)) : this.child(key);
	}

	attribute(name: unknown): XMLList {
		return new XMLList(this.attrs.filter((a) => a.named(name)));
	}

	attributes(): XMLList {
		return new XMLList(this.attrs);
	}

	/** The children named `name`, or the child at that position when it is a number. */
	child(name: unknown): XMLList {
		if (isIndex(name)) return new XMLList(this.kids.slice(Number(name), Number(name) + 1));
		return new XMLList(this.kids.filter((k) => k.named(name)));
	}

	children(): XMLList {
		return new XMLList(this.kids);
	}

	elements(name: unknown = "*"): XMLList {
		return new XMLList(this.kids.filter((k) => k.kind === "element" && k.named(name)));
	}

	/** Every node below this one named `name`, in document order. */
	descendants(name: unknown = "*"): XMLList {
		const found: XML[] = [];
		const visit = (n: XML): void => {
			for (const k of n.kids) {
				if (k.named(name)) found.push(k);
				visit(k);
			}
		};
		visit(this);
		return new XMLList(found);
	}

	text(): XMLList {
		return new XMLList(this.kids.filter((k) => k.kind === "text"));
	}

	localName(): string | null {
		return this.kind === "text" || this.kind === "comment" ? null : this.local;
	}

	name(): string | null {
		return this.localName();
	}

	nodeKind(): string {
		return this.kind;
	}

	parent(): XML | undefined {
		return this.up ?? undefined;
	}

	length(): number {
		return 1;
	}

	/** A deep copy, with no parent. */
	copy(): XML {
		const c = XML.node(this.kind, this.local, this.value);
		for (const a of this.attrs) {
			const ac = a.copy();
			ac.up = c;
			c.attrs.push(ac);
		}
		for (const k of this.kids) c.add(k.copy());
		return c;
	}

	hasSimpleContent(): boolean {
		return this.kind !== "comment" && this.kind !== "processing-instruction" && !this.kids.some((k) => k.kind === "element");
	}

	contains(value: unknown): boolean {
		return this.equals(value);
	}

	/**
	 * AS3's `==` with XML: text and simple content compare as strings, and
	 * elements compare by name, attributes and children, not by identity.
	 */
	equals(value: unknown): boolean {
		if (value instanceof XMLList) return value.equals(this);
		if (!(value instanceof XML)) return this.hasSimpleContent() && this.toString() == value;
		const isLeaf = (n: XML): boolean => n.kind === "text" || n.kind === "attribute";
		if ((isLeaf(this) && value.hasSimpleContent()) || (isLeaf(value) && this.hasSimpleContent())) return this.toString() === value.toString();
		return this.kind === value.kind && this.local === value.local && this.value === value.value
			&& this.attrs.length === value.attrs.length && this.attrs.every((a) => value.attrs.some((b) => a.equals(b)))
			&& this.kids.length === value.kids.length && this.kids.every((k, i) => k.equals(value.kids[i]));
	}

	/** The text of an attribute, a text node or an element with simple content. Other elements give their markup. */
	toString(): string {
		if (this.kind === "text" || this.kind === "attribute") return this.value;
		if (this.kind === "element" && this.hasSimpleContent()) return this.kids.map((k) => (k.kind === "text" ? k.value : "")).join("");
		return this.toXMLString();
	}

	/** shortcut: no indenting, where AS3's XML.prettyPrinting indents by default; upstream prints markup only in error messages. Indent if game code shows or saves XML text. */
	toXMLString(): string {
		switch (this.kind) {
			case "text":
				return escape(this.value, false);
			case "attribute":
				return escape(this.value, true);
			case "comment":
				return `<!--${this.value}-->`;
			case "processing-instruction":
				return `<?${this.local} ${this.value}?>`;
		}
		const attrs = this.attrs.map((a) => ` ${a.local}="${escape(a.value, true)}"`).join("");
		if (!this.kids.length) return `<${this.local}${attrs}/>`;
		return `<${this.local}${attrs}>${this.kids.map((k) => k.toXMLString()).join("")}</${this.local}>`;
	}
}

/**
 * An ordered list of XML nodes, which E4X expressions return.
 * shortcut: converted code gets lists only from XML's methods. AS3's `new XMLList(string)` would parse
 * the string, but upstream never calls it. Parse it if converted code does.
 */
export class XMLList implements Iterable<XML> {
	private readonly items: readonly XML[];

	constructor(items: readonly XML[] = []) {
		this.items = items;
	}

	private flatMap(f: (x: XML) => XMLList): XMLList {
		return new XMLList(this.items.flatMap((x) => [...f(x)]));
	}

	/** AS3 `list[key]`: the item at an index, and otherwise the items' children or attributes named key. */
	get(key: unknown): XML | XMLList | undefined {
		if (isIndex(key)) return this.items[Number(key)];
		return this.flatMap((x) => x.get(key) as XMLList);
	}

	attribute(name: unknown): XMLList {
		return this.flatMap((x) => x.attribute(name));
	}

	attributes(): XMLList {
		return this.flatMap((x) => x.attributes());
	}

	child(name: unknown): XMLList {
		return this.flatMap((x) => x.child(name));
	}

	children(): XMLList {
		return this.flatMap((x) => x.children());
	}

	elements(name: unknown = "*"): XMLList {
		return this.flatMap((x) => x.elements(name));
	}

	descendants(name: unknown = "*"): XMLList {
		return this.flatMap((x) => x.descendants(name));
	}

	text(): XMLList {
		return this.flatMap((x) => x.text());
	}

	length(): number {
		return this.items.length;
	}

	/** The parent all items share, if they share one. */
	parent(): XML | undefined {
		const p = this.items[0]?.parent();
		return this.items.every((x) => x.parent() === p) ? p : undefined;
	}

	hasSimpleContent(): boolean {
		return this.items.length === 1 ? this.items[0].hasSimpleContent() : !this.items.some((x) => x.nodeKind() === "element");
	}

	contains(value: unknown): boolean {
		return this.items.some((x) => x.equals(value));
	}

	/** AS3's `==` with an XMLList: an empty list equals undefined, and a one-item list compares as its item. */
	equals(value: unknown): boolean {
		if (value === undefined || value === null) return this.items.length === 0;
		if (value instanceof XMLList) return value.items.length === this.items.length && this.items.every((x, i) => x.equals(value.items[i]));
		return this.items.length === 1 && this.items[0].equals(value);
	}

	toString(): string {
		if (!this.hasSimpleContent()) return this.toXMLString();
		return this.items.filter((x) => x.nodeKind() !== "comment" && x.nodeKind() !== "processing-instruction").join("");
	}

	toXMLString(): string {
		return this.items.map((x) => x.toXMLString()).join("\n");
	}

	[Symbol.iterator](): Iterator<XML> {
		return this.items[Symbol.iterator]();
	}
}
