"use strict";

/*
 * Complete English option reference used to generate README and site docs.
 * Defaults match en/core.js (defaultOptions).
 */

const GROUPS = [
	{
		id: "compress",
		title: "compress — optimization",
		options: [
			["unused", true, "Remove unused local functions and variables."],
			["toplevel", false, "Also compress and mangle top-level declarations."],
			["dead_code", true, "Remove code after return, throw and other unreachable code."],
			["side_effects", true, "Drop expressions and statements with no side effects."],
			["join_vars", true, "Merge adjacent var, let and const declarations."],
			["sequences", true, "Merge consecutive expression statements into comma sequences."],
			["if_return", true, "Merge if/return branches where equivalent."],
			["booleans", true, "Rewrite true to !0 and false to !1."],
			["assignments", true, "Simplify assignments and increment/decrement expressions."],
			["directives", true, "Deduplicate directive prologues such as use strict."],
			["loops", true, "Simplify while(true), for(;;), do-while(false) and similar loops."],
			["switches", true, "Remove trailing breaks and convert simple switches to if."],
			["inline", true, "Inline simple single-use functions with a single return."],
			["arguments", true, "Rewrite arguments[0] to the corresponding parameter name."],
			["arrows", false, "Convert function callbacks to arrow functions (ES6+, opt-in)."],
			["hoist_funs", false, "Move function declarations to the top of their scope."],
			["hoist_vars", false, "Merge nested var declarations into the function top."],
			["unsafe_undefined", false, "Replace undefined references with void 0 (unsafe if shadowed)."],
			["unsafe_math", false, "Rewrite Math.pow(x, 2) and x ** 2 as multiplication (unsafe)."],
			["unsafe_proto", false, "Rewrite prototype access (unsafe)."],
			["unsafe_regexp", false, "Convert RegExp constructors to regular expression literals."],
			["properties", true, "Simplify property access such as o[\"a\"] to o.a."],
			["empty_statement", true, "Remove empty statements and empty else branches."],
			["conditionals", true, "Convert if statements to ternaries or short-circuit expressions."],
			["inline_literals", true, "Inline constant references at their use sites."],
			["collapse_vars", true, "Merge single-use variables into their use sites."],
			["reduce_vars", true, "Propagate single-assignment constant variables."],
			["evaluate", true, "Fold constant expressions such as 1 + 2 to 3."],
			["drop_debugger", true, "Remove debugger statements."],
			["drop_console", false, "Remove console.* calls. This changes runtime behavior."],
			["pure_getters", false, "Treat property reads as pure and remove them when safe (unsafe)."],
			["keep_fargs", true, "Keep unused function parameters (safer)."],
			["pure_funcs", [], "Function calls that may be removed when their result is unused."],
			["passes", 1, "Number of compression passes. The web UI uses 2 by default."],
			["unused_functions", null, "Override unused handling for functions: true or false."],
			["unused_variables", null, "Override unused handling for variables: true or false."],
			["unused_toplevel_functions", null, "Override unused handling for top-level functions."],
			["unused_toplevel_variables", null, "Override unused handling for top-level variables."]
		]
	},
	{
		id: "mangle",
		title: "mangle — renaming",
		options: [
			["variables", true, "Rename local variables to short names."],
			["functions", true, "Rename local functions to short names."],
			["toplevel", false, "Rename top-level names. Enable only when no external references exist."],
			["keep_classnames", false, "Do not rename class names."],
			["toplevel_variables", null, "Override top-level variable renaming: true or false."],
			["toplevel_functions", null, "Override top-level function renaming: true or false."],
			["reserved", [], "Names that must not be renamed; supports strings and /regex/."],
			["properties", false, "Mangle property names. Can be an object with reserved, keep_quoted and regex."]
		]
	},
	{
		id: "output",
		title: "output — formatting",
		options: [
			["beautify", false, "Pretty-print output with line breaks and indentation."],
			["comments", false, "Keep comments: false removes all, true keeps all, \"some\" keeps @license."],
			["ascii_only", false, "Escape non-ASCII characters."],
			["quote_style", null, "Quote style: \"single\", \"double\" or \"backtick\"."],
			["preamble", "", "Text prepended to the output."],
			["inline_script", false, "Escape </script so output can be embedded in HTML."],
			["shebang", true, "Keep the first shebang line."],
			["preserve_line", false, "Try to preserve original line numbers."],
			["braces", false, "Add braces to single-statement if and loop bodies."],
			["quote_keys", false, "Quote all object keys."],
			["keep_quoted_props", false, "Keep quotes on object keys that were quoted."],
			["max_line_len", 0, "Wrap lines after this many characters; 0 disables wrapping."],
			["width", 0, "Alias for max_line_len."],
			["wrap_iife", false, "Wrap immediately invoked function expressions in extra parentheses."],
			["semicolons", true, "Emit semicolons. false omits optional semicolons."],
			["indent_start", 0, "Extra spaces at the start of each line."],
			["indent_level", 0, "Initial indentation level; each level is 4 spaces."]
		]
	},
	{
		id: "parse",
		title: "parse — parser",
		options: [
			["sourceType", "unambiguous", "Source type: \"script\", \"module\" or \"unambiguous\"."],
			["plugins", [], "Babel parser plugins, such as jsx or typescript."],
			["allowReturnOutsideFunction", false, "Allow return statements outside functions."],
			["expression", false, "Parse the input as a single expression."]
		]
	},
	{
		id: "top",
		title: "Top-level options",
		options: [
			["sourceMap", false, "Enable source maps. Can be true or an object with filename, url, root, source, includeSources, inline and content."],
			["target", "esnext", "Output ES target: es5, es2015 ... es2022 or esnext."],
			["nameCache", null, "Reuse renaming results across builds; pass an object and persist it."],
			["report", true, "Collect per-operation optimization reports."],
			["ie8", false, "IE8-compatible mangling and property output."],
			["safari10", false, "Safari 10/11 loop-scope compatibility."],
			["webkit", false, "Safari/WebKit compatibility."]
		]
	}
];

module.exports = { GROUPS };
