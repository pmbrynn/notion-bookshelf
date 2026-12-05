// ③ 노션 DB의 영화·드라마·예능·애니메이션을 읽어 진열대 페이지용 docs/videos.json 을 만든다.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { config, env, getSchema, queryAll, read } from "./lib.mjs";
import { COLOR_VERSION, coverColors } from "./colors.mjs";

const P = config.properties;
const OUT = new URL("../docs/videos.json", import.meta.url);
const dbId = env("NOTION_DATABASE_ID");
const types = Object.keys(config.mediaTypes || {});
const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { videos: [] };
const cache = new Map(prev.videos.map((v) => [v.id, v]));

const schema = await getSchema(dbId);
const prop = schema.props[P.type];
const op = { select: "equals", status: "equals", multi_select: "contains" }[prop?.type];
const filter = op && types.length ? { or: types.map((t) => ({ property: P.type, [prop.type]: { [op]: t } })) } : null;
const rows = filter ? await queryAll(dbId, filter) : [];
rows.sort((a, b) => a.created_time.localeCompare(b.created_time));

const videos = [];
for (const page of rows) {
  const status = read(page, P.status);
  const planned = !!config.plannedStatus && status === config.plannedStatus; // 예정
  if (!planned && config.shelfStatuses?.length && status && !config.shelfStatuses.includes(status)) continue;
  const genres = [read(page, P.type)].flat().filter(Boolean);
  const watching = status === config.readingStatus;
  const date = read(page, P.date);
  const cover = read(page, P.cover) || null;
  const old = cache.get(page.id);
  const same = old?.cover === cover && old?.colorVersion === COLOR_VERSION;
  const video = {
    id: page.id,
    url: page.url,
    title: read(page, schema.titleName) || "제목 없음",
    type: types.find((t) => genres.includes(t)) || "",
    creator: read(page, P.author) || "",
    watching,
    planned,
    platforms: [read(page, P.platform)].flat().filter(Boolean), // 넷플릭스 등 볼 수 있는 곳
    rating: read(page, P.rating) || "",
    cover,
    start: (date?.start || "").slice(0, 10) || null,
    // 감상 종료일 (범위가 아니면 시작일 = 본 날)
    finished: watching || planned ? null : (date?.end || date?.start || "").slice(0, 10) || null,
    // 달력 형광펜용 포스터 대표색 (포스터가 바뀔 때만 다시 계산)
    tone: same ? old.tone : null,
    colorVersion: same ? old.colorVersion : null,
  };
  if (cover && !video.tone) {
    try {
      const { tone, colorVersion } = await coverColors(cover);
      Object.assign(video, { tone, colorVersion });
    } catch (e) {
      console.log(`  색 추출 실패: ${video.title} (${e.message})`);
    }
  }
  videos.push(video);
}

writeFileSync(
  OUT,
  JSON.stringify({ title: config.videoTitle || "나의 진열대", updated: new Date().toISOString(), types, videos }, null, 2)
);
console.log(`진열대에 ${videos.length}편`);
