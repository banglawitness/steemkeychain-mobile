import {useFocusEffect} from '@react-navigation/native';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  BackHandler,
  Easing,
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Path} from 'react-native-svg';
import {WebView, WebViewMessageEvent, WebViewNavigation} from 'react-native-webview';
import {useVault} from '../auth/VaultContext';
import {steem_keychain} from '../browser/bridge';
import {
  AllowedOperation,
  BrowserLink,
  loadAllowed,
  loadDesktopSite,
  loadFavorites,
  loadHistory,
  loadSession,
  saveAllowed,
  saveDesktopSite,
  saveFavorites,
  saveHistory,
  saveSession,
} from '../browser/browserStore';
import {executeRequest, failureMessage, KeychainRequest, requestTitle, requiredRole} from '../browser/requests';
import BottomBar from '../components/BottomBar';
import RequestSheet from '../components/RequestSheet';
import {useMainTab} from '../navigation/MainTabContext';
import {Palette, useColors, useThemedStyles} from '../theme';
import {StoredAccount} from '../types';

type Tab = {id: number; url: string; title: string};
type Pending = {request: KeychainRequest; requestId: number};

const START = [
  {
    title: 'Community',
    sites: [
      {title: 'Steemit', url: 'https://steemit.com', line: 'Posts, replies, and communities'},
      {title: 'SteemPro', url: 'https://steempro.com', line: 'A full blogging front end'},
      {title: 'SteemX', url: 'https://steemx.org', line: 'Read and publish on Steem'},
    ],
  },
  {
    title: 'Trade',
    sites: [
      {title: 'SteemDex', url: 'https://steemdex.com', line: 'Token markets and swaps'},
    ],
  },
  {
    title: 'Tools',
    sites: [
      {title: 'SteemWorld', url: 'https://steemworld.org', line: 'Accounts, witnesses, and stats'},
      {title: 'Ecosynthesizer', url: 'https://ecosynthesizer.com', line: 'Steem, Hive, and Blurt explorers'},
    ],
  },
];

const EXPLORE = START.flatMap(group => group.sites);

const ADDRESS_BAR = 48;
const ADDRESS_FOCUS = 56;
const DESKTOP_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
let nextTabId = 1;

type Props = {
  openUrl?: string;
  onOpenUrlConsumed?: () => void;
};

export default function BrowserScreen({openUrl: openUrlProp, onOpenUrlConsumed}: Props = {}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const {tab: mainTab, openTab: openMainTab} = useMainTab();
  const {accounts, activeName, importAccounts} = useVault();
  const chromeHidden = useRef(false);
  const barLock = useRef(false);
  const barHeight = useRef(new Animated.Value(ADDRESS_BAR)).current;
  const addressSize = useRef(new Animated.Value(40)).current;
  const chromeTools = useRef(new Animated.Value(1)).current;
  const editingRef = useRef(false);
  const [barHidden, setBarHidden] = useState(false);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pageLoader, setPageLoader] = useState(false);
  const [progress, setProgress] = useState(0);
  const progressRef = useRef(0);
  const loadTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadOpen = useRef(false);
  const finishing = useRef(false);
  const settledUrl = useRef('');
  const startedAt = useRef(0);
  const webRefs = useRef<Record<number, WebView<{}> | null>>({});
  const sourcesRef = useRef<Record<number, string>>({});
  const loadedTabs = useRef<Record<number, boolean>>({});
  const pull = useRef(new Animated.Value(0)).current;
  const pullDistance = useRef(0);
  const pullHold = useRef(false);
  const [pullVisible, setPullVisible] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const cacheRef = useRef<WebView<{}>>(null);
  const trails = useRef<Record<number, string[]>>({});
  const addressRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const searchFor = useRef('');
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [tabs, setTabs] = useState<Tab[]>([{id: nextTabId++, url: '', title: 'New tab'}]);
  const [activeId, setActiveId] = useState(tabs[0].id);
  const [sources, setSources] = useState<Record<number, string>>({});
  const [stageHeight, setStageHeight] = useState(0);
  const [address, setAddress] = useState('');
  const [editingAddress, setEditingAddress] = useState(false);
  const [switcher, setSwitcher] = useState(false);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const [barOpen, setBarOpen] = useState(false);
  useFocusEffect(useCallback(() => {
    setBarOpen(false);
  }, []));
  const [history, setHistory] = useState<BrowserLink[]>([]);
  const [bookmarks, setBookmarks] = useState<BrowserLink[]>([]);
  const [home, setHome] = useState<'sites' | 'bookmarks' | 'settings'>('sites');
  const [desktop, setDesktop] = useState(false);
  const [settingNote, setSettingNote] = useState('');
  const [wiping, setWiping] = useState(false);
  const [allowed, setAllowed] = useState<AllowedOperation[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = tabs.find(tab => tab.id === activeId) || tabs[0];
  const activeWeb = () => webRefs.current[active.id] || null;

  useEffect(() => {
    Promise.all([loadHistory(), loadFavorites(), loadAllowed(), loadSession(), loadDesktopSite()]).then(([hist, saved, allow, session, desktopOn]) => {
      setHistory(hist);
      setBookmarks(saved);
      setAllowed(allow);
      setDesktop(desktopOn);
      if (session?.tabs.length) {
        const restored = session.tabs.map(tab => ({id: nextTabId++, url: tab.url, title: tab.title || 'New tab'}));
        const index = Math.min(Math.max(session.active, 0), restored.length - 1);
        const initial: Record<number, string> = {};
        restored.forEach(tab => {
          if (tab.url) initial[tab.id] = tab.url;
        });
        sourcesRef.current = initial;
        setSources(initial);
        setTabs(restored);
        setActiveId(restored[index].id);
        setAddress(restored[index].url);
      }
      setReady(true);
    });
  }, []);

  useEffect(() => {
    if (!ready) return;
    const activeIndex = Math.max(0, tabs.findIndex(tab => tab.id === activeId));
    saveSession({tabs: tabs.map(tab => ({url: tab.url, title: tab.title})), active: activeIndex});
  }, [ready, tabs, activeId]);

  useEffect(() => () => {
    if (loadTimer.current) clearInterval(loadTimer.current);
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);

  const stopCreep = () => {
    if (!loadTimer.current) return;
    clearInterval(loadTimer.current);
    loadTimer.current = null;
  };

  const beginLoad = () => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
    finishing.current = false;
    loadOpen.current = true;
    startedAt.current = Date.now();
    stopCreep();
    progressRef.current = 0.08;
    setPageLoader(false);
    setLoading(true);
    setProgress(0.08);
    loadTimer.current = setInterval(() => {
      const current = progressRef.current;
      if (current >= 0.9) return;
      const step = current < 0.35 ? 0.07 : current < 0.7 ? 0.025 : 0.008;
      const next = Math.min(0.9, current + step);
      progressRef.current = next;
      setProgress(next);
    }, 160);
  };

  const finishLoad = (url?: string) => {
    if (!loadOpen.current && progressRef.current === 0) return;
    if (url && url !== 'about:blank') settledUrl.current = url;
    if (finishing.current) return;
    finishing.current = true;
    loadOpen.current = false;
    stopCreep();
    progressRef.current = 1;
    setProgress(1);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      setLoading(false);
      setProgress(0);
      progressRef.current = 0;
      finishing.current = false;
      if (!pullHold.current) return;
      pullHold.current = false;
      Animated.timing(pull, {toValue: 0, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: false}).start(() => {
        setRefreshing(false);
        setPullVisible(false);
      });
    }, 180);
  };

  const noteProgress = (value: number) => {
    if (!loadOpen.current) return;
    if (value >= 1) {
      finishLoad();
      return;
    }
    const next = Math.max(progressRef.current, Math.min(0.9, value));
    if (next === progressRef.current) return;
    progressRef.current = next;
    setLoading(true);
    setProgress(next);
  };

  const slideAddressBar = (hide: boolean) => {
    if (!active.url || switcher || editingAddress) hide = false;
    if (chromeHidden.current === hide || barLock.current) return;
    chromeHidden.current = hide;
    barLock.current = true;
    if (!hide) setBarHidden(false);
    Animated.timing(barHeight, {
      toValue: hide ? 0 : editingRef.current ? ADDRESS_FOCUS : ADDRESS_BAR,
      duration: 160,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    }).start(() => {
      barLock.current = false;
      if (hide) setBarHidden(true);
    });
  };
  const updateTab = (id: number, patch: Partial<Tab>) => {
    setTabs(current => current.map(tab => (tab.id === id ? {...tab, ...patch} : tab)));
  };

  const showUrl = (url: string) => {
    const id = active.id;
    updateTab(id, {url, title: url});
    setAddress(url);
    settledUrl.current = '';
    loadedTabs.current[id] = false;
    if (sourcesRef.current[id] === url) webRefs.current[id]?.reload();
    else {
      sourcesRef.current = {...sourcesRef.current, [id]: url};
      setSources({...sourcesRef.current});
    }
    beginLoad();
  };

  const go = (url: string) => {
    const trail = trails.current[active.id] || [];
    trails.current[active.id] = trail[trail.length - 1] === url ? trail : [...trail, url];
    showUrl(url);
  };

  useEffect(() => {
    if (!ready || !openUrlProp) return;
    go(openUrlProp);
    onOpenUrlConsumed?.();
  }, [ready, openUrlProp]);

  const openUrl = (value: string) => {
    const url = destination(value);
    if (!url) return;
    searchFor.current = value.trim();
    go(url);
  };

  const chooseSuggestion = (url: string) => {
    if (blurTimer.current) clearTimeout(blurTimer.current);
    editingRef.current = false;
    Keyboard.dismiss();
    addressRef.current?.blur();
    setEditingAddress(false);
    growAddress(false);
    openUrl(url);
  };

  const growAddress = (open: boolean) => {
    Animated.parallel([
      Animated.timing(barHeight, {toValue: open ? ADDRESS_FOCUS : ADDRESS_BAR, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: false}),
      Animated.timing(addressSize, {toValue: open ? 46 : 40, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: false}),
      Animated.timing(chromeTools, {toValue: open ? 0 : 1, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: false}),
    ]).start();
  };

  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidHide', () => {
      if (!editingRef.current) return;
      editingRef.current = false;
      setEditingAddress(false);
      growAddress(false);
      addressRef.current?.blur();
    });
    return () => sub.remove();
  }, [addressSize, barHeight, chromeTools]);

  const focusAddress = () => {
    const next = withScheme(address);
    editingRef.current = true;
    setEditingAddress(true);
    if (chromeHidden.current) {
      chromeHidden.current = false;
      setBarHidden(false);
    }
    growAddress(true);
    if (next !== address) setAddress(next);
    setTimeout(() => {
      addressRef.current?.setNativeProps({selection: {start: next.length, end: next.length}});
    }, 30);
  };

  const editAddress = (value: string) => {
    if (/^https?:\/\//i.test(value)) {
      setAddress(value);
      return;
    }
    setAddress(`https://${value.replace(/^https?:?\/?\/?/i, '').replace(/^\/+/, '')}`);
  };

  const submitAddress = () => {
    if (blurTimer.current) clearTimeout(blurTimer.current);
    const next = destination(address);
    if (!next) return;
    openUrl(address);
    editingRef.current = false;
    setEditingAddress(false);
    growAddress(false);
    Keyboard.dismiss();
    addressRef.current?.setNativeProps({text: siteLabel(next)});
  };

  const bookmarked = bookmarks.some(item => item.url === active.url);
  const toggleBookmark = () => {
    if (!active.url.startsWith('http')) return;
    setBookmarks(current => {
      const next = bookmarked
        ? current.filter(item => item.url !== active.url)
        : [{url: active.url, title: active.title && active.title !== active.url ? active.title : siteLabel(active.url)}, ...current.filter(item => item.url !== active.url)].slice(0, 40);
      saveFavorites(next);
      return next;
    });
  };
  const removeBookmark = (url: string) => {
    setBookmarks(current => {
      const next = current.filter(item => item.url !== url);
      saveFavorites(next);
      return next;
    });
  };

  const toggleDesktop = () => {
    setDesktop(current => {
      const next = !current;
      saveDesktopSite(next);
      return next;
    });
    setSettingNote('');
  };

  const clearCache = () => {
    activeWeb()?.clearCache(true);
    activeWeb()?.clearFormData?.();
    setSettingNote('Cache cleared.');
    setWiping(true);
  };

  const clearBrowserHistory = () => {
    setHistory([]);
    saveHistory([]);
    setSettingNote('History cleared.');
  };

  const askClearCache = () => {
    Alert.alert('Clear cache', 'Saved page files and form data will be removed.', [
      {text: 'Cancel', style: 'cancel'},
      {text: 'OK', onPress: clearCache},
    ]);
  };

  const forgetAllowed = (entry: AllowedOperation) => {
    setAllowed(current => {
      const next = current.filter(item => item.host !== entry.host || item.username !== entry.username || item.type !== entry.type);
      saveAllowed(next);
      return next;
    });
  };

  const askClearHistory = () => {
    Alert.alert('Clear history', 'The list of pages you opened in this browser will be removed.', [
      {text: 'Cancel', style: 'cancel'},
      {text: 'OK', onPress: clearBrowserHistory},
    ]);
  };

  const rememberHistory = (url: string, title: string) => {
    if (!url.startsWith('http')) return;
    setHistory(current => {
      const next = [{url, title: title || url}, ...current.filter(item => item.url !== url)].slice(0, 40);
      saveHistory(next);
      return next;
    });
  };

  const respond = (payload: Record<string, unknown>) => {
    const script = `window.steem_keychain.onAnswerReceived("steem_keychain_response", ${JSON.stringify(payload)}); true;`;
    activeWeb()?.injectJavaScript(script);
  };

  const reject = (request: KeychainRequest, requestId: number, message: string) => {
    respond({
      success: false,
      error: 'user_cancel',
      message,
      data: publicData(request),
      request_id: requestId,
    });
  };

  const runRequest = async (
    request: KeychainRequest,
    requestId: number,
    account: StoredAccount,
    remember: boolean,
    interactive: boolean,
  ) => {
    setBusy(true);
    setError('');
    await new Promise<void>(resolve => setTimeout(resolve, 32));
    try {
      const result = await executeRequest(request, account, importAccounts);
      if (remember && requiredRole(request) === 'posting') {
        const host = hostname(request.domain);
        const entry = {host, username: account.name, type: request.type};
        setAllowed(current => {
          const next = current.some(item => item.host === host && item.username === account.name && item.type === request.type)
            ? current
            : [...current, entry];
          saveAllowed(next);
          return next;
        });
      }
      respond({
        success: true,
        result: result && typeof result === 'object' && 'signature' in (result as object) ? (result as {signature: string}).signature : result,
        publicKey: result && typeof result === 'object' && 'publicKey' in (result as object) ? (result as {publicKey: string}).publicKey : undefined,
        data: publicData(request),
        request_id: requestId,
        message: 'Request broadcast successfully.',
      });
      setPending(null);
    } catch (cause) {
      const message = failureMessage(cause);
      setError(message);
      if (!interactive) {
        respond({
          success: false,
          error: 'failed',
          message,
          data: publicData(request),
          request_id: requestId,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const onMessage = (event: WebViewMessageEvent) => {
    let message: {name?: string; request_id?: number; data?: KeychainRequest};
    try {
      message = JSON.parse(event.nativeEvent.data);
    } catch {
      return;
    }
    if (message.name === 'swHandshake_steem') {
      webRefs.current[active.id]?.injectJavaScript('window.steem_keychain.onAnswerReceived("steem_keychain_handshake"); true;');
      return;
    }
    if (message.name === 'pullMove') {
      if (pullHold.current || !active.url) return;
      const distance = Math.max(0, Math.min(240, Number((message.data as {distance?: number} | undefined)?.distance) || 0));
      pullDistance.current = distance;
      pull.setValue(distance);
      setPullVisible(distance > 24);
      return;
    }
    if (message.name === 'pullEnd') {
      if (pullHold.current || !active.url) return;
      const distance = Math.max(pullDistance.current, Number((message.data as {distance?: number} | undefined)?.distance) || 0);
      pullDistance.current = 0;
      if (distance >= 200) {
        pullHold.current = true;
        setPullVisible(true);
        setRefreshing(true);
        Animated.timing(pull, {toValue: 200, duration: 160, easing: Easing.out(Easing.cubic), useNativeDriver: false}).start();
        loadedTabs.current[active.id] = false;
        settledUrl.current = '';
        beginLoad();
        webRefs.current[active.id]?.reload();
        return;
      }
      Animated.timing(pull, {toValue: 0, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: false}).start(() => setPullVisible(false));
      return;
    }
    if (message.name === 'scroll') {
      const direction = (message.data as unknown as {direction?: string} | undefined)?.direction;
      if (direction === 'down') slideAddressBar(true);
      else if (direction === 'up') slideAddressBar(false);
      return;
    }
    if (message.name === 'pageLoader') {
      const visible = Boolean((message.data as unknown as {visible?: boolean} | undefined)?.visible);
      setPageLoader(visible);
      return;
    }
    if (message.name === 'pageInfo' && message.data) {
      const info = message.data as unknown as {title?: string; url?: string};
      if (info.title) updateTab(active.id, {title: info.title});
      if (info.url) rememberHistory(info.url, info.title || info.url);
      return;
    }
    if (message.name !== 'swRequest_steem' || !message.data || message.request_id == null) return;
    const request = {...message.data, domain: message.data.domain || active.url};
    const requestId = message.request_id;
    if (!accounts.length) {
      reject(request, requestId, 'Add a Steem account before approving a request.');
      return;
    }
    const username = String(request.username || '').toLowerCase();
    const host = hostname(request.domain);
    const trusted =
      requiredRole(request) === 'posting' &&
      allowed.some(item => item.host === host && item.username === username && item.type === request.type);
    const account = accounts.find(item => item.name === username);
    if (trusted && account) {
      runRequest(request, requestId, account, false, false);
      return;
    }
    setError('');
    setPending({request, requestId});
  };

  const onNavigation = (state: WebViewNavigation) => {
    setCanGoBack(state.canGoBack);
    setCanGoForward(state.canGoForward);
    if (state.url && state.url !== 'about:blank') {
      setAddress(state.url);
      updateTab(active.id, {url: state.url, title: state.title || active.title});
    }
    if (state.loading === false && state.url && state.url !== 'about:blank' && Date.now() - startedAt.current > 250) {
      finishLoad(state.url);
    }
  };

  const typing = editingAddress && address.trim() !== (active.url || '').trim();
  const query = typing ? address.trim().toLowerCase() : '';
  const showSuggestions = !switcher && editingAddress && (Boolean(query) || Boolean(active.url));
  const startPage = !switcher && !active.url && !query;
  const matchesSite = (item: {title: string; url: string}) => {
    if (!query) return true;
    return `${item.title} ${item.url}`.toLowerCase().includes(query);
  };
  const exploreHits = showSuggestions ? EXPLORE.filter(matchesSite) : [];
  const exploreUrls = new Set(exploreHits.map(item => item.url));
  const historyHits = showSuggestions
    ? history.filter(item => !exploreUrls.has(item.url) && matchesSite(item)).slice(0, 5)
    : [];
  const openTab = () => {
    if (blurTimer.current) clearTimeout(blurTimer.current);
    const tab = {id: nextTabId++, url: '', title: 'New tab'};
    setTabs(current => [...current, tab]);
    setActiveId(tab.id);
    setAddress('');
    setSwitcher(false);
    setEditingAddress(false);
    Keyboard.dismiss();
  };
  const closeTab = (id: number) => {
    delete trails.current[id];
    delete webRefs.current[id];
    delete loadedTabs.current[id];
    const nextSources = {...sourcesRef.current};
    delete nextSources[id];
    sourcesRef.current = nextSources;
    setSources(nextSources);
    setTabs(current => {
      const next = current.filter(item => item.id !== id);
      if (!next.length) {
        const fresh = {id: nextTabId++, url: '', title: 'New tab'};
        setActiveId(fresh.id);
        setAddress('');
        return [fresh];
      }
      if (id === activeId) {
        setActiveId(next[0].id);
        setAddress(next[0].url);
      }
      return next;
    });
  };

  const showHome = () => {
    const id = active.id;
    trails.current[id] = [];
    updateTab(id, {url: '', title: 'New tab'});
    const nextSources = {...sourcesRef.current};
    delete nextSources[id];
    sourcesRef.current = nextSources;
    setSources(nextSources);
    delete webRefs.current[id];
    delete loadedTabs.current[id];
    setAddress('');
    setCanGoBack(false);
    setCanGoForward(false);
    setEditingAddress(false);
    Keyboard.dismiss();
  };

  const backInBrowser = () => {
    if (mainTab !== 'Browser') return false;
    if (switcher) {
      setSwitcher(false);
      return true;
    }
    if (editingAddress) {
      setEditingAddress(false);
      Keyboard.dismiss();
      setAddress(active.url);
      return true;
    }
    if (pending) {
      reject(pending.request, pending.requestId, 'Request was canceled by the user.');
      setPending(null);
      setError('');
      return true;
    }
    if (canGoBack) {
      activeWeb()?.goBack();
      return true;
    }
    const trail = trails.current[active.id] || [];
    if (trail.length > 1) {
      const next = trail.slice(0, -1);
      trails.current[active.id] = next;
      showUrl(next[next.length - 1]);
      return true;
    }
    if (active.url) {
      showHome();
      return true;
    }
    openMainTab('Wallet');
    return true;
  };

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => backInBrowser());
    return () => sub.remove();
  });

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <Animated.View style={[styles.barClip, {height: barHeight}]}>
          <View style={styles.toolbar}>
            <Animated.View
              pointerEvents={editingAddress ? 'none' : 'auto'}
              style={{width: chromeTools.interpolate({inputRange: [0, 1], outputRange: [0, 36]}), opacity: chromeTools, overflow: 'hidden'}}>
              <Pressable style={styles.barButton} onPress={showHome} accessibilityLabel="Home">
                <HomeMark color={colors.text} />
              </Pressable>
            </Animated.View>
            <View style={styles.addressWrap}>
              <Animated.View style={{height: addressSize}}>
              <TextInput
                ref={addressRef}
                style={[styles.address, styles.addressFill, editingAddress ? styles.addressGo : styles.addressIdle, !editingAddress && active.url.startsWith('http') && styles.addressLoaded]}
                value={editingAddress ? address : siteLabel(address)}
                onChangeText={editAddress}
                onFocus={focusAddress}
                onBlur={() => {
                  if (blurTimer.current) clearTimeout(blurTimer.current);
                  blurTimer.current = setTimeout(() => {
                    editingRef.current = false;
                    setEditingAddress(false);
                    growAddress(false);
                    if (/^https?:\/\/$/i.test(address.trim())) {
                      setAddress(active.url);
                      addressRef.current?.setNativeProps({text: siteLabel(active.url)});
                      return;
                    }
                    addressRef.current?.setNativeProps({text: siteLabel(address)});
                  }, 160);
                }}
                onSubmitEditing={submitAddress}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                inputMode="url"
                returnKeyType="go"
                placeholder="Search or enter a site"
                placeholderTextColor={colors.muted}
              />
              </Animated.View>
              {editingAddress ? (
                <View style={styles.addressGlobe} pointerEvents="none">
                  <GlobeMark color={colors.muted} />
                </View>
              ) : active.url.startsWith('http') ? (
                <View style={styles.addressSite} pointerEvents="none">
                  <Favicon url={active.url} />
                  <Text style={styles.addressSiteText} numberOfLines={1}>{siteLabel(active.url)}</Text>
                </View>
              ) : null}
              {editingAddress ? (
                <Pressable style={styles.go} onPressIn={submitAddress} hitSlop={8} accessibilityLabel="Open address">
                  <View style={[styles.goFace, !destination(address) && styles.goFaceOff]}>
                    <GoMark color={destination(address) ? colors.onAccent : colors.muted} />
                  </View>
                </Pressable>
              ) : null}
              {!editingAddress && active.url.startsWith('http') ? (
                <Pressable style={styles.star} onPress={toggleBookmark} hitSlop={8} accessibilityLabel={bookmarked ? 'Remove bookmark' : 'Add bookmark'}>
                  <StarIcon filled={bookmarked} color={bookmarked ? colors.accent : colors.muted} />
                </Pressable>
              ) : null}
            </View>
            <Animated.View
              pointerEvents={editingAddress ? 'none' : 'auto'}
              style={{width: chromeTools.interpolate({inputRange: [0, 1], outputRange: [0, 62]}), opacity: chromeTools, overflow: 'hidden', flexDirection: 'row', alignItems: 'center'}}>
                <Pressable style={styles.addTab} onPressIn={openTab} hitSlop={6}>
                  <Text style={styles.addTabText}>+</Text>
                </Pressable>
                <Pressable style={styles.countButton} onPress={() => setSwitcher(value => !value)} hitSlop={6}>
                  <Text style={styles.countText}>{tabs.length}</Text>
                </Pressable>
            </Animated.View>
          </View>
      </Animated.View>
      {barHidden && active.url && !switcher ? (
        <Pressable style={styles.peek} onPressIn={() => slideAddressBar(false)} />
      ) : null}
      {loading && !pageLoader ? (
        <View style={styles.progressTrack}>
          <View style={[styles.progressBar, {width: `${Math.max(6, Math.round(progress * 100))}%`}]} />
        </View>
      ) : null}
      <View
        style={styles.stage}
        onLayout={event => {
          const next = Math.round(event.nativeEvent.layout.height);
          if (next > 0) setStageHeight(current => (current === next ? current : next));
        }}>
        {startPage ? (
          <ScrollView style={styles.web} contentContainerStyle={[styles.start, {paddingBottom: insets.bottom + 150}]} keyboardShouldPersistTaps="handled">
            <View style={styles.homeSwitch}>
              {([
                ['sites', 'Sites'],
                ['bookmarks', 'Bookmarks'],
                ['settings', 'Settings'],
              ] as const).map(([id, label]) => {
                const on = home === id;
                return (
                  <Pressable key={id} style={[styles.homeTab, on && styles.homeTabOn]} onPress={() => setHome(id)}>
                    <Text style={[styles.homeTabText, on && styles.homeTabTextOn]} numberOfLines={1}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
            {home === 'settings' ? (
              <View style={styles.startGroup}>
                <Text style={styles.startKicker}>This browser</Text>
                <View style={styles.panel}>
                  <View style={styles.siteRow}>
                    <View style={styles.startCopy}>
                      <Text style={styles.siteTitle}>Desktop site</Text>
                      <Text style={styles.siteLine}>Open pages with a desktop layout.</Text>
                    </View>
                    <Pressable
                      style={[styles.track, desktop && styles.trackOn]}
                      onPress={toggleDesktop}
                      accessibilityLabel="Desktop site">
                      <View style={[styles.knob, desktop && styles.knobOn]} />
                    </Pressable>
                  </View>
                  <Pressable style={[styles.siteRow, styles.rowLine]} onPress={askClearCache}>
                    <View style={styles.startCopy}>
                      <Text style={styles.siteTitle}>Clear cache</Text>
                      <Text style={styles.siteLine}>Load sites fresh, without saved page files.</Text>
                    </View>
                  </Pressable>
                  <Pressable style={[styles.siteRow, styles.rowLine]} onPress={askClearHistory}>
                    <View style={styles.startCopy}>
                      <Text style={styles.siteTitle}>Clear history</Text>
                      <Text style={styles.siteLine}>Remove the pages opened in this browser.</Text>
                    </View>
                  </Pressable>
                </View>
                <Text style={styles.startKicker}>Don't ask again</Text>
                {allowed.length ? (
                  <View style={styles.panel}>
                    {allowed.map((item, index) => (
                      <View key={`${item.host}-${item.username}-${item.type}`} style={[styles.siteRow, index > 0 && styles.rowLine]}>
                        <View style={styles.startCopy}>
                          <Text style={styles.siteTitle} numberOfLines={1}>{item.host}</Text>
                          <Text style={styles.siteLine} numberOfLines={1}>@{item.username} · {requestTitle(item.type)}</Text>
                        </View>
                        <Pressable hitSlop={8} onPress={() => forgetAllowed(item)} accessibilityLabel={`Turn off ${requestTitle(item.type)} on ${item.host}`}>
                          <Text style={styles.removeQuiet}>Remove</Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text style={styles.emptyLine}>No sites are set to skip confirmation.</Text>
                )}
                {settingNote ? <Text style={styles.settingNote}>{settingNote}</Text> : null}
              </View>
            ) : home === 'sites' ? (
              <>
                {START.map(group => (
                  <View key={group.title} style={styles.startGroup}>
                    <Text style={styles.startKicker}>{group.title}</Text>
                    <View style={styles.panel}>
                      {group.sites.map((site, index) => (
                        <Pressable key={site.url} style={[styles.siteRow, index > 0 && styles.rowLine]} onPress={() => chooseSuggestion(site.url)}>
                          <SiteIcon url={site.url} title={site.title} />
                          <View style={styles.startCopy}>
                            <Text style={styles.siteTitle}>{site.title}</Text>
                            <Text style={styles.siteLine} numberOfLines={1}>{site.line}</Text>
                          </View>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ))}
                <Text style={styles.startKicker}>History</Text>
                {history.length ? (
                  <View style={styles.panel}>
                    {history.map((item, index) => (
                      <Pressable key={item.url} style={[styles.siteRow, index > 0 && styles.rowLine]} onPress={() => chooseSuggestion(item.url)}>
                        <SiteIcon url={item.url} title={item.title || siteLabel(item.url)} />
                        <View style={styles.startCopy}>
                          <Text style={styles.siteTitle} numberOfLines={1}>{item.title || siteLabel(item.url)}</Text>
                          <Text style={styles.siteLine} numberOfLines={1}>{siteLabel(item.url)}</Text>
                        </View>
                      </Pressable>
                    ))}
                  </View>
                ) : (
                  <Text style={styles.emptyLine}>Pages you open will show up here.</Text>
                )}
              </>
            ) : bookmarks.length ? (
              <View style={[styles.panel, styles.panelGap]}>
                {bookmarks.map((item, index) => (
                  <View key={item.url} style={[styles.siteRow, index > 0 && styles.rowLine]}>
                    <Pressable style={styles.bookmarkMain} onPress={() => chooseSuggestion(item.url)}>
                      <SiteIcon url={item.url} title={item.title || siteLabel(item.url)} />
                      <View style={styles.startCopy}>
                        <Text style={styles.siteTitle} numberOfLines={1}>{item.title || siteLabel(item.url)}</Text>
                        <Text style={styles.siteLine} numberOfLines={1}>{siteLabel(item.url)}</Text>
                      </View>
                    </Pressable>
                    <Pressable hitSlop={8} onPress={() => removeBookmark(item.url)} accessibilityLabel={`Remove ${item.title}`}>
                      <Text style={styles.remove}>×</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            ) : (
              <Text style={styles.emptyLine}>No bookmarks yet. Open a page and tap the star.</Text>
            )}
          </ScrollView>
        ) : <View style={styles.web} />}
        <View
          style={[
            styles.pageLayer,
            ready && !startPage && stageHeight > 0 && sources[active.id] ? {height: stageHeight} : styles.keptHost,
          ]}
          pointerEvents={startPage ? 'none' : 'auto'}
          collapsable={false}>
          {tabs.map(tab => {
            const uri = sources[tab.id];
            if (!uri || stageHeight <= 0) return null;
            const shown = tab.id === active.id && !startPage;
            const frame = {height: stageHeight, width: '100%' as const, backgroundColor: colors.background};
            return (
              <View key={`${tab.id}-${desktop ? 'desktop' : 'mobile'}`} style={shown ? frame : styles.keptHost} collapsable={false} pointerEvents={shown ? 'auto' : 'none'}>
              <WebView
                ref={node => { webRefs.current[tab.id] = node; }}
                source={{uri}}
                style={frame}
                pointerEvents={shown ? 'auto' : 'none'}
                userAgent={desktop ? DESKTOP_AGENT : undefined}
                injectedJavaScriptBeforeContentLoaded={steem_keychain}
                injectedJavaScript={PAGE_SCRIPT}
                onMessage={event => {
                  if (tab.id !== active.id) return;
                  onMessage(event);
                }}
                onNavigationStateChange={state => {
                  if (state.url && state.url !== 'about:blank') updateTab(tab.id, {url: state.url, title: state.title || tab.title});
                  if (tab.id !== active.id) return;
                  onNavigation(state);
                }}
                onLoadStart={event => {
                  if (tab.id !== active.id || loadedTabs.current[tab.id]) return;
                  const url = event.nativeEvent.url || '';
                  if (!url || url === 'about:blank' || url === settledUrl.current) return;
                  beginLoad();
                }}
                onLoadProgress={event => {
                  if (tab.id === active.id && !loadedTabs.current[tab.id]) noteProgress(event.nativeEvent.progress);
                }}
                onLoadEnd={event => {
                  loadedTabs.current[tab.id] = true;
                  webRefs.current[tab.id]?.injectJavaScript(PAGE_SCRIPT);
                  if (tab.id === active.id) finishLoad(event.nativeEvent.url);
                }}
                onError={() => {
                  if (tab.id !== active.id) return;
                  const query = searchFor.current.trim();
                  if (!query || active.url.includes('google.com/search?')) {
                    finishLoad();
                    return;
                  }
                  searchFor.current = '';
                  go(searchUrl(query));
                }}
                onShouldStartLoadWithRequest={event => {
                  const url = event.url || '';
                  return url.startsWith('http://') || url.startsWith('https://') || url === 'about:blank';
                }}
                onOpenWindow={event => {
                  const url = event.nativeEvent.targetUrl;
                  if (url && (url.startsWith('http://') || url.startsWith('https://'))) go(url);
                }}
                allowsBackForwardNavigationGestures
                setSupportMultipleWindows={false}
                originWhitelist={['http://*', 'https://*']}
              />
              </View>
            );
          })}
        </View>
        {pullVisible || refreshing ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.pullWrap,
              {
                opacity: pull.interpolate({inputRange: [0, 12, 40], outputRange: [0, 0.55, 1], extrapolate: 'clamp'}),
                top: pull.interpolate({inputRange: [0, 200, 240], outputRange: [0, 28, 36], extrapolate: 'clamp'}),
              },
            ]}>
            <View style={styles.pullBadge}>
              {refreshing ? <ActivityIndicator color={colors.accent} /> : (
                <Animated.View style={{transform: [{rotate: pull.interpolate({inputRange: [0, 200], outputRange: ['0deg', '180deg'], extrapolate: 'clamp'})}]}}>
                  <PullMark color={colors.accent} />
                </Animated.View>
              )}
            </View>
          </Animated.View>
        ) : null}
        {switcher ? (
          <ScrollView style={styles.switcher} contentContainerStyle={styles.homeContent}>
            <Text style={styles.heading}>{tabs.length} {tabs.length === 1 ? 'tab' : 'tabs'}</Text>
            {tabs.map(tab => (
              <Pressable
                key={tab.id}
                style={[styles.switchCard, tab.id === active.id && styles.tabOn]}
                onPress={() => {
                if (tab.id !== active.id) {
                  setActiveId(tab.id);
                  setAddress(tab.url);
                }
                  setSwitcher(false);
                }}>
                <SiteIcon url={tab.url} title={siteLabel(tab.url) || 'New tab'} />
                <View style={styles.switchCopy}>
                  <Text style={styles.siteTitle} numberOfLines={1}>{tab.title && tab.title !== 'New tab' ? tab.title : (siteLabel(tab.url) || 'New tab')}</Text>
                  <Text style={styles.siteLine} numberOfLines={1}>{tab.url ? siteLabel(tab.url) : 'Empty tab'}</Text>
                </View>
                <Pressable hitSlop={8} onPress={() => closeTab(tab.id)} accessibilityLabel="Close tab">
                  <Text style={styles.close}>×</Text>
                </Pressable>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
        {showSuggestions && (exploreHits.length || historyHits.length) ? (
          <ScrollView style={styles.suggest} keyboardShouldPersistTaps="always" keyboardDismissMode="none">
            {exploreHits.length ? <Text style={styles.suggestHead}>Explore</Text> : null}
            {exploreHits.map(item => (
              <Pressable
                key={item.url}
                style={styles.suggestRow}
                onPress={() => chooseSuggestion(item.url)}>
                <SiteIcon url={item.url} title={item.title} />
                <View style={styles.startCopy}>
                  <Text style={styles.suggestTitle} numberOfLines={1}>{item.title}</Text>
                  <Text style={styles.suggestUrl} numberOfLines={1}>{siteLabel(item.url)}</Text>
                </View>
              </Pressable>
            ))}
            {historyHits.length ? <Text style={styles.suggestHead}>History</Text> : null}
            {historyHits.map(item => (
              <Pressable
                key={item.url}
                style={styles.suggestRow}
                onPress={() => chooseSuggestion(item.url)}>
                <SiteIcon url={item.url} title={item.title || siteLabel(item.url)} />
                <View style={styles.startCopy}>
                  <Text style={styles.suggestTitle} numberOfLines={1}>{item.title || siteLabel(item.url)}</Text>
                  <Text style={styles.suggestUrl} numberOfLines={1}>{siteLabel(item.url)}</Text>
                </View>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
      </View>
      {wiping ? (
        <View style={styles.cacheClip} pointerEvents="none">
          <WebView<{}>
            ref={cacheRef}
            source={{html: '<!DOCTYPE html><html><body></body></html>'}}
            style={styles.cacheWeb}
            onLoadEnd={() => {
              cacheRef.current?.clearCache(true);
              cacheRef.current?.clearFormData?.();
              setWiping(false);
            }}
          />
        </View>
      ) : null}
      {pending ? (
        <RequestSheet
          request={pending.request}
          accounts={accounts}
          activeName={activeName}
          busy={busy}
          error={error}
          onReject={() => {
            reject(pending.request, pending.requestId, 'Request was canceled by the user.');
            setPending(null);
            setError('');
          }}
          onApprove={(account, remember) => runRequest(pending.request, pending.requestId, account, remember, true)}
        />
      ) : null}
      {barOpen ? (
        <View style={[styles.bottomDock, {bottom: insets.bottom + 12}]} pointerEvents="box-none">
          <BottomBar current="Browser" />
        </View>
      ) : null}
      <View style={[styles.dock, {bottom: insets.bottom + (barOpen ? 122 : 64)}]} pointerEvents="box-none">
        <Pressable style={[styles.dockHandle, styles.dockHandleAlone]} onPress={() => setBarOpen(value => !value)}>
          <Text style={styles.dockGlyph}>{barOpen ? '›' : '‹'}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function StarIcon({filled, color}: {filled: boolean; color: string}) {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24">
      <Path
        d="M12 3.2l2.35 5.02 5.5.67-4.08 3.76 1.1 5.45L12 15.77 7.13 18.1l1.1-5.45L4.15 8.89l5.5-.67L12 3.2z"
        fill={filled ? color : 'none'}
        stroke={color}
        strokeWidth={1.7}
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function IconButton({glyph, disabled, onPress}: {glyph: string; disabled?: boolean; onPress: () => void}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable style={[styles.barButton, disabled && styles.dim]} disabled={disabled} onPress={onPress}>
      <Text style={styles.barGlyph}>{glyph}</Text>
    </Pressable>
  );
}

function PullMark({color}: {color: string}) {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24">
      <Path d="M12 6v8" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
      <Path d="M8.5 11.5 12 15l3.5-3.5" stroke={color} strokeWidth={2.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M7 16.5a6 6 0 1 0 1.6-5.2" stroke={color} strokeWidth={2.2} fill="none" strokeLinecap="round" />
    </Svg>
  );
}

function HomeMark({color}: {color: string}) {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24">
      <Path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1v-9.5z" fill={color} />
    </Svg>
  );
}

function faviconSources(url: string) {
  const host = siteLabel(url);
  if (!host || /\s/.test(host)) return [];
  const site = `https://${host}`;
  return [
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`,
    `https://www.google.com/s2/favicons?domain_url=${encodeURIComponent(site)}&sz=64`,
    `https://icons.duckduckgo.com/ip3/${encodeURIComponent(host)}.ico`,
  ];
}

function Favicon({url}: {url: string}) {
  const colors = useColors();
  const sources = faviconSources(url);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(0);
  }, [url]);
  const uri = sources[index];
  if (!uri) return <GlobeMark color={colors.muted} />;
  return (
    <Image
      key={uri}
      source={{uri}}
      style={{width: 16, height: 16}}
      onError={() => setIndex(current => current + 1)}
    />
  );
}

function SiteIcon({url, title}: {url: string; title: string}) {
  const styles = useThemedStyles(makeStyles);
  const host = siteLabel(url);
  const sources = faviconSources(url);
  const [index, setIndex] = useState(0);
  const letter = (title || host || '?').trim().slice(0, 1).toUpperCase() || '?';
  useEffect(() => {
    setIndex(0);
  }, [url]);
  const uri = sources[index];
  return (
    <View style={styles.siteMark}>
      {uri ? (
        <Image key={uri} source={{uri}} style={styles.siteIcon} onError={() => setIndex(current => current + 1)} />
      ) : (
        <Text style={styles.siteMarkText}>{letter}</Text>
      )}
    </View>
  );
}

function GlobeMark({color}: {color: string}) {
  return (
    <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
      <Path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" stroke={color} strokeWidth={1.8} />
      <Path d="M3.2 12h17.6" stroke={color} strokeWidth={1.8} />
      <Path d="M12 3c2.4 2.5 3.6 5.5 3.6 9s-1.2 6.5-3.6 9c-2.4-2.5-3.6-5.5-3.6-9s1.2-6.5 3.6-9z" stroke={color} strokeWidth={1.8} />
    </Svg>
  );
}

function GoMark({color}: {color: string}) {
  return (
    <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
      <Path d="M5 12h12" stroke={color} strokeWidth={2.4} strokeLinecap="round" />
      <Path d="M13 6.5 18.5 12 13 17.5" stroke={color} strokeWidth={2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function siteLabel(value: string) {
  if (!value) return '';
  try {
    return new URL(value).hostname.replace(/^www\./, '');
  } catch {
    return value;
  }
}

function searchUrl(query: string) {
  return `https://www.google.com/search?q=${encodeURIComponent(query.trim())}`;
}

function withScheme(value: string) {
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed.replace(/^\/+/, '')}`;
}

function destination(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed || /^https?:\/\/$/i.test(trimmed)) return null;
  const looksLikeSite = !/\s/.test(trimmed) && (/^https?:\/\//i.test(trimmed) || /[a-z0-9-]+\.[a-z]{2,}/i.test(trimmed));
  if (looksLikeSite) {
    const url = safeUrl(trimmed);
    if (url) return url;
  }
  return searchUrl(trimmed);
}

function safeUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withProtocol);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

function hostname(domain: unknown) {
  try {
    return new URL(String(domain || '')).hostname;
  } catch {
    return '';
  }
}

function publicData(request: KeychainRequest) {
  if (request.type !== 'addAccount') return request;
  const copy = {...request};
  delete copy.keys;
  return copy;
}

const PAGE_SCRIPT = `
(function () {
  function send(payload) {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(payload));
  }
  send({name:'pageInfo', data:{title:document.title, url:location.href}});
  if (!window.__steemLoaderWatch) {
    window.__steemLoaderWatch = true;
    var loaderSeen = false;
    function topLoader() {
      var width = window.innerWidth || 1;
      var spots = [12, Math.floor(width * 0.3), Math.floor(width * 0.6), width - 12];
      for (var i = 0; i < spots.length; i++) {
        var stack = document.elementsFromPoint(spots[i], 2);
        if (!stack) continue;
        for (var j = 0; j < stack.length && j < 6; j++) {
          var el = stack[j];
          if (!el || el === document.documentElement || el === document.body) continue;
          var style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
          var pos = style.position;
          if (pos !== 'fixed' && pos !== 'absolute' && pos !== 'sticky') continue;
          var rect = el.getBoundingClientRect();
          if (rect.top <= 10 && rect.height >= 1 && rect.height <= 8 && rect.width >= 32) return true;
        }
      }
      return false;
    }
    setInterval(function () {
      var visible = false;
      try { visible = topLoader(); } catch (error) { visible = false; }
      if (visible === loaderSeen) return;
      loaderSeen = visible;
      send({name:'pageLoader', data:{visible:visible}});
    }, 350);
  }
  if (window.__steemScrollWatch) return true;
  window.__steemScrollWatch = true;
  var lastY = 0;
  var lastDir = '';
  var pullStartX = 0;
  var pullStartY = 0;
  var pullReady = false;
  var pullSent = -1;
  function pageAtTop() {
    var top = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    return top <= 1;
  }
  function reportPull(distance) {
    var next = Math.max(0, Math.min(240, Math.round(distance)));
    if (next === pullSent) return;
    pullSent = next;
    send({name:'pullMove', data:{distance:next}});
  }
  function endPull() {
    if (pullSent < 0) return;
    send({name:'pullEnd', data:{distance:Math.max(0, pullSent)}});
    pullSent = -1;
    pullReady = false;
  }
  document.addEventListener('touchstart', function (event) {
    if (!event.touches || !event.touches[0]) return;
    lastY = event.touches[0].clientY;
    pullStartX = event.touches[0].clientX;
    pullStartY = lastY;
    pullReady = pageAtTop();
    pullSent = -1;
  }, {passive:true, capture:true});
  document.addEventListener('touchmove', function (event) {
    if (!event.touches || !event.touches[0]) return;
    var y = event.touches[0].clientY;
    if (pullReady) {
      var drag = y - pullStartY;
      var sideways = Math.abs(event.touches[0].clientX - pullStartX);
      if (!pageAtTop() || (sideways > 36 && sideways > drag)) endPull();
      else if (drag > 0) reportPull(drag);
    }
    var delta = lastY - y;
    if (Math.abs(delta) < 28) return;
    var dir = delta > 0 ? 'down' : 'up';
    lastY = y;
    if (dir === lastDir) return;
    var now = Date.now();
    if (now - (window.__steemScrollAt || 0) < 280) return;
    window.__steemScrollAt = now;
    lastDir = dir;
    send({name:'scroll', data:{direction:dir}});
  }, {passive:true, capture:true});
  document.addEventListener('touchend', endPull, {passive:true, capture:true});
  document.addEventListener('touchcancel', endPull, {passive:true, capture:true});
  return true;
})();
true;
`;

function edge(c: Palette) {
  return c.background === '#eef4f3' ? '#c5d9d6' : '#2c4a47';
}

function lift(c: Palette) {
  return {
    shadowColor: c.text,
    shadowOffset: {width: 0, height: 1},
    shadowOpacity: c.background === '#eef4f3' ? 0.05 : 0.16,
    shadowRadius: 2,
    elevation: 1,
  };
}

function makeStyles(c: Palette) {
  const line = edge(c);
  return StyleSheet.create({
  screen: {flex: 1, backgroundColor: c.background},
  peek: {position: 'absolute', top: 0, left: 0, right: 0, height: 28, zIndex: 6},
  barClip: {overflow: 'hidden', backgroundColor: c.background},
  toolbar: {flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, gap: 6, backgroundColor: c.background},
  barButton: {width: 36, height: 36, borderRadius: 8, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: line, ...lift(c)},
  barGlyph: {color: c.text, fontSize: 22, fontWeight: '700', lineHeight: 24},
  dim: {opacity: 0.3},
  addressWrap: {flex: 1, justifyContent: 'center'},
  address: {backgroundColor: c.card, color: c.text, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, paddingHorizontal: 14, paddingVertical: 0, fontSize: 15, textAlignVertical: 'center', ...lift(c)},
  addressFill: {height: '100%'},
  addressIdle: {textAlign: 'center', fontSize: 14, fontWeight: '600'},
  addressLoaded: {paddingRight: 36, color: 'transparent'},
  addressSite: {position: 'absolute', left: 10, right: 36, top: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8},
  addressSiteText: {color: c.text, fontSize: 14, fontWeight: '600', flexShrink: 1},
  addressGo: {paddingLeft: 34, paddingRight: 44, textAlign: 'left'},
  addressGlobe: {position: 'absolute', left: 12, top: 0, bottom: 0, justifyContent: 'center'},
  star: {position: 'absolute', right: 8, top: 0, bottom: 0, justifyContent: 'center'},
  go: {position: 'absolute', right: 6, top: 0, bottom: 0, width: 32, alignItems: 'center', justifyContent: 'center'},
  goFace: {width: 28, height: 28, borderRadius: 14, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center'},
  goFaceOff: {backgroundColor: c.line},
  addTab: {width: 32, height: 36, alignItems: 'center', justifyContent: 'center'},
  addTabText: {color: c.text, fontSize: 22, fontWeight: '500', lineHeight: 24},
  countButton: {width: 28, height: 28, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center', ...lift(c)},
  countText: {color: c.text, fontSize: 12, fontWeight: '800'},
  switchCard: {flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.card, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, paddingHorizontal: 12, paddingVertical: 12, marginBottom: 8, ...lift(c)},
  switchCopy: {flex: 1},
  tabOn: {backgroundColor: c.accentWash, borderColor: c.accent},
  close: {color: c.muted, fontSize: 20, paddingHorizontal: 4},
  bottomDock: {position: 'absolute', left: 0, right: 0, alignItems: 'center'},
  dock: {position: 'absolute', left: 0, right: 0},
  dockHandle: {width: 36, height: 44, borderTopLeftRadius: 8, borderBottomLeftRadius: 8, backgroundColor: c.card, borderWidth: StyleSheet.hairlineWidth, borderColor: line, borderRightWidth: 0, alignItems: 'center', justifyContent: 'center', ...lift(c)},
  dockHandleAlone: {alignSelf: 'flex-end'},
  dockGlyph: {color: c.text, fontSize: 18, fontWeight: '700'},
  suggest: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.background, zIndex: 30, elevation: 30},
  suggestHead: {color: c.muted, fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6},
  suggestRow: {flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: line},
  suggestTitle: {color: c.text, fontSize: 15, fontWeight: '800'},
  suggestUrl: {color: c.muted, fontSize: 12, marginTop: 2},
  progressTrack: {height: 3, backgroundColor: c.line},
  progressBar: {height: 3, backgroundColor: c.accent},
  start: {paddingHorizontal: 16, paddingTop: 12},
  homeSwitch: {
    flexDirection: 'row',
    marginBottom: 4,
    padding: 3,
    borderRadius: 8,
    backgroundColor: c.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: line,
    ...lift(c),
  },
  homeTab: {flex: 1, borderRadius: 6, paddingVertical: 8, alignItems: 'center'},
  homeTabOn: {backgroundColor: c.accentSoft},
  homeTabText: {color: c.muted, fontSize: 13, fontWeight: '700'},
  homeTabTextOn: {color: c.accentDeep},
  panel: {backgroundColor: c.card, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: line, overflow: 'hidden', ...lift(c)},
  panelGap: {marginTop: 12},
  siteRow: {flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 12},
  rowLine: {borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: line},
  siteMark: {width: 36, height: 36, borderRadius: 8, backgroundColor: c.background, alignItems: 'center', justifyContent: 'center', overflow: 'hidden'},
  siteIcon: {width: 22, height: 22},
  siteMarkText: {color: c.accentDeep, fontSize: 16, fontWeight: '800'},
  siteTitle: {color: c.text, fontSize: 15, fontWeight: '800'},
  siteLine: {color: c.muted, fontSize: 12, lineHeight: 16, marginTop: 2},
  bookmarkMain: {flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12},
  track: {width: 36, height: 20, borderRadius: 10, backgroundColor: c.line, padding: 2, justifyContent: 'center'},
  trackOn: {backgroundColor: c.accent},
  knob: {width: 16, height: 16, borderRadius: 8, backgroundColor: c.card},
  knobOn: {alignSelf: 'flex-end'},
  removeQuiet: {color: c.danger, fontSize: 13, fontWeight: '800'},
  settingNote: {color: c.accentDeep, fontSize: 13, fontWeight: '700', marginTop: 12, marginLeft: 4},
  emptyLine: {color: c.muted, fontSize: 13, lineHeight: 18, marginTop: 8, marginBottom: 8, marginLeft: 4},
  remove: {color: c.muted, fontSize: 22, fontWeight: '500', paddingHorizontal: 4},
  startGroup: {marginBottom: 4},
  startKicker: {color: c.muted, fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 14, marginBottom: 8, marginLeft: 2},
  startCopy: {flex: 1},
  cacheClip: {position: 'absolute', width: 0, height: 0, overflow: 'hidden'},
  cacheWeb: {width: 1, height: 1},
  heading: {color: c.text, fontSize: 16, fontWeight: '800', marginTop: 4, marginBottom: 10},
  stage: {flex: 1, overflow: 'hidden'},
  web: {flex: 1, backgroundColor: c.background},
  pageLayer: {position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden'},
  pullWrap: {position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center', zIndex: 12, elevation: 12},
  pullBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: c.card,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.line,
  },
  keptHost: {position: 'absolute', width: 0, height: 0, overflow: 'hidden'},
  switcher: {position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: c.background},
  homeContent: {padding: 16, paddingBottom: 28},
  link: {backgroundColor: c.card, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 6},
  linkTitle: {color: c.text, fontWeight: '600'},
  linkUrl: {color: c.muted, marginTop: 2},
});
}
