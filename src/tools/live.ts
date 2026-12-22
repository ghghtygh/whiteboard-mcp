import * as Y from 'yjs'
import { Awareness, encodeAwarenessUpdate } from 'y-protocols/awareness'
import * as encoding from 'lib0/encoding'
import { z } from 'zod'
import WebSocket from 'ws'
import { WebsocketProvider } from 'y-websocket'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { createBoardDoc } from '../board/doc.js'
import type { GraphSnapshot } from '../board/graphCodec.js'
import { applyGraphPatch } from '../board/graphPatch.js'
import { executeOperations, operationSchema } from './applyOperations.js'
import { WHITEBOARD_API_ORIGIN, WHITEBOARD_WEB_ORIGIN } from '../config.js'
import { jsonResult, withErrorHandling } from './util.js'

// MVP: one in-process queue per board, one MCP replica. No durable ACK/ledger yet.
const queues = new Map<string, Promise<unknown>>()
async function serial<T>(board: string, work: () => Promise<T>): Promise<T> {
 const prior = queues.get(board) ?? Promise.resolve()
 const next = prior.catch(() => {}).then(work)
 queues.set(board,next)
 try { return await next } finally { if (queues.get(board)===next) queues.delete(board) }
}
type Worker = { doc: ReturnType<typeof createBoardDoc>; provider: WebsocketProvider; credential: {token:string} }
const workers = new Map<string,Worker>()
const actors=new Map<string,{awareness:Awareness;doc:Y.Doc;timer:ReturnType<typeof setTimeout>}>()
function announce(board:string,name:string,provider:WebsocketProvider){
 const key=board+'\0'+name
 const existing=actors.get(key)
 if(existing)clearTimeout(existing.timer)
 if(!existing && actors.size>=256)throw Error('Live actor capacity reached')
 const doc=existing?.doc??new Y.Doc()
 const awareness=existing?.awareness??new Awareness(doc)
 awareness.setLocalState({user:{name,color:'#0891b2'},cursor:null,selection:[]})
 const send=()=>{const message=encoding.createEncoder();encoding.writeVarUint(message,1);encoding.writeVarUint8Array(message,encodeAwarenessUpdate(awareness,[doc.clientID]));provider.ws?.send(encoding.toUint8Array(message))}
 send()
 const timer=setTimeout(()=>{awareness.setLocalState(null);send();awareness.destroy();doc.destroy();actors.delete(key)},25000)
 timer.unref()
 actors.set(key,{awareness,doc,timer})
}
export function registerLiveTools(server: McpServer, token: string) {
 const boardSchema = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/)
 server.registerTool('live_get_board', {
  description:'Read a protected LIVE board. Uses transport Bearer authentication; never pass credentials as tool arguments.',
  inputSchema:{boardId:boardSchema},
 },withErrorHandling(async ({boardId}) => serial(boardId,() => withBoard(boardId,token,async doc => jsonResult({graph:doc.ydoc.toJSON(),url:`${WHITEBOARD_WEB_ORIGIN}/boards/${boardId}/watch`})))))
 server.registerTool('live_apply_operations', {
  description:'Edit a protected LIVE board visible at the fixed watch URL. Single-replica MVP; success means sent, NOT durably stored. Timeout outcome is unknown: inspect board before retrying additions. Actor label is self-reported display metadata.',
  inputSchema:{boardId:boardSchema,agentName:z.string().min(1).max(80),operations:z.array(operationSchema).min(1).max(100)},
 },withErrorHandling(async ({boardId,agentName,operations}) => serial(boardId,() => withBoard(boardId,token,async (doc,provider,role) => {
  if(role==='viewer') throw Error('Read-only membership')
  const read = (): GraphSnapshot => ({nodes:Object.values(doc.nodes.toJSON()),edges:Object.values(doc.edges.toJSON()),groups:Object.values(doc.groups.toJSON())}) as GraphSnapshot
  const before=read(), after=structuredClone(before)
  const result=await executeOperations(after,operations)
  announce(boardId,agentName,provider)
  applyGraphPatch(doc,before,after,agentName)
  // Yield for queued socket sends. This deliberately makes no persistence claim.
  await new Promise(resolve=>setTimeout(resolve,150))
  return jsonResult({...result,status:'sent',url:`${WHITEBOARD_WEB_ORIGIN}/boards/${boardId}/watch`})
 }))))
}
async function withBoard<T>(board:string,token:string,work:(doc:ReturnType<typeof createBoardDoc>,provider:WebsocketProvider,role:string)=>Promise<T>):Promise<T>{
 if(!token)throw Error('Live tools require Authorization: Bearer <whiteboard access token or PAT>')
 const response=await fetch(`${WHITEBOARD_API_ORIGIN}/api/v1/boards/${board}/live-access`,{headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(5000)})
 if(!response.ok)throw Error('Live board access denied')
 const {data}=await response.json() as {data:{role:string}}
 // Viewers use the dedicated web reader; a y-websocket editor would send SyncStep2.
 if(data.role==='viewer')throw Error('Live MCP requires editor membership; use the watch page for viewing')
 let worker=workers.get(board)
 if(worker){
  worker.credential.token=token
  if(!worker.provider.synced || !worker.provider.wsconnected)throw Error('Live board reconnecting; retry read later')
  return work(worker.doc,worker.provider,data.role)
 }
 if(workers.size>=64)throw Error('Live board capacity reached')
 const doc=createBoardDoc()
 const base=process.env.WHITEBOARD_LIVE_WS_ORIGIN
 if(!base) {doc.ydoc.destroy();throw Error('WHITEBOARD_LIVE_WS_ORIGIN is required (ws[s]://host/ws/live/boards)')}
 const credential={token}
 const provider=new WebsocketProvider(base,board,doc.ydoc,{WebSocketPolyfill:WebSocket as never,params:{get token(){return credential.token}},connect:false,disableBc:true})
 try{
  await new Promise<void>((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Live sync timeout; outcome unknown')),8000)
   provider.on('sync',(synced:boolean)=>{if(synced){clearTimeout(timer);resolve()}})
   provider.connect()
  })
  workers.set(board,{doc,provider,credential})
 }catch(error){provider.destroy();doc.ydoc.destroy();throw error}
 return work(doc,provider,data.role)
}
