// Browser smoke test with a mock Supabase client; no network credentials or live writes.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try {
 for(const role of ['signed-out','player','admin']){
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('https://cdn.jsdelivr.net/**',r=>r.fulfill({contentType:'application/javascript',body:`
    const role=${JSON.stringify(role)};
    const q=()=>{const chain={then:resolve=>resolve({data:[],error:null})};for(const x of ['select','eq','order','range','insert','update','upsert','delete','single'])chain[x]=()=>chain;return chain};
    window.supabase={createClient:()=>({
      auth:{getSession:async()=>({data:{session:role==='signed-out'?null:{user:{email:'test@example.invalid'}}}}),onAuthStateChange:()=>{},signOut:async()=>({})},
      rpc:async(name)=>({data:name==='is_admin'?role==='admin':name==='cms_dashboard'?{players:12,tournaments:4,pending:2,approved:6,approved_fees:1200}:name==='cms_players_with_protection'?[{user_id:'test',email:'player@example.invalid',name:'Test Player',registrations:2,blocked:false,is_admin:false,has_approved:false}]:null,error:null}),
      from:q,storage:{from:()=>({list:async()=>({data:[],error:null})})}
    })};
  `}));
  await page.goto('file://'+path.resolve(__dirname,'../admin.html'));
  if(role==='admin'){
    await page.getByText('Estimated approved entry fees (PKR)').waitFor();
    assert(await page.locator('#panel').isVisible());
    for(const tab of ['players','pay','tour','win','media','set']){
      await page.locator('nav [data-tab="'+tab+'"]').click();
      assert(await page.locator('#'+tab).isVisible(),tab);
      await page.waitForTimeout(80);
    }
    await page.locator('nav [data-tab="players"]').click();
    await page.getByText('Test Player').waitFor();
    assert(await page.locator('#playerNext').isDisabled());
    assert(await page.getByRole('button',{name:'Delete Player'}).isEnabled());
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'mobile overflow');
  }else{
    await page.waitForFunction(()=>!document.querySelector('#msg').textContent.includes('Checking'));
    assert(!(await page.locator('#panel').isVisible()));
    if(role==='player')assert.match(await page.locator('#msg').innerText(),/Access denied/);
  }
  assert.deepEqual(errors,[]);
  await page.close();
 }
 console.log('PASS: signed-out, denied player, admin dashboard and all seven tabs, player directory and mobile layout');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
