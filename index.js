"use strict";

/*
 * English distribution entry.
 * Delegates all functionality to index.js and translates reports/warnings only.
 */

const api = require("./core.js");
const { translate_report, translate_warning } = require("./lib/report-en.js");

function translate_result(result) {
	if (!result || typeof result !== "object") return result;

	if (Array.isArray(result.reports)) {
		result.reports = result.reports.map(translate_report);
	}

	if (Array.isArray(result.warnings)) {
		result.warnings = result.warnings.map(translate_warning);
	}

	return result;
}

function minify(input, options) {
	return translate_result(api.minify(input, options));
}

function minifyFile() {
	return translate_result(api.minifyFile.apply(null, arguments));
}

module.exports = Object.assign({}, api, {
	minify: minify,
	minifyFile: minifyFile,
	minify_file: minifyFile
});
