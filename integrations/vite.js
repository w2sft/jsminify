"use strict";

/*
 * Vite 插件（构建期生效）。
 *
 *   const jsminify = require("jshaman-jsminify/integrations/vite");
 *   export default { build: { minify: false }, plugins: [jsminify({ compress: { drop_console: true } })] };
 *
 * 注意：需要把 Vite 自带的压缩关掉（build.minify: false），否则会被 esbuild 再压一次。
 */

const jsminify = require("./rollup.js");

function vite_jsminify(options) {
	const plugin = jsminify(options);
	plugin.apply = "build";
	return plugin;
}

module.exports = vite_jsminify;
module.exports.default = vite_jsminify;
