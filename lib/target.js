"use strict";

/*
 * 语法降级：使用 Babel preset-env 将源码转换到指定 ES 版本。
 * 只在 target !== "esnext" 时才会被 require，避免无谓加载。
 */

const Babel = require("@babel/standalone");
const { TARGET_BROWSERS } = require("./targets");

function transpile(code, target, meta) {
	const browsers = TARGET_BROWSERS[target];
	if (!browsers) return { code: code, map: null };

	const result = Babel.transform(code, {
		presets: [
			[
				"env",
				{
					targets: browsers,
					modules: false,
					bugfixes: true
				}
			]
		],
		sourceType: "unambiguous",
		filename: (meta && meta.filename) || "input.js",
		sourceMaps: Boolean(meta && meta.sourceMap),
		comments: true,
		compact: false,
		babelrc: false,
		configFile: false
	});

	return {
		code: result.code,
		map: result.map || null
	};
}

module.exports = {
	transpile
};
