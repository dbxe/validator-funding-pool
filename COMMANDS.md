# Commands

How to run a pool from deployment to the last claim, and what to do when a step fails. [`README.md`](README.md) explains what the pool does and what it promises. This document assumes you already have this repository, access to an Ethereum execution node and beacon node, and (as operator) a running validator setup.

| Who | Commands |
| --- | --- |
| Operator | `deploy`, `commit-predeposit`, `open-funding-attempt`, `top-up`, `deploy-forwarder` |
| Each participant, operator included | `fund` (the operator only if their target is above 1 ETH), `refund`, `claim`, `request-exit` |
| Anyone | `close-expired-funding-attempt`, `sweep`, `status` |

## Setup

Use Node 24 (`.nvmrc`; `nvm use` selects it).

```bash
npm ci
npm run build
```

`npm ci` installs exactly the versions in `package-lock.json`, the ones the release was tested with.

## Settings every command reads

Set these as environment variables, with `export` or in front of the command; `.env.example` lists the common ones. `RPC_URL` and `PRIVATE_KEY` can come from the encrypted keystore instead (see "Signing").

- `RPC_URL`: an execution-layer node. Required everywhere.
- `BEACON_NODE_URL`: a beacon node's REST API. Required by `commit-predeposit`, `fund` and `top-up`; strongly recommended for `request-exit`. A path in the URL (`https://host/some/prefix`) is kept.
- `EXPECTED_CHAIN_ID=1` on mainnet. The connection then refuses an endpoint on any other chain (`HHE708`) before anything is composed. Unset, nothing checks the chain this way.
- `EXPECTED_SIGNER`: the address you mean to sign with. The command refuses to sign with any other. Every command that signs prints the signing address either way.
- `DEPLOYMENT_FILE` (default `deployments/latest.json`): the deployment record, which says which pool every check is about. Every command but `deploy` reads it and prints its path. Set `EXPECTED_POOL` to the pool's address and every command refuses a record naming any other pool; `fund` checks it again just before signing.
- `DEPOSIT_DATA_FILE` (default `deposit-data.json`): the deposit data. `commit-predeposit` commits the validator it names; `fund`, `top-up` and `request-exit` check it against what the pool committed. Each prints its path.

Numbers (amounts, fees, windows, targets) are plain decimal integers: no `0x`, sign, leading zeros or separators.

Use `https://` for both endpoints unless the node is on your own machine. Over plain `http://` to another host, anyone on the network path can do what a dishonest endpoint can. Use nodes you run or trust.

Mainnet defaults: deposit contract `0x00000000219ab540356cBB839Cbe05303d7705Fa`, EIP-7002 exit-request contract `0x00000961Ef480Eb55e80D19ad83579A64c007002`. On mainnet the commands also require both contracts' code to match pinned hashes. On another chain, pass `DEPOSIT_CONTRACT` and `WITHDRAWAL_REQUEST_PREDEPLOY` to `deploy`, and set `GENESIS_FORK_VERSION` to that chain's value; without it, the commands warn and use whatever fork version the beacon node reports. Expect a warning there that the system contracts are not pinned.

## Signing

On mainnet use a Ledger, or failing that the encrypted keystore. `PRIVATE_KEY` in the environment is for test networks: it is plain text in your shell and every child process.

### Ledger

Install and open the Ethereum app, unlock the device, and turn on blind signing in the app's settings: every command except a plain-transfer `fund` needs it. Set `LEDGER_ADDRESS` and run the `:ledger` form of the command:

```bash
RPC_URL=https://... BEACON_NODE_URL=https://... EXPECTED_CHAIN_ID=1 \
LEDGER_ADDRESS=0xYourLedgerAccount npm run fund:ledger
```

Every command that sends a transaction has a `:ledger` form. `status` signs nothing and needs no key: run plain `npm run status`. Before your first mainnet transaction, run the same steps once on a test network with the device: the test suite never drives a real Ledger.

The first run with a new address is slow: the Hardhat Ledger plugin asks the device for `m/44'/60'/<i>'/0/0`, `i` from 0 to 20, until it finds `LEDGER_ADDRESS`, then caches the path. An account on another scheme, such as `m/44'/60'/0'/<i>`, is not found; set `ledgerOptions.derivationFunction` on the `ledger` network in `hardhat.config.ts`. **Delete the cache whenever you change device or seed**, or the plugin signs with a different key at the cached path. The cache is `ledger/accounts.json` in Hardhat's config directory: `~/Library/Preferences/hardhat-nodejs` on macOS, `${XDG_CONFIG_HOME:-~/.config}/hardhat-nodejs` on Linux, `%APPDATA%\hardhat-nodejs\Config` on Windows. Every command checks the mined transaction's sender and fails loudly on a mismatch, but by then it is on chain.

The signer is always the account equal to `LEDGER_ADDRESS`, even if your node exposes unlocked accounts of its own.

### Encrypted keystore

```bash
npx hardhat keystore set RPC_URL
npx hardhat keystore set PRIVATE_KEY
```

Values are encrypted with a password and stored outside the repository (`npx hardhat keystore path`). **The environment wins over the keystore, silently**, even an empty `PRIVATE_KEY=`. Before a mainnet command, in the shell that runs it:

```bash
unset PRIVATE_KEY RPC_URL
npx hardhat keystore get RPC_URL       # confirm both hold what you expect
npx hardhat keystore get PRIVATE_KEY
```

Setting `EXPECTED_SIGNER` catches a forgotten `PRIVATE_KEY`. The keystore is ignored under CI. It protects the key at rest, not on a compromised machine.

### What you approve

| Command | Device shows |
| --- | --- |
| `fund` as a plain transfer (default on Ledger) | Everything: pool address and amount |
| `fund` with `FUND_VIA_TRANSFER=0` | Pool address and amount; the call itself is blind |
| `commit-predeposit` | Pool address, 1 ETH; blind |
| `request-exit` | Pool address and `MAX_FEE_WEI`, the most you pay to the exit-request contract; the unused part comes back in the same transaction; blind |
| `claim`, `refund`, `open-funding-attempt`, `top-up`, `close-expired-funding-attempt` | Pool address, 0 ETH (the transaction carries none; a payout is sent back by the pool); blind |
| `sweep` | Forwarder address, 0 ETH; blind |
| `deploy`, `deploy-forwarder` | No destination at all, only creation code; blind. Check the result afterwards (step 1). |

Every transaction also shows its fee. Before signing, each command prints the gas and fee fields it will sign, taken from your endpoint: `eth_estimateGas` plus a 20% margin for the gas limit, and `eth_feeHistory` for the fees. On a Ledger, compare them with the fee the device shows. Nothing caps the fee, so an endpoint that inflates fees makes you pay them. If the gas estimate fails, nothing is sent; the message shows a contract error when the transaction would revert, otherwise an endpoint error.

**Redirected payouts.** With `RECIPIENT` unset or equal to the signing account, `claim` and `refund` pay the signing account through `claim()` / `refund()`, and calldata carries no address. With `RECIPIENT` set to another address (not zero, not the pool) they call `claimTo` / `refundTo`, and the device shows the pool, not the recipient. A compromised computer could substitute its own address. Redirect only when the signing account cannot receive ETH. Before approving, compare the printed `claim recipient:` / `refund recipient:` line with the address as the receiving wallet itself shows it, on a device other than the computer running the command. That catches a wrong `RECIPIENT`, not a compromised computer, which can print whatever it likes. Afterwards the command checks the pool's own event in the receipt and fails, naming both addresses, if the ETH went elsewhere. By then the ETH has moved. The printed amount is what is due now; the transaction pays what is due when it is mined, which can be more.

## The lifecycle

Examples are for mainnet with a Ledger; drop `:ledger` and set `PRIVATE_KEY` on a test network. Assume `RPC_URL`, `BEACON_NODE_URL`, `EXPECTED_CHAIN_ID=1`, `LEDGER_ADDRESS` and, once you have them, `EXPECTED_POOL` and `EXPECTED_SIGNER` are exported. Run `npm run status` at any point to see the pool's state, every current participant's target, funding, refund, share, claimed and claimable amounts, the exit-request count, and the forwarder's balance.

### 1. Deploy the pool (operator)

```bash
FUNDING_WINDOW_SECONDS=172800 npm run deploy:ledger
```

- `FUNDING_WINDOW_SECONDS` is required, from `3600` (an hour) to `31536000` (a year). It is the deadline every funding attempt will get, and it can never be changed: the only way to change it is a new pool, and abandoning this one after the predeposit loses that 1 ETH. Keep it short: if a listed person never funds, everyone else's ETH is stuck until it passes.
- `OPERATOR` defaults to the deploying account.
- Unset `EXPECTED_POOL` first. If it is set, `deploy` still deploys, then refuses to write the record, so the record of the pool you already have is never overwritten. The unrecorded new pool holds nothing; abandon it.

It writes the deployment record (`deployments/latest.json` unless `DEPLOYMENT_FILE` says otherwise) and prints the pool address, operator, funding window and withdrawal credentials. The device could not show what you deployed, so before giving anyone the address:

- compare the printed operator and funding window with what you intended; on mainnet the command has already checked the two system contracts against pinned values, and the deployed code against your build;
- look the pool address up on [Sourcify](https://sourcify.dev) for Ethereum mainnet. It should show a match for `ValidatorFundingPool`; if it shows none, submit the source there first.

Then give every participant the pool address and the deployment record file. They put the file at `deployments/latest.json` (or point `DEPLOYMENT_FILE` at it) and set `EXPECTED_POOL` to the address, which they should also confirm with you by a separate channel.

The commands compile before they run and check the pool against that build, using the default build profile unless you add `-- --build-profile production`. Every later command, by everyone, must use the profile `deploy` used, so tell participants which; the match line names the profile.

### 2. Make the deposit data (operator)

With your validator key tool, generate a **new** key and two deposits for it, both with the pool's address as the withdrawal address (`0x01` credentials), on mainnet: run it once for `1000000000` Gwei (1 ETH) and once, with the same key, for `31000000000` Gwei (31 ETH). The tool must support partial deposits to an execution-address (`0x01`) credential. Merge the two entries into one file in the standard `deposit_data-*.json` format, by default `deposit-data.json` (git ignores it). The file is public by design: give it to every participant. Keep the key's mnemonic and keystores private.

### 3. Commit the validator and predeposit 1 ETH (operator)

```bash
EXPECTED_PUBKEY=0x<the 48-byte validator pubkey> npm run commit-predeposit:ledger
```

This is permanent: the pubkey in the file becomes the pool's only validator. With `EXPECTED_PUBKEY` set the command refuses a file naming any other key; without it, it prints the key and warns that nothing independent checked it. It checks both entries (amounts, the pool's credentials, roots, BLS signatures against mainnet's genesis fork version) and the optional `DEPOSIT_NETWORK_NAME` against the file's `network_name`. It refuses if the beacon chain already knows the key, and also if the beacon node does not answer the lookup properly (a wrong URL or path looks like that). Then it sends the 1 ETH.

### 4. Wait for the beacon chain

Do not open funding until a **finalized** beacon state shows the validator with the pool's withdrawal credentials:

```bash
curl -s "$BEACON_NODE_URL/eth/v1/beacon/states/finalized/validators/0x<pubkey>"
```

Read `data.validator.withdrawal_credentials`: it must equal the credentials `deploy` printed. `data.status` is normally `pending_initialized` or `pending_queued` at this stage. A "not found" (HTTP 404) answer means the beacon chain has not processed the deposit yet, or this node does not have that state; check the node is synced before you keep waiting. `fund` and `top-up` refuse until this is true.

### 5. Open a funding attempt (operator)

```bash
PARTICIPANTS=0xOperator,0xAlice,0xBob \
FUNDING_TARGETS_GWEI=16000000000,8000000000,8000000000 \
npm run open-funding-attempt:ledger
```

- Targets are final shares in Gwei, in the same order as the addresses, totalling exactly `32000000000`. The operator must be listed, with at least `1000000000`; their 1 ETH predeposit counts toward it. At most 32 distinct addresses, none zero, every target above zero.
- A solo attempt is written out: `PARTICIPANTS=<operator> FUNDING_TARGETS_GWEI=32000000000`.
- Each address should be able to receive ETH. If one cannot, that person must claim and refund to another address later.
- The command prints the deadline. Do not set `FUNDING_WINDOW_SECONDS` here; the command refuses it.
- Only one attempt can be open, and it cannot be edited. A mistake in the list costs a whole funding window: let the deadline pass, close it (see "If the deadline passes"), and open a new one.

Then tell every participant the attempt number (`status` shows it), their target, the operator's target and the deadline, so they can pin them in step 6.

### 6. Fund (each participant)

```bash
EXPECTED_FUNDING_ATTEMPT=1 EXPECTED_MY_TARGET_GWEI=8000000000 \
EXPECTED_OPERATOR_TARGET_GWEI=16000000000 npm run fund:ledger
```

`fund` checks the deployment, your deposit-data file against the pool's commitment, and the beacon chain. It then prints a review: the attempt, the deadline, every participant's target, funding and refund, and the operator's target with its percentage. It sends your whole remaining allocation unless `AMOUNT_WEI` says less. Just before asking the device to sign, it re-reads the pool and the beacon chain, and refuses if the attempt, the deadline, your remaining allocation or the validator moved. After mining it requires the pool's own `ParticipantFunded` event for exactly what you sent. `status` then shows your funded amount.

The optional pins make it refuse anything other than what you agreed, at the review and again just before signing: `EXPECTED_FUNDING_ATTEMPT`, `EXPECTED_MY_TARGET_GWEI`, `EXPECTED_OPERATOR_TARGET_GWEI`, and `EXPECTED_DEADLINE_BEFORE` (a Unix time the deadline must not exceed). Check the other participants in the review yourself. `DEPOSIT_NETWORK_NAME` also works here, checked once against the file.

**Plain transfer or `fund()`.** On a Ledger, `fund` sends a plain transfer by default, because that is the one transaction the device shows in full. A plain transfer that lands after the top-up is kept as proceeds instead of being refused; see the late-transfer example in [`README.md`](README.md). `FUND_VIA_TRANSFER=0` sends a `fund()` call instead, which the contract refuses after the top-up, so the ETH stays with you. Use it when you do not fully trust `RPC_URL` to be current. `FUND_VIA_TRANSFER=1` forces the plain transfer. Decide on each run; do not export it.

**Rules for sending:**

- Run `fund` once. If anything goes wrong after you approved on the device, read "If a command fails after you approved it" before running it again.
- Give it a fee that confirms well before the deadline.
- Approve on the device promptly. The last checks run before the device asks you, and nothing re-checks while it waits.

**Extra balance on the validator.** Anyone can deposit to the validator's key. If the beacon chain shows more than 1 ETH, `fund` and `top-up` explain why that does not affect custody and ask you to type the exact balance in Gwei. Every other check still applies. Afterwards the command reads the beacon state again and refuses if the balance changed. This needs a terminal: over a pipe, cron or CI the command refuses. Once such deposits bring the validator to 32 ETH, both commands refuse for good; see "When something fails".

### 7. Top up (operator)

```bash
npm run top-up:ledger
```

Possible once exactly 31 ETH is funded and before the deadline. It makes the same beacon checks as `fund`, re-reads them just before signing, and sends the 31 ETH deposit. Shares are final from this point.

### 8. Claim and exit

- **Claim:** `npm run claim:ledger` pays your share of what has arrived. It sends nothing when there is nothing to claim.
- **Rewards from proposals (optional, group decision):** first confirm with the relays and builders the validator uses that they pay a contract fee recipient. After the top-up, `npm run deploy-forwarder:ledger` deploys the forwarder, checks its code against this repository's build, and records it. Then set the validator client's `fee_recipient` to the printed address (never before the top-up). After the first proposal, check on a block explorer that the block's fees were paid to the forwarder; `status` shows its pending balance. Anyone can then run `npm run sweep:ledger` (the forwarder's `sweep`) to move that balance into the pool; `sweep` refuses a forwarder whose code is not this repository's build. Set `EXPECTED_FORWARDER` to pin the recorded address. To replace the forwarder, unset it, deploy again, and change `fee_recipient` too.
- **Exit:**

  ```bash
  npm run request-exit:ledger
  ```

  The operator or any credited participant can run it. With `BEACON_NODE_URL` set it refuses a validator that consensus would ignore: slashed, already exiting, not active, or active for less than 256 epochs (about 27 hours). If your beacon node is down, unset `BEACON_NODE_URL`: the command then warns and sends anyway (a set but unreachable URL fails instead). It checks the deposit-data file against the committed key: a missing or unreadable file only warns, but a file naming another validator is refused. `MAX_FEE_WEI` is the most you will pay the exit-request contract, on top of gas; it defaults to twice the current fee, and only the live fee is charged. If someone floods the exit queue the fee can jump for an hour or more: read the fee the command prints and set `MAX_FEE_WEI` to what you are willing to pay. A cap below the current fee is refused before signing.

  A mined request is not an exit. Check the validator on the beacon chain:

  ```bash
  curl -s "$BEACON_NODE_URL/eth/v1/beacon/states/head/validators/0x<pubkey>"
  ```

  `data.validator.exit_epoch` shows an epoch other than `18446744073709551615` once consensus has accepted the request. A request that consensus drops never changes it, and nothing on the execution layer tells the two apart: the transaction succeeds and the fee is spent either way. The other route is the operator's own exit message, signed by the validator key with the validator client's tools and sent to a beacon node; it costs no fee. Either way, the ETH then takes days to arrive (timeline in [`README.md`](README.md)). Claim once `status` shows it claimable.

### If the deadline passes

```bash
npm run close-expired-funding-attempt:ledger   # anyone, after the deadline
npm run refund:ledger                          # each person with a refund
```

Closing turns everything sent in the attempt into refunds (not the operator's 1 ETH predeposit, which stays with the validator). Refunds can be withdrawn at any time, now or later, and are not carried into the next attempt: to take part again, fund again. The new attempt repeats steps 5 to 7 (open, fund, top-up) under a new attempt number, which participants pin afresh; steps 1 to 4 are not repeated. `status` lists refunds only for people in the current attempt; pass `REFUND_PARTICIPANTS=0x...,0x...` to see others.

## When something fails

A command that fails exits `1` and prints `FATAL: <command> did not complete.`, then the cause, with the contract's error name (for example `FundingStillOpen()`) under it when there is one. `DEBUG=1` prints the complete error object instead. A command that fails before you approve on the device has sent nothing.

### If a command fails after you approved it

The transaction may still be pending or even mined. Before running anything again, find out: run `npm run status`, and look up the signing account's latest transactions on a block explorer.

- **Pending:** wait for it. To speed it up, replace it from a wallet at the same nonce with the same destination, amount and data and a higher fee; this repository has no replace command. Anything else at that nonce, such as a cancellation, makes the command report the original as failed.
- **Mined:** do not repeat it. Check the result in `status`.
- **Never sent:** run the command again.

Never re-run `fund` while its first transaction may be pending: both could land, and a second plain transfer after the top-up becomes proceeds. Re-running any other command while the first is pending costs at most the gas of a reverted transaction.

### Messages

| You see | What it means | What to do |
| --- | --- | --- |
| `eth_estimateGas failed` with `NotOperator()` | An operator-only command from another account | Run it from the operator's account. |
| `eth_estimateGas failed` with `FundingStillOpen()` | Closing before the deadline | Wait until the deadline has passed. |
| `FundingClosed()`, `Funding deadline ... has passed` | Too late for this attempt | Close it, take refunds, open a new attempt. |
| `FundingCapExceeded()`, `No remaining funding cap`, `AMOUNT_WEI exceeds remaining cap` | More than your remaining allocation | Run `status`; fund at most what remains. |
| `FundingIncomplete()` at `top-up` | Not exactly 31 ETH funded yet | Wait for everyone to fund. |
| `InvalidState()` | The pool is not in the stage that command needs | Run `status` to see the stage. |
| `InvalidRecipient()` | `RECIPIENT` is zero or the pool | Use another address. |
| `HHE708` | The endpoint is on a different chain than `EXPECTED_CHAIN_ID` | Fix `RPC_URL`. |
| `beacon node is syncing`, `is optimistic`, `reports execution layer offline`, `does not match deployment chainId`, a request timeout or a malformed field | The beacon node cannot be relied on right now | Wait for it to sync, or use another beacon node. |
| `does not run the code this checkout builds` | The pool's code is not this repository's build | Do not send ETH. If it was deployed with the other build profile, re-run with `-- --build-profile production` added, or removed if you already had it. |
| `... != EXPECTED_POOL`, `EXPECTED_SIGNER`, `EXPECTED_PUBKEY`, other pins | A declared value does not match | Find out which side is wrong before changing either. |
| `requires an interactive typed confirmation, but stdin is not a TTY` | Extra validator balance needs a person | Run the command in a terminal. |
| `balance changed`, `Funding attempt changed` | State moved while you were deciding | Re-run and read the new values. |
| A beacon field `is not FAR_FUTURE_EPOCH`, `is slashed`, `withdrawal_credentials ... != pool` | The validator is not a fresh predeposit bound to this pool | Do not fund. If `activation_eligibility_epoch` is set because strangers' deposits brought it to 32 ETH, the top-up is closed for good: let the deadline pass, close, and refund. |
| Receipt shows `EthReceivedViaCall` instead of `ParticipantFunded` | Your transfer landed after the top-up and became proceeds | Send nothing else. Run `status`; you can claim back your share of it, if you have one. |
| Mined transaction `reverted`, `replaced`, `cancelled`, or sender mismatch | The chain did not do what you signed, or the wrong key signed | Run `status` before anything else. On a sender mismatch, delete the Ledger cache. |
| `eth_estimateGas failed` at `sweep` | Read the error under it: `EmptyBalance()` means nothing to sweep; `SweepFailed()` means the pool refused the ETH because it is not topped up yet | Sweep after the top-up, once there is a balance. |
| `Swept` amount or pool balance short after `sweep` | The forwarder's ETH may not all have reached the pool | Run `status` and reconcile before sweeping again. |
| `status` prints a forwarder warning | The recorded forwarder failed its check | `refund`, `claim` and `request-exit` do not read the forwarder. Do not point `fee_recipient` at it until resolved. If the warning is about `EXPECTED_FORWARDER`, that pin stops every other command: correct or unset it. |
| A system-contract code hash does not match | The endpoint or deployment record is wrong, or a fork replaced the exit-request contract | Check `RPC_URL` and `DEPLOYMENT_FILE`. If a fork is the cause, the pins must be updated (see "For maintainers"). |

**When the commands cannot run at all,** the contract still can. Call it directly from any wallet or block-explorer interface that can call the verified pool: `refund()`, `claim()`, `refundTo(address)` / `claimTo(address)` from the same account when it cannot receive ETH, `closeExpiredFundingAttempt()`, or `requestExit(maxFee)` with both `maxFee` and the value at least `currentExitRequestFee()` (the unused value is sent back to the caller). Nothing checks the beacon chain for you then.

## Reconciling with the chain

`status` prints the pool's balance, totals, and per-participant numbers. The pool also emits events: `ParticipantFunded`, `RefundCredited` (when an attempt is closed), `Refunded`, `Claimed`, `ExitRequestSubmitted`, `FundingAttemptOpened` / `Closed`, `ValidatorPredeposited`, `ValidatorTopUpSubmitted`, and `EthReceivedViaCall` (ETH sent to the pool after the top-up). An `AccountingSnapshot` follows the predeposit, each funding, opening, closing, top-up, refund and claim.

Events are not the whole ledger; entitlements come from the balance. ETH can arrive with no event at all: consensus withdrawals (rewards and the exited balance), priority fees of blocks that name the pool as fee recipient, ETH forced into the contract, and withdrawals from any other validator someone creates with the pool's credentials.

## Variable reference

| Variable | Used by | Meaning |
| --- | --- | --- |
| `RPC_URL` | all | Execution-layer endpoint |
| `BEACON_NODE_URL` | `commit-predeposit`, `fund`, `top-up` (required); `request-exit` (optional) | Beacon REST endpoint |
| `EXPECTED_CHAIN_ID` | all | Chain the connection must be on; `1` for mainnet |
| `PRIVATE_KEY` | non-`:ledger` writes | Signing key, from the environment or the keystore; test networks only |
| `LEDGER_ADDRESS` | `:ledger` commands | Device account to sign with |
| `EXPECTED_SIGNER` | all writes | Refuse any other signing address |
| `DEPLOYMENT_FILE` | all | Deployment record; default `deployments/latest.json` |
| `EXPECTED_POOL` | all | Refuse a record naming any other pool; on `deploy`, refuse to record the new pool |
| `EXPECTED_FORWARDER` | all but `deploy` | Refuse a record naming any other forwarder, or none; on `deploy-forwarder`, refuse to deploy; in `status`, warn only |
| `DEPOSIT_DATA_FILE` | `commit-predeposit`, `fund`, `top-up`, `request-exit` | Deposit data; default `deposit-data.json` |
| `DEPOSIT_NETWORK_NAME` | `commit-predeposit`, `fund` | Refuse a deposit file whose `network_name` differs |
| `FUNDING_WINDOW_SECONDS` | `deploy` (required) | Permanent funding window, 3600 to 31536000 |
| `OPERATOR` | `deploy` | Operator address; default the deployer |
| `DEPOSIT_CONTRACT`, `WITHDRAWAL_REQUEST_PREDEPLOY` | `deploy` | System contracts; default mainnet's |
| `GENESIS_FORK_VERSION` | deposit-data checks | Fork version on a chain the repository does not pin; cannot override mainnet |
| `EXPECTED_PUBKEY` | `commit-predeposit` | Refuse a deposit file naming any other validator |
| `PARTICIPANTS`, `FUNDING_TARGETS_GWEI` | `open-funding-attempt` (required) | Addresses and final shares in Gwei, same order |
| `AMOUNT_WEI` | `fund` | Fund less than your whole remaining allocation |
| `FUND_VIA_TRANSFER` | `fund` | `1` plain transfer, `0` `fund()` call; default transfer on Ledger, call elsewhere |
| `EXPECTED_FUNDING_ATTEMPT`, `EXPECTED_MY_TARGET_GWEI`, `EXPECTED_OPERATOR_TARGET_GWEI`, `EXPECTED_DEADLINE_BEFORE` | `fund` | Refuse anything other than what you agreed |
| `RECIPIENT` | `claim`, `refund` | Pay another address; see "Redirected payouts" |
| `MAX_FEE_WEI` | `request-exit` | Most you pay the exit-request contract; default twice the current fee |
| `REFUND_PARTICIPANTS` | `status` | Extra addresses to show refunds for |
| `DEBUG` | all | `1` prints the full error object |

## For maintainers

**Tests.** If you change anything in `scripts/`, run `npm test` and `npm run test:e2e` first; `npm run test:prod` runs the unit suite with the optimized build. `test:e2e` takes a minute or two and runs every command (the non-`:ledger` form) as a real process against a local chain and a mock beacon node. It does not cover a real Ledger, a real mempool race, or a forwarder receiving rewards from a live validator. To update a dependency, use `npm install` and commit the new lockfile with the change.

**After a fork changes a system contract.** Re-derive the new code rather than copying what the chain now reports: take it from the go-ethereum release that ships the fork (the allocation in `cmd/devp2p/internal/ethtest/testdata/genesis.json`), hash it locally, and confirm the live chain agrees. Then update `CANONICAL_SYSTEM_CONTRACTS` in `scripts/lib/common.ts`, `withdrawalRequestPredeployCodeHash` in the deployment record, `runtimeBytecode`, `expectedRuntimeCodeHash` and `expectedRuntimeByteLength` in `test-e2e/fixtures/withdrawal-request-predeploy.json`, and the matching value in `test-e2e/local-chain.ts`. `npm test` fails if the constants disagree; `npm run test:e2e` fails if the fixture's code does not match its hash.
