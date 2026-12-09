import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "scripts",
);

/// The script's source with `//` comments removed, so a comment inside a call's argument list
/// is never read as part of an argument. Only a `//` at the start of a line or after
/// whitespace is a comment here, which leaves `https://` inside a string alone.
function scriptSource(command: string): string {
  return readFileSync(path.join(SCRIPTS_DIR, `${command}.ts`), "utf8").replace(
    /(^|\s)\/\/[^\n]*/g,
    "$1",
  );
}

/// Every call in a script that can hand a transaction to the signer, with its full argument
/// text, found by matching parentheses from the opening one. Deliberately wide: a contract
/// write reached through `.write.` or a destructured `write.`, `writeContract`, `deployContract`,
/// `sendTransaction`, and `sendDeploymentTransaction`, whatever object they are called on.
function signingCalls(source: string): string[] {
  return callsMatching(
    source,
    /\b(write\.\w+|writeContract|deployContract|sendTransaction|sendDeploymentTransaction)\s*\(/g,
  );
}

/// Splits `text` at the commas that are not nested inside (), [], or {}.
function topLevelParts(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of text) {
    if ("([{".includes(character)) depth += 1;
    if (")]}".includes(character)) depth -= 1;
    if (character === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }
  parts.push(current.trim());
  return parts.filter((part) => part !== "");
}

const FEE_KEYS = /^(gas|gasPrice|maxFeePerGas|maxPriorityFeePerGas|type)\s*[:,]?/;

/// Whether a signing call carries the resolved fields WHOLE, and last: its final argument is
/// either `fields` itself or an object literal whose final element is `...fields`, with no fee
/// key written anywhere in it. `{ gas: fields.gas }` fails, because it drops both fee fields
/// and hardhat would quietly fill them from the endpoint; so does `{ ...fields, maxFeePerGas:
/// undefined }`, and so does a write with no options at all.
function carriesFieldsLast(call: string): boolean {
  const open = call.indexOf("(");
  const last = topLevelParts(call.slice(open + 1, -1)).at(-1);
  if (last === "fields") return true;
  if (last === undefined || !last.startsWith("{") || !last.endsWith("}")) return false;
  const elements = topLevelParts(last.slice(1, -1));
  return elements.at(-1) === "...fields" && !elements.some((element) => FEE_KEYS.test(element));
}

/// Every call whose opening matches `opener` (which must end at the opening parenthesis), with
/// its full argument text.
function callsMatching(source: string, opener: RegExp): string[] {
  const calls: string[] = [];
  for (const match of source.matchAll(opener)) {
    let depth = 0;
    const start = match.index + match[0].length - 1;
    for (let i = start; i < source.length; ++i) {
      if (source[i] === "(") depth += 1;
      if (source[i] === ")") depth -= 1;
      if (depth === 0) {
        calls.push(source.slice(match.index, i + 1));
        break;
      }
    }
  }
  return calls;
}

/// Every command that composes a transaction, and the label each one passes.
const commands = readdirSync(SCRIPTS_DIR)
  .filter((entry) => entry.endsWith(".ts") && entry !== "status.ts")
  .map((entry) => path.basename(entry, ".ts"));

/// A structural scan of the script sources rather than a run of each command.
///
/// The choice is deliberate and it is about cost. Driving all eleven commands end to end for
/// this one property would mean building eleven chain states — the sweep needs a topped-up
/// pool, the exit needs an eligible validator — for a claim that is settled by whether one
/// call is present in one file. `test-e2e/Commands.e2e.ts` already drives each of these
/// commands for real and asserts the fee line, the signed fields, and the `--no-compile`
/// refusal on the ones it reaches; what that suite does not have is a reason to fail when the
/// wiring disappears from a command it happens not to cover. This does.
///
/// The limitation, stated rather than hidden: source text is not behavior. A call present but
/// unreachable would pass here. The e2e suite is what establishes the calls actually fire; the
/// job of this file is to make deleting one from ANY command fail the suite.
describe("transacting-command wiring", function () {
  for (const command of commands) {
    it(`${command} passes complete gas and fee fields to every write`, function () {
      // And every write carries them, whole and last. A write that drops a field is one the
      // Ledger plugin refuses, and on the keystore path one hardhat fills from the endpoint
      // with a number nobody was shown.
      const calls = signingCalls(scriptSource(command));
      assert.ok(calls.length > 0, `scripts/${command}.ts has no signing call this scan recognises`);
      for (const call of calls) {
        assert.ok(
          carriesFieldsLast(call),
          `scripts/${command}.ts sends a transaction without the whole resolved fields as its ` +
            `last options: ${call}`,
        );
      }
    });

    it(`${command} passes its own label to resolveSigningWallet`, function () {
      // The signer is chosen by `resolveSigningWallet` and nowhere else. `getWalletClients()`
      // taken positionally, or a contract or deployment helper left to hardhat-viem's default
      // wallet, is the first account `eth_accounts` lists — on the Ledger path, the node's.
      const calls = callsMatching(scriptSource(command), /\bresolveSigningWallet\s*\(/g);
      assert.ok(calls.length > 0, `scripts/${command}.ts does not call resolveSigningWallet`);
      // The label is part of the assertion. Every one of these lines is copied from a sibling
      // script, and a fee line or a refusal printed under another command's name is a message
      // that names the wrong command at the moment an operator is reading it hardest.
      for (const call of calls) {
        const args = topLevelParts(call.slice(call.indexOf("(") + 1, -1));
        assert.equal(args[1], JSON.stringify(command), call);
      }
    });
  }
});
