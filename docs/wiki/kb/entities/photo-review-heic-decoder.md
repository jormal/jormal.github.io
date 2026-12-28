---
updated: 2026-12-28
tags: [photo-review, heic, wasm, dependency, license]
---

# 사진 리뷰어 HEIC 디코더

사진 리뷰어는 Chrome·Firefox에서 HEIC/HEIF를 볼 수 있도록 `libheif-js@1.23.7`의
내장 WASM ESM 엔트리를 `site/tools/photo-review/vendor/libheif/`에 원본 그대로 둔다.
D27에 따라 브라우저 이름을 보지 않고 파일마다 네이티브 디코딩을 먼저 시도한다. 거부된
HEIC/HEIF만 Worker에서 WASM으로 연다(D28). 따라서 HEIC이 없는 폴더에서는 벤더 파일을
요청하지 않고, 사진 데이터는 브라우저 밖으로 나가지 않으며 외부 요청도 하지 않는다.

## 버전과 포함 범위

- 패키지·버전: `libheif-js@1.23.7`
- npm tarball: `https://registry.npmjs.org/libheif-js/-/libheif-js-1.23.7.tgz`
- 수집일: 2026-12-23
- 포함 파일: `LICENSE`, `libheif-wasm/LICENSE`, `libheif-wasm/libheif-bundle.mjs`
- 엔트리는 WASM을 내부에 포함해 별도 `.wasm` 요청을 하지 않는다.
- module Worker가 동적으로 import한 기본 내보내기 팩터리를 호출해 모듈 객체를 얻고,
  `HeifDecoder`와 `HeifImage` API로 대표 이미지를 RGBA로 디코딩한다.

순수 JavaScript 빌드, classic 번들, 분리형 `.wasm`, 선언 파일, Node 전용 엔트리와 패키지
README는 실제 디코딩 경로에 필요하지 않아 포함하지 않는다.

## 라이선스

2026-12-24에 원문을 확인했다. `libheif-js`와 libheif는 LGPL-3.0이며, 포함한 두 LICENSE
파일이 그 근거다. WASM에는 HEVC 디코더 libde265가 함께 링크되어 있다(`libheif.d.ts`의
`_de265_*` export). libde265 README의 License 절과 `COPYING`은 GNU LGPL 버전 3을
명시한다. npm tarball에는 libde265의 라이선스 파일이 따로 없다.

벤더 파일은 수정하지 않은 원본 그대로 배포한다. 대응 소스는
[libheif](https://github.com/strukturag/libheif),
[libde265](https://github.com/strukturag/libde265),
[libheif-js 빌드](https://github.com/catdad-experiments/libheif-js)에서 받을 수 있다.

## 실패와 운영

디코더 파일을 읽거나 초기화하지 못하면 그 세션에서는 다시 시도하지 않고, 해당 HEIC에는
`HEIC` 해칭 칸과 한 장 보기의 “HEIC 디코더를 불러오지 못했습니다.” 카드를 보인다. 파일
자체를 디코딩하지 못한 경우에는 “이 파일을 디코딩하지 못했습니다.”를 보인다. 다른 형식의
썸네일·원본, 별점·메모·필터·줌·저장은 계속 동작한다. Worker가 죽으면 풀은 Worker를 다시
만든다.

갱신할 때는 npm tarball의 무결성을 확인한 뒤 필요한 세 파일만 바이트 그대로 교체하고,
`vendor/libheif/README.md`의 SHA-256·버전·출처와 이 문서를 함께 갱신한다. 제거(롤백)는
`vendor/libheif/`를 지우면 된다. 네이티브 디코딩에 실패한 HEIC은 표시 불가 카드로
돌아가며 다른 기능에는 영향이 없다.

끝이 잘린 HEIC은 디코더가 오류 없이 빈 영역(초록색 등)으로 채운 그림을 돌려줄 수 있어
표시 불가 카드가 아니라 깨진 그림으로 보인다(2026-12-24 Chrome에서 확인).

단계 0 측정값은 `sips`로 키운 합성 HEIC 기준이다. Firefox와 실제 아이폰 촬영본은
확인하지 못했으므로 디코딩 시간과 호환성에는 이 한계가 남아 있다.

## 관련 문서

- [사진 리뷰어](photo-review-tool.md)
- [정적 웹 도구 프로젝트](../concepts/static-web-tools-project.md)
- [사진 리뷰어 저장소와 보존 범위](photo-review-storage.md)

## 출처

- 내부: 사진 리뷰어 HEIC 구현, 구현 담당, 2026-12-24, `site/tools/photo-review/vendor/libheif/README.md`.
- 내부: 단계 0 스파이크 측정, 검증 담당, 2026-12-23, `.plan-review/ISSUE-001-01-PhotoReview/spike/measurements/SUMMARY.md`.
- 외부: libheif 저장소, strukturag, 발행일 미상, https://github.com/strukturag/libheif, 수집일 2026-12-24.
- 외부: libde265 README 및 COPYING, strukturag, 발행일 미상, https://github.com/strukturag/libde265, 수집일 2026-12-24.
- 외부: libheif-js 빌드 저장소, catdad-experiments, 발행일 미상, https://github.com/catdad-experiments/libheif-js, 수집일 2026-12-24.
