"use strict";

/*
 * webpack 4 / webpack 5 压缩插件。
 *
 * webpack 5：
 *   const JsMinifyPlugin = require("jshaman-jsminify/integrations/webpack");
 *   module.exports = {
 *     optimization: {
 *       minimize: true,
 *       minimizer: [new JsMinifyPlugin({ compress: { drop_console: true } })]
 *     }
 *   };
 *
 * webpack 4 也可以直接放在 plugins 里：
 *   const JsMinifyPlugin = require("jshaman-jsminify/integrations/webpack");
 *   module.exports = {
 *     optimization: { minimize: false },
 *     plugins: [new JsMinifyPlugin({ compress: { drop_console: true } })]
 *   };
 *
 * 支持的插件选项（其余同压缩选项）：
 *   test / include / exclude   处理哪些资源（正则、字符串、数组或函数）
 *   sourceMap                  是否生成 source map（默认跟随上游）
 *   report                     是否输出逐项报告（默认关闭）
 */

const { minify } = require("../index.js");

const DEFAULT_TEST = /\.(?:mjs|cjs|js)$/;

function matches(value, condition) {
	if (condition === undefined || condition === null) return false;
	if (typeof condition === "function") return Boolean(condition(value));
	if (condition instanceof RegExp) return condition.test(value);
	if (Array.isArray(condition)) {
		for (const item of condition) {
			if (matches(value, item)) return true;
		}
		return false;
	}
	if (typeof condition === "string") return value.indexOf(condition) !== -1;
	return Boolean(condition);
}

function should_process(name, options) {
	if (!DEFAULT_TEST.test(name)) return false;

	const test = options.test === undefined ? DEFAULT_TEST : options.test;
	if (test !== undefined && !matches(name, test)) return false;
	if (options.include !== undefined && !matches(name, options.include)) return false;
	if (options.exclude !== undefined && matches(name, options.exclude)) return false;

	return true;
}

function build_minify_options(options, name, input_map) {
	const result = {};

	for (const key of Object.keys(options)) {
		if (key === "test" || key === "include" || key === "exclude") continue;
		result[key] = options[key];
	}

	// 打包时默认不打印逐项报告
	result.report = options.report === true;

	const want_map = options.sourceMap !== false && (Boolean(options.sourceMap) || Boolean(input_map));

	if (want_map) {
		const map_config = options.sourceMap && typeof options.sourceMap === "object" ? options.sourceMap : {};
		result.sourceMap = Object.assign({}, map_config);
		result.sourceMap.filename = name;
		// 由 webpack 自己生成 map 文件，这里不插入 sourceMappingURL 注释
		result.sourceMap.url = false;
		if (result.sourceMap.includeSources === undefined) result.sourceMap.includeSources = false;
		if (input_map) result.sourceMap.content = input_map;
	}

	return result;
}

function raw_source(code, map_json) {
	return {
		source: function () {
			return code;
		},
		size: function () {
			return Buffer.byteLength(code, "utf8");
		},
		map: function () {
			return map_json ? JSON.parse(map_json) : null;
		},
		sourceAndMap: function () {
			return { source: code, map: map_json ? JSON.parse(map_json) : null };
		}
	};
}

class JsMinifyPlugin {
	constructor(options) {
		this.options = Object.assign({}, options);
	}

	apply(compiler) {
		const options = this.options;
		const webpack = compiler.webpack || null;
		const Compilation = webpack && webpack.Compilation;
		const sources = webpack && webpack.sources;
		const WebpackError = webpack && webpack.WebpackError;

		const handle = (compilation, name, source) => {
			const pair = source && source.sourceAndMap ? source.sourceAndMap() : { source: source ? source.source() : "", map: null };
			const code = typeof pair.source === "string" ? pair.source : String(pair.source);
			const result = minify(code, build_minify_options(options, name, pair.map));

			if (result.error) throw result.error;
			if (result.warnings && result.warnings.length > 0) {
				for (const warning of result.warnings) {
					compilation.warnings.push(WebpackError ? new WebpackError(`JShaman-JSMinify: ${warning}`) : new Error(`JShaman-JSMinify: ${warning}`));
				}
			}

			return result;
		};

		// webpack 5
		if (Compilation && sources && Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_SIZE !== undefined) {
			compiler.hooks.compilation.tap("JsMinifyPlugin", (compilation) => {
				compilation.hooks.processAssets.tap(
					{ name: "JsMinifyPlugin", stage: Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE_SIZE },
					() => {
						for (const name of Object.keys(compilation.assets)) {
							if (!should_process(name, options)) continue;

							const asset = compilation.getAsset(name);
							if (!asset) continue;

							const result = handle(compilation, name, asset.source);

							if (result.map) {
								const original = asset.source.source();
								compilation.updateAsset(name, new sources.SourceMapSource(result.code, name, result.map, typeof original === "string" ? original : String(original)));
							} else {
								compilation.updateAsset(name, new sources.RawSource(result.code));
							}
						}
					}
				);
			});
			return;
		}

		// webpack 4
		compiler.hooks.compilation.tap("JsMinifyPlugin", (compilation) => {
			compilation.hooks.optimizeChunkAssets.tapAsync("JsMinifyPlugin", (chunks, callback) => {
				try {
					for (const name of Object.keys(compilation.assets)) {
						if (!should_process(name, options)) continue;

						const result = handle(compilation, name, compilation.assets[name]);
						compilation.assets[name] = raw_source(result.code, result.map);
					}
				} catch (error) {
					callback(error);
					return;
				}

				callback();
			});
		});
	}
}

module.exports = JsMinifyPlugin;
module.exports.default = JsMinifyPlugin;
