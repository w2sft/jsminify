"use strict";

/*
 * 选项定义与归一化。
 *
 * 支持两种写法（可混用）：
 *
 *   1、分组写法：
 *      {
 *        compress: { unused: true, dead_code: true, ... },
 *        mangle:   { variables: true, functions: true, properties: false, ... },
 *        output:   { beautify: false, comments: false, quote_style: "single", ... },
 *        parse:    { sourceType: "unambiguous", plugins: [] },
 *        sourceMap: { filename: "app.min.js", url: "app.min.js.map" }
 *      }
 *
 *   2、扁平写法（一组布尔开关）：
 *      {
 *        remove_unused_private_function: true,
 *        private_variable_short: true,
 *        remove_r_s_n: true,
 *        ...
 *      }
 *
 * 扁平写法会先被套用，随后分组写法覆盖，因此两种写法混用时以分组写法为准。
 */

// 默认配置。
const { normalize_target } = require("./targets");

const BASE_OPTIONS = {
	compress: {
		// 删除未使用的局部函数、变量
		unused: true,
		// 同时处理顶层（全局）函数、变量
		toplevel: false,
		// 删除不可达代码
		dead_code: true,
		// 删除没有副作用的语句
		side_effects: true,
		// 合并相邻的 var / let / const 声明
		join_vars: true,
		// 把连续的表达式语句合并成逗号表达式
		sequences: true,
		// 合并只差返回值的 if
		if_return: true,
		// 布尔值化简
		booleans: true,
		// 赋值语句化简
		assignments: true,
		// 指令行去重（例如重复的 "use strict"）
		directives: true,
		// 循环化简
		loops: true,
		// switch 化简
		switches: true,
		// 内联只被调用一次、直接返回表达式的简单函数
		inline: true,
		// 用参数名替换 arguments[i]
		arguments: true,
		// 把作为回调传入的函数表达式改成箭头函数（可能被 new 调用的场景下不安全）
		arrows: false,
		// 把函数声明提升到作用域顶部
		hoist_funs: false,
		// 把顶层 var 声明提升并合并
		hoist_vars: false,
		// 把 undefined 换成 void 0（假定 undefined 未被覆盖）
		unsafe_undefined: false,
		// 数学运算的激进改写
		unsafe_math: false,
		// Array.prototype.xxx 改成 [].xxx
		unsafe_proto: false,
		// RegExp("...") 改成正则字面量
		unsafe_regexp: false,
		// 属性访问与对象字面量化简
		properties: true,
		// 删除空语句
		empty_statement: true,
		// 简化常量条件表达式 if / ?:
		conditionals: true,
		// 单次引用的常量变量直接内联
		inline_literals: true,
		// 单次引用的常量表达式内联
		collapse_vars: true,
		// 单次赋值、单次引用的变量传播
		reduce_vars: true,
		// 常量折叠
		evaluate: true,
		// 删除 debugger 语句
		drop_debugger: true,
		// 删除 console.* 调用
		drop_console: false,
		// 把属性读取视为无副作用
		pure_getters: false,
		// 保留未使用的函数参数
		keep_fargs: true,
		// 视为无副作用的函数名，可整句删除
		pure_funcs: [],
		// 压缩过程重复次数，重复处理通常可以得到更小的结果
		passes: 1,
		// 细粒度覆盖，null 表示跟随 unused / toplevel
		unused_functions: null,
		unused_variables: null,
		unused_toplevel_functions: null,
		unused_toplevel_variables: null
	},
	mangle: {
		// 局部变量名变短
		variables: true,
		// 函数名变短
		functions: true,
		// 顶层（全局）名称变短，默认关闭，避免影响其它脚本
		toplevel: false,
		// 保留类名
		keep_classnames: false,
		// 细粒度覆盖，null 表示跟随 toplevel
		toplevel_variables: null,
		toplevel_functions: null,
		// 不参与改名的名称（字符串或正则）
		reserved: [],
		// 属性名改写：false / true / { reserved, keep_quoted }
		properties: false
	},
	output: {
		// 美化输出
		beautify: false,
		// 注释输出策略：false / true / "all" / "some" / 正则
		comments: false,
		// 输出仅包含 ASCII 字符
		ascii_only: false,
		// 字符串引号风格：null / "single" / "double" / "backtick"
		quote_style: null,
		// 输出文件头内容
		preamble: "",
		// 转义 </script 便于直接嵌入 HTML
		inline_script: false,
		// 是否保留 shebang
		shebang: true,
		// 保留原始行号（便于调试）
		preserve_line: false,
		// 给单语句的 if/循环体加花括号
		braces: false,
		// 给对象键加引号
		quote_keys: false,
		// 保留对象键原有的引号
		keep_quoted_props: false,
		// 单行最大长度（0 表示不限制）
		max_line_len: 0,
		// max_line_len 的别名
		width: 0,
		// 立即执行函数外面再包一层括号
		wrap_iife: false,
		// 省略可以省略的分号
		semicolons: true,
		// 每行额外的缩进空格数
		indent_start: 0,
		// 初始缩进层级（每级 4 个空格）
		indent_level: 0
	},
	parse: {
		// script / module / unambiguous
		sourceType: "unambiguous",
		// 额外的解析插件，例如 ["jsx", "typescript"]
		plugins: [],
		// 是否允许顶层 return
		allowReturnOutsideFunction: false,
		// 把输入当成单个表达式解析
		expression: false
	},
	// 源码映射：false / true / { filename, url, root, source, includeSources, content }
	sourceMap: false,
	// 输出目标 ES 版本：es5 / es2015 ... es2022 / esnext
	target: "esnext",
	// 多次构建复用的名称缓存：{ vars: {}, props: {} }
	nameCache: null,
	// 是否收集逐项优化报告（默认开启）
	report: true,
	// 兼容旧版 IE8 的改名与输出处理
	ie8: false,
	// Safari 10/11 循环作用域兼容处理
	safari10: false,
	// Safari/WebKit 兼容处理
	webkit: false
};

// 扁平开关 -> 分组配置
const LEGACY_OPTIONS = {
	remove_unused_private_function: "compress.unused_functions",
	remove_unused_private_variable: "compress.unused_variables",
	remove_unused_global_function: "compress.unused_toplevel_functions",
	remove_unused_global_variable: "compress.unused_toplevel_variables",
	empty_statement: "compress.empty_statement",
	simplify_if_logical: "compress.conditionals",
	replace_ref_constant: "compress.inline_literals",
	fold_constant: "compress.evaluate",
	// 扁平开关 remove_r_s_n 对应 generate 的 compact
	remove_r_s_n: "output.beautify",
	// 扁平开关 remove_comment 对应是否删除注释
	remove_comment: "output.comments",
	global_variable_short: "mangle.toplevel_variables",
	global_function_short: "mangle.toplevel_functions",
	private_variable_short: "mangle.variables",
	private_function_short: "mangle.functions"
};

// 值为 true 表示"删除/关闭"，需要取反后再写入目标配置
const INVERTED_LEGACY_OPTIONS = new Set(["remove_r_s_n", "remove_comment"]);

// 各分组允许出现的键
const GROUP_KEYS = {
	compress: [
		"unused",
		"toplevel",
		"dead_code",
		"side_effects",
		"join_vars",
		"sequences",
		"if_return",
		"booleans",
		"assignments",
		"directives",
		"loops",
		"switches",
		"inline",
		"arguments",
		"arrows",
		"hoist_funs",
		"hoist_vars",
		"unsafe_undefined",
		"unsafe_math",
		"unsafe_proto",
		"unsafe_regexp",
		"properties",
		"empty_statement",
		"conditionals",
		"inline_literals",
		"collapse_vars",
		"reduce_vars",
		"evaluate",
		"drop_debugger",
		"drop_console",
		"pure_getters",
		"keep_fargs",
		"pure_funcs",
		"passes",
		"unused_functions",
		"unused_variables",
		"unused_toplevel_functions",
		"unused_toplevel_variables"
	],
	mangle: ["variables", "functions", "toplevel", "keep_classnames", "toplevel_variables", "toplevel_functions", "reserved", "properties"],
	output: ["beautify", "comments", "ascii_only", "quote_style", "preamble", "inline_script", "shebang", "preserve_line", "braces", "quote_keys", "keep_quoted_props", "max_line_len", "width", "wrap_iife", "semicolons", "indent_start", "indent_level"],
	parse: ["sourceType", "plugins", "allowReturnOutsideFunction", "expression"]
};

// 允许写在最外层（与分组并列）的简写项
const TOP_LEVEL_ALIASES = new Set([
	"comments",
	"beautify",
	"ascii_only",
	"quote_style",
	"preamble",
	"inline_script",
	"shebang",
	"preserve_line",
	"braces",
	"quote_keys",
	"keep_quoted_props",
	"max_line_len",
	"width",
	"toplevel",
	"reserved",
	"sourceType",
	"plugins",
	"allowReturnOutsideFunction",
	"expression",
	"sourceMap",
	"nameCache",
	"report",
	"ie8",
	"safari10",
	"webkit",
	"target"
]);

// 允许用 null 表示"跟随上层开关"的布尔项
const NULLABLE_BOOLEAN_KEYS = new Set([
	"unused_functions",
	"unused_variables",
	"unused_toplevel_functions",
	"unused_toplevel_variables",
	"toplevel_variables",
	"toplevel_functions"
]);

const SOURCE_TYPES = new Set(["script", "module", "unambiguous"]);
const QUOTE_STYLES = new Map([
	[0, "double"],
	[1, "single"],
	[2, "double"],
	[3, "single"],
	["0", "double"],
	["1", "single"],
	["2", "double"],
	["3", "single"],
	["double", "double"],
	["single", "single"],
	["backtick", "backtick"]
]);

/**
 * 归一化选项。
 * @param {Object} [input] 用户传入的选项
 * @returns {{options: Object, warnings: string[]}}
 */
function normalize_options(input) {
	const warnings = [];
	const raw = input === undefined || input === null ? {} : input;

	if (typeof raw !== "object" || Array.isArray(raw)) {
		throw new TypeError("options 必须是一个对象。");
	}

	const options = {
		compress: Object.assign({}, BASE_OPTIONS.compress, { pure_funcs: [] }),
		mangle: Object.assign({}, BASE_OPTIONS.mangle, { reserved: [] }),
		output: Object.assign({}, BASE_OPTIONS.output),
		parse: Object.assign({}, BASE_OPTIONS.parse, { plugins: [] }),
		sourceMap: false,
		nameCache: null,
		report: true,
		target: "esnext",
		ie8: false,
		safari10: false,
		webkit: false
	};

	apply_legacy_options(raw, options);
	apply_groups(raw, options, warnings);
	apply_top_level_aliases(raw, options);
	check_unknown_keys(raw, warnings);
	finalize_options(options);

	return { options, warnings };
}

// -=[ 扁平写法 ]- 开始 //

function apply_legacy_options(raw, options) {
	const flags = {};

	for (const key of Object.keys(raw)) {
		if (!Object.prototype.hasOwnProperty.call(LEGACY_OPTIONS, key)) continue;

		const target = LEGACY_OPTIONS[key];
		let value = to_bool(raw[key], key);
		if (INVERTED_LEGACY_OPTIONS.has(key)) value = !value;

		// 多个扁平开关可能指向同一个分组键，只要其中任意一个为 true 就开启。
		if (flags[target] === undefined) {
			flags[target] = value;
		} else {
			flags[target] = flags[target] || value;
		}
	}

	for (const target of Object.keys(flags)) {
		const dot = target.indexOf(".");
		const group = target.slice(0, dot);
		const key = target.slice(dot + 1);
		options[group][key] = flags[target];
	}
}

// -=[ 扁平写法 ]- 结束 //

// -=[ 分组写法 ]- 开始 //

function apply_groups(raw, options, warnings) {
	for (const group of Object.keys(GROUP_KEYS)) {
		if (!(group in raw)) continue;

		const value = raw[group];

		// compress: false / mangle: false 表示整体关闭
		if (value === false) {
			if (group === "compress" || group === "mangle") {
				disable_group(options, group);
			}
			continue;
		}

		// compress: true / mangle: true 表示使用默认值
		if (value === true || value === undefined || value === null) continue;

		if (typeof value !== "object" || Array.isArray(value)) {
			throw new TypeError(`options.${group} 必须是对象或布尔值。`);
		}

		for (const key of Object.keys(value)) {
			if (GROUP_KEYS[group].indexOf(key) === -1) {
				warnings.push(`忽略未知选项：${group}.${key}`);
				continue;
			}

			const item = value[key];

			// 未指定（undefined）时保持默认值；可空布尔项允许用 null 表示"跟随上层开关"
			if (item === undefined) continue;
			if (item === null && !NULLABLE_BOOLEAN_KEYS.has(key)) continue;

			options[group][key] = coerce_group_value(group, key, item);
		}
	}
}

function coerce_group_value(group, key, value) {
	if (key === "reserved") return to_name_patterns(value, `${group}.${key}`);
	if (key === "plugins") return to_string_list(value, `${group}.${key}`);
	if (key === "pure_funcs") return to_string_list(value, `${group}.${key}`);
	if (key === "sourceType") return to_source_type(value);
	if (key === "passes") return to_positive_int(value, `${group}.${key}`);
	if (key === "max_line_len" || key === "width" || key === "indent_start" || key === "indent_level") {
		return to_non_negative_int(value, `${group}.${key}`);
	}
	if (key === "properties") return to_properties_option(value);
	if (key === "comments") return to_comments_option(value);
	if (key === "quote_style") return to_quote_style(value);
	if (key === "preamble") return to_text(value, `${group}.${key}`);
	if (NULLABLE_BOOLEAN_KEYS.has(key)) {
		if (value === null) return null;
		return to_bool(value, `${group}.${key}`);
	}
	return to_bool(value, `${group}.${key}`);
}

function disable_group(options, group) {
	const target = options[group];
	for (const key of GROUP_KEYS[group]) {
		// 非开关类型的项保持默认值
		if (key === "passes" || key === "pure_funcs" || key === "reserved" || key === "properties" || key === "comments" || key === "quote_style" || key === "preamble" || key === "keep_classnames") continue;
		target[key] = false;
	}
	if (group === "mangle") {
		target.reserved = [];
		target.properties = false;
	}
}

// -=[ 分组写法 ]- 结束 //

function apply_top_level_aliases(raw, options) {
	const has = (key) => raw[key] !== undefined && raw[key] !== null;

	if (has("comments")) options.output.comments = to_comments_option(raw.comments);
	if (has("beautify")) options.output.beautify = to_bool(raw.beautify, "beautify");
	if (has("ascii_only")) options.output.ascii_only = to_bool(raw.ascii_only, "ascii_only");
	if (has("quote_style")) options.output.quote_style = to_quote_style(raw.quote_style);
	if (has("preamble")) options.output.preamble = to_text(raw.preamble, "preamble");
	if (has("inline_script")) options.output.inline_script = to_bool(raw.inline_script, "inline_script");
	if (has("shebang")) options.output.shebang = to_bool(raw.shebang, "shebang");
	if (has("preserve_line")) options.output.preserve_line = to_bool(raw.preserve_line, "preserve_line");
	if (has("braces")) options.output.braces = to_bool(raw.braces, "braces");
	if (has("quote_keys")) options.output.quote_keys = to_bool(raw.quote_keys, "quote_keys");
	if (has("keep_quoted_props")) options.output.keep_quoted_props = to_bool(raw.keep_quoted_props, "keep_quoted_props");
	if (has("reserved")) options.mangle.reserved = to_name_patterns(raw.reserved, "reserved");
	if (has("plugins")) options.parse.plugins = to_string_list(raw.plugins, "plugins");
	if (has("sourceType")) options.parse.sourceType = to_source_type(raw.sourceType);
	if (has("allowReturnOutsideFunction")) {
		options.parse.allowReturnOutsideFunction = to_bool(raw.allowReturnOutsideFunction, "allowReturnOutsideFunction");
	}
	if (has("sourceMap")) options.sourceMap = to_source_map(raw.sourceMap);
	if (has("nameCache")) options.nameCache = to_object(raw.nameCache, "nameCache");
	if (has("report")) options.report = to_bool(raw.report, "report");
	if (has("ie8")) options.ie8 = to_bool(raw.ie8, "ie8");
	if (has("safari10")) options.safari10 = to_bool(raw.safari10, "safari10");
	if (has("webkit")) options.webkit = to_bool(raw.webkit, "webkit");
	if (has("target")) options.target = normalize_target(raw.target);

	// toplevel 同时作用于压缩与改名
	if (has("toplevel")) {
		const value = to_bool(raw.toplevel, "toplevel");
		options.compress.toplevel = value;
		options.mangle.toplevel = value;
	}

	// keep_fnames 等价于不改函数名
	if (has("keep_fnames")) {
		options.mangle.functions = !to_bool(raw.keep_fnames, "keep_fnames");
	}
}

function check_unknown_keys(raw, warnings) {
	for (const key of Object.keys(raw)) {
		if (key in GROUP_KEYS) continue;
		if (Object.prototype.hasOwnProperty.call(LEGACY_OPTIONS, key)) continue;
		if (TOP_LEVEL_ALIASES.has(key)) continue;
		if (key === "keep_fnames") continue;
		warnings.push(`忽略未知选项：${key}`);
	}
}

function finalize_options(options) {
	const compress = options.compress;
	compress.unused_functions = pick(compress.unused_functions, compress.unused);
	compress.unused_variables = pick(compress.unused_variables, compress.unused);
	compress.unused_toplevel_functions = pick(compress.unused_toplevel_functions, compress.toplevel);
	compress.unused_toplevel_variables = pick(compress.unused_toplevel_variables, compress.toplevel);

	const mangle = options.mangle;
	mangle.toplevel_variables = pick(mangle.toplevel_variables, mangle.toplevel);
	mangle.toplevel_functions = pick(mangle.toplevel_functions, mangle.toplevel);

	// 属性名改写统一成对象形式
	if (mangle.properties === true) {
		mangle.properties = { reserved: [], keep_quoted: true, regex: null };
	} else if (mangle.properties && typeof mangle.properties === "object") {
		mangle.properties = {
			reserved: to_name_patterns(mangle.properties.reserved || [], "mangle.properties.reserved"),
			keep_quoted: mangle.properties.keep_quoted === undefined ? true : to_bool(mangle.properties.keep_quoted, "mangle.properties.keep_quoted"),
			regex: to_regex(mangle.properties.regex, "mangle.properties.regex")
		};
	} else {
		mangle.properties = false;
	}

	// 源码映射统一成对象形式
	if (options.sourceMap === true) options.sourceMap = {};
	else if (!options.sourceMap) options.sourceMap = false;

	if (options.nameCache) {
		if (!options.nameCache.vars || typeof options.nameCache.vars !== "object") options.nameCache.vars = {};
		if (!options.nameCache.props || typeof options.nameCache.props !== "object") options.nameCache.props = {};
	}
}

function pick(value, fallback) {
	return value === null || value === undefined ? fallback : value;
}

// -=[ 取值转换 ]- 开始 //

function to_bool(value, name) {
	if (value === undefined || value === null) return false;
	if (typeof value === "boolean") return value;
	if (typeof value === "number") return value !== 0;
	if (typeof value === "string") {
		const text = value.trim().toLowerCase();
		if (text === "true" || text === "yes" || text === "on" || text === "1") return true;
		if (text === "false" || text === "no" || text === "off" || text === "0" || text === "") return false;
	}
	throw new TypeError(`选项 ${name} 需要布尔值，收到：${String(value)}`);
}

function to_text(value, name) {
	if (typeof value === "string") return value;
	throw new TypeError(`选项 ${name} 需要字符串，收到：${String(value)}`);
}

function to_object(value, name) {
	if (value && typeof value === "object" && !Array.isArray(value)) return value;
	throw new TypeError(`选项 ${name} 需要对象。`);
}

function to_string_list(value, name) {
	if (value === undefined || value === null) return [];
	if (Array.isArray(value)) return value.map((item) => String(item));
	if (typeof value === "string") {
		const text = value.trim();
		if (text === "") return [];
		// 允许用 JSON 数组写法
		if (text.startsWith("[")) {
			try {
				const parsed = JSON.parse(text);
				if (Array.isArray(parsed)) return parsed.map((item) => String(item));
			} catch (error) {
				// 按逗号分隔处理
			}
		}
		return text
			.split(",")
			.map((item) => item.trim())
			.filter((item) => item.length > 0);
	}
	throw new TypeError(`选项 ${name} 需要字符串或字符串数组，收到：${String(value)}`);
}

function to_name_patterns(value, name) {
	if (value === undefined || value === null) return [];

	const list = Array.isArray(value) ? value : String(value).split(",");
	const patterns = [];

	for (const item of list) {
		if (item instanceof RegExp) {
			patterns.push(item);
			continue;
		}
		const text = String(item).trim();
		if (text.length === 0) continue;
		if (text.startsWith("/") && text.lastIndexOf("/") > 0) {
			const end = text.lastIndexOf("/");
			try {
				patterns.push(new RegExp(text.slice(1, end), text.slice(end + 1)));
				continue;
			} catch (error) {
				throw new TypeError(`选项 ${name} 中的正则不合法：${text}`);
			}
		}
		if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(text)) {
			patterns.push(text);
			continue;
		}
		throw new TypeError(`选项 ${name} 中的名称不合法：${text}`);
	}

	return patterns;
}

function to_comments_option(value) {
	if (value === undefined || value === null) return false;
	if (typeof value === "boolean") return value;
	if (value instanceof RegExp) return value;
	if (typeof value === "string") {
		const text = value.trim();
		if (text === "all" || text === "some") return text;
		if (text === "true") return true;
		if (text === "false") return false;
		if (text.startsWith("/") && text.lastIndexOf("/") > 0) {
			const end = text.lastIndexOf("/");
			return new RegExp(text.slice(1, end), text.slice(end + 1));
		}
		throw new TypeError(`选项 comments 只能是布尔值、all、some 或正则，收到：${text}`);
	}
	throw new TypeError("选项 comments 只能是布尔值、all、some 或正则。");
}

function to_quote_style(value) {
	if (value === undefined || value === null) return null;
	const style = QUOTE_STYLES.get(typeof value === "string" ? value.trim().toLowerCase() : value);
	if (!style) throw new TypeError(`选项 quote_style 只能是 single、double 或 backtick，收到：${String(value)}`);
	return style;
}

function to_properties_option(value) {
	if (value === false || value === null || value === undefined) return false;
	if (value === true) return true;
	if (typeof value === "object" && !Array.isArray(value)) return value;
	throw new TypeError("选项 mangle.properties 只能是布尔值或对象。");
}

/**
 * 属性名过滤正则：支持 RegExp、"/pattern/flags" 或 "pattern" 字符串。
 */
function to_regex(value, name) {
	if (value === undefined || value === null || value === false) return null;
	if (value instanceof RegExp) return value;
	if (typeof value === "string") {
		const text = value.trim();
		let source = text;
		let flags = "";
		const match = /^\/([\s\S]*)\/([a-z]*)$/.exec(text);

		if (match) {
			source = match[1];
			flags = match[2];
		}

		try {
			return new RegExp(source, flags);
		} catch (error) {
			throw new TypeError(`选项 ${name} 不是合法的正则：${value}`);
		}
	}
	throw new TypeError(`选项 ${name} 需要是正则表达式或字符串。`);
}

function to_source_map(value) {
	if (value === false || value === null || value === undefined) return false;
	if (value === true) return {};
	if (typeof value !== "object" || Array.isArray(value)) {
		throw new TypeError("选项 sourceMap 只能是布尔值或对象。");
	}

	const map = {
		filename: value.filename === undefined ? null : to_text(value.filename, "sourceMap.filename"),
		url: value.url === undefined || value.url === false ? null : to_text(value.url, "sourceMap.url"),
		root: value.root === undefined ? null : to_text(value.root, "sourceMap.root"),
		source: value.source === undefined ? null : to_text(value.source, "sourceMap.source"),
		includeSources: value.includeSources === undefined ? true : to_bool(value.includeSources, "sourceMap.includeSources"),
		inline: value.inline === undefined ? false : to_bool(value.inline, "sourceMap.inline"),
		content: to_source_map_content(value.content)
	};

	return map;
}

/**
 * 输入 source map：对象、"inline" 或 JSON 字符串。
 */
function to_source_map_content(value) {
	if (value === undefined || value === null || value === false) return null;
	if (value === "inline") return "inline";
	if (typeof value === "object" && !Array.isArray(value)) return value;
	if (typeof value === "string") {
		const text = value.trim();
		if (text === "inline") return "inline";
		try {
			return JSON.parse(text);
		} catch (error) {
			throw new TypeError("sourceMap.content 需要是 source map 对象、JSON 字符串或 \"inline\"。");
		}
	}
	throw new TypeError("sourceMap.content 需要是 source map 对象、JSON 字符串或 \"inline\"。");
}

function to_source_type(value) {
	const type = String(value);
	if (!SOURCE_TYPES.has(type)) {
		throw new TypeError(`parse.sourceType 只能是 script、module 或 unambiguous，收到：${type}`);
	}
	return type;
}

function to_positive_int(value, name) {
	const number = Number(value);
	if (!Number.isFinite(number) || number < 1) {
		throw new TypeError(`选项 ${name} 需要正整数，收到：${String(value)}`);
	}
	return Math.floor(number);
}

function to_non_negative_int(value, name) {
	const number = Number(value);
	if (!Number.isFinite(number) || number < 0) {
		throw new TypeError(`选项 ${name} 需要非负整数，收到：${String(value)}`);
	}
	return Math.floor(number);
}

// -=[ 取值转换 ]- 结束 //

module.exports = {
	BASE_OPTIONS,
	LEGACY_OPTIONS,
	normalize_options,
	// 供其它模块复用
	to_bool,
	to_name_patterns,
	to_string_list
};
