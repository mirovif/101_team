import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelegramHandler } from '../src/telegram.mjs';
const id='a'.repeat(32);
async function call(handler,method,body,code='publish-secret') {
  let status,payload;
  await handler({method,url:'/api/telegram',headers:{'content-type':'application/json','x-publish-key':code},body}, {
    setHeader(){},writeHead(value){status=value;},end(text){payload=JSON.parse(text);}
  });
  return {status,payload};
}
test('Telegram exposes only destination and blocks missing credentials without a network call',async()=>{
  const handler=createTelegramHandler({token:'',channelId:'',publishKey:'',fetchImpl:assert.fail});
  assert.equal((await call(handler,'GET')).payload.configured,false);
  assert.equal((await call(handler,'POST',{id,revision:0,day:1})).status,503);
});
test('Telegram publishes saved text once, escapes formatting and requires the private publishing code',async()=>{
  let campaign={revision:0,brief:{},posts:[{day:1,title:'Булочки <сладкие>',text:'Свежий пример 🥐 & условия'}]};
  let calls=0;
  const store={find:async()=>campaign,mutate:async(_,revision,update)=>{
    if(revision!==campaign.revision)throw Object.assign(new Error(),{code:'conflict'});
    campaign={...update(structuredClone(campaign)),revision:campaign.revision+1};
    return campaign;
  }};
  const handler=createTelegramHandler({store,token:'test-token',channelId:'@own_channel',publishKey:'publish-secret',fetchImpl:async(_,init)=>{
    calls++;
    const body=JSON.parse(init.body);
    assert.equal(body.chat_id,'@own_channel');
    assert.ok(body.text.includes('&lt;сладкие&gt;'));
    assert.ok(body.text.includes('🥐'));
    return Response.json({ok:true,result:{message_id:123,chat:{id:-100123,username:'own_channel'}}});
  }});
  assert.equal((await call(handler,'POST',{id,revision:0,day:1},'bad')).status,403);
  const result=await call(handler,'POST',{id,revision:0,day:1});
  assert.equal(result.status,200);
  assert.equal(campaign.telegramPublications[0].status,'sent');
  assert.equal((await call(handler,'POST',{id,revision:campaign.revision,day:1})).status,409);
  assert.equal(calls,1);
});
