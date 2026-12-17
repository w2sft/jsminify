"use strict";

/*
 * 输出目标（ES 版本）与 Babel targets 的映射。
 * 只负责语法降级，不做 polyfill 注入。
 */

const TARGET_BROWSERS = {
	es5: { ie: "11" },
	es2015: { chrome: "51" },
	es2016: { chrome: "52" },
	es2017: { chrome: "58" },
	es2018: { chrome: "64" },
	es2019: { chrome: "75" },
	es2020: { chrome: "85" },
	es2021: { chrome: "90" },
	es2022: { chrome: "94" },
	esnext: null
};

const TARGET_NAMES = Object.keys(TARGET_BROWSERS);

function normalize_target(value) {
	if (value === undefined || value === null || value === "" || value === false) return "esnext";

	let text = String(value).trim().toLowerCase();

	if (text === "latest" || text === "none" || text === "next") text = "esnext";
	if (text === "es6") text = "es2015";
	if (text === "5" || text === "es5.1") text = "es5";
	if (/^20(1[5-9]|2[0-2])$/.test(text)) text = "es" + text;

	if (TARGET_NAMES.indexOf(text) === -1) {
		throw new TypeError(`选项 target 只能是 ${TARGET_NAMES.join("、")}，收到：${String(value)}`);
	}

	return text;
}

module.exports = {
	TARGET_BROWSERS,
	TARGET_NAMES,
	normalize_target
};
