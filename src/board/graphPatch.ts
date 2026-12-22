import * as Y from 'yjs'
import type { BoardDoc } from './doc.js'
import type { GraphSnapshot } from './graphCodec.js'

/**
 * 검증된 batch의 before/after 차이만 기존 문서에 적용한다.
 * Live 연결/인가/직렬 큐는 호출자가 담당한다. 전체 snapshot 교체가 아니다.
 * 변경하지 않은 필드는 다른 peer의 최신 값을 유지한다.
 * 삭제와 동시 수정의 의미적 충돌은 이 함수가 해결하지 않는다.
 */
export function applyGraphPatch(
  doc: BoardDoc,
  before: GraphSnapshot,
  after: GraphSnapshot,
  origin: unknown,
): void {
  doc.ydoc.transact(() => {
    patch(doc.nodes, before.nodes, after.nodes)
    patch(doc.edges, before.edges, after.edges)
    patch(doc.groups, before.groups, after.groups)
  }, origin)
}

function patch<T extends { id: string }>(target: Y.Map<Y.Map<unknown>>, before: T[], after: T[]) {
  const previous = new Map(before.map(item => [item.id, item]))
  const next = new Map(after.map(item => [item.id, item]))
  for (const id of previous.keys()) {
    if (!next.has(id)) target.delete(id)
  }
  for (const item of after) {
    const old = previous.get(item.id)
    // 이미 삭제된 객체를 오래된 수정으로 되살리지 않는다.
    let fields = target.get(item.id)
    if (!fields && old) continue
    if (!fields) {
      fields = new Y.Map<unknown>()
      target.set(item.id, fields)
    }
    for (const [key, value] of Object.entries(item)) {
      if (!old || !Object.is((old as Record<string, unknown>)[key], value)) fields.set(key, value)
    }
  }
}
