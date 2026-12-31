const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const dir = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(dir,'index.html'),'utf8');
const css = fs.readFileSync(path.join(dir,'public-home.css'),'utf8');
const js = fs.readFileSync(path.join(dir,'public-home.js'),'utf8');
test('responsive guest navigation retains real routes and is hidden by default',()=>{
  assert.match(html, /id="npMobileNav"/);
  for(const section of ['publicLanding','publicTournaments','publicResults']){
    assert.ok(html.includes('href="#'+section+'" data-np-section="'+section+'"'));
    assert.ok(html.includes('id="'+section+'"'));
  }
  assert.match(html, /href="\/\?page=profile"><span aria-hidden="true">◎<\/span>Profile/);
  assert.match(css, /#publicLanding \.np-mobile-shortcuts,#publicLanding \.np-mobile-nav,#publicLanding \.np-mobile-crest\{display:none\}/);
  assert.match(css, /@media\(max-width:650px\)\{[\s\S]*?#publicLanding \.np-mobile-nav\{display:grid/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(html, /rel="canonical" href="https:\/\/www\.masoomakhan\.site\//);
});
test('mobile active destination tracks navigation hash independently of login',()=>{
  const links=['publicLanding','publicTournaments','publicResults'].map(section=>({
    dataset:{npSection:section},attrs:{},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]}
  }));
  const events={};
  const context=vm.createContext({
    document:{getElementById:id=>id==='npMobileNav'?{querySelectorAll:()=>links}:null},
    window:{addEventListener:(name,fn)=>events[name]=fn},
    location:{hash:''}
  });
  // Execute only the standalone mobile enhancement.
  const start=js.indexOf('// Public mobile navigation is independent');
  assert.ok(start>=0);
  vm.runInContext(js.slice(start),context);
  const current=()=>links.filter(l=>l.attrs['aria-current']==='location').map(l=>l.dataset.npSection);
  assert.deepEqual(current(),['publicLanding']);
  for(const section of ['publicTournaments','publicResults','publicHow','publicLanding']){
    context.location.hash='#'+section;events.hashchange();
    assert.deepEqual(current(),[section==='publicHow'?'publicLanding':section]);
  }
});
