import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync,readdirSync} from "node:fs";
import {join} from "node:path";
const read=p=>readFileSync(p,"utf8");
function sources(folder){
  return readdirSync(folder,{withFileTypes:true}).flatMap(e=>{
    const p=join(folder,e.name);
    return e.isDirectory()?sources(p):/\.[jt]sx?$/.test(e.name)?[p]:[];
  });
}
test("app uses Lucide as the sole UI icon library and generator default",()=>{
  const pkg=JSON.parse(read("package.json"));
  assert.equal(pkg.dependencies["lucide-react"],"0.577.0");
  assert.equal(JSON.parse(read("components.json")).iconLibrary,"lucide");
  assert.ok(!Object.keys(pkg.dependencies).some(k=>k.includes("hugeicons")));
  assert.doesNotMatch(read("pnpm-lock.yaml"),/@hugeicons\//);
  assert.match(read("pnpm-lock.yaml"),/lucide-react@0\.577\.0\(react@19\.3\.0\)/);
  const icon=read("components/ui/app-icon.tsx");
  assert.match(icon,/from "lucide-react"/);
  assert.match(icon,/strokeWidth=\{1\.75\}/);
  assert.match(icon,/aria-hidden="true"/);
  for(const file of [...sources("app"),...sources("components")]){
    const source=read(file);
    assert.doesNotMatch(source,/@hugeicons\/|HugeiconsIcon/,file);
    // Brand artwork is stored as a separate SVG asset. UI icon SVG should
    // be produced by Lucide rather than hardcoded path markup.
    assert.doesNotMatch(source,/<svg\b/,file);
    assert.doesNotMatch(source,/✓/,file);
  }
  assert.match(read("components/notifications/notification-card.tsx"),/<AppIcon name=\{iconName\} size=\{18\}/);
  assert.match(read("components/pwa/install-banner.tsx"),/<AppIcon name="download" size=\{16\}/);
});
