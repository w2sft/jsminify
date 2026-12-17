"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const api = require("../index.js");
const CLI = path.join(root, "bin", "jsminify.js");
let passed = 0;

function test(name, fn) {
	try {
		fn();
		passed++;
		console.log("ok   " + name);
	} catch (error) {
		console.error("FAIL " + name);
		console.error(error && error.stack ? error.stack : error);
		process.exitCode = 1;
	}
}

test("English package metadata", () => {
	assert.strictEqual(pkg.version, "1.24.5");
	assert.strictEqual(pkg.main, "index.js");
	assert.strictEqual(pkg.bin["jshaman-jsminify"], "bin/jsminify.js");
	assert.ok(!/[\u4e00-\u9fff]/.test(pkg.description));
	assert.ok(fs.existsSync(path.join(root, "README.md")));
	assert.ok(!fs.existsSync(path.join(root, "README.zh-CN.md")), "English package should not ship the Chinese README");
});

test("English API reports/warnings", () => {
	const result = api.minify("var a = 1; function f(){ var b = 2; return a + b; } console.log(f());", {
		compress: { passes: 2 }
	});

	assert.strictEqual(result.error, null);
	assert.ok(result.reports.length > 0);
	assert.ok(!/[\u4e00-\u9fff]/.test(result.reports.join("\n")));
	assert.ok(result.reports.some((line) => /Inlined variable|Removed|Renamed|Hoisted/.test(line)));
});

test("English CLI help and target", () => {
	const help = spawnSync(process.execPath, [CLI, "--help"], { encoding: "utf8" });
	assert.strictEqual(help.status, 0, help.stderr);
	assert.ok(help.stdout.includes("Usage:"));
	assert.ok(help.stdout.includes("JavaScript minifier"));

	const result = spawnSync(process.execPath, [CLI, "--target", "es5", "--no-mangle"], {
		input: "const add = (a, b = 1) => a + b;\nconsole.log(add(1));\n",
		encoding: "utf8"
	});
	assert.strictEqual(result.status, 0, result.stderr);
	assert.ok(!result.stdout.includes("=>"));
	assert.ok(result.stdout.includes("var"));
});

test("English website is standalone and collapsed", () => {
	const site = path.join(root, "site");
	for (const file of ["index.html", "app.js", "styles.css", "jsminify.browser.js", "babel-standalone.js", "favicon.svg"]) {
		assert.ok(fs.existsSync(path.join(site, file)), "missing " + file);
	}

	const html = fs.readFileSync(path.join(site, "index.html"), "utf8");
	const app = fs.readFileSync(path.join(site, "app.js"), "utf8");
	assert.ok(html.includes('lang="en"'));
	assert.ok(!/[\u4e00-\u9fff]/.test(html));
	assert.ok(html.includes('href="styles.css"'));
	assert.ok(html.includes('src="jsminify.browser.js"'));
	assert.ok(/<div class="tool-card options-card collapsed" id="optionsCard">/.test(html));
	assert.ok(/id="optionsCollapse"[^>]*aria-expanded="false"/.test(html));
	assert.strictEqual((html.match(/class="related-options"/g) || []).length, 3, "related options should be grouped");
	assert.strictEqual((html.match(/class="related-title"/g) || []).length, 2, "only property and comment groups need subheadings");
	assert.ok(html.includes('data-related="properties"') && html.includes('data-related="sourcemap"') && html.includes('data-related="comments"'));
	assert.ok(app.includes('propsGroup') && app.includes('mapGroup'));
	assert.ok(app.includes('script.src = "babel-standalone.js";'));
});

test("Complete README and website reference", () => {
	const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
	const html = fs.readFileSync(path.join(root, "site", "index.html"), "utf8");

	const readmeRows = (readme.match(/^\| `(?:compress|mangle|output|parse)\./gm) || []).length +
		(readme.match(/^\| `(?:sourceMap|target|nameCache|report|ie8|safari10|webkit)` \|/gm) || []).length;
	assert.strictEqual(readmeRows, 74, "README should list all 74 options");
	assert.ok(readme.includes("### All CLI flags"), "README should list all CLI flags");
	assert.strictEqual((readme.match(/^### [1-8]\./gm) || []).length, 8, "README should include 8 complete examples");

	assert.strictEqual((html.match(/class="example-card"/g) || []).length, 8, "website should include 8 complete examples");
	assert.ok(html.includes("Full option reference"), "website should include the full option reference");
	assert.ok(html.includes("All CLI flags"), "website should include all CLI flags");
});

test("Full configuration example is complete and runnable", () => {
	const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
	const section = readme.slice(
		readme.indexOf("## Complete configuration example"),
		readme.indexOf("## Full options reference")
	);
	const match = section.match(/```js\n([\s\S]*?)```/);
	assert.ok(match, "README should contain a full configuration code block");

	const options = new Function("require", match[1] + "\nreturn options;")(function (name) {
		if (name === "jshaman-jsminify") return { minify: api.minify };
		throw new Error("unexpected require " + name);
	});

	const count = ["compress", "mangle", "output", "parse"].reduce(function (n, group) {
		return n + Object.keys(options[group]).length;
	}, 0) + Object.keys(options).filter(function (key) {
		return ["compress", "mangle", "output", "parse"].indexOf(key) === -1;
	}).length;

	assert.strictEqual(count, 74, "full configuration should set all 74 options");
	assert.strictEqual(options.compress.unused_functions, true);
	assert.strictEqual(options.compress.unsafe_math, false);
	assert.strictEqual(options.mangle.properties, false);
	assert.strictEqual(options.target, "esnext");

	const result = api.minify("const answer = 42; console.log(answer);", options);
	assert.strictEqual(result.error, null);

	const html = fs.readFileSync(path.join(root, "site", "index.html"), "utf8");
	assert.ok(html.includes('id="full-config"'), "website should include the full configuration example");
});

if (process.exitCode) {
	console.error("\n" + passed + " passed, failures above");
} else {
	console.log("\n" + passed + "/" + passed + " passed");
}
