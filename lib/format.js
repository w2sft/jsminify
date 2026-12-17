"use strict";

/*
 * 输出行宽控制：在安全的位置插入换行，避免单行过长。
 *
 * 只在 ; , { } 之后断行，这些位置换行不会影响语义（不会触发自动分号插入），
 * 断点由解析器给出的 token 边界决定，因此不会误断字符串、模板、正则或注释内部。
 */

const parser = require("@babel/parser");
const traverse = require("@babel/traverse").default;

const SAFE_AFTER = new Set([";", ",", "{", "}"]);

function first_line_length(text) {
	const newline = text.indexOf("\n");
	return newline === -1 ? text.length : newline;
}

function wrap_lines(code, width) {
	if (!code || !(width > 0)) return code;

	let ast;

	try {
		ast = parser.parse(code, {
			sourceType: "unambiguous",
			allowReturnOutsideFunction: true,
			allowAwaitOutsideFunction: true,
			plugins: ["jsx"],
			tokens: true
		});
	} catch (error) {
		// 解析失败就保持原样
		return code;
	}

	const tokens = ast.tokens || [];
	const boundaries = [];

	for (const token of tokens) {
		if (token.type && token.type.label === "eof") break;
		const text = code.slice(token.start, token.end);
		if (SAFE_AFTER.has(text)) boundaries.push(token.end);
	}

	if (boundaries.length === 0) return code;

	// 按安全断点切成片段
	const segments = [];
	let start = 0;

	for (const end of boundaries) {
		segments.push(code.slice(start, end));
		start = end;
	}
	segments.push(code.slice(start));

	let output = "";
	let column = 0;

	const append = (text) => {
		if (!text) return;
		output += text;

		const newline = text.lastIndexOf("\n");
		if (newline === -1) column += text.length;
		else column = text.length - newline - 1;
	};

	for (const segment of segments) {
		if (segment.length === 0) continue;

		if (column > 0 && column + first_line_length(segment) > width) {
			output += "\n";
			column = 0;
		}

		append(segment);
	}

	return output;
}

/**
 * 给每一行加统一缩进；跨行 token（模板字符串、续行字符串）内部的行不处理。
 */
function indent_lines(code, spaces) {
	if (!code || !(spaces > 0)) return code;

	const lines = code.split("\n");
	if (lines.length === 1) {
		if (lines[0].indexOf("#!") === 0) return code;
		return " ".repeat(spaces) + lines[0];
	}

	const protected_lines = new Set();
	let tokens = [];

	try {
		const ast = parser.parse(code, {
			sourceType: "unambiguous",
			allowReturnOutsideFunction: true,
			allowAwaitOutsideFunction: true,
			plugins: ["jsx"],
			tokens: true
		});
		tokens = ast.tokens || [];
	} catch (error) {
		tokens = [];
	}

	// 行首位置 -> 行号
	const line_starts = [0];
	for (let index = 0; index < code.length; index++) {
		if (code.charCodeAt(index) === 10) line_starts.push(index + 1);
	}

	const line_of = (position) => {
		let low = 0;
		let high = line_starts.length - 1;

		while (low < high) {
			const middle = Math.floor((low + high + 1) / 2);
			if (line_starts[middle] <= position) low = middle;
			else high = middle - 1;
		}

		return low;
	};

	for (const token of tokens) {
		if (token.type && token.type.label === "eof") break;

		const text = code.slice(token.start, token.end);
		if (text.indexOf("\n") === -1) continue;

		const first_line = line_of(token.start);
		const last_line = line_of(token.end);

		for (let line = first_line + 1; line <= last_line; line++) protected_lines.add(line);
	}

	const prefix = " ".repeat(spaces);
	const first_line_index = lines[0].indexOf("#!") === 0 ? 1 : 0;

	for (let index = first_line_index; index < lines.length; index++) {
		if (protected_lines.has(index)) continue;
		if (lines[index].length === 0) continue;
		lines[index] = prefix + lines[index];
	}

	return lines.join("\n");
}

// 这些 token 出现在下一行开头时，上一行的分号不能省略
const CONTINUATION_TOKENS = new Set([
	"(",
	"[",
	"`",
	"${",
	"/",
	"/=",
	"+",
	"-",
	"++",
	"--",
	"*",
	"**",
	"%",
	".",
	"?.",
	"?",
	":",
	",",
	"=",
	"==",
	"===",
	"!=",
	"!==",
	"<",
	"<=",
	">",
	">=",
	"<<",
	">>",
	">>>",
	"&",
	"&&",
	"|",
	"||",
	"^",
	"??",
	"in",
	"instanceof",
	"else",
	"while",
	"catch",
	"finally",
	"case",
	"default"
]);

/**
 * 省略可以省略的分号：
 *   - 紧跟 } 或位于文件末尾的分号；
 *   - 在换行处、且下一行开头的 token 不会续接上一行表达式的分号。
 */
function strip_semicolons(code) {
	if (!code) return code;

	let ast;

	try {
		ast = parser.parse(code, {
			sourceType: "unambiguous",
			allowReturnOutsideFunction: true,
			allowAwaitOutsideFunction: true,
			plugins: ["jsx"],
			tokens: true
		});
	} catch (error) {
		return code;
	}

	const tokens = ast.tokens || [];
	if (tokens.length === 0) return code;

	const line_starts = [0];
	for (let index = 0; index < code.length; index++) {
		if (code.charCodeAt(index) === 10) line_starts.push(index + 1);
	}

	const line_of = (position) => {
		let low = 0;
		let high = line_starts.length - 1;

		while (low < high) {
			const middle = Math.floor((low + high + 1) / 2);
			if (line_starts[middle] <= position) low = middle;
			else high = middle - 1;
		}

		return low;
	};

	const removals = new Set();

	// 只处理"语句结尾的分号"：空语句、for 头里的分号不能动
	const statement_ends = new Set();

	try {
		traverse(ast, {
			Statement(path) {
				if (path.isEmptyStatement()) return;
				const end = path.node.end;
				if (typeof end !== "number") return;
				if (code[end - 1] === ";") statement_ends.add(end - 1);
				else if (code[end] === ";") statement_ends.add(end);
			}
		});
	} catch (error) {
		return code;
	}

	for (let index = 0; index < tokens.length; index++) {
		const token = tokens[index];
		if (!token.type || token.type.label !== ";") continue;
		if (!statement_ends.has(token.start)) continue;

		const next = tokens[index + 1];
		if (!next) continue;

		if (next.type && next.type.label === "eof") {
			removals.add(token.start);
			continue;
		}

		const next_text = code.slice(next.start, next.end);

		if (next_text === "}") {
			removals.add(token.start);
			continue;
		}

		// 只有换行后的 token 才可能靠自动分号插入，且它不能续接上一行表达式
		if (line_of(next.start) <= line_of(token.start)) continue;
		if (CONTINUATION_TOKENS.has(next_text)) continue;

		removals.add(token.start);
	}

	if (removals.size === 0) return code;

	let output = "";
	for (let index = 0; index < code.length; index++) {
		if (removals.has(index)) continue;
		output += code[index];
	}

	return output;
}

module.exports = {
	wrap_lines,
	indent_lines,
	strip_semicolons
};
