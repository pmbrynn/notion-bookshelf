// 노션·알라딘 API 공통 함수 (Node 20+, 외부 패키지 없음)
import { readFileSync } from "node:fs";

export const config = JSON.parse(
  readFileSync(new URL("../config.json", import.meta.url), "utf8")
);
const P = config.properties;

const NOTION_BASE = process.env.NOTION_API_BASE || "https://api.notion.com";
const ALADIN_BASE = process.env.ALADIN_API_BASE || "https://www.aladin.co.kr";
const YES24_BASE = process.env.YES24_API_BASE || "https://apis.yes24.com";

export function env(name) {
  const v = process.env[name];
  if (!v) throw new Error(`환경변수 ${name} 가 없습니다.`);
  return v;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Notion ----------
async function notion(path, { method = "GET", body } = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${NOTION_BASE}/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${env("NOTION_TOKEN")}`,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429) {
      await sleep(Number(res.headers.get("retry-after") || 1) * 1000);
      continue;
    }
    const json = await res.json();
    if (!res.ok) throw new Error(`Notion ${res.status}: ${json.message}`);
    return json;
  }
  throw new Error("Notion 요청 한도 초과");
}

export async function getSchema(dbId) {
  const db = await notion(`/databases/${dbId}`);
  const props = db.properties;
  const titleName = Object.keys(props).find((k) => props[k].type === "title");
  return { props, titleName };
}

export async function queryAll(dbId, filter) {
  const rows = [];
  let cursor;
  do {
    const r = await notion(`/databases/${dbId}/query`, {
      method: "POST",
      body: { page_size: 100, start_cursor: cursor, ...(filter && { filter }) },
    });
    rows.push(...r.results);
    cursor = r.has_more ? r.next_cursor : undefined;
  } while (cursor);
  return rows;
}

export const updatePage = (id, body) =>
  notion(`/pages/${id}`, { method: "PATCH", body });

// 종류 속성이 select / multi_select / status 어느 것이든 '책' 종류만 거르는 필터
export function bookTypeFilter(schema) {
  const prop = schema.props[P.type];
  if (!prop || !config.bookTypes.length) return null;
  const op = { select: "equals", status: "equals", multi_select: "contains" }[prop.type];
  if (!op) return null;
  return {
    or: config.bookTypes.map((t) => ({ property: P.type, [prop.type]: { [op]: t } })),
  };
}

// 속성 값 읽기 (타입에 상관없이 문자열/숫자로)
export function read(page, name) {
  const p = page.properties[name];
  if (!p) return null;
  switch (p.type) {
    case "title":
    case "rich_text":
      return p[p.type].map((t) => t.plain_text).join("").trim() || null;
    case "url":
      return p.url;
    case "number":
      return p.number;
    case "select":
    case "status":
      return p[p.type]?.name ?? null;
    case "multi_select":
      return p.multi_select.map((o) => o.name);
    case "files": {
      const f = p.files[0];
      return f ? f.external?.url || f.file?.url : null;
    }
    case "date":
      return p.date ? { start: p.date.start, end: p.date.end } : null;
    case "checkbox":
      return p.checkbox;
    default:
      return null;
  }
}

// 스키마에 있는 속성만, 타입에 맞게 값 만들기
export function write(schema, name, value) {
  const p = schema.props[name];
  if (!p || value == null || value === "") return {};
  switch (p.type) {
    case "rich_text":
      return { [name]: { rich_text: [{ text: { content: String(value) } }] } };
    case "url":
      return { [name]: { url: String(value) } };
    case "number":
      return Number.isFinite(+value) ? { [name]: { number: +value } } : {};
    case "files":
      return {
        [name]: { files: [{ type: "external", name: "cover", external: { url: value } }] },
      };
    case "multi_select":
      return { [name]: { multi_select: [value].flat().map((n) => ({ name: n })) } };
    case "select":
      return { [name]: { select: { name: String(value) } } };
    default:
      return {};
  }
}

// ---------- 예스24 (표지·책등·ISBN·저자·크기) ----------
async function yes24(path, params) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${YES24_BASE}/v1/goods/${path}?${new URLSearchParams(params)}`, {
      headers: { "X-Api-Key": env("YES24_API_KEY") },
    });
    if (res.status === 429) { await sleep(1500 * (attempt + 1)); continue; }
    const json = await res.json().catch(() => ({}));
    if (res.status === 404 || json.errorCode?.startsWith("SEARCH_")) return []; // 검색 결과 없음
    if (!res.ok || json.success === false) {
      throw new Error(`YES24 ${res.status} ${json.errorCode || ""}: ${json.message || ""}`);
    }
    await sleep(150); // 초당 10회 한도
    return json.data?.items || [];
  }
  throw new Error("YES24 요청 한도 초과");
}

// ISBN-10 → ISBN-13 (예스24 상세 조회는 ISBN13만 받음)
function toIsbn13(raw) {
  const s = (raw || "").replace(/[^0-9Xx]/g, "");
  if (s.length === 13) return s;
  if (s.length !== 10) return null;
  const core = "978" + s.slice(0, 9);
  const sum = [...core].reduce((a, d, i) => a + Number(d) * (i % 2 ? 3 : 1), 0);
  return core + ((10 - (sum % 10)) % 10);
}

// "유발 하라리 저/조현욱 역" → "유발 하라리"  /  역할 표시가 없으면 그대로
export function mainAuthors(raw) {
  const parts = (raw || "").split("/").map((s) => s.trim()).filter(Boolean);
  const KEEP = /\s(등저|저|글|원작|엮음|편저|저자|지음|지은이|공저)$/;
  const keep = parts.filter((p) => KEEP.test(p)).map((p) => p.replace(KEEP, "").trim());
  if (keep.length) return keep.join(", ");
  const ROLE = /\s(역|옮김|그림|감수|번역|해설)$/;
  return (parts.find((p) => !ROLE.test(p)) || parts[0] || "").replace(ROLE, "").trim();
}

// 노션 '창작자'와 서점 저자가 같은 사람인지 (띄어쓰기·괄호·역할 무시, 철자 한두 글자 차이는 허용)
const nameKey = (s) => (s || "").replace(/\(.*?\)/g, "").replace(/[\s.·・,]/g, "").toLowerCase();
function closeName(a, b) {
  if (!a || !b) return false;
  if (a === b || (a.length >= 2 && b.includes(a)) || (b.length >= 2 && a.includes(b))) return true;
  const bi = (s) => new Set([...Array(Math.max(0, s.length - 1)).keys()].map((i) => s.slice(i, i + 2)));
  const A = bi(a), B = bi(b), common = [...A].filter((x) => B.has(x)).length;
  if (A.size && B.size && (2 * common) / (A.size + B.size) >= 0.5) return true; // 글자쌍이 절반 이상 겹침
  // 같은 길이에 한 글자만 다름 (성은 같아야 함): 김영하 ↔ 김영아
  if (a.length === b.length && a.length >= 2 && a[0] === b[0]) {
    let diff = 0; for (let i = 0; i < a.length; i++) diff += a[i] !== b[i];
    return diff <= 1;
  }
  return false;
}
const splitNames = (mine, other) => [
  (mine || "").split(/[,/&]|\s외\b/).map(nameKey).filter(Boolean),
  (other || "").split(/[/,]/).map((p) => nameKey(p.replace(/\s?(등저|저|글|원작|엮음|편저|저자|지음|지은이|공저|역|옮김|그림|감수|번역|해설)$/, ""))),
];
export function sameAuthor(mine, other) {
  const [a, b] = splitNames(mine, other);
  return a.length > 0 && a.some((m) => b.some((o) => closeName(m, o)));
}
// 철자까지 똑같은 이름이 하나라도 있는지 (없으면 서점 표기로 고침)
export function exactAuthor(mine, other) {
  const [a, b] = splitNames(mine, other);
  return a.some((m) => b.includes(m));
}

const normalize = (s) => s.replace(/\s|[(:：\-–—].*$/g, "").toLowerCase();

// author(노션 창작자)가 있으면 검색 결과 중 저자가 맞는 책을 고름
export async function findBook({ isbn, title, author }) {
  let item, authorMatch = null;
  const isbn13 = toIsbn13(isbn);
  if (isbn13) {
    [item] = await yes24("itemDetail", { searchType: "ISBN13", query: isbn13, detail: "Y" });
  }
  if (!item && title) {
    const list = await yes24("itemList", { query: title, category: "BOOK", pageSize: "10", detail: "Y" });
    const t = normalize(title);
    const sameTitle = (b) => normalize(b.title) === t;
    const nearTitle = (b) => { const x = normalize(b.title); return !!t && (x.includes(t) || t.includes(x)); };
    if (author) {
      const byAuthor = list.filter((b) => sameAuthor(author, b.author));
      item = byAuthor.find(sameTitle) || byAuthor.find(nearTitle) || byAuthor[0];
      authorMatch = !!item;
    }
    // 창작자가 없을 때만: 제목이 같은 책 우선, 없으면 첫 번째
    if (!item && !author) item = list.find(sameTitle) || list[0];
  }
  if (!item) return author && !isbn13 ? { notFound: true, authorMatch: false } : null;
  return {
    authorMatch,
    title: item.title,
    isbn: item.isbn13 || item.isbn10,
    authorRaw: item.author || "",
    author: mainAuthors(item.author),
    publisher: item.publisher,
    link: item.link || null, // 예스24 상품 페이지 (출처 연결용)
    cover: item.cover,
    spine: item.sideCover || null, // 없는 책도 대체 이미지 URL이 옴 → build 단계에서 확인
    pages: item.pages ?? null,
    height: item.length ?? null, // 책 세로(mm) = 선반에 꽂았을 때 높이
    depth: item.height ?? null, // 두께(mm)
  };
}

// ---------- 알라딘 (장르 보충용, 키가 있을 때만) ----------
export const hasAladin = () => !!process.env.ALADIN_TTB_KEY;

export function mapGenre(categoryName) {
  const parts = (categoryName || "").split(">").map((s) => s.trim());
  for (const part of parts.slice(1).reverse()) { // 세부 분류 우선 (소설/시/희곡 > 시 → 시)
    if (config.genreMap?.[part]) return config.genreMap[part];
  }
  return null;
}

export async function findGenre(isbn13) {
  if (!hasAladin() || !isbn13) return null;
  const qs = new URLSearchParams({
    ttbkey: env("ALADIN_TTB_KEY"), output: "js", Version: "20131101",
    ItemId: isbn13, ItemIdType: "ISBN13",
  });
  const text = await (await fetch(`${ALADIN_BASE}/ttb/api/ItemLookUp.aspx?${qs}`)).text();
  const json = JSON.parse(text.replace(/[\u0000-\u001f]/g, " ").replace(/;\s*$/, ""));
  return mapGenre(json.item?.[0]?.categoryName);
}

// ---------- 영화·드라마·예능 포스터 (TMDB 우선, 영화는 KMDb로 보충) ----------
const TMDB_BASE = process.env.TMDB_API_BASE || "https://api.themoviedb.org";
const KMDB_BASE = process.env.KMDB_API_BASE || "https://api.koreafilm.or.kr";
export const hasTmdb = () => !!process.env.TMDB_API_KEY;
export const hasKmdb = () => !!process.env.KMDB_API_KEY;
export const hasKopis = () => !!process.env.KOPIS_API_KEY;

const norm = (s) => (s || "").toLowerCase().replace(/!h[se]/gi, "").replace(/[\s\p{P}\p{S}]/gu, "");

async function tmdb(path, params = {}) {
  const key = env("TMDB_API_KEY");
  const v4 = key.startsWith("eyJ"); // 읽기 액세스 토큰이면 Bearer, 아니면 api_key
  const qs = new URLSearchParams({ language: "ko-KR", ...params, ...(!v4 && { api_key: key }) });
  const res = await fetch(`${TMDB_BASE}/3${path}?${qs}`, {
    headers: v4 ? { Authorization: `Bearer ${key}` } : {},
  });
  if (!res.ok) throw new Error(`TMDB ${res.status}`);
  return res.json();
}

const tmdbImg = (p) => (p ? `https://image.tmdb.org/t/p/w500${p}` : null);

// 제목이 같은 결과 우선, 없으면 인기 순 첫 번째
function pick(results, title) {
  const want = norm(title);
  const withPoster = results.filter((r) => r.poster_path);
  return (
    withPoster.find((r) => [r.title, r.name, r.original_title, r.original_name].some((t) => norm(t) === want)) ||
    withPoster[0] || null
  );
}

async function tmdbFind(title, kinds) {
  for (const kind of kinds) {
    const hit = pick((await tmdb(`/search/${kind}`, { query: title, include_adult: "false" })).results || [], title);
    if (hit) return { kind, hit };
  }
  return null;
}

// "슈타인즈게이트"처럼 띄어쓰기 없이 적으면 TMDB 검색이 못 찾으므로,
// 앞부분만 잘라 검색해서 띄어쓰기를 무시하고 제목이 똑같은 결과만 받아들임
async function tmdbPrefix(title, kinds) {
  if (/\s/.test(title) || title.length > 12) return null;
  const want = norm(title);
  for (let n = title.length - 1; n >= 2; n--) {
    for (const kind of kinds) {
      const results = (await tmdb(`/search/${kind}`, { query: title.slice(0, n), include_adult: "false" })).results || [];
      const hit = results.find((r) => r.poster_path && [r.title, r.name, r.original_title, r.original_name].some((t) => norm(t) === want));
      if (hit) return hit;
    }
  }
  return null;
}

async function kmdbFind(title) {
  const qs = new URLSearchParams({
    collection: "kmdb_new2", ServiceKey: env("KMDB_API_KEY"), detail: "Y", title, listCount: "10",
  });
  const path = `/openapi-data2/wisenut/search_api/search_json2.jsp?${qs}`;
  const res = await fetch(KMDB_BASE + path).catch(() => fetch(KMDB_BASE.replace("https:", "http:") + path));
  const json = await res.json();
  const list = (json.Data?.[0]?.Result || []).filter((r) => r.posters);
  const want = norm(title);
  const hit = list.find((r) => norm(r.title) === want) || list[0];
  if (!hit) return null;
  const director = hit.directors?.director?.[0]?.directorNm?.replace(/!H[SE]/g, "").trim();
  return { poster: hit.posters.split("|")[0], creator: director || null };
}

// 공연(뮤지컬·연극·콘서트): KOPIS 공연예술통합전산망. 본 날짜 앞뒤 15일 안에 하던 공연에서 제목으로 찾음
async function kopisFind(title, date) {
  const d = date ? new Date(date) : new Date();
  const day = (n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10).replace(/-/g, ""); };
  const qs = new URLSearchParams({
    service: env("KOPIS_API_KEY"), stdate: day(-15), eddate: day(15), cpage: "1", rows: "30", shprfnm: title,
  });
  const xml = await (await fetch(`http://www.kopis.or.kr/openApi/restful/pblprfr?${qs}`)).text();
  const tag = (s, t) => (s.match(new RegExp(`<${t}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${t}>`)) || [])[1]?.trim() || "";
  const items = [...xml.matchAll(/<db>([\s\S]*?)<\/db>/g)].map((m) => ({ name: tag(m[1], "prfnm"), poster: tag(m[1], "poster") }));
  const want = norm(title);
  const hit = items.find((i) => i.poster && norm(i.name) === want) || items.find((i) => i.poster && norm(i.name).includes(want));
  return hit ? { poster: hit.poster, creator: null } : null;
}

// 사람 이름: 한글 원어명이 있으면 그걸, 아니면 TMDB 표기명
const personName = (p) => (/[가-힣]/.test(p.original_name || "") ? p.original_name : p.name);

// 창작자: 영화는 감독, 드라마·예능은 기획(created_by), 없으면 연출을 가장 많이 맡은 사람 (최대 2명)
async function tmdbCreator(kind, id) {
  try {
    let names = [];
    if (kind === "movie") {
      const c = await tmdb(`/movie/${id}/credits`);
      names = (c.crew || []).filter((p) => p.job === "Director").map(personName);
    } else {
      names = ((await tmdb(`/tv/${id}`)).created_by || []).map(personName);
      if (!names.length) {
        const c = await tmdb(`/tv/${id}/aggregate_credits`);
        names = (c.crew || []).filter((p) => p.jobs?.some((j) => j.job === "Director"))
          .sort((a, b) => (b.total_episode_count || 0) - (a.total_episode_count || 0)).map(personName);
      }
    }
    return [...new Set(names.filter(Boolean))].slice(0, 2).join(", ") || null;
  } catch {
    return null;
  }
}

// 포스터와 창작자. kind: "movie" | "tv" | "any"
export async function findMedia(title, kind, date) {
  if (kind === "stage") return hasKopis() ? kopisFind(title, date) : null;
  const kinds = kind === "movie" ? ["movie"] : kind === "tv" ? ["tv"] : ["tv", "movie"];
  if (hasTmdb()) {
    const done = async (k, hit, poster = hit.poster_path) => ({ poster: tmdbImg(poster), creator: await tmdbCreator(k, hit.id) });
    // "신인감독 김연경 2"처럼 끝 숫자가 시즌이면 그 시즌 포스터
    const season = title.match(/^(.+?)\s*(?:시즌\s*)?(\d{1,2})$/);
    const found = await tmdbFind(title, kinds);
    if (found && norm(found.hit.name || found.hit.title) === norm(title)) return done(found.kind, found.hit);
    for (const k of kinds) {
      const px = await tmdbPrefix(title, [k]);
      if (px) return done(k, px);
    }
    if (season && kinds.includes("tv")) {
      const base = await tmdbFind(season[1], ["tv"]);
      if (base) {
        const s = await tmdb(`/tv/${base.hit.id}/season/${Number(season[2])}`).catch(() => null);
        return done("tv", base.hit, s?.poster_path || base.hit.poster_path);
      }
    }
    if (found) return done(found.kind, found.hit);
  }
  if (hasKmdb() && kind !== "tv") return kmdbFind(title);
  return null;
}
