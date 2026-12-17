"use strict";

/*
 * rollup 插件（Vite 也可用，见 integrations/vite.js）。
 *
 *   const jsminify = require("jshaman-jsminify/integrations/rollup");
 *   module.exports = {
 *     input: "src/index.js",
 *     output: { file: "dist/bundle.js", format: "cjs", sourcemap: true },
 *     plugins: [jsminify({ compress: { drop_console: true } })]
 *   };
 *
 * 选项与压缩选项一致；另外支持：
 *   sourceMap  是否生成 source map（默认生成；传 false 关闭）
 *   report     是否输出逐项报告（默认关闭）
 */

const { minify } = require("../index.js");

function jsminify(options) {
	const plugin_options = Object.assign({}, options);

	return {
		name: "jshaman-jsminify",

		renderChunk(code, chunk) {
			const minify_options = {};

			for (const key of Object.keys(plugin_options)) {
				minify_options[key] = plugin_options[key];
			}

			minify_options.report = plugin_options.report === true;

			const want_map = plugin_options.sourceMap !== false;

			if (want_map) {
				const map_config = plugin_options.sourceMap && typeof plugin_options.sourceMap === "object" ? plugin_options.sourceMap : {};
				minify_options.sourceMap = Object.assign({}, map_config);
				minify_options.sourceMap.filename = chunk && chunk.fileName ? chunk.fileName : "bundle.js";
				// 由 rollup 自己处理 map 文件，这里不插入注释
				minify_options.sourceMap.url = false;
			}

			const result = minify(code, minify_options);
			if (result.error) throw result.error;

			return {
				code: result.code,
				map: want_map && result.map ? JSON.parse(result.map) : null
			};
		}
	};
}

module.exports = jsminify;
module.exports.default = jsminify;
