import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'steem.auto.tasks';

export type AutoChoice = {
  reward: boolean;
  claimAccount: boolean;
  rewardDay?: string;
  claimDay?: string;
};

export function localDay(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function ranToday(day?: string) {
  return day === localDay();
}

export async function readAutoTasks(): Promise<Record<string, AutoChoice>> {
  const raw = await AsyncStorage.getItem(KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, AutoChoice>;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(Object.entries(parsed).map(([name, choice]) => [name, {
      reward: Boolean(choice?.reward),
      claimAccount: Boolean(choice?.claimAccount),
      rewardDay: typeof choice?.rewardDay === 'string' ? choice.rewardDay : undefined,
      claimDay: typeof choice?.claimDay === 'string' ? choice.claimDay : undefined,
    }]));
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
      rewardDay: choice.reward && previous?.reward ? previous.rewardDay : undefined,
      claimDay: choice.claimAccount && previous?.claimAccount ? previous.claimDay : undefined,
    };
  }
  await AsyncStorage.setItem(KEY, JSON.stringify(all));
}

export async function markAutoTaskDone(name: string, key: 'reward' | 'claimAccount'): Promise<void> {
  const all = await readAutoTasks();
  const current = all[name];
  if (!current) return;
  const day = localDay();
  if (key === 'reward') current.rewardDay = day;
  else current.claimDay = day;
  all[name] = current;
  await AsyncStorage.setItem(KEY, JSON.stringify(all));
}
