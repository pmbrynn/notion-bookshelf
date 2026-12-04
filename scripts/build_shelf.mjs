// ② 노션 DB를 읽어 책장 페이지용 docs/books.json 을 만든다.
//    표지 대표색·책 크기는 한 번 계산하면 books.json 에 남겨 다시 계산하지 않는다.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { config, env, getSchema, queryAll, bookTypeFilter, read, findBook } from "./lib.mjs";

const P = config.properties;
const OUT = new URL("../docs/books.json", import.meta.url);
const dbId = env("NOTION_DATABASE_ID");

const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { books: [] };
const cache = new Map(prev.books.map((b) => [b.id, b]));

// 표지 대표색: 흰 여백·검은 글씨·회색 그림자는 빼고, 가장 넓게 칠해진 색상(hue)
//   1) 표지를 64×96으로 줄여 픽셀마다 HSL 계산
//   2) 채도 낮음(<0.12)·거의 흰색(L>0.96)·아주 어두움(L<0.1) 픽셀은 제외
//   3) 남은 픽셀을 색상 18칸(20°씩)에 나눠 담고 '면적' 기준으로 가장 큰 칸을 고름 (이웃 칸 절반 반영)
//   4) 그 칸 픽셀들의 평균색이 대표색. 유채색 픽셀이 6% 미만이면 무채색 표지로 보고 평균 회색
const COLOR_VERSION = 3;
async function coverColors(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`표지 ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const { data } = await sharp(buf).resize(64, 96, { fit: "fill" }).removeAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const N = 18;
  const bins = Array.from({ length: N }, () => ({ w: 0, r: 0, g: 0, b: 0, n: 0 }));
  let chroma = 0, total = 0, gr = 0, gg = 0, gb = 0;
  for (let i = 0; i < data.length; i += 3) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const R = r / 255, G = g / 255, B = b / 255;
    const max = Math.max(R, G, B), min = Math.min(R, G, B), l = (max + min) / 2, d = max - min;
    const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    total++; gr += r; gg += g; gb += b;
    if (sat < 0.12 || l > 0.96 || l < 0.1) continue;
    const h = max === R ? ((G - B) / d + 6) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
    const bin = bins[Math.floor((h * 60) / (360 / N)) % N];
    bin.w += 0.75 + 0.25 * sat; bin.r += r; bin.g += g; bin.b += b; bin.n++; chroma++;
  }
  const hex = (r, g, b) => "#" + [r, g, b].map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
  let color;
  if (chroma / total < 0.06) color = hex(gr / total, gg / total, gb / total);
  else {
    const score = (i) => bins[i].w + 0.5 * (bins[(i + N - 1) % N].w + bins[(i + 1) % N].w);
    let best = 0;
    for (let i = 1; i < N; i++) if (score(i) > score(best)) best = i;
    const t = bins[best].n ? bins[best] : bins.reduce((a, c) => (c.n > a.n ? c : a));
    color = hex(t.r / t.n, t.g / t.n, t.b / t.n);
  }
  return { color, tone: color, colorVersion: COLOR_VERSION };
}

// 예스24 책등 이미지 확인: 세로로 긴(높이/폭 ≥ 2.5) 이미지만 진짜 책등으로 인정
async function checkSpine(url) {
  const res = await fetch(url);
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  const { width, height } = await sharp(buf).metadata();
  if (!width || !height || height / width < 2.5) return null;
  return { spine: url, spineRatio: +(width / height).toFixed(4), spineHash: createHash("sha1").update(buf).digest("hex") };
}

const schema = await getSchema(dbId);
const rows = await queryAll(dbId, bookTypeFilter(schema));
rows.sort((a, b) => a.created_time.localeCompare(b.created_time));

const books = [];
for (const page of rows) {
  const status = read(page, P.status);
  if (config.shelfStatuses?.length && status && !config.shelfStatuses.includes(status)) continue;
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
    // 감상 종료일 (범위가 아니면 시작일 = 끝낸 날)
    finished: status === config.readingStatus ? null : (read(page, P.date)?.end || read(page, P.date)?.start || null),
    rating: read(page, P.rating) || "",
    cover,
    pages: read(page, P.pages),
    start: (read(page, P.date)?.start || "").slice(0, 10) || null,
    end: status === config.readingStatus ? null : (read(page, P.date)?.end || "").slice(0, 10) || null,
    color: old?.cover === cover && old?.colorVersion === COLOR_VERSION ? old.color : null,
    tone: old?.cover === cover && old?.colorVersion === COLOR_VERSION ? old.tone : null,
    colorVersion: old?.colorVersion ?? null,
    height: old?.height ?? null,
    depth: old?.depth ?? null,
    link: old?.link ?? null, // 예스24 상품 페이지
    spine: config.realSpines && old?.isbn === isbn ? old?.spine ?? null : null,
    spineRatio: old?.spineRatio ?? null,
    spineHash: old?.spineHash ?? null,
    isbn,
  };
  const checked = old?.isbn === isbn && old?.height != null; // 이미 조회한 책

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
      book.link = info?.link || null;
      if (config.realSpines && info?.spine) Object.assign(book, (await checkSpine(info.spine)) || {});
    } catch (e) {
      console.log(`  예스24 조회 실패: ${book.title} (${e.message})`);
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
