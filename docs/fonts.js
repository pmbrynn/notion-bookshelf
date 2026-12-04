// 글꼴 선택 (책장·달력 공용). 선택값은 브라우저에 저장되고 두 페이지에 같이 적용됨.
// 방문자 모두에게 적용할 기본값은 DEFAULT_FONT 를 바꾸세요.
const DEFAULT_FONT = { en: "default", ko: "default" };

const GF = (q) => `https://fonts.googleapis.com/css2?family=${q}&display=swap`;
const NOONNU = "https://cdn.jsdelivr.net/gh/projectnoonnu";

// 모두 웹폰트로 허용된 글꼴만 (어느 기기에서나 보임)
const FONT_LIST = {
  en: [
    { id: "default", label: "기본 (Gowun Batang)" },
    { id: "imbue", label: "Imbue", family: "Imbue", css: GF("Imbue:wght@400;700") },
    { id: "lora", label: "Lora", family: "Lora", css: GF("Lora:wght@400;700") },
    { id: "stardom", label: "Stardom", family: "Stardom", css: "https://api.fontshare.com/v2/css?f[]=stardom@400&display=swap" },
  ],
  ko: [
    { id: "default", label: "기본 (고운바탕)" },
    { id: "santteut", label: "학교안심 산뜻바탕", family: "HakgyoansimSantteutbatang", faces: [
      [`${NOONNU}/noonfonts_2307-2@1.0/HakgyoansimSantteutbatangL.woff2`, 300],
      [`${NOONNU}/noonfonts_2307-2@1.0/HakgyoansimSantteutbatangM.woff2`, 500]] },
    { id: "bookk", label: "부크크 명조", family: "BookkMyungjo", faces: [
      [`${NOONNU}/noonfonts_2302@1.0/BookkMyungjo-Lt.woff2`, 400],
      [`${NOONNU}/noonfonts_2302@1.0/BookkMyungjo-Bd.woff2`, 700]] },
    { id: "diphylleia", label: "Diphylleia", family: "Diphylleia", css: GF("Diphylleia") },
    { id: "mapo", label: "마포금빛나루", family: "MapoGoldenPier", faces: [
      [`${NOONNU}/noonfonts_2001@1.1/MapoGoldenPierA.woff`, 400]] },
  ],
};
const BASE_STACK = `"Gowun Batang", "Nanum Myeongjo", "AppleMyungjo", serif`;

(() => {
  const loaded = new Set();
  const store = {
    get() {
      let v; try { v = JSON.parse(localStorage.getItem("shelf-font")); } catch {}
      v = { ...DEFAULT_FONT, ...(v || {}) };
      for (const k of ["en", "ko"]) if (!FONT_LIST[k].some((f) => f.id === v[k])) v[k] = "default";
      return v;
    },
    set(v) { try { localStorage.setItem("shelf-font", JSON.stringify(v)); } catch {} },
  };

  // 글꼴 불러오기 → CSS에서 쓸 이름 반환
  function prepare(f) {
    if (!f || f.id === "default") return null;
    const alias = `pick-${f.id}`;
    if (!loaded.has(f.id)) {
      loaded.add(f.id);
      if (f.css) {
        const l = document.createElement("link"); l.rel = "stylesheet"; l.href = f.css; document.head.append(l);
      } else {
        const css = f.faces
          .map(([url, w]) => `@font-face{font-family:"${alias}";src:url("${url}") format("${url.endsWith("woff2") ? "woff2" : "woff"}");font-weight:${w};font-display:swap}`)
          .join("");
        const s = document.createElement("style"); s.textContent = css; document.head.append(s);
      }
    }
    return f.css ? `"${f.family}"` : `"${alias}"`;
  }

  function apply(v) {
    const en = prepare(FONT_LIST.en.find((f) => f.id === v.en));
    const ko = prepare(FONT_LIST.ko.find((f) => f.id === v.ko));
    const stack = [en, ko, BASE_STACK].filter(Boolean).join(", ");
    document.documentElement.style.setProperty("--serif", stack);
    document.dispatchEvent(new Event("fontchange"));
  }

  function picker() {
    const css = `
      .fontpick{position:relative}
      .fontpick>button{border:0;background:var(--chip);color:var(--ink);font:600 12px var(--sans);height:28px;padding:0 10px;border-radius:999px;cursor:pointer}
      .fontpick .panel{position:absolute;right:0;top:34px;z-index:20;width:240px;padding:12px;border-radius:10px;background:var(--panel,#fff);
        box-shadow:0 12px 32px rgba(0,0,0,.18),0 2px 6px rgba(0,0,0,.08);display:none}
      .fontpick.open .panel{display:block}
      .fontpick label{display:block;font:600 11px var(--sans);color:var(--muted);margin:0 0 4px}
      .fontpick select{width:100%;margin-bottom:10px;font:13px var(--sans);padding:5px 6px;border-radius:6px;border:1px solid var(--line,#ddd);background:transparent;color:var(--ink)}
      .fontpick .sample{font:700 17px/1.4 var(--serif);color:var(--ink);padding-top:2px}
`;
    const st = document.createElement("style"); st.textContent = css; document.head.append(st);

    const box = document.createElement("div");
    box.className = "fontpick";
    box.innerHTML = `<button type="button" aria-expanded="false" title="글꼴">Aa</button>
      <div class="panel"><label>영문</label><select data-k="en"></select>
      <label>한글</label><select data-k="ko"></select>
      <div class="sample">Reading Log · 독서 기록 2026</div></div>`;
    const cur = store.get();
    for (const sel of box.querySelectorAll("select")) {
      const k = sel.dataset.k;
      for (const f of FONT_LIST[k]) {
        const o = document.createElement("option");
        o.value = f.id;
        o.textContent = f.label;
        o.selected = f.id === cur[k];
        sel.append(o);
      }
      sel.onchange = () => { const v = { ...store.get(), [k]: sel.value }; store.set(v); apply(v); };
    }
    const btn = box.querySelector("button");
    btn.onclick = (e) => { e.stopPropagation(); box.classList.toggle("open"); btn.setAttribute("aria-expanded", box.classList.contains("open")); };
    box.querySelector(".panel").onclick = (e) => e.stopPropagation();
    document.addEventListener("click", () => { box.classList.remove("open"); btn.setAttribute("aria-expanded", "false"); });
    return box;
  }

  apply(store.get());
  window.addEventListener("DOMContentLoaded", () => {
    const slot = document.getElementById("fontslot");
    if (slot) slot.append(picker());
  });
})();
