'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
const {defaults} = require('../utils/landingContent');
const router = require('../routes/SearchDiscovery');
const origin = 'https://vistavillaapartments.org';
function request(path, hostname='vistavillaapartments.org') {
  return new Promise((resolve,reject)=>{
    const headers = {};
    const res = {locals:{},set(key,value){headers[key]=value;},type(){return this;},
      send(body){resolve({headers,body});}};
    router.handle({method:'GET',url:path,path,hostname},res,err=>err?reject(err):resolve({headers}));
  });
}
test('sitemap lists the public canonical pages and robots advertises it',async()=>{
  const sitemap=(await request('/sitemap.xml')).body;
  assert.ok((await request('/robots.txt')).body.includes('Sitemap: '+origin+'/sitemap.xml'));
  const pages={'/':'index','/rooms':'rooms','/gallery':'page-gallery','/page-contact':'page-contact'};
  assert.equal((sitemap.match(/<loc>/g)||[]).length,4);
  for(const [path,view] of Object.entries(pages)){
    assert.ok(sitemap.includes('<loc>'+origin+path+'</loc>'));
    const html=await ejs.renderFile('views/'+view+'.ejs',{activeMarquees:null,content:defaults,
      landingDefaults:defaults,pkgs:[],categories:[],images:[]});
    assert.ok(html.includes('rel="canonical" href="'+origin+path+'"'));
    assert.match(html,/<title>[^<]*Lagos/);
    assert.match(html,/<meta name="description" content="[^"]+Lagos/);
    assert.equal((await request(path)).headers['X-Robots-Tag'],undefined);
  }
});
test('property details are valid JSON and cannot close the script tag',async()=>{
  const content={...defaults,address:'66 Campbell Street, </script><script>bad</script>'};
  const html=await ejs.renderFile('views/index.ejs',{content,landingDefaults:defaults,pkgs:[],activeMarquees:null});
  const data=JSON.parse(html.match(/application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.url,origin+'/');
  assert.equal(data.address.streetAddress,'66 Campbell Street');
  assert.equal(data.telephone,defaults.phone);
});
test('staff, payment and staging pages are excluded from indexing',async()=>{
  for(const path of ['/portal','/portal/check-in','/payments/result','/result']){
    assert.equal((await request(path)).headers['X-Robots-Tag'],'noindex');
  }
  assert.equal((await request('/','test.vistavillaapartments.org')).headers['X-Robots-Tag'],'noindex');
});
