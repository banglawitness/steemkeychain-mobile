import steem from 'steem';
import {Balances, ConvertRequest, DelegationRow, HistoryRow, SavingsWithdraw} from '../types';
import {applySavedRpc} from './rpc';

type GlobalProps = {
  total_vesting_fund_steem: string;
  total_vesting_shares: string;
  vote_power_reserve_rate?: number;
};

type RewardFund = {
  reward_balance: string;
  recent_claims: string | number;
};

type MedianPrice = {
  base: string;
  quote: string;
};

type ChainAccount = {
  balance: string;
  sbd_balance: string;
  savings_balance: string;
  savings_sbd_balance: string;
  vesting_shares: string;
  reward_steem_balance: string;
  reward_sbd_balance: string;
  reward_vesting_balance: string;
  reward_vesting_steem: string;
  to_withdraw: string | number;
  withdrawn: string | number;
  next_vesting_withdrawal: string;
  posting: {key_auths: [string, number][]};
  active: {key_auths: [string, number][]};
  owner: {key_auths: [string, number][]};
  memo_key: string;
  delegated_vesting_shares?: string;
  received_vesting_shares?: string;
  vesting_withdraw_rate?: string;
  voting_power?: number;
  voting_manabar?: {current_mana: string | number; last_update_time: number};
  downvote_manabar?: {current_mana: string | number; last_update_time: number};
};

const MANA_REGEN_SECONDS = 432000;

function regeneratedMana(current: number, max: number, lastUpdate: number) {
  if (!max || !Number.isFinite(current)) return 0;
  const delta = Math.max(0, Date.now() / 1000 - lastUpdate);
  return Math.min(max, Math.max(0, current + (delta * max) / MANA_REGEN_SECONDS));
}

function manaPercent(current: number, max: number, lastUpdate: number) {
  const mana = regeneratedMana(current, max, lastUpdate);
  const percent = max ? (mana / max) * 100 : 0;
  if (!Number.isFinite(percent) || percent < 0) return 0;
  return Math.min(100, percent);
}

function compactCount(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '0';
  const units = [{n: 1e12, s: 'T'}, {n: 1e9, s: 'B'}, {n: 1e6, s: 'M'}, {n: 1e3, s: 'K'}];
  const unit = units.find(item => value >= item.n);
  if (!unit) return value.toFixed(2);
  const scaled = value / unit.n;
  return `${scaled.toFixed(2)} ${unit.s}`;
}

function effectiveVests(account: ChainAccount) {
  return Math.max(
    0,
    quantity(account.vesting_shares)
      + quantity(account.received_vesting_shares || '0')
      - quantity(account.delegated_vesting_shares || '0')
      - quantity(account.vesting_withdraw_rate || '0'),
  );
}

function votingPower(account: ChainAccount) {
  const maxMana = effectiveVests(account) * 1e6;
  if (account.voting_manabar && maxMana > 0) {
    return manaPercent(Number(account.voting_manabar.current_mana), maxMana, account.voting_manabar.last_update_time) * 100;
  }
  if (typeof account.voting_power === 'number') return account.voting_power;
  return 0;
}

function votingMana(account: ChainAccount) {
  if (!account.voting_manabar && typeof account.voting_power !== 'number') return '';
  return (votingPower(account) / 100).toFixed(2);
}

function downvoteMana(account: ChainAccount) {
  if (!account.downvote_manabar) return '';
  // downvote max mana = 25% of upvote max mana
  const maxMana = effectiveVests(account) * 1e6 * 0.25;
  if (!maxMana) return '';
  const percent = manaPercent(Number(account.downvote_manabar.current_mana), maxMana, account.downvote_manabar.last_update_time);
  return percent.toFixed(2);
}

function voteWorth(account: ChainAccount, props: GlobalProps, fund: RewardFund, price: MedianPrice) {
  const vests = Math.round(effectiveVests(account) * 1e6);
  const recent = Number(fund.recent_claims);
  const quote = quantity(price.quote);
  if (!vests || !recent || !quote) return '';
  const reserve = props.vote_power_reserve_rate || 10;
  const maxVoteDenom = (reserve * MANA_REGEN_SECONDS) / 86400;
  let used = Math.round((votingPower(account) * 10000) / 10000);
  used = Math.round((used + maxVoteDenom - 1) / maxVoteDenom);
  const rshares = Math.round((vests * used) / 10000);
  const steemReward = (rshares * quantity(fund.reward_balance)) / recent;
  const value = steemReward * (quantity(price.base) / quote);
  return Number.isFinite(value) && value >= 0 ? value.toFixed(2) : '';
}

async function resourceCredits(username: string) {
  const empty = {percent: '', amount: '', max: ''};
  const result = await steemSend<{rc_accounts?: {max_rc: string | number; rc_manabar: {current_mana: string | number; last_update_time: number}}[]}>('rc_api', 'find_rc_accounts', {accounts: [username]});
  const row = result?.rc_accounts?.[0];
  if (!row?.rc_manabar) return empty;
  const max = Number(row.max_rc);
  const current = regeneratedMana(Number(row.rc_manabar.current_mana), max, row.rc_manabar.last_update_time);
  return {
    percent: manaPercent(Number(row.rc_manabar.current_mana), max, row.rc_manabar.last_update_time).toFixed(2),
    amount: compactCount(current),
    max: compactCount(max),
  };
}

export async function steemCall<T>(method: string, args: unknown[]): Promise<T> {
  await applySavedRpc();
  const fn = steem.api[method];
  return new Promise((resolve, reject) => {
    fn(...args, (error: unknown, result: T) => {
      if (error) reject(error);
      else resolve(result);
    });
  });
}

const RC_REGEN_SECONDS = 432000n;
const BLOCK_INTERVAL = 3n;
const CLAIM_CAP = 2000n;

type RcCurve = {coeff_a: string; coeff_b: string | number; shift: number};
type RcResource = {price_curve_params: RcCurve; resource_dynamics_params: {resource_unit: number}};

function asRc(value: string | number | bigint): bigint {
  return BigInt(String(value).split('.')[0] || '0');
}

function vestsRaw(value: string): bigint {
  const [whole, frac = ''] = value.split(' ')[0].split('.');
  return BigInt((whole || '0') + (frac + '000000').slice(0, 6));
}

function grownRc(current: bigint, max: bigint, lastUpdate: number): bigint {
  if (max <= 0n) return 0n;
  const now = BigInt(Math.floor(Date.now() / 1000));
  const last = BigInt(Math.max(0, Math.floor(lastUpdate)));
  const delta = now > last ? now - last : 0n;
  const next = current + (delta * max) / RC_REGEN_SECONDS;
  if (next > max) return max;
  return next > 0n ? next : 0n;
}

function resourceCost(regen: bigint, curve: RcCurve, pool: bigint, count: bigint): bigint {
  if (count <= 0n || regen <= 0n) return 0n;
  let num = regen * asRc(curve.coeff_a);
  num >>= BigInt(curve.shift);
  num += 1n;
  num *= count;
  const denom = asRc(curve.coeff_b) + (pool > 0n ? pool : 0n);
  return num / denom + 1n;
}

/** How many discounted accounts 70% of this account's RC can claim right now. */
export async function claimAccountCount(username: string): Promise<number> {
  const found = await steemSend<{rc_accounts?: {max_rc: string | number; rc_manabar: {current_mana: string | number; last_update_time: number}}[]}>('rc_api', 'find_rc_accounts', {accounts: [username]});
  const row = found?.rc_accounts?.[0];
  if (!row?.rc_manabar) return 0;
  const props = await steemSend<{total_vesting_shares: string}>('condenser_api', 'get_dynamic_global_properties', []);
  const regen = vestsRaw(props.total_vesting_shares) / (RC_REGEN_SECONDS / BLOCK_INTERVAL);
  const budget = (grownRc(asRc(row.rc_manabar.current_mana), asRc(row.max_rc), row.rc_manabar.last_update_time) * 70n) / 100n;
  const params = await steemSend<{resource_params: Record<string, RcResource>; size_info: {resource_execution_time: {claim_account_operation_exec_time: number}; resource_state_bytes: {transaction_object_base_size: number; transaction_object_byte_size: number}}}>('rc_api', 'get_resource_params', {});
  const pools = await steemSend<{resource_pool: Record<string, {pool: string | number}>}>('rc_api', 'get_resource_pool', {});
  const names = ['resource_history_bytes', 'resource_new_accounts', 'resource_state_bytes', 'resource_execution_time'] as const;
  const execTime = BigInt(params.size_info.resource_execution_time.claim_account_operation_exec_time);
  const stateBase = BigInt(params.size_info.resource_state_bytes.transaction_object_base_size);
  const statePerByte = BigInt(params.size_info.resource_state_bytes.transaction_object_byte_size);
  const costOf = (ops: bigint) => {
    const bytes = 90n + 48n * ops;
    const counts: Record<string, bigint> = {
      resource_history_bytes: bytes,
      resource_new_accounts: ops,
      resource_state_bytes: stateBase + statePerByte * bytes,
      resource_execution_time: execTime * ops,
    };
    return names.reduce((sum, name) => {
      const resource = params.resource_params[name];
      const pool = asRc(pools.resource_pool[name]?.pool ?? 0);
      const usage = counts[name] * BigInt(resource.resource_dynamics_params.resource_unit);
      return sum + resourceCost(regen, resource.price_curve_params, pool, usage);
    }, 0n);
  };
  const one = costOf(1n);
  if (one <= 0n || budget < one) return 0;
  let count = budget / one;
  if (count > CLAIM_CAP) count = CLAIM_CAP;
  while (count > 0n && costOf(count) > budget) count -= 1n;
  return Number(count);
}

function steemSend<T>(api: string, method: string, params: unknown): Promise<T> {
  return applySavedRpc().then(() => new Promise((resolve, reject) => {
    steem.api.send(api, {method, params}, (error: unknown, result: T) => {
      if (error) reject(error);
      else resolve(result);
    });
  }));
}

export function quantity(value: string | number): number {
  return parseFloat(String(value).split(' ')[0]) || 0;
}

export function vestsToSp(vests: string | number, props: GlobalProps): number {
  const fund = quantity(props.total_vesting_fund_steem);
  const shares = quantity(props.total_vesting_shares);
  if (!shares) return 0;
  const amount = typeof vests === 'number' ? vests : quantity(vests);
  return (amount * fund) / shares;
}

async function chainAccount(username: string): Promise<ChainAccount> {
  const accounts = await steemCall<ChainAccount[]>('getAccounts', [[username]]);
  const account = accounts?.[0];
  if (!account) throw new Error(`@${username} was not found on Steem.`);
  return account;
}

export async function loadChainAccount(username: string) {
  return chainAccount(username);
}

export async function loadProps() {
  return steemCall<GlobalProps>('getDynamicGlobalProperties', []);
}

export async function loadBalances(username: string): Promise<Balances> {
  const [account, props, rc, fund, price] = await Promise.all([
    chainAccount(username),
    loadProps(),
    resourceCredits(username).catch(() => ({percent: '', amount: '', max: ''})),
    steemCall<RewardFund>('getRewardFund', ['post']).catch(() => null),
    steemCall<MedianPrice>('getCurrentMedianHistoryPrice', []).catch(() => null),
  ]);
  const remainingRaw = (Number(account.to_withdraw) - Number(account.withdrawn)) / 1e6;
  const poweringDown = remainingRaw > 0 ? vestsToSp(remainingRaw, props).toFixed(3) : '0.000';
  const sp = vestsToSp(account.vesting_shares, props);
  const delegatedSp = vestsToSp(account.delegated_vesting_shares || '0', props);
  return {
    steem: quantity(account.balance).toFixed(3),
    sbd: quantity(account.sbd_balance).toFixed(3),
    sp: sp.toFixed(3),
    delegatedSp: delegatedSp.toFixed(3),
    savingsSteem: quantity(account.savings_balance).toFixed(3),
    savingsSbd: quantity(account.savings_sbd_balance).toFixed(3),
    rewardSteem: quantity(account.reward_steem_balance).toFixed(3),
    rewardSbd: quantity(account.reward_sbd_balance).toFixed(3),
    rewardSp: quantity(account.reward_vesting_steem || '0').toFixed(3),
    rewardVests: account.reward_vesting_balance || '0.000000 VESTS',
    poweringDown,
    nextPowerDown: remainingRaw > 0 ? account.next_vesting_withdrawal : '',
    votingMana: votingMana(account),
    downvoteMana: downvoteMana(account),
    voteValue: fund && price ? voteWorth(account, props, fund, price) : '',
    rc: rc.percent,
    rcAmount: rc.amount,
    rcMax: rc.max,
  };
}

type ChainAsset = string | {amount: string; precision?: number};

function assetToNumber(value: ChainAsset) {
  if (typeof value === 'string') return quantity(value);
  const precision = Number(value.precision) || 0;
  return Number(value.amount) / 10 ** precision;
}

export async function loadDelegations(username: string): Promise<DelegationRow[]> {
  const props = await loadProps();
  const rows: DelegationRow[] = [];
  const seen = new Set<string>();
  let start = '';
  for (let page = 0; page < 20; page++) {
    const result = await steemSend<{delegations?: {delegator: string; delegatee: string; vesting_shares: ChainAsset}[]}>('database_api', 'list_vesting_delegations', {
      start: [username, start],
      limit: 100,
      order: 'by_delegation',
    });
    const list = result?.delegations || [];
    let passed = false;
    for (const row of list) {
      if (row.delegator !== username) {
        passed = true;
        break;
      }
      if (seen.has(row.delegatee)) continue;
      seen.add(row.delegatee);
      const vests = assetToNumber(row.vesting_shares);
      if (vests <= 0) continue;
      rows.push({account: row.delegatee, sp: vestsToSp(vests, props).toFixed(3)});
    }
    const last = list[list.length - 1];
    if (passed || list.length < 100 || !last || last.delegator !== username) break;
    start = last.delegatee;
  }
  return rows;
}

export async function loadSavingsWithdrawals(username: string): Promise<SavingsWithdraw[]> {
  const rows = await steemCall<{to: string; amount: string; request_id: number; complete: string}[]>('getSavingsWithdrawFrom', [username]);
  return (rows || []).map(row => ({
    requestId: row.request_id,
    to: row.to,
    amount: row.amount,
    complete: row.complete,
  }));
}

export async function loadConversions(username: string): Promise<ConvertRequest[]> {
  const rows = await steemCall<{owner: string; requestid: number; amount: string; conversion_date: string}[]>('getConversionRequests', [username]);
  return (rows || []).map(row => ({
    requestId: row.requestid,
    amount: row.amount,
    complete: row.conversion_date,
  }));
}

type HistoryOp = [string, Record<string, unknown>];

export async function loadHistory(username: string, from = -1, limit = 100): Promise<{rows: HistoryRow[]; oldest: number}> {
  const page = await steemCall<[number, {timestamp: string; op: HistoryOp}][]>('getAccountHistory', [username, from, limit]);
  const indexes = (page || []).map(([index]) => index);
  const oldest = indexes.length ? Math.min(...indexes) : 0;
  const rows: HistoryRow[] = [];
  for (const [index, entry] of page || []) {
    const [type, payload] = entry.op;
    rows.push({
      id: String(index),
      type,
      timestamp: entry.timestamp,
      text: describeHistory(username, type, payload),
      direction: directionOf(username, type, payload),
      fields: historyFields(payload),
    });
  }
  rows.reverse();
  return {rows, oldest};
}

function historyFields(payload: Record<string, unknown>): HistoryRow['fields'] {
  return Object.entries(payload).flatMap(([label, value]) => {
    if (value == null || value === '') return [];
    const text = typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
    if (!text) return [];
    return [{label: label.split('_').join(' '), value: text}];
  });
}

function directionOf(username: string, type: string, payload: Record<string, unknown>): HistoryRow['direction'] {
  if (type === 'vote') {
    if (payload.author === username && payload.voter !== username) return 'in';
    if (payload.voter === username) return 'out';
  }
  if (type === 'comment') {
    if (payload.parent_author === username) return 'in';
    if (payload.author === username) return 'out';
  }
  const from = String(payload.from || payload.delegator || payload.owner || payload.account || payload.voter || '');
  const to = String(payload.to || payload.delegatee || payload.receiver || '');
  if (type === 'claim_reward_balance' || type === 'fill_vesting_withdraw' || type === 'fill_convert_request') return 'in';
  if (type === 'withdraw_vesting' || type === 'convert') return 'out';
  if (from === username && to && to !== username) return 'out';
  if (to === username && from !== username) return 'in';
  if (from === username) return 'out';
  return 'other';
}

function describeHistory(username: string, type: string, payload: Record<string, unknown>): string {
  const amount = payload.amount || payload.vesting_shares || payload.reward_steem || '';
  switch (type) {
    case 'transfer':
    case 'transfer_to_savings':
    case 'transfer_from_savings':
      return `${payload.from} → ${payload.to} ${amount}`;
    case 'delegate_vesting_shares':
      return `@${payload.delegator} delegated ${payload.vesting_shares} to @${payload.delegatee}`;
    case 'transfer_to_vesting':
      return `@${payload.from} powered up ${amount} to @${payload.to}`;
    case 'withdraw_vesting':
      return `@${username} started a power down`;
    case 'convert':
      return `@${payload.owner} converted ${amount}`;
    case 'claim_reward_balance':
      return `Claimed ${payload.reward_steem}, ${payload.reward_sbd}, ${payload.reward_vests}`;
    case 'vote':
      return `@${payload.voter} voted on @${payload.author}/${payload.permlink}`;
    case 'comment':
      return `@${payload.author} replied to @${payload.parent_author || payload.permlink}`;
    case 'custom_json':
      return String(payload.id || 'custom json');
    case 'cancel_transfer_from_savings':
      return `@${payload.from} cancelled savings withdraw ${payload.request_id}`;
    default:
      return type.split('_').join(' ');
  }
}
