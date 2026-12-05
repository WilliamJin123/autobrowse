// Ported from careers test/places.test.mjs (2026-12-05).
import assert from "node:assert/strict";
import { test } from "vitest";
import { prefsOf, resolve } from "./answers.js";

const prefs = prefsOf({
  places: [
    "new york|\\bnyc?\\b|manhattan",
    "san francisco|\\bsf\\b|bay area",
    "toronto",
    "austin|texas|\\btx\\b|\\batx\\b|dallas|houston",
    "palo alto",
    "remote|anywhere",
  ],
});
const r = (opts, many) => resolve("PLACES | Yes", opts, "US", many, prefs);
test("an open-to-all option wins", () =>
  assert.equal(
    r(["ATX only", "ATX, NPB, NYC (open to all)", "NYC only"]),
    "ATX, NPB, NYC (open to all)",
  ));
test("a short list ticks every city", () =>
  assert.equal(r(["New York, NY", "San Francisco, CA"], true), "New York, NY; San Francisco, CA"));
test("a long list ticks only preferred cities", () =>
  assert.equal(
    r(["Seattle", "Austin, TX", "Chicago", "New York", "Boston"], true),
    "Austin, TX; New York",
  ));
test("one pick: the city order", () =>
  assert.equal(r(["Palo Alto", "Toronto", "Austin"]), "Toronto"));
test("no preferred city in a long list: falls through", () =>
  assert.equal(r(["Seattle", "Chicago", "Boston", "Denver"]), null));
test("yes/no falls through to Yes", () => assert.equal(r(["Yes", "No"]), "Yes"));
test("no places in the profile: a long list falls through", () =>
  assert.equal(
    resolve("PLACES", ["Seattle", "Austin, TX", "Chicago", "New York"], "US", false),
    null,
  ));
