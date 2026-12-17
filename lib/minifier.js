"use strict";

/*
 * JavaScript 代码压缩核心实现。
 *
 * 处理流程：
 *   解析源码 -> 字面量内联 -> 常量折叠 -> 条件表达式简化 -> 空语句删除
 *   -> 未使用函数/变量删除 -> 名称缩写 -> 生成代码
 *
 * 每个处理过程都做了语义安全判断（表达式副作用、变量提升、动态作用域、
 * 块级函数、导出名称等），单个过程出错只记录 warning，不影响整体输出。
 */

const parser = require("@babel/parser");
const traverse = require("@babel/traverse").default;
const generate = require("@babel/generator").default;
const t = require("@babel/types");

const { finalize_map, shift_map, shift_map_columns, extract_inline_map, strip_inline_map_comment } = require("./sourcemap");
const { wrap_lines, indent_lines, strip_semicolons } = require("./format");

// -=[ 短名称生成 ]- 开始 //
// 默认按字符使用频率排序，短名优先使用高频字符，便于 gzip 进一步压缩。
const DEFAULT_FIRST_CHARS = "etnrisouaflchpdvmgybwESxTNCkLAOM_DPHBjFIqRUzWXV$JKQGYZ";
const DEFAULT_REST_CHARS = DEFAULT_FIRST_CHARS + "0123456789";

/**
 * 根据源码中字符出现频率生成名称字母表。
 */
function build_alphabet(source) {
	const frequency = new Map();

	for (let index = 0; index < source.length; index++) {
		const char = source[index];
		if (/[A-Za-z0-9_$]/.test(char)) {
			frequency.set(char, (frequency.get(char) || 0) + 1);
		}
	}

	const sort_chars = (chars) =>
		chars
			.slice()
			.sort((a, b) => {
				const diff = (frequency.get(b) || 0) - (frequency.get(a) || 0);
				return diff !== 0 ? diff : a < b ? -1 : a > b ? 1 : 0;
			})
			.join("");

	const first = sort_chars(DEFAULT_FIRST_CHARS.split(""));
	const rest = sort_chars(DEFAULT_REST_CHARS.split(""));

	return {
		first: first.length > 0 ? first : DEFAULT_FIRST_CHARS,
		rest: rest.length > 0 ? rest : DEFAULT_REST_CHARS
	};
}

const DEFAULT_ALPHABET = {
	first: DEFAULT_FIRST_CHARS,
	rest: DEFAULT_REST_CHARS
};

// 虽然语法上能作为标识符，但作为变量名不安全或容易被误解的名称
const FORBIDDEN_NAMES = new Set([
	"arguments",
	"eval",
	"undefined",
	"NaN",
	"Infinity",
	"async",
	"await",
	"yield",
	"let",
	"static",
	"of",
	"as",
	"from",
	"get",
	"set",
	"target",
	"meta",
	"constructor",
	"prototype",
	"__proto__",
	"globalThis",
	"this",
	"super",
	"new",
	"typeof",
	"delete",
	"void",
	"in",
	"instanceof",
	"with",
	"debugger"
]);

/**
 * 由序号生成短名称：e、t、n、r ... e0、e1 ...
 */
function name_from_index(index, alphabet) {
	const chars = alphabet || DEFAULT_ALPHABET;
	let name = chars.first[index % chars.first.length];
	let rest = Math.floor(index / chars.first.length);

	while (rest > 0) {
		rest -= 1;
		name += chars.rest[rest % chars.rest.length];
		rest = Math.floor(rest / chars.rest.length);
	}

	return name;
}

function is_usable_name(name) {
	return t.isValidIdentifier(name) && !FORBIDDEN_NAMES.has(name);
}

/**
 * 从给定的名称池中分配一个短名。
 * taken 只增不减，因此可用游标跳过已经分配过的名称，避免每次都从 e 开始扫描。
 */
function allocate_name(taken, state) {
	for (;;) {
		const name = name_from_index(state.cursor++, state.alphabet);
		if (taken.has(name)) continue;
		if (!is_usable_name(name)) continue;
		taken.add(name);
		return name;
	}
}

// -=[ 短名称生成 ]- 结束 //

// -=[ 统计项 ]- 开始 //

function create_stats() {
	return {
		remove_unused_global_function: 0,
		remove_unused_private_function: 0,
		remove_unused_global_variable: 0,
		remove_unused_private_variable: 0,
		empty_statement: 0,
		simplify_if_logical: 0,
		replace_ref_constant: 0,
		fold_constant: 0,
		remove_r_s_n: 0,
		global_variable_short: 0,
		private_variable_short: 0,
		global_function_short: 0,
		private_function_short: 0,
		remove_comment: 0,
		drop_debugger: 0,
		drop_console: 0,
		dead_code: 0,
		side_effects: 0,
		join_vars: 0,
		sequences: 0,
		if_return: 0,
		booleans: 0,
		assignments: 0,
		directives: 0,
		loops: 0,
		switches: 0,
		hoist_funs: 0,
		hoist_vars: 0,
		unsafe_undefined: 0,
		unsafe_math: 0,
		unsafe_proto: 0,
		unsafe_regexp: 0,
		wrap_iife: 0,
		reduce_vars: 0,
		inline: 0,
		arguments: 0,
		arrows: 0,
		switch_if: 0,
		properties: 0,
		collapse_vars: 0,
		keep_fargs: 0,
		property_short: 0
	};
}

// -=[ 统计项 ]- 结束 //

// -=[ 公共工具 ]- 开始 //

/**
 * 判断一个表达式是否有副作用。
 * 有副作用的初始化表达式不能随变量声明一起删除。
 */
function is_side_effect_free(path) {
	if (!path || !path.node) return true;
	try {
		if (typeof path.isPure === "function") return path.isPure();
	} catch (e) {
		// 判断失败时按"有副作用"处理，保持安全
	}
	return false;
}

/**
 * 只有位于数组容器中的节点才能安全删除（删除后不会破坏 IfStatement 等单个语句位置）。
 */
function is_in_list(path) {
	return Array.isArray(path.container);
}

/**
 * 该节点是否位于 export 语句中，位于导出语句中的声明不能删除、不能改名。
 */
function is_exported(path) {
	return Boolean(path.findParent((parent) => parent.isExportDeclaration && parent.isExportDeclaration()));
}

/**
 * 收集所有导出名称，避免改名破坏对外接口。
 */
function collect_exported_names(ast) {
	const names = new Set();

	traverse(ast, {
		ExportNamedDeclaration(path) {
			const node = path.node;
			if (node.declaration) {
				const identifiers = t.getBindingIdentifiers(node.declaration);
				for (const name of Object.keys(identifiers)) names.add(name);
			}
			for (const spec of node.specifiers || []) {
				if (t.isExportSpecifier(spec) && t.isIdentifier(spec.local)) names.add(spec.local.name);
			}
		},
		ExportDefaultDeclaration(path) {
			const declaration = path.node.declaration;
			if (t.isIdentifier(declaration)) names.add(declaration.name);
			if (declaration && t.isIdentifier(declaration.id)) names.add(declaration.id.name);
		}
	});

	return names;
}

/**
 * 收集全程序用到的标识符名称。改名时生成的新名称不能与其中任何一个重复，
 * 这样即使父作用域与子作用域同时改名也不会出现名称冲突。
 */
function collect_taken_names(ast) {
	const names = new Set();

	traverse(ast, {
		Identifier(path) {
			if (path.isReferencedIdentifier() || path.isBindingIdentifier()) {
				names.add(path.node.name);
			}
		}
	});

	return names;
}

/**
 * 类名不参与改名，避免 class 内部引用与外部引用不一致。
 */
function collect_class_names(ast) {
	const names = new Set();

	traverse(ast, {
		Class(path) {
			if (path.node.id) names.add(path.node.id.name);
		}
	});

	return names;
}

/**
 * 存在 with 语句或直接调用 eval 时，作用域是动态的，
 * 此时删除变量、改名都会破坏代码，必须整体关闭这两项处理。
 */
function has_dynamic_scope(ast) {
	let found = false;

	traverse(ast, {
		WithStatement(path) {
			found = true;
			path.stop();
		},
		CallExpression(path) {
			if (t.isIdentifier(path.node.callee, { name: "eval" })) {
				found = true;
				path.stop();
			}
		}
	});

	return found;
}

/**
 * 重新计算作用域信息。
 * Babel 的 Scope 对象会按节点缓存，AST 被修改后必须重新 crawl，
 * 否则后面拿到的 binding 引用信息是旧的。
 */
function refresh_scopes(ast) {
	traverse(ast, {
		Program(path) {
			path.scope.crawl();
			path.stop();
		}
	});
}

/**
 * 单个处理过程出错时只记录 warning，不中断整体压缩。
 */
function run_safely(label, ctx, handler) {
	try {
		handler();
	} catch (error) {
		ctx.warnings.push(`${label}：${error && error.message ? error.message : String(error)}`);
	}
}

/**
 * 记录一条优化明细（仅在 options.report 开启时收集）。
 */
function report(ctx, message) {
	if (!ctx || !ctx.options || !ctx.options.report) return;
	ctx.reports.push(message);
}

// -=[ 公共工具 ]- 结束 //

// -=[ 变量初始化时机判断 ]- 开始 //
// 把变量的值当成常量使用（内联字面量、常量折叠、条件简化）之前，
// 必须确认执行到引用位置时变量已经完成初始化，否则会改变运行结果。例如：
//   console.log(a); var a = 1;              // 原代码输出 undefined
//   f(); var a = 1; function f(){ return a; } // 原代码返回 undefined
//   if (cond) { var a = true; } if (a) {}   // cond 为假时 a 还是 undefined

/**
 * 引用位置能否保证变量已经初始化。
 */
function is_binding_value_established(reference, binding) {
	if (!binding) return false;

	// 参数、函数表达式自身的名字在进入作用域时就已初始化
	if (binding.kind === "param" || binding.kind === "local") return true;
	// 函数声明会被提升
	if (binding.path && binding.path.isFunctionDeclaration()) return true;

	if (!binding.path || !t.isVariableDeclarator(binding.path.node)) return false;

	const declarator = binding.path;

	// var 声明可能位于条件分支中，不能保证一定执行过
	if (binding.kind === "var" && !is_declaration_unconditional(declarator)) return false;

	return is_reference_after_declaration(reference, declarator);
}

/**
 * 声明是否位于一定会执行的位置（Program 顶层或函数体顶层）。
 */
function is_declaration_unconditional(declarator) {
	const declaration = declarator.parentPath;
	if (!declaration || !declaration.isVariableDeclaration()) return false;

	const parent = declaration.parentPath;
	if (!parent) return false;
	if (parent.isProgram()) return true;
	if (parent.isBlockStatement() && parent.parentPath && parent.parentPath.isFunction()) return true;

	return false;
}

/**
 * 引用在源码位置上位于声明之后，并且不会因为函数提升而在声明之前执行。
 */
function is_reference_after_declaration(reference, declarator) {
	const reference_start = reference.node.start;
	const declaration_end = declarator.node.end;

	if (typeof reference_start !== "number" || typeof declaration_end !== "number") return false;
	if (reference_start < declaration_end) return false;

	const enclosing_function = reference.getFunctionParent && reference.getFunctionParent();

	// 直接位于顶层语句中，按顺序执行
	if (!enclosing_function) return true;

	// 引用与声明在同一个函数里，函数内部按顺序执行
	const declaration_function = declarator.getFunctionParent && declarator.getFunctionParent();
	if (declaration_function && declaration_function.node === enclosing_function.node) return true;

	// 外层函数定义在声明之前，可能在声明执行前被调用
	if (enclosing_function.node.start < declaration_end) return false;

	// 函数表达式、箭头函数在定义位置求值，位于声明之后就一定在初始化之后
	if (!enclosing_function.isFunctionDeclaration()) return true;

	// 函数声明会被提升，若声明之前就有人引用该函数，则可能在初始化之前执行
	const name = enclosing_function.node.id && enclosing_function.node.id.name;
	if (!name) return true;

	const function_binding = find_function_binding(enclosing_function, name);
	if (!function_binding) return true;

	for (const function_reference of function_binding.referencePaths) {
		const start = function_reference.node && function_reference.node.start;
		if (typeof start === "number" && start < declaration_end) return false;
	}

	return true;
}

/**
 * 表达式内部所有被引用的变量，在执行到该表达式时是否都已初始化。
 */
function is_expression_safe_to_evaluate(path, ctx) {
	let safe = true;

	const check = (reference) => {
		if (!safe) return;
		if (!reference.isReferencedIdentifier || !reference.isReferencedIdentifier()) return;

		const binding = reference.scope.getBinding(reference.node.name);
		// 全局变量不在本文件作用域内，evaluate 一般也不会给出确定值
		if (!binding) return;

		// 脚本的顶层变量是全局变量，可能被其它脚本修改，默认不按常量处理
		if (ctx && ctx.ast && is_toplevel_script_binding(binding, ctx.ast) && !ctx.options.compress.toplevel) {
			safe = false;
			return;
		}

		if (!is_binding_value_established(reference, binding)) safe = false;
	};

	if (path.isReferencedIdentifier && path.isReferencedIdentifier()) check(path);
	path.traverse({ Identifier: check });

	return safe;
}

// -=[ 变量初始化时机判断 ]- 结束 //

// -=[ 通用判断 ]- 开始 //

/**
 * 删除语句节点：位于语句列表中直接删除，否则替换为空语句。
 */
function remove_statement(path) {
	if (!path || path.removed) return;

	if (is_in_list(path)) {
		path.remove();
		return;
	}

	path.replaceWith(t.emptyStatement());
}

/**
 * 语句是否会让当前语句列表的后续代码不可达。
 */
function is_abrupt_statement(path) {
	return path.isReturnStatement() || path.isThrowStatement() || path.isBreakStatement() || path.isContinueStatement();
}

/**
 * 生成只声明、不赋值的变量声明（保留提升语义）。
 * const 无初始化不合法，因此降级为 let。
 */
function build_bare_declaration(node) {
	const kind = node.kind === "const" ? "let" : node.kind;
	const declarators = [];

	for (const declarator of node.declarations) {
		for (const name of Object.keys(t.getBindingIdentifiers(declarator.id))) {
			declarators.push(t.variableDeclarator(t.identifier(name)));
		}
	}

	return t.variableDeclaration(kind, declarators);
}

/**
 * 是否是常量表达式（求值不依赖运行时状态，可以安全搬家）。
 */
function is_constant_expression(node) {
	if (!node) return false;

	switch (node.type) {
		case "StringLiteral":
		case "NumericLiteral":
		case "BooleanLiteral":
		case "NullLiteral":
		case "BigIntLiteral":
		case "RegExpLiteral":
		case "DecimalLiteral":
			return true;
		case "TemplateLiteral":
			return node.expressions.every(is_constant_expression);
		case "ArrayExpression":
			return node.elements.every((element) => element === null || is_constant_expression(element));
		case "ObjectExpression":
			return node.properties.every(
				(property) =>
					t.isObjectProperty(property) &&
					!property.computed &&
					(t.isIdentifier(property.key) || t.isStringLiteral(property.key) || t.isNumericLiteral(property.key)) &&
					is_constant_expression(property.value)
			);
		case "UnaryExpression":
			if (["-", "+", "!", "~", "void"].indexOf(node.operator) === -1) return false;
			return is_constant_expression(node.argument);
		case "BinaryExpression":
		case "LogicalExpression":
			return is_constant_expression(node.left) && is_constant_expression(node.right);
		case "ConditionalExpression":
			return is_constant_expression(node.test) && is_constant_expression(node.consequent) && is_constant_expression(node.alternate);
		default:
			return false;
	}
}

const PURE_ANNOTATION = /#__PURE__|#__INLINE__|@__PURE__/;

/**
 * 节点上是否有 "#__PURE__" 之类的纯调用注解。
 */
function has_pure_annotation(node) {
	if (!node) return false;

	const comments = [];
	if (node.leadingComments) comments.push.apply(comments, node.leadingComments);
	if (node.innerComments) comments.push.apply(comments, node.innerComments);

	for (const comment of comments) {
		if (comment && comment.value && PURE_ANNOTATION.test(comment.value)) return true;
	}

	return false;
}

/**
 * 取函数调用的完整名称，例如 console.log、Math.floor。
 */
function callee_name(node) {
	if (!node) return null;
	if (t.isIdentifier(node)) return node.name;

	if (t.isMemberExpression(node) || node.type === "OptionalMemberExpression") {
		if (node.computed || !t.isIdentifier(node.property)) return null;
		const object_name = callee_name(node.object);
		return object_name ? `${object_name}.${node.property.name}` : null;
	}

	return null;
}

/**
 * 表达式能否整体删除（没有可观察的副作用）。
 */
function is_pure_expression(path, ctx) {
	if (!path || !path.node) return true;

	// 属性读取是否算无副作用由 pure_getters 决定（读取 null 的属性会抛错）
	if (path.isMemberExpression() || path.node.type === "OptionalMemberExpression") {
		return ctx.options.compress.pure_getters ? is_side_effect_free(path) : false;
	}

	if (is_side_effect_free(path)) return true;

	if (path.isCallExpression()) {
		if (has_pure_annotation(path.node) || has_pure_annotation(path.parentPath && path.parentPath.node)) return true;
		const name = callee_name(path.node.callee);
		if (name && ctx.options.compress.pure_funcs.indexOf(name) !== -1) return true;
	}

	return false;
}

/**
 * 函数体是否用到了 arguments（包括内层函数之外的引用）。
 */
function function_uses_arguments(function_path) {
	let used = false;

	function_path.get("body").traverse({
		Function(path) {
			// 箭头函数没有自己的 arguments，其中的 arguments 属于外层函数
			if (!path.isArrowFunctionExpression()) path.skip();
		},
		Identifier(path) {
			if (path.node.name !== "arguments") return;
			if (!path.isReferencedIdentifier()) return;
			const binding = path.scope.getBinding("arguments");
			if (!binding) {
				used = true;
				path.stop();
			}
		}
	});

	return used;
}

/**
 * 是否为合法的属性名（允许关键字，例如 default）。
 */
function is_identifier_name(name) {
	return typeof name === "string" && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name);
}

/**
 * 名称是否命中保留名单（字符串或正则）。
 */
function matches_reserved(name, patterns) {
	if (!patterns) return false;

	for (const pattern of patterns) {
		if (pattern instanceof RegExp) {
			pattern.lastIndex = 0;
			if (pattern.test(name)) return true;
		} else if (pattern === name) {
			return true;
		}
	}

	return false;
}

// -=[ 通用判断 ]- 结束 //

// -=[ 压缩处理：删除 debugger ]- 开始 //

function drop_debugger_statements(ast, ctx) {
	if (!ctx.options.compress.drop_debugger) return;

	traverse(ast, {
		DebuggerStatement(path) {
			remove_statement(path);
			ctx.stats.drop_debugger++;
			report(ctx, "删除 debugger 语句");
		}
	});
}

// -=[ 压缩处理：删除 debugger ]- 结束 //

// -=[ 压缩处理：删除 console 调用 ]- 开始 //

function drop_console_calls(ast, ctx) {
	if (!ctx.options.compress.drop_console) return;

	traverse(ast, {
		CallExpression(path) {
			const callee = path.node.callee;
			if (!t.isMemberExpression(callee) || !t.isIdentifier(callee.object, { name: "console" })) return;
			// console 被局部变量遮蔽时不做处理
			if (path.scope.getBinding("console")) return;

			path.replaceWith(t.unaryExpression("void", t.numericLiteral(0)));
			ctx.stats.drop_console++;
			report(ctx, `删除 console 调用：${callee_name(callee) || "console"}`);
		}
	});
}

// -=[ 压缩处理：删除 console 调用 ]- 结束 //

// -=[ 压缩处理：删除不可达代码 ]- 开始 //

function remove_dead_code(ast, ctx) {
	if (!ctx.options.compress.dead_code) return;

	traverse(ast, {
		"Program|BlockStatement"(path) {
			cut_dead_statements(path.get("body"), ctx);
		},
		SwitchCase(path) {
			cut_dead_statements(path.get("consequent"), ctx);
		}
	});
}

function cut_dead_statements(list, ctx) {
	let cut_index = -1;

	for (let index = 0; index < list.length; index++) {
		if (is_abrupt_statement(list[index])) {
			cut_index = index;
			break;
		}
	}

	if (cut_index === -1) return;

	let removed = 0;

	for (let index = list.length - 1; index > cut_index; index--) {
		const statement = list[index];

		// 提升到作用域顶部的声明要保留
		if (statement.isFunctionDeclaration() || statement.isClassDeclaration()) continue;

		if (statement.isVariableDeclaration()) {
			statement.replaceWith(build_bare_declaration(statement.node));
			ctx.stats.dead_code++;
			removed++;
			continue;
		}

		statement.remove();
		ctx.stats.dead_code++;
		removed++;
	}

	if (removed > 0) report(ctx, `删除不可达代码：${removed} 条语句`);
}

// -=[ 压缩处理：删除不可达代码 ]- 结束 //

// -=[ 压缩处理：删除无副作用的语句 ]- 开始 //

function remove_side_effect_free_statements(ast, ctx) {
	if (!ctx.options.compress.side_effects) return;

	traverse(ast, {
		ExpressionStatement(path) {
			// 表达式模式下唯一的语句要保留
			if (ctx.expression_mode && path.parentPath.isProgram()) return;

			const expression = path.get("expression");
			if (!is_pure_expression(expression, ctx)) return;

			remove_statement(path);
			ctx.stats.side_effects++;
			report(ctx, "删除无副作用的语句");
		}
	});
}

// -=[ 压缩处理：删除无副作用的语句 ]- 结束 //

// -=[ 压缩处理：布尔值化简 ]- 开始 //

function simplify_booleans(ast, ctx) {
	if (!ctx.options.compress.booleans) return;

	traverse(ast, {
		BooleanLiteral(path) {
			path.replaceWith(t.unaryExpression("!", t.numericLiteral(path.node.value ? 0 : 1)));
			ctx.stats.booleans++;
		},

		ConditionalExpression(path) {
			const consequent = path.node.consequent;
			const alternate = path.node.alternate;

			if (!t.isBooleanLiteral(consequent) || !t.isBooleanLiteral(alternate)) return;
			if (consequent.value === alternate.value) return;

			if (consequent.value) {
				path.replaceWith(t.unaryExpression("!", t.unaryExpression("!", path.node.test)));
			} else {
				path.replaceWith(t.unaryExpression("!", path.node.test));
			}

			ctx.stats.booleans++;
		}
	});
}

// -=[ 压缩处理：布尔值化简 ]- 结束 //

// -=[ 压缩处理：赋值化简 ]- 开始 //

const COMPOUND_ASSIGNMENT_OPERATORS = {
	"+": "+=",
	"-": "-=",
	"*": "*=",
	"/": "/=",
	"%": "%=",
	"**": "**=",
	"&": "&=",
	"|": "|=",
	"^": "^=",
	"<<": "<<=",
	">>": ">>=",
	">>>": ">>>="
};

function simplify_assignments(ast, ctx) {
	if (!ctx.options.compress.assignments) return;

	traverse(ast, {
		AssignmentExpression(path) {
			const node = path.node;
			if (node.operator !== "=") return;
			if (!t.isIdentifier(node.left) || !t.isBinaryExpression(node.right)) return;

			const binary = node.right;
			if (!t.isIdentifier(binary.left) || binary.left.name !== node.left.name) return;

			const compound = COMPOUND_ASSIGNMENT_OPERATORS[binary.operator];
			if (!compound) return;

			node.operator = compound;
			node.right = binary.right;
			ctx.stats.assignments++;
		}
	});
}

// -=[ 压缩处理：赋值化简 ]- 结束 //

// -=[ 压缩处理：指令行去重 ]- 开始 //

function simplify_directives(ast, ctx) {
	if (!ctx.options.compress.directives) return;

	traverse(ast, {
		"Program|BlockStatement"(path) {
			const directives = path.node.directives;
			if (!directives || directives.length === 0) return;

			const outer_strict = has_outer_strict(path);
			const seen = new Set();
			const kept = [];

			for (const directive of directives) {
				const value = directive.value && directive.value.value;
				if (typeof value !== "string") {
					kept.push(directive);
					continue;
				}

				if (value === "use strict" && outer_strict) {
					ctx.stats.directives++;
					continue;
				}

				if (seen.has(value)) {
					ctx.stats.directives++;
					continue;
				}

				seen.add(value);
				kept.push(directive);
			}

			if (kept.length !== directives.length) path.node.directives = kept;
		}
	});
}

/**
 * 外层作用域是否已经是严格模式。
 */
function has_outer_strict(path) {
	let current = path.parentPath;

	while (current) {
		const node = current.node;
		if (!node) break;

		if (node.type === "Program" && node.sourceType === "module") return true;
		if (node.type === "ClassBody") return true;
		if (node.directives && node.directives.some((directive) => directive.value && directive.value.value === "use strict")) return true;

		current = current.parentPath;
	}

	return false;
}

// -=[ 压缩处理：指令行去重 ]- 结束 //

// -=[ 压缩处理：函数声明提升 ]- 开始 //

function hoist_function_declarations(ast, ctx) {
	if (!ctx.options.compress.hoist_funs) return;

	traverse(ast, {
		"Program|BlockStatement"(path) {
			// 只处理 Program 和函数体，块内的函数声明有 Annex B 语义
			if (path.isBlockStatement() && !(path.parentPath && path.parentPath.isFunction())) return;

			const body = path.node.body;
			if (!body || body.length < 2) return;

			const functions = [];
			const others = [];

			for (const statement of body) {
				if (t.isFunctionDeclaration(statement)) functions.push(statement);
				else others.push(statement);
			}

			if (functions.length === 0) return;
			// 已经在最前面就不用动
			const already_hoisted = body.slice(0, functions.length).every((statement) => t.isFunctionDeclaration(statement));
			if (already_hoisted) return;

			path.node.body = functions.concat(others);
			ctx.stats.hoist_funs++;
			report(ctx, `函数声明提升：${functions.length} 个`);
		}
	});
}

// -=[ 压缩处理：函数声明提升 ]- 结束 //

// -=[ 压缩处理：变量声明提升 ]- 开始 //

function hoist_variable_declarations(ast, ctx) {
	if (!ctx.options.compress.hoist_vars) return;

	traverse(ast, {
		"Program|BlockStatement"(path) {
			// 只处理 Program 和函数体
			if (path.isBlockStatement() && !(path.parentPath && path.parentPath.isFunction())) return;

			hoist_scope_variables(path, ctx);
		}
	});
}

function hoist_scope_variables(scope_path, ctx) {
	const declarations = [];

	// 收集当前作用域内的 var 声明（跳过嵌套函数、类；箭头函数没有自己的 var 作用域）
	scope_path.traverse({
		Function(inner) {
			if (!inner.isArrowFunctionExpression()) inner.skip();
		},
		Class(inner) {
			inner.skip();
		},
		VariableDeclaration(declaration) {
			if (declaration.node.kind !== "var") return;
			if (declaration.node.extra && declaration.node.extra.hoisted_vars) return;
			declarations.push(declaration);
		}
	});

	if (declarations.length === 0) return;

	const names = [];
	const pending = [];

	for (const declaration of declarations) {
		if (is_exported(declaration)) continue;

		const declarators = declaration.node.declarations;
		if (!declarators.every((declarator) => t.isIdentifier(declarator.id))) continue;

		let mode = "statement";

		if (declaration.parentPath.isForXStatement() && declaration.key === "left") {
			mode = "left";
		} else if (declaration.parentPath.isForStatement() && declaration.key === "init") {
			mode = "init";
		}

		pending.push({ declaration: declaration, mode: mode });

		for (const declarator of declarators) names.push(declarator.id.name);
	}

	if (names.length === 0) return;

	for (const item of pending) {
		const declarators = item.declaration.node.declarations;

		if (item.mode === "left") {
			const only = declarators[0];
			// 带初始化的 for-in 属于历史写法，保持原样
			if (!only || only.init) continue;

			item.declaration.replaceWith(t.identifier(only.id.name));
			continue;
		}

		const assignments = declarators
			.filter((declarator) => declarator.init)
			.map((declarator) => t.assignmentExpression("=", t.cloneNode(declarator.id, true), declarator.init));

		if (item.mode === "init") {
			if (assignments.length === 0) {
				item.declaration.remove();
			} else if (assignments.length === 1) {
				item.declaration.replaceWith(assignments[0]);
			} else {
				item.declaration.replaceWith(t.sequenceExpression(assignments));
			}
			continue;
		}

		if (assignments.length === 0) {
			remove_statement(item.declaration);
		} else if (assignments.length === 1) {
			item.declaration.replaceWith(t.expressionStatement(assignments[0]));
		} else {
			item.declaration.replaceWith(t.expressionStatement(t.sequenceExpression(assignments)));
		}
	}

	const declaration = t.variableDeclaration(
		"var",
		names.map((name) => t.variableDeclarator(t.identifier(name)))
	);
	declaration.extra = { hoisted_vars: true };

	scope_path.unshiftContainer("body", declaration);

	ctx.stats.hoist_vars++;
	report(ctx, `变量声明提升：${names.length} 个`);
}

// -=[ 压缩处理：变量声明提升 ]- 结束 //

// -=[ 压缩处理：undefined 替换 ]- 开始 //

function replace_undefined_references(ast, ctx) {
	if (!ctx.options.compress.unsafe_undefined) return;

	traverse(ast, {
		Identifier(path) {
			if (path.node.name !== "undefined") return;
			if (!path.isReferencedIdentifier()) return;
			// 被局部变量遮蔽时不能替换
			if (path.scope.getBinding("undefined")) return;

			const parent = path.parentPath;
			if (parent) {
				if (parent.isObjectProperty() && parent.node.shorthand) return;
				if (parent.isExportSpecifier() || parent.isImportSpecifier() || parent.isImportDefaultSpecifier() || parent.isImportNamespaceSpecifier()) return;
			}

			path.replaceWith(t.unaryExpression("void", t.numericLiteral(0)));
			ctx.stats.unsafe_undefined++;
			report(ctx, "undefined 替换为 void 0");
		}
	});
}

// -=[ 压缩处理：undefined 替换 ]- 结束 //

// -=[ 压缩处理：unsafe 数学运算 ]- 开始 //

function apply_unsafe_math(ast, ctx) {
	if (!ctx.options.compress.unsafe_math) return;

	traverse(ast, {
		CallExpression(path) {
			const callee = path.node.callee;
			if (!t.isMemberExpression(callee) || callee.computed) return;
			if (!t.isIdentifier(callee.object, { name: "Math" }) || !t.isIdentifier(callee.property, { name: "pow" })) return;
			if (path.scope.getBinding("Math")) return;
			if (path.node.arguments.length !== 2) return;

			const base = path.node.arguments[0];
			const exponent = path.node.arguments[1];
			if (!t.isNumericLiteral(exponent)) return;
			if (exponent.value !== 2 && exponent.value !== 3) return;
			if (!is_simple_math_operand(base)) return;

			const factors = [];
			for (let index = 0; index < exponent.value; index++) factors.push(t.cloneNode(base, true));

			path.replaceWith(factors.reduce((left, right) => t.binaryExpression("*", left, right)));
			ctx.stats.unsafe_math++;
			report(ctx, `unsafe_math：Math.pow(x, ${exponent.value}) 改为乘法`);
		},

		BinaryExpression(path) {
			if (path.node.operator !== "**") return;
			if (!t.isNumericLiteral(path.node.right) || path.node.right.value !== 2) return;
			if (!is_simple_math_operand(path.node.left)) return;

			path.replaceWith(t.binaryExpression("*", t.cloneNode(path.node.left, true), t.cloneNode(path.node.left, true)));
			ctx.stats.unsafe_math++;
			report(ctx, "unsafe_math：x ** 2 改为 x * x");
		}
	});
}

/**
 * 重复求值也安全的数学运算对象（标识符或字面量）。
 */
function is_simple_math_operand(node) {
	return t.isIdentifier(node) || t.isLiteral(node);
}

// -=[ 压缩处理：unsafe 数学运算 ]- 结束 //

// -=[ 压缩处理：unsafe 原型方法改写 ]- 开始 //

// Array.prototype 上允许改写成 [] 形式的常用方法
const ARRAY_PROTOTYPE_METHODS = new Set([
	"at",
	"concat",
	"copyWithin",
	"entries",
	"every",
	"fill",
	"filter",
	"find",
	"findIndex",
	"flat",
	"flatMap",
	"forEach",
	"includes",
	"indexOf",
	"join",
	"keys",
	"lastIndexOf",
	"map",
	"pop",
	"push",
	"reduce",
	"reduceRight",
	"reverse",
	"shift",
	"slice",
	"some",
	"sort",
	"splice",
	"unshift",
	"values"
]);

function apply_unsafe_proto(ast, ctx) {
	if (!ctx.options.compress.unsafe_proto) return;

	traverse(ast, {
		MemberExpression(path) {
			const node = path.node;

			if (node.computed || !t.isIdentifier(node.property)) return;
			if (!ARRAY_PROTOTYPE_METHODS.has(node.property.name)) return;

			const object = node.object;
			if (!t.isMemberExpression(object) || object.computed) return;
			if (!t.isIdentifier(object.object, { name: "Array" })) return;
			if (!t.isIdentifier(object.property, { name: "prototype" })) return;
			if (path.scope.getBinding("Array")) return;

			path.replaceWith(t.memberExpression(t.arrayExpression([]), t.identifier(node.property.name)));
			ctx.stats.unsafe_proto++;
			report(ctx, `unsafe_proto：Array.prototype.${node.property.name} 改为 [].${node.property.name}`);
		}
	});
}

// -=[ 压缩处理：unsafe 原型方法改写 ]- 结束 //

// -=[ 压缩处理：unsafe 正则构造改写 ]- 开始 //

const REGEXP_FLAGS = /^[dgimsuvy]*$/;

function apply_unsafe_regexp(ast, ctx) {
	if (!ctx.options.compress.unsafe_regexp) return;

	traverse(ast, {
		"CallExpression|NewExpression"(path) {
			const node = path.node;

			if (!t.isIdentifier(node.callee, { name: "RegExp" })) return;
			if (path.scope.getBinding("RegExp")) return;
			if (node.arguments.length === 0 || node.arguments.length > 2) return;

			const pattern = node.arguments[0];
			const flags = node.arguments[1];

			if (!t.isStringLiteral(pattern)) return;
			if (flags && !t.isStringLiteral(flags)) return;

			const pattern_text = pattern.value;
			const flags_text = flags ? flags.value : "";

			// 正则字面量无法直接表达空模式、斜杠和换行
			if (pattern_text.length === 0) return;
			if (pattern_text.indexOf("/") !== -1) return;
			if (pattern_text.indexOf("\n") !== -1 || pattern_text.indexOf("\r") !== -1) return;
			if (!REGEXP_FLAGS.test(flags_text)) return;
			if (new Set(flags_text.split("")).size !== flags_text.length) return;

			try {
				new RegExp(pattern_text, flags_text);
			} catch (error) {
				return;
			}

			path.replaceWith(t.regExpLiteral(pattern_text, flags_text));
			ctx.stats.unsafe_regexp++;
			report(ctx, "unsafe_regexp：RegExp 构造改为正则字面量");
		}
	});
}

// -=[ 压缩处理：unsafe 正则构造改写 ]- 结束 //

// -=[ 压缩处理：循环化简 ]- 开始 //

function simplify_loops(ast, ctx) {
	if (!ctx.options.compress.loops) return;

	traverse(ast, {
		WhileStatement(path) {
			if (!t.isBooleanLiteral(path.node.test, { value: true })) return;
			path.replaceWith(t.forStatement(null, null, null, path.node.body));
			ctx.stats.loops++;
		},

		ForStatement(path) {
			if (!t.isBooleanLiteral(path.node.test, { value: true })) return;
			path.node.test = null;
			ctx.stats.loops++;
		},

		DoWhileStatement(path) {
			if (!t.isBooleanLiteral(path.node.test, { value: false })) return;

			// body 里的 break / continue 指向这个循环，换成普通块会改变语义
			if (statement_has_loop_control(path.node.body)) return;

			const body = path.node.body;
			path.replaceWith(t.isBlockStatement(body) ? body : t.blockStatement([body]));
			ctx.stats.loops++;
		}
	});
}

/**
 * 语句中是否有作用于当前语句的 break / continue（不含内层循环、switch、函数）。
 * 带标签的一律视为"可能指向当前循环"，保守地不转换。
 */
function statement_has_loop_control(node) {
	let found = false;

	const visit = (current, depth) => {
		if (!current || found) return;
		if (t.isFunction(current)) return;

		if (t.isBreakStatement(current) || t.isContinueStatement(current)) {
			if (current.label || depth === 0) found = true;
			return;
		}

		const next_depth = t.isLoop(current) || t.isSwitchStatement(current) ? depth + 1 : depth;

		for (const key of t.VISITOR_KEYS[current.type] || []) {
			const child = current[key];
			if (Array.isArray(child)) {
				for (const item of child) visit(item, next_depth);
			} else {
				visit(child, next_depth);
			}
		}
	};

	visit(node, 0);
	return found;
}

// -=[ 压缩处理：循环化简 ]- 结束 //

// -=[ 压缩处理：switch 化简 ]- 开始 //

function simplify_switches(ast, ctx) {
	if (!ctx.options.compress.switches) return;

	traverse(ast, {
		SwitchStatement(path) {
			const cases = path.node.cases;
			if (!cases || cases.length === 0) return;

			// 最后一个有语句的 case 末尾的 break 是多余的（后面只有空 case 或 switch 结束）
			for (let index = cases.length - 1; index >= 0; index--) {
				const consequent = cases[index].consequent;
				if (!consequent || consequent.length === 0) continue;

				const last = consequent[consequent.length - 1];
				if (t.isBreakStatement(last)) {
					consequent.pop();
					ctx.stats.switches++;
				}
				break;
			}
		}
	});
}

// -=[ 压缩处理：switch 化简 ]- 结束 //

// -=[ 压缩处理：switch 改成 if ]- 开始 //

function switch_to_if(ast, ctx) {
	if (!ctx.options.compress.switches) return;

	traverse(ast, {
		SwitchStatement(path) {
			convert_switch_statement(path, ctx);
		}
	});
}

function convert_switch_statement(path, ctx) {
	const node = path.node;
	const discriminant = node.discriminant;

	// 判别式会被重复求值，必须是纯标识符或字面量
	if (!t.isIdentifier(discriminant) && !t.isLiteral(discriminant)) return;

	const cases = node.cases;
	if (!cases || cases.length === 0) return;

	const groups = [];
	let default_case = null;
	let pending_tests = [];

	for (let index = 0; index < cases.length; index++) {
		const switch_case = cases[index];
		const is_default = !switch_case.test;
		const body = switch_case.consequent || [];

		// default 只有位于最后才处理，避免落入后续 case 的复杂语义
		if (is_default) {
			if (index !== cases.length - 1) return;
			if (body.length === 0) continue;
			if (!ends_abruptly(body[body.length - 1])) return;
			default_case = body;
			continue;
		}

		if (body.length === 0) {
			pending_tests.push(switch_case.test);
			continue;
		}

		if (!ends_abruptly(body[body.length - 1])) return;

		groups.push({ tests: pending_tests.concat([switch_case.test]), body: body });
		pending_tests = [];
	}

	if (pending_tests.length > 0) return; // 末尾的空 case，放弃处理
	if (groups.length === 0 || groups.length > 2) return;

	for (const group of groups) {
		for (const test of group.tests) {
			if (!is_switch_literal(test)) return;
		}
		if (has_lexical_declaration(group.body)) return;
	}
	if (default_case && has_lexical_declaration(default_case)) return;

	const make_block = (statements) => {
		const body = statements.slice();
		const last = body[body.length - 1];
		// 无标签的 break 只用于跳出 switch，去掉即可；带标签的 break 要保留
		if (body.length > 0 && t.isBreakStatement(last) && !last.label) body.pop();
		return t.blockStatement(body);
	};

	let alternate = default_case ? make_block(default_case) : null;

	for (let index = groups.length - 1; index >= 0; index--) {
		const group = groups[index];
		const comparison = group.tests.reduce((accumulator, test) => {
			const single = t.binaryExpression("===", t.cloneNode(discriminant, true), test);
			return accumulator ? t.logicalExpression("||", accumulator, single) : single;
		}, null);

		alternate = t.ifStatement(comparison, make_block(group.body), alternate);
	}

	path.replaceWith(alternate || t.blockStatement([]));
	ctx.stats.switch_if++;
	report(ctx, "switch 改成 if");
}

function ends_abruptly(statement) {
	return t.isBreakStatement(statement) || t.isReturnStatement(statement) || t.isThrowStatement(statement) || t.isContinueStatement(statement);
}

function is_switch_literal(node) {
	if (t.isLiteral(node)) return true;
	return (
		t.isUnaryExpression(node) &&
		(node.operator === "-" || node.operator === "+") &&
		t.isNumericLiteral(node.argument)
	);
}

// -=[ 压缩处理：switch 改成 if ]- 结束 //

// -=[ 压缩处理：函数表达式转箭头函数 ]- 开始 //

function simplify_arrow_functions(ast, ctx) {
	if (!ctx.options.compress.arrows) return;

	traverse(ast, {
		FunctionExpression(path) {
			// 具名函数表达式可能被递归引用，生成器/async 不能转
			if (path.node.id) return;
			if (path.node.generator || path.node.async) return;

			const parent = path.parentPath;
			if (!parent || !parent.isCallExpression()) return;

			// 只处理作为调用参数、或立即执行函数本身的情况
			const is_argument = typeof path.key === "number";
			const is_iife = parent.node.callee === path.node;
			if (!is_argument && !is_iife) return;

			// this / arguments / new.target / super 会随调用方式变化
			if (contains_sensitive_reference(path.node.body)) return;
			for (const param of path.node.params) {
				if (contains_sensitive_reference(param)) return;
			}

			path.replaceWith(t.arrowFunctionExpression(path.node.params, path.node.body, false));
			ctx.stats.arrows++;
			report(ctx, "函数表达式转箭头函数");
		}
	});
}

// -=[ 压缩处理：函数表达式转箭头函数 ]- 结束 //

// -=[ 压缩处理：简单函数内联 ]- 开始 //

function inline_simple_functions(ast, ctx) {
	if (!ctx.options.compress.inline) return;

	refresh_scopes(ast);

	// 本轮改过函数体的函数不再参与内联，避免用到已经失效的作用域引用
	const blocked = new Set();

	traverse(ast, {
		CallExpression(path) {
			if (!t.isIdentifier(path.node.callee)) return;

			const callee = path.node.callee;
			const binding = path.scope.getBinding(callee.name);

			if (!binding || !binding.constant || !binding.path || !binding.path.isFunctionDeclaration()) return;
			if (blocked.has(binding.path.node)) return;
			// 只被调用一次（就是当前这次调用）
			if (binding.referencePaths.length !== 1 || binding.referencePaths[0].node !== callee) return;
			// 块级函数声明有 Annex B 提升行为，不做处理
			if (!is_program_or_function_scope(binding.scope)) return;
			// 脚本顶层函数是全局函数，默认不动
			if (is_toplevel_script_binding(binding, ast) && !ctx.options.compress.toplevel) return;
			if (is_exported(binding.path)) return;

			const fn = binding.path;
			if (fn.node.generator || fn.node.async) return;

			const body = fn.node.body;
			if (!body || (body.directives && body.directives.length > 0)) return;
			if (body.body.length !== 1) return;

			const statement = body.body[0];
			if (!t.isReturnStatement(statement) || !statement.argument) return;
			// this / arguments / new.target / super / await / yield 会随调用位置改变
			if (contains_sensitive_reference(statement.argument)) return;

			const params = fn.node.params;
			if (!params.every((param) => t.isIdentifier(param))) return;

			const args = path.node.arguments;
			// 实参必须是字面量（没有副作用、不会被内层作用域捕获）
			if (!args.every(is_inline_literal)) return;
			if (args.length < params.length) {
				// 缺参数的只能在参数未被使用时内联
				for (let index = args.length; index < params.length; index++) {
					const missing = fn.scope.getOwnBinding(params[index].name);
					if (missing && missing.referencePaths.length > 0) return;
				}
			}

			const substitutions = [];

			for (let index = 0; index < params.length; index++) {
				const param_binding = fn.scope.getOwnBinding(params[index].name);
				if (!param_binding || !param_binding.constant) return;
				if (param_binding.referencePaths.length === 0) continue;
				if (index >= args.length) return;

				for (const reference of param_binding.referencePaths) {
					if (!reference.node) return;
					// 简写对象属性、赋值目标等位置不能直接替换成字面量
					if (reference.parentPath && reference.parentPath.isObjectProperty() && reference.parentPath.node.shorthand) return;
				}

				substitutions.push({ binding: param_binding, argument: args[index] });
			}

			for (const item of substitutions) {
				for (const reference of item.binding.referencePaths.slice()) {
					if (!reference.node) continue;
					reference.replaceWith(t.cloneNode(item.argument, true));
				}
			}

			path.replaceWith(t.cloneNode(statement.argument, true));
			fn.remove();

			// 调用点所在函数体已经改变，本轮不再内联它
			const container = path.getFunctionParent();
			if (container) blocked.add(container.node);

			ctx.stats.inline++;
			report(ctx, `内联函数：${callee.name}`);
		}
	});
}

/**
 * 是否是无副作用的字面量实参。
 */
function is_inline_literal(node) {
	if (!node) return false;
	if (t.isLiteral(node)) return true;
	return (
		t.isUnaryExpression(node) &&
		(node.operator === "-" || node.operator === "+") &&
		t.isNumericLiteral(node.argument)
	);
}

/**
 * 表达式里是否有依赖调用上下文的引用。
 */
function contains_sensitive_reference(node) {
	let found = false;

	const visit = (current) => {
		if (!current || found) return;

		// 普通函数里的 this / arguments 属于它自己；箭头函数沿用外层
		if (t.isFunction(current) && !t.isArrowFunctionExpression(current)) return;

		if (t.isThisExpression(current) || t.isSuper(current) || t.isMetaProperty(current)) {
			found = true;
			return;
		}
		if (t.isIdentifier(current, { name: "arguments" })) {
			found = true;
			return;
		}
		if (t.isAwaitExpression(current) || t.isYieldExpression(current)) {
			found = true;
			return;
		}

		for (const key of t.VISITOR_KEYS[current.type] || []) {
			const child = current[key];
			if (Array.isArray(child)) {
				for (const item of child) visit(item);
			} else {
				visit(child);
			}
		}
	};

	visit(node);
	return found;
}

// -=[ 压缩处理：简单函数内联 ]- 结束 //

// -=[ 压缩处理：arguments 改写 ]- 开始 //

function replace_arguments_indexes(ast, ctx) {
	if (!ctx.options.compress.arguments) return;

	refresh_scopes(ast);

	traverse(ast, {
		Function(path) {
			// 箭头函数没有自己的 arguments
			if (path.isArrowFunctionExpression()) return;

			const params = path.node.params;
			if (params.length === 0) return;
			if (!params.every((param) => t.isIdentifier(param))) return;
			if (path.node.generator || path.node.async) return;

			const replacements = [];
			let unsafe = false;

			path.get("body").traverse({
				Function(inner) {
					if (!inner.isArrowFunctionExpression()) inner.skip();
				},
				Identifier(reference) {
					if (unsafe) return;
					if (reference.node.name !== "arguments") return;
					if (!reference.isReferencedIdentifier()) return;
					// 被局部变量遮蔽
					if (reference.scope.getBinding("arguments")) return;

					const member = reference.parentPath;
					if (!member.isMemberExpression() || member.node.object !== reference.node) {
						unsafe = true;
						return;
					}

					const parent = member.parentPath;

					// 写入、自增、delete 都会影响 arguments 与参数的关系
					if (parent.isAssignmentExpression() && parent.node.left === member.node) {
						unsafe = true;
						return;
					}
					if (parent.isUpdateExpression() && parent.node.argument === member.node) {
						unsafe = true;
						return;
					}
					if (parent.isUnaryExpression({ operator: "delete" }) && parent.node.argument === member.node) {
						unsafe = true;
						return;
					}

					if (member.node.computed) {
						if (!t.isNumericLiteral(member.node.property)) {
							unsafe = true;
							return;
						}
						const index = member.node.property.value;
						if (!Number.isInteger(index) || index < 0) {
							unsafe = true;
							return;
						}
						if (index < params.length) replacements.push({ path: member, index });
						return;
					}

					// arguments.length 保留原样
					if (t.isIdentifier(member.node.property, { name: "length" })) return;

					unsafe = true;
				}
			});

			if (unsafe || replacements.length === 0) return;

			// 严格模式下 arguments 与参数不联动，参数被重新赋值后不能替换
			if (is_strict_function(path)) {
				for (const param of params) {
					const binding = path.scope.getOwnBinding(param.name);
					if (!binding || !binding.constant) return;
				}
			}

			for (const item of replacements) {
				item.path.replaceWith(t.cloneNode(t.identifier(params[item.index].name), true));
				ctx.stats.arguments++;
			}

			report(ctx, `arguments 下标改写：${replacements.length} 处`);
		}
	});
}

/**
 * 函数是否处于严格模式。
 */
function is_strict_function(function_path) {
	if (has_outer_strict(function_path)) return true;

	const body = function_path.node.body;
	return Boolean(body && body.directives && body.directives.some((directive) => directive.value && directive.value.value === "use strict"));
}

// -=[ 压缩处理：arguments 改写 ]- 结束 //

// -=[ 压缩处理：属性访问与对象字面量化简 ]- 开始 //

function simplify_properties(ast, ctx) {
	if (!ctx.options.compress.properties) return;

	// IE8 不支持保留字作为属性名（a.default / {default: 1}）
	const allow_name = (name) => is_identifier_name(name) && (!ctx.options.ie8 || t.isValidIdentifier(name));

	traverse(ast, {
		"MemberExpression|OptionalMemberExpression"(path) {
			if (!path.node.computed) return;
			const property = path.node.property;
			if (!t.isStringLiteral(property) || !allow_name(property.value)) return;

			path.node.property = quoted_identifier(property.value);
			path.node.computed = false;
			ctx.stats.properties++;
		},

		ObjectProperty(path) {
			const node = path.node;
			const keep_quotes = Boolean(ctx.options.output.keep_quoted_props);

			if (!keep_quotes && !node.computed && t.isStringLiteral(node.key) && allow_name(node.key.value)) {
				node.key = quoted_identifier(node.key.value);
				ctx.stats.properties++;
			}

			if (!keep_quotes && node.computed && t.isStringLiteral(node.key) && allow_name(node.key.value)) {
				node.key = quoted_identifier(node.key.value);
				node.computed = false;
				ctx.stats.properties++;
			}

			if (t.isIdentifier(node.key) && !node.computed && t.isIdentifier(node.value) && node.key.name === node.value.name && !node.shorthand) {
				node.shorthand = true;
				ctx.stats.properties++;
			}
		},

		"ObjectMethod|ClassMethod|ClassProperty"(path) {
			if (ctx.options.output.keep_quoted_props) return;

			if (path.node.computed && t.isStringLiteral(path.node.key) && allow_name(path.node.key.value)) {
				path.node.key = quoted_identifier(path.node.key.value);
				path.node.computed = false;
				ctx.stats.properties++;
			} else if (!path.node.computed && t.isStringLiteral(path.node.key) && allow_name(path.node.key.value)) {
				path.node.key = quoted_identifier(path.node.key.value);
				ctx.stats.properties++;
			}
		}
	});
}

/**
 * 由字符串属性名转成的标识符：记录"原本是字符串"，供属性名缩写时判断。
 */
function quoted_identifier(name) {
	const identifier = t.identifier(name);
	identifier.extra = { quoted_property: true };
	return identifier;
}

// -=[ 压缩处理：属性访问与对象字面量化简 ]- 结束 //

// -=[ 压缩处理：合并相邻变量声明 ]- 开始 //

function join_variable_declarations(ast, ctx) {
	if (!ctx.options.compress.join_vars) return;

	traverse(ast, {
		"Program|BlockStatement"(path) {
			const body = path.get("body");

			for (let index = body.length - 1; index > 0; index--) {
				const current = body[index];
				const previous = body[index - 1];

				if (!current.isVariableDeclaration() || !previous.isVariableDeclaration()) continue;
				if (current.node.kind !== previous.node.kind) continue;

				previous.node.declarations = previous.node.declarations.concat(current.node.declarations);
				current.remove();
				ctx.stats.join_vars++;
			}
		}
	});
}

// -=[ 压缩处理：合并相邻变量声明 ]- 结束 //

// -=[ 压缩处理：合并 if 返回 ]- 开始 //

function merge_if_return(ast, ctx) {
	if (!ctx.options.compress.if_return) return;

	traverse(ast, {
		IfStatement(path) {
			const test = path.node.test;
			const consequent_return = extract_return_argument(path.get("consequent"));

			if (path.node.alternate) {
				const alternate_return = extract_return_argument(path.get("alternate"));
				if (!consequent_return || !alternate_return) return;

				path.replaceWith(t.returnStatement(t.conditionalExpression(test, consequent_return, alternate_return)));
				ctx.stats.if_return++;
				return;
			}

			if (!consequent_return) return;
			if (!is_in_list(path)) return;

			const next = path.getSibling(path.key + 1);
			if (!next || !next.isReturnStatement() || !next.node.argument) return;

			path.replaceWith(t.returnStatement(t.conditionalExpression(test, consequent_return, next.node.argument)));
			next.remove();
			ctx.stats.if_return++;
		}
	});
}

/**
 * 从语句（或其唯一的 return 块）中取出 return 的参数。
 */
function extract_return_argument(path) {
	if (!path || !path.node) return null;

	if (path.isReturnStatement()) return path.node.argument || null;

	if (path.isBlockStatement() && path.node.body.length === 1) {
		const only = path.node.body[0];
		if (t.isReturnStatement(only) && only.argument) return only.argument;
	}

	return null;
}

// -=[ 压缩处理：合并 if 返回 ]- 结束 //

// -=[ 压缩处理：合并表达式语句 ]- 开始 //

function join_expression_statements(ast, ctx) {
	if (!ctx.options.compress.sequences) return;

	traverse(ast, {
		"Program|BlockStatement"(path) {
			const body = path.get("body");

			for (let index = body.length - 1; index > 0; index--) {
				const current = body[index];
				const previous = body[index - 1];

				if (!current.isExpressionStatement() || !previous.isExpressionStatement()) continue;

				previous.node.expression = t.sequenceExpression([previous.node.expression, current.node.expression]);
				current.remove();
				ctx.stats.sequences++;
			}
		}
	});
}

// -=[ 压缩处理：合并表达式语句 ]- 结束 //

// -=[ 压缩处理：删除未使用的参数 ]- 开始 //

function drop_unused_arguments(ast, ctx) {
	if (ctx.options.compress.keep_fargs) return;

	refresh_scopes(ast);

	traverse(ast, {
		Function(path) {
			const params = path.get("params");
			if (params.length === 0) return;
			// 使用 arguments 时参数个数会影响结果
			if (function_uses_arguments(path)) return;

			for (let index = params.length - 1; index >= 0; index--) {
				const param = params[index];
				if (!param.isIdentifier()) break;

				const binding = path.scope.getOwnBinding(param.node.name);
				if (!binding || binding.referenced || !binding.constant) break;

				param.remove();
				ctx.stats.keep_fargs++;
			}
		}
	});
}

// -=[ 压缩处理：删除未使用的参数 ]- 结束 //

// -=[ 压缩处理：删除未使用的函数 ]- 开始 //

function remove_unused_functions(ast, ctx) {
	const compress = ctx.options.compress;
	if (!compress.unused_functions && !compress.unused_toplevel_functions) return;

	refresh_scopes(ast);

	traverse(ast, {
		FunctionDeclaration(path) {
			const id = path.node.id;
			if (!id || !t.isIdentifier(id)) return;
			if (!is_in_list(path)) return;
			if (is_exported(path)) return;

			const is_toplevel = path.parentPath.isProgram();
			if (is_toplevel ? !compress.unused_toplevel_functions : !compress.unused_functions) return;

			const binding = find_function_binding(path, id.name);
			if (!binding || !binding.constant || binding.referenced) return;

			// 块级函数声明在非严格模式下有 Annex B 的 var 提升行为（块外可以按变量名访问），
			// 而 Babel 只按块级作用域记录绑定，删除会破坏块外的引用，因此只处理
			// 直接位于 Program 或函数体中的函数声明。
			if (!is_program_or_function_scope(binding.scope)) return;

			// 函数声明本身没有副作用，可以直接删除
			path.remove();

			if (is_toplevel) {
				ctx.stats.remove_unused_global_function++;
			} else {
				ctx.stats.remove_unused_private_function++;
			}

			report(ctx, `删除未使用的${is_toplevel ? "全局" : "局部"}函数：${id.name}`);
		}
	});
}

/**
 * 函数声明的名字绑定在上一层作用域。
 */
function find_function_binding(path, name) {
	const parent_scope = path.scope && path.scope.parent;
	if (parent_scope && typeof parent_scope.getOwnBinding === "function") {
		const binding = parent_scope.getOwnBinding(name);
		if (binding) return binding;
	}
	return path.scope.getBinding(name);
}

/**
 * 该作用域是 Program 或函数作用域（而不是块作用域）。
 */
function is_program_or_function_scope(scope) {
	if (!scope || !scope.path) return false;
	return scope.path.isProgram() || scope.path.isFunction();
}

// -=[ 压缩处理：删除未使用的函数 ]- 结束 //

// -=[ 压缩处理：删除未使用的变量 ]- 开始 //

function remove_unused_variables(ast, ctx) {
	const compress = ctx.options.compress;
	if (!compress.unused_variables && !compress.unused_toplevel_variables) return;

	refresh_scopes(ast);

	traverse(ast, {
		VariableDeclarator(path) {
			const id = path.node.id;
			if (!t.isIdentifier(id)) return;
			if (!is_in_list(path.parentPath)) return;
			if (is_exported(path)) return;
			if (is_for_in_of_left(path)) return;
			if (is_for_init(path.parentPath)) return;

			const binding = path.scope.getBinding(id.name);
			if (!binding || !binding.constant || binding.referenced) return;

			const is_toplevel = binding.scope.block.type === "Program";
			if (is_toplevel ? !compress.unused_toplevel_variables : !compress.unused_variables) return;

			if (is_toplevel) {
				ctx.stats.remove_unused_global_variable++;
			} else {
				ctx.stats.remove_unused_private_variable++;
			}

			report(ctx, `删除未使用的${is_toplevel ? "全局" : "局部"}变量：${id.name}`);

			remove_declarator(path, ctx);
		}
	});
}

/**
 * for (var k in obj) / for (var v of list) 中的声明不能删除，否则语法结构被破坏。
 */
function is_for_in_of_left(declarator_path) {
	const declaration = declarator_path.parentPath;
	if (!declaration || !declaration.parentPath) return false;
	return declaration.key === "left" && declaration.parentPath.isForXStatement();
}

/**
 * for (var i = 0; ...) 的初始化部分整体处理风险较高，暂不删除。
 */
function is_for_init(declaration_path) {
	const parent = declaration_path.parentPath;
	return Boolean(parent && parent.isForStatement() && declaration_path.key === "init");
}

/**
 * 删除变量声明，同时保留初始化表达式的副作用：
 *   var unused = side_effect();  =>  side_effect();
 */
function remove_declarator(path, ctx) {
	const declaration = path.parentPath;
	const init_path = path.get("init");

	if (init_path.node && !is_side_effect_free(init_path)) {
		// 只有一个声明，并且所在位置是语句列表，则把初始化表达式作为普通语句保留下来
		if (declaration.node.declarations.length === 1 && is_in_list(declaration)) {
			declaration.replaceWith(t.expressionStatement(init_path.node));
			return;
		}

		// 其余情况保守处理：不删除，后续改名仍会缩短名称
		ctx.warnings.push(`保留带副作用的未使用变量：${path.node.id.name}`);
		return;
	}

	path.remove();
}

// -=[ 压缩处理：删除未使用的变量 ]- 结束 //

// -=[ 压缩处理：删除空语句 ]- 开始 //

function remove_empty_statements(ast, ctx) {
	if (!ctx.options.compress.empty_statement) return;

	traverse(ast, {
		EmptyStatement(path) {
			if (!is_in_list(path)) return;
			path.remove();
			ctx.stats.empty_statement++;
		},

		IfStatement: {
			exit(path) {
				const node = path.node;

				// else 分支为空：直接去掉
				if (node.alternate && is_empty_statement_body(node.alternate)) {
					node.alternate = null;
					ctx.stats.empty_statement++;
					return;
				}

				// if 分支为空、else 非空：改成 if (!test) else分支
				if (is_empty_statement_body(node.consequent) && node.alternate) {
					if (contains_flow_expression(node.test)) return;
					node.consequent = node.alternate;
					node.alternate = null;
					node.test = t.unaryExpression("!", node.test);
					ctx.stats.empty_statement++;
				}
			}
		}
	});
}

/**
 * 分支是否为空（空语句或只包含空语句的块）。
 */
function is_empty_statement_body(node) {
	if (!node) return false;
	if (t.isEmptyStatement(node)) return true;

	if (t.isBlockStatement(node)) {
		for (const statement of node.body) {
			if (!t.isEmptyStatement(statement)) return false;
		}
		return true;
	}

	return false;
}

// -=[ 压缩处理：删除空语句 ]- 结束 //

// -=[ 压缩处理：简化 if / 三元表达式 ]- 开始 //

function simplify_conditionals(ast, ctx) {
	if (!ctx.options.compress.conditionals) return;

	traverse(ast, {
		"IfStatement|ConditionalExpression"(path) {
			const test_path = path.get("test");
			let value;

			try {
				value = test_path.evaluateTruthy();
			} catch (error) {
				value = undefined;
			}

			const constant =
				typeof value === "boolean" &&
				is_side_effect_free(test_path) &&
				is_expression_safe_to_evaluate(test_path, ctx);

			if (constant) {
				if (path.isIfStatement()) {
					simplify_if_statement(path, value, ctx);
				} else {
					const chosen = value ? path.node.consequent : path.node.alternate;
					if (!chosen) return;
					path.replaceWith(chosen);
					ctx.stats.simplify_if_logical++;
				}
				return;
			}

			if (path.isIfStatement()) convert_if_to_expression(path, ctx);
		}
	});
}

/**
 * if (x) a(); else b();  ->  x ? a() : b();
 */
function convert_if_to_expression(path, ctx) {
	const test = path.node.test;
	const consequent = branch_expression(path.get("consequent"));
	const alternate = path.node.alternate ? branch_expression(path.get("alternate")) : null;

	// 分支不是单个表达式语句（或空语句）时不动
	if (!consequent) return;
	if (path.node.alternate && !alternate) return;
	// yield / await 放进条件表达式会改变解析
	if (contains_flow_expression(test)) return;
	if (consequent.expression && contains_flow_expression(consequent.expression)) return;
	if (alternate && alternate.expression && contains_flow_expression(alternate.expression)) return;

	let expression = null;

	if (consequent.expression && alternate && alternate.expression) {
		expression = t.conditionalExpression(test, consequent.expression, alternate.expression);
	} else if (consequent.expression && (!alternate || alternate.empty)) {
		expression = t.logicalExpression("&&", test, consequent.expression);
	} else if (consequent.empty && alternate && alternate.expression) {
		expression = t.logicalExpression("||", test, alternate.expression);
	} else {
		return;
	}

	path.replaceWith(t.expressionStatement(expression));
	ctx.stats.simplify_if_logical++;
}

/**
 * 取出分支里的单个表达式；空语句返回 { empty: true }；其它返回 null。
 */
function branch_expression(branch_path) {
	if (!branch_path || !branch_path.node) return null;

	if (branch_path.isExpressionStatement()) return { expression: branch_path.node.expression };
	if (branch_path.isEmptyStatement()) return { empty: true };

	if (branch_path.isBlockStatement() && branch_path.node.body.length === 1) {
		const only = branch_path.node.body[0];
		if (t.isExpressionStatement(only)) return { expression: only.expression };
		if (t.isEmptyStatement(only)) return { empty: true };
	}

	return null;
}

/**
 * 表达式里是否包含 yield / await（放进逻辑/条件表达式会改变解析）。
 */
function contains_flow_expression(node) {
	let found = false;

	const visit = (current) => {
		if (!current || found) return;
		if (t.isFunction(current)) return;
		if (t.isYieldExpression(current) || t.isAwaitExpression(current) || t.isSuper(current) || t.isMetaProperty(current)) {
			found = true;
			return;
		}
		for (const key of t.VISITOR_KEYS[current.type] || []) {
			const child = current[key];
			if (Array.isArray(child)) {
				for (const item of child) visit(item);
			} else {
				visit(child);
			}
		}
	};

	visit(node);
	return found;
}

function simplify_if_statement(path, value, ctx) {
	const kept_branch = value ? path.node.consequent : path.node.alternate;
	const dropped_branch = value ? path.node.alternate : path.node.consequent;

	const statements = kept_branch ? (t.isBlockStatement(kept_branch) ? kept_branch.body.slice() : [kept_branch]) : [];

	// 被删掉的分支里如果有 var 声明，要保留声明本身（只是不保留赋值），
	// 否则块外的引用会从 undefined 变成未定义变量。
	const hoisted_vars = collect_declared_vars(dropped_branch);
	if (hoisted_vars.size > 0) statements.push(build_var_declaration(hoisted_vars));

	if (statements.length === 0) {
		if (!is_in_list(path)) return;
		path.remove();
		ctx.stats.simplify_if_logical++;
		return;
	}

	// 保留下来的分支中若有 let/const/class/function 声明，直接展开会改变作用域，因此保留成块语句
	if (kept_branch && t.isBlockStatement(kept_branch) && has_lexical_declaration(kept_branch.body)) {
		path.replaceWith(t.blockStatement(statements));
		ctx.stats.simplify_if_logical++;
		return;
	}

	if (is_in_list(path)) {
		path.replaceWithMultiple(statements);
	} else if (statements.length === 1) {
		path.replaceWith(statements[0]);
	} else {
		path.replaceWith(t.blockStatement(statements));
	}

	ctx.stats.simplify_if_logical++;
}

/**
 * 收集语句中会被提升到函数/全局作用域的 var 声明名称（跳过函数、类内部）。
 */
function collect_declared_vars(node) {
	const names = new Set();

	const walk = (current) => {
		if (!current) return;
		// 函数、类内部属于独立作用域，其中的 var 不会提升到外层
		if (t.isFunction(current) || t.isClass(current)) return;

		if (t.isVariableDeclaration(current) && current.kind === "var") {
			for (const declarator of current.declarations) {
				for (const name of Object.keys(t.getBindingIdentifiers(declarator.id))) {
					names.add(name);
				}
			}
		}

		for (const key of t.VISITOR_KEYS[current.type] || []) {
			const child = current[key];
			if (Array.isArray(child)) {
				for (const item of child) walk(item);
			} else {
				walk(child);
			}
		}
	};

	walk(node);
	return names;
}

function build_var_declaration(names) {
	const declarators = [];
	for (const name of names) {
		declarators.push(t.variableDeclarator(t.identifier(name)));
	}
	return t.variableDeclaration("var", declarators);
}

function has_lexical_declaration(statements) {
	return statements.some((statement) => {
		if (t.isVariableDeclaration(statement) && statement.kind !== "var") return true;
		if (t.isClassDeclaration(statement)) return true;
		return t.isFunctionDeclaration(statement);
	});
}

// -=[ 压缩处理：简化 if / 三元表达式 ]- 结束 //

// -=[ 压缩处理：字面量变量内联 ]- 开始 //

function collapse_single_use_variables(ast, ctx) {
	const compress = ctx.options.compress;
	if (!compress.inline_literals && !compress.collapse_vars) return;

	refresh_scopes(ast);

	traverse(ast, {
		VariableDeclarator(path) {
			const id = path.node.id;
			const init = path.node.init;

			if (!t.isIdentifier(id) || !init) return;
			if (!is_in_list(path.parentPath)) return;
			if (is_exported(path)) return;
			if (is_for_in_of_left(path) || is_for_init(path.parentPath)) return;

			const is_literal = t.isLiteral(init);
			if (is_literal) {
				if (!compress.inline_literals) return;
			} else if (!compress.collapse_vars || !is_constant_expression(init)) {
				return;
			}

			const binding = path.scope.getBinding(id.name);
			if (!binding || !binding.constant) return;

			// 脚本的顶层变量是全局变量，可能被其它脚本或内联事件访问，
			// 默认不改写；确实需要时用 compress.toplevel 打开。
			if (is_toplevel_script_binding(binding, ast) && !compress.toplevel) return;

			// 只内联仅被引用一次的变量，避免代码膨胀
			if (binding.referencePaths.length !== 1) return;

			const reference = binding.referencePaths[0];
			if (!reference || !reference.node || reference.removed) return;
			if (!is_safe_inline_position(reference)) return;
			// 整个语句就是该引用时没有内联价值，交给 side_effects 处理
			if (reference.parentPath.isExpressionStatement()) return;

			// 引用位置必须能保证变量已经初始化（存在变量提升，引用可能先于赋值执行）
			if (!is_binding_value_established(reference, binding)) return;

			reference.replaceWith(t.cloneNode(init, true));
			path.remove();

			if (is_literal) {
				ctx.stats.replace_ref_constant++;
			} else {
				ctx.stats.collapse_vars++;
			}

			report(ctx, `变量内联：${id.name}`);
		}
	});
}

/**
 * 判断绑定是否属于"脚本的顶层变量"（全局变量）。
 * 模块的顶层绑定不会挂到全局对象上，因此不受此限制。
 */
function is_toplevel_script_binding(binding, ast) {
	if (!binding || !binding.scope || !binding.scope.path) return false;
	if (!binding.scope.path.isProgram()) return false;
	return ast.program.sourceType !== "module";
}

/**
 * 某些位置的标识符不能替换成字面量，否则语法或语义会被破坏。
 */
function is_safe_inline_position(reference) {
	const parent = reference.parentPath;
	if (!parent) return false;

	if (parent.isObjectProperty() && reference.key === "value" && parent.node.shorthand) return false;
	if (parent.isObjectMethod() || parent.isClassMethod() || parent.isClassProperty()) return false;
	if (parent.isAssignmentPattern() && reference.key === "left") return false;
	if (parent.isRestElement() || parent.isArrayPattern() || parent.isObjectPattern()) return false;
	if (parent.isExportSpecifier() || parent.isImportSpecifier() || parent.isImportDefaultSpecifier() || parent.isImportNamespaceSpecifier()) return false;
	if (parent.isLabeledStatement() || parent.isBreakStatement() || parent.isContinueStatement()) return false;

	return true;
}

// -=[ 压缩处理：字面量变量内联 ]- 结束 //

// -=[ 压缩处理：单次赋值变量传播 ]- 开始 //

function reduce_single_assignments(ast, ctx) {
	if (!ctx.options.compress.reduce_vars) return;

	refresh_scopes(ast);

	traverse(ast, {
		AssignmentExpression(path) {
			const node = path.node;

			if (node.operator !== "=") return;
			if (!t.isIdentifier(node.left) || !t.isLiteral(node.right)) return;
			if (!path.parentPath.isExpressionStatement()) return;
			// 赋值语句必须在函数体 / Program 顶层，保证一定会执行
			if (!is_unconditional_statement(path.parentPath)) return;

			const name = node.left.name;
			const binding = path.scope.getBinding(name);

			if (!binding || binding.kind !== "var") return;
			if (binding.constantViolations.length !== 1 || binding.constantViolations[0].node !== node) return;
			if (binding.referencePaths.length !== 1) return;
			if (is_exported(path)) return;
			if (is_toplevel_script_binding(binding, ast) && !ctx.options.compress.toplevel) return;

			const reference = binding.referencePaths[0];
			if (!reference || !reference.node || reference.removed) return;
			if (reference.parentPath && reference.parentPath.isExpressionStatement()) return;
			if (!is_safe_inline_position(reference)) return;

			const reference_start = reference.node.start;
			const assignment_end = node.end;

			if (typeof reference_start !== "number" || typeof assignment_end !== "number") return;
			if (reference_start < assignment_end) return;

			// 必须在同一个函数作用域内，避免提前求值
			const reference_function = reference.getFunctionParent && reference.getFunctionParent();
			const assignment_function = path.getFunctionParent && path.getFunctionParent();
			if ((reference_function && reference_function.node) !== (assignment_function && assignment_function.node)) return;

			reference.replaceWith(t.cloneNode(node.right, true));
			path.parentPath.remove();

			ctx.stats.reduce_vars++;
			report(ctx, `变量传播：${name}`);
		}
	});
}

/**
 * 语句是否位于一定会执行的位置（Program 顶层或函数体顶层）。
 */
function is_unconditional_statement(path) {
	const parent = path.parentPath;
	if (!parent) return false;
	if (parent.isProgram()) return true;
	if (parent.isBlockStatement() && parent.parentPath && parent.parentPath.isFunction()) return true;
	return false;
}

// -=[ 压缩处理：单次赋值变量传播 ]- 结束 //

// -=[ 压缩处理：常量折叠 ]- 开始 //

// 折叠后的字符串过长时放弃处理，避免极端情况下代码异常膨胀
const MAX_FOLDED_STRING_LENGTH = 4096;

function fold_constants(ast, ctx) {
	if (!ctx.options.compress.evaluate) return;

	traverse(ast, {
		BinaryExpression(path) {
			let evaluated;

			try {
				evaluated = path.evaluate();
			} catch (error) {
				return;
			}

			if (!evaluated || !evaluated.confident) return;
			// 表达式中的变量必须保证此时已初始化
			if (!is_expression_safe_to_evaluate(path, ctx)) return;

			const value = evaluated.value;
			if (typeof value === "string" && value.length > MAX_FOLDED_STRING_LENGTH) return;
			// -0 与 0 在部分运算中结果不同，跳过
			if (Object.is(value, -0)) return;

			let node;
			try {
				node = t.valueToNode(value);
			} catch (error) {
				return;
			}

			if (!t.isLiteral(node)) return;

			path.replaceWith(node);
			ctx.stats.fold_constant++;
		}
	});
}

// -=[ 压缩处理：常量折叠 ]- 结束 //

// -=[ 处理：名称缩短 ]- 开始 //

function mangle_names(ast, ctx) {
	const mangle = ctx.options.mangle;

	if (!mangle.variables && !mangle.functions && !mangle.toplevel_variables && !mangle.toplevel_functions) return;

	refresh_scopes(ast);

	const taken = collect_taken_names(ast);
	const exported = collect_exported_names(ast);
	const name_cache = ctx.options.nameCache && ctx.options.nameCache.vars ? ctx.options.nameCache.vars : null;

	// 类名、导出名、保留名都不能被再次生成
	for (const name of collect_class_names(ast)) taken.add(name);
	for (const name of exported) taken.add(name);
	for (const name of mangle.reserved) {
		if (typeof name === "string") taken.add(name);
	}

	const pending = [];
	const seen = new Set();
	const seen_bindings = new Set();

	traverse(ast, {
		Scopable(path) {
			const scope = path.scope;
			if (!scope || !scope.bindings) return;

			const is_program = scope.block.type === "Program";

			for (const name of Object.keys(scope.bindings)) {
				const binding = scope.bindings[name];
				if (!binding) continue;
				if (seen_bindings.has(binding)) continue;
				seen_bindings.add(binding);

				const key = `${scope.uid}:${name}`;
				if (seen.has(key)) continue;
				seen.add(key);

				if (!is_mangleable_binding(binding, name, { exported, reserved: mangle.reserved, mangle, ie8: ctx.options.ie8, safari10: ctx.options.safari10, webkit: ctx.options.webkit })) continue;

				const is_function = binding.path.isFunctionDeclaration();
				const allowed = is_program
					? is_function
						? mangle.toplevel_functions
						: mangle.toplevel_variables
					: is_function
						? mangle.functions
						: mangle.variables;

				if (!allowed) continue;

				pending.push({ scope: scope, name: name, binding: binding, is_program: is_program, is_function: is_function });
			}
		}
	});

	// 先收集、后改名，避免边遍历边修改 AST 造成的遍历状态错乱
	const allocator = { cursor: 0, alphabet: ctx.alphabet };

	for (const item of pending) {
		let new_name = null;

		// 复用上一次构建的名称，保证多次构建产物稳定
		const cached = name_cache && typeof name_cache[item.name] === "string" ? name_cache[item.name] : null;
		if (cached && is_usable_name(cached) && !taken.has(cached)) {
			new_name = cached;
			taken.add(cached);
		} else {
			new_name = allocate_name(taken, allocator);
			if (name_cache) name_cache[item.name] = new_name;
		}

		try {
			// 顶层绑定很多时，Babel 的 scope.rename 会为每个名字遍历整棵树，
			// 简单情况改成直接改绑定与引用，避免 O(n²)。
			if (can_fast_rename(item.binding)) {
				fast_rename_binding(item.binding, new_name);
			} else {
				item.scope.rename(item.name, new_name);
			}
		} catch (error) {
			ctx.warnings.push(`名称缩短失败（${item.name}）：${error && error.message ? error.message : String(error)}`);
			continue;
		}

		report(ctx, `名称改写：${item.name} -> ${new_name}`);

		if (item.is_program) {
			if (item.is_function) {
				ctx.stats.global_function_short++;
			} else {
				ctx.stats.global_variable_short++;
			}
		} else if (item.is_function) {
			ctx.stats.private_function_short++;
		} else {
			ctx.stats.private_variable_short++;
		}
	}
}

function is_mangleable_binding(binding, name, state) {
	if (binding.kind === "module") return false;
	if (state.exported.has(name)) return false;
	if (matches_reserved(name, state.reserved)) return false;
	if (!is_usable_name(name)) return false;

	// IE8 的 catch 参数没有独立的块作用域，改名容易与函数内变量冲突
	if (state.ie8 && binding.path.isCatchClause()) return false;
	// IE8 会把具名函数表达式的名字泄漏到外层作用域
	if (state.ie8 && binding.kind === "local") return false;
	// Safari 10/11 / WebKit 对循环头里的 let/const 作用域处理有问题，保持原名
	if ((state.safari10 || state.webkit) && is_loop_head_binding(binding)) return false;

	// 类名：保留类自身作用域内的绑定，由外层绑定统一改名
	if (binding.path.isClassDeclaration()) {
		if (state.mangle.keep_classnames) return false;
		if (binding.scope.block === binding.path.node) return false;
		return true;
	}
	if (binding.path.isClassExpression()) return false;

	// 块级函数声明在非严格模式下存在 Annex B 的 var 提升，改名会破坏块外的引用
	if (binding.path.isFunctionDeclaration() && !is_program_or_function_scope(binding.scope)) return false;
	return true;
}

/**
 * 绑定是否声明在 for / for-in / for-of 头部（let/const）。
 */
function is_loop_head_binding(binding) {
	if (!binding || !binding.path || !binding.path.isVariableDeclarator || !binding.path.isVariableDeclarator()) return false;
	if (binding.kind !== "let" && binding.kind !== "const") return false;

	const declaration = binding.path.parentPath;
	if (!declaration || !declaration.isVariableDeclaration || !declaration.isVariableDeclaration()) return false;

	const parent = declaration.parentPath;
	if (!parent) return false;

	if (parent.isForStatement && parent.isForStatement()) return declaration.key === "init";
	if (parent.isForXStatement && parent.isForXStatement()) return declaration.key === "left";

	return false;
}

// -=[ 处理：名称缩短 ]- 结束 //

// -=[ 处理：快速改名 ]- 开始 //

/**
 * 顶层的简单绑定能否直接改名（不经过 Babel 的 renamer）。
 */
function can_fast_rename(binding) {
	if (!binding || !binding.identifier) return false;
	if (!binding.scope || !binding.scope.path || !binding.scope.path.isProgram()) return false;
	if (binding.kind === "module") return false;
	if (is_exported(binding.path)) return false;
	// 解构声明的绑定名与属性名共用标识符，交给 Babel 处理
	if (binding.path.isVariableDeclarator() && !t.isIdentifier(binding.path.node.id)) return false;

	for (const reference of binding.referencePaths) {
		if (!reference.node || reference.node.type !== "Identifier") return false;

		const parent = reference.parentPath;
		if (!parent) return false;
		if (parent.isExportSpecifier() || parent.isImportSpecifier() || parent.isImportDefaultSpecifier() || parent.isImportNamespaceSpecifier()) return false;
		if (parent.isObjectPattern() || parent.isArrayPattern() || parent.isAssignmentPattern() || parent.isRestElement()) return false;
	}

	for (const violation of binding.constantViolations) {
		const node = violation.node;
		if (!node) return false;

		if (t.isAssignmentExpression(node)) {
			if (!t.isIdentifier(node.left)) return false;
			continue;
		}
		if (t.isUpdateExpression(node)) {
			if (!t.isIdentifier(node.argument)) return false;
			continue;
		}
		if (node.type === "ForInStatement" || node.type === "ForOfStatement") {
			if (!t.isIdentifier(node.left)) return false;
			continue;
		}

		return false;
	}

	return true;
}

/**
 * 直接修改变量名与所有引用（调用前必须用 can_fast_rename 校验）。
 */
function fast_rename_binding(binding, new_name) {
	const old_name = binding.identifier.name;
	binding.identifier.name = new_name;

	for (const reference of binding.referencePaths) {
		if (!reference.node) continue;

		const parent = reference.parentPath;
		// 对象简写属性：属性名保持不变，值改成新名字
		if (parent && parent.isObjectProperty() && parent.node.shorthand) {
			parent.node.shorthand = false;
			parent.node.key = t.identifier(old_name);
		}

		reference.node.name = new_name;
	}

	for (const violation of binding.constantViolations) {
		const node = violation.node;
		if (t.isAssignmentExpression(node)) node.left.name = new_name;
		else if (t.isUpdateExpression(node)) node.argument.name = new_name;
		else if (node.type === "ForInStatement" || node.type === "ForOfStatement") node.left.name = new_name;
	}
}

// -=[ 处理：快速改名 ]- 结束 //

// -=[ 处理：属性名缩写 ]- 开始 //

// 常见的宿主/内置属性名，默认不改（避免改坏内置对象的行为）
const BUILTIN_PROPERTY_NAMES = new Set([
	"__proto__",
	"constructor",
	"prototype",
	"length",
	"name",
	"message",
	"stack",
	"caller",
	"callee",
	"arguments",
	"toString",
	"toLocaleString",
	"valueOf",
	"hasOwnProperty",
	"isPrototypeOf",
	"propertyIsEnumerable",
	"toJSON",
	"then",
	"catch",
	"finally",
	"resolve",
	"reject",
	"all",
	"race",
	"map",
	"filter",
	"reduce",
	"reduceRight",
	"forEach",
	"some",
	"every",
	"find",
	"findIndex",
	"includes",
	"indexOf",
	"lastIndexOf",
	"join",
	"split",
	"replace",
	"replaceAll",
	"match",
	"matchAll",
	"search",
	"test",
	"exec",
	"slice",
	"splice",
	"concat",
	"push",
	"pop",
	"shift",
	"unshift",
	"sort",
	"reverse",
	"fill",
	"copyWithin",
	"flat",
	"flatMap",
	"keys",
	"values",
	"entries",
	"get",
	"set",
	"add",
	"delete",
	"has",
	"clear",
	"size",
	"stringify",
	"parse",
	"now",
	"random",
	"floor",
	"ceil",
	"round",
	"max",
	"min",
	"abs",
	"sqrt",
	"pow",
	"log",
	"warn",
	"error",
	"info",
	"debug",
	"trace",
	"assert",
	"bind",
	"call",
	"apply",
	"className",
	"classList",
	"style",
	"innerHTML",
	"innerText",
	"textContent",
	"appendChild",
	"removeChild",
	"addEventListener",
	"removeEventListener",
	"dispatchEvent",
	"preventDefault",
	"stopPropagation",
	"target",
	"currentTarget",
	"parentNode",
	"childNodes",
	"firstChild",
	"lastChild",
	"nextSibling",
	"previousSibling",
	"querySelector",
	"querySelectorAll",
	"getElementById",
	"getAttribute",
	"setAttribute",
	"removeAttribute",
	"dataset",
	"href",
	"src",
	"id",
	"title",
	"type",
	"value",
	"checked",
	"disabled",
	"selected",
	"status",
	"headers",
	"body",
	"method",
	"url",
	"code",
	"data",
	"error",
	"response",
	"request",
	"json",
	"text",
	"ok",
	"redirect",
	"location",
	"hash",
	"search",
	"pathname",
	"host",
	"hostname",
	"protocol",
	"port",
	"origin",
	"userAgent",
	"cookie",
	"localStorage",
	"sessionStorage",
	"setItem",
	"getItem",
	"removeItem"
]);

function mangle_property_names(ast, ctx) {
	const config = ctx.options.mangle.properties;
	if (!config) return;

	const keep_quoted = config.keep_quoted !== false;
	const reserved = config.reserved || [];
	const cache = ctx.options.nameCache && ctx.options.nameCache.props ? ctx.options.nameCache.props : null;

	let name_filter = null;

	if (config.regex !== undefined && config.regex !== null) {
		if (config.regex instanceof RegExp) {
			name_filter = config.regex;
		} else if (typeof config.regex === "string") {
			try {
				name_filter = new RegExp(config.regex);
			} catch (error) {
				ctx.warnings.push(`mangle.properties.regex 无效：${String(config.regex)}`);
			}
		}
	}

	const defined = new Set();
	const used = new Set();
	const blocked = new Set();

	const is_quoted_identifier = (node) => Boolean(node && node.extra && node.extra.quoted_property);

	const member_visitor = (path) => {
		const node = path.node;

		if (node.computed) {
			if (t.isStringLiteral(node.property)) {
				if (keep_quoted) blocked.add(node.property.value);
				used.add(node.property.value);
			}
			return;
		}

		if (!t.isIdentifier(node.property)) return;
		used.add(node.property.name);

		const name = node.property.name;
		if (name === "__proto__" || name === "constructor" || name === "prototype") {
			blocked.add(name);
			return;
		}

		// 原本写成字符串的属性名，在 keep_quoted 下不改
		if (is_quoted_identifier(node.property) && keep_quoted) blocked.add(name);
	};

	traverse(ast, {
		"MemberExpression|OptionalMemberExpression": member_visitor,

		ObjectProperty(path) {
			const node = path.node;
			const inside_pattern = Boolean(path.parentPath && path.parentPath.isObjectPattern && path.parentPath.isObjectPattern());

			if (!node.computed && t.isIdentifier(node.key)) {
				used.add(node.key.name);
				if (is_quoted_identifier(node.key) && keep_quoted) {
					blocked.add(node.key.name);
					return;
				}
				// 解构模式里的键是从对象上读取属性，不能当作"本文件定义"
				if (!inside_pattern) defined.add(node.key.name);
				return;
			}

			if (t.isStringLiteral(node.key)) {
				if (keep_quoted) {
					blocked.add(node.key.value);
				} else if (!inside_pattern) {
					defined.add(node.key.value);
					used.add(node.key.value);
				}
			}
		},

		"ObjectMethod|ClassMethod|ClassProperty"(path) {
			const node = path.node;

			if (!node.computed && t.isIdentifier(node.key)) {
				used.add(node.key.name);
				if (is_quoted_identifier(node.key) && keep_quoted) blocked.add(node.key.name);
				else defined.add(node.key.name);
				return;
			}

			if (t.isStringLiteral(node.key)) {
				if (keep_quoted) {
					blocked.add(node.key.value);
				} else {
					defined.add(node.key.value);
					used.add(node.key.value);
				}
			}
		},

		StringLiteral(path) {
			// 属性位置上的字符串已经在上面处理过
			const parent = path.parentPath;
			if (!parent || !parent.node) return;

			const type = parent.node.type;
			if ((type === "MemberExpression" || type === "OptionalMemberExpression") && parent.node.computed && path.key === "property") return;
			if (type === "ObjectProperty" && path.key === "key") return;
			if ((type === "ObjectMethod" || type === "ClassMethod" || type === "ClassProperty") && path.key === "key") return;

			// 其它字符串可能间接表示属性名（JSON、in、defineProperty 等），保守不改
			blocked.add(path.node.value);
		}
	});

	if (defined.size === 0) return;

	const names = [];
	for (const name of defined) {
		if (blocked.has(name)) continue;
		if (name_filter) {
			name_filter.lastIndex = 0;
			if (!name_filter.test(name)) continue;
		}
		if (BUILTIN_PROPERTY_NAMES.has(name)) continue;
		if (!is_identifier_name(name)) continue;
		if (matches_reserved(name, reserved)) continue;
		names.push(name);
	}

	if (names.length === 0) return;

	// 新名字不能与已有的任何属性名/字符串冲突
	const taken = new Set();
	for (const name of used) taken.add(name);
	for (const name of blocked) taken.add(name);
	for (const name of defined) taken.add(name);

	const map = new Map();
	const allocator = { cursor: 0, alphabet: ctx.alphabet };

	for (const name of names) {
		let new_name = null;
		const cached = cache && typeof cache[name] === "string" ? cache[name] : null;

		if (cached && is_identifier_name(cached) && !taken.has(cached)) {
			new_name = cached;
			taken.add(cached);
		} else {
			new_name = allocate_name(taken, allocator);
			if (cache) cache[name] = new_name;
		}

		map.set(name, new_name);
	}

	if (map.size === 0) return;

	if (ctx.options.report) {
		map.forEach((new_name, old_name) => report(ctx, `属性名改写：${old_name} -> ${new_name}`));
	}

	const rename_key = (node) => {
		if (node.computed) {
			if (!t.isStringLiteral(node.key)) return false;
			const target = map.get(node.key.value);
			if (!target) return false;
			node.key = t.identifier(target);
			node.computed = false;
			return true;
		}

		if (t.isIdentifier(node.key)) {
			const target = map.get(node.key.name);
			if (!target) return false;
			node.key = t.identifier(target);
			return true;
		}

		if (t.isStringLiteral(node.key)) {
			const target = map.get(node.key.value);
			if (!target || keep_quoted) return false;
			node.key = t.identifier(target);
			return true;
		}

		return false;
	};

	traverse(ast, {
		"MemberExpression|OptionalMemberExpression"(path) {
			const node = path.node;
			if (!node.computed && t.isIdentifier(node.property)) {
				const target = map.get(node.property.name);
				if (target) {
					node.property = t.identifier(target);
					ctx.stats.property_short++;
				}
				return;
			}

			if (node.computed && t.isStringLiteral(node.property) && !keep_quoted) {
				const target = map.get(node.property.value);
				if (target) {
					node.property = t.stringLiteral(target);
					ctx.stats.property_short++;
				}
			}
		},

		ObjectProperty(path) {
			const node = path.node;
			if (node.shorthand) {
				const target = map.get(node.key.name);
				if (!target) return;
				node.shorthand = false;
				node.key = t.identifier(target);
				if (t.isIdentifier(node.value)) node.value = t.identifier(node.value.name);
				ctx.stats.property_short++;
				return;
			}

			if (rename_key(node)) ctx.stats.property_short++;
		},

		"ObjectMethod|ClassMethod|ClassProperty"(path) {
			if (rename_key(path.node)) ctx.stats.property_short++;
		}
	});
}

// -=[ 处理：属性名缩写 ]- 结束 //

// -=[ 输出前的结构调整 ]- 开始 //

/**
 * 给单语句的 if / 循环体补上花括号。
 */
function add_braces(ast) {
	const wrap = (node, key) => {
		const child = node[key];
		if (!child || t.isBlockStatement(child)) return;
		// else if 保持原样
		if (key === "alternate" && t.isIfStatement(child)) return;
		node[key] = t.blockStatement([child]);
	};

	traverse(ast, {
		IfStatement(path) {
			wrap(path.node, "consequent");
			wrap(path.node, "alternate");
		},
		"ForStatement|ForInStatement|ForOfStatement|WhileStatement|DoWhileStatement|WithStatement"(path) {
			wrap(path.node, "body");
		}
	});
}

/**
 * 给对象键统一加上引号。
 */
function quote_object_keys(ast) {
	const quote_key = (node) => {
		if (node.computed) return;

		if (t.isIdentifier(node.key)) {
			node.key = t.stringLiteral(node.key.name);
		}

		if (node.shorthand) {
			node.shorthand = false;
			if (t.isIdentifier(node.value)) node.value = t.identifier(node.value.name);
		}
	};

	traverse(ast, {
		ObjectProperty(path) {
			quote_key(path.node);
		},
		"ObjectMethod|ClassMethod|ClassProperty"(path) {
			quote_key(path.node);
		}
	});
}

/**
 * 给立即执行函数外面再包一层括号。
 */
function wrap_iife_statements(ast, ctx) {
	if (!ctx.options.output.wrap_iife) return;

	traverse(ast, {
		ExpressionStatement(path) {
			const expression = path.node.expression;
			if (!t.isCallExpression(expression)) return;
			if (!t.isFunctionExpression(expression.callee) && !t.isArrowFunctionExpression(expression.callee)) return;

			path.node.expression = t.parenthesizedExpression(expression);
			ctx.stats.wrap_iife++;
			report(ctx, "立即执行函数加括号");
		}
	});
}

/**
 * WebKit/Safari 对“函数表达式作为属性访问 / 调用基址”的解析存在兼容问题，
 * 显式包一层括号。
 */
function apply_webkit_parentheses(ast) {
	traverse(ast, {
		"MemberExpression|OptionalMemberExpression"(path) {
			const object = path.node.object;

			if (t.isFunctionExpression(object) || t.isClassExpression(object)) {
				path.node.object = t.parenthesizedExpression(object);
				return;
			}

			if (t.isCallExpression(object) && (t.isFunctionExpression(object.callee) || t.isClassExpression(object.callee))) {
				path.node.object = t.parenthesizedExpression(object);
			}
		}
	});
}

// -=[ 输出前的结构调整 ]- 结束 //

// -=[ 输出 ]- 开始 //

function generate_output(ast, ctx, source, input_meta) {
	const output = ctx.options.output;
	const source_map = ctx.options.sourceMap;

	if (output.braces) add_braces(ast);
	if (output.quote_keys) quote_object_keys(ast);
	if (output.wrap_iife) wrap_iife_statements(ast, ctx);
	if (ctx.options.webkit) apply_webkit_parentheses(ast);

	// 指定引号风格时，去掉源码里的原始引号信息，交给生成器统一处理
	if (output.quote_style) {
		traverse(ast, {
			StringLiteral(path) {
				if (path.node.extra) delete path.node.extra;
			},
			DirectiveLiteral(path) {
				if (path.node.extra) delete path.node.extra;
			}
		});
	}

	const generator_options = {
		compact: !output.beautify,
		minified: !output.beautify,
		retainLines: Boolean(output.preserve_line),
		comments: false
	};

	if (output.quote_style) {
		generator_options.jsescOption = { minimal: !output.ascii_only, quotes: output.quote_style };
	} else {
		generator_options.jsescOption = { minimal: !output.ascii_only };
	}

	if (output.comments === true || output.comments === "all") {
		generator_options.comments = true;
	} else if (output.comments === "some") {
		generator_options.comments = true;
		generator_options.shouldPrintComment = (value) => /^!|@license|@preserve|@cc_on/i.test(value);
	} else if (output.comments instanceof RegExp) {
		generator_options.comments = true;
		generator_options.shouldPrintComment = (value) => {
			output.comments.lastIndex = 0;
			return output.comments.test(value);
		};
	}

	if (source_map) {
		generator_options.sourceMaps = true;
		generator_options.sourceFileName = (input_meta && input_meta.filename) || source_map.source || "input.js";
		if (source_map.root) generator_options.sourceRoot = source_map.root;
		if (source_map.content && typeof source_map.content === "object") {
			generator_options.inputSourceMap = source_map.content;
		}
	}

	const generated = generate(ast, generator_options, source);

	let code = generated.code;
	let map = null;

	if (ctx.expression_mode) {
		// 表达式模式不需要末尾分号（外层包了括号，映射首行要左移一列）
		code = code.replace(/;\s*$/, "");
	}

	if (source_map) {
		map = finalize_map(generated.map, source_map, input_meta, source);

		if (ctx.expression_mode) map = shift_map_columns(map, 0, -1);

		let url = null;
		if (source_map.inline) {
			url = "data:application/json;charset=utf-8;base64," + Buffer.from(JSON.stringify(map), "utf8").toString("base64");
		} else if (source_map.url) {
			url = source_map.url;
		}

		if (url) code += "\n//# sourceMappingURL=" + url;
	}

	if (output.shebang === false) {
		const before = code;
		code = strip_shebang(code);
		// 去掉 shebang 后所有行上移一行，映射要同步
		if (code !== before && map) map = shift_map(map, -1);
	}

	const indent_spaces = (output.indent_start || 0) + (output.indent_level || 0) * 4;

	if (indent_spaces > 0) {
		if (map) {
			ctx.warnings.push("同时使用 sourceMap 与 indent_start/indent_level 会破坏映射，已忽略缩进选项。");
		} else {
			code = indent_lines(code, indent_spaces);
		}
	}

	if (output.preamble) {
		const added_lines = count_newlines(output.preamble) + 1;
		code = insert_preamble(code, output.preamble);
		if (map) map = shift_map(map, added_lines);
	}

	if (output.inline_script) {
		const escaped = code.replace(/<\/script/gi, "<\\/script");
		if (escaped !== code && map) {
			ctx.warnings.push("同时使用 inline_script 与 sourceMap 时，转义会改变列位置，映射可能有少量偏差。");
		}
		code = escaped;
	}

	const width = output.max_line_len || output.width || 0;

	if (width > 0) {
		if (map) {
			ctx.warnings.push("同时使用 sourceMap 与 max_line_len 时行宽控制会破坏映射，已忽略 max_line_len。");
		} else {
			code = wrap_lines(code, width);
		}
	}

	if (output.semicolons === false) {
		if (map) {
			ctx.warnings.push("同时使用 sourceMap 与 semicolons=false 会破坏映射，已忽略 semicolons=false。");
		} else {
			code = strip_semicolons(code);
		}
	}

	return {
		code,
		map: map ? JSON.stringify(map) : null
	};
}

function strip_shebang(code) {
	if (code.indexOf("#!") !== 0) return code;
	const newline = code.indexOf("\n");
	return newline === -1 ? "" : code.slice(newline + 1);
}

function insert_preamble(code, preamble) {
	if (code.indexOf("#!") !== 0) return preamble + "\n" + code;

	const newline = code.indexOf("\n");
	if (newline === -1) return code + "\n" + preamble;
	return code.slice(0, newline + 1) + preamble + "\n" + code.slice(newline + 1);
}

function count_newlines(text) {
	let count = 0;
	for (let index = 0; index < text.length; index++) {
		if (text.charCodeAt(index) === 10) count++;
	}
	return count;
}

// -=[ 输出 ]- 结束 //

// -=[ 入口 ]- 开始 //

function create_context(options, ast, source) {
	return {
		options: options,
		stats: create_stats(),
		warnings: [],
		reports: [],
		alphabet: source ? build_alphabet(source) : DEFAULT_ALPHABET,
		ast: ast || null,
		expression_mode: false
	};
}

/**
 * 检测动态作用域（eval / with），必要时关闭依赖作用域的优化。
 */
function apply_dynamic_scope_guard(ast, ctx) {
	if (!has_dynamic_scope(ast)) return;

	ctx.warnings.push("检测到 eval 或 with 语句，已自动关闭与作用域相关的压缩、改名处理。");
	disable_dynamic_scope_sensitive(ctx.options);
}

/**
 * 执行全部压缩与改名处理（原地修改 AST）。
 */
function run_compression(ast, ctx) {
	const options = ctx.options;
	const compress_passes = Math.max(1, options.compress.passes || 1);

	for (let round = 0; round < compress_passes; round++) {
		run_safely("指令行去重", ctx, () => simplify_directives(ast, ctx));
		run_safely("删除 debugger", ctx, () => drop_debugger_statements(ast, ctx));
		run_safely("删除 console 调用", ctx, () => drop_console_calls(ast, ctx));
		run_safely("删除不可达代码", ctx, () => remove_dead_code(ast, ctx));
		run_safely("删除无副作用语句", ctx, () => remove_side_effect_free_statements(ast, ctx));
		run_safely("简单函数内联", ctx, () => inline_simple_functions(ast, ctx));
		run_safely("arguments 改写", ctx, () => replace_arguments_indexes(ast, ctx));
		run_safely("变量内联", ctx, () => collapse_single_use_variables(ast, ctx));
		run_safely("变量传播", ctx, () => reduce_single_assignments(ast, ctx));
		run_safely("常量折叠", ctx, () => fold_constants(ast, ctx));
		run_safely("unsafe 数学运算", ctx, () => apply_unsafe_math(ast, ctx));
		run_safely("赋值化简", ctx, () => simplify_assignments(ast, ctx));
		run_safely("undefined 替换", ctx, () => replace_undefined_references(ast, ctx));
		run_safely("循环化简", ctx, () => simplify_loops(ast, ctx));
		run_safely("合并 if 返回", ctx, () => merge_if_return(ast, ctx));
		run_safely("条件表达式简化", ctx, () => simplify_conditionals(ast, ctx));
		run_safely("布尔值化简", ctx, () => simplify_booleans(ast, ctx));
		run_safely("switch 改成 if", ctx, () => switch_to_if(ast, ctx));
		run_safely("switch 化简", ctx, () => simplify_switches(ast, ctx));
		run_safely("箭头函数化简", ctx, () => simplify_arrow_functions(ast, ctx));
		run_safely("属性化简", ctx, () => simplify_properties(ast, ctx));
		run_safely("unsafe 原型改写", ctx, () => apply_unsafe_proto(ast, ctx));
		run_safely("unsafe 正则改写", ctx, () => apply_unsafe_regexp(ast, ctx));
		run_safely("空语句删除", ctx, () => remove_empty_statements(ast, ctx));
		run_safely("合并变量声明", ctx, () => join_variable_declarations(ast, ctx));
		run_safely("合并表达式语句", ctx, () => join_expression_statements(ast, ctx));
		run_safely("删除未使用的参数", ctx, () => drop_unused_arguments(ast, ctx));
		run_safely("未使用的函数删除", ctx, () => remove_unused_functions(ast, ctx));
		run_safely("未使用的变量删除", ctx, () => remove_unused_variables(ast, ctx));
		run_safely("变量声明提升", ctx, () => hoist_variable_declarations(ast, ctx));
		run_safely("函数声明提升", ctx, () => hoist_function_declarations(ast, ctx));
	}

	run_safely("名称缩短", ctx, () => mangle_names(ast, ctx));
	run_safely("属性名缩写", ctx, () => mangle_property_names(ast, ctx));
}

/**
 * 只解析源码，不做任何处理。
 */
function parse_source(source, options, input_meta) {
	try {
		const parse_options = build_parse_options(options, input_meta);

		if (options.parse.expression) {
			const ast = parser.parse("(" + source + ")", parse_options);
			const body = ast.program.body;

			if (body.length !== 1 || !t.isExpressionStatement(body[0])) {
				return { ast: null, error: new SyntaxError("expression 模式下只允许单个表达式。") };
			}

			return { ast: ast, expression: body[0].expression, error: null };
		}

		return { ast: parser.parse(source, parse_options), error: null };
	} catch (error) {
		return { ast: null, error: normalize_parse_error(error) };
	}
}

/**
 * 只对 AST 做压缩与改名（原地修改）。
 */
function transform_ast(ast, input_options, source) {
	const ctx = create_context(clone_options(input_options), ast, source);

	apply_dynamic_scope_guard(ast, ctx);
	run_compression(ast, ctx);

	return { ast: ast, stats: ctx.stats, warnings: ctx.warnings, reports: ctx.reports };
}

/**
 * 只把 AST 生成代码（不修改传入的 AST）。
 */
function generate_ast(ast, input_options, source, input_meta) {
	const ctx = create_context(clone_options(input_options), null, "");

	try {
		const output = generate_output(t.cloneNode(ast, true), ctx, source || "", input_meta);
		return { code: output.code, map: output.map, error: null, warnings: ctx.warnings, reports: ctx.reports };
	} catch (error) {
		return { code: undefined, map: null, error: error, warnings: ctx.warnings, reports: ctx.reports };
	}
}

/**
 * 对已有 AST 做压缩 + 生成（原地修改）。
 */
function minify_ast(ast, input_options, source, input_meta) {
	const ctx = create_context(clone_options(input_options), ast, source);

	apply_dynamic_scope_guard(ast, ctx);
	run_compression(ast, ctx);

	try {
		const output = generate_output(ast, ctx, source || "", input_meta);
		return { code: output.code, map: output.map, error: null, warnings: ctx.warnings, stats: ctx.stats, reports: ctx.reports };
	} catch (error) {
		return { code: undefined, map: null, error: error, warnings: ctx.warnings, stats: ctx.stats, reports: ctx.reports };
	}
}

/**
 * 压缩 JavaScript 代码。
 * @param {string} source 源码
 * @param {Object} options 已经归一化过的选项
 * @param {Object} [input_meta] { filename, files }
 * @returns {{code: (string|undefined), map: (string|null), error: (Error|null), warnings: string[], stats: Object}}
 */
function minify_source(source, input_options, input_meta) {
	const options = clone_options(input_options);
	const ctx = create_context(options, null, source);

	let input_source = source;

	// 续接输入 source map：content=inline 时从源码注释里取出
	if (options.sourceMap && options.sourceMap.content === "inline") {
		const inline_map = extract_inline_map(source);

		if (inline_map) {
			options.sourceMap.content = inline_map;
			input_source = strip_inline_map_comment(source);
		} else {
			ctx.warnings.push("未在源码中找到内联 source map，已忽略 sourceMap.content=inline。");
			options.sourceMap.content = null;
		}
	}

	const parsed = parse_source(input_source, options, input_meta);

	if (parsed.error) {
		return { code: undefined, map: null, error: parsed.error, warnings: ctx.warnings, stats: ctx.stats };
	}

	ctx.ast = parsed.ast;
	ctx.expression_mode = Boolean(options.parse.expression);

	apply_dynamic_scope_guard(parsed.ast, ctx);
	run_compression(parsed.ast, ctx);

	try {
		const output = generate_output(parsed.ast, ctx, input_source, input_meta);
		return { code: output.code, map: output.map, error: null, warnings: ctx.warnings, stats: ctx.stats, reports: ctx.reports };
	} catch (error) {
		return { code: undefined, map: null, error: error, warnings: ctx.warnings, stats: ctx.stats, reports: ctx.reports };
	}
}

/**
 * 复制一份选项，避免压缩过程修改调用方传入（或已归一化）的选项对象。
 */
function clone_options(options) {
	return {
		compress: Object.assign({}, options.compress, { pure_funcs: (options.compress.pure_funcs || []).slice() }),
		mangle: Object.assign({}, options.mangle, {
			reserved: (options.mangle.reserved || []).slice(),
			properties: options.mangle.properties ? Object.assign({}, options.mangle.properties) : false
		}),
		output: Object.assign({}, options.output),
		parse: Object.assign({}, options.parse, { plugins: (options.parse.plugins || []).slice() }),
		sourceMap: options.sourceMap ? Object.assign({}, options.sourceMap) : false,
		// nameCache 需要跨调用复用，保留引用
		nameCache: options.nameCache || null,
		report: Boolean(options.report),
		target: options.target || "esnext",
		ie8: Boolean(options.ie8),
		safari10: Boolean(options.safari10),
		webkit: Boolean(options.webkit)
	};
}

function disable_dynamic_scope_sensitive(options) {
	const compress = options.compress;
	compress.unused_functions = false;
	compress.unused_variables = false;
	compress.unused_toplevel_functions = false;
	compress.unused_toplevel_variables = false;
	compress.inline_literals = false;
	compress.collapse_vars = false;
	compress.reduce_vars = false;
	compress.conditionals = false;
	compress.evaluate = false;
	compress.side_effects = false;
	compress.dead_code = false;
	compress.if_return = false;
	compress.sequences = false;
	compress.properties = false;
	compress.inline = false;
	compress.arguments = false;
	compress.keep_fargs = true;

	const mangle = options.mangle;
	mangle.variables = false;
	mangle.functions = false;
	mangle.toplevel_variables = false;
	mangle.toplevel_functions = false;
	mangle.properties = false;
}

function build_parse_options(options, input_meta) {
	const parse = options.parse;

	const parse_options = {
		sourceType: parse.sourceType,
		allowReturnOutsideFunction: Boolean(parse.allowReturnOutsideFunction),
		plugins: parse.plugins
	};

	if (input_meta && input_meta.filename) parse_options.sourceFilename = input_meta.filename;

	return parse_options;
}

/**
 * 统一错误对象：解析失败时 Babel 抛出的 SyntaxError 已经带有行列信息。
 */
function normalize_parse_error(error) {
	if (!error) return new Error("解析失败，原因未知。");
	if (error instanceof Error) return error;
	return new Error(String(error));
}

// -=[ 入口 ]- 结束 //

module.exports = {
	minify_source,
	parse_source,
	transform_ast,
	generate_ast,
	minify_ast
};
