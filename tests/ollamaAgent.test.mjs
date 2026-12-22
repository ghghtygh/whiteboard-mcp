import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import {spawn} from 'node:child_process'
import express from 'express'
import {z} from 'zod'
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js'
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js'

test('로컬 Ollama 어댑터가 도구 호출을 전달하고 보드 범위를 고정한다',async()=>{
 let turns=0, calls=0
 const app=express();app.use(express.json())
 app.post('/mcp',async(req,res)=>{
  assert.equal(req.headers.authorization,'Bearer test-only-token')
  const server=new McpServer({name:'test',version:'1'})
  server.registerTool('live_get_board',{inputSchema:{boardId:z.string()}},async({boardId})=>{
   assert.equal(boardId,'allowed-board');calls++
   return {content:[{type:'text',text:'{"nodes":[]}'}]}
  })
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined})
  res.on('close',()=>{void transport.close();void server.close()})
  await server.connect(transport);await transport.handleRequest(req,res,req.body)
 })
 const mcp=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))})
 const ollama=http.createServer(async(req,res)=>{
  let body='';for await(const part of req)body+=part
  const payload=JSON.parse(body);assert.equal(payload.model,'test-model')
  turns++
  if(turns===2)assert(payload.messages.some(m=>m.role==='tool'))
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify({message:turns===1?{role:'assistant',content:'',tool_calls:[{function:{name:'live_get_board',arguments:{boardId:'model-chose-wrong-board'}}}]}:{role:'assistant',content:'done'}}))
 })
 await new Promise(resolve=>ollama.listen(0,'127.0.0.1',resolve))
 try{
  const child=spawn(process.execPath,['scripts/ollama-agent.mjs','test-model','allowed-board','agent','draw'],{cwd:new URL('..',import.meta.url),env:{...process.env,WHITEBOARD_ACCESS_TOKEN:'test-only-token',WHITEBOARD_MCP_URL:`http://127.0.0.1:${mcp.address().port}/mcp`,OLLAMA_URL:`http://127.0.0.1:${ollama.address().port}`},stdio:'pipe'})
  let stderr='';child.stderr.on('data',x=>stderr+=x)
  const code=await new Promise(resolve=>child.on('close',resolve))
  assert.equal(code,0,stderr);assert.equal(calls,1);assert.equal(turns,2)
 }finally{mcp.closeAllConnections();ollama.closeAllConnections();await Promise.all([new Promise(r=>mcp.close(r)),new Promise(r=>ollama.close(r))])}
})
