# 노션 책장 · 독서 달력

'문화생활 기록 DB'에 책 제목만 적으면 3시간마다:

1. 예스24에서 표지·ISBN·창작자를 채우고 (페이지 커버도 표지로)
2. 책장(실제 책등 이미지)과 독서 달력 페이지를 갱신 → 노션에 `/embed`

## 설치

**1. 키 발급**

- 노션: notion.so/profile/integrations → 새 API 통합 → 시크릿 복사
  → '문화생활 기록' 페이지 `···` → 연결 → 방금 만든 통합 추가
- 예스24: developers.yes24.com → API Key 발급 (활용 목적 입력, 약관 동의 → 즉시 발급)
- 알라딘 (선택, 장르 자동 입력용): aladin.co.kr/ttb/apiguide.aspx 에서 TTBKey 신청

**2. GitHub**

- 이 폴더를 새 Public 저장소로 push (터미널 사용 — `.github` 숨김 폴더 포함)
- Settings → Secrets and variables → Actions:
  `NOTION_TOKEN`, `NOTION_DATABASE_ID` = `4691d642b35c83d98652018cc62bfed9`, `YES24_API_KEY`, (선택) `ALADIN_TTB_KEY`
- Settings → Pages → Branch `main`, 폴더 `/docs`
- Actions → 책장 업데이트 → Run workflow

**3. 노션에 넣기** — `/embed`
- 책장: `https://<아이디>.github.io/<저장소>/`
- 달력: `https://<아이디>.github.io/<저장소>/calendar.html`

## 동작

- 책장 대상: 장르가 `config.json`의 `bookTypes`, 진행상태가 `shelfStatuses`(완료·감상 중)
- 선반: 맨 위 "읽는 중", 아래로 감상 종료일 연도별. ★★★★★ 배지에 마우스 → 5점 책이 올라옴
- 책등: 예스24 책등 이미지가 있으면 실물, 없으면 표지 색 파스텔로 그림 (`config.json`의 `realSpines: false`면 모두 그림)
- 달력: 시작일에 표지, 기간은 표지 색 파스텔 형광펜. 톤은 html의 `PASTEL = { s, l }`
- 장르: 비어 있을 때만, 창작자가 서점 저자와 같을 때만, 알라딘 키가 있을 때만 채움 (`genreMap`)
- 글꼴: 오른쪽 위 `Aa` → 영문·한글 따로 선택 (브라우저에 저장, 책장·달력 공통). 모두에게 적용할 기본값은 `docs/fonts.js`의 `DEFAULT_FONT`
  - 영문: Imbue, Lora (Google Fonts), Stardom (Fontshare)
  - 한글: 학교안심 산뜻바탕, 부크크 명조, 마포금빛나루 (눈누 CDN), Diphylleia (Google Fonts)
- 예스24 이용정책에 따라 페이지 하단에 출처 표기, 표지 카드에 예스24 상품 링크 표시

## 참고

- 페이지는 주소를 아는 사람 누구나 볼 수 있음 (책 제목·저자·날짜·별점만, 키는 노출 안 됨)
- 못 찾은 책은 ISBN을 직접 넣으면 다음 실행 때 채워짐
- 로컬 실행: `npm install` → 환경변수 설정 → `npm run all`
# notion-bookshelf
노션 책장 · 독서 달력
