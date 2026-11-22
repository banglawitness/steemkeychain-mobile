import {useEffect, useMemo, useRef, useState} from 'react';
import {useNavigation} from '@react-navigation/native';
import {StackNavigationProp} from '@react-navigation/stack';
import {ActivityIndicator, Animated, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {BlurView} from 'expo-blur';
import Svg, {Circle, Path} from 'react-native-svg';
import {useVault} from '../../auth/VaultContext';
import AccountAvatar from '../../components/AccountAvatar';
import {RootStackParamList} from '../../navigation/RootNavigator';
import {executeRequest, failureMessage} from '../../browser/requests';
import ConfirmSheet from '../../components/ConfirmSheet';
import {GovernanceAccount, MAX_WITNESS_VOTES, WITNESS_PAGE, WitnessRow, loadGovernanceAccount, loadWitnesses} from '../../steem/governance';
import {Palette, useColors, useThemedStyles} from '../../theme';

export default function WitnessList() {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const navigation = useNavigation<StackNavigationProp<RootStackParamList>>();
  const {accounts, activeName, importAccounts} = useVault();
  const account = accounts.find(item => item.name === activeName);
  const [rows, setRows] = useState<(WitnessRow & {rank: number})[]>([]);
  const [governance, setGovernance] = useState<GovernanceAccount | null>(null);
  const [query, setQuery] = useState('');
  const [votedOnly, setVotedOnly] = useState(false);
  const [hideInactive, setHideInactive] = useState(true);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<WitnessRow | null>(null);
  const [detail, setDetail] = useState<(WitnessRow & {rank: number}) | null>(null);
  const [busy, setBusy] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [track, setTrack] = useState(0);
  const searchWidth = useRef(new Animated.Value(32)).current;
  const searchRef = useRef<TextInput>(null);

  const load = async (from = '') => {
    if (!activeName) return;
    if (from) setMore(true);
    else setLoading(true);
    setError('');
    try {
      const [page, chain] = await Promise.all([
        loadWitnesses(from),
        from ? Promise.resolve(null) : loadGovernanceAccount(activeName).then(async mine => {
          if (!mine.proxy) return mine;
          const proxy = await loadGovernanceAccount(mine.proxy);
          return {proxy: mine.proxy, witnessVotes: proxy.witnessVotes};
        }),
      ]);
      setRows(current => {
        const base = from ? current : [];
        const next = (from ? page.filter(row => row.name !== from) : page).map((row, index) => ({
          ...row,
          rank: base.length + index + 1,
        }));
        return [...base, ...next];
      });
      setHasMore(page.length === WITNESS_PAGE);
      if (chain) setGovernance(chain);
    } catch (cause) {
      setError(failureMessage(cause));
    } finally {
      setLoading(false);
      setMore(false);
    }
  };

  useEffect(() => {
    load();
  }, [activeName]);

  const votes = governance?.witnessVotes || [];
  const visible = useMemo(() => rows.filter(row => {
    if (hideInactive && !row.active) return false;
    if (votedOnly && !votes.includes(row.name)) return false;
    const needle = query.trim().toLowerCase();
    return !needle || row.name.toLowerCase().includes(needle);
  }), [rows, hideInactive, votedOnly, votes, query]);

  const approve = pending ? !votes.includes(pending.name) : false;

  const submit = async () => {
    if (!account || !pending) return;
    setBusy(true);
    setError('');
    try {
      await executeRequest({
        type: 'witnessVote',
        username: account.name,
        witness: pending.name,
        vote: approve,
      }, account, importAccounts);
      setGovernance(current => current && {
        ...current,
        witnessVotes: approve
          ? [...current.witnessVotes, pending.name]
          : current.witnessVotes.filter(name => name !== pending.name),
      });
      setPending(null);
    } catch (cause) {
      setError(failureMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const toggleSearch = () => {
    if (!searchOpen) {
      setSearchOpen(true);
      searchWidth.setValue(32);
      Animated.timing(searchWidth, {toValue: track || 280, duration: 220, useNativeDriver: false}).start(({finished}) => {
        if (finished) searchRef.current?.focus();
      });
      return;
    }
    Animated.timing(searchWidth, {toValue: 32, duration: 180, useNativeDriver: false}).start(({finished}) => {
      if (finished) setSearchOpen(false);
    });
  };

  const ask = (row: WitnessRow) => {
    if (governance?.proxy) {
      setError(`Witness votes follow @${governance.proxy}. Clear the proxy before voting.`);
      return;
    }
    if (!account?.keys.active) {
      setError('This account has no active key.');
      return;
    }
    if (!votes.includes(row.name) && votes.length >= MAX_WITNESS_VOTES) {
      setError(`You can vote for ${MAX_WITNESS_VOTES} witnesses.`);
      return;
    }
    setError('');
    setPending(row);
  };

  return (
    <View style={styles.screen}>
      {loading ? <ActivityIndicator color={colors.accent} style={styles.loader} /> : (
        <>
        <View style={styles.head}>
          {governance?.proxy ? (
            <Text style={styles.lead}>Following @{governance.proxy}. Clear the proxy to vote yourself.</Text>
          ) : null}
          <View
            style={styles.toolbar}
            onLayout={event => {
              const next = event.nativeEvent.layout.width - 32;
              if (next > 0) setTrack(next);
            }}>
            {searchOpen ? (
              <Animated.View style={[styles.searchBox, {width: searchWidth}]}>
                <Pressable style={styles.searchIcon} onPress={toggleSearch} accessibilityLabel="Close search">
                  <Svg width={15} height={15} viewBox="0 0 24 24">
                    <Circle cx="11" cy="11" r="6.5" stroke={colors.text} strokeWidth={1.8} fill="none" />
                    <Path d="M16 16l5 5" stroke={colors.text} strokeWidth={1.8} strokeLinecap="round" />
                  </Svg>
                </Pressable>
                <TextInput
                  ref={searchRef}
                  style={styles.input}
                  value={query}
                  onChangeText={setQuery}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Find a witness"
                  placeholderTextColor={colors.muted}
                />
              </Animated.View>
            ) : (
              <>
                <Pressable style={styles.searchBtn} onPress={toggleSearch} accessibilityLabel="Find a witness">
                  <Svg width={15} height={15} viewBox="0 0 24 24">
                    <Circle cx="11" cy="11" r="6.5" stroke={colors.text} strokeWidth={1.8} fill="none" />
                    <Path d="M16 16l5 5" stroke={colors.text} strokeWidth={1.8} strokeLinecap="round" />
                  </Svg>
                </Pressable>
                <Filter label="Voted" on={votedOnly} onPress={() => setVotedOnly(value => !value)} />
                <Filter label="Hide inactive" on={hideInactive} onPress={() => setHideInactive(value => !value)} />
                <View style={styles.countBtn}>
                  <Text style={styles.countText}>{votes.length}/{MAX_WITNESS_VOTES}</Text>
                </View>
              </>
            )}
          </View>
          {error && !pending ? <Text style={styles.error}>{error}</Text> : null}
        </View>
        <FlatList
          style={styles.fill}
          data={visible}
          keyExtractor={item => item.name}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          renderItem={({item}) => {
            const voted = votes.includes(item.name);
            const site = item.url.startsWith('http') ? item.url : '';
            return (
              <Pressable style={[styles.row, {backgroundColor: voted ? colors.accentWash : colors.card}]} onPress={() => setDetail(item)}>
                <RankedPhoto name={item.name} rank={item.rank} />
                <View style={styles.copy}>
                  <Text style={[styles.name, !item.active && styles.inactive]} numberOfLines={1}>@{item.name}</Text>
                  <View style={styles.metaRow}>
                    <Text style={styles.meta}>{item.missed} missed</Text>
                    {site ? (
                      <Pressable onPress={() => navigation.navigate('Home', {tab: 'Browser', url: site})} hitSlop={6}>
                        <Text style={styles.link}>Link</Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
                <Pressable onPress={() => ask(item)} hitSlop={8}>
                  <Text style={[styles.voteText, voted && {color: colors.accentDeep}]}>{voted ? 'Voted' : 'Vote'}</Text>
                </Pressable>
              </Pressable>
            );
          }}
          ListFooterComponent={hasMore ? (
            <Pressable style={styles.more} onPress={() => load(rows[rows.length - 1].name)} disabled={more}>
              {more ? <ActivityIndicator color={colors.accent} /> : <Text style={styles.moreText}>Load more</Text>}
            </Pressable>
          ) : undefined}
          ListEmptyComponent={<Text style={styles.note}>No witnesses match.</Text>}
        />
        </>
      )}
      <Modal visible={detail != null} transparent animationType="fade" onRequestClose={() => setDetail(null)}>
        <View style={styles.backdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setDetail(null)} />
          {detail ? (
            <View style={styles.popup}>
              <View style={styles.popupHead}>
                <AccountAvatar name={detail.name} size={56} />
                <View style={styles.popupCopy}>
                  <Text style={styles.popupTitle}>@{detail.name}</Text>
                  <Text style={styles.popupTime}>{detail.active ? 'Active witness' : 'Inactive witness'}</Text>
                </View>
              </View>
              <ScrollView style={styles.popupScroll} contentContainerStyle={styles.popupList}>
                {witnessFacts(detail, votes.includes(detail.name)).map(field => (
                  <View key={field.label} style={styles.field}>
                    <Text style={styles.fieldLabel}>{field.label}</Text>
                    {field.label === 'URL' && field.value.startsWith('http') ? (
                      <Pressable onPress={() => { setDetail(null); navigation.navigate('Home', {tab: 'Browser', url: field.value}); }}>
                        <Text style={[styles.fieldValue, styles.link]}>{field.value}</Text>
                      </Pressable>
                    ) : (
                      <Text style={styles.fieldValue}>{field.value}</Text>
                    )}
                  </View>
                ))}
              </ScrollView>
              <Pressable
                style={styles.detailVote}
                onPress={() => {
                  const row = detail;
                  setDetail(null);
                  ask(row);
                }}>
                <Text style={styles.detailVoteText}>{votes.includes(detail.name) ? 'Remove vote' : 'Vote'}</Text>
              </Pressable>
              <Pressable style={styles.close} onPress={() => setDetail(null)}>
                <Text style={styles.closeText}>Close</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </Modal>
      {pending ? (
        <ConfirmSheet
          title={approve ? 'Vote witness' : 'Remove witness vote'}
          lines={[`Account @${activeName}`, `${approve ? 'Vote for' : 'Unvote'} @${pending.name}`]}
          busy={busy}
          error={error}
          onCancel={() => { setPending(null); setError(''); }}
          onConfirm={submit}
        />
      ) : null}
    </View>
  );
}

function witnessFacts(item: WitnessRow & {rank: number}, voted: boolean) {
  return [
    {label: 'Rank', value: String(item.rank)},
    {label: 'Your vote', value: voted ? 'Voted' : 'Not voted'},
    {label: 'Missed blocks', value: String(item.missed)},
    {label: 'Support', value: item.votes},
    {label: 'Last block', value: item.lastBlock},
    {label: 'Version', value: item.version},
    {label: 'Account fee', value: item.fee},
    {label: 'Max block size', value: item.blockSize},
    {label: 'HBD interest', value: item.interest},
    {label: 'Signing key', value: item.signingKey},
    {label: 'Created', value: item.created},
    {label: 'URL', value: item.url},
  ].filter(field => field.value);
}

function RankedPhoto({name, rank}: {name: string; rank: number}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.photo}>
      <View style={styles.photoClip}>
        <AccountAvatar name={name} size={44} />
        <BlurView intensity={14} tint="dark" experimentalBlurMethod="dimezisBlurView" style={StyleSheet.absoluteFill} pointerEvents="none" />
      </View>
      <View style={styles.rankBadge} pointerEvents="none">
        <Text style={styles.rank}>{rank}</Text>
      </View>
    </View>
  );
}

function Filter({label, on, onPress}: {label: string; on: boolean; onPress: () => void}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable style={[styles.filter, on && styles.filterOn]} onPress={onPress}>
      <Text style={[styles.filterText, on && {color: colors.accentDeep}]}>{label}</Text>
    </Pressable>
  );
}

function makeStyles(c: Palette) {
  return StyleSheet.create({
    screen: {flex: 1},
    fill: {flex: 1},
    loader: {marginTop: 16},
    list: {paddingBottom: 28},
    head: {paddingTop: 2, paddingBottom: 6},
    lead: {color: c.muted, fontSize: 13, lineHeight: 18, paddingHorizontal: 16, paddingBottom: 4},
    note: {color: c.muted, fontSize: 13, lineHeight: 18, paddingHorizontal: 16, paddingBottom: 8},
    toolbar: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4},
    searchBtn: {width: 32, height: 32, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: c.background === '#eef4f3' ? '#c5d9d6' : '#2c4a47', backgroundColor: c.card, alignItems: 'center', justifyContent: 'center'},
    searchBox: {flexDirection: 'row', alignItems: 'center', height: 32, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: c.background === '#eef4f3' ? '#c5d9d6' : '#2c4a47', backgroundColor: c.card},
    searchIcon: {width: 32, height: 32, alignItems: 'center', justifyContent: 'center'},
    input: {flex: 1, color: c.text, fontSize: 15, height: 32, paddingRight: 12, paddingVertical: 0},
    filter: {flex: 1, height: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: c.card, borderRadius: 8},
    filterOn: {backgroundColor: c.accentSoft},
    filterText: {color: c.muted, fontWeight: '700', fontSize: 13},
    countBtn: {height: 32, paddingHorizontal: 10, borderRadius: 8, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center'},
    countText: {color: c.accentDeep, fontWeight: '800', fontSize: 13},
    error: {color: c.danger, lineHeight: 20, paddingHorizontal: 16, paddingVertical: 8},
    row: {flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 8},
    copy: {flex: 1},
    photo: {width: 44, height: 44, alignItems: 'center', justifyContent: 'center'},
    photoClip: {width: 44, height: 44, borderRadius: 22, overflow: 'hidden'},
    rankBadge: {position: 'absolute', zIndex: 3, elevation: 4, minWidth: 26, height: 26, paddingHorizontal: 4, borderRadius: 13, backgroundColor: 'rgba(12,17,24,0.72)', alignItems: 'center', justifyContent: 'center'},
    rank: {color: '#ffffff', fontSize: 13, fontWeight: '800', textAlign: 'center'},
    name: {color: c.text, fontSize: 15, fontWeight: '700'},
    inactive: {textDecorationLine: 'line-through', color: c.muted},
    metaRow: {flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 2},
    meta: {color: c.muted, fontSize: 12},
    link: {color: c.accentDeep, fontWeight: '800', fontSize: 12},
    voteText: {color: c.muted, fontSize: 12, fontWeight: '800', letterSpacing: 0.4, textTransform: 'uppercase'},
    more: {alignItems: 'center', paddingVertical: 16},
    moreText: {color: c.accentDeep, fontWeight: '800', fontSize: 14},
    backdrop: {flex: 1, backgroundColor: 'rgba(5,8,14,0.72)', justifyContent: 'center', padding: 20},
    popup: {backgroundColor: c.card, borderRadius: 8, padding: 16, maxHeight: '80%'},
    popupHead: {flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12},
    popupCopy: {flex: 1},
    popupTitle: {color: c.text, fontSize: 18, fontWeight: '800'},
    popupTime: {color: c.muted, fontSize: 13, marginTop: 2},
    popupScroll: {flexGrow: 0},
    popupList: {paddingBottom: 8},
    field: {paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.line},
    fieldLabel: {color: c.muted, fontSize: 12, fontWeight: '700', marginBottom: 2},
    fieldValue: {color: c.text, fontSize: 14, lineHeight: 20},
    detailVote: {marginTop: 12, alignItems: 'center', paddingVertical: 10},
    detailVoteText: {color: c.accentDeep, fontWeight: '800', fontSize: 15},
    close: {backgroundColor: c.accent, borderRadius: 8, paddingVertical: 12, alignItems: 'center'},
    closeText: {color: c.onAccent, fontWeight: '800'},
  });
}
