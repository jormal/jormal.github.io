---
updated: 2026-12-23
tags: [static-site, github-pages, repository-layout]
---

# 배포 페이지의 site/ 계층 이동

## 결정

GitHub Pages로 배포되는 웹 페이지(`index.html`, `assets/`, `info/`)를 저장소 루트에서 `site/` 한 계층
아래로 옮기고, `.github/workflows/deploy-pages.yml`의 아티팩트 업로드 경로(`path`)를 `site`로 바꾼다.
저장소 루트에는 배포하지 않는 디렉터리(`scripts/`, `docs/`, `private/`)와 저장소 설정·문서만 남긴다.

## 근거

- 기존에는 배포 워크플로가 저장소 루트(`.`) 전체를 업로드해 `docs/`, `scripts/`, 저장소 문서가 함께 배포물에
  포함되는 구조였다.
- 배포 대상을 `site/` 아래로 모으고 아티팩트 루트만 `site`로 지정하면 공개 URL(`/`, `/assets/...`,
  `/info/...`)을 바꾸지 않고도 비배포 파일을 배포물에서 분리할 수 있다.
- 향후 정적 웹 도구(`site/tools/`)가 늘어나도 배포 영역과 저장소 관리 영역의 경계가 유지된다.

## 적용 범위

- `index.html`, `assets/`, `info/`의 추적 파일 150개는 내용 수정 없이 `git mv`로 `site/` 아래로 이동한다.
  내부 참조는 상대 경로를 유지한다.
- 로컬 정적 서버는 `python3 -m http.server 8000 -d site`로 실행한다.
- `scripts/verify-static-site.mjs`는 `site/` 아래의 HTML만 탐색하고 `site/index.html`을 진입점으로 확인하며,
  암호문 payload와 `private/` 평문 신선도 검사는 `site/info/plan/<plan>/*.enc.json`을 대상으로 한다.
- `scripts/encrypt-itinerary.mjs`와 `scripts/test-itinerary-crypto.mjs`는
  `../site/info/plan/iberian-passage-2026/crypto.js`를 import한다. `private/` 평문 원본 위치는 유지한다.
- 커밋 스코프 표(`docs/commit-convention.md`)에서 `tools`는 `site/tools/` 도구를, 검증 스크립트는 `scripts`를
  가리키도록 정리하고 기존 `papa` 스코프는 유지한다.

## 관련 페이지

- [정적 웹 도구 프로젝트](../concepts/static-web-tools-project.md)
- [비공개 여행 일정의 단계적 구체화](../concepts/private-itinerary-planning.md)
- [여러 계획을 분리하는 정보 구조](../entities/plan-index-structure.md)
- [암호화된 일정 데이터 발행 방식](../entities/encrypted-itinerary-payload.md)
- [이베리아 여행 도시별 와인 노트](../entities/iberian-wine-guide.md)

## 출처

- 제목: 사용자 요청 - 배포 페이지의 `site/` 계층 이동
- 작성 주체: User
- 확정일: 2026-12-23
- 저장소 경로: `.github/workflows/deploy-pages.yml`, `scripts/verify-static-site.mjs`
