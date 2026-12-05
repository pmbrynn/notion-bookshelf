// 표지·포스터 대표색 (책장·진열대 공용)
import sharp from "sharp";

// 표지 대표색: 흰 여백·검은 글씨·회색 그림자는 빼고, 가장 넓게 칠해진 색상(hue)
//   1) 표지를 64×96으로 줄여 픽셀마다 HSL 계산
//   2) 채도 낮음(<0.12)·거의 흰색(L>0.96)·아주 어두움(L<0.1) 픽셀은 제외
//   3) 남은 픽셀을 색상 18칸(20°씩)에 나눠 담고 '면적' 기준으로 가장 큰 칸을 고름 (이웃 칸 절반 반영)
//   4) 그 칸 픽셀들의 평균색이 대표색. 유채색 픽셀이 6% 미만이면 무채색 표지로 보고 평균 회색
export const COLOR_VERSION = 3;
export async function coverColors(url) {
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
