---
updated: 2026-12-28
tags: [photo-review, browser-tool, static-site, accessibility]
---

# 사진 리뷰어

사진 리뷰어는 `site/tools/photo-review/`에 있는 정적 도구이며 공개 주소는
`/tools/photo-review/`다. 서버 없이 브라우저에서 로컬 폴더를 읽어 사진별 별점과 메모를
관리한다. 사진 원본은 읽기만 한다. 폴더에 직접 쓸 수 있으면 최상위
`photo-review.json`에 기록하며, 읽을 수 없는 기존 기록을 새로 시작하기 전에 보존할 때에는
별도 백업 파일을 만든다.

## 사용하는 방법과 기능

- `폴더 선택` 버튼, 폴더 끌어다 놓기, `최근 폴더` 목록으로 폴더를 연다. 버튼의 내부 경로와
  브라우저별 직접 저장·브라우저 보관 차이는 [사진 리뷰어 저장소와 보존 범위](photo-review-storage.md)에
  기록한다.
- `한 장`, `격자`, `파일` 보기로 사진과 폴더의 다른 파일을 전환한다. 파일 보기에서 고른 사진은
  한 장 보기로 열 수 있다.
- 사진마다 1–5점 별점과 메모를 남긴다. 별점별 장수, 특정 별점 또는 미평가 필터, 같음·이상
  필터 모드, 경로·수정 시각·별점 정렬을 제공한다.
- 한 장 보기에서는 화면 맞춤과 100%를 전환하고, 확대·축소한 뒤 휠·드래그 또는 키로 이동한다.
- HEIC/HEIF는 브라우저의 기본 디코딩을 먼저 시도하고 실패하면 Worker의 WASM 경로를 쓴다.
  포함 파일과 실패 동작은 [사진 리뷰어 HEIC 디코더](photo-review-heic-decoder.md)에 기록한다.
- 별점 변경은 실행 취소와 다시 실행을 지원한다. 자동 다음 이동을 켜면 별점 지정 뒤 다음 사진으로
  이동하며, 메모 입력에는 자동 다음 이동을 적용하지 않는다.
- `도움말`은 단축키와 단일 키 단축키 끄기 선택을 제공한다. 이 선택과 자동 다음 이동 선택은
  브라우저 저장소의 `preferences`에 남는다.

## 접근성 동작

- `#live-announcer`와 상태 배너는 `aria-live="polite"`로 별점·필터·저장 상태를 알린다.
- 도움말과 확인 대화상자를 닫으면 연 컨트롤 또는 현재 활성 보기로 초점을 되돌리고, 작업 화면의
  `data-return-focus` 컨트롤을 포인터로 조작한 뒤에도 활성 보기에 초점을 준다.
- `prefers-reduced-motion: reduce`에서는 진행 막대 애니메이션과 전환을 끈다.

## 단축키

`core/keymap.js`와 `#help-dialog`에 정의된 단축키는 다음과 같다. 메모 입력 중에는 `Esc`와
`⌘`/`Ctrl`+`Enter`만 처리하며, 대화상자가 열려 있으면 `Esc`만 닫기에 쓴다.

| 구분        | 키                             | 동작                                            |
| ----------- | ------------------------------ | ----------------------------------------------- |
| 탐색과 보기 | `←` `→`, `K` `J`               | 이전 / 다음 사진                                |
| 탐색과 보기 | `Space` / `Shift`+`Space`      | 다음 / 이전 사진                                |
| 탐색과 보기 | `Home` / `End`                 | 처음 / 마지막 사진                              |
| 탐색과 보기 | `[` / `]`                      | 이전 / 다음 폴더의 첫 사진                      |
| 탐색과 보기 | `U` / `Shift`+`U`              | 다음 / 이전 미평가 사진                         |
| 탐색과 보기 | `G`, `L`, `Enter`              | 격자, 파일 보기 전환 / 고른 사진 한 장 보기     |
| 별점과 메모 | `1`–`5`, `0`                   | 별점 지정 / 해제                                |
| 별점과 메모 | `A`                            | 자동 다음 이동 켬 / 끔                          |
| 별점과 메모 | `⌘`/`Ctrl`+`Z`                 | 별점 변경 실행 취소                             |
| 별점과 메모 | `Shift`+`⌘`/`Ctrl`+`Z`         | 별점 변경 다시 실행                             |
| 별점과 메모 | `M`, `Esc`, `⌘`/`Ctrl`+`Enter` | 메모로 이동, 메모에서 나가기, 저장 후 다음 사진 |
| 줌과 필터   | `Z`, 더블클릭                  | 화면 맞춤 ↔ 100%                                |
| 줌과 필터   | `+` / `-`, 휠 / 드래그         | 확대 / 축소, 확대 상태에서 이동                 |
| 줌과 필터   | `Shift`+화살표                 | 확대 상태에서 이동                              |
| 줌과 필터   | `Shift`+`1`–`5`, `Shift`+`0`   | 별점 / 미평가 필터                              |
| 줌과 필터   | `E`, `\`                       | 같음 / 이상 전환, 필터 해제                     |
| 기타        | `?`                            | 이 도움말 열기                                  |
| 기타        | `Esc`                          | 도움말과 대화상자 닫기                          |

## 구조와 의존 규칙

- `core/`는 스키마, 병합, 필터·정렬, 키 처리, 뷰포트, 작업 큐, 세션 계산처럼 DOM과 브라우저
  API 없이 쓸 순수 함수를 둔다. 이 디렉터리는 `io/`, `ui/`, `workers/`, 루트 모듈을 import하지
  않는다.
- `io/`는 폴더 API, IndexedDB, `photo-review.json` 읽기·쓰기와 세션 잠금을 감싼다. `core/`는
  import하지만 `ui/`나 루트 컨트롤러를 import하지 않는다.
- `ui/`는 DOM 렌더링과 이벤트 결합을 맡는다. 필요한 `core/` 함수와 같은 `ui/` 모듈만
  import하며 `io/`와 루트 컨트롤러를 import하지 않는다. 사용자에게 보이는 메시지는
  `ui/messages.js`에 둔다.
- `workers/`는 썸네일·HEIC Worker와 작업자 풀이다. Worker 파일은 `core/` 및 `workers/` 안의
  유틸리티만 import하고, Worker 풀은 `core/` 큐 함수를 사용한다.
- 루트 `app.js`는 DOM 요소와 UI, I/O, 세션·화면 컨트롤러를 조립하고 흐름을 연결한다.
  루트의 `*-controller.js`, `session-open.js`, `sidecar-writer.js`, `workspace-shortcuts.js`는
  해당 기능의 상태 전이와 조정을 맡으며, `app.js`를 import하지 않는다.
- `vendor/`에는 HEIC 대체 디코딩에 쓰는 `libheif-js` 원본 파일과 라이선스·수집 메모를 둔다.

## 확인 방법

- `node scripts/test-photo-review.mjs`는 `core/` 순수 함수를
  `node:assert`로 검사한다.
- `node scripts/verify-static-site.mjs`는 정적 사이트 불변식을
  검사한다.
- `python3 -m http.server 8000 -d site`로 로컬 정적 서버를 연다.
- 이 기기에서 `node`가 그대로 실행되지 않으면 Node 명령 앞에 `ASDF_NODEJS_VERSION=24.22.1`을 붙인다.
- `.github/workflows/ci.yml`은 pull request와 `main` 푸시에서 위 두 Node 명령을 실행한다.
  `.github/workflows/deploy-pages.yml`은 `main` 푸시와 수동 실행에서 정적 사이트 검증 뒤
  `site`를 GitHub Pages 배포물로 올린다.

## 알려진 한계

- 서로 다른 브라우저나 기기에서 같은 폴더의 `photo-review.json`을 동시에 편집하는 것은
  지원하지 않는다. 같은 브라우저·같은 출처의 두 탭은 Web Locks로 뒤에 연 탭을 읽기 전용으로
  연다.
- 폴더에 직접 쓰는 기능은 폴더 핸들과 쓰기 권한이 있어야 한다. 지원하지 않거나 권한이 없는
  브라우저에서는 IndexedDB 보관과 `내보내기`로 기록 파일을 받아야 한다.

## 관련 문서

- [사진 리뷰어 저장소와 보존 범위](photo-review-storage.md)
- [사진 리뷰어 HEIC 디코더](photo-review-heic-decoder.md)
- [정적 웹 도구 프로젝트](../concepts/static-web-tools-project.md)

## 출처

- 내부: 사진 리뷰어 화면과 진입점, 구현 담당, 2026-12-28, `site/tools/photo-review/index.html`, `site/tools/photo-review/app.js`.
- 내부: 사진 리뷰어 키 처리와 접근성 UI, 구현 담당, 2026-12-28, `site/tools/photo-review/core/keymap.js`, `site/tools/photo-review/ui/announcer.js`, `site/tools/photo-review/ui/help-dialog.js`, `site/tools/photo-review/ui/interaction-focus.js`, `site/tools/photo-review/styles.css`.
- 내부: 사진 리뷰어 모듈·저장소·Worker 구조, 구현 담당, 2026-12-28, `site/tools/photo-review/core/`, `site/tools/photo-review/io/`, `site/tools/photo-review/ui/`, `site/tools/photo-review/workers/`, `site/tools/photo-review/*-controller.js`.
- 내부: 사진 리뷰어 검사와 CI, 구현 담당, 2026-12-28, `scripts/test-photo-review.mjs`, `scripts/verify-static-site.mjs`, `.github/workflows/ci.yml`, `.github/workflows/deploy-pages.yml`.
