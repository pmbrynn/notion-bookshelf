// ② 노션 DB를 읽어 책장 페이지용 docs/books.json 을 만든다.
//    표지 대표색·책 크기는 한 번 계산하면 books.json 에 남겨 다시 계산하지 않는다.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { COLOR_VERSION, coverColors } from "./colors.mjs";
import { config, env, getSchema, queryAll, bookTypeFilter, read, findBook, findAladinSpine, ALADIN_HEADERS } from "./lib.mjs";

const P = config.properties;
const OUT = new URL("../docs/books.json", import.meta.url);
const dbId = env("NOTION_DATABASE_ID");

const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { books: [] };
const cache = new Map(prev.books.map((b) => [b.id, b]));


// 예스24 책등 이미지 확인: 세로로 긴(높이/폭 ≥ 2.5) 이미지만 진짜 책등으로 인정
async function checkSpine(url, headers, why = () => {}) {
  const res = await fetch(url, headers ? { headers } : undefined);
  if (!res.ok) return why(`이미지 ${res.status}`), null;
  const buf = Buffer.from(await res.arrayBuffer());
  const { width, height } = await sharp(buf).metadata();
  if (!width || !height || height / width < 2.5) return why(`세로로 길지 않음 ${width}x${height}`), null;
  return { spine: url, spineRatio: +(width / height).toFixed(4), spineHash: createHash("sha1").update(buf).digest("hex") };
}

const schema = await getSchema(dbId);
const rows = await queryAll(dbId, bookTypeFilter(schema));
rows.sort((a, b) => a.created_time.localeCompare(b.created_time));

const books = [];
for (const page of rows) {
  const status = read(page, P.status);
  const planned = !!config.plannedStatus && status === config.plannedStatus; // 예정
  if (!planned && config.shelfStatuses?.length && status && !config.shelfStatuses.includes(status)) continue;
  const cover = read(page, P.cover);
  const isbn = read(page, P.isbn);
  const old = cache.get(page.id);
  const genres = [read(page, P.type)].flat().filter(Boolean);
  const book = {
    id: page.id,
    url: page.url,
    title: read(page, schema.titleName) || "제목 없음",
    author: read(page, P.author) || "",
    type: config.bookTypes.find((t) => genres.includes(t)) || genres[0] || "",
    reading: status === config.readingStatus,
    planned,
    platforms: [read(page, P.platform)].flat().filter(Boolean), // 밀리 등 볼 수 있는 곳
    // 감상 종료일 (범위가 아니면 시작일 = 끝낸 날)
    finished: status === config.readingStatus || planned ? null : (read(page, P.date)?.end || read(page, P.date)?.start || null),
    rating: read(page, P.rating) || "",
    cover,
    pages: read(page, P.pages) ?? (old?.isbn === isbn ? old?.pages ?? null : null), // 예스24 쪽수 (한 번 받아 두고 재사용)
    start: (read(page, P.date)?.start || "").slice(0, 10) || null,
    end: status === config.readingStatus || planned ? null : (read(page, P.date)?.end || "").slice(0, 10) || null,
    color: old?.cover === cover && old?.colorVersion === COLOR_VERSION ? old.color : null,
    tone: old?.cover === cover && old?.colorVersion === COLOR_VERSION ? old.tone : null,
    colorVersion: old?.colorVersion ?? null,
    height: old?.height ?? null,
    depth: old?.depth ?? null,
    link: old?.link ?? null, // 예스24 상품 페이지
    spine: config.realSpines && old?.isbn === isbn ? old?.spine ?? null : null,
    spineRatio: old?.spineRatio ?? null,
    spineHash: old?.spineHash ?? null,
    pagesChecked: old?.isbn === isbn && !!old?.pagesChecked,
    aladinTried: old?.isbn === isbn && old?.aladinV === 2, // 알라딘 책등 찾아봤는지
    aladinV: old?.isbn === isbn ? old?.aladinV ?? null : null,
    isbn,
  };
  const checked = old?.isbn === isbn && old?.height != null && old?.pagesChecked; // 이미 조회한 책

  if (cover && (!book.color || !book.tone)) {
    try {
      Object.assign(book, await coverColors(cover));
    } catch (e) {
      console.log(`  색 추출 실패: ${book.title} (${e.message})`);
    }
  }
  if (isbn && !checked && process.env.YES24_API_KEY) {
    try {
      const info = await findBook({ isbn });
      book.height = info?.height || 0;
      book.depth = info?.depth || 0;
      book.pages ??= info?.pages || null;
      book.pagesChecked = true;
      book.link = info?.link || null;
      if (config.realSpines && info?.spine) Object.assign(book, (await checkSpine(info.spine)) || {});
    } catch (e) {
      console.log(`  예스24 조회 실패: ${book.title} (${e.message})`);
    }
  }
  // 예스24에 책등이 없으면 알라딘 책등으로 (책마다 한 번만 찾아봄)
  if (config.realSpines && isbn && !book.spine && !book.aladinTried) {
    try {
      const r = await findAladinSpine(isbn);
      let why = r?.why;
      const got = r?.url && (await checkSpine(r.url, ALADIN_HEADERS, (w) => (why = w)));
      console.log(got ? `  알라딘 책등: ${book.title}` : `  알라딘 책등 없음: ${book.title} (${why})`);
      if (got) Object.assign(book, got);
      book.aladinTried = true;
      book.aladinV = 2;
    } catch (e) {
      console.log(`  알라딘 책등 조회 실패: ${book.title} (${e.message})`);
    }
  }
  books.push(book);
}

// 여러 책이 똑같은 책등 이미지를 가지면 '이미지 없음' 대체 이미지로 보고 제외
const seen = {};
books.forEach((b) => b.spineHash && (seen[b.spineHash] = (seen[b.spineHash] || 0) + 1));
books.forEach((b) => { if (b.spineHash && seen[b.spineHash] > 1) b.spine = null; });

writeFileSync(
  OUT,
  JSON.stringify({ title: config.shelfTitle, updated: new Date().toISOString(), types: config.bookTypes, books }, null, 2)
);
console.log(`책장에 ${books.length}권`);
