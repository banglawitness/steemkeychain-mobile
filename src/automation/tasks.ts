import {broadcastOperations} from '../browser/requests';
import {claimAccountCount, loadBalances, quantity} from '../steem/client';
import {localDay, markAutoTaskDone, ranToday, readAutoTasks} from '../storage/autoTasks';
import {StoredAccount} from '../types';

const started = new Set<string>();
let running = false;

export async function runAutomaticTasks(accounts: StoredAccount[]) {
  if (running || accounts.length === 0) return;
  running = true;
  try {
    const prefs = await readAutoTasks();
    for (const account of accounts) {
      const choice = prefs[account.name];
      if (!choice) continue;
      const rewardKey = `reward:${account.name}:${localDay()}`;
      if (choice.reward && !ranToday(choice.rewardDay) && account.keys.posting && !started.has(rewardKey)) {
        started.add(rewardKey);
        try {
          const balances = await loadBalances(account.name);
          const ready = quantity(balances.rewardSteem) > 0 || quantity(balances.rewardSbd) > 0 || quantity(balances.rewardVests) > 0;
          if (!ready) {
            started.delete(rewardKey);
          } else {
            await markAutoTaskDone(account.name, 'reward');
            try {
              await broadcastOperations('posting', account.keys.posting, [[
                'claim_reward_balance',
                {
                  account: account.name,
                  reward_steem: `${balances.rewardSteem} STEEM`,
                  reward_sbd: `${balances.rewardSbd} SBD`,
                  reward_vests: balances.rewardVests,
                },
              ]]);
            } catch {
              /* Recorded for today, so another open today does not claim again. */
            }
          }
        } catch {
          started.delete(rewardKey);
        }
      }
      const accountKey = `account:${account.name}:${localDay()}`;
      if (choice.claimAccount && !ranToday(choice.claimDay) && account.keys.active && !started.has(accountKey)) {
        started.add(accountKey);
        let marked = false;
        try {
          const count = await claimAccountCount(account.name);
          if (count < 1) {
            started.delete(accountKey);
          } else {
            await markAutoTaskDone(account.name, 'claimAccount');
            marked = true;
            const batchOf = (size: number) => Array.from({length: size}, () => [
              'claim_account',
              {creator: account.name, fee: '0.000 STEEM', extensions: []},
            ]);
            for (let sent = 0; sent < count; sent += 40) {
              await broadcastOperations('active', account.keys.active, batchOf(Math.min(40, count - sent)));
            }
          }
        } catch {
          if (!marked) started.delete(accountKey);
        }
      }
    }
  } finally {
    running = false;
  }
}
