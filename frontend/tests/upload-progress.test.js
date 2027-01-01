import test from "node:test";
import assert from "node:assert/strict";
import { transfer, pending, jobLabel } from "../src/upload.js";

test("transfer receipt remains pending until indexing completes", async t => {
  const events = [];
  class Request {
    upload = {};
    open(method, url) { assert.equal(url, "/uploads"); }
    setRequestHeader(key, value) { assert.equal(value, "Bearer demo"); }
    send(form) {
      assert.equal(form.get("files").name, "a.pdf");
      this.upload.onprogress({lengthComputable:true, loaded:1, total:4});
      this.status = 202;
      this.response = {results:[{id:"a",status:"queued"}]};
      this.onload();
      this.onloadend();
    }
  }
  globalThis.XMLHttpRequest = Request;
  t.after(() => { delete globalThis.XMLHttpRequest; });
  const response = await transfer("/uploads", [new File(["a"],"a.pdf")],
    {Authorization:"Bearer demo"}, () => {}, n => events.push(n));
  assert.deepEqual(events, [25]);
  assert.ok(pending(response.results[0]));
  assert.ok(pending({status:"running"}));
  assert.equal(jobLabel({status:"running",message:"Reading",percent:15}),"Reading · 15%");
  for (const status of ["indexed","duplicate","error","partial"]) assert.ok(!pending({status}));
});
