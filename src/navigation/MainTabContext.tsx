import React, {createContext, useContext} from 'react';

export type MainTab = 'Wallet' | 'Browser';

type MainTabContextValue = {
  tab: MainTab;
  openTab: (tab: MainTab, url?: string) => void;
};

const MainTabContext = createContext<MainTabContextValue | null>(null);

export function MainTabProvider({
  value,
  children,
}: {
  value: MainTabContextValue;
  children: React.ReactNode;
}) {
  return <MainTabContext.Provider value={value}>{children}</MainTabContext.Provider>;
}

export function useMainTab() {
  const value = useContext(MainTabContext);
  if (!value) throw new Error('useMainTab must be used inside Home.');
  return value;
}
