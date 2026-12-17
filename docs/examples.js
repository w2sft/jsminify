"use strict";

/*
 * Full before/after examples shared by the README and English website.
 * Code and output are illustrative; actual output depends on options.
 */

module.exports = [
	{
		title: "Remove unused code + local mangling",
		tag: "unused / mangle",
		inputLabel: "Input",
		outputLabel: "Output (default options)",
		input: `function app() {
	function unusedHelper() {
		return 42;
	}

	function calc(items) {
		var total = 0;
		for (var i = 0; i < items.length; i++) {
			total += items[i].price * items[i].qty;
		}
		return total;
	}

	console.log(calc([
		{ price: 10, qty: 2 },
		{ price: 5, qty: 4 }
	]));
}
app();`,
		output: `function app(){function t(e){var c=0;
for(var n=0;n<e.length;n++){
c+=e[n].price*e[n].qty
}return c}console.log(t([
{price:10,qty:2},{price:5,qty:4}
]))}app();`,
		note: "unusedHelper is removed; calc becomes t, items becomes e, total becomes c, and i becomes n."
	},
	{
		title: "Remove console and debugger",
		tag: "drop_console / drop_debugger",
		inputLabel: "Input",
		outputLabel: "Output",
		input: `function run(value) {
	console.log("debug", value);
	debugger;
	return value * 2;
}
console.warn("legacy");
console.log(run(3));`,
		output: `function run(e){return e*2}`,
		note: "The top-level run function is kept by default. To remove unused top-level functions too, enable toplevel and unused_toplevel_functions."
	},
	{
		title: "Conditionals, booleans and constant folding",
		tag: "conditionals / if_return / booleans / evaluate",
		inputLabel: "Input",
		outputLabel: "Output",
		input: `function status(ok) {
	if (ok) {
		return true;
	} else {
		return false;
	}
}
console.log(status(1), 1 + 2 * 3);`,
		output: `function status(t){return!!t}
console.log(status(1),7);`,
		note: "Multiple passes apply in pipeline order: if_return → conditionals → booleans → evaluate."
	},
	{
		title: "Turn if/else into a conditional expression",
		tag: "conditionals",
		inputLabel: "Input",
		outputLabel: "Output",
		input: `function notify(x) {
	if (x) {
		console.log("yes");
	} else {
		console.log("no");
	}
}
notify(true);
notify(false);`,
		output: `function notify(o){
	o?console.log("yes"):console.log("no")
}
notify(!0),notify(!1);`,
		note: "booleans rewrites true / false as !0 / !1, and sequences merges the two calls."
	},
	{
		title: "Chained inlining and multiple passes",
		tag: "inline / passes",
		inputLabel: "Input",
		outputLabel: "Output (toplevel + passes: 2)",
		input: `function outer(a) {
	function inner(b) {
		return a + b;
	}
	return inner(2);
}
console.log(outer(1));`,
		output: `console.log(3);`,
		note: "With one pass the output is function outer(n){return n+2}console.log(outer(1));. The second pass completes the outer inlining."
	},
	{
		title: "Property mangling with a regex filter",
		tag: "mangle.properties",
		inputLabel: "Input",
		outputLabel: "Output (regex: /^_/)",
		input: `var user = {
	_secret: "x",
	name: "Tom"
};
console.log(user._secret, user.name);`,
		output: `var user={e:"x",name:"Tom"};
console.log(user.e,user.name);`,
		note: "Property mangling changes object keys and may affect JSON serialization or external callers. Use reserved and regex limits."
	},
	{
		title: "The risk of top-level mangling",
		tag: "toplevel / mangle.toplevel",
		inputLabel: "Input",
		outputLabel: "Output (toplevel: true)",
		input: `var MyLibrary = {
	version: "1.0.0"
};
console.log(MyLibrary.version);`,
		output: `console.log({version:"1.0.0"}.version);`,
		note: "The default output keeps var MyLibrary={version:\"1.0.0\"};console.log(MyLibrary.version); and preserves the global name. Enable top-level processing only when there are no external references."
	},
	{
		title: "Output formatting combination",
		tag: "beautify / quote_style / semicolons / indent_start",
		inputLabel: "Options",
		outputLabel: "Output",
		input: `output: {
	beautify: true,
	quote_style: "single",
	semicolons: false,
	indent_start: 2
}`,
		output: `  var s = 'a'
  s && console.log(s)`,
		note: "Optional semicolons are omitted only where ASI is safe. A line starting with (, [, / and similar keeps its semicolon."
	}
];
