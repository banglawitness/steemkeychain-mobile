import {RouteProp, useNavigation, useRoute} from '@react-navigation/native';
import {StackNavigationProp} from '@react-navigation/stack';
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {MainTab, MainTabProvider} from '../navigation/MainTabContext';
import {RootStackParamList} from '../navigation/RootNavigator';
import BrowserScreen from './BrowserScreen';
import WalletScreen from './WalletScreen';

export default function HomeScreen() {
  const navigation = useNavigation<StackNavigationProp<RootStackParamList, 'Home'>>();
  const route = useRoute<RouteProp<RootStackParamList, 'Home'>>();
  const [tab, setTab] = useState<MainTab>(route.params?.tab === 'Browser' ? 'Browser' : 'Wallet');
  const [openUrl, setOpenUrl] = useState<string | undefined>(route.params?.url);

  const openTab = useCallback((next: MainTab, url?: string) => {
    setTab(next);
    if (url) setOpenUrl(url);
  }, []);

  useEffect(() => {
    const nextTab = route.params?.tab;
    const nextUrl = route.params?.url;
    if (!nextTab && !nextUrl) return;
    if (nextTab) setTab(nextTab);
    if (nextUrl) {
      setTab('Browser');
      setOpenUrl(nextUrl);
    }
    navigation.setParams({tab: undefined, url: undefined});
  }, [navigation, route.params?.tab, route.params?.url]);

  const value = useMemo(() => ({tab, openTab}), [tab, openTab]);

  return (
    <MainTabProvider value={value}>
      <View style={styles.screen}>
        <View
          style={[styles.pane, tab === 'Wallet' ? styles.shown : styles.hidden]}
          pointerEvents={tab === 'Wallet' ? 'auto' : 'none'}
          collapsable={false}
          removeClippedSubviews={false}>
          <WalletScreen />
        </View>
        <View
          style={[styles.pane, tab === 'Browser' ? styles.shown : styles.hidden]}
          pointerEvents={tab === 'Browser' ? 'auto' : 'none'}
          collapsable={false}
          removeClippedSubviews={false}>
          <BrowserScreen
            openUrl={openUrl}
            onOpenUrlConsumed={() => setOpenUrl(undefined)}
          />
        </View>
      </View>
    </MainTabProvider>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1},
  pane: {...StyleSheet.absoluteFill},
  shown: {opacity: 1, zIndex: 2},
  hidden: {opacity: 0, zIndex: 1},
});
