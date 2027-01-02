import test from "node:test";
import assert from "node:assert/strict";
import { trend, controls, relatedLessons, sourceAvailable } from "../src/operations.ts";

const rows = [1,2,3].map(n => ({
  id:n,asset:"P1",kind:"reading" as const,metric:"vibration",value:n,threshold:4,observed:"2026-01-0"+n,
}));
const predict = (items: typeof rows,day="2026-01-03") => trend(items,"P1","vibration",day);

test("projects a rising series and isolates equipment and metric", () => {
  const result = predict([...rows,{...rows[0],asset:"P2",value:99,id:5},{...rows[0],metric:"pressure",value:90,id:6}]);
  assert.equal(result.crossing,"2026-01-04");
  assert.equal(result.slope,1);
  assert.equal(result.fit,1);
  assert.equal(result.horizon,2);
  assert.equal(result.samples.length,3);
});

test("accepts the last correction and withholds unreliable forecasts", () => {
  assert.equal(predict([]).state,"No readings");
  assert.equal(predict(rows.slice(0,2)).crossing,undefined);
  assert.equal(predict([{...rows[2],id:9,value:4},...rows]).state,"At or above limit");
  assert.equal(predict(rows,"2026-02-10").state,"Stale readings");
  assert.equal(predict(rows,"2026-01-04").state,"Refresh readings");
  assert.equal(predict(rows.map(r => ({...r,value:r.value === 2 ? 3 : 1}))).state,"Uncertain trend");
  assert.equal(predict(rows.map(r => ({...r,threshold:100}))).crossing,undefined);
  assert.equal(predict(rows.map(r => ({...r,value:2}))).state,"No crossing in window");
});

test("reviews cannot conceal missing evidence and replaced sources reopen review", () => {
  const asset = {id:"P1",procedures:[],files:[{filename:"a",size:1,assets:[],procedures:[],category:"Inspection",upload_date:"new",status:"partial"}]};
  const [procedure,service,index] = controls([asset],[{kind:"review",id:1,created:"",author:1,owner:"QA",note:"test",asset:"P1",state:"reviewed",
    source:"a",source_date:"old",due:"2000-01-01",check:"procedure"}]);
  assert.equal(procedure.stale,true);
  assert.equal(procedure.overdue,true);
  assert.equal(procedure.found,false);
  assert.equal(service.found,true);
  assert.equal(index.found,false);
});

test("surface reviewed lessons only, prioritizing matching assets", () => {
  const lesson = {kind:"lesson" as const,id:1,created:"",author:1,verified:true,source:"a",asset:"P1",title:"Vibration",finding:"Recorded",action:"Reviewed"};
  const rows = [lesson,{...lesson,asset:"P2"},{...lesson,kind:"analysis" as const,symptom:"",answer:"",citations:[]}];
  assert.deepEqual(relatedLessons(rows,"P1","vibration").map(r => r.asset),["P1","P2"]);
  assert.deepEqual(relatedLessons(rows,"P2","").map(r => r.asset),["P2"]);
});

test("removed assets remain auditable and changed PDF citations stay closed", () => {
  const old = {kind:"review" as const,id:2,created:"",author:1,state:"reviewed",owner:"QA",note:"test",due:"2026-01-01",asset:"Retired",check:"service" as const,source:"a.pdf",source_date:"first"};
  const rows = controls([], [old]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].asset.archived,true);
  assert.equal(rows[0].stale,true);
  assert.equal(sourceAvailable(old,[{filename:"a.pdf",upload_date:"second"}]),false);
  assert.equal(sourceAvailable(old,[{filename:"a.pdf",upload_date:"first"}]),true);
});
