import fs from "node:fs/promises";
import path from "node:path";
import { glob } from "glob";
import {
	type BilibiliVideoData,
	isValidBvid,
} from "../src/utils/bilibili-card-utils";

const OUTPUT_FILE = "src/constants/bilibili-data.json";
const CONTENT_GLOB = "src/content/**/*.{md,mdx}";
const BILIBILI_DIRECTIVE_PATTERN =
	/::bilibili\s*\{[^}]*\bbvid\s*=\s*["']([^"']+)["'][^}]*\}/g;
const API_ENDPOINT = "https://api.bilibili.com/x/web-interface/view";
const REQUEST_INTERVAL = 500;

type BilibiliCardCache = Record<string, BilibiliVideoData>;

async function readCache(): Promise<BilibiliCardCache> {
	try {
		return JSON.parse(await fs.readFile(OUTPUT_FILE, "utf-8"));
	} catch {
		return {};
	}
}

/** 旧缓存缺少新增字段时视为缺失，触发重新抓取 */
function isCacheComplete(data: BilibiliVideoData | undefined): boolean {
	return Boolean(
		data?.title &&
			data.cover &&
			data.published &&
			typeof data.view === "number" &&
			typeof data.like === "number" &&
			typeof data.favorite === "number",
	);
}

async function findBvids(): Promise<Set<string>> {
	const bvids = new Set<string>();
	const contentFiles = await glob(CONTENT_GLOB);

	for (const file of contentFiles) {
		const content = await fs.readFile(file, "utf-8");
		for (const match of content.matchAll(BILIBILI_DIRECTIVE_PATTERN)) {
			if (isValidBvid(match[1])) {
				bvids.add(match[1]);
			}
		}
	}

	return bvids;
}

async function fetchVideoData(bvid: string): Promise<BilibiliVideoData> {
	let lastError: unknown;
	for (let attempt = 1; attempt <= 3; attempt++) {
		try {
			return await requestVideoData(bvid);
		} catch (error) {
			lastError = error;
			await sleep(1000 * attempt);
		}
	}
	throw lastError;
}

async function requestVideoData(bvid: string): Promise<BilibiliVideoData> {
	const response = await fetch(
		`${API_ENDPOINT}?bvid=${encodeURIComponent(bvid)}`,
		{
			headers: {
				Accept: "application/json, text/plain, */*",
				"Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
				// 不要携带 Referer，Bilibili 对无 cookie 的 Referer 请求会返回 412
				"User-Agent":
					"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
			},
			signal: AbortSignal.timeout(8000),
		},
	);
	if (!response.ok) {
		throw new Error(
			`Bilibili API returned ${response.status}${response.statusText ? ` ${response.statusText}` : ""}`,
		);
	}

	const payload = await response.json();
	if (payload.code !== 0 || !payload.data) {
		throw new Error(`Bilibili API error ${payload.code}: ${payload.message}`);
	}

	const data = payload.data;
	return {
		title: typeof data.title === "string" ? data.title : bvid,
		author:
			typeof data.owner?.name === "string" && data.owner.name.trim()
				? data.owner.name
				: "未知UP主",
		cover:
			typeof data.pic === "string"
				? data.pic.replace(/^http:\/\//, "https://")
				: "",
		view: Number(data.stat?.view) || 0,
		like: Number(data.stat?.like) || 0,
		favorite: Number(data.stat?.favorite) || 0,
		published: formatPublishedDate(data.pubdate),
	};
}

/** 把 Bilibili 的秒级时间戳格式化为北京时间 YYYY-MM-DD */
function formatPublishedDate(timestamp: unknown): string {
	const seconds = Number(timestamp);
	if (!Number.isFinite(seconds) || seconds <= 0) return "";
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: "Asia/Shanghai",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(new Date(seconds * 1000));
}

function sleep(ms: number) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
	const existingCache = await readCache();
	const bvids = await findBvids();
	const missingOnly = process.argv.includes("--missing-only");
	const nextCache: BilibiliCardCache = {};
	let updated = 0;
	let reused = 0;
	let first = true;

	for (const bvid of bvids) {
		// 开发期只补抓缺失数据，避免每次启动都请求接口
		if (missingOnly && isCacheComplete(existingCache[bvid])) {
			nextCache[bvid] = existingCache[bvid];
			reused++;
			continue;
		}

		if (!first) await sleep(REQUEST_INTERVAL);
		first = false;

		try {
			nextCache[bvid] = await fetchVideoData(bvid);
			updated++;
		} catch (error) {
			if (existingCache[bvid]) {
				nextCache[bvid] = existingCache[bvid];
				console.warn(
					`[BILIBILI-CARD] Failed to refresh ${bvid}; keeping cached data.`,
					error,
				);
			} else {
				console.warn(
					`[BILIBILI-CARD] Failed to load ${bvid}; the card will use its fallback state.`,
					error,
				);
			}
		}
	}

	const sortedCache = Object.fromEntries(
		Object.entries(nextCache).sort(([a], [b]) => a.localeCompare(b)),
	);
	await fs.mkdir(path.dirname(OUTPUT_FILE), { recursive: true });
	await fs.writeFile(
		OUTPUT_FILE,
		`${JSON.stringify(sortedCache, null, "\t")}\n`,
	);
	console.log(
		`[BILIBILI-CARD] Cached ${Object.keys(sortedCache).length} videos (${updated} refreshed${reused ? `, ${reused} reused` : ""}).`,
	);
}

main();
