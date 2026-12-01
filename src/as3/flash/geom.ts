/**
 * flash.geom's Point, Rectangle and Matrix, written from Flash's documentation. The display list uses Matrix for each
 * object's transform, and Rectangle for bounds.
 */

export class Point {
	x: number;
	y: number;

	constructor(x = 0, y = 0) {
		this.x = x;
		this.y = y;
	}

	get length(): number {
		return Math.hypot(this.x, this.y);
	}

	add(v: Point): Point {
		return new Point(this.x + v.x, this.y + v.y);
	}

	subtract(v: Point): Point {
		return new Point(this.x - v.x, this.y - v.y);
	}

	clone(): Point {
		return new Point(this.x, this.y);
	}

	equals(toCompare: Point): boolean {
		return this.x === toCompare.x && this.y === toCompare.y;
	}

	offset(dx: number, dy: number): void {
		this.x += dx;
		this.y += dy;
	}

	setTo(xa: number, ya: number): void {
		this.x = xa;
		this.y = ya;
	}

	toString(): string {
		return `(x=${this.x}, y=${this.y})`;
	}

	static distance(pt1: Point, pt2: Point): number {
		return Math.hypot(pt1.x - pt2.x, pt1.y - pt2.y);
	}

	/** As in Flash, f = 1 gives pt1 and f = 0 gives pt2. */
	static interpolate(pt1: Point, pt2: Point, f: number): Point {
		return new Point(pt2.x + (pt1.x - pt2.x) * f, pt2.y + (pt1.y - pt2.y) * f);
	}
}

export class Rectangle {
	x: number;
	y: number;
	width: number;
	height: number;

	constructor(x = 0, y = 0, width = 0, height = 0) {
		this.x = x;
		this.y = y;
		this.width = width;
		this.height = height;
	}

	get left(): number { return this.x; }
	set left(value: number) {
		this.width += this.x - value;
		this.x = value;
	}

	get right(): number { return this.x + this.width; }
	set right(value: number) { this.width = value - this.x; }

	get top(): number { return this.y; }
	set top(value: number) {
		this.height += this.y - value;
		this.y = value;
	}

	get bottom(): number { return this.y + this.height; }
	set bottom(value: number) { this.height = value - this.y; }

	get topLeft(): Point { return new Point(this.x, this.y); }
	set topLeft(p: Point) {
		this.left = p.x;
		this.top = p.y;
	}

	get bottomRight(): Point { return new Point(this.right, this.bottom); }
	set bottomRight(p: Point) {
		this.right = p.x;
		this.bottom = p.y;
	}

	contains(x: number, y: number): boolean {
		return x >= this.x && y >= this.y && x < this.right && y < this.bottom;
	}

	containsPoint(point: Point): boolean {
		return this.contains(point.x, point.y);
	}

	intersects(toIntersect: Rectangle): boolean {
		return !this.intersection(toIntersect).isEmpty();
	}

	/** The area both share, or an empty rectangle at (0, 0) when they don't overlap. */
	intersection(toIntersect: Rectangle): Rectangle {
		const x = Math.max(this.x, toIntersect.x);
		const y = Math.max(this.y, toIntersect.y);
		const r = Math.min(this.right, toIntersect.right);
		const b = Math.min(this.bottom, toIntersect.bottom);
		return r > x && b > y ? new Rectangle(x, y, r - x, b - y) : new Rectangle();
	}

	/** The smallest rectangle holding both. An empty one adds nothing, as in Flash. */
	union(toUnion: Rectangle): Rectangle {
		if (this.isEmpty()) return toUnion.clone();
		if (toUnion.isEmpty()) return this.clone();
		const x = Math.min(this.x, toUnion.x);
		const y = Math.min(this.y, toUnion.y);
		return new Rectangle(x, y, Math.max(this.right, toUnion.right) - x, Math.max(this.bottom, toUnion.bottom) - y);
	}

	inflate(dx: number, dy: number): void {
		this.x -= dx;
		this.y -= dy;
		this.width += 2 * dx;
		this.height += 2 * dy;
	}

	offset(dx: number, dy: number): void {
		this.x += dx;
		this.y += dy;
	}

	isEmpty(): boolean {
		return !(this.width > 0 && this.height > 0);
	}

	setEmpty(): void {
		this.x = this.y = this.width = this.height = 0;
	}

	clone(): Rectangle {
		return new Rectangle(this.x, this.y, this.width, this.height);
	}

	equals(toCompare: Rectangle): boolean {
		return this.x === toCompare.x && this.y === toCompare.y && this.width === toCompare.width && this.height === toCompare.height;
	}

	setTo(xa: number, ya: number, widtha: number, heighta: number): void {
		this.x = xa;
		this.y = ya;
		this.width = widtha;
		this.height = heighta;
	}

	toString(): string {
		return `(x=${this.x}, y=${this.y}, w=${this.width}, h=${this.height})`;
	}
}

/** An affine transform, mapping (x, y) to (a*x + c*y + tx, b*x + d*y + ty). */
export class Matrix {
	a: number;
	b: number;
	c: number;
	d: number;
	tx: number;
	ty: number;

	constructor(a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0) {
		this.a = a;
		this.b = b;
		this.c = c;
		this.d = d;
		this.tx = tx;
		this.ty = ty;
	}

	identity(): void {
		this.setTo(1, 0, 0, 1, 0, 0);
	}

	translate(dx: number, dy: number): void {
		this.tx += dx;
		this.ty += dy;
	}

	scale(sx: number, sy: number): void {
		this.setTo(this.a * sx, this.b * sy, this.c * sx, this.d * sy, this.tx * sx, this.ty * sy);
	}

	rotate(angle: number): void {
		this.concat(new Matrix(Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle)));
	}

	/** Applies `m` after this transform, as Flash does. */
	concat(m: Matrix): void {
		this.setTo(
			this.a * m.a + this.b * m.c, this.a * m.b + this.b * m.d,
			this.c * m.a + this.d * m.c, this.c * m.b + this.d * m.d,
			this.tx * m.a + this.ty * m.c + m.tx, this.tx * m.b + this.ty * m.d + m.ty,
		);
	}

	invert(): void {
		const det = this.a * this.d - this.b * this.c;
		if (det === 0) {
			// Flash gives a matrix that maps everything to the origin rather than throwing.
			this.setTo(0, 0, 0, 0, -this.tx, -this.ty);
			return;
		}
		const { a, b, c, d, tx, ty } = this;
		this.setTo(d / det, -b / det, -c / det, a / det, (c * ty - d * tx) / det, (b * tx - a * ty) / det);
	}

	transformPoint(point: Point): Point {
		return new Point(this.a * point.x + this.c * point.y + this.tx, this.b * point.x + this.d * point.y + this.ty);
	}

	deltaTransformPoint(point: Point): Point {
		return new Point(this.a * point.x + this.c * point.y, this.b * point.x + this.d * point.y);
	}

	/** Scale, then rotate (in radians), then translate. */
	createBox(scaleX: number, scaleY: number, rotation = 0, tx = 0, ty = 0): void {
		const cos = Math.cos(rotation);
		const sin = Math.sin(rotation);
		this.setTo(scaleX * cos, scaleX * sin, -scaleY * sin, scaleY * cos, tx, ty);
	}

	/** The matrix beginGradientFill takes: Flash's gradient square, 1638.4 units wide and centred on 0, fitted to the box. */
	createGradientBox(width: number, height: number, rotation = 0, tx = 0, ty = 0): void {
		this.createBox(width / 1638.4, height / 1638.4, rotation, tx + width / 2, ty + height / 2);
	}

	clone(): Matrix {
		return new Matrix(this.a, this.b, this.c, this.d, this.tx, this.ty);
	}

	setTo(aa: number, ba: number, ca: number, da: number, txa: number, tya: number): void {
		this.a = aa;
		this.b = ba;
		this.c = ca;
		this.d = da;
		this.tx = txa;
		this.ty = tya;
	}

	toString(): string {
		return `(a=${this.a}, b=${this.b}, c=${this.c}, d=${this.d}, tx=${this.tx}, ty=${this.ty})`;
	}
}
