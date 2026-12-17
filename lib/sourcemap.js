"use strict";

/*
 * Source Map 辅助：
 *   - 解码 / 编码 mappings（VLQ）
 *   - 把"拼接后的单一源码"映射还原成"每个输入文件各自的位置"
 *
 * 只依赖 JS 标准能力，不引入额外依赖。
 */

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_VALUES = new Map();

for (let index = 0; index < BASE64_CHARS.length; index++) {
	BASE64_VALUES.set(BASE64_CHARS[index], index);
}

/**
 * 解码一个 VLQ 片段，返回相对增量数组。
 */
function decode_vlq(segment) {
	const values = [];
	let value = 0;
	let shift = 0;

	for (let index = 0; index < segment.length; index++) {
		const digit = BASE64_VALUES.get(segment[index]);
		if (digit === undefined) {
			throw new Error(`非法的 source map 字符：${segment[index]}`);
		}

		value += (digit & 31) << shift;

		if (digit & 32) {
			shift += 5;
			continue;
		}

		const negative = value & 1;
		value >>= 1;
		values.push(negative ? -value : value);
		value = 0;
		shift = 0;
	}

	return values;
}

/**
 * 编码相对增量数组为 VLQ 片段。
 */
function encode_vlq(values) {
	let result = "";

	for (const item of values) {
		let value = item < 0 ? (-item << 1) | 1 : item << 1;

		do {
			let digit = value & 31;
			value >>>= 5;
			if (value > 0) digit |= 32;
			result += BASE64_CHARS[digit];
		} while (value > 0);
	}

	return result;
}

/**
 * mappings 字符串 -> 每行一个片段数组（绝对位置）。
 * 片段格式：[生成列, 源索引, 原始行, 原始列, 名称索引?]
 */
function decode_mappings(mappings) {
	const lines = [];
	const text = typeof mappings === "string" ? mappings : "";

	let source_index = 0;
	let original_line = 0;
	let original_column = 0;
	let name_index = 0;

	for (const line of text.split(";")) {
		const segments = [];

		if (line.length > 0) {
			let generated_column = 0;

			for (const raw_segment of line.split(",")) {
				const values = decode_vlq(raw_segment);
				generated_column += values[0];

				const segment = [generated_column];

				if (values.length >= 4) {
					source_index += values[1];
					original_line += values[2];
					original_column += values[3];
					segment.push(source_index, original_line, original_column);

					if (values.length >= 5) {
						name_index += values[4];
						segment.push(name_index);
					}
				}

				segments.push(segment);
			}
		}

		lines.push(segments);
	}

	return lines;
}

/**
 * 每行一个片段数组（绝对位置）-> mappings 字符串。
 */
function encode_mappings(decoded) {
	const lines = [];

	let source_index = 0;
	let original_line = 0;
	let original_column = 0;
	let name_index = 0;

	for (const segments of decoded) {
		const parts = [];
		let generated_column = 0;

		for (const segment of segments) {
			const values = [segment[0] - generated_column];
			generated_column = segment[0];

			if (segment.length >= 4) {
				values.push(segment[1] - source_index, segment[2] - original_line, segment[3] - original_column);
				source_index = segment[1];
				original_line = segment[2];
				original_column = segment[3];

				if (segment.length >= 5) {
					values.push(segment[4] - name_index);
					name_index = segment[4];
				}
			}

			parts.push(encode_vlq(values));
		}

		lines.push(parts.join(","));
	}

	return lines.join(";");
}

/**
 * 找到某一行在哪个输入文件里。
 */
function find_source(files, line) {
	let found = files[0];

	for (const file of files) {
		if (file.start_line <= line) found = file;
		else break;
	}

	return found;
}

/**
 * 把单一源码的 mappings 拆分到各个输入文件。
 * files: [{ name, content, start_line }]，start_line 为 0 基行号。
 */
function split_mappings(map, files) {
	const decoded = decode_mappings(map.mappings);
	const sorted = files.slice().sort((a, b) => a.start_line - b.start_line);

	const remapped = decoded.map((segments) =>
		segments.map((segment) => {
			if (segment.length < 4) return segment;

			const file = find_source(sorted, segment[2]);
			const file_index = files.indexOf(file);
			const original_line = segment[2] - file.start_line;

			return [segment[0], file_index, original_line, segment[3], segment[4]];
		})
	);

	return Object.assign({}, map, {
		sources: files.map((file) => file.name),
		sourcesContent: files.map((file) => file.content),
		mappings: encode_mappings(remapped)
	});
}

const INLINE_MAP_PATTERN = /\/\/[#@]\s*sourceMappingURL=data:application\/json[^,\r\n]*,([A-Za-z0-9+/=]+)/;

/**
 * 从源码末尾的内联注释里取出 source map。
 */
function extract_inline_map(source) {
	const match = INLINE_MAP_PATTERN.exec(source);
	if (!match) return null;

	try {
		return JSON.parse(Buffer.from(match[1], "base64").toString("utf8"));
	} catch (error) {
		return null;
	}
}

/**
 * 去掉源码里的内联 source map 注释。
 */
function strip_inline_map_comment(source) {
	return source.replace(INLINE_MAP_PATTERN, "").replace(/\n\s*$/, "\n");
}

/**
 * 生成最终的 source map 对象。
 *
 * @param {Object} map Babel 生成出来的 map
 * @param {Object} options 归一化后的 sourceMap 选项
 * @param {Object} meta { filename, files }
 * @param {string} source 源码
 * @returns {Object}
 */
function finalize_map(map, options, meta, source) {
	const files = meta && meta.files ? meta.files : null;
	const has_input_map = Boolean(options.content && typeof options.content === "object");
	let output;

	if (has_input_map) {
		// 已经有输入 source map，sources 由它决定
		output = Object.assign({}, map);
	} else if (files && files.length > 1) {
		output = split_mappings(map, files);
	} else {
		output = Object.assign({}, map);
		const name = options.source || (meta && meta.filename) || "input.js";
		output.sources = [name];
		output.sourcesContent = [source];
	}

	if (options.root) output.sourceRoot = options.root;
	if (options.filename) output.file = options.filename;

	if (options.includeSources === false) delete output.sourcesContent;
	delete output.ignoreList;

	if (!output.file) delete output.file;
	if (!output.sourceRoot) delete output.sourceRoot;

	return output;
}

/**
 * 整体上移 / 下移 mappings 的行号（用于输出时增减行）。
 */
function shift_map(map, lines) {
	if (!lines) return map;

	const decoded = decode_mappings(map.mappings);

	if (lines > 0) {
		for (let index = 0; index < lines; index++) decoded.unshift([]);
	} else {
		decoded.splice(0, Math.min(-lines, decoded.length));
	}

	return Object.assign({}, map, { mappings: encode_mappings(decoded) });
}

/**
 * 调整某一原始行的列偏移（表达式模式下外层包了括号）。
 */
function shift_map_columns(map, line, delta) {
	const decoded = decode_mappings(map.mappings);

	for (const segments of decoded) {
		for (const segment of segments) {
			if (segment.length >= 4 && segment[2] === line) {
				segment[3] = Math.max(0, segment[3] + delta);
			}
		}
	}

	return Object.assign({}, map, { mappings: encode_mappings(decoded) });
}

module.exports = {
	finalize_map,
	decode_mappings,
	encode_mappings,
	split_mappings,
	shift_map,
	shift_map_columns,
	extract_inline_map,
	strip_inline_map_comment
};
