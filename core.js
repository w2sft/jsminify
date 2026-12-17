"use strict";

/*
 * JShaman-JSMinify —— JavaScript 代码压缩工具（Node 入口）。
 *
 * 浏览器等无文件系统的环境请直接使用 lib/api.js。
 */

const fs = require("fs");

const api = require("./lib/api");

/**
 * 压缩单个文件。
 *
 * @param {string} input_file 输入文件
 * @param {string|Object} [output_file] 输出文件；省略时只返回结果
 * @param {Object} [options] 压缩选项
 * @returns {{code: (string|undefined), map: (string|null), error: (Error|null), warnings: string[], stats: Object}}
 */
function minifyFile(input_file, output_file, options) {
	// minifyFile(file, options) 兼容写法
	if (output_file && typeof output_file === "object") {
		options = output_file;
		output_file = undefined;
	}

	let source;

	try {
		source = fs.readFileSync(input_file, "utf8");
	} catch (error) {
		return api.failure(error);
	}

	// 用对象形式传入，保留文件名（source map 的 sources 会使用它）
	const input = {};
	input[input_file] = source;

	const result = api.minify(input, options);

	if (!result.error && output_file) {
		try {
			fs.writeFileSync(output_file, result.code + "\n", "utf8");
		} catch (error) {
			return api.failure(error);
		}
	}

	return result;
}

module.exports = Object.assign({}, api, {
	minifyFile,
	minify_file: minifyFile
});
