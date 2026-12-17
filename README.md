# JShaman-JSMinify

A fast JavaScript minifier for the CLI, Node.js and build tools.

**Website:** <https://jshaman-jsminify.github.io/>

- **38 compression optimizations** and **70+ configurable options**
- Safe, AST-based minification — not regex replacement
- Variable / function / property mangling
- Source maps and `nameCache`
- **ES5–ES2022 output targets** via Babel preset-env
- Webpack 4/5, Rollup and Vite adapters included

> JShaman-JSMinify is the JavaScript minification tool in the JShaman family.
> For JavaScript obfuscation and code protection, visit [jshaman.com](https://jshaman.com/).

## Installation

```bash
# CLI
npm install -g jshaman-jsminify

# Library
npm install jshaman-jsminify
```

Requires Node.js 12 or newer.

## CLI

```bash
jshaman-jsminify input.js -o input.min.js

# compress + mangle
jshaman-jsminify input.js -c -m -o input.min.js

# read stdin / write stdout
jshaman-jsminify -c -m < input.js > input.min.js

# target ES5
jshaman-jsminify input.js --target es5 -o input.es5.min.js

# source map
jshaman-jsminify input.js -o input.min.js --source-map

# multiple files are concatenated in order
jshaman-jsminify a.js b.js -c -m -o bundle.min.js
```

All paths are relative to the current working directory. `-o` sets the JS path; `--source-map` writes `<output>.map` next to it unless `inline` or `map-file=` is used.

Run `jshaman-jsminify --help` for all flags.

| Flag | Description |
|---|---|
| `-o, --output <file>` | Write output to a file; stdout by default |
| `-c, --compress [opts]` | Enable compression (default); accepts `key=value` options |
| `--no-compress` | Disable compression |
| `-m, --mangle [opts]` | Enable variable/function mangling (default) |
| `--no-mangle` | Disable mangling |
| `--mangle-toplevel` | Also mangle top-level names |
| `--mangle-props` | Mangle property names (opt-in, risky) |
| `--target <es5\|es2015\|...\|esnext>` | Downlevel syntax before minifying |
| `--source-map` | Generate a source map |
| `--name-cache <file>` | Reuse renaming results across builds |
| `--ie8`, `--safari10`, `--webkit` | Compatibility modes |
| `--no-report` | Disable per-operation optimization details |

### All CLI flags

| Flag | Description |
|---|---|
| `-o, --output <file>` | Write output to a file; stdout by default. |
| `-c, --compress [opts]` | Enable compression (default); accepts key=value options. |
| `--no-compress` | Disable compression. |
| `--drop-console` | Remove console.* calls. |
| `--no-drop-console` | Keep console.* calls. |
| `--no-debugger` | Remove debugger statements (default). |
| `--passes <n>` | Number of compression passes (default 1). |
| `--no-keep-fargs` | Remove unused function parameters. |
| `-m, --mangle [opts]` | Enable variable/function mangling (default). |
| `--no-mangle` | Disable mangling. |
| `--mangle-toplevel` | Also mangle top-level names. |
| `--keep-fnames` | Keep function names. |
| `--keep-classnames` | Keep class names. |
| `--mangle-props [opts]` | Mangle property names; reserved=a,b; keep_quoted=false. |
| `--reserved <names>` | Names to keep; comma-separated, /regex/ supported. |
| `--toplevel` | Process top-level declarations too. |
| `-b, --beautify [opts]` | Beautify output without whitespace compression. |
| `--comments [value]` | Keep comments: all, some (@license) or /regex/. |
| `--quote-style <style>` | Quote style: single, double or backtick. |
| `--preamble <text>` | Prepend text to the output. |
| `--inline-script` | Escape `</script>` for inline HTML. |
| `--no-shebang` | Remove the shebang line. |
| `--preserve-line` | Try to preserve original line numbers. |
| `--braces` | Add braces to single-statement bodies. |
| `--quote-keys` | Quote all object keys. |
| `--keep-quoted-props` | Keep existing object-key quotes. |
| `--width <columns>` | Wrap lines after this width; 0 disables wrapping. |
| `--indent-start <n>` | Extra leading spaces. |
| `--indent-level <n>` | Initial indent level; 4 spaces per level. |
| `--no-semicolons` | Omit optional semicolons. |
| `--wrap-iife` | Wrap IIFEs in extra parentheses. |
| `--ie8` | IE8-compatible mangling and property output. |
| `--safari10` | Safari 10/11 loop-scope compatibility. |
| `--webkit` | Safari/WebKit compatibility. |
| `--ascii-only` | Output ASCII only. |
| `--target <version>` | Output target: es5, es2015 ... es2022, esnext. |
| `--source-map [opts]` | Generate a source map: map-file=, url=, root=, source=, includeSources=false, inline, content=inline. |
| `--name-cache <file>` | Reuse and save renaming results across builds. |
| `--source-type <type>` | script, module or unambiguous (default). |
| `--parse <options>` | Parser options: expression=true, plugins=[jsx], allowReturnOutsideFunction=true. |
| `--expression` | Parse the input as a single expression. |
| `--no-report` | Disable per-operation optimization details. |
| `--report` | Force optimization details (default). |
| `--stats` | Write compression statistics to stderr. |
| `-V, --version` | Print version. |
| `-h, --help` | Print help. |

## Node API

```js
const fs = require("fs");
const path = require("path");
const { minify } = require("jshaman-jsminify");

// Read the input file relative to the current working directory.
const source = fs.readFileSync("input.js", "utf8");

const result = minify(source, {
	compress: {
		drop_console: true,
		passes: 2
	},
	mangle: {
		toplevel: true
	},
	output: {
		comments: false
	},
	sourceMap: {
		filename: "app.min.js",
		url: "app.min.js.map"
	}
});

if (result.error) throw result.error;

// minify() returns strings; write the files yourself.
// __dirname writes next to this script instead of the current working directory.
const jsFile = path.join(__dirname, "app.min.js");
fs.writeFileSync(jsFile, result.code);
if (result.map) fs.writeFileSync(jsFile + ".map", result.map);

console.log("wrote", jsFile);
```

### Result shape

```js
{
  code: string | undefined,
  map: string | null,
  error: Error | null,
  warnings: string[],
  reports: string[],
  stats: object
}
```

### Other exports

```js
const {
	minify,
	minifyFile,      // Node-only file helper
	parse,
	transform,
	generate,
	minifyAst,
	defaultOptions,
	version
} = require("jshaman-jsminify");
```

### ES output target

```js
const source = "const add = (a, b) => a + b;";
minify(source, { target: "es5" });
```

Accepted values: `es5`, `es2015`, `es2016`, `es2017`, `es2018`, `es2019`,
`es2020`, `es2021`, `es2022`, `esnext` (default).

The target transform uses Babel preset-env. It converts syntax only:

- in the browser, Babel is loaded on demand on the first downlevel run
- no polyfill injection (`Promise`, `Object.assign`, etc. are your responsibility)
- no module bundling (`import` / `export` are preserved)
- ES5 output adds helpers and may be larger than the input

### Source maps

```js
const source = "const answer = 42; console.log(answer);";
const result = minify(source, {
	sourceMap: {
		filename: "app.min.js",
		url: "app.min.js.map",
		includeSources: true
	},
	nameCache: {}
});
```

`minify()` returns `code` and `map` strings. Persist the result yourself:

```js
const fs = require("fs");
const path = require("path");

const jsFile = path.join(__dirname, "app.min.js");
fs.writeFileSync(jsFile, result.code);
if (result.map) fs.writeFileSync(jsFile + ".map", result.map);
```

The CLI writes both files automatically when an output file is supplied:

```bash
jshaman-jsminify input.js -o app.min.js --source-map
# app.min.js + app.min.js.map in the current directory
```

`sourceMap.filename` and `sourceMap.url` only set metadata and the `sourceMappingURL` comment; they do not write files.

`nameCache` keeps renamed identifiers stable across multiple builds.

## Options

```js
minify(source, {
	compress: { /* 38 optimizations */ },
	mangle: { /* variable / property mangling */ },
	output: { /* formatting */ },
	parse: { /* parser */ },
	target: "esnext",
	sourceMap: false,
	nameCache: null,
	report: true,
	ie8: false,
	safari10: false,
	webkit: false
});
```

### Safe defaults

Enabled by default: comment/whitespace cleanup, debugger removal, unused-code
removal, local mangling, function inlining, boolean/conditional simplification,
dead-code removal and constant folding. The CLI/API use one compression pass by
default; the web UI uses two passes.

Off by default (opt-in): `drop_console`, top-level mangling, property mangling,
`unsafe_*`, `arrows`, `pure_getters`, `toplevel`, `beautify` and `sourceMap`.

`drop_console` changes runtime behavior and should be enabled deliberately.

## Complete configuration example

Every supported option is listed explicitly. Enabled options are `true`, disabled options are `false`; values and example values are shown as well.

```js
const { minify } = require("jshaman-jsminify");
const source = "const answer = 42; console.log(answer);";

// All 74 options are set explicitly. Adjust values for your build.
const options = {
	"compress": {
		"unused": true,
		"toplevel": false,
		"dead_code": true,
		"side_effects": true,
		"join_vars": true,
		"sequences": true,
		"if_return": true,
		"booleans": true,
		"assignments": true,
		"directives": true,
		"loops": true,
		"switches": true,
		"inline": true,
		"arguments": true,
		"arrows": false,
		"hoist_funs": false,
		"hoist_vars": false,
		"unsafe_undefined": false,
		"unsafe_math": false,
		"unsafe_proto": false,
		"unsafe_regexp": false,
		"properties": true,
		"empty_statement": true,
		"conditionals": true,
		"inline_literals": true,
		"collapse_vars": true,
		"reduce_vars": true,
		"evaluate": true,
		"drop_debugger": true,
		"drop_console": false,
		"pure_getters": false,
		"keep_fargs": true,
		"pure_funcs": [],
		"passes": 2,
		"unused_functions": true,
		"unused_variables": true,
		"unused_toplevel_functions": false,
		"unused_toplevel_variables": false
	},
	"mangle": {
		"variables": true,
		"functions": true,
		"toplevel": false,
		"keep_classnames": false,
		"toplevel_variables": false,
		"toplevel_functions": false,
		"reserved": [
			"$",
			"jQuery"
		],
		"properties": false
	},
	"output": {
		"beautify": false,
		"comments": "some",
		"ascii_only": false,
		"quote_style": "double",
		"preamble": "/*! My App */",
		"inline_script": false,
		"shebang": true,
		"preserve_line": false,
		"braces": false,
		"quote_keys": false,
		"keep_quoted_props": false,
		"max_line_len": 0,
		"width": 0,
		"wrap_iife": false,
		"semicolons": true,
		"indent_start": 0,
		"indent_level": 0
	},
	"parse": {
		"sourceType": "unambiguous",
		"plugins": [],
		"allowReturnOutsideFunction": false,
		"expression": false
	},
	"sourceMap": {
		"filename": "app.min.js",
		"url": "app.min.js.map",
		"includeSources": true
	},
	"target": "esnext",
	"nameCache": {},
	"report": true,
	"ie8": false,
	"safari10": false,
	"webkit": false
};

const result = minify(source, options);
if (result.error) throw result.error;
```

## Full options reference

All options are optional. Defaults below match the library; the online UI enables a safe subset.

### compress — optimization

| Option | Default | Description | Example |
|---|---|---|---|
| `compress.unused` | `true` | Remove unused local functions and variables. | `function unused(){}` → removed |
| `compress.toplevel` | `false` | Also compress and mangle top-level declarations. | `var G=1` → `var e=1` |
| `compress.dead_code` | `true` | Remove code after return, throw and other unreachable code. | `return 1; work()` → `return 1` |
| `compress.side_effects` | `true` | Drop expressions and statements with no side effects. | `1+2;` → removed |
| `compress.join_vars` | `true` | Merge adjacent var, let and const declarations. | `var a=1; var b=2` → `var a=1,b=2` |
| `compress.sequences` | `true` | Merge consecutive expression statements into comma sequences. | `a(); b()` → `a(),b()` |
| `compress.if_return` | `true` | Merge if/return branches where equivalent. | `if(x)return 1;return 2` → `return x?1:2` |
| `compress.booleans` | `true` | Rewrite true to !0 and false to !1. | `true` → `!0`, `false` → `!1` |
| `compress.assignments` | `true` | Simplify assignments and increment/decrement expressions. | `a=a+1` → `a++` |
| `compress.directives` | `true` | Deduplicate directive prologues such as use strict. | Repeated `"use strict"` → one |
| `compress.loops` | `true` | Simplify while(true), for(;;), do-while(false) and similar loops. | `while(true){}` → `for(;;){}` |
| `compress.switches` | `true` | Remove trailing breaks and convert simple switches to if. | `switch(x){case 1:return 1;break}` → `if(x===1)return 1` |
| `compress.inline` | `true` | Inline simple single-use functions with a single return. | `function f(){return 1} f()` → `1` |
| `compress.arguments` | `true` | Rewrite arguments[0] to the corresponding parameter name. | `arguments[0]` → parameter name |
| `compress.arrows` | `false` | Convert function callbacks to arrow functions (ES6+, opt-in). | `function(){return 1}` → `()=>1` |
| `compress.hoist_funs` | `false` | Move function declarations to the top of their scope. | Function declarations moved to scope top |
| `compress.hoist_vars` | `false` | Merge nested var declarations into the function top. | `if(x){var a=1}` → `var a; if(x)a=1` |
| `compress.unsafe_undefined` | `false` | Replace undefined references with void 0 (unsafe if shadowed). | `undefined` → `void 0` |
| `compress.unsafe_math` | `false` | Rewrite Math.pow(x, 2) and x ** 2 as multiplication (unsafe). | `x**2` → `x*x` |
| `compress.unsafe_proto` | `false` | Rewrite prototype access (unsafe). | `Array.prototype.slice` → `[].slice` |
| `compress.unsafe_regexp` | `false` | Convert RegExp constructors to regular expression literals. | `new RegExp("a")` → `/a/` |
| `compress.properties` | `true` | Simplify property access such as o["a"] to o.a. | `o["a"]` → `o.a` |
| `compress.empty_statement` | `true` | Remove empty statements and empty else branches. | `if(x){}else y()` → `if(!x)y()` |
| `compress.conditionals` | `true` | Convert if statements to ternaries or short-circuit expressions. | `if(x)y()` → `x&&y()` |
| `compress.inline_literals` | `true` | Inline constant references at their use sites. | `var X=1; f(X)` → `f(1)` |
| `compress.collapse_vars` | `true` | Merge single-use variables into their use sites. | `var a=f(); g(a)` → `g(f())` |
| `compress.reduce_vars` | `true` | Propagate single-assignment constant variables. | `var a=1; f(a)` → `f(1)` |
| `compress.evaluate` | `true` | Fold constant expressions such as 1 + 2 to 3. | `1+2` → `3` |
| `compress.drop_debugger` | `true` | Remove debugger statements. | `debugger` → removed |
| `compress.drop_console` | `false` | Remove console.* calls. This changes runtime behavior. | `console.log(1)` → removed |
| `compress.pure_getters` | `false` | Treat property reads as pure and remove them when safe (unsafe). | `obj.x;` → removed (unsafe) |
| `compress.keep_fargs` | `true` | Keep unused function parameters (safer). | `function f(a){}` keeps `a` |
| `compress.pure_funcs` | `[]` | Function calls that may be removed when their result is unused. | `pure()` → removed when unused |
| `compress.passes` | `1` | Number of compression passes. The web UI uses 2 by default. | `passes:1` vs `passes:2` |
| `compress.unused_functions` | `null` | Override unused handling for functions: true or false. | `unused:false, unused_functions:true` |
| `compress.unused_variables` | `null` | Override unused handling for variables: true or false. | `unused:false, unused_variables:true` |
| `compress.unused_toplevel_functions` | `null` | Override unused handling for top-level functions. | `unused_toplevel_functions:true` |
| `compress.unused_toplevel_variables` | `null` | Override unused handling for top-level variables. | `unused_toplevel_variables:true` |

### mangle — renaming

| Option | Default | Description | Example |
|---|---|---|---|
| `mangle.variables` | `true` | Rename local variables to short names. | `var longName` → `var e` |
| `mangle.functions` | `true` | Rename local functions to short names. | `function longName` → `function e` |
| `mangle.toplevel` | `false` | Rename top-level names. Enable only when no external references exist. | Top-level `var G` → `var e` |
| `mangle.keep_classnames` | `false` | Do not rename class names. | `class User` keeps `User` |
| `mangle.toplevel_variables` | `null` | Override top-level variable renaming: true or false. | Top-level variables only |
| `mangle.toplevel_functions` | `null` | Override top-level function renaming: true or false. | Top-level functions only |
| `mangle.reserved` | `[]` | Names that must not be renamed; supports strings and /regex/. | `reserved:["$"]` keeps `$` |
| `mangle.properties` | `false` | Mangle property names. Can be an object with reserved, keep_quoted and regex. | `o.longName` → `o.e` |

### output — formatting

| Option | Default | Description | Example |
|---|---|---|---|
| `output.beautify` | `false` | Pretty-print output with line breaks and indentation. | Compact output → indented lines |
| `output.comments` | `false` | Keep comments: false removes all, true keeps all, "some" keeps @license. | `false` removes comments |
| `output.ascii_only` | `false` | Escape non-ASCII characters. | `café` → `\u00e9` |
| `output.quote_style` | `null` | Quote style: "single", "double" or "backtick". | `"a"` → `'a'` |
| `output.preamble` | `""` | Text prepended to the output. | `/* build */` at file top |
| `output.inline_script` | `false` | Escape </script so output can be embedded in HTML. | `</script>` → `\x3c/script>` |
| `output.shebang` | `true` | Keep the first shebang line. | `#!/usr/bin/env node` kept |
| `output.preserve_line` | `false` | Try to preserve original line numbers. | Original line numbers kept |
| `output.braces` | `false` | Add braces to single-statement if and loop bodies. | `if(x)y()` → `if(x){y()}` |
| `output.quote_keys` | `false` | Quote all object keys. | `{a:1}` → `{"a":1}` |
| `output.keep_quoted_props` | `false` | Keep quotes on object keys that were quoted. | `{"a":1}` keeps quotes |
| `output.max_line_len` | `0` | Wrap lines after this many characters; 0 disables wrapping. | Wrap lines at 80 columns |
| `output.width` | `0` | Alias for max_line_len. | Alias of `max_line_len` |
| `output.wrap_iife` | `false` | Wrap immediately invoked function expressions in extra parentheses. | `(function(){})()` → `((function(){})())` |
| `output.semicolons` | `true` | Emit semicolons. false omits optional semicolons. | `a();b();` → `a();b()` |
| `output.indent_start` | `0` | Extra spaces at the start of each line. | Add 2 leading spaces |
| `output.indent_level` | `0` | Initial indentation level; each level is 4 spaces. | Start at indentation level 1 |

### parse — parser

| Option | Default | Description | Example |
|---|---|---|---|
| `parse.sourceType` | `"unambiguous"` | Source type: "script", "module" or "unambiguous". | `script` vs `module` |
| `parse.plugins` | `[]` | Babel parser plugins, such as jsx or typescript. | `plugins:["jsx"]` |
| `parse.allowReturnOutsideFunction` | `false` | Allow return statements outside functions. | `return 1` at top level |
| `parse.expression` | `false` | Parse the input as a single expression. | `a+b` parsed as one expression |

### Top-level options

| Option | Default | Description | Example |
|---|---|---|---|
| `sourceMap` | `false` | Enable source maps. Can be true or an object with filename, url, root, source, includeSources, inline and content. | Emit `output.min.js.map` |
| `target` | `"esnext"` | Output ES target: es5, es2015 ... es2022 or esnext. | `target:"es5"` converts ES6 syntax |
| `nameCache` | `null` | Reuse renaming results across builds; pass an object and persist it. | Same short names across builds |
| `report` | `true` | Collect per-operation optimization reports. | `reports` lists each optimization |
| `ie8` | `false` | IE8-compatible mangling and property output. | IE8-safe catch/property output |
| `safari10` | `false` | Safari 10/11 loop-scope compatibility. | Keep loop-head `let` names |
| `webkit` | `false` | Safari/WebKit compatibility. | WebKit loop/function compatibility |

## Complete examples

Each example lists the options that produce the shown output; unlisted options use the library defaults.

### 1. Remove unused code + local mangling

**unused / mangle**

```js
function app() {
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
app();
```

**Output (default options)**

```js
function app(){function t(e){var c=0;
for(var n=0;n<e.length;n++){
c+=e[n].price*e[n].qty
}return c}console.log(t([
{price:10,qty:2},{price:5,qty:4}
]))}app();
```

unusedHelper is removed; calc becomes t, items becomes e, total becomes c, and i becomes n.

### 2. Remove console and debugger

**drop_console / drop_debugger**

```js
function run(value) {
	console.log("debug", value);
	debugger;
	return value * 2;
}
console.warn("legacy");
console.log(run(3));
```

**Output**

```js
function run(e){return e*2}
```

The top-level run function is kept by default. To remove unused top-level functions too, enable toplevel and unused_toplevel_functions.

### 3. Conditionals, booleans and constant folding

**conditionals / if_return / booleans / evaluate**

```js
function status(ok) {
	if (ok) {
		return true;
	} else {
		return false;
	}
}
console.log(status(1), 1 + 2 * 3);
```

**Output**

```js
function status(t){return!!t}
console.log(status(1),7);
```

Multiple passes apply in pipeline order: if_return → conditionals → booleans → evaluate.

### 4. Turn if/else into a conditional expression

**conditionals**

```js
function notify(x) {
	if (x) {
		console.log("yes");
	} else {
		console.log("no");
	}
}
notify(true);
notify(false);
```

**Output**

```js
function notify(o){
	o?console.log("yes"):console.log("no")
}
notify(!0),notify(!1);
```

booleans rewrites true / false as !0 / !1, and sequences merges the two calls.

### 5. Chained inlining and multiple passes

**inline / passes**

```js
function outer(a) {
	function inner(b) {
		return a + b;
	}
	return inner(2);
}
console.log(outer(1));
```

**Output (toplevel + passes: 2)**

```js
console.log(3);
```

With one pass the output is function outer(n){return n+2}console.log(outer(1));. The second pass completes the outer inlining.

### 6. Property mangling with a regex filter

**mangle.properties**

```js
var user = {
	_secret: "x",
	name: "Tom"
};
console.log(user._secret, user.name);
```

**Output (regex: /^_/)**

```js
var user={e:"x",name:"Tom"};
console.log(user.e,user.name);
```

Property mangling changes object keys and may affect JSON serialization or external callers. Use reserved and regex limits.

### 7. The risk of top-level mangling

**toplevel / mangle.toplevel**

```js
var MyLibrary = {
	version: "1.0.0"
};
console.log(MyLibrary.version);
```

**Output (toplevel: true)**

```js
console.log({version:"1.0.0"}.version);
```

The default output keeps var MyLibrary={version:"1.0.0"};console.log(MyLibrary.version); and preserves the global name. Enable top-level processing only when there are no external references.

### 8. Output formatting combination

**beautify / quote_style / semicolons / indent_start**

```js
output: {
	beautify: true,
	quote_style: "single",
	semicolons: false,
	indent_start: 2
}
```

**Output**

```js
  var s = 'a'
  s && console.log(s)
```

Optional semicolons are omitted only where ASI is safe. A line starting with (, [, / and similar keeps its semicolon.


## Build tools

### Webpack

```js
const JsMinifyPlugin = require("jshaman-jsminify/integrations/webpack");

module.exports = {
	mode: "production",
	optimization: {
		minimize: true,
		minimizer: [
			new JsMinifyPlugin({
				compress: { passes: 2 },
				mangle: { toplevel: true }
			})
		]
	}
};
```

For webpack 4, set `optimization.minimize: false` and add the plugin to
`plugins`.

### Rollup

```js
const jsminify = require("jshaman-jsminify/integrations/rollup");

module.exports = {
	input: "src/index.js",
	output: { file: "dist/bundle.js", format: "cjs", sourcemap: true },
	plugins: [jsminify({ compress: { passes: 2 } })]
};
```

### Vite

```js
const jsminify = require("jshaman-jsminify/integrations/vite");

export default {
	build: { minify: false },
	plugins: [jsminify({ compress: { passes: 2 } })]
};
```

Disable Vite's built-in minifier when using the Vite plugin, otherwise the
output is minified twice.

## Compatibility and safety

- Node.js 12+
- No transpilation unless `target` is set
- No polyfills are injected
- `eval` / `with` cause scope-dependent optimizations to degrade with warnings
- Keep source code in version control and test minified builds

## License

MIT
