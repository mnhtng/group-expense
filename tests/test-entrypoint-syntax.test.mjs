import {test} from "node:test";
import assert from "node:assert/strict";
import {readdirSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join} from "node:path";

test("integration and HTTP smoke entrypoints parse before expensive database and build jobs",()=>{
  const files=readdirSync("tests").filter(name=>/\.(?:smoke|integration|e2e)\.mjs$/.test(name));
  assert.ok(files.some(name=>name.endsWith(".smoke.mjs")));
  for(const name of files){
    const checked=spawnSync(process.execPath,["--check",join("tests",name)],{encoding:"utf8",timeout:10000});
    assert.equal(checked.status,0,name+"\n"+(checked.stderr??checked.error?.message??""));
  }
});
