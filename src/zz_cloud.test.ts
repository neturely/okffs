import { test } from "node:test";
test("cloud test deliberate failure", () => { throw new Error("deliberate cloud test failure"); });
