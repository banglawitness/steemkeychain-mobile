import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'steem.auto.tasks';

export type AutoChoice = {
  reward: boolean;
  claimAccount: boolean;
  rewardDone?: boolean;
  claimDone?: boolean;
};

export async function readAutoTasks(): Promise<Record<string, AutoChoice>> {
  const raw = await AsyncStorage.getItem(KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, AutoChoice>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export async function writeAutoTask(name: string, choice: AutoChoice): Promise<void> {
  const all = await readAutoTasks();
  if (!choice.reward && !choice.claimAccount) {
    delete all[name];
  } else {
    const previous = all[name];
    all[name] = {
      reward: choice.reward,
      claimAccount: choice.claimAccount,
      rewardDone: choice.reward ? Boolean(previous?.reward && previous.rewardDone) : false,
      claimDone: choice.claimAccount ? Boolean(previous?.claimAccount && previous.claimDone) : false,
    };
  }
  await AsyncStorage.setItem(KEY, JSON.stringify(all));
}

export async function markAutoTaskDone(name: string, key: 'reward' | 'claimAccount'): Promise<void> {
  const all = await readAutoTasks();
  const current = all[name];
  if (!current) return;
  if (key === 'reward') current.rewardDone = true;
  else current.claimDone = true;
  all[name] = current;
  await AsyncStorage.setItem(KEY, JSON.stringify(all));
}
