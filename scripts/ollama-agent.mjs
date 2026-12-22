// 로컬 PC에서 실행. Ollama는 localhost에 유지하고 MCP만 네트워크로 연결한다.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const [model,boardId,agentName,prompt]=process.argv.slice(2)
if(!model || !boardId || !agentName || !prompt || !process.env.WHITEBOARD_ACCESS_TOKEN || !process.env.WHITEBOARD_MCP_URL){
 console.error('Usage: WHITEBOARD_ACCESS_TOKEN=... WHITEBOARD_MCP_URL=https://host/mcp node scripts/ollama-agent.mjs MODEL BOARD_ID AGENT_NAME PROMPT');process.exit(1)
}
const client=new Client({name:'ollama-whiteboard-agent',version:'1.0.0'})
const transport=new StreamableHTTPClientTransport(new URL(process.env.WHITEBOARD_MCP_URL),{requestInit:{headers:{Authorization:`Bearer ${process.env.WHITEBOARD_ACCESS_TOKEN}`}}})
try {
 await client.connect(transport)
 const allowed=new Set(['live_get_board','live_apply_operations','list_catalog'])
 const tools=(await client.listTools()).tools.filter(t=>allowed.has(t.name)).map(t=>({type:'function',function:{name:t.name,description:t.description,parameters:t.inputSchema}}))
 const messages=[{role:'system',content:`You edit shared Whiteboard board ${boardId}. Your self-reported display name is ${agentName}. Always read the board and catalog before editing. Use live_apply_operations, never snapshot import. Include boardId ${boardId} and agentName ${agentName} in edit calls. Do not repeat add operations after an unknown timeout: read the board first. Work in small batches so viewers can observe changes. Do not ask for or print credentials.`},{role:'user',content:prompt}]
 for(let turn=0;turn<20;turn++){
  const response=await fetch(`${(process.env.OLLAMA_URL??'http://127.0.0.1:11434').replace(/\/$/,'')}/api/chat`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,messages,tools,stream:false}),signal:AbortSignal.timeout(180000)})
  if(!response.ok)throw Error(`Ollama HTTP ${response.status}`)
  const {message}=await response.json();if(!message || message.role!=='assistant')throw Error('Invalid Ollama response')
  messages.push(message)
  if(!message.tool_calls?.length){console.log(`${agentName}: complete`);break}
  for(const call of message.tool_calls){
   if(!allowed.has(call.function.name))throw Error('Unexpected tool')
   const args=typeof call.function.arguments==='string'?JSON.parse(call.function.arguments):call.function.arguments
   // Local enforcement: a model cannot redirect this runner to another board.
   if(call.function.name.startsWith('live_'))args.boardId=boardId
   if(call.function.name==='live_apply_operations')args.agentName=agentName
   const result=await client.callTool({name:call.function.name,arguments:args})
   messages.push({role:'tool',tool_name:call.function.name,content:JSON.stringify(result)})
   console.log(`${agentName}: ${call.function.name} ${result.isError?'failed':'returned'}`)
  }
  if(turn===19)throw Error('Tool turn limit reached')
 }
} catch(error){console.error(error instanceof Error?error.message:'Agent failed');process.exitCode=1}
finally{await client.close()}
