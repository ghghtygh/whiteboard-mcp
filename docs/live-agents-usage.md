# Live 관찰 MVP 실행

현재 구현: 명시적 보드 멤버십, 인증된 /ws/live/boards 경로, 읽기 전용 웹 관찰,
Bearer 인증 Live MCP 도구, 사용자 PC에서 실행하는 Ollama 어댑터.
이는 RFC 전체 구현이 아니다. 세션/에이전트별 자격 발급·작업 원장·영속 ACK·자동 재시도는 후속이다.

## 사용자 PC의 Ollama 연결

Ollama를 외부에 노출할 필요가 없다. 이 저장소의 기능 브랜치를 내려받아 Node >=20에서
`npm ci`를 실행한다. `ollama list`로 실제 설치된 도구 호출 지원 모델을 확인한다.
아래 변수의 값은 사용자의 환경에서 설정하고 자격 값은 공유하지 않는다.

```sh
export WHITEBOARD_MCP_URL='https://wb.gpglab.site/mcp' # 기능 배포 후 사용
# WHITEBOARD_ACCESS_TOKEN은 비밀 입력/로컬 비밀 관리자를 통해 설정한다.
export OLLAMA_URL='http://127.0.0.1:11434'
node scripts/ollama-agent.mjs MODEL BOARD_ID architect '백엔드 구조를 추가하세요'
```

다른 터미널에서 이름·프롬프트·모델을 바꾸어 동시에 실행할 수 있다.
MCP와 웹이 Cloud에서만 실행 중이면 자신의 PC에서 해당 포트에 대한 인증된 터널을 먼저 설정해야 한다.
위 운영 URL의 새 기능이 배포되어 있다고 가정하지 않는다. 로컬 전체 스택은 MCP URL을
`http://127.0.0.1:3000/mcp`로 사용한다. 로컬 모델 검증은 실제 PC에서 이 명령을 실행해야 완료된다.

1. 웹에 로그인하고 원격 보드를 생성한다. 접근 토큰 또는 settings/tokens에서 발급한 PAT를 사용한다.
2. 관찰 계정은 소유자가 보드의 viewer 멤버로 초대한다. `/boards/BOARD_ID/watch`를 연다.
3. 편집 에이전트는 owner/editor 계정의 Bearer 자격으로 MCP에 접속한다. 모델에 자격을 전달하지 않는다.
4. 도구 `live_get_board`, `list_catalog`, `live_apply_operations`를 사용한다.
5. 웹의 전체 보드 보기 버튼으로 화면을 맞춘다. 에이전트 이름은 자체 신고 표시이며 검증된 모델 신원이 아니다.

## Cloud 개발 실행

기존 onboarding 도구 및 의존성을 준비한 뒤 각 저장소에서 빌드한다:
- server: Java 21, Gradle `test bootJar`
- socket: Go >=1.23, `go test -race ./...`, `go build -o /workspace/setup/bin/socket ./cmd/server`
- MCP: `npm ci && npm test`
- web: `npm ci && npm run build && npm run lint`

포트를 비운 상태에서 `bash deploy/live-local.sh`를 실행한다. REST 8090, 소켓 8091,
MCP 3000, 웹 5173을 사용한다. 스크립트가 시작한 프로세스만 종료한다.
포트 또는 PID만으로 성공을 판단하지 말고 API/브라우저 동작을 확인한다.
이 스크립트는 사용자 PC의 Ollama를 Cloud에서 실행하지 않는다.

## 저장·보안·배포 제한

- 현재 개발 검증은 H2 REST + 메모리 소켓이다. 소켓/MCP 재시작 시 Live 문서가 유실될 수 있다.
- 운영은 소켓의 MySQL/Redis와 동일한 스키마를 준비해야 한다. Live 문서 저장 키는 `live:BOARD_ID`이며
  일반 편집기/기존 import와 분리된다. 기존 문서는 자동 이동되지 않는다.
- MCP는 최대 64개 보드 worker와 256개 임시 actor 표시를 유지하며 한 replica만 지원한다.
  actor 표시는 마지막 편집 약 25초 후 제거된다. 장기 worker TTL/분산 큐는 후속이다.
- sent 응답은 네트워크로 전송했음을 뜻하며 DB 저장 완료가 아니다. timeout 후 add를 자동 반복하지 않는다.
- 소켓은 upgrade와 매 수신 프레임에 API 권한을 조회한다. 유휴 연결도 5초 간격(조회 timeout 최대 3초)으로
  재검증한다. viewer는 SyncStep1/awareness 조회만 허용하며 쓰기·SyncStep2·awareness 전송은 거절한다.
- 기존 REST의 링크 자동 editor 등록을 제거했다. 이제 기존 링크도 명시적 초대가 필요하다.
  공개 guest 소켓은 legacy 경로에 남아 있으나 `live:` namespace 접근은 차단한다.
- 토큰은 WebSocket query에 포함되므로 ingress 로그는 query를 기록하지 않도록 운영 설정이 필요하다.
- 배포 저장소 `ghghtygh/k8s-manifests`의 MCP Recreate/단일 replica 및 소켓 API origin 설정 초안을 준비했다.
  이미지 빌드와 소스 배포를 먼저 완료해야 하며 설정만 적용해서는 기능이 활성화되지 않는다.
  실제 운영 배포·롤아웃·MySQL 복원 테스트는 수행하지 않았다. 현재는 사용자 허용에 따른 로컬 기동이다.

## 검증 구분

자동 테스트: 권한/멤버 제거/REST viewer import 거절, 소켓 읽기 전용 프레임/legacy 격리,
CRDT 병합, 모의 Ollama의 도구 호출·보드 범위 고정.
브라우저 통합: 합성 MCP 클라이언트 3개 → viewer 캔버스/에이전트 표시.
실제 Ollama 추론·운영 TLS 도메인·MySQL 재시작 복원은 별도 검증이며 위 테스트로 대체하지 않는다.
