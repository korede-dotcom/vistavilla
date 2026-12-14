'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const ejs = require('ejs');
let rows,role,options;
function stub(path,exports) {
  const filename=require.resolve(path);
  require.cache[filename]={filename,loaded:true,exports};
}
stub('../middleware/checkAuthCookie',(req,res,next)=>{
  req.user={_id:7,roleName:role,name:'Ada',email:'ada@example.org'};
  next();
});
stub('../models/ReceptionNote',{
  update:async (data,{where})=>{
    assert.equal(where.treated_at,null);
    const row=rows.find(n=>n.id===where.id && !n.treated_at);
    if(row) Object.assign(row,data);
    return [row?1:0];
  },
  create:async row=>rows.push(row),
  findAll:async query=>{ options=query; return rows; }
});
process.env.JWT_SECRET='notes-test';
const router=require('../routes/ReceptionNotes');
function request(body,query={},url="/") {
  return new Promise((resolve,reject)=>{
    const req={method:body?'POST':'GET',url,cookies:{jwtToken:'test'},body,query};
    const res={set(){},status(code){this.code=code;return this;},send(){resolve(this.code);},
      redirect(url){resolve(url);},render(file,data){resolve({file,data});}};
    router.handle(req,res,error=>reject(error||Error('Missing route')));
  });
}
test.beforeEach(()=>{rows=[];role='hotel receptionist';});
test('only hotel receptionists can read or add notes',async()=>{
  const {csrf}=(await request()).data;
  for(role of ['ceo','hotelmanager','bar manager','gym receptionist']){
    assert.equal(await request(),403);
    assert.equal(await request({csrf,date:'2026-12-14',body:'Private'}),403);
  }
  assert.equal(rows.length,0);
});
test('stores only date, signed-in author and plain text, ignoring financial inputs',async()=>{
  const {csrf}=(await request()).data;
  const date='2026-12-14',body='Borrowed ₦20,000 <script>alert(1)</script>';
  assert.equal(await request({csrf,date,body,amount:20000,caution_fee_amount:0,author_name:'Fake',balance:0}),
    '/portal/reception-notes?saved=1&date='+date);
  assert.deepEqual(rows,[{note_date:date,author_id:'7',author_name:'Ada',body}]);
  rows[0].createdAt=new Date('2026-12-14T23:10:00Z');
  const {file,data}=await request(null,{date,saved:'1'});
  assert.deepEqual(options.where,{note_date:date});
  const html=await ejs.renderFile(file,data);
  assert.match(html,/Borrowed ₦20,000 &lt;script&gt;/);
  assert.match(html,/00:10 Lagos time/);
  assert.match(html,/Note saved for 14 December 2026/);
});
test('rejects forged requests, impossible dates and empty or oversized text',async()=>{
  const {csrf}=(await request()).data;
  const good={csrf,date:'2026-12-14',body:'Returned'};
  assert.equal(await request({...good,csrf:'forged'}),403);
  for(const invalid of [{date:'2026-02-29'},{body:'  '},{body:'x'.repeat(2001)}])
    assert.equal(await request({...good,...invalid}),400);
  assert.equal(rows.length,0);
});
test('older notes remain accessible in date order',async()=>{
  rows=Array(26).fill({});
  const {data}=await request(null,{page:'2'});
  assert.equal(options.offset,25);
  assert.deepEqual(options.order,[['note_date','DESC'],['id','DESC']]);
  assert.equal(data.notes.length,25);
  assert.equal(data.more,true);
});
test('treatment is receptionist-only and preserves the original note and first treatment',async()=>{
  const date='2026-12-14';
  rows=[{id:4,note_date:date,body:'Borrowed ₦300',author_name:'Ann',createdAt:new Date()}];
  const initial=await request();
  assert.match(await ejs.renderFile(initial.file,initial.data),/Mark as treated/);
  const close=csrf=>request({csrf,date,page:'2',treated_by_name:'Fake',amount:300},{},'/4/treat');
  assert.equal(await close('bad'),403);
  role='ceo';
  assert.equal(await close(initial.data.csrf),403);
  role='hotel receptionist';
  assert.equal(await close(initial.data.csrf),'/portal/reception-notes?date=2026-12-14&page=2#note-4');
  assert.equal(rows[0].treated_by_name,'Ada');
  assert.equal(rows[0].treated_by_id,'7');
  assert.equal(rows[0].body,'Borrowed ₦300');
  assert.equal(rows[0].amount,undefined);
  const first=rows[0].treated_at;
  await close(initial.data.csrf);
  assert.equal(rows[0].treated_at,first);
  const {file,data}=await request();
  const html=await ejs.renderFile(file,data);
  assert.match(html,/Treated by Ada/);
  assert.doesNotMatch(html,/Mark as treated/);
});
