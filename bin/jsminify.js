#!/usr/bin/env node
"use strict";

/*
 * JShaman-JSMinify 命令行工具。
 *
 *   jshaman-jsminify input.js -o input.min.js
 *   jshaman-jsminify a.js b.js -c -m -o bundle.min.js
 *   jshaman-jsminify -c -m < input.js > input.min.js
 *   jshaman-jsminify app.js -o app.min.js --source-map
 *
 * 压缩与改名默认开启，可用 --no-compress / --no-mangle 关闭。
 */

const fs = require("fs");
const path = require("path");

const { minify } = require("../index.js");
const pkg = require("../package.json");

const HELP = `JShaman-JSMinify ${pkg.version} — JavaScript minifier

Usage:
  jshaman-jsminify [input files ...] [options]

Reads from stdin when no input file is given (or the file name is -).
Writes to stdout unless -o is specified.
Multiple input files are concatenated in order before minification.

Compression:
  -c, --compress [options]   Enable compression (default); accepts key=value options
      --no-compress          Disable compression
      --drop-console         Remove console.* calls
      --no-drop-console      Keep console.* calls
      --no-debugger          Remove debugger statements (default)
      --passes <count>       Number of compression passes (default 1)
      --no-keep-fargs        Remove unused function parameters

Mangling:
  -m, --mangle [options]     Enable variable/function mangling (default)
      --no-mangle            Disable mangling
      --mangle-toplevel      Also mangle top-level (global) names
      --keep-fnames          Keep function names
      --keep-classnames      Keep class names
      --mangle-props [opts]  Mangle property names: reserved=a,b; keep_quoted=false
      --reserved <names>     Names to keep, comma-separated; /regex/ supported
      --toplevel             Process top-level declarations too

Output:
  -o, --output <file>        Write output to a file
  -b, --beautify [options]   Beautify output without whitespace compression
      --comments [value]     Keep comments: all, some (@license), or /regex/
      --quote-style <style>  Quote style: single, double, backtick
      --preamble <text>      Prepend text to the output
      --inline-script        Escape </script for inline HTML
      --no-shebang           Remove the shebang line
      --preserve-line        Try to preserve original line numbers
      --braces               Add braces to single-statement bodies
      --quote-keys           Quote all object keys
      --keep-quoted-props    Keep existing object-key quotes
      --width <columns>      Wrap lines at a safe point after this width
      --indent-start <n>     Extra leading spaces
      --indent-level <n>     Initial indent level (4 spaces per level)
      --no-semicolons        Omit optional semicolons
      --wrap-iife            Wrap IIFEs in an extra pair of parentheses
      --ie8                  IE8-compatible mangling and property output
      --safari10             Safari 10/11 loop-scope compatibility
      --webkit               Safari/WebKit compatibility
      --ascii-only           Output ASCII only
      --target <version>     Output target: es5, es2015 ... es2022, esnext

Source maps and parsing:
      --source-map [options] Generate a source map: map-file=, url=, root=, source=,
                             includeSources=false, inline, content=inline
      --name-cache <file>    Reuse and save renaming results across builds
      --source-type <type>   script, module, or unambiguous (default)
      --parse <options>      Parser options: expression=true, plugins=[jsx],
                             allowReturnOutsideFunction=true
      --expression           Parse the input as a single expression
      --no-report            Disable per-operation optimization details
      --report               Force optimization details (enabled by default)
      --stats                Write compression statistics to stderr

Other:
  -V, --version              Print version
  -h, --help                 Print this help

Examples:
  jshaman-jsminify input.js -o input.min.js
  jshaman-jsminify input.js -c -m -o input.min.js
  jshaman-jsminify input.js --target es5 -o input.es5.min.js
  jshaman-jsminify input.js --source-map --source-map url=input.js.map
  jshaman-jsminify -c drop_console=true < input.js > input.min.js

key=value values support booleans (true/false), numbers, JSON arrays and strings.
`;

function translate_report(text) {
	return String(text)
		.replace(/^删除 debugger 语句$/, "Removed debugger statement")
		.replace(/^删除 console 调用：(.+)$/, "Removed console call: $1")
		.replace(/^删除不可达代码：(\d+) 条语句$/, "Removed unreachable code: $1 statements")
		.replace(/^删除无副作用的语句$/, "Removed side-effect-free statement")
		.replace(/^函数声明提升：(\d+) 个$/, "Hoisted $1 function declarations")
		.replace(/^变量声明提升：(\d+) 个$/, "Hoisted $1 var declarations")
		.replace(/^undefined 替换为 void 0$/, "Replaced undefined with void 0")
		.replace(/^unsafe_math：Math\.pow\(x, (.+)\) 改为乘法$/, "unsafe_math: Math.pow(x, $1) -> multiplication")
		.replace(/^unsafe_math：x \*\* 2 改为 x \* x$/, "unsafe_math: x ** 2 -> x * x")
		.replace(/^unsafe_proto：Array\.prototype\.(.+) 改为 \[\]\.(.+)$/, "unsafe_proto: Array.prototype.$1 -> [].$2")
		.replace(/^unsafe_regexp：RegExp 构造改为正则字面量$/, "unsafe_regexp: RegExp constructor -> regex literal")
		.replace(/^switch 改成 if$/, "Rewrote switch as if")
		.replace(/^函数表达式转箭头函数$/, "Converted function expression to arrow function")
		.replace(/^内联函数：(.+)$/, "Inlined function: $1")
		.replace(/^arguments 下标改写：(\d+) 处$/, "Rewrote arguments indexes: $1 occurrences")
		.replace(/^删除未使用的全局函数：(.+)$/, "Removed unused global function: $1")
		.replace(/^删除未使用的局部函数：(.+)$/, "Removed unused local function: $1")
		.replace(/^删除未使用的全局变量：(.+)$/, "Removed unused global variable: $1")
		.replace(/^删除未使用的局部变量：(.+)$/, "Removed unused local variable: $1")
		.replace(/^变量内联：(.+)$/, "Inlined variable: $1")
		.replace(/^变量传播：(.+)$/, "Propagated variable: $1")
		.replace(/^名称改写：(.+) -> (.+)$/, "Renamed: $1 -> $2")
		.replace(/^属性名改写：(.+) -> (.+)$/, "Renamed property: $1 -> $2")
		.replace(/^立即执行函数加括号$/, "Wrapped IIFE in parentheses");
}

function translate_warning(text) {
	const message = String(text);

	if (message.indexOf("同时使用 sourceMap 与 indent_start/indent_level") !== -1) {
		return "sourceMap with indent_start/indent_level can break mappings; indentation options were ignored.";
	}
	if (message.indexOf("同时使用 inline_script 与 sourceMap") !== -1) {
		return "inline_script with sourceMap can shift columns; mappings may be slightly off.";
	}
	if (message.indexOf("同时使用 sourceMap 与 max_line_len") !== -1) {
		return "sourceMap with max_line_len can break mappings; max_line_len was ignored.";
	}
	if (message.indexOf("同时使用 sourceMap 与 semicolons=false") !== -1) {
		return "sourceMap with semicolons=false can break mappings; semicolons=false was ignored.";
	}
	if (message.indexOf("检测到 eval 或 with") !== -1) {
		return "eval or with detected: scope-dependent compression and mangling were disabled.";
	}
	if (message.indexOf("未在源码中找到内联 source map") !== -1) {
		return "No inline source map found in the input; sourceMap.content=inline was ignored.";
	}

	return message;
}

function main(argv) {
	let cli;

	try {
		cli = parse_argv(argv);
	} catch (error) {
		return fail(error.message, true);
	}

	if (cli.help) {
		process.stdout.write(HELP);
		return 0;
	}

	if (cli.version) {
		process.stdout.write(pkg.version + "\n");
		return 0;
	}

	let input;

	try {
		input = read_input(cli.files);
	} catch (error) {
		return fail(`Failed to read input file: ${error.message}`);
	}

	const options = build_options(cli);
	const result = minify(input, options);

	for (const warning of result.warnings) {
		process.stderr.write(`WARN: ${translate_warning(warning)}\n`);
	}

	if (result.error) {
		return fail(result.error.message || String(result.error));
	}

	try {
		if (cli.output) {
			fs.writeFileSync(cli.output, result.code + "\n", "utf8");
		} else {
			process.stdout.write(result.code + "\n");
		}

		if (result.map) {
			if (cli.map_file) {
				fs.writeFileSync(cli.map_file, result.map + "\n", "utf8");
			} else if (!cli.output && !cli.source_map_options.inline) {
				process.stderr.write("WARN: no -o and no inline source map; the map will not be written to a file.\n");
			}
		}

		if (cli.name_cache) {
			fs.writeFileSync(cli.name_cache, JSON.stringify(options.nameCache, null, 2) + "\n", "utf8");
		}
	} catch (error) {
		return fail(`Failed to write output: ${error.message}`);
	}

	if (cli.report !== false && result.reports) {
		for (const line of result.reports) process.stderr.write(`REPORT: ${translate_report(line)}\n`);
	}

	if (cli.stats && result.stats) {
		process.stderr.write(JSON.stringify(result.stats, null, 2) + "\n");
	}

	return 0;
}

/**
 * 命令行参数 -> 命令行配置。
 */
function parse_argv(argv) {
	const cli = {
		files: [],
		output: null,
		compress: null,
		compress_options: {},
		mangle: null,
		mangle_options: {},
		toplevel: false,
		mangle_toplevel: false,
		keep_fnames: false,
		keep_classnames: false,
		keep_fargs: null,
		drop_console: null,
		drop_debugger: null,
		mangle_props: null,
		mangle_props_options: null,
		reserved: [],
		passes: null,
		beautify: false,
		beautify_options: {},
		comments: null,
		quote_style: null,
		preamble: null,
		inline_script: false,
		shebang: null,
		preserve_line: false,
		braces: false,
		quote_keys: false,
		keep_quoted_props: false,
		width: null,
		indent_start: null,
		indent_level: null,
		semicolons: null,
		wrap_iife: false,
		ie8: false,
		safari10: false,
		webkit: false,
		ascii_only: false,
		target: null,
		source_map: false,
		source_map_options: {},
		map_file: null,
		name_cache: null,
		source_type: null,
		parse_options: {},
		expression: false,
		report: null,
		stats: false,
		help: false,
		version: false
	};

	let index = 0;

	const next_value = (option) => {
		index++;
		if (index >= argv.length) throw new Error(`Option ${option} requires a value.`);
		return argv[index];
	};

	const optional_option_string = () => {
		const next = argv[index + 1];
		if (next === undefined) return null;
		if (next.startsWith("-")) return null;
		if (next.indexOf("=") === -1 && next[0] !== "{") return null;
		index++;
		return next;
	};

	for (; index < argv.length; index++) {
		const arg = argv[index];

		if (arg === "--") {
			cli.files.push.apply(cli.files, argv.slice(index + 1));
			break;
		}

		if (arg === "-h" || arg === "--help") {
			cli.help = true;
			continue;
		}

		if (arg === "-V" || arg === "--version") {
			cli.version = true;
			continue;
		}

		if (arg === "-o" || arg === "--output") {
			cli.output = next_value(arg);
			continue;
		}

		if (arg === "-c" || arg === "--compress") {
			cli.compress = true;
			const text = optional_option_string();
			if (text) cli.compress_options = Object.assign(cli.compress_options, parse_option_string(text));
			continue;
		}

		if (arg === "--no-compress") {
			cli.compress = false;
			continue;
		}

		if (arg === "-m" || arg === "--mangle") {
			cli.mangle = true;
			const text = optional_option_string();
			if (text) cli.mangle_options = Object.assign(cli.mangle_options, parse_option_string(text));
			continue;
		}

		if (arg === "--no-mangle") {
			cli.mangle = false;
			continue;
		}

		if (arg === "--toplevel") {
			cli.toplevel = true;
			continue;
		}

		if (arg === "--mangle-toplevel") {
			cli.mangle_toplevel = true;
			continue;
		}

		if (arg === "--keep-fnames") {
			cli.keep_fnames = true;
			continue;
		}

		if (arg === "--keep-classnames") {
			cli.keep_classnames = true;
			continue;
		}

		if (arg === "--keep-fargs") {
			cli.keep_fargs = true;
			continue;
		}

		if (arg === "--no-keep-fargs") {
			cli.keep_fargs = false;
			continue;
		}

		if (arg === "--drop-console") {
			cli.drop_console = true;
			continue;
		}

		if (arg === "--no-drop-console") {
			cli.drop_console = false;
			continue;
		}

		if (arg === "--no-debugger") {
			cli.drop_debugger = true;
			continue;
		}

		if (arg === "--mangle-props") {
			cli.mangle_props = true;
			const text = optional_option_string();
			if (text) cli.mangle_props_options = parse_option_string(text);
			continue;
		}

		if (arg === "--reserved") {
			cli.reserved = cli.reserved.concat(split_names(next_value(arg)));
			continue;
		}

		if (arg === "--passes") {
			cli.passes = next_value(arg);
			continue;
		}

		if (arg === "-b" || arg === "--beautify") {
			cli.beautify = true;
			const text = optional_option_string();
			if (text) cli.beautify_options = Object.assign(cli.beautify_options, parse_option_string(text));
			continue;
		}

		if (arg === "--comments") {
			const next = argv[index + 1];
			if (next !== undefined && is_comment_spec(next)) {
				index++;
				cli.comments = parse_option_value(next);
			} else {
				cli.comments = true;
			}
			continue;
		}

		if (arg.indexOf("--comments=") === 0) {
			cli.comments = parse_option_value(arg.slice("--comments=".length));
			continue;
		}

		if (arg === "--quote-style") {
			cli.quote_style = next_value(arg);
			continue;
		}

		if (arg.indexOf("--quote-style=") === 0) {
			cli.quote_style = arg.slice("--quote-style=".length);
			continue;
		}

		if (arg === "--preamble") {
			cli.preamble = next_value(arg);
			continue;
		}

		if (arg === "--inline-script") {
			cli.inline_script = true;
			continue;
		}

		if (arg === "--no-shebang") {
			cli.shebang = false;
			continue;
		}

		if (arg === "--preserve-line") {
			cli.preserve_line = true;
			continue;
		}

		if (arg === "--braces") {
			cli.braces = true;
			continue;
		}

		if (arg === "--quote-keys") {
			cli.quote_keys = true;
			continue;
		}

		if (arg === "--keep-quoted-props") {
			cli.keep_quoted_props = true;
			continue;
		}

		if (arg === "--width") {
			cli.width = next_value(arg);
			continue;
		}

		if (arg === "--indent-start") {
			cli.indent_start = next_value(arg);
			continue;
		}

		if (arg === "--indent-level") {
			cli.indent_level = next_value(arg);
			continue;
		}

		if (arg === "--no-semicolons") {
			cli.semicolons = false;
			continue;
		}

		if (arg === "--wrap-iife") {
			cli.wrap_iife = true;
			continue;
		}

		if (arg === "--ie8") {
			cli.ie8 = true;
			continue;
		}

		if (arg === "--target") {
			cli.target = next_value(arg);
			continue;
		}

		if (arg === "--ascii-only") {
			cli.ascii_only = true;
			continue;
		}

		if (arg === "--source-map") {
			cli.source_map = true;
			const next = argv[index + 1];
			const text = next !== undefined && !next.startsWith("-") && (next.indexOf("=") !== -1 || next[0] === "{") ? (index++, next) : null;
			if (text) cli.source_map_options = Object.assign(cli.source_map_options, parse_option_string(text));
			continue;
		}

		if (arg === "--name-cache") {
			cli.name_cache = next_value(arg);
			continue;
		}

		if (arg === "--source-type") {
			cli.source_type = next_value(arg);
			continue;
		}

		if (arg === "--parse") {
			cli.parse_options = Object.assign(cli.parse_options, parse_option_string(next_value(arg)));
			continue;
		}

		if (arg === "--expression") {
			cli.expression = true;
			continue;
		}

		if (arg === "--report") {
			cli.report = true;
			continue;
		}

		if (arg === "--no-report") {
			cli.report = false;
			continue;
		}

		if (arg === "--safari10") {
			cli.safari10 = true;
			continue;
		}

		if (arg === "--webkit") {
			cli.webkit = true;
			continue;
		}

		if (arg === "--stats") {
			cli.stats = true;
			continue;
		}

		if (arg.indexOf("--output=") === 0) {
			cli.output = arg.slice("--output=".length);
			continue;
		}

		if (arg.indexOf("--target=") === 0) {
			cli.target = arg.slice("--target=".length);
			continue;
		}

		if (arg.startsWith("-") && arg !== "-") {
			throw new Error(`Unknown option: ${arg} (use --help for help)`);
		}

		cli.files.push(arg);
	}

	return cli;
}

function split_names(text) {
	return String(text)
		.split(",")
		.map((name) => name.trim())
		.filter((name) => name.length > 0);
}

/**
 * --comments 后面是否跟着注释策略（而不是文件名）。
 */
function is_comment_spec(text) {
	if (text === "all" || text === "some") return true;
	return text.length > 2 && text[0] === "/" && text.lastIndexOf("/") > 0;
}

/**
 * 解析 key=value 形式的选项串。
 */
function parse_option_string(text) {
	const trimmed = String(text).trim();
	if (trimmed === "") return {};

	if (trimmed[0] === "{") {
		const parsed = JSON.parse(trimmed);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
		throw new Error(`Invalid option string: ${text}`);
	}

	const result = {};

	for (const part of split_top_level(trimmed, ",")) {
		const item = part.trim();
		if (item === "") continue;

		const eq = item.indexOf("=");
		if (eq === -1) {
			result[item] = true;
			continue;
		}

		const key = item.slice(0, eq).trim();
		result[key] = parse_option_value(item.slice(eq + 1).trim());
	}

	return result;
}

function parse_option_value(text) {
	if (text === "true") return true;
	if (text === "false") return false;
	if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);

	if (text[0] === "[" && text[text.length - 1] === "]") {
		const inner = text.slice(1, -1).trim();
		if (inner === "") return [];

		try {
			return JSON.parse(text);
		} catch (error) {
			// 允许 [a,b] 这种不带引号的写法
			return inner
				.split(",")
				.map((item) => item.trim())
				.filter((item) => item.length > 0)
				.map((item) => item.replace(/^["']|["']$/g, ""));
		}
	}

	if (text[0] === "{" && text[text.length - 1] === "}") {
		try {
			return JSON.parse(text);
		} catch (error) {
			// 按普通字符串处理
		}
	}

	if ((text[0] === '"' && text[text.length - 1] === '"') || (text[0] === "'" && text[text.length - 1] === "'")) {
		return text.slice(1, -1);
	}

	return text;
}

/**
 * 按分隔符切分，忽略括号和引号内部的分隔符。
 */
function split_top_level(text, separator) {
	const parts = [];
	let current = "";
	let depth = 0;
	let quote = null;

	for (let index = 0; index < text.length; index++) {
		const char = text[index];

		if (quote) {
			current += char;
			if (char === "\\") {
				index++;
				if (index < text.length) current += text[index];
			} else if (char === quote) {
				quote = null;
			}
			continue;
		}

		if (char === '"' || char === "'") {
			quote = char;
			current += char;
			continue;
		}

		if (char === "[" || char === "{" || char === "(") depth++;
		if (char === "]" || char === "}" || char === ")") depth--;

		if (char === separator && depth === 0) {
			parts.push(current);
			current = "";
			continue;
		}

		current += char;
	}

	parts.push(current);
	return parts;
}

/**
 * 命令行配置 -> minify 选项。
 */
function build_options(cli) {
	const options = {};

	if (cli.compress === false) {
		options.compress = false;
	} else {
		const compress = Object.assign({}, cli.compress_options);

		if (compress.toplevel === undefined) compress.toplevel = cli.toplevel;
		if (cli.drop_console !== null) compress.drop_console = cli.drop_console;
		if (cli.drop_debugger !== null) compress.drop_debugger = cli.drop_debugger;
		if (cli.keep_fargs !== null) compress.keep_fargs = cli.keep_fargs;
		if (cli.passes !== null) compress.passes = cli.passes;

		options.compress = compress;
	}

	if (cli.mangle === false) {
		// 关闭名称缩写时，--mangle-props 仍然可以单独生效
		options.mangle = cli.mangle_props
			? { variables: false, functions: false, properties: cli.mangle_props_options || true }
			: false;
	} else {
		const mangle = Object.assign({}, cli.mangle_options);

		if (mangle.toplevel === undefined) mangle.toplevel = cli.toplevel || cli.mangle_toplevel;
		if (mangle.functions === undefined) mangle.functions = !cli.keep_fnames;
		if (mangle.keep_classnames === undefined) mangle.keep_classnames = cli.keep_classnames;
		if (mangle.reserved === undefined) mangle.reserved = cli.reserved;
		if (cli.mangle_props) mangle.properties = cli.mangle_props_options || true;

		options.mangle = mangle;
	}

	const output = Object.assign(
		{
			beautify: cli.beautify,
			ascii_only: cli.ascii_only,
			inline_script: cli.inline_script,
			preserve_line: cli.preserve_line,
			braces: cli.braces,
			quote_keys: cli.quote_keys,
			keep_quoted_props: cli.keep_quoted_props
		},
		cli.beautify_options
	);

	if (cli.comments !== null) output.comments = cli.comments;
	if (cli.quote_style !== null) output.quote_style = cli.quote_style;
	if (cli.preamble !== null) output.preamble = cli.preamble;
	if (cli.shebang !== null) output.shebang = cli.shebang;
	if (cli.width !== null) output.width = cli.width;
	if (cli.indent_start !== null) output.indent_start = cli.indent_start;
	if (cli.indent_level !== null) output.indent_level = cli.indent_level;
	if (cli.semicolons === false) output.semicolons = false;
	if (cli.wrap_iife) output.wrap_iife = true;

	options.output = output;

	if (cli.ie8) options.ie8 = true;
	if (cli.target !== null) options.target = cli.target;

	const parse_options = Object.assign({}, cli.parse_options);

	if (cli.source_type) parse_options.sourceType = cli.source_type;
	if (cli.expression) parse_options.expression = true;
	if (Object.keys(parse_options).length > 0) options.parse = parse_options;

	if (cli.report === false) options.report = false;
	if (cli.safari10) options.safari10 = true;
	if (cli.webkit) options.webkit = true;

	if (cli.source_map) {
		const source_map = Object.assign({}, cli.source_map_options);
		const map_file_option = source_map["map-file"];
		delete source_map["map-file"];

		let inline = source_map.inline === true;

		if (cli.output) source_map.filename = path.basename(cli.output);

		if (!inline) {
			if (map_file_option) {
				cli.map_file = map_file_option;
			} else if (cli.output) {
				cli.map_file = cli.output + ".map";
			} else {
				// 没有输出文件时，写出独立的 map 文件没有意义，改为内联
				inline = true;
			}
		}

		if (inline) {
			source_map.inline = true;
			cli.map_file = null;
			delete source_map.url;
		} else if (cli.map_file) {
			cli.map_file = String(cli.map_file);
			if (source_map.url === undefined) source_map.url = path.basename(cli.map_file);
		}

		options.sourceMap = source_map;
	}

	if (cli.name_cache) {
		let cache = null;

		try {
			if (fs.existsSync(cli.name_cache)) cache = JSON.parse(fs.readFileSync(cli.name_cache, "utf8"));
		} catch (error) {
			throw new Error(`Failed to read name cache: ${error.message}`);
		}

		if (!cache || typeof cache !== "object") cache = {};
		if (!cache.vars) cache.vars = {};
		if (!cache.props) cache.props = {};

		options.nameCache = cache;
	}

	return options;
}

/**
 * 读取输入：无文件或文件名为 - 时读取标准输入。
 * 多个文件时用对象形式传入，保留文件名（供 source map 使用）。
 */
function read_input(files) {
	if (files.length === 0) return fs.readFileSync(0, "utf8");

	if (files.length === 1) {
		const file = files[0];
		if (file === "-") return fs.readFileSync(0, "utf8");

		const input = {};
		input[file] = fs.readFileSync(file, "utf8");
		return input;
	}

	const input = {};

	for (const file of files) {
		input[file === "-" ? "stdin.js" : file] = fs.readFileSync(file === "-" ? 0 : file, "utf8");
	}

	return input;
}

function fail(message, show_help) {
	process.stderr.write(`ERROR: ${message}\n`);
	if (show_help) process.stderr.write("Use --help for help.\n");
	return 1;
}

process.exitCode = main(process.argv.slice(2));
