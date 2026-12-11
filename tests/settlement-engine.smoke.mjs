import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import pg from 'pg';
import {buildRuntimeGrantSql} from '../db/rr004-runtime-policy.mjs';
import {FINANCIAL_AUDIT_QUERIES} from '../db/sc007-audit-queries.mjs';
import {seedHistoricalCycleSettings} from './helpers/settlement-history.mjs';
import {fixtureDatabaseUrl} from '../db/rr004-local-runtime.mjs';

const base='postgresql://test:test@localhost:5432/group_expense';
const origin='http://localhost:3103';
test('SC028 real signed HTTP: per-group owner activation, 2-party approval, emergency pause/retry and residual CASH',
 {timeout:240000},async()=>{
  assert.equal(process.env.CI,'true');assert.equal(process.env.DATABASE_URL,base);
  const adminUrl=fixtureDatabaseUrl(process.env);
  const admin=new pg.Pool({connectionString:adminUrl,max:1});
  const database='group_expense_sc025http_'+randomUUID().replaceAll('-','');
  const ownerUrl=new URL(adminUrl);ownerUrl.pathname='/'+database;
  const owner=new pg.Pool({connectionString:ownerUrl.toString(),max:2});
  const role='sc025_http_'+randomUUID().replaceAll('-','');
  const groupId=randomUUID(),secret='sc025-http-'+randomUUID();let server,created=false;
  const req=async(method,path,body,actor)=>{
    const headers={origin,'content-type':'application/json',...(actor?.cookie?{cookie:actor.cookie}:{})};
    const response=await fetch(new URL(path,origin),{method,headers,redirect:'manual',
      ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)});
    const text=await response.text();let json;try{json=JSON.parse(text)}catch{}
    return {status:response.status,body:json,text,headers:response.headers,cookie:response.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')};
  };
  const date=days=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
  try{
    await admin.query('CREATE DATABASE "'+database+'"');
    const migrate=spawnSync(process.execPath,['db/migrate.mjs'],{env:{...process.env,
      DATABASE_URL:ownerUrl.toString(),DATABASE_URL_DIRECT:''},encoding:'utf8',timeout:30000});
    assert.equal(migrate.status,0,migrate.stderr);
    assert.equal((await owner.query('SELECT enabled FROM settlement_cycle_engine_control')).rows[0].enabled,false);
    await owner.query(`CREATE ROLE "${role}" LOGIN PASSWORD 'local-only' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`);created=true;
    await owner.query(buildRuntimeGrantSql(role).replaceAll('DATABASE group_expense','DATABASE "'+database+'"'));
    const env={...process.env,DATABASE_URL:`postgresql://${role}:local-only@localhost:5432/${database}`,
      DATABASE_URL_DIRECT:'',BETTER_AUTH_URL:origin,BETTER_AUTH_SECRET:'sc025-local-http-only-secret-1234567890123456789',
      OPS_READ_SECRET:secret,CRON_SECRET:'sc025-unused-local-cron-secret'};
    for(const key of ['SC005_TEST_ONLY','BN004_TEST_ONLY','BN006_TEST_ONLY','SC009_TEST_ONLY','RR004_FIXTURE_DATABASE_URL'])delete env[key];
    server=spawn(process.execPath,['node_modules/next/dist/bin/next','start','-p','3103'],{env,stdio:'ignore'});
    let ready=false;
    for(let i=0;i<100;i++){
      if(server.exitCode!==null)throw Error('SC025 app server exited: '+server.exitCode);
      try{if((await req('GET','/api/auth/ok')).status===200){ready=true;break}}catch{}
      await new Promise(r=>setTimeout(r,100));
    }
    assert.equal(ready,true);
    const runtime=await fetch(origin+'/api/internal/settlement-ops/runtime',{headers:{authorization:'Bearer '+secret}});
    assert.equal(runtime.status,200);const attestation=await runtime.json();
    assert.equal(attestation.roleFingerprint,createHash('sha256').update(role).digest('hex'));
    assert.equal(attestation.financialEngineReady,false);
    const actors=[];
    for(let i=0;i<4;i++){
      const payload={name:'SC025 synthetic '+i,email:'sc025-'+randomUUID()+'@example.test',password:'local-only-password-12345'};
      let signup;
      // Respect the real Better Auth signup limit for four test actors from
      // one loopback IP. Never disable rate limiting or spoof client identity.
      for(let attempt=0;attempt<6;attempt++){
        signup=await req('POST','/api/auth/sign-up/email',payload);
        if(signup.status!==429||attempt===5)break;
        const cooldown=signup.headers.get('x-retry-after')??signup.headers.get('retry-after')??'10';
        const seconds=Number(cooldown);
        await sleep(Number.isFinite(seconds)&&seconds>=0
          ?Math.min(31000,Math.max(11000,Math.ceil(seconds*1000)+1000)):11000);
      }
      assert.equal(signup.status,200,signup.text);
      assert.ok(signup.cookie.includes('session_token'));
      actors.push({id:signup.body.user.id,cookie:signup.cookie});
    }
    const [a,b,third,fourth]=actors;
    await owner.query('INSERT INTO groups(id,owner_id,name) VALUES($1,$2,$3)',[groupId,a.id,'SC025 signed financial rollout']);
    for(const [actor,index]of actors.map((a,i)=>[a,i]))await owner.query(
      'INSERT INTO group_members(group_id,user_id,role) VALUES($1,$2,$3)',[groupId,actor.id,index===0?'owner':index===2?'admin':'member']);
    const root='/api/groups/'+groupId,settings=root+'/settlement-cycle/settings',cycles=root+'/settlement-cycle/cycles';
    await seedHistoricalCycleSettings(owner,groupId,a.id,date(-7)+'T00:00:00Z');
    const configured=await req('PATCH',settings,{expectedVersion:1,requestedEnabled:true,requestedBilateralNetting:true},a);
    assert.equal(configured.status,200,configured.text);assert.equal(configured.body.effectiveEnabled,false);
    await owner.query('INSERT INTO group_settlement_schedule_heads(group_id,updated_by) VALUES($1,$2)',[groupId,a.id]);
    await owner.query(`INSERT INTO group_settlement_schedule_revisions
      (id,group_id,version,frequency,time_zone,anchor_date,effective_at,created_by)
      VALUES($1,$2,1,'manual','UTC',$3,$4,$5)`,[randomUUID(),groupId,date(-6),date(-6)+'T00:00:00Z',a.id]);
    const made=await req('POST',cycles,{expectedScheduleVersion:1,requestKey:randomUUID(),startDate:date(-3),endDate:date(-1)},a);
    assert.equal(made.status,201,made.text);const cycleId=made.body.cycle.id;
    const cycleListPath=root.replace('/api','')+'/cycles';
    const cycleDetailPath=cycleListPath+'/'+cycleId;
    async function assertCycleVisibility(actor,visible,tab='active'){
      const list=await req('GET',cycleListPath+'?tab='+tab,undefined,actor);
      assert.equal(list.status,200,list.text);
      assert.equal(list.text.includes('href="'+cycleDetailPath+'"'),visible,'cycle tab visibility: '+tab);
    }
    async function assertDraftHidden(actor){
      const data=await req('GET',cycles,undefined,actor);
      assert.equal(data.status,200,data.text);
      assert.ok(!data.body.cycles.some(c=>c.id===cycleId),'draft hidden from member API');
      await assertCycleVisibility(actor,false);
      const direct=await req('GET',cycleDetailPath,undefined,actor);
      assert.ok(direct.status===404||(direct.status===200&&!direct.text.includes('Kiểm tra số liệu')&&!direct.text.includes('Kỳ đang mở.')),'draft must not render for member');
    }
    await assertCycleVisibility(a,true);
    await assertDraftHidden(b);
    await assertDraftHidden(third); // Group admin without a settlement-manager grant.
    assert.equal((await req('POST',cycles+'/'+cycleId+'/review',{expectedVersion:1},a)).status,200);
    await assertCycleVisibility(a,true);
    await assertDraftHidden(b);
    for(const [payer,participant,amount]of [[a,b,'130000'],[b,a,'100000'],[a,third,'7000'],[third,a,'3000'],[b,third,'5000'],[third,b,'5000'],[a,fourth,'6000']]){
      const bill=await req('POST',root+'/expenses',{title:'SC025 original bill',occurredOn:date(-2),payerId:payer.id,
        items:[{name:'Original source',quantity:1,unitPriceMinor:amount,participants:[participant.id]}]},payer);
      assert.equal(bill.status,201,bill.text);
    }
    const source=(await owner.query('SELECT to_jsonb(o)::text AS row FROM obligations o WHERE group_id=$1 ORDER BY id',[groupId])).rows;
    const snapshotUrl=cycles+'/'+cycleId+'/snapshot';
    const snap=await req('GET',snapshotUrl,undefined,a);assert.equal(snap.status,200,snap.text);
    const review=snap.body.snapshot,details=review.reviewDetails;
    assert.equal(details.expenses.length,review.expenseCount);
    assert.equal(details.expenses.reduce((n,e)=>n+e.obligationCount,0),review.obligationCount);
    assert.equal(details.expenses.reduce((n,e)=>n+BigInt(e.outstandingMinor),0n).toString(),review.outstandingMinor);
    assert.equal(details.pairs.reduce((n,p)=>n+BigInt(p.lowOwesHigh)+BigInt(p.highOwesLow),0n).toString(),review.outstandingMinor);
    assert.equal(details.pairs.reduce((n,p)=>n+BigInt(p.pendingMinor),0n).toString(),review.pendingCashMinor);
    assert.match(review.fingerprint,/^[0-9a-f]{64}$/);
    const memberReview=await req('GET',snapshotUrl,undefined,b);
    assert.equal(memberReview.status,403,memberReview.text);
    const locked=await req('POST',snapshotUrl,{expectedVersion:2,expectedFingerprint:snap.body.snapshot.fingerprint,requestKey:randomUUID()},a);
    assert.equal(locked.status,200,locked.text);
    await assertCycleVisibility(b,true);
    await assertCycleVisibility(b,false,'completed');
    assert.ok((await req('GET',cycles,undefined,b)).body.cycles.some(c=>c.id===cycleId&&c.state==='locked'));
    const completionRows=()=>owner.query(
      'SELECT cycle_id,origin,triggered_by FROM group_settlement_cycle_completions WHERE group_id=$1 AND cycle_id=$2',
      [groupId,cycleId]);
    assert.equal((await completionRows()).rows.length,0,
      'cycle must remain open to settlement while debts are outstanding');
    const proposals=cycles+'/'+cycleId+'/bilateral-proposals';
    const preview=await req('GET',proposals+'?partyAId='+encodeURIComponent(a.id)+'&partyBId='+encodeURIComponent(b.id),undefined,a);
    assert.equal(preview.status,200,preview.text);
    const proposed=await req('POST',proposals,{partyAId:a.id,partyBId:b.id,expectedVersion:0,
      expectedFingerprint:preview.body.fingerprint,requestKey:randomUUID()},a);
    assert.equal(proposed.status,201,proposed.text);let proposal=proposed.body.proposal;
    let decisionUrl=proposals+'/'+proposal.id+'/decisions',applyUrl=proposals+'/'+proposal.id+'/applications';
    const decision=()=>({action:'approve',expectedVersion:proposal.version,expectedFingerprint:proposal.sourceFingerprint,requestKey:randomUUID()});
    let apply={expectedVersion:proposal.version,expectedFingerprint:proposal.sourceFingerprint,requestKey:randomUUID()};
    assert.equal((await req('POST',applyUrl,apply,a)).status,409,'default OFF blocks real writes');
    const activation=root+'/settlement-cycle/owner-activation';
    assert.equal((await req('GET',activation,undefined,b)).status,403,
      'members cannot view owner-only financial activation');
    assert.equal((await req('PATCH',activation,{
      enabled:true,expectedEnabled:false,expectedSettingsVersion:2},third)).status,403,
      'group admin cannot enable group financial writes');
    const ownerState=await req('GET',activation,undefined,a);
    assert.equal(ownerState.status,200,ownerState.text);
    assert.equal(ownerState.body.enabled,false);
    assert.equal(ownerState.body.emergencyPaused,false);
    assert.equal(ownerState.body.settingsVersion,2);
    const activated=await req('PATCH',activation,{
      enabled:true,expectedEnabled:false,expectedSettingsVersion:2},a);
    assert.equal(activated.status,200,activated.text);
    assert.equal(activated.body.enabled,true);
    assert.equal((await req('GET',settings,undefined,a)).body.effectiveEnabled,true,
      'owner activation alone grants financial writes without global/cohort rollout');
    assert.equal((await owner.query('SELECT enabled FROM settlement_cycle_engine_control WHERE id=1')).rows[0].enabled,false,
      'legacy global enabled remains OFF');
    const grant=await req('POST',root+'/settlement-cycle/managers',
      {memberId:b.id,action:'grant'},a);
    assert.equal(grant.status,200,grant.text);
    assert.equal((await req('PATCH',activation,{
      enabled:false,expectedEnabled:true,expectedSettingsVersion:3},b)).status,403,
      'delegated manager cannot disable owner financial engine');
    assert.equal((await req('PATCH',settings,{
      expectedVersion:3,requestedEnabled:false,requestedBilateralNetting:false},b)).status,403,
      'delegated manager cannot indirectly disable an owner-enabled financial engine');
    const outside=randomUUID();
    await owner.query('INSERT INTO groups(id,owner_id,name) VALUES($1,$2,$3)',[outside,a.id,'SC025 outside cohort']);
    await owner.query("INSERT INTO group_members(group_id,user_id,role) VALUES($1,$2,'owner')",[outside,a.id]);
    const outsideSetting=await req('PATCH','/api/groups/'+outside+'/settlement-cycle/settings',{
      expectedVersion:0,requestedEnabled:true,requestedBilateralNetting:true},a);
    assert.equal(outsideSetting.status,200,outsideSetting.text);
    assert.equal(outsideSetting.body.effectiveEnabled,false,'global enable never enrolls another opted-in group');
    assert.equal((await req('PATCH',settings,{expectedVersion:3,requestedEnabled:false,requestedBilateralNetting:false},a)).body.effectiveEnabled,false);
    assert.equal((await req('POST',applyUrl,apply,a)).status,409,'group opt-out independently blocks writes');
    const reopt=await req('PATCH',settings,{expectedVersion:4,requestedEnabled:true,requestedBilateralNetting:true},a);
    assert.equal(reopt.body.effectiveEnabled,false,
      'settlement re-opt-in must not silently re-enable financial writes');
    assert.equal((await req('PATCH',activation,{
      enabled:true,expectedEnabled:false,expectedSettingsVersion:5},a)).status,200);
    assert.equal((await req('GET',settings,undefined,a)).body.effectiveEnabled,true);
    assert.equal((await req('POST',decisionUrl,decision(),a)).status,409,
      'group opt-out permanently invalidates the prior proposal version');
    const refreshed=await req('GET',proposals+'?partyAId='+encodeURIComponent(a.id)+'&partyBId='+encodeURIComponent(b.id),undefined,a);
    const renewed=await req('POST',proposals,{partyAId:a.id,partyBId:b.id,expectedVersion:proposal.version,
      expectedFingerprint:refreshed.body.fingerprint,requestKey:randomUUID()},a);
    assert.equal(renewed.status,201,renewed.text);proposal=renewed.body.proposal;
    assert.equal(renewed.body.approvalEnabled,true);
    decisionUrl=proposals+'/'+proposal.id+'/decisions';applyUrl=proposals+'/'+proposal.id+'/applications';
    apply={expectedVersion:proposal.version,expectedFingerprint:proposal.sourceFingerprint,requestKey:randomUUID()};
    const page=await req('GET','/groups/'+groupId+'/cycles/'+cycleId,undefined,a);
    assert.equal(page.status,200);
    assert.doesNotMatch(page.text,/aria-label="Trạng thái quyết toán"|aria-label="Tiến độ quyết toán"/);
    assert.match(page.text,/view=progress/);
    assert.equal((await req('POST',applyUrl,apply,third)).status,403,'admin cannot impersonate either party');
    assert.equal((await req('POST',decisionUrl,decision(),a)).status,201);
    assert.equal((await req('POST',applyUrl,apply,a)).status,409,'one approval never applies');
    assert.equal((await req('POST',decisionUrl,decision(),b)).status,201);
    const approved=await req('GET',decisionUrl,undefined,a);
    assert.equal(approved.body.readyForApplication,true);assert.equal(approved.body.financialEngineEnabled,true);
    const awaitingApplication=await req('GET',proposals+
      '?partyAId='+encodeURIComponent(a.id)+'&partyBId='+encodeURIComponent(b.id),undefined,a);
    assert.equal(awaitingApplication.body.completedSetoff,null,
      'two votes alone are not proof of a committed noncash transaction');
    await owner.query('UPDATE settlement_cycle_engine_control SET emergency_paused=true');
    assert.equal((await req('POST',applyUrl,apply,a)).status,409,'pause blocks an otherwise fully approved application');
    await owner.query('UPDATE settlement_cycle_engine_control SET emergency_paused=false');
    const applied=await Promise.all([req('POST',applyUrl,apply,a),req('POST',applyUrl,apply,a)]);
    assert.deepEqual(applied.map(r=>r.status).sort(),[200,201]);
    const application=applied[0].body.application;assert.equal(applied[0].body.financialEngineEnabled,true);
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM group_settlement_bilateral_applications WHERE group_id=$1',[groupId])).rows[0].n,1);
    const afterSetoff=await req('GET',proposals+
      '?partyAId='+encodeURIComponent(a.id)+'&partyBId='+encodeURIComponent(b.id),undefined,b);
    assert.equal(afterSetoff.status,200,afterSetoff.text);
    assert.equal(afterSetoff.body.completedSetoff.amountMinor,'100000',
      'pair card badge must display the ACTUAL confirmed setoff amount');
    assert.ok(Date.parse(afterSetoff.body.completedSetoff.appliedAt)>0);
    assert.equal(afterSetoff.body.calculation.offsetMinor,'0',
      'after apply no new two-way amount remains but the completed badge must persist');
    assert.equal(afterSetoff.body.cashStatus.paidMinor,'0',
      'noncash setoff never counts as money transferred');
    assert.equal(afterSetoff.body.cashStatus.remainingMinor,'30000',
      'cash due remains visible after netting');
    await owner.query('UPDATE settlement_cycle_engine_control SET emergency_paused=true');
    const replay=await req('POST',applyUrl,apply,a);assert.equal(replay.status,200);
    assert.equal(replay.body.application.id,application.id);assert.equal(replay.body.financialEngineEnabled,false);
    const residual=cycles+'/'+cycleId+'/bilateral-applications/'+application.id+'/residual';
    assert.equal((await req('GET',residual,undefined,a)).body.writable,false);
    await owner.query('UPDATE settlement_cycle_engine_control SET emergency_paused=false');
    const cashPreview=await req('GET',residual,undefined,a);assert.equal(cashPreview.body.writable,true);
    assert.equal(cashPreview.body.preview.financialEngineEnabled,true);
    assert.equal(cashPreview.body.preview.amountMinor,'30000');
    const cashKey=randomUUID(),cashBody={expectedCycleVersion:3,requestKey:cashKey,expectedFingerprint:cashPreview.body.preview.fingerprint};
    const cash=await req('POST',residual,cashBody,a);assert.equal(cash.status,201,cash.text);
    assert.equal(cash.body.status,'pending');
    const pendingPreview=await req('GET',proposals+
      '?partyAId='+encodeURIComponent(a.id)+'&partyBId='+encodeURIComponent(b.id),undefined,a);
    assert.equal(pendingPreview.body.cashStatus.paidMinor,'0',
      'a unilateral payment claim must not be displayed as paid');
    assert.equal(pendingPreview.body.cashStatus.pendingMinor,'30000');
    assert.equal(pendingPreview.body.cashStatus.remainingMinor,'30000');
    await owner.query('UPDATE settlement_cycle_engine_control SET emergency_paused=true');
    const cashRetry=await req('POST',residual,cashBody,a);assert.equal(cashRetry.status,200,cashRetry.text);
    assert.equal(cashRetry.body.id,cash.body.id);
    assert.equal((await req('PATCH',root+'/settlements/'+cash.body.id,{action:'confirm'},a)).status,403);
    assert.equal((await req('PATCH',root+'/settlements/'+cash.body.id,{action:'confirm'},b)).status,200);
    const paidPreview=await req('GET',proposals+
      '?partyAId='+encodeURIComponent(a.id)+'&partyBId='+encodeURIComponent(b.id),undefined,b);
    assert.equal(paidPreview.status,200,paidPreview.text);
    assert.equal(paidPreview.body.cashStatus.paidMinor,'30000',
      'only real two-party-confirmed cash is displayed as the amount paid');
    assert.equal(paidPreview.body.cashStatus.remainingMinor,'0');
    assert.equal(paidPreview.body.cashStatus.pendingMinor,'0');
    assert.equal(paidPreview.body.completedSetoff.amountMinor,'100000',
      'applied setoff remains separate historical metadata');
    // New BN030 mobile workflow: exactly two signed SENT/RECEIVED clicks
    // replace both the old setoff approval screen and subsequent residual
    // confirmation. A <-> third has 7000 / 3000, so net cash is 4000.
    await owner.query('UPDATE settlement_cycle_engine_control SET emergency_paused=false');
    const pairCashUrl=cycles+'/'+cycleId+'/pair-cash';
    // Opening a locked cycle invokes an authenticated POST. No approval
    // is fabricated and no cash record is created for equal reciprocal debt.
    const zeroUrl=proposals+'?partyAId='+encodeURIComponent(b.id)+'&partyBId='+encodeURIComponent(third.id);
    const zeroBefore=await req('GET',zeroUrl,undefined,b);
    assert.equal(zeroBefore.status,200,zeroBefore.text);
    assert.equal(zeroBefore.body.calculation.offsetMinor,'5000');
    assert.equal(zeroBefore.body.cashStatus.remainingMinor,'10000');
    const autoUrl=cycles+'/'+cycleId+'/automatic-zero';
    assert.equal((await req('POST',autoUrl,undefined)).status,401);
    const cashCountBefore=(await owner.query('SELECT count(*)::int AS n FROM settlements WHERE group_id=$1',[groupId])).rows[0].n;
    const concurrent=await Promise.all([req('POST',autoUrl,undefined,a),req('POST',autoUrl,undefined,b)]);
    for(const response of concurrent)assert.equal(response.status,200,response.text);
    assert.equal(concurrent.reduce((n,response)=>n+response.body.applied,0),1);
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM settlements WHERE group_id=$1',[groupId])).rows[0].n,cashCountBefore);
    const autoProof=await owner.query(`
      SELECT app.origin,p.flow_origin,
        (SELECT count(*)::int FROM group_settlement_bilateral_decision_events ev WHERE ev.proposal_id=p.id) AS approvals
      FROM group_settlement_bilateral_applications app
      JOIN group_settlement_bilateral_proposals p ON p.id=app.proposal_id
      WHERE app.group_id=$1 AND app.origin='automatic_zero'`,[groupId]);
    assert.deepEqual(autoProof.rows,[{origin:'automatic_zero',flow_origin:'automatic_zero',approvals:0}]);
    const autoNotices=await owner.query(`
      SELECT recipient_id FROM notifications WHERE group_id=$1 AND cycle_id=$2
      AND kind='setoff_applied' AND event_key LIKE 'auto-zero:%' ORDER BY recipient_id`,[groupId,cycleId]);
    assert.deepEqual(autoNotices.rows.map(row=>row.recipient_id).sort(),[b.id,third.id].sort());
    const zeroAfter=await req('GET',zeroUrl,undefined,b);
    assert.equal(zeroAfter.status,200,zeroAfter.text);
    assert.equal(zeroAfter.body.cashStatus.remainingMinor,'0');
    assert.equal(zeroAfter.body.cashStatus.paidMinor,'0');
    assert.equal(zeroAfter.body.completedSetoff.amountMinor,'5000');
    const zeroInvoices=await owner.query(`
      SELECT e.completed_at,bal.outstanding_minor::text AS remaining
      FROM obligations o JOIN expenses e ON e.id=o.expense_id AND e.group_id=o.group_id
      JOIN bn005_obligation_balances bal ON bal.obligation_id=o.id
      WHERE o.group_id=$1 AND ((o.debtor_id=$2 AND o.creditor_id=$3)
        OR (o.debtor_id=$3 AND o.creditor_id=$2))`,[groupId,b.id,third.id]);
    assert.equal(zeroInvoices.rows.length,2);
    assert.ok(zeroInvoices.rows.every(row=>row.completed_at&&row.remaining==='0'));
    assert.equal((await completionRows()).rows.length,0,'other pair still owes money');
    assert.equal(zeroAfter.body.completedSetoff.origin,'automatic_zero');
    assert.equal((await req('POST',autoUrl,undefined,third)).body.applied,0);
    // One-direction payment in the pair panel uses existing batch and
    // settlement endpoints. First click does not discharge; second confirms.
    const oneWayUrl=proposals+'?partyAId='+encodeURIComponent(a.id)+'&partyBId='+encodeURIComponent(fourth.id);
    const oneWay=await req('GET',oneWayUrl,undefined,fourth);
    assert.equal(oneWay.status,200,oneWay.text);
    assert.equal(oneWay.body.calculation.offsetMinor,'0');
    assert.equal(oneWay.body.cashStatus.remainingMinor,'6000');
    const repayUrl=cycles+'/'+cycleId+'/repayments';
    const available=await req('GET',repayUrl,undefined,fourth);
    assert.equal(available.status,200,available.text);
    assert.ok(available.body.pairs.length>0);
    assert.ok(available.body.pairs.every(p=>p.debtorId===fourth.id||p.creditorId===fourth.id),
      'ordinary member must not receive other cash pairs from API');
    const ownerCashView=await req('GET',repayUrl,undefined,a);
    assert.equal(ownerCashView.status,200,ownerCashView.text);
    assert.ok(ownerCashView.body.pairs.some(p=>p.debtorId!==fourth.id&&p.creditorId!==fourth.id),
      'manager can read pairs outside this member scope');
    const unrelatedPreview=await req('GET',proposals+'?partyAId='+encodeURIComponent(a.id)+'&partyBId='+encodeURIComponent(third.id),undefined,fourth);
    assert.equal(unrelatedPreview.status,403,'member cannot read another pair by changing query parameters');
    const onePair=available.body.pairs.find(p=>p.debtorId===fourth.id&&p.creditorId===a.id);
    assert.equal(onePair.availableMinor,'6000');
    // Receiver can initiate a fresh claim; a rejected request must remain terminal.
    const rejectedStart=await req('POST',repayUrl,{expectedCycleVersion:3,requestKey:randomUUID(),
      debtorId:fourth.id,creditorId:a.id,expectedFingerprint:onePair.fingerprint},a);
    assert.equal(rejectedStart.status,201,rejectedStart.text);
    const rejectedPath=root+'/settlements/'+rejectedStart.body.id;
    assert.equal((await req('PATCH',rejectedPath,{action:'confirm'},third)).status,403);
    assert.equal((await req('PATCH',rejectedPath,{action:'reject'},fourth)).status,200);
    assert.equal((await req('PATCH',rejectedPath,{action:'confirm'},fourth)).status,409);
    const afterReject=await req('GET',oneWayUrl,undefined,a);
    assert.equal(afterReject.body.cashStatus.remainingMinor,'6000');
    assert.equal(afterReject.body.pendingCashRequests.length,0);
    const freshAvailable=await req('GET',repayUrl,undefined,fourth);
    const freshPair=freshAvailable.body.pairs.find(p=>p.debtorId===fourth.id&&p.creditorId===a.id);
    const oneStart=await req('POST',repayUrl,{expectedCycleVersion:3,requestKey:randomUUID(),
      debtorId:fourth.id,creditorId:a.id,expectedFingerprint:freshPair.fingerprint},fourth);
    assert.notEqual(oneStart.body.id,rejectedStart.body.id);
    assert.equal(oneStart.status,201,oneStart.text);
    const onePending=await req('GET',oneWayUrl,undefined,a);
    assert.equal(onePending.body.pendingCashRequests.length,1);
    assert.equal(onePending.body.pendingCashRequests[0].id,oneStart.body.id);
    assert.equal(onePending.body.cashStatus.remainingMinor,'6000');
    assert.equal((await req('PATCH',root+'/settlements/'+oneStart.body.id,{action:'confirm'},fourth)).status,403);
    assert.equal((await req('PATCH',root+'/settlements/'+oneStart.body.id,{action:'confirm'},a)).status,200);
    const oneAfter=await req('GET',oneWayUrl,undefined,a);
    assert.equal(oneAfter.body.cashStatus.remainingMinor,'0');
    assert.equal(oneAfter.body.cashStatus.paidMinor,'6000');
    assert.equal(oneAfter.body.completedSetoff,null);
    assert.equal(oneAfter.body.pendingCashRequests.length,0);

    const pairPreviewUrl=proposals+'?partyAId='+encodeURIComponent(a.id)+
      '&partyBId='+encodeURIComponent(third.id);
    const initial=await req('GET',pairPreviewUrl,undefined,a);
    assert.equal(initial.status,200,initial.text);
    assert.equal(initial.body.calculation.offsetMinor,'3000');
    assert.equal(initial.body.cashIntent,null);
    const startData={action:'start',otherId:third.id,
      expectedVersion:initial.body.currentVersion,
      expectedFingerprint:initial.body.fingerprint,
      requestKey:randomUUID()};
    const start=await req('POST',pairCashUrl,startData,a);
    assert.equal(start.status,200,start.text);
    assert.equal(start.body.state,'pending');
    assert.equal(start.body.amountMinor,'4000');
    const firstRepeat=await req('POST',pairCashUrl,startData,a);
    assert.equal(firstRepeat.status,200,firstRepeat.text);
    assert.equal(firstRepeat.body.alreadyProcessed,true);
    const beforeConfirmation=await owner.query(
      'SELECT count(*)::int AS n FROM group_settlement_bilateral_applications WHERE group_id=$1 AND party_low=$2 AND party_high=$3',
      [groupId,...[a.id,third.id].sort()]);
    assert.equal(beforeConfirmation.rows[0].n,0,'first click never discharges money');
    const awaiting=await req('GET',pairPreviewUrl,undefined,third);
    assert.equal(awaiting.body.cashStatus.paidMinor,'0');
    assert.equal(awaiting.body.cashIntent.status,'pending');
    assert.equal(awaiting.body.cashIntent.initiatedBy,a.id);
    const waitingReport=await req('GET',cycles+'/'+cycleId+'/reconciliation',undefined,a);
    assert.equal(waitingReport.status,200,waitingReport.text);
    assert.equal(waitingReport.body.pendingTransferMinor,'4000');
    assert.equal(waitingReport.body.pendingCashMinor,'0','unconfirmed paired cash is not an ordinary cash reservation');
    assert.equal(waitingReport.body.pendingCashRequests,1);
    const managerPage=await req('GET',root.replace('/api','')+'/cycles/'+cycleId+'?view=settle&scope=all',undefined,a);
    assert.equal(managerPage.status,200,managerPage.text);
    assert.match(managerPage.text,/aria-label="Công nợ toàn nhóm"/);
    // b was explicitly granted settlement-manager rights earlier in this
    // same fixture. Check both delegated manager and an ordinary member.
    assert.equal((await req('GET',settings,undefined,b)).body.canManage,true);
    const delegatedPage=await req('GET',root.replace('/api','')+'/cycles/'+cycleId+'?view=settle&scope=all',undefined,b);
    assert.equal(delegatedPage.status,200,delegatedPage.text);
    assert.match(delegatedPage.text,/aria-label="Công nợ toàn nhóm"/);
    for(const manager of [a,b]){
      const cashPath=root.replace('/api','')+'/cycles/'+cycleId+'?view=settle&mode=cash';
      const mine=await req('GET',cashPath,undefined,manager);
      assert.equal(mine.status,200,mine.text);
      assert.match(mine.text,/aria-label="Trả tiền của tôi"/);
      assert.match(mine.text,/aria-label="Phạm vi trả tiền"/);
      assert.doesNotMatch(mine.text,/aria-label="Trả tiền toàn nhóm"/);
      const allCash=await req('GET',cashPath+'&scope=all',undefined,manager);
      assert.equal(allCash.status,200,allCash.text);
      assert.match(allCash.text,/aria-label="Trả tiền toàn nhóm"/);
      assert.doesNotMatch(allCash.text,/aria-label="Trả tiền của tôi"/);
      assert.match(allCash.text,/Không xác nhận thay thành viên/);
      const full=await req("GET",root.replace("/api","")+"/cycles/"+cycleId+"?view=progress",undefined,manager);
      assert.equal(full.status,200,full.text);
      assert.match(full.text,/aria-label="Tiến độ khoản nợ"/);
      assert.match(full.text,/aria-label="Tiến độ thành viên"/);
      assert.match(full.text,/Chi tiết đối soát/);
      assert.match(full.text,/Vì sao kỳ chưa đóng/);
      const report=await req("GET",cycles+"/"+cycleId+"/reconciliation",undefined,manager);
      assert.equal(report.status,200,report.text);assert.equal(report.body.scope,"group");
      assert.equal((await req("GET",cycles+"/"+cycleId+"/snapshot",undefined,manager)).status,200);
    }
    for(const ordinary of [fourth,third]){
      assert.equal((await req('GET',settings,undefined,ordinary)).body.canManage,false);
      const memberPage=await req('GET',root.replace('/api','')+'/cycles/'+cycleId+'?view=settle&scope=all',undefined,ordinary);
      assert.equal(memberPage.status,200,memberPage.text);
      assert.doesNotMatch(memberPage.text,/aria-label="Công nợ toàn nhóm"|aria-label="Phạm vi bù nợ"/);
      assert.match(memberPage.text,/aria-label="Bù nợ của tôi"/);
      const cashPage=await req("GET",root.replace("/api","")+"/cycles/"+cycleId+"?view=settle&mode=cash&scope=all",undefined,ordinary);
      assert.equal(cashPage.status,200,cashPage.text);
      assert.match(cashPage.text,/aria-label="Trả tiền của tôi"/);
      assert.doesNotMatch(cashPage.text,/aria-label="Trả tiền toàn nhóm"|aria-label="Phạm vi trả tiền"/);
      assert.ok(cashPage.text.includes("settlements?scope=personal"));
      const personalCash=await req("GET",repayUrl,undefined,ordinary);
      assert.equal(personalCash.status,200,personalCash.text);
      assert.ok(personalCash.body.pairs.every(p=>p.debtorId===ordinary.id||p.creditorId===ordinary.id));
      const detail=root.replace("/api","")+"/cycles/"+cycleId;
      const personalProgress=await req("GET",detail+"?view=progress",undefined,ordinary);
      assert.equal(personalProgress.status,200,personalProgress.text);
      if(ordinary.id===third.id){ // admin, without delegated settlement manager privileges
        assert.match(personalProgress.text,/aria-label="Tiến độ khoản nợ"/);
        assert.match(personalProgress.text,/aria-label="Tiến độ thành viên"/);
        assert.match(personalProgress.text,/aria-label="Công nợ toàn nhóm"/);
        assert.match(personalProgress.text,/Vì sao kỳ chưa đóng/);
        assert.doesNotMatch(personalProgress.text,/aria-label="Công nợ của tôi"/);
      }else{
        assert.match(personalProgress.text,/aria-label="Công nợ của tôi"/);
        assert.doesNotMatch(personalProgress.text,/aria-label="Tiến độ thành viên"|aria-label="Tiến độ khoản nợ"|aria-label="Công nợ toàn nhóm"|Vì sao kỳ chưa đóng|Công nợ khả dụng \(gốc\)/);
      }
      const personalReport=await req("GET",cycles+"/"+cycleId+"/reconciliation",undefined,ordinary);
      assert.equal(personalReport.status,200,personalReport.text);
      assert.equal(personalReport.body.scope,"personal");
      const own=(await owner.query(`SELECT coalesce(sum(b.outstanding_minor) FILTER(WHERE src.debtor_id=$3),0)::text AS owes,coalesce(sum(b.outstanding_minor) FILTER(WHERE src.creditor_id=$3),0)::text AS receives FROM group_settlement_cycle_snapshot_obligations src JOIN bn005_obligation_balances b ON b.obligation_id=src.obligation_id WHERE src.group_id=$1 AND src.cycle_id=$2`,[groupId,cycleId,ordinary.id])).rows[0];
      assert.equal(personalReport.body.owesMinor,own.owes);
      assert.equal(personalReport.body.receivesMinor,own.receives);
      for(const key of ["originalMinor","availableMinor","uncompletedInvoices","currentProposals","financialEngineEnabled"])assert.equal(Object.hasOwn(personalReport.body,key),false,key);
      assert.equal((await req("GET",cycles+"/"+cycleId+"/snapshot",undefined,ordinary)).status,403);
      assert.equal((await req("GET",cycles+"/"+cycleId+"/export?kind=ledger",undefined,ordinary)).status,403);
    }
    // The historic APIs cannot approve or commit a paired-cash document
    // until the actual other person has confirmed the transfer.
    const awaitingProposal=awaiting.body.current;
    assert.ok(awaitingProposal?.id);
    const bypassApproval=await req('POST',
      proposals+'/'+awaitingProposal.id+'/decisions',{
        action:'approve',expectedVersion:awaitingProposal.version,
        expectedFingerprint:awaitingProposal.sourceFingerprint,
        requestKey:randomUUID(),
      },third);
    assert.equal(bypassApproval.status,409,
      'legacy approval endpoint must not substitute cash receipt');
    const bypassApply=await req('POST',
      proposals+'/'+awaitingProposal.id+'/applications',{
        expectedVersion:awaitingProposal.version,
        expectedFingerprint:awaitingProposal.sourceFingerprint,
        requestKey:randomUUID(),
      },third);
    assert.equal(bypassApply.status,409,
      'legacy noncash apply cannot bypass two cash attestations');
    const unrelated=await req('POST',pairCashUrl,{
      action:'confirm',otherId:third.id,requestKey:randomUUID(),
      expectedVersion:awaiting.body.currentVersion,
      expectedFingerprint:awaiting.body.fingerprint},b);
    assert.equal(unrelated.status,409,'unrelated pair cannot confirm a payment');
    const confirmed=await req('POST',pairCashUrl,{
      action:'confirm',otherId:a.id,requestKey:randomUUID(),
      expectedVersion:awaiting.body.currentVersion,
      expectedFingerprint:awaiting.body.fingerprint},third);
    assert.equal(confirmed.status,200,confirmed.text);
    assert.equal(confirmed.body.state,'confirmed');
    assert.equal(confirmed.body.amountMinor,'4000');
    assert.ok(confirmed.body.applicationId);
    assert.ok(confirmed.body.settlementId);
    const committed=await owner.query(
      'SELECT status,amount_minor::text,initiated_by,resolved_by FROM settlements WHERE id=$1',
      [confirmed.body.settlementId]);
    assert.deepEqual(committed.rows[0],{
      status:'confirmed',amount_minor:'4000',initiated_by:a.id,resolved_by:third.id,
    });
    const after=await req('GET',pairPreviewUrl,undefined,a);
    assert.equal(after.status,200,after.text);
    assert.equal(after.body.completedSetoff.amountMinor,'3000');
    assert.equal(after.body.cashStatus.paidMinor,'4000');
    assert.equal(after.body.cashStatus.remainingMinor,'0');
    assert.equal(after.body.cashIntent.status,'confirmed');
    const finalNotice=await owner.query(
      `SELECT count(*)::int AS n FROM notifications
        WHERE recipient_id=$1 AND group_id=$2
          AND event_key=$3 AND kind='setoff_applied'`,
      [a.id,groupId,'pair-money-confirmed:'+awaiting.body.cashIntent.id]);
    assert.equal(finalNotice.rows[0].n,1,
      'first signer receives one durable terminal payment notice');
    const pairedCashReplay=await req('POST',pairCashUrl,{
      action:'confirm',otherId:a.id,requestKey:randomUUID(),
      expectedVersion:awaiting.body.currentVersion,
      expectedFingerprint:awaiting.body.fingerprint},third);
    assert.equal(pairedCashReplay.status,200,pairedCashReplay.text);
    assert.equal(pairedCashReplay.body.alreadyProcessed,true);
    assert.equal(pairedCashReplay.body.settlementId,confirmed.body.settlementId);
    assert.equal((await owner.query(
      'SELECT count(*)::int AS n FROM group_settlement_bilateral_cash_intents WHERE group_id=$1',
      [groupId])).rows[0].n,1,'cash replay must be idempotent');
    const balances=(await owner.query('SELECT outstanding_minor::text,pending_cash_minor::text FROM bn005_obligation_balances WHERE group_id=$1',[groupId])).rows;
    assert.ok(balances.every(v=>v.outstanding_minor==='0'&&v.pending_cash_minor==='0'));
    const completedCycle=(await completionRows()).rows;
    assert.equal(completedCycle.length,1,'the final independent signature auto-finishes the whole cycle');
    assert.equal(completedCycle[0].origin,'automatic');
    assert.equal(completedCycle[0].triggered_by,third.id);
    const historic=await req('GET',cycles,undefined,a);
    assert.equal(historic.status,200);
    assert.ok(historic.body.cycles.some(c=>c.id===cycleId&&c.state==='locked'&&c.settlementCompletedAt),
      'UI must show completed while the immutable snapshot stays LOCKED');
    for(const actor of [a,b,fourth]){
      await assertCycleVisibility(actor,false);
      await assertCycleVisibility(actor,true,'completed');
      const completedDetail=await req('GET',cycleDetailPath,undefined,actor);
      assert.equal(completedDetail.status,200,completedDetail.text);
      assert.match(completedDetail.text,/Hoàn tất quyết toán/);
      assert.ok(completedDetail.text.includes('?tab=completed'),'back link returns to completed tab');
    }
    const reconcile=await req('GET',cycles+'/'+cycleId+'/reconciliation',undefined,a);
    assert.equal(reconcile.status,200,reconcile.text);
    assert.ok(reconcile.body.settlementCompletedAt||reconcile.body.report?.settlementCompletedAt,
      'member-facing reconciliation must expose the recognized completion');
    assert.deepEqual((await owner.query('SELECT to_jsonb(o)::text AS row FROM obligations o WHERE group_id=$1 ORDER BY id',[groupId])).rows,source);
    // A subsequent historical cycle with only equal reciprocal obligations
    // must be settled and completed during the snapshot lock itself.
    const madeZero=await req('POST',cycles,{expectedScheduleVersion:1,requestKey:randomUUID(),
      startDate:date(-6),endDate:date(-4)},a);
    assert.equal(madeZero.status,201,madeZero.text);
    const zeroCycle=madeZero.body.cycle.id;
    assert.equal((await req('POST',cycles+'/'+zeroCycle+'/review',{expectedVersion:1},a)).status,200);
    for(const [payer,participant] of [[a,third],[third,a],[b,fourth],[fourth,b]]){
      const bill=await req('POST',root+'/expenses',{title:'SC033 zero lock',occurredOn:date(-5),payerId:payer.id,
        items:[{name:'Equal original source',quantity:1,unitPriceMinor:'8000',participants:[participant.id]}]},payer);
      assert.equal(bill.status,201,bill.text);
    }
    // A payer-only invoice has no obligation rows. It must still complete.
    const selfBill=await req('POST',root+'/expenses',{
      title:'R2 payer-only',occurredOn:date(-5),payerId:a.id,
      items:[{name:'Self-funded lunch',quantity:1,unitPriceMinor:'65000',participants:[a.id]}]},a);
    assert.equal(selfBill.status,201,selfBill.text);
    const selfBefore=await owner.query('SELECT completed_at FROM expenses WHERE id=$1',[selfBill.body.id]);
    assert.equal(selfBefore.rows[0].completed_at,null);
    assert.equal((await owner.query('SELECT count(*)::int n FROM obligations WHERE expense_id=$1',[selfBill.body.id])).rows[0].n,0);
    const zeroSnapshot=cycles+'/'+zeroCycle+'/snapshot';
    const zeroSnap=await req('GET',zeroSnapshot,undefined,a);
    assert.equal(zeroSnap.status,200,zeroSnap.text);
    const lockZero=await req('POST',zeroSnapshot,{expectedVersion:2,
      expectedFingerprint:zeroSnap.body.snapshot.fingerprint,requestKey:randomUUID()},a);
    assert.equal(lockZero.status,200,lockZero.text);
    const lockedZero=await owner.query(`
      SELECT c.state,app.origin,app.offset_minor::text,co.origin AS completion
      FROM group_settlement_cycles c
      JOIN group_settlement_bilateral_applications app ON app.cycle_id=c.id
      JOIN group_settlement_cycle_completions co ON co.cycle_id=c.id
      WHERE c.id=$1`,[zeroCycle]);
    assert.deepEqual(lockedZero.rows,Array.from({length:2},()=>({state:'locked',origin:'automatic_zero',offset_minor:'8000',completion:'automatic'})));
    const zeroLockBalances=await owner.query(`
      SELECT b.outstanding_minor::text,e.completed_at
      FROM group_settlement_cycle_snapshot_obligations src
      JOIN bn005_obligation_balances b ON b.obligation_id=src.obligation_id
      JOIN expenses e ON e.id=src.expense_id WHERE src.cycle_id=$1`,[zeroCycle]);
    assert.equal(zeroLockBalances.rows.length,4);
    assert.ok(zeroLockBalances.rows.every(row=>row.outstanding_minor==='0'&&row.completed_at));
    const selfAfter=await owner.query(`
      SELECT e.completed_at,ev.origin,ev.actor_id
      FROM expenses e JOIN expense_completion_events ev ON ev.expense_id=e.id
      WHERE e.id=$1`,[selfBill.body.id]);
    assert.equal(selfAfter.rows.length,1);
    assert.ok(selfAfter.rows[0].completed_at);
    assert.equal(selfAfter.rows[0].origin,'automatic');
    assert.equal(selfAfter.rows[0].actor_id,null);
    const lockNotices=await owner.query(`
      SELECT recipient_id FROM notifications WHERE group_id=$1 AND cycle_id=$2
      AND kind='setoff_applied' AND event_key LIKE 'auto-zero:%'`,[groupId,zeroCycle]);
    assert.deepEqual(lockNotices.rows.map(row=>row.recipient_id).sort(),[a.id,third.id,b.id,fourth.id].sort(),
      'system setoff also notifies the participant who sealed the cycle');
    assert.equal((await req('POST',cycles+'/'+zeroCycle+'/automatic-zero',undefined,b)).body.applied,0);
    // Full acceptance matrix: A->B 100k, B->A 100k, B->C 150k,
    // C->B 50k, C->D 80k, D->A 40k. All four actors have genuine sessions.
    const matrixMade=await req('POST',cycles,{expectedScheduleVersion:1,requestKey:randomUUID(),startDate:date(-4),endDate:date(-3)},a);
    assert.equal(matrixMade.status,201,matrixMade.text);
    const matrixId=matrixMade.body.cycle.id,matrix=cycles+'/'+matrixId;
    for(const [debtor,creditor,amount] of [[a,b,'100000'],[b,a,'100000'],[b,third,'150000'],[third,b,'50000'],[third,fourth,'80000'],[fourth,a,'40000']]){
      const bill=await req('POST',root+'/expenses',{title:'R4 acceptance matrix',occurredOn:date(-4),payerId:creditor.id,
        items:[{name:'Matrix obligation',quantity:1,unitPriceMinor:amount,participants:[debtor.id]}]},creditor);
      assert.equal(bill.status,201,bill.text);
    }
    // ZERO-014: even with the engine active and equal debts, OPEN and
    // REVIEW may not create financial entries. Check the actual signed API.
    assert.equal((await req('POST',matrix+'/automatic-zero',undefined,a)).status,404);
    assert.equal((await req('POST',matrix+'/review',{expectedVersion:1},a)).status,200);
    assert.equal((await req('POST',matrix+'/automatic-zero',undefined,a)).status,404);
    const beforeMatrixLock=await owner.query(`
      SELECT (SELECT count(*)::int FROM group_settlement_bilateral_applications WHERE cycle_id=$1) AS applications,
      (SELECT count(*)::int FROM group_settlement_cycle_completions WHERE cycle_id=$1) AS completions,
      (SELECT count(*)::int FROM group_settlement_cycle_snapshots WHERE cycle_id=$1) AS snapshots`,[matrixId]);
    assert.deepEqual(beforeMatrixLock.rows[0],{applications:0,completions:0,snapshots:0});
    const matrixSnap=await req('GET',matrix+'/snapshot',undefined,a);
    assert.equal(matrixSnap.status,200,matrixSnap.text);
    const matrixLock=await req('POST',matrix+'/snapshot',{expectedVersion:2,expectedFingerprint:matrixSnap.body.snapshot.fingerprint,requestKey:randomUUID()},a);
    assert.equal(matrixLock.status,200,matrixLock.text);
    const report=async()=>{
      const response=await req('GET',matrix+'/reconciliation',undefined,a);
      assert.equal(response.status,200,response.text);
      return response.body;
    };
    const original=await report();
    assert.equal(original.originalMinor,'520000');
    assert.equal(original.confirmedSetoffMinor,'200000');
    assert.equal(original.confirmedCashMinor,'0');
    assert.equal(original.outstandingMinor,'320000');
    assert.ok(!original.settlementCompletedAt);
    assert.equal((await req('POST',matrix+'/automatic-zero',undefined,fourth)).body.applied,0);
    const wrongGroup=await req('POST','/api/groups/'+outside+'/settlement-cycle/cycles/'+matrixId+'/automatic-zero',undefined,a);
    assert.ok([403,404,409].includes(wrongGroup.status),wrongGroup.text);
    const outsiderRead=await req('POST','/api/groups/'+outside+'/settlement-cycle/cycles/'+matrixId+'/automatic-zero',undefined,b);
    assert.ok([403,404].includes(outsiderRead.status),outsiderRead.text);
    const matrixPair=matrix+'/bilateral-proposals?partyAId='+encodeURIComponent(b.id)+'&partyBId='+encodeURIComponent(third.id);
    const openPair=async()=>{
      const preview=await req('GET',matrixPair,undefined,b);
      assert.equal(preview.status,200,preview.text);
      const started=await req('POST',matrix+'/pair-cash',{action:'start',otherId:third.id,
        expectedVersion:preview.body.currentVersion,expectedFingerprint:preview.body.fingerprint,requestKey:randomUUID()},b);
      assert.equal(started.status,200,started.text);
      assert.equal(started.body.amountMinor,'100000');
      const pending=await req('GET',matrixPair,undefined,third);
      assert.equal(pending.status,200,pending.text);
      return pending.body;
    };
    const actPair=(action,actor,other,view)=>req('POST',matrix+'/pair-cash',{
      action,otherId:other.id,expectedVersion:view.currentVersion,
      expectedFingerprint:view.fingerprint,requestKey:randomUUID()},actor);
    let pendingMatrix=await openPair();
    const pendingReport=await report();
    assert.equal(pendingReport.pendingTransferMinor,'100000');
    assert.equal(pendingReport.pendingCashMinor,'0');
    assert.equal(pendingReport.outstandingMinor,'320000');
    const conflictingObligation=(await owner.query(
      'SELECT obligation_id FROM group_settlement_cycle_snapshot_obligations WHERE cycle_id=$1 AND debtor_id=$2 AND creditor_id=$3',
      [matrixId,b.id,third.id])).rows[0].obligation_id;
    const conflictingCash=await req('POST',root+'/settlements',{requestKey:randomUUID(),allocations:[{obligationId:conflictingObligation,amountMinor:'1'}]},b);
    assert.equal(conflictingCash.status,409,conflictingCash.text);
    const batches=await req('GET',matrix+'/repayments',undefined,b);
    const overlapping=batches.body.pairs.find(p=>p.debtorId===b.id&&p.creditorId===third.id);
    assert.ok(overlapping,'raw gross ledger remains visible; the write gate must reject overlap');
    const conflictingBatch=await req('POST',matrix+'/repayments',{expectedCycleVersion:3,requestKey:randomUUID(),debtorId:b.id,creditorId:third.id,expectedFingerprint:overlapping.fingerprint},b);
    assert.equal(conflictingBatch.status,409,conflictingBatch.text);
    assert.equal((await report()).pendingCashMinor,'0');
    assert.equal((await actPair('confirm',b,third,pendingMatrix)).status,403);
    assert.equal((await actPair('cancel',third,b,pendingMatrix)).status,403);
    const declined=await actPair('reject',third,b,pendingMatrix);
    assert.equal(declined.status,200,declined.text);
    assert.equal(declined.body.state,'rejected');
    assert.equal((await report()).pendingTransferMinor,'0');
    assert.equal((await report()).outstandingMinor,'320000');
    pendingMatrix=await openPair();
    const cancelledPair=await actPair('cancel',b,third,pendingMatrix);
    assert.equal(cancelledPair.status,200,cancelledPair.text);
    assert.equal(cancelledPair.body.state,'cancelled');
    assert.equal((await report()).outstandingMinor,'320000');
    pendingMatrix=await openPair();
    const results=await Promise.all([actPair('confirm',third,b,pendingMatrix),actPair('confirm',third,b,pendingMatrix)]);
    assert.ok(results.every(x=>x.status===200),JSON.stringify(results.map(x=>({status:x.status,text:x.text}))));
    assert.equal(results[0].body.settlementId,results[1].body.settlementId);
    const afterPair=await report();
    assert.equal(afterPair.confirmedSetoffMinor,'300000');
    assert.equal(afterPair.confirmedCashMinor,'100000');
    assert.equal(afterPair.outstandingMinor,'120000');
    async function matrixCash(debtor,creditor,amount){
      const available=await req('GET',matrix+'/repayments',undefined,debtor);
      const pair=available.body.pairs.find(x=>x.debtorId===debtor.id&&x.creditorId===creditor.id);
      assert.equal(pair.availableMinor,amount);
      const body={expectedCycleVersion:3,requestKey:randomUUID(),debtorId:debtor.id,creditorId:creditor.id,expectedFingerprint:pair.fingerprint};
      const first=await req('POST',matrix+'/repayments',body,debtor);
      assert.equal(first.status,201,first.text);
      const replay=await req('POST',matrix+'/repayments',body,debtor);
      assert.ok([200,201].includes(replay.status),replay.text);
      assert.equal(replay.body.id,first.body.id);
      assert.equal((await req('PATCH',root+'/settlements/'+first.body.id,{action:'confirm'},creditor)).status,200);
    }
    await matrixCash(third,fourth,'80000');
    await matrixCash(fourth,a,'40000');
    const matrixFinal=await report();
    assert.equal(matrixFinal.originalMinor,'520000');
    assert.equal(matrixFinal.confirmedSetoffMinor,'300000');
    assert.equal(matrixFinal.confirmedCashMinor,'220000');
    assert.equal(matrixFinal.outstandingMinor,'0');
    assert.equal(matrixFinal.pendingCashMinor,'0');
    assert.equal(matrixFinal.pendingCashRequests,0);
    assert.equal(matrixFinal.uncompletedInvoices,0);
    assert.ok(matrixFinal.settlementCompletedAt);
    const matrixProof=await owner.query(`
      SELECT (SELECT count(*)::int FROM group_settlement_cycle_completions WHERE cycle_id=$1) AS completions,
      (SELECT count(*)::int FROM group_settlement_bilateral_applications WHERE cycle_id=$1) AS applications,
      (SELECT count(*)::int FROM group_settlement_cycle_snapshot_expenses WHERE cycle_id=$1) AS invoices`,[matrixId]);
    assert.deepEqual(matrixProof.rows[0],{completions:1,applications:2,invoices:6});
    const replayComplete=await Promise.all([req('POST',matrix+'/automatic-zero',undefined,a),req('POST',matrix+'/automatic-zero',undefined,fourth)]);
    assert.ok(replayComplete.every(x=>x.status===200&&x.body.applied===0&&x.body.completed));
    assert.equal((await report()).settlementCompletedAt,matrixFinal.settlementCompletedAt);
    assert.deepEqual((await completionRows()).rows,completedCycle,'later cycles cannot change previous completion history');
    for(const[name,sql]of FINANCIAL_AUDIT_QUERIES)assert.equal((await owner.query(sql)).rows.length,0,name);
    assert.equal((await req('PATCH',activation,{
      enabled:false,expectedEnabled:true,expectedSettingsVersion:6},a)).status,200,
      'owner may turn off own group financial engine');
    assert.equal((await req('GET',settings,undefined,a)).body.effectiveEnabled,false);
  }finally{
    if(server){server.kill('SIGTERM');await Promise.race([once(server,'exit'),new Promise(r=>setTimeout(r,3000))]);}
    if(created)await owner.query('DROP OWNED BY "'+role+'"');
    await owner.end();
    await admin.query('DROP DATABASE IF EXISTS "'+database+'"');
    if(created)await admin.query('DROP ROLE "'+role+'"');
    await admin.end();
  }
});
