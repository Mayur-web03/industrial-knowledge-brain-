import test from "node:test";
import assert from "node:assert/strict";
import { workspace, pathBetween, activity } from "../src/workspace.ts";

const nodes = [
  {id:"pump",type:"equipment"}, {id:"motor",type:"equipment"},
  {id:"manual",type:"document"}, {id:"SP",type:"procedure"}, {id:"alone",type:"equipment"},
];
const links = ["pump","motor","SP","SP","missing"].map(target => ({source:"manual",target}));
const data = workspace({nodes,links}, [{filename:"manual",category:"Manual",size:1,status:"indexed",upload_date:"2026-01-01"}], [{equipment:"pump",related_incident:"test"}]);

test("join assets to uploaded evidence, procedures, peers and flags once", () => {
  assert.equal(data.assets[0].id,"pump");
  assert.equal(data.assets[0].files.length,1);
  assert.deepEqual(data.assets[0].procedures,["SP"]);
  assert.deepEqual(data.assets[0].peers,["motor"]);
  assert.deepEqual(data.docs[0].assets,["motor","pump"]);
  assert.equal(data.assets[0].alerts.length,1);
  assert.equal(data.edges.length,4);
});

test("paths ignore direction, handle cycles, disconnected and missing nodes", () => {
  assert.deepEqual(pathBetween(data.neighbors,"pump","motor"),["pump","manual","motor"]);
  assert.deepEqual(pathBetween(data.neighbors,"motor","alone"),[]);
  assert.deepEqual(pathBetween(data.neighbors,"missing","motor"),[]);
  const direct = workspace({nodes,edges:[...links,{source:"motor",target:"pump"}]},[],[]);
  assert.deepEqual(pathBetween(direct.neighbors,"pump","motor"),["pump","motor"]);
  assert.equal(direct.assets[0].files.length,0);
});

test("activity counts valid upload dates in UTC and respects window boundaries", () => {
  const docs = ["2026-01-01","2026-01-02","2026-01-04T00:10:00+02:00","2026-01-04","invalid"]
    .map(upload_date => ({upload_date}));
  assert.deepEqual(activity(docs,2,new Date("2026-01-03T12:00Z")).map(b=>b.count),[1,1]);
  assert.deepEqual(workspace({nodes:[]},[],[]).assets,[]);
});
