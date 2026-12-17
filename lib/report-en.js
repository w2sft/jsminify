"use strict";

/*
 * English report/warning translator for the English distribution.
 * This only changes human-readable diagnostics; compression behavior is unchanged.
 */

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

module.exports = {
	translate_report,
	translate_warning
};
