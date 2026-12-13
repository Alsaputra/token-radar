// A pre-token protocol's farm plan: seven steps, each with what it costs and how long it takes.
//
// The plan is derived from the protocol's own record: its category picks the action, its TVL sizes
// the position, its age sets the hold, its growth sets the tone of the first line, and the size
// curve's multiple prices the upside. No protocol name is listed anywhere, so every row gets its
// plan from the same function.

import type { SnapshotProtocol } from './types.ts';

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 500;
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} of USDC into a ${name} vault on ${chain} and keep the shares; read the vault's stated strategy first, because a curator's risk is the strategy's risk.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain}, borrow at most a third of it, and keep the position open so both sides count as activity.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s deepest pool on ${chain}, inside a range you would still hold at a 20% move, and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name}, then use the bridged funds in its own app rather than bridging back the same day.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token, so the position still counts while staked.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one hedged pair, so the position is volume rather than a directional bet.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}, at a price you would still take after the fee.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it through one peg cycle.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain}, read the redemption terms, and hold it past one distribution.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy, since cover is only activity while it is live.`;
  if (c.includes('payment')) return `Route $${capital} of a real payment through ${name} on ${chain} and keep the receipt.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** Format a dollar figure the way the steps speak it. */
function money(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${Math.round(n / 1_000)}K`;
  return `$${Math.round(n)}`;
}

/**
 * A protocol's farm plan. The first step states the evidence the row rests on: the protocol's own
 * TVL, growth and age, the peer multiple the board used, and the launch value that follows. The
 * last step states the exit that makes the bet bounded. Everything in between follows the row's
 * category, TVL and age.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, growthPct: number, launchValue: number, peerMultiple: number, runwayDays: number): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const grown = growthPct >= 0 ? `grew ${growthPct.toFixed(1)}% in the last seven days` : `fell ${Math.abs(growthPct).toFixed(1)}% in the last seven days`;
  const ageText = age === null ? 'has no listing date in the index' : `has been listed for ${age} days`;
  return [
    {
      text: `${p.name} records no token. It holds ${money(p.tvl_usd)} of TVL, ${grown} and ${ageText}; live tokens in its category trade at ${peerMultiple.toFixed(2)}x TVL, so the board prices this one at ${money(launchValue)}. Treat the position as a small early bet.`,
      cost: 'nothing to read the protocol page and the snapshot row',
      time: '5 minutes',
    },
    {
      text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    { text: actionFor(p, capital, chain), cost: `$${capital} of capital and about $${capital >= 250 ? 10 : 4} of gas`, time: '15 minutes to set up' },
    { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days so the activity shows in more than one snapshot rather than one lucky week.`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes, never from a reply or direct message.", cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: `Set the exit before you enter: withdraw in one transaction after ${hold} days or on the protocol's own token announcement, and log the wallet, the dates and every transaction so the unwind repeats.`, cost: 'one withdrawal fee, usually under $5 of gas', time: '15 minutes at exit' },
  ];
}

/** A step as one string, inside the gate's 20 to 600 characters once trimmed. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}