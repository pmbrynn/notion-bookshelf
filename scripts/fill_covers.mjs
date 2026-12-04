// ① 예스24에서 책을 찾아 노션에 표지·ISBN·창작자를 채운다. 이미 있는 값은 건드리지 않는다.
//   장르는 예스24에 분류 정보가 없어서, 알라딘 키가 있을 때만 알라딘에서 채운다.
//   - 장르가 책 종류인데 표지나 창작자가 빈 항목
//   - 장르가 빈 항목 중 창작자가 적힌 것 → 알라딘 저자와 같을 때만 책으로 보고 채움
import { config, env, getSchema, queryAll, updatePage, read, write, findBook, findGenre, sameAuthor, findPoster, hasTmdb, hasKmdb } from "./lib.mjs";

const P = config.properties;
const dbId = env("NOTION_DATABASE_ID");
const schema = await getSchema(dbId);

if (!schema.props[P.cover]) {
  throw new Error(`DB에 '${P.cover}' 속성이 없습니다. URL 또는 파일 속성으로 추가해 주세요.`);
}

const typeProp = schema.props[P.type];
const empty = (name) => ({ property: name, [schema.props[name].type]: { is_empty: true } });

// 표지·창작자·장르 중 하나라도 빈 항목을 가져와서 아래에서 거른다 (노션 필터 중첩 한도 때문)
const filter = { or: [P.cover, P.author, P.type].filter((n) => schema.props[n]).map(empty) };
const rows = await queryAll(dbId, filter);
console.log(`확인할 항목 ${rows.length}개`);

let ok = 0;
for (const page of rows) {
  const title = read(page, schema.titleName);
  const isbn = read(page, P.isbn);
  const creator = read(page, P.author);
  const hasCover = !!read(page, P.cover);
  const genres = [read(page, P.type)].flat().filter(Boolean);
  const genreEmpty = typeProp && !genres.length;
  const isBook = genres.some((g) => config.bookTypes.includes(g));

  // 영화·드라마·예능·애니메이션: 포스터만 채움
  const media = genres.map((g) => config.mediaTypes?.[g]).find(Boolean);
  if (media) {
    if (hasCover || !title || !(hasTmdb() || hasKmdb())) continue;
    try {
      const poster = await findPoster(title, media);
      if (!poster) { console.log(`  포스터 못 찾음: ${title}`); continue; }
      await updatePage(page.id, {
        properties: write(schema, P.cover, poster),
        ...(config.setPageCover && !page.cover && { cover: { type: "external", external: { url: poster } } }),
      });
      ok++;
      console.log(`  ✓ 포스터: ${title}`);
    } catch (e) {
      console.log(`  ✗ ${title}: ${e.message}`);
    }
    continue;
  }
  if (genreEmpty ? !creator && !isbn : !isBook) continue; // 책이 아닌 항목
  if (hasCover && creator && !genreEmpty) continue; // 채울 게 없음
  if (!title && !isbn) continue;

  try {
    const book = await findBook({ isbn, title });
    if (!book?.cover) {
      console.log(`  못 찾음: ${title}`);
      continue;
    }
    // 장르가 비어 있으면 책인지 확실하지 않으므로 저자가 같을 때만 채움 (ISBN을 적었으면 통과)
    if (genreEmpty && !isbn && !sameAuthor(creator, book.authorRaw)) {
      console.log(`  건너뜀(저자 다름): ${title} — 예스24: ${book.author}`);
      continue;
    }
    if (genreEmpty) book.genre = await findGenre(book.isbn).catch(() => null);
    const properties = {
      ...(!hasCover && write(schema, P.cover, book.cover)),
      ...(!isbn && write(schema, P.isbn, book.isbn)),
      ...(!creator && write(schema, P.author, book.author)),
      ...(!read(page, P.pages) && write(schema, P.pages, book.pages)),
      ...(genreEmpty && book.genre && write(schema, P.type, book.genre)),
    };
    if (!Object.keys(properties).length) continue;
    await updatePage(page.id, {
      properties,
      ...(config.setPageCover && !page.cover && {
        cover: { type: "external", external: { url: book.cover } },
      }),
    });
    ok++;
    const extra = genreEmpty ? ` [장르: ${book.genre || "못 채움"}]` : "";
    console.log(`  ✓ ${title} → ${book.title}${extra}`);
  } catch (e) {
    console.log(`  ✗ ${title}: ${e.message}`);
  }
}
console.log(`완료: ${ok}/${rows.length}`);
