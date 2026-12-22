import test from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { createBoardDoc } from '../dist/board/doc.js'
import { applyGraphPatch } from '../dist/board/graphPatch.js'

const empty = () => ({ nodes: [], edges: [], groups: [] })
const graph = () => ({ nodes: [{ id: 'a', type: 'server', label: 'initial', x: 0, y: 0, groupId: null, catalogVersion: 1 }], edges: [], groups: [] })

test('오프라인 두 에이전트의 서로 다른 필드 수정이 병합된다', () => {
  const a = createBoardDoc(), b = createBoardDoc(), initial = graph()
  applyGraphPatch(a, empty(), initial, 'seed')
  Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc))
  const nested = a.nodes.get('a')
  const moved = structuredClone(initial), renamed = structuredClone(initial)
  moved.nodes[0].x = 120
  renamed.nodes[0].label = 'agent B'
  applyGraphPatch(a, initial, moved, 'agent A')
  applyGraphPatch(b, initial, renamed, 'agent B')
  const au = Y.encodeStateAsUpdate(a.ydoc), bu = Y.encodeStateAsUpdate(b.ydoc)
  Y.applyUpdate(a.ydoc, bu); Y.applyUpdate(b.ydoc, au)
  assert.equal(a.nodes.get('a'), nested)
  assert.equal(a.nodes.get('a').get('x'), 120)
  assert.equal(a.nodes.get('a').get('label'), 'agent B')
  assert.deepEqual(a.nodes.toJSON(), b.nodes.toJSON())
  a.ydoc.destroy(); b.ydoc.destroy()
})

test('노드·연결 삭제를 한 transaction으로 관찰한다', () => {
  const d = createBoardDoc(), before = graph()
  before.nodes.push({ ...before.nodes[0], id: 'b' })
  before.edges.push({ id: 'edge', from: 'a', to: 'b', fromAnchor: null, toAnchor: null, label: null, style: 'solid', direction: 'forward' })
  applyGraphPatch(d, empty(), before, 'seed')
  let transactions = 0
  d.ydoc.on('afterTransaction', () => { transactions++ })
  applyGraphPatch(d, before, empty(), 'delete')
  assert.equal(transactions, 1)
  assert.equal(d.nodes.size, 0); assert.equal(d.edges.size, 0)
  d.ydoc.destroy()
})

test('오래된 편집으로 삭제된 노드를 복원하지 않는다', () => {
  const d = createBoardDoc(), before = graph(), after = graph()
  applyGraphPatch(d, empty(), before, 'seed')
  d.nodes.delete('a'); after.nodes[0].x = 20
  applyGraphPatch(d, before, after, 'stale')
  assert.equal(d.nodes.size, 0)
  d.ydoc.destroy()
})
