# 위키 색인

## 개념

- [정적 웹 도구 프로젝트](kb/concepts/static-web-tools-project.md) - GitHub Pages 배포와 비공개 원본 제외 원칙을 포함한 정적 웹 프로젝트 방향성을 정리한다.
- [비공개 여행 일정의 단계적 구체화](kb/concepts/private-itinerary-planning.md) - 공개 가능한 여정 초안과 암호화된 상세 일정을 분리하고, 취향 질문과 숙소 조사·동선 원칙으로 여행을 구체화하는 방법을 정의한다.

## 엔티티

- [여러 계획을 분리하는 정보 구조](kb/entities/plan-index-structure.md) - `site/info/plan/` 인덱스와 계획별 하위 경로를 분리해 공개 초안과 비공개 상세 정보가 섞이지 않게 하는 규칙이다.
- [암호화된 일정 데이터 발행 방식](kb/entities/encrypted-itinerary-payload.md) - 일정과 미렌더링 계획 원칙의 비추적 원본을 AES-GCM 암호문으로 발행하는 흐름을 정의한다.
- [이베리아 여행 도시별 와인 노트](kb/entities/iberian-wine-guide.md) - 공개 계획 페이지의 도시별 와인 섹션 구성, 취향 기준, 후보 기록·사진 규칙을 정리한다.
- [사진 리뷰어](kb/entities/photo-review-tool.md) - 브라우저에서 로컬 사진 폴더의 별점·메모를 관리하는 도구의 기능, 단축키, 모듈 구조와 한계를 정리한다.
- [사진 리뷰어 HEIC 디코더](kb/entities/photo-review-heic-decoder.md) - 네이티브 우선·WASM 대체 디코더의 포함 범위, 라이선스, 실패와 롤백 방식을 기록한다.
- [사진 리뷰어 저장소와 보존 범위](kb/entities/photo-review-storage.md) - `photo-review.json`과 IndexedDB의 역할, 기록 형식, 삭제와 동시 편집 한계를 정리한다.

## 결정

- [배포 페이지의 site/ 계층 이동](kb/decisions/2026-12-23-site-layer.md) - 배포되는 정적 페이지를 `site/` 아래로 옮기고 GitHub Pages 배포 경로를 `site`로 제한한 결정이다.
