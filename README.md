# Cafe Admin

## 공유 장부

[카페장부 열기](https://cafe-admin-test.cafe-admin.workers.dev/cloud) · [자동 배포 기록](https://github.com/a01094864335-cell/cafe-admin/actions/workflows/backend.yml)

`main`에 푸시하면 GitHub Actions가 검증을 거쳐 기존 Cloudflare Worker에 자동 배포합니다. PR은 검증만 실행합니다. 환경 설정과 복구 절차는 [배포 안내](docs/backend/SETUP.md)를 확인하세요.

## 오프라인 장부

설치 없이 사용하는 로컬 카페 운영 장부입니다. 매출·구매·비용·근무·급여·재고를 기록하고 기간별 손익을 확인합니다.

### 다운로드 및 실행

[최신 배포본 다운로드](https://github.com/a01094864335-cell/cafe-admin/releases/latest)

1. 릴리스의 `Cafe-Admin.zip`을 다운로드합니다.
2. 압축을 풀고 `index.html`을 Chrome 또는 Edge로 엽니다.
3. 설정에서 매장 이름을 지정하고 기록을 시작합니다.

서버·설치·인터넷 연결 없이 실행됩니다. 라이트·다크 모드를 지원합니다.
배포본에는 실제 매장의 장부나 개인정보가 없으며 빈 데이터로 시작합니다.

## 저장과 여러 사용자

각 사용자가 내려받아 자신의 PC와 브라우저에서 독립적으로 사용합니다.
여러 사람의 동시 편집·공유 서버·자동 동기화 기능은 없습니다.
기록은 HTML 파일이 아니라 브라우저 저장소에 저장됩니다.
시크릿 창을 피하고 같은 브라우저·프로필·파일 위치에서 사용하세요.
브라우저 데이터 삭제, 파일 이동, 업데이트 전에 **설정 → 백업 내려받기**로 JSON을 보관하세요.
다른 PC에서는 **설정 → 백업 복원**으로 기록을 옮깁니다. 복원은 현재 장부를 교체합니다.

## 급여 계산 범위

현재 파트타이머 1명과 2026–2027년 설정을 다루는 운영용 프로토타입입니다.
근무 설정에서 시급·입사일·약정시간·주휴요일을 먼저 입력하세요. 시급 기본값은 제공하지 않습니다.
출퇴근과 실제 무급휴게를 기준으로 기본급을 계산하고, 주휴는 확인 상태에 따라 반영합니다.
연장·야간·휴일 가산, 세금·보험·퇴직금은 자동 계산하지 않습니다.
잔액은 기록된 항목의 단순 합계이며 확정 회계이익이 아닙니다.

## 구성

- `index.html`: 스타일·스크립트가 포함된 단일 실행 파일
- `README.md`: 사용 안내

UI는 shadcn/ui 대시보드 구성을 참고한 독립 HTML 구현입니다.

## 클라우드 전환 개발 (W01–W03)

`main`의 단일 HTML을 계산·저장·화면 모듈로 분리하는 첫 단계입니다. 아직 Google 로그인이나 서버 공유 저장은 연결되지 않았으며, 개발 화면도 브라우저 로컬 저장을 사용합니다.

Node.js 22.12 이상과 pnpm 11.19.0이 필요합니다. Node 24 LTS를 권장합니다. [Vite 개발 환경 안내](https://vite.dev/guide/)

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:browser
```

`pnpm preview`는 빌드한 화면을 로컬에서 확인합니다. `pnpm check`는 단위 테스트·빌드·브라우저 테스트를 순서대로 실행합니다. 설치된 Chrome으로 검증하려면 `PLAYWRIGHT_CHANNEL=chrome pnpm test:browser`를 사용할 수 있습니다. 모바일 검증은 브라우저의 기기 에뮬레이션입니다.

| 위치 | 역할 |
| --- | --- |
| `index.html` | Vite 개발 진입점. 직접 파일로 열지 않고 `pnpm dev` 사용 |
| `src/client/app.js`, `styles.css` | 기존 화면과 입력 처리 |
| `src/client/data/` | 교체 가능한 로컬 저장 계층 |
| `src/shared/` | 계산, 초기값, 백업 검증과 타입 |
| `tests/` | 가상 자료, 원본 계산 비교, 저장 실패·브라우저 검증 |
| `legacy/index.html` | 변경하지 않은 단일 HTML 원본, 기존 로컬 사용·비교 기준 |
| `dist/` | 빌드 결과. 생성 파일이므로 Git에 넣지 않음 |

기존 다운로드용 릴리스는 그대로 보존합니다. 이전처럼 설치 없이 실행하려면 릴리스 또는 `legacy/index.html`을 사용하세요. 기존 file URL과 개발 서버는 저장 위치가 다르므로 **기존 앱에서 백업한 JSON을 새 화면에서 복원**해야 합니다. 파일 이동으로 원래 저장값이 자동 이전되지는 않습니다.

분석·규칙·검증 결과는 [기존 동작](docs/current-behavior.md), [데이터 모델](docs/data-model.md), [API 계약](docs/api-contract.md), [첫 단계 검증 보고서](docs/test-report-foundation.md)에 기록했습니다. 다음 단계는 W04의 Workers·D1·CI와 실패 시 전체 롤백 검증입니다.
