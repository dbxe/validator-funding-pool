# Validator Funding Pool

A contract that lets a few people who know each other fund one 32 ETH Ethereum validator together. One of them, the **operator**, runs the validator and puts in the first 1 ETH. The others fund the remaining 31 ETH. Every wei that later comes back to the contract is split by each person's share.

There are no tokens: your share is a number in the contract, tied to your address, and it cannot be transferred.

**Not audited.** Neither contract in this repository has been audited by an independent security firm. The author reviewed it over many rounds of adversarial review with AI models of different families. That found real problems, but it is not an audit. Read the code, or have someone you trust read it, before you put ETH in.

This file is for someone deciding whether to fund. [`COMMANDS.md`](COMMANDS.md) is for running the commands.

## Post-quantum notice

Ethereum plans to move validators from BLS to post-quantum signatures, and this contract cannot take part: it has no function that can register a new key for its validator. **Specified** (consensus rules merged for the Heze fork on 2026-12-08): a validator with `0x01` credentials can register only through a request sent from its withdrawal address, which for this validator is the pool. **Proposed only** (draft EIP-8530): at a later switch fork, unregistered validators are exited and can wait about 73 days to become withdrawable; after it, the pool's exit request would be charged a fee but ignored, removing the funders' own way to exit, and new BLS deposits would no longer create active validators. The draft delays the ETH rather than cutting the balance: it still reaches the pool and is claimable as below. Neither fork has a mainnet date and the rules are not final; another draft, EIP-8450, would let the operator's BLS key register the validator instead. Sources: [Heze registration rule](https://github.com/ethereum/consensus-specs/blob/bfc0d92d6f4e025a8c0e46269cee16bdf3ddd977/specs/heze/beacon-chain.md#new-process_validator_pq_registration_request), [EIP-8530](https://eips.ethereum.org/EIPS/eip-8530), [EIP-8450](https://eips.ethereum.org/EIPS/eip-8450).

## How it works

1. **The operator deploys the pool.** The pool's withdrawal credentials are fixed at deployment to `0x01`, eleven zero bytes, then the pool's own address. Every ETH the validator ever pays out goes there.
2. **The operator commits the validator and deposits 1 ETH** (the predeposit). This records the validator's key, and its 1 ETH and 31 ETH deposit messages, in the pool, and sends the 1 ETH to Ethereum's deposit contract. When the beacon chain processes it, the validator exists with the pool's withdrawal credentials, and from then on no later deposit can change them.
3. **Nobody else funds until the beacon chain shows that.** On mainnet the wait depends on the deposit queue and can be days or weeks. The funding commands check it for you at a finalized state.
4. **The operator opens a funding attempt.** It is a fixed list of addresses with a final share (target) for each. The targets add up to exactly 32 ETH and include the operator with at least 1 ETH; the operator's 1 ETH predeposit counts toward the operator's target. The attempt gets a deadline: the funding window chosen when the pool was deployed, which no one can change afterwards.
5. **Each person sends up to their own target** before the deadline. The contract refuses anyone not on the list and any amount above what that person still owes.
6. **The operator submits the 31 ETH top-up** once exactly 31 ETH is in and the deadline has not passed. At that moment every listed person's share becomes their target, permanently.
7. **From then on, everything that reaches the pool is split by share.** Validator rewards above 32 ETH arrive automatically through the beacon chain's withdrawal sweep, which reaches each validator every week or so; the 32 ETH comes back when the validator exits. Each person claims their part whenever they like.

If the deadline passes before the top-up, anyone can close the attempt. Whatever each person sent becomes a refund they can withdraw at any time. The operator can then open a new attempt, with the same or different people. Refunds are never rolled into the next attempt.

## What you trust the operator with

The operator is trusted to:

- generate a fresh validator key that has never been used, and give valid deposit data;
- open the attempt with the people and shares you agreed;
- submit the top-up;
- run the validator well and never get it slashed;
- point the validator's execution-layer rewards (priority fees and MEV) where the group agreed. By default the operator keeps them as payment for running the hardware.

What the operator can do to you:

- **Not top up.** Your funding then sits idle until the deadline, after which you take a refund. Funding windows should be short for this reason.
- **Run the validator badly.** Downtime, penalties and slashing reduce what comes back, and that loss is shared by share. The operator can also gain things that never enter the pool, such as a bribe or diverted MEV.
- **Exit the validator early.** The operator, and any other credited person, can request an exit at any time; see "What can still go wrong".
- **Keep the execution-layer rewards.** The contract cannot see or enforce where they go.

What the operator cannot do:

- change where the validator's ETH goes. The withdrawal credentials are fixed in the contract and on the beacon chain;
- move your funding, refund or share to anyone else, or change your share after the top-up;
- stop you from withdrawing a refund, claiming, or requesting an exit. None of those needs the operator.

**Recommendation:** agree an operator target of at least 16 ETH, half the validator. Losses inside the pool are shared by share, so the operator then bears at least half of any loss they cause. It does not limit what they could gain outside the pool. The contract only requires the operator's 1 ETH.

## What the contract promises

Each promise is enforced by the contract itself, so it holds even if someone bypasses the commands, and a test in `test/ValidatorFundingPool.ts` demonstrates it.

- **Custody.** The withdrawal credentials are `0x01`, eleven zero bytes, the pool's address, set once at deployment, and both deposits carry them. The contract has no upgrade, owner, rescue or arbitrary-call function. ETH leaves it only as the two deposits, a refund, a claim, or an exit-request fee paid with the caller's own ETH. *Tests: "deploys uninitialized with pool-owned 0x01 credentials and no funding attempt", "operator commits validator data and submits exactly 1 ETH predeposit", "funds only current fixed allocations and tops up exactly 31 ETH".*
- **Credit.** Only listed people can fund, never above their target. At the top-up each person's share becomes exactly their target in that attempt, and the targets total exactly 32 ETH. *Test: "funds only current fixed allocations and tops up exactly 31 ETH".*
- **Refund reserves.** ETH from an expired attempt is set aside as refunds. It is never counted as proceeds, it is not rolled into a later attempt, and the top-up is refused unless the pool still holds it. Each person withdraws their own refund, at any time, in any state. *Tests: "closes expired attempts into passive refunds and opens a fresh attempt without rollover", "excludes failed-attempt refunds from topped-up proceeds".*
- **Your own exit.** After the top-up, any credited person can send a full-exit request for the validator without the operator, as often as needed. The promise covers the execution layer only: the request reaches Ethereum's exit-request contract from the pool's address. Whether the beacon chain acts on it is decided by consensus rules. A request that does not meet them is dropped silently, the fee is still spent, and the contract still records it as an attempt. The only proof of an exit is the validator's `exit_epoch` on a beacon node. *Test: "allows retryable exit requests from the operator and final credited participants only".*
- **Actual payout.** `claim` sends you your share of everything the pool has received since the top-up, minus what you already claimed. When you claim does not change how much you get in total. *Tests: "treats post-top-up ETH as pro-rata proceeds with order-independent claims", "uses later proceeds to unlock rounding dust".*

Your total entitlement is your share of `pool balance + everything already claimed − outstanding refunds`. Integer division can leave a few wei unclaimed; later proceeds release it.

## Getting your money back

| What happened | What you do |
| --- | --- |
| The predeposit never shows on the beacon chain with the pool's credentials | Do not fund. You have nothing at risk. |
| The deadline passed without a top-up (operator absent, someone did not fund) | Anyone runs `close-expired-funding-attempt`, then you run `refund`. |
| The validator is running | Run `claim` whenever you like to collect rewards that have arrived. |
| The group wants to stop, or the operator has disappeared | Any credited person runs `request-exit`, checks the beacon chain for `exit_epoch`, and everyone claims once the ETH arrives. |
| The validator exits some other way (operator's own exit message, slashing) | The ETH still arrives at the pool. Claim it. |
| Your address cannot receive ETH | Claim or refund to another address; see the warning on redirected payouts in [`COMMANDS.md`](COMMANDS.md). |

An exit takes time even when it works. A request only counts once the validator has been active for 256 epochs (about 27 hours). After that it takes at least five epochs (about 32 minutes) to the exit epoch, longer when the exit queue is full. Then another 256 epochs (about 27 hours) until the validator is withdrawable, then up to about nine days for the withdrawal sweep to reach it. A slashed validator waits at least 8,192 epochs, about 36 days.

**Example, equal shares.** Two people fund 16 ETH each, the operator included. Over a year, consensus rewards of 1 ETH arrive. Each claims 0.5 ETH, whenever they like. Later the validator exits and 32 ETH arrives. Each claims 16 ETH. Had one of them claimed nothing until the end, they would claim 16.5 ETH then.

**Example, a late transfer.** A person with a 12 ETH share sends 1 ETH to the pool by mistake after the top-up. The pool takes it as proceeds: they can claim back 0.375 ETH (12/32), and the other 0.625 ETH goes to everyone else. If the sender has no share in the attempt that topped up, for example because their transfer sat unmined while their attempt expired and a new attempt without them topped up, they get nothing back. The `fund` command checks the pool's state immediately before signing, and reports it loudly if it happens anyway. Sending through `fund()` instead of a plain transfer avoids it entirely: `fund()` is refused after the top-up and the ETH stays with you.

## What can still go wrong

- **The code may have bugs.** It is not audited.
- **Operator misconduct.** Slashing, downtime and penalties reduce everyone's payout by share. Whoever holds the validator key, or an exit message signed with it, can exit the validator at any time outside this contract. Such a message never expires. The ETH still comes back to the pool.
- **Any credited person can end the validator.** There is no vote, threshold or delay. One exit request, for a small fee, from the person with the smallest share exits the whole validator. Nothing is taken, but everyone loses the future rewards. Agree who is in the group, and that anyone in it can do this, before funding.
- **Idle funding.** A listed person who never funds blocks the top-up. Everyone else's ETH then sits in the pool, earning nothing, until the deadline. The window is fixed at deployment, so check it before you fund.
- **A late plain transfer** after the top-up is kept as proceeds; see the example above. It can happen if you send twice, if a transaction sits unmined past the deadline, or if your execution-layer endpoint reports old state.
- **Endpoints you rely on.** The commands read an execution-layer node (`RPC_URL`) and a beacon node (`BEACON_NODE_URL`). Neither is authenticated. Their checks catch a misconfigured endpoint, not a dishonest one. A lying beacon node can make an unsafe validator look safe to fund. A lying execution node can misreport pool state, fake receipts, inflate fees, or choose the chain ID that gets signed. Neither can move ETH by itself; they can only lead you into a bad transaction. Use nodes you run or trust, over `https://` unless they are on your own machine, and have more than one person check independently.
- **Your own computer.** A hardware wallet shows the amount and destination only for a plain-transfer `fund`. Every other command is blind-signed, so a compromised computer can make you sign something else. This matters most when a refund or claim is sent to another address: that address is not shown on the device.
- **A stranger's large deposit.** Anyone can deposit to the validator's key. Below 31 ETH this only forces the `fund` and `top-up` commands to ask a person to type the new balance. A deposit of 31 ETH or more before the top-up makes the commands refuse the top-up permanently. Participants then take refunds after the deadline. The operator's 1 ETH is stuck, and the stranger's deposit is withdrawable only to a pool that never pays out. Deposits made directly to the validator key are never credited to anyone; once the pool is topped up they are shared as proceeds.
- **The operator's 1 ETH** is lost if the validator is never topped up; the pool has no way to return it. The same goes for a key that already had a validator or a deposit in the queue: the predeposit may then join a validator with someone else's credentials. The beacon check before funding stops you from funding that, so the loss is only the operator's 1 ETH.
- **ETH sent to the pool outside the commands** cannot be returned to the sender. Ordinary transfers are refused before funding opens, but ETH can be forced in. Once the pool is topped up, any ETH it received counts as proceeds.
- **A future fork** could replace the exit-request contract. The commands then refuse to run, `refund` and `claim` included, until the pinned code hash is updated; [`COMMANDS.md`](COMMANDS.md) says how. The contract stays callable directly, and refunds and claims never touch that contract. If the fork changes its interface, `requestExit` stops working, and only an exit signed with the validator key remains. The post-quantum notice above describes the planned fork of this kind.

## Before you fund

The `fund` command checks most of this before it signs. It refuses if any check fails. Sending ETH to the pool straight from a wallet skips every one of these checks.

- **Checked by the command:**
  - the pool's withdrawal credentials match its own address;
  - the deployed contract is the code this repository builds;
  - your deposit-data file matches what the pool committed, with valid roots and BLS signatures for mainnet's genesis fork version;
  - the beacon chain shows the validator with the pool's credentials at a finalized state, and at head shows it unslashed, not activated or exiting, with at least 1 ETH;
  - the attempt is still open, and is the same attempt the command showed you.
- **Read what it prints:** your target, the operator's target and its percentage, the other participants, and the deadline. You can pin the values you agreed so the command refuses anything else; see `EXPECTED_*` in [`COMMANDS.md`](COMMANDS.md).
- **Check yourself:** that your copy of this repository is the genuine one, that the pool's source is verified on Sourcify, and which endpoints you are using.
- **Agree with the group:** who is in, everyone's share, the funding window, that anyone credited can exit the validator, and where execution-layer rewards go.

Deposit data is public by design. The operator must never share the validator's private keys, mnemonic, keystore passwords or signer credentials.

## Execution-layer rewards

Priority fees and MEV go to the validator client's `fee_recipient`, which the operator sets and can change at any time. They do not follow the withdrawal credentials. By default the operator keeps them.

If the group decides to share them, the operator deploys the optional `FeeRecipientForwarder` and points `fee_recipient` at it **after the top-up**. It accepts ETH unconditionally and has one function, `sweep`. Anyone can call `sweep`; it moves its whole balance into the pool, where it is split by share. It has no owner and no other destination. ETH that reaches it before the top-up cannot be swept until the top-up happens, and is lost if the top-up never does. Do not set the pool itself as `fee_recipient`: it refuses ordinary transfers before funding opens. The contract cannot check that the operator actually configured the forwarder; the only evidence is rewards arriving in it.

## What the contract does not do

It does not issue tokens or transferable claims, govern the validator, replace the operator, or rescue funds. It does not verify BLS signatures or beacon state; the commands do that off chain. It cannot consolidate the validator, switch it to `0x02` credentials, or take part in the post-quantum move. New staking features need a new contract.

## License

[MIT](LICENSE).
