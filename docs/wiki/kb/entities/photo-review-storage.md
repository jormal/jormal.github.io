---
updated: 2026-12-28
tags: [photo-review, indexeddb, storage, sidecar]
---

# 사진 리뷰어 저장소와 보존 범위

사진 리뷰어의 별점과 메모는 폴더의 `photo-review.json` 또는 브라우저 IndexedDB
`photo-review-db`에 남는다. 어느 쪽을 쓰는지는 브라우저가 폴더를 직접 쓸 수 있는지와
권한 상태에 따라 달라진다. 사진 원본은 읽기만 하며, 브라우저 안의 HEIC 처리 범위는
[사진 리뷰어 HEIC 디코더](photo-review-heic-decoder.md)를 따른다. 이 도구는 서버 없이
정적으로 동작하는 [정적 웹 도구 프로젝트](../concepts/static-web-tools-project.md)의 일부다.

## 저장 위치와 보존 범위

- 폴더 직접 저장 세션은 폴더 최상위 `photo-review.json`을 자동 갱신한다. 같은 세션의
  IndexedDB `albums` 행에는 폴더에 아직 반영되지 않은 변경만 `pending` 방식으로 남긴다.
  폴더 핸들과 최근 열기 정보도 이 행에 보관한다.
- 브라우저 보관 세션은 `albums` 행에 전체 기록을 `full` 방식으로 저장한다. `내보내기`는
  같은 형식의 `photo-review.json`을 내려받을 뿐, 폴더에 직접 쓰지는 않는다.
- `provisionalKeys`는 폴더 잠금 전의 임시 앨범 키와 확정 `albumId`의 대응을, `thumbs`는
  앨범·파일 식별자로 묶은 썸네일 `Blob`과 크기를 보관한다. 썸네일 캐시는 폴더 기록에
  들어가지 않는다.
- `preferences`에는 자동 다음 이동과 단일 키 단축키 끄기 선택을 저장한다. 마지막 위치는
  `albums.lastPath`에 탐색할 때마다 저장하며, 파일을 내보내거나 폴더에 기록할 때에는 그때의
  위치를 선택적인 `session.lastPath`로 `photo-review.json`에도 함께 쓴다. 필터·정렬 보기
  상태는 `albums.viewState`에만 남고 `photo-review.json`에는 없다.
- 실행취소·다시 실행 별점 이력과 자동 다음 이동 대기는 메모리의 현재 세션 한정이다. 폴더를
  닫거나 다른 폴더를 열면 비워지고, 어떤 기록 파일이나 IndexedDB 행에도 저장하지 않는다.

## 기록 파일 형식

현재 `photo-review.json`은 `format: "photo-review"`, `version: 1`, `albumId`, `rootName`,
`savedAt`, `photos`, `orphans`를 쓴다. 선택적인 `session.lastPath`는 내보내기나 폴더 기록을
쓸 때의 현재 위치이며, 탐색만으로 파일을 다시 쓰지는 않는다. 다시 열 때는 `albums.lastPath`를
먼저 사용하고, 없을 때만 이 파일 필드를 사용한다. `photos`와 `orphans`의 각 경로 값에는
`rating`(1–5 또는 `null`), `note`, `size`, `lastModified`, `updatedAt`이 있다. `orphans`는
현재 폴더에서 찾지 못한 사진의 기록을 보존한다.

가져오기나 폴더 쓰기 전 병합은 경로별 `updatedAt`이 더 늦은 항목을 선택한다. 시각이 같으면
현재 브라우저의 로컬 항목을 선택한다. 병합 뒤 스캔한 파일과 대조하여 같은 크기·수정 시각의
유일한 후보는 이동한 사진으로 연결하고, 연결할 수 없는 항목은 `orphans`에 남긴다.

## 지우는 방법

폴더 직접 저장 기록을 지우려면 해당 폴더 최상위의 `photo-review.json`을 사용자가 삭제한다.
브라우저 보관 기록, 최근 폴더, 보기 상태, 설정과 썸네일 캐시는 브라우저의 사이트 데이터에서
이 사이트의 IndexedDB `photo-review-db`를 지우면 함께 제거된다. 이 동작은 되돌릴 수 없고
폴더의 사진과 `photo-review.json`은 지우지 않는다.

## 알려진 한계

서로 다른 브라우저나 기기에서 같은 폴더의 `photo-review.json`을 동시에 편집하는 것은
지원하지 않는다(R21). 양쪽이 같은 시점의 파일을 바탕으로 쓰면 한쪽 변경이 빠질 수 있으므로,
한 곳에서 작업을 마치고 저장 또는 내보내기한 뒤 다른 곳에서 열어야 한다.

## 관련 문서

- [사진 리뷰어](photo-review-tool.md)
- [사진 리뷰어 HEIC 디코더](photo-review-heic-decoder.md)
- [정적 웹 도구 프로젝트](../concepts/static-web-tools-project.md)

## 출처

- 내부: 사진 리뷰어 기록 스키마, 구현 담당, 2026-12-24, `site/tools/photo-review/core/schema.js`.
- 내부: 사진 리뷰어 브라우저 저장소, 구현 담당, 2026-12-24, `site/tools/photo-review/io/store.js`.
- 내부: 사진 리뷰어 세션 저장과 병합, 구현 담당, 2026-12-28, `site/tools/photo-review/session-controller.js`, `site/tools/photo-review/core/session.js`, `site/tools/photo-review/session-open.js`, `site/tools/photo-review/core/merge.js`.
