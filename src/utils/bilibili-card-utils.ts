const BVID_PATTERN = /^BV[0-9A-Za-z]{10}$/;

/** 校验是否为普通投稿视频的 BV 号 */
export function isValidBvid(bvid: unknown): bvid is string {
	return typeof bvid === "string" && BVID_PATTERN.test(bvid);
}

/** 构建期缓存到 src/constants/bilibili-data.json 的视频信息 */
export interface BilibiliVideoData {
	title: string;
	author: string;
	cover: string;
	view: number;
	like: number;
	favorite: number;
	published: string;
}
