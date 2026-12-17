"use strict";

/*
 * JShaman-JSMinify 的纯 JavaScript 接口（浏览器 / Node 通用）。
 *
 * 不依赖 fs 等 Node 内置模块，可直接打包进浏览器。
 *
 * 用法：
 *
 *   const { minify } = require("jshaman-jsminify");
 *
 *   const result = minify("function add(a, b) { var sum = a + b; return sum; }", {
 *     compress: true,
 *     mangle: true,
 *     sourceMap: { filename: "app.min.js", url: "app.min.js.map" }
 *   });
 *
 *   if (result.error) throw result.error;
 *   console.log(result.code);
 *   console.log(result.map);
 */

const { normalize_options, BASE_OPTIONS } = require("./options");
const { minify_source, parse_source, transform_ast, generate_ast, minify_ast } = require("./minifier");
const pkg = require("../package.json");

// 多个输入文件之间的分隔：单独一行分号，避免自动分号插入把两个文件拼成一条语句
const FILE_SEPARATOR = "\n;\n";

/**
 * 把多种输入形式统一成源码字符串，并记录各文件在拼接结果中的起始行。
 * 支持：字符串、字符串数组、{ 文件名: 代码 } 对象。
 */
function resolve_input(input) {
	if (typeof input === "string") {
		return { code: strip_bom(input), filename: null, files: null };
	}

	if (Array.isArray(input)) {
		return join_files(
			input.map((item, index) => ({
				name: `input${index + 1}.js`,
				content: strip_bom(String(item))
			}))
		);
	}

	if (input && typeof input === "object") {
		return join_files(
			Object.keys(input).map((name) => ({
				name: name,
				content: strip_bom(String(input[name]))
			}))
		);
	}

	throw new TypeError("源码必须是字符串、字符串数组或 { 文件名: 代码 } 对象。");
}

function join_files(entries) {
	if (entries.length === 0) return { code: "", filename: null, files: null };
	if (entries.length === 1) return { code: entries[0].content, filename: entries[0].name, files: null };

	let code = "";
	let start_line = 0;
	const files = [];

	for (let index = 0; index < entries.length; index++) {
		const entry = entries[index];
		files.push({ name: entry.name, content: entry.content, start_line: start_line });

		code += entry.content;
		start_line += count_newlines(entry.content);

		if (index < entries.length - 1) {
			code += FILE_SEPARATOR;
			start_line += 2;
		}
	}

	return { code: code, filename: null, files: files };
}

function count_newlines(text) {
	let count = 0;
	for (let index = 0; index < text.length; index++) {
		if (text.charCodeAt(index) === 10) count++;
	}
	return count;
}

function strip_bom(source) {
	return source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
}

/**
 * 压缩 JavaScript 源码。
 * 不会抛出异常，出错时通过返回值的 error 字段给出。
 *
 * @param {string|string[]|Object} input 源码
 * @param {Object} [options] 压缩选项
 * @returns {{code: (string|undefined), map: (string|null), error: (Error|null), warnings: string[], stats: Object}}
 */
function minify(input, options) {
	let resolved;

	try {
		resolved = resolve_input(input);
	} catch (error) {
		return failure(error);
	}

	let normalized;

	try {
		normalized = normalize_options(options);
	} catch (error) {
		return failure(error);
	}

	const minify_options = normalized.options;
	let source = resolved.code;

	// 先做语法降级，再把降级结果交给压缩器
	if (minify_options.target && minify_options.target !== "esnext") {
		try {
			const { transpile } = require("./target");
			const transformed = transpile(source, minify_options.target, {
				filename: resolved.filename,
				sourceMap: Boolean(minify_options.sourceMap)
			});

			source = transformed.code;

			if (transformed.map && minify_options.sourceMap) {
				minify_options.sourceMap.content = transformed.map;
			}
		} catch (error) {
			return failure(error);
		}
	}

	const result = minify_source(source, minify_options, {
		filename: resolved.filename,
		files: resolved.files
	});

	result.warnings = normalized.warnings.concat(result.warnings);

	return result;
}

function failure(error) {
	return { code: undefined, map: null, error: error, warnings: [], reports: [], stats: null };
}

/**
 * 只解析源码，返回 AST（不做压缩）。
 *
 * @param {string} source 源码
 * @param {Object} [options] 选项（主要用到 parse 分组）
 * @returns {{ast: (Object|null), error: (Error|null), warnings: string[]}}
 */
function parse(source, options) {
	let normalized;

	try {
		normalized = normalize_options(options);
	} catch (error) {
		return { ast: null, error: error, warnings: [] };
	}

	const result = parse_source(source, normalized.options);

	return {
		ast: result.ast,
		error: result.error,
		warnings: normalized.warnings
	};
}

/**
 * 只对 AST 做压缩与改名（原地修改 AST）。
 *
 * @param {Object} ast Babel AST
 * @param {Object} [options] 压缩 / 改名选项
 * @param {string} [source] 源码（用于按字符频率分配短名）
 * @returns {{ast: Object, stats: Object, warnings: string[], error: (Error|null)}}
 */
function transform(ast, options, source) {
	let normalized;

	try {
		normalized = normalize_options(options);
	} catch (error) {
		return { ast: ast, stats: null, warnings: [], error: error };
	}

	const result = transform_ast(ast, normalized.options, source);

	return {
		ast: result.ast,
		stats: result.stats,
		warnings: normalized.warnings.concat(result.warnings),
		reports: result.reports,
		error: null
	};
}

/**
 * 只把 AST 生成代码（不修改传入的 AST）。
 *
 * @param {Object} ast Babel AST
 * @param {Object} [options] 输出 / sourceMap 选项
 * @param {string} [source] 源码（source map 需要）
 * @returns {{code: (string|undefined), map: (string|null), error: (Error|null), warnings: string[]}}
 */
function generate(ast, options, source) {
	let normalized;

	try {
		normalized = normalize_options(options);
	} catch (error) {
		return { code: undefined, map: null, error: error, warnings: [] };
	}

	const result = generate_ast(ast, normalized.options, source);

	return {
		code: result.code,
		map: result.map,
		error: result.error,
		warnings: normalized.warnings.concat(result.warnings),
		reports: result.reports
	};
}

/**
 * 对已有 AST 做压缩 + 生成代码（原地修改 AST）。
 *
 * @param {Object} ast Babel AST
 * @param {Object} [options] 选项
 * @param {string} [source] 源码（用于短名频率与 source map）
 * @returns {{code: (string|undefined), map: (string|null), error: (Error|null), warnings: string[], stats: Object}}
 */
function minifyAst(ast, options, source) {
	let normalized;

	try {
		normalized = normalize_options(options);
	} catch (error) {
		return failure(error);
	}

	const result = minify_ast(ast, normalized.options, source);

	result.warnings = normalized.warnings.concat(result.warnings);

	return result;
}

module.exports = {
	minify,
	minifyAst,
	minify_ast: minifyAst,
	parse,
	transform,
	generate,
	failure,
	version: pkg.version,
	// 默认选项（只读副本）
	defaultOptions: JSON.parse(JSON.stringify(BASE_OPTIONS))
};
