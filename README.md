# Validator Funding Pool

A contract that lets a few people who know each other fund one 32 ETH Ethereum validator together. One of them, the **operator**, runs the validator and puts in the first 1 ETH; the group, the operator included, then funds the remaining 31 ETH in agreed shares. Once the validator is fully funded, every consensus withdrawal it makes, including its stake after it exits, comes back to the contract and is split by each person's share.

There are no tokens: your share is a number in the contract, tied to your address, and it cannot be transferred. A person with a share after the top-up (step 7 below) is called **credited**.

**Not audited.** Neither the contracts nor the commands in this repository have been audited by an independent security firm. The author reviewed them over many rounds of adversarial review with AI models of different families, which is not an audit. Read the code, or have someone you trust read it, before you put ETH in.

This file is for someone deciding whether to fund. [`COMMANDS.md`](COMMANDS.md) is for running the commands.

## Post-quantum notice

Ethereum plans to move validators from BLS to post-quantum signatures, and this contract cannot register its validator for that move itself.

- **Merged rule** (consensus rules for the Heze fork, merged 2026-12-08, no mainnet date): a validator with `0x01` credentials registers its new key through a request sent from its withdrawal address. For this validator that address is the pool, and the pool has no function that sends one.
- **Draft only** (EIP-8530, no date): at a later "switch" fork, validators that have not registered are exited; an unslashed one can wait about 73 days to become withdrawable. From that fork on, the pool's exit requests would be charged a fee but ignored, so funders lose their own way to exit, and a BLS deposit would no longer activate a validator. The draft does not cut balances for failing to register.
- **Also draft** (EIP-8450): the operator's existing BLS key could register the validator instead; the switch draft does not accept that registration. Which route, if any, is adopted is not decided.

**What this means if you fund today:** nothing changes until a switch fork, which has no date. If the switch is adopted as drafted, the validator would be exited at that fork. Once it is withdrawable (up to about 73 days later if unslashed), the beacon chain's withdrawal sweep pays its balance to the pool, and if the pool was topped up, funders claim as usual. Do not run a funding attempt close to an announced switch: a top-up landing after it would not activate the validator, and the draft does not settle how that ETH would come back. Sources: [Heze registration rule](https://github.com/ethereum/consensus-specs/blob/bfc0d92d6f4e025a8c0e46269cee16bdf3ddd977/specs/heze/beacon-chain.md#new-process_validator_pq_registration_request), [EIP-8530](https://eips.ethereum.org/EIPS/eip-8530), [EIP-8450](https://eips.ethereum.org/EIPS/eip-8450).

## How it works

1. **The operator deploys the pool.** Its withdrawal credentials are fixed at deployment to `0x01`, eleven zero bytes, then the pool's own address.
2. **The operator makes the deposit data:** a new validator key with a 1 ETH and a 31 ETH deposit, both paying the pool.
3. **The operator commits the validator and deposits 1 ETH** (the predeposit). This records the validator's key, and its 1 ETH and 31 ETH deposit messages, in the pool, and sends the 1 ETH to Ethereum's deposit contract. When the beacon chain processes a fresh key's first deposit, the validator exists with the pool's withdrawal credentials, and no later deposit can change them. If that 1 ETH comes back to the pool before the top-up, the contract has no way to pay it out; the operator accepts that.
4. **Nobody else funds until the beacon chain shows that.** The funding commands check it for you at a finalized state.
5. **The operator opens a funding attempt.** It is a fixed list of addresses with a final share (target) for each. The targets add up to exactly 32 ETH and include the operator with at least 1 ETH; the operator's 1 ETH predeposit counts toward the operator's target, and the operator funds any rest of it like everyone else. The attempt gets a deadline: the funding window chosen when the pool was deployed, which no one can change afterwards.
6. **Each person sends up to their own target** before the deadline. The contract refuses anyone not on the list and any amount above what that person still owes.
7. **The operator submits the 31 ETH top-up** once exactly 31 ETH is in and the deadline has not passed. At that moment every listed person's share becomes their target, permanently.
8. **From then on, everything that reaches the pool is split by share.** Rewards above 32 ETH arrive automatically through the beacon chain's withdrawal sweep, which reaches each validator every week or so. After the validator exits and becomes withdrawable, the same sweep pays the remaining balance to the pool. Each person claims their part whenever they like.

If the deadline passes before the top-up, anyone can close the attempt. Whatever each person sent becomes a refund they can withdraw at any time. The operator can then open a new attempt, with the same or different people. Refunds are never rolled into the next attempt.

**To fund**, you run the `fund` command from this repository with your own wallet ([`COMMANDS.md`](COMMANDS.md), "6. Fund"). It runs the checks a command can make (not the Sourcify lookup or your agreement with the other participants), shows you the attempt and the participant list, sends your ETH, and confirms from the pool's own `ParticipantFunded` event that your funding was recorded for exactly what you sent. `npm run status` shows your funded amount while the attempt is open, and after the top-up shows `State: ToppedUp` and your fixed share as `credited`.

## What you trust the operator with

The operator is trusted to:

- generate a fresh validator key that has never been used, and give valid deposit data;
- open the attempt with the people and shares you agreed;
- submit the top-up;
- run the validator well and never get it slashed;
- point the validator's execution-layer rewards (priority fees and MEV) where the group agreed. By default the operator keeps them as payment for running the hardware.

What the operator can do to you:

- **Not top up.** Your funding then sits idle until the deadline, after which you take a refund. Funding windows should be short for this reason.
- **Run the validator badly.** A validator that is offline loses the rewards it would have earned and pays penalties instead; a slashed one loses part of its balance, is exited, and waits at least about 36 days before it can be withdrawn. That loss is shared by share. The operator can also gain things that never enter the pool, such as a bribe or diverted MEV.
- **Exit the validator early,** with an exit message signed by the validator key, or with `request-exit` after the top-up; see "Getting your money back".
- **Keep the execution-layer rewards.** The contract cannot see or enforce where they go.

What the operator cannot do:

- change where the validator's consensus withdrawals go. The withdrawal credentials are fixed in the contract and on the beacon chain;
- move your funding, refund or share to anyone else, or change your share after the top-up;
- stop you from withdrawing a refund, claiming, or requesting an exit. None of those needs the operator.

**Recommendation:** agree an operator target of at least 16 ETH, half the validator. Losses inside the pool are shared by share, so the operator then bears at least half of any loss they cause. It does not limit what they could gain outside the pool. The contract only requires the operator's 1 ETH.

## What the contract promises

Each promise is enforced by the contract itself, so it holds even if someone bypasses the commands. The named test in `test/ValidatorFundingPool.ts` demonstrates it.

- **Custody.** The withdrawal credentials are `0x01`, eleven zero bytes, the pool's address, set once at deployment, and both deposits carry them. The contract has no upgrade, owner, rescue or arbitrary-call function. ETH leaves it only as the two deposits, a refund, a claim, or an exit-request fee paid with the caller's own ETH. *Tests: "deploys uninitialized with pool-owned 0x01 credentials and no funding attempt", "operator commits validator data and submits exactly 1 ETH predeposit", "funds only current fixed allocations and tops up exactly 31 ETH".*
- **Credit.** Only listed people can fund, never above their target. At the top-up each person's share becomes exactly their target in that attempt, and the targets total exactly 32 ETH. *Test: "funds only current fixed allocations and tops up exactly 31 ETH".*
- **Refund reserves.** ETH from an expired attempt is set aside as refunds. It is never counted as proceeds, it is not rolled into a later attempt, and the top-up is refused unless the pool still holds it. Each person withdraws their own refund, at any time, in any state. *Tests: "closes expired attempts into passive refunds and opens a fresh attempt without rollover", "excludes failed-attempt refunds from topped-up proceeds".*
- **Your own exit.** After the top-up, any credited person can send a full-exit request for the validator without the operator, as often as needed. The promise covers the execution layer only: the request reaches Ethereum's exit-request contract from the pool's address. Whether the beacon chain acts on it is decided by consensus rules. A request that does not meet them is dropped silently, the fee is still spent, and the contract still records it as an attempt. The only proof of an exit is the validator's `exit_epoch` on a beacon node. *Test: "allows retryable exit requests from the operator and final credited participants only".*
- **Actual payout.** `claim` sends you your share of all proceeds so far, minus what you already claimed. When you claim does not change how much you get in total. *Tests: "treats post-top-up ETH as pro-rata proceeds with order-independent claims", "uses later proceeds to unlock rounding dust".*

Proceeds are everything the pool holds or has paid out in claims, minus outstanding refunds; your entitlement is your share of that. Integer division can leave a few wei unclaimed.

## Getting your money back

| What happened | What you do |
| --- | --- |
| The predeposit never shows on the beacon chain with the pool's credentials | Participants: do not fund; you have nothing at risk. The operator's 1 ETH is lost. |
| The deadline passed without a top-up (operator absent, someone did not fund) | Anyone runs `close-expired-funding-attempt`, then you run `refund`. |
| The validator is running | Run `claim` whenever you like to collect rewards that have arrived. |
| The group wants to stop, or the operator has disappeared | Any credited person runs `request-exit`, checks the beacon chain for `exit_epoch`, and everyone claims once the ETH arrives. |
| The validator exits some other way (the operator's signed exit message, slashing, or its balance falling too low) | The ETH reaches the pool after the usual exit wait, or at least about 36 days after a slashing, then the sweep. Claim it. |
| Your address cannot receive ETH | Claim or refund to another address; see "Redirected payouts" in [`COMMANDS.md`](COMMANDS.md). |

An exit takes time even when it works. A request only counts once the validator has been active for 256 epochs (about 27 hours). After that it takes at least five epochs (about 32 minutes) to the exit epoch, longer when the exit queue is full. Then another 256 epochs (about 27 hours) until the validator is withdrawable, then typically up to about nine days for the beacon chain's withdrawal sweep to reach it. A slashed validator waits at least 8,192 epochs, about 36 days.

**Example, equal shares.** Two people fund 16 ETH each, the operator included. Over a year, consensus rewards of 1 ETH arrive. Each claims 0.5 ETH, whenever they like. Later the validator exits; once it is withdrawable, the withdrawal sweep pays 32 ETH to the pool. Each claims 16 ETH. Had one of them claimed nothing until the end, they would claim 16.5 ETH then.

**Example, a late transfer.** A person with a 12 ETH share sends 1 ETH to the pool by mistake after the top-up. The pool takes it as proceeds: they can claim back 0.375 ETH (12/32), and the other 0.625 ETH goes to everyone else. Someone with no share in the attempt that topped up gets nothing back. That happens, for example, when their transfer sat unmined while their attempt expired, and a new attempt without them then topped up. The `fund` command checks the pool's state just before it asks your device to sign, and reports it loudly if it happens anyway. Funding through a `fund()` call instead of a plain transfer avoids it entirely: `fund()` is refused after the top-up and the ETH stays with you.

## What can still go wrong

- **The code may have bugs.** It is not audited.
- **Operator misconduct.** Slashing, downtime and penalties reduce everyone's payout by share. Whoever holds the validator key, or an exit message signed with it, can exit the active validator outside this contract. Such a message never expires. The ETH still comes back to the pool.
- **Any credited person can end the validator.** There is no vote, threshold or delay. One exit request, from the person with the smallest share, exits the whole validator. Nothing is taken, but everyone loses the future rewards. Agree who is in the group, and that anyone in it can do this, before funding.
- **Idle funding.** A listed person who never funds blocks the top-up. Everyone else's ETH then sits in the pool, earning nothing, until the deadline. The window is fixed at deployment, so check it before you fund.
- **A late plain transfer** after the top-up is kept as proceeds; see the example above. It can happen if you send twice, if a transaction sits unmined past the deadline, or if your execution-layer endpoint reports old state.
- **Endpoints you rely on.** The commands read an execution-layer node (`RPC_URL`) and a beacon node (`BEACON_NODE_URL`). Neither is authenticated. Their checks catch a misconfigured endpoint, not a dishonest one. A lying beacon node can make an unsafe validator look safe to fund. A lying execution node can misreport pool state, fake receipts (including the funding confirmation), inflate fees, or choose the chain ID that gets signed. Neither can move ETH by itself; they can only lead you into a bad transaction. Use nodes you run or trust, over `https://` unless they are on your own machine, and have more than one person check independently.
- **Your own computer.** A Ledger shows the destination (a deployment has none), the ETH amount and the fee of every transaction. For a plain-transfer `fund` that is everything. For every other command it does not show what the call does or its arguments (blind signing), so a compromised computer can make you sign something else. This matters most when a refund or claim is sent to another address: that address is not shown on the device.
- **Strangers' deposits.** Anyone can deposit to the validator's key. Any such deposit makes `fund` and `top-up` ask a person to type the new balance. Once such deposits bring the validator's balance to 32 ETH or more before the top-up, the commands refuse the top-up permanently. Participants then take refunds after the deadline, the operator's 1 ETH is stuck, and the strangers' ETH is withdrawable only to a pool that never pays it out. Once the pool is topped up, deposits made directly to the validator key are shared as proceeds; they never give the depositor a share.
- **The operator's 1 ETH** is lost if the validator is never topped up; the pool has no way to return it. The same goes for a key that already had a validator or a deposit in the queue: the predeposit may then join a validator with someone else's credentials. The beacon check before funding stops you from funding that, so the loss is only the operator's 1 ETH.
- **ETH that reaches the pool other than as funding** cannot be returned to its sender: ETH forced in, or transfers after the top-up, become proceeds. (A plain transfer from a listed person during an open attempt is ordinary funding.)
- **A future fork could replace the exit-request contract.** The commands then refuse to run, `refund` and `claim` included, until the pinned code is updated. The contract stays callable directly, and refunds and claims never touch the exit-request contract. If the fork changes how that contract is called, `requestExit` stops working, and only an exit signed with the validator key remains.
- **The post-quantum switch,** if adopted as drafted; see the notice above.

## Before you fund

The `fund` command checks most of this before it signs, and refuses if any check fails. Sending ETH to the pool straight from a wallet skips every check the command makes; the contract still enforces the list, your target and the deadline.

- **Checked by the command:**
  - the pool's withdrawal credentials match its own address;
  - the deployed contract is the code this repository builds;
  - your deposit-data file matches what the pool committed, with valid roots and BLS signatures for mainnet's genesis fork version;
  - the beacon chain shows the validator with the pool's credentials at a finalized state, and at head shows it unslashed, not activated or exiting, with at least 1 ETH;
  - the attempt is still open, and is the same attempt the command showed you.
- **Read what it prints:** every participant and target, the operator's target and its percentage, and the deadline. You can pin the attempt number, your target, the operator's target and a latest deadline so the command refuses anything else; check the other participants yourself. See "6. Fund" in [`COMMANDS.md`](COMMANDS.md).
- **Get from the operator:** the pool address (confirm it by a separate channel), the deployment record file, the deposit-data file, the attempt number, your target, the operator's target and the deadline.
- **Check yourself:** that your copy of this repository is the genuine one, that the pool's source is verified on Sourcify, and which endpoints you are using.
- **Agree with the group:** who is in, everyone's share, the funding window, that anyone credited can exit the validator, and where execution-layer rewards go.

Deposit data is public by design. The operator must never share the validator's private keys, mnemonic, keystore passwords or signer credentials.

## Execution-layer rewards

Priority fees and MEV go to the validator client's `fee_recipient`, which the operator sets and can change at any time. They do not follow the withdrawal credentials. By default the operator keeps them.

If the group decides to share them, the operator deploys the optional `FeeRecipientForwarder` and points `fee_recipient` at it **after the top-up**. It accepts ETH unconditionally and has one action, the forwarder's `sweep`. Anyone can call it; it moves the forwarder's whole balance into the pool, where it is split by share. It has no owner and no other destination. ETH that reaches it before the top-up cannot be swept until the top-up happens, and is lost if the top-up never does. Do not set the pool itself as `fee_recipient`: it refuses ordinary transfers before the top-up. The contract cannot check that the operator actually configured the forwarder; the evidence is the forwarder receiving the fees of the validator's proposals.

## What the contract does not do

It does not issue tokens or transferable claims, govern the validator, replace the operator, or rescue funds. It does not verify BLS signatures or beacon state; the commands do that off chain. It cannot consolidate the validator, switch it to `0x02` credentials, or register it for the post-quantum move. New staking features need a new contract.

## License

[MIT](LICENSE).
