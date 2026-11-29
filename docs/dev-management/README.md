# Dream AI Studio 개발 문서 관리 설치 및 운영

기존 관리자 상단에서 **개발 문서 관리**를 열면 `/admin/dev-docs`에 들어간다. 7개 메뉴와 선택한 페이지가 위아래로 이어진다. 작업과 문서의 운영 기준은 [개발 문서 관리 운영 지침](OPERATIONS.md), 현재 역할·세션은 [팀 연락표](../TEAM.md), 기존 작업 자동화는 [하네스 운영](../../harness/OPERATIONS.md)을 사용한다.

직접 주소는 Next.js 재작성 규칙을 통해 기존 관리자 화면과 API 함수에서 제공한다. 요청과 문서의 인증·프로젝트 확인은 개발 문서 관리에서 처리한다.

| 관리자 메뉴 | 직접 주소 | 읽는 기준 원본 |
| --- | --- | --- |
| 한눈에 보기 | `/admin/dev-docs/overview` | 적용 프로젝트의 작업·요청에서 집계와 마지막 갱신을 계산 |
| 개발 진행 중 | `/admin/dev-docs/active` | Controller `tasks`와 신규 수동 작업의 진행·검수·차단 기록 |
| 개발완료 | `/admin/dev-docs/completed` | 각 작업의 완료 판정 및 해당 작업의 배포 기록 |
| 개발승인 대기중 | `/admin/dev-docs/approval` | 작업에 연결된 승인 요청과 작업 상태 |
| 개발 예정 | `/admin/dev-docs/planned` | 새 수동 작업과 Controller의 예정·전달 작업 |
| 관리자 실행요청 | `/admin/dev-docs/requests` | 기존 Controller 요청 및 신규 관리 요청의 상태·처리 이력 |
| 지침 관리 | `/admin/dev-docs/guidelines` | 등록된 저장소의 실제 Markdown과 그 파일에 연결한 수정안 |

## 프로젝트 등록

1. 앱과 Controller가 모두 접근하는 **지속 저장소**에 기존 `DREAM_HARNESS_CONTROL_ROOT`를 지정한다. 지정하지 않으면 저장소의 `tmp/master-harness`를 사용한다. 관리 서버 프로세스와 세션 CLI에 이 위치를 읽고 쓸 기존 로컬 권한을 준다. 저장소 파일 원문은 서버가 읽고, 쓰기는 기존 Git 작업 권한을 가진 담당자가 한다.
2. [등록 예시](project.example.json)를 Controller 폴더의 `dev-docs-projects.json`에 복사한다. `admins`는 기존 Supabase 프로젝트의 검증된 관리자 사용자 UUID로 바꾼다. 기존 관리자 로그인과 `DREAM_ALLOWED_EMAILS`의 허용 범위도 그대로 적용된다. `root`는 실제 체크아웃한 저장소의 절대 경로로 지정한다. 프로젝트 ID, 역할, 프로그램과 지침 색인을 함께 확인한다.
3. 기존 Controller를 읽는 프로젝트만 `controller: true`로 지정한다. 한 Controller 파일은 하나의 프로젝트에 연결한다. 단독 관리자 프로젝트는 `controller: false`로 두고 관리자 역할 하나와 실제 프로그램을 등록해 시작할 수 있다. 한 호스트에서 여러 프로젝트를 운영해도 각 요청은 해당 프로젝트의 관리자 UUID와 등록 목록을 다시 검사한다.
4. 팀 역할의 `session`에는 [팀 연락표](../TEAM.md)에서 확인한 실제 세션 ID를 적는다. CLI 사용이 필요한 역할에만 `principal`로 해당 역할을 사용하는 운영 호스트의 OS 계정 이름을 바인딩한다. 완료 판정 권한이 있는 세션은 `admin: true`를 지정한다. 관리자 웹 ID와 CLI 운영체제 계정은 각각 현재 인증 경계에서 확인한다.

등록 파일과 SQLite DB는 저장소에 커밋하지 않는다. `roles[].aliases`에는 기존 Controller에서 같은 역할로 기록한 이름만 매핑한다. 원래 작업 ID와 담당 세션은 그대로 조회한다.

## Vercel에서 작업·요청·지침 조회

Vercel은 기존 Supabase 프로젝트에 발행한 조회 데이터를 서버에서 읽는다. 조회 데이터는 등록된 관리자 UUID의 세션으로 제한한다. 작성, 승인 처리, 수정안 반영은 Controller에 연결된 관리 화면 또는 기존 CLI에서 처리한다.

1. 기존 Supabase 프로젝트에서 [전용 조회 스키마](../../lib/db/postgres/dev-docs/0001_install.sql)를 적용한다. 브라우저의 `authenticated` 역할은 등록된 본인의 행만 조회한다. 쓰기는 Controller 호스트의 기존 `service_role`에서 트랜잭션으로 발행한다. Vercel은 기존 Supabase 로그인과 공개 설정을 사용한다.
2. Controller 호스트에 `DREAM_HARNESS_CONTROL_ROOT`와 기존 `NEXT_PUBLIC_SUPABASE_URL`, 로컬 `SUPABASE_SERVICE_ROLE_KEY`를 사용한다. 아래 점검으로 메뉴별 건수, 읽을 수 없는 원문 및 발행 크기를 확인하고 적용한다. 스크립트는 작업·요청·이력을 일관된 SQLite 시점에서 읽고, 지침은 등록 색인에서 읽는다.

   ```powershell
   node --env-file=.env.local --import tsx scripts/publish-dev-docs.ts dream-ai-studio --check
   node --env-file=.env.local --import tsx scripts/publish-dev-docs.ts dream-ai-studio --apply
   ```

3. Controller 원본 갱신 후 다시 발행하면 운영 메뉴는 새 데이터와 발행 시각을 표시한다. 실제 운영 계정으로 각 화면과 문서 원문을 확인하고 다른 계정의 접근 차단을 확인한다.

## 작업과 요청

기존 Controller가 배정한 작업·요청은 원래 ID와 기록을 화면에서 조회한다. 상태 변경과 기존 요청의 종결은 [Controller 명령](../../harness/OPERATIONS.md#작업과-지시-접수)에서 원래 방식으로 처리하고 이 화면에서 읽어 확인한다. 웹에서 등록한 수동 작업·승인·실행 요청·문서 수정안·역할 메모는 같은 SQLite 파일의 프로젝트별 `dev_docs_tasks`, `dev_docs_requests`, `dev_docs_history`가 원본이다. 중복 이관은 하지 않는다.

예정 작업 상세에서 승인 요청을 만들면 승인 대기로 이동한다. 승인 이후 예정으로 돌아가며 담당자의 착수 기록 뒤에 진행 중으로 표시된다. 결과를 검수 대기로 제출하고 관리자가 근거를 남겨 완료한다. 완료 상태와 배포 상태·버전·근거는 별도 필드다. 요청과 작업은 상대 화면으로 바로 연결된다.

요청과 작업 상태의 쓰기는 SQLite 트랜잭션 안에서 리비전을 대조하고 처리 이력을 함께 기록한다. 동일 이벤트 ID를 다시 보내면 기존 결과를 반환한다. 다른 내용으로 같은 이벤트 ID를 사용하거나 오래된 리비전을 제출하면 409를 반환한다. 페이지와 API에서 관리자와 해당 프로젝트 소속을 확인한다. 문서 API는 등록된 경로만 읽으며, 브라우저는 원문을 텍스트로 표시한다. 문서를 바꾸면 다음 조회에서 내용을 다시 읽는다.

## 담당 세션 명령

```powershell
node --import tsx scripts/dev-docs.ts list dream-ai-studio front
node --import tsx scripts/dev-docs.ts show dream-ai-studio front REQ-실제-ID
node --import tsx scripts/dev-docs.ts submit dream-ai-studio front claim.json
node --import tsx scripts/dev-docs.ts complete dream-ai-studio front finish.json
```

`claim.json`은 다음 모양을 사용한다. 각 작업의 이벤트에는 새 UUID를 부여하고 같은 제출을 재시도할 때는 기존 파일을 그대로 쓴다. `revision`에는 조회한 요청의 현재 값을 넣는다.

```json
{
  "event": "00000000-0000-4000-8000-000000000001",
  "operation": {
    "kind": "request-move",
    "id": "REQ-실제-ID",
    "revision": 1,
    "action": "start",
    "evidence": "기준 버전과 변경 범위를 확인했다."
  }
}
```

수정안에 착수할 때 등록된 원문의 SHA-256을 대조한다. 불일치하면 충돌을 기록하고 원문을 보존한다. 담당 세션은 기존 Git 절차로 수정안을 반영한다. 반영이 등록된 원본 체크아웃에 도달하면 `complete`의 `action`을 `verify`로 하고 `evidence`에 전체 커밋 SHA를 기록한다. CLI는 커밋의 부모 문서가 기준 버전과 일치하고, 해당 커밋과 현재 문서가 제안 내용과 일치하는지 확인한다. 병합한 커밋은 등록된 원본 체크아웃의 이력에 있어야 한다. 작업 결과·역할 메모는 귀속 근거와 함께 같은 요청 ID에서 완료한다.

## 검증 실행

```powershell
node tests/admin/dev-docs-http.mjs
npm.cmd run typecheck
node node_modules/vitest/vitest.mjs run tests/api-auth.test.ts tests/admin/admin-hub-information-architecture.test.ts
```

HTTP 시험은 격리 SQLite, 로컬 Next, 합성 로그인과 두 프로젝트에서 동작한다. 운영 적용은 Master가 배포 대상과 지속 저장소를 확정한 뒤 진행한다. Tester는 해당 운영 연결과 승인·문서 처리 흐름을 독립 확인한다.
