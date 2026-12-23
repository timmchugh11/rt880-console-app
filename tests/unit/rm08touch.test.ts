// src/lib/rm08touch.ts: the Ferrite Touch panel's address, access code and relay URL, which pages may reach it, and
// its refusals and close reasons (rm08remote main/web.c's words) put plainly.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  codeProblem,
  nativeTouchError,
  normaliseCode,
  parseAddress,
  shownAddress,
  touchBlocked,
  touchClosed,
  touchRefusal,
  touchPath,
  touchUrl,
  type TouchAddress,
} from "../../src/lib/rm08touch.ts";

const addr = (s: string) => {
  const a = parseAddress(s);
  if ("error" in a) throw new Error(a.error);
  return a;
};

test("addresses: a name, an IP, a port, IPv6, the panel's own link with its code", () => {
  assert.deepEqual(addr("rm08head.local"), { host: "rm08head.local", port: null, code: "" });
  assert.deepEqual(addr("  RM08HEAD.local  "), { host: "rm08head.local", port: null, code: "" });
  assert.deepEqual(addr("192.168.1.40:8080"), { host: "192.168.1.40", port: 8080, code: "" });
  assert.deepEqual(addr("192.168.1.40:80"), { host: "192.168.1.40", port: null, code: "" });
  assert.deepEqual(addr("http://192.168.1.40/"), { host: "192.168.1.40", port: null, code: "" });
  assert.deepEqual(addr("http://192.168.1.40/#t=k7mq-29xd"), { host: "192.168.1.40", port: null, code: "K7MQ-29XD" });
  assert.deepEqual(addr("ws://rm08head.local/bridge?token=X"), { host: "rm08head.local", port: null, code: "" });
  assert.deepEqual(addr("[fe80::1]:81"), { host: "fe80::1", port: 81, code: "" });
  assert.deepEqual(addr("fe80::1"), { host: "fe80::1", port: null, code: "" });
  for (const bad of ["", "   ", "rm08 head", "host:0", "host:99999", "[fe80::1"]) assert.ok("error" in parseAddress(bad), bad);
});

test("the address shown and logged has no code", () => {
  assert.equal(shownAddress(addr("http://192.168.1.40:81/#t=K7MQ29XD")), "192.168.1.40:81");
  assert.equal(shownAddress(addr("fe80::1")), "[fe80::1]");
});

test("access codes: either case, the dash and spaces optional", () => {
  assert.equal(normaliseCode("k7mq29xd"), "K7MQ-29XD");
  assert.equal(normaliseCode(" K7MQ - 29XD "), "K7MQ-29XD");
  assert.equal(normaliseCode("k7 mq 29 xd"), "K7MQ-29XD");
  assert.equal(normaliseCode(""), "");
  assert.equal(normaliseCode("abc"), "ABC"); // not the panel's shape: sent as typed, the panel judges
  assert.equal(codeProblem(""), "");
  assert.equal(codeProblem("k7mq-29xd"), "");
  assert.match(codeProblem("K7MQ-29X"), /8 letters and digits/);
  assert.match(codeProblem("K7MQ-29X!"), /8 letters and digits/);
});

test("the relay's URL: /bridge, the code in ?token= only when there is one", () => {
  const a: TouchAddress = { host: "rm08head.local", port: null, code: "" };
  assert.equal(touchUrl(a, ""), "ws://rm08head.local/bridge");
  assert.equal(touchUrl(a, "k7mq 29xd"), "ws://rm08head.local/bridge?token=K7MQ-29XD");
  // the path a found panel announced (its TXT `bridge=`); anything else is /bridge
  assert.equal(touchUrl(a, "", "/relay/v2"), "ws://rm08head.local/relay/v2");
  assert.equal(touchUrl(a, "K7MQ29XD", "/relay"), "ws://rm08head.local/relay?token=K7MQ-29XD");
  for (const bad of ["", "bridge", "/a?b", "/a b", "/x#y", null, undefined]) assert.equal(touchPath(bad), "/bridge", String(bad));
  assert.equal(touchUrl({ host: "fe80::1", port: 81, code: "" }, ""), "ws://[fe80::1]:81/bridge");
  assert.equal(touchUrl({ host: "10.0.0.2", port: 8080, code: "" }, "a&b"), "ws://10.0.0.2:8080/bridge?token=A%26B");
});

test("which pages can reach a panel: the desktop app and a Console on localhost; never https or a file", () => {
  assert.equal(touchBlocked({ protocol: "https:", hostname: "ferritefw.dev" }, true), "");
  assert.equal(touchBlocked({ protocol: "http:", hostname: "localhost" }, false), "");
  assert.equal(touchBlocked({ protocol: "http:", hostname: "127.0.0.1" }, false), "");
  assert.equal(touchBlocked({ protocol: "http:", hostname: "[::1]" }, false), "");
  assert.match(touchBlocked({ protocol: "https:", hostname: "ferritefw.dev" }, false), /needs the desktop app/);
  assert.match(touchBlocked({ protocol: "https:", hostname: "localhost" }, false), /needs the desktop app/);
  assert.match(touchBlocked({ protocol: "http:", hostname: "192.168.1.5" }, false), /needs the desktop app/);
  assert.match(touchBlocked({ protocol: "file:", hostname: "" }, false), /needs the desktop app/);
});

test("the panel's refusals in Console's words", () => {
  assert.equal(touchRefusal("another Console (192.168.1.20) has the radio", true), "Another Console (192.168.1.20) has the radio. Disconnect it there first.");
  assert.match(touchRefusal("no radio on the head's USB", false), /^No radio on the panel's USB\./);
  assert.match(touchRefusal("the panel's access code is needed in ?token=", false), /asks for its access code/);
  assert.match(touchRefusal("the panel's access code is needed in ?token=", true), /didn't take that access code/);
  assert.match(touchRefusal("the radio isn't free", false), /couldn't hand the radio over/);
  assert.match(touchRefusal("only pages from localhost (Console) may use the relay", false), /desktop app or from Console run on this computer/);
  assert.equal(touchRefusal("something new", false), "The panel said no: something new");
});

test("the panel's close reasons, and the desktop shell's errors", () => {
  assert.match(touchClosed("the radio left USB"), /left the panel's USB/);
  assert.match(touchClosed("closed: the report didn't reach the radio"), /couldn't pass Console's data/);
  assert.equal(touchClosed(""), "The panel closed the connection.");
  assert.equal(nativeTouchError("refused: another Console (10.0.0.3) has the radio", "rm08head.local", false), "Another Console (10.0.0.3) has the radio. Disconnect it there first.");
  assert.match(nativeTouchError("unreachable: rm08head.local didn't answer (timed out)", "rm08head.local", false), /^No answer from a Ferrite Touch panel at rm08head\.local\./);
  assert.match(nativeTouchError("closed: the panel closed the connection", "x", false), /closed the connection/);
});
