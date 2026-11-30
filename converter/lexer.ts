/**
 * AS3 tokenizer. Comments and whitespace are skipped, not returned: the
 * emitter edits the original source text by position, so they survive
 * untouched without the parser ever seeing them.
 */

export type TokenType = "name" | "num" | "str" | "regex" | "punct" | "eof";

export interface Token {
	type: TokenType;
	/** The token's exact source text. */
	value: string;
	start: number;
	end: number;
	/** A line break sits between this token and the one before it (for semicolon insertion). */
	nlBefore: boolean;
}

export class AS3SyntaxError extends Error {
	readonly pos: number;
	constructor(message: string, src: string, pos: number) {
		const { line, col } = lineCol(src, pos);
		super(`${message} at ${line}:${col}`);
		this.pos = pos;
	}
}

export function lineCol(src: string, pos: number): { line: number; col: number } {
	let line = 1;
	let lineStart = 0;
	for (let i = 0; i < pos && i < src.length; i++) {
		if (src.charCodeAt(i) === 10) {
			line++;
			lineStart = i + 1;
		}
	}
	return { line, col: pos - lineStart + 1 };
}

// Longest first, so ">>>=" wins over ">>" and "..." over "..".
// ".<" only ever starts Vector type arguments; "..", ".@" and "@" are E4X.
const PUNCTUATORS = [
	">>>=", "...", "===", "!==", ">>>", "<<=", ">>=", "&&=", "||=",
	"::", "..", ".<", "==", "!=", "<=", ">=", "&&", "||", "++", "--",
	"+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<", ">>",
	"{", "}", "(", ")", "[", "]", ";", ",", "<", ">", "+", "-", "*", "/",
	"%", "&", "|", "^", "!", "~", "?", ":", "=", ".", "@",
];

/** After these words a "/" starts a regex literal, not a division. */
const KEYWORDS_BEFORE_EXPRESSION = new Set([
	"return", "typeof", "instanceof", "in", "new", "delete", "void", "throw",
	"case", "do", "else", "is", "as",
]);

const NUMBER = /0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;

function isLineBreak(c: number): boolean {
	return c === 10 || c === 13 || c === 0x2028 || c === 0x2029;
}

function isSpace(c: number): boolean {
	// c < 32 covers tab, vertical tab and form feed, plus the stray \u0001 that ends some upstream files.
	return c === 32 || c < 32 || c === 0xa0 || c === 0xfeff
		|| c === 0x1680 || (c >= 0x2000 && c <= 0x200a) || c === 0x202f || c === 0x205f || c === 0x3000;
}

function isIdentStart(c: number): boolean {
	return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || (c > 127 && !isSpace(c) && !isLineBreak(c));
}

function isIdentPart(c: number): boolean {
	return isIdentStart(c) || (c >= 48 && c <= 57);
}

export function tokenize(src: string): Token[] {
	const tokens: Token[] = [];
	const n = src.length;
	let i = 0;
	while (true) {
		let nlBefore = tokens.length === 0;
		// Skip whitespace and comments.
		while (i < n) {
			const c = src.charCodeAt(i);
			if (isLineBreak(c)) {
				nlBefore = true;
				i++;
			}
			else if (isSpace(c)) i++;
			else if (c === 47 && src.charCodeAt(i + 1) === 47) {
				while (i < n && !isLineBreak(src.charCodeAt(i))) i++;
			}
			else if (c === 47 && src.charCodeAt(i + 1) === 42) {
				const close = src.indexOf("*/", i + 2);
				if (close < 0) throw new AS3SyntaxError("Unterminated comment", src, i);
				for (let j = i + 2; j < close; j++) if (isLineBreak(src.charCodeAt(j))) nlBefore = true;
				i = close + 2;
			}
			else break;
		}
		const start = i;
		if (i >= n) {
			tokens.push({ type: "eof", value: "", start: n, end: n, nlBefore: true });
			return tokens;
		}
		const c = src.charCodeAt(i);
		let type: TokenType;
		if (isIdentStart(c)) {
			i++;
			while (i < n && isIdentPart(src.charCodeAt(i))) i++;
			type = "name";
		}
		else if ((c >= 48 && c <= 57) || (c === 46 && src.charCodeAt(i + 1) >= 48 && src.charCodeAt(i + 1) <= 57)) {
			NUMBER.lastIndex = i;
			const m = NUMBER.exec(src);
			i += m ? m[0].length : 1;
			type = "num";
		}
		else if (c === 34 || c === 39) {
			i++;
			while (i < n && src.charCodeAt(i) !== c) {
				if (src.charCodeAt(i) === 92) i++;
				else if (isLineBreak(src.charCodeAt(i))) throw new AS3SyntaxError("Unterminated string", src, start);
				i++;
			}
			if (i >= n) throw new AS3SyntaxError("Unterminated string", src, start);
			i++;
			type = "str";
		}
		else if (c === 47 && regexAllowed(tokens[tokens.length - 1])) {
			i = scanRegex(src, i);
			type = "regex";
		}
		else {
			const p = PUNCTUATORS.find((p) => src.startsWith(p, i));
			if (!p) throw new AS3SyntaxError(`Unexpected character ${JSON.stringify(src[i])}`, src, i);
			i += p.length;
			type = "punct";
		}
		tokens.push({ type, value: src.slice(start, i), start, end: i, nlBefore });
	}
}

function regexAllowed(prev: Token | undefined): boolean {
	if (!prev) return true;
	if (prev.type === "num" || prev.type === "str" || prev.type === "regex") return false;
	if (prev.type === "name") return KEYWORDS_BEFORE_EXPRESSION.has(prev.value);
	return prev.value !== ")" && prev.value !== "]" && prev.value !== "}";
}

function scanRegex(src: string, start: number): number {
	let i = start + 1;
	let inClass = false;
	while (i < src.length) {
		const c = src.charCodeAt(i);
		if (isLineBreak(c)) break;
		if (c === 92) i++;
		else if (c === 91) inClass = true;
		else if (c === 93) inClass = false;
		else if (c === 47 && !inClass) {
			i++;
			while (i < src.length && isIdentPart(src.charCodeAt(i))) i++;
			return i;
		}
		i++;
	}
	throw new AS3SyntaxError("Unterminated regular expression", src, start);
}
