> 진행 업데이트: Live 멤버 권한 API·보호 소켓·읽기 전용 관찰 UI·Live MCP와 로컬 Ollama 어댑터를 구현했습니다. 합성 3-agent 브라우저 통합은 통과했고, 실제 Ollama 추론 및 운영 배포는 미검증입니다. 단일 MCP/메모리 개발 기동으로 검증했으며 세션·작업 원장·영속 ACK는 RFC의 후속 범위입니다. 실행 지침은 whiteboard-mcp/docs/live-agents-usage.md를 참고하세요.

# 다중 에이전트 실시간 보드 — RFC v1

상태: 설계 제안. 이슈 등록 및 준비 코드 범위이며 서비스에 배포된 기능이 아니다.

## 목표와 현재 코드의 차이
로컬(Ollama 등)·클라우드 모델이 같은 boardId를 편집하고, 사용자는 고정된 웹 URL에서 변경과 참여자 활동을 관찰한다. 모델 실행기는 사용자 장비/오케스트레이터에 있고 MCP는 모델 제공자에 독립적인 편집 인터페이스다. 브라우저에 모델 API 키를 전달하지 않는다.
현재 MCP create_graph/apply_operations는 전체 그래프 토큰을 주고받는 stateless 모드다. /view/:token은 시점 스냅샷이므로 실시간 관찰 URL로 사용할 수 없다. save_as_board는 새 보드 생성 후 전체 import하는 단방향 복사이며 공동 편집에 반복 사용하면 안 된다. 웹은 Yjs 중첩 Map과 awareness, 소켓은 y-websocket 릴레이를 이미 사용한다.

## 데이터 흐름
모델 실행기 여러 개 → 인증된 live MCP 도구 → 보드별 단일 writer/큐(Y.Doc) → 권한 검사된 소켓 → MySQL 증분 저장 + Redis 팬아웃 → 웹 관찰 화면.
REST 서버는 보드 멤버십, live 세션, 에이전트 자격 및 작업 원장을 관리한다. MCP의 기존 stateless 도구는 유지하고 live_* 도구를 별도로 등록한다. 요청마다 McpServer가 재생성되므로 연결/큐는 요청 핸들러 밖의 수명 관리 객체에 둔다. 초기 배포는 MCP 단일 인스턴스만 허용하고 다중 인스턴스는 boardId 라우팅/lease fencing 구현 후 허용한다.

## 제안 계약 (아직 미구현)
- POST /api/v1/boards/{id}/live-sessions: 소유자/편집자만 생성. sessionId, 관찰 URL, 만료시각 반환.
- POST /api/v1/live-sessions/{id}/agents: 서버가 agentId와 단기 board/session/role 제한 자격을 발급. 모델명/표시명은 UI 메타데이터이며 신뢰 근거가 아니다.
- MCP live_get_board(sessionId): 현재 그래프, revision, 허용 기능 반환.
- MCP live_apply_operations(sessionId, requestId, expectedRevision?, operations): 기존 batch 스키마 재사용, 서버가 인증 주체에서 agentId 결정. accepted/applied/persisted 상태와 revision, 결과 IDs 반환.
- MCP live_set_presence(sessionId, status, cursor?, selection?): 작업 중/대기/실패 및 대상 표시. 종료/유휴 타임아웃 시 제거.
- GET /api/v1/live-sessions/{id}/operations?after=...: 인가된 관찰자의 순서 있는 작업 내역. SSE는 후속 확장; 최초에는 커서 기반 조회. 원문 프롬프트·추론 내용·비밀은 저장하지 않는다.
자격은 MCP transport 인증 헤더/로컬 어댑터에서 전달하고 LLM 도구 인자로 PAT를 반복 노출하지 않는다. 클라우드 커넥터는 원격 HTTPS MCP와 지원 인증 방식으로 연결하고 로컬 실행기는 같은 계약을 쓰는 어댑터를 사용한다. 제공자별 연결 검증은 별도이며 단순 시뮬레이터 결과를 실제 모델 검증으로 부르지 않는다.

## 동시성·재시도·저장
큐에서 전체 batch 유효성을 먼저 검사한 후 한 번의 Yjs transaction으로 적용한다. 전체 snapshot import로 바꾸지 말고 기존 중첩 Y.Map의 변경 필드만 set/delete한다. 삭제한 노드와 연결된 엣지는 동일 transaction에서 정리한다. 동일 엔티티 편집은 보드 큐 순서로 처리하며 expectedRevision 불일치는 명시적 conflict로 반환한다. 웹의 동시 쓰기는 초기 관찰 모드에서 금지한다; 인간 공동 편집은 후속 단계에서 의미적 삭제/엣지 정합성 규칙과 충돌 테스트 후 개방한다.
requestId는 sessionId+agentId 범위로 영속적으로 유일하게 보관한다. 서버 원장의 pending→applied→persisted 상태와 operationId를 기록한다. 재시도는 같은 결과를 반환하고 파라미터가 다른 requestId 재사용은 409. crash 후 pending 재실행은 결정적 entity IDs 및 보관한 동일 Yjs update를 재전송한다. 새 Y.Doc에서 같은 명령을 재생성하지 않는다. 소켓의 현재 relay-first 동작에는 내구성 ACK가 없으므로 persisted 성공을 주장하려면 operationId 기반 저장 ACK가 필요하다. ACK 전 timeout은 outcome_unknown이며 같은 ID로 조회/재시도한다. lease/fencing과 outbox/원장 저장 경계의 통합 설계가 완료되기 전 exactly-once를 보장하지 않는다.
보드 캐시에는 최대 연결/메모리 제한, idle TTL, graceful shutdown flush와 로그 마스킹이 필요하다.

## 관찰과 권한
고정 URL /boards/{boardId}/watch를 제안한다. 서버가 view 권한을 확인하고 웹은 read-only 캔버스, 에이전트 목록(이름·모델·색상·상태), 선택/커서, 최근 작업과 연결 상태를 표시한다. 자동 따라가기/화면 맞춤은 선택 사항이다. i18n en/ko와 키보드·스크린리더 지원 필수. awareness는 사라지는 표시용 데이터이며 감사 원장이 아니다.
현재 소켓은 누락/잘못된 토큰도 guest로 접속시키고 boardId 멤버십을 확인하지 않는다. 따라서 watch의 UI만 read-only로 만들어서는 권한이 생기지 않는다. live용 별도 보호 경로에서 upgrade 전에 boardId·sessionId·만료·role을 확인하고 viewer의 SyncUpdate/SyncStep2 쓰기를 거절한다. 초기 동기화 읽기는 허용한다. awareness 크기/빈도와 신원 위조도 제한한다. 기존 공개 공유 동작과 보호 live 경로는 명확히 분리한다.
외부 접근은 배포 웹 HTTPS/WSS 도메인·리버스 프록시·인증이 필요하며 localhost URL이나 실행 중 프로세스를 외부 공개 완료로 간주하지 않는다.

## 순서와 완료 기준
1. server/socket 권한·세션·읽기 전용 프로토콜 및 ACK 계약.
2. MCP 보드 연결/읽기 → batch diff 적용/멱등성 → presence, 관찰 UI.
3. 단일 인스턴스 통합 검증 후 HTTPS 배포. 이후 multi-pod lease/fencing.
수용 테스트: 서로 다른 3개 agentId로 노드 추가/이동/연결하고 브라우저 2개가 새로고침 없이 동일 결과를 관찰; 정상 부하에서 commit→화면 p95 1초 목표(측정 조건 기록); 중복 requestId 노드 중복 없음; 잘못된 batch 부분 적용 없음; 재연결/재시작 복원; 삭제와 엣지 정합성; viewer 쓰기·다른 보드·만료 자격 거부; 2개 소켓 pod Redis 팬아웃; 로그에 자격/모델 키 없음. 로컬/클라우드 실제 모델 각 1개는 별도 통합 확인. 시뮬레이터와 실제 모델, 메모리 모드와 영속 모드 결과를 구분한다.

## 프로젝트별 작업
기존 stateless graph 도구와 분리된 live_get_board/live_apply_operations/live_set_presence를 제공한다. 보드별 Y.Doc 연결과 직렬 큐, diff 기반 transaction, 유효성 사전 검사, 멱등 requestId·재연결·idle TTL을 구현한다. 인증은 transport/adapter에서 주입한다. 로컬 모델 실행기와 원격 MCP 커넥터 연결 예제를 제공하고 실제 모델 테스트와 합성 테스트를 구분한다.

## 추적 이슈
- whiteboard-server: https://github.com/ghghtygh/whiteboard-server/issues/19
- whiteboard-socket: https://github.com/ghghtygh/whiteboard-socket/issues/7
- whiteboard-mcp: https://github.com/ghghtygh/whiteboard-mcp/issues/3
- whiteboard-web: https://github.com/ghghtygh/whiteboard-web/issues/44
- whiteboard-design: https://github.com/ghghtygh/whiteboard-design/issues/1

## 현재 진행 상태
프로젝트 간 추적 링크:

- whiteboard-server: https://github.com/ghghtygh/whiteboard-server/issues/19
- whiteboard-socket: https://github.com/ghghtygh/whiteboard-socket/issues/7
- whiteboard-mcp: https://github.com/ghghtygh/whiteboard-mcp/issues/3
- whiteboard-web: https://github.com/ghghtygh/whiteboard-web/issues/44
- whiteboard-design: https://github.com/ghghtygh/whiteboard-design/issues/1

공통 RFC v1을 각 저장소의 `docs/live-agents-rfc.md`에 작성했습니다(현재 작업공간, 미배포). 전체 서비스 구현은 server/socket 권한 및 저장 ACK 작업이 선행되어야 합니다.

준비 구현: `src/board/graphPatch.ts`에 변경 필드만 기존 중첩 Y.Map에 반영하는 어댑터를 추가했습니다. MCP 도구에 아직 연결하지 않았습니다. `npm run build && node --test tests/graphPatch.test.mjs` 통과(3개): 독립 peer의 이동/이름 변경 병합, 노드/엣지 batch 삭제 transaction, 삭제 후 오래된 수정의 복원 방지. 인가·재시도 원장·서버 통합 및 실제 모델 동시 편집은 미구현/미검증입니다.
