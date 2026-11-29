/// <reference types="mdast" />
import { h } from "hastscript";
import bilibiliData from "../constants/bilibili-data.json" with {
	type: "json",
};
import { isValidBvid } from "../utils/bilibili-card-utils.ts";
import { formatCount } from "../utils/github-card-utils.ts";

/**
 * Creates a Bilibili video card.
 *
 * @param {Object} properties - The properties of the component.
 * @param {string} properties.bvid - The Bilibili video id, e.g. "BV1xx411c7mD".
 * @param {import('mdast').RootContent[]} children - The children elements of the component.
 * @returns {import('mdast').Parent} The created Bilibili card component.
 */
export function BilibiliComponent(properties, children) {
	if (Array.isArray(children) && children.length !== 0)
		return h("div", { class: "hidden" }, [
			'Invalid directive. ("bilibili" directive must be leaf type "::bilibili{bvid="BV..."}")',
		]);

	if (!isValidBvid(properties.bvid))
		return h(
			"div",
			{ class: "hidden" },
			'Invalid bvid. ("bvid" attribute must be in the format "BVxxxxxxxxxx")',
		);

	const bvid = properties.bvid;
	const data = bilibiliData[bvid] ?? null;
	const title = data?.title ?? "视频信息暂不可用";
	const author = data?.author ?? "Bilibili";
	const cover = data?.cover || null;

	const nCover = h("div", { class: "bi-cover" }, [
		cover
			? h("img", {
					src: cover,
					alt: title,
					loading: "lazy",
					decoding: "async",
					referrerpolicy: "no-referrer",
				})
			: h("span", { class: "bi-cover-fallback" }, "Bilibili"),
	]);

	const nInfo = h("div", { class: "bi-info" }, [
		h("div", { class: "bi-title" }, title),
		h("div", { class: "bi-author" }, author),
		h("div", { class: "bi-stats" }, [
			h(
				"span",
				{ class: "bi-stat bi-view" },
				data ? formatCount(data.view) : "—",
			),
			h(
				"span",
				{ class: "bi-stat bi-like" },
				data ? formatCount(data.like) : "—",
			),
			h(
				"span",
				{ class: "bi-stat bi-favorite" },
				data ? formatCount(data.favorite) : "—",
			),
			h("span", { class: "bi-stat bi-date" }, data?.published || "—"),
		]),
	]);

	return h(
		"a",
		{
			class: "card-bilibili",
			href: `https://www.bilibili.com/video/${bvid}`,
			target: "_blank",
			rel: "noopener noreferrer",
			title,
		},
		[nCover, nInfo, h("div", { class: "bi-logo" })],
	);
}
